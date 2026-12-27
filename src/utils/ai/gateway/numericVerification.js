import traverseModule from '@babel/traverse';

const traverse = traverseModule.default || traverseModule;
const constants = new Set([
    'MAX_VALUE',
    'MIN_VALUE',
    'MAX_SAFE_INTEGER',
    'MIN_SAFE_INTEGER',
    'EPSILON',
    'NaN',
    'POSITIVE_INFINITY',
    'NEGATIVE_INFINITY',
]);
const predicates = new Set(['isNaN', 'isFinite', 'isInteger', 'isSafeInteger']);
const arithmetic = new Set(['+', '-', '*', '/', '%', '**']);
const member = (p) => p.isMemberExpression() && !p.node.computed && p.node.property.name;

// A lexical lookup alone misses writes through aliases and other workspace
// modules. Only accept direct reads/calls; an escape revokes the proof.
function intact(ast, spend) {
    let safe = true;
    traverse(ast, {
        enter(p) {
            spend();
            if (
                p.isStringLiteral() &&
                ['constructor', '__proto__', 'getPrototypeOf'].includes(p.node.value)
            ) {
                safe = false;
                p.stop();
                return;
            }
            if (!p.isIdentifier()) return;
            const { name } = p.node;
            const parent = p.parentPath;
            if (['globalThis', 'global', 'window', 'self'].includes(name)) {
                // An unrelated direct browser method call does not expose the
                // global receiver as data. Reject aliases and computed access.
                const field = p.key === 'object' && member(parent);
                if (!field || parent.key !== 'callee' || !parent.parentPath.isCallExpression()) safe = false;
            }
            if (
                ['eval', 'Function', '__proto__', 'getPrototypeOf', 'iterator'].includes(name) ||
                (name === 'constructor' && !parent.isClassMethod())
            )
                safe = false;
            if (name === 'Number' || name === 'Array') {
                const field = p.key === 'object' && member(parent);
                const use = parent.parentPath;
                const call = parent.isCallExpression() && p.key === 'callee';
                const method =
                    field &&
                    use.isCallExpression() &&
                    parent.key === 'callee' &&
                    (name === 'Number' ? predicates.has(field) : field === 'isArray');
                // Read-only Number constants cannot be assigned through a pattern.
                const read =
                    name === 'Number' &&
                    constants.has(field) &&
                    (use.isCallExpression() ||
                        use.isBinaryExpression() ||
                        (use.isVariableDeclarator() && parent.key === 'init') ||
                        (use.isUnaryExpression() && ['+', '-'].includes(use.node.operator)));
                if (!call && !method && !read) safe = false;
            }
            if (!safe) p.stop();
        },
    });
    return safe;
}

function integer(node) {
    const negative = node?.type === 'UnaryExpression' && node.operator === '-';
    const value = negative ? node.argument : node;
    if (value?.type === 'NumericLiteral' && Number.isSafeInteger(value.value))
        return negative ? -value.value : value.value;
}

// No loop execution or symbolic evaluation. Require progress towards an
// inclusive/exclusive literal bound and precisely one write, the unit step.
function counter(binding, loop) {
    const { init, test, update } = loop.node;
    const same = (node) => node?.type === 'Identifier' && node.name === binding.identifier.name;
    if (
        init.kind !== 'let' ||
        init.declarations.length !== 1 ||
        test?.type !== 'BinaryExpression' ||
        !same(test.left) ||
        update?.type !== 'UpdateExpression' ||
        !same(update.argument) ||
        binding.constantViolations.length !== 1 ||
        binding.constantViolations[0].node !== update
    )
        return false;
    const start = integer(init.declarations[0].init);
    const end = integer(test.right);
    const up = update.operator === '++';
    const distance = up ? end - start : start - end;
    const iterations = distance + Number(test.operator.endsWith('='));
    return (
        (up ? ['<', '<='] : ['>', '>=']).includes(test.operator) &&
        iterations > 0 &&
        iterations <= 10000 &&
        Number.isSafeInteger(end + (up ? 1 : -1))
    );
}

export function numericVerification(sources, syntax, spend) {
    let trusted;
    function globals() {
        if (trusted === undefined) {
            trusted = true;
            for (const [file, source] of sources) {
                if (
                    !/\.[cm]?[jt]sx?$/i.test(file) ||
                    !/Number|Array|global|window|self|eval|Function|__proto__|getPrototypeOf|iterator|constructor|\\u/.test(
                        source,
                    )
                )
                    continue;
                if (!intact(syntax(file), spend)) {
                    trusted = false;
                    break;
                }
            }
        }
        return trusted;
    }
    function intrinsic(path, names) {
        return (
            names.has(member(path)) &&
            path.get('object').isIdentifier({ name: 'Number' }) &&
            !path.scope.getBinding('Number') &&
            globals()
        );
    }
    function numeric(path, depth = 0) {
        spend();
        if (!path?.node || depth >= 32) return false;
        const prove = (child) => numeric(child, depth + 1);
        if (path.isNumericLiteral()) return true;
        if (path.isUnaryExpression())
            return ['+', '-'].includes(path.node.operator) && prove(path.get('argument'));
        if (path.isBinaryExpression())
            return arithmetic.has(path.node.operator) && prove(path.get('left')) && prove(path.get('right'));
        if (path.isMemberExpression()) return intrinsic(path, constants);
        if (!path.isIdentifier()) return false;
        const binding = path.scope.getBinding(path.node.name);
        if (!binding) return ['Infinity', 'NaN'].includes(path.node.name);
        const decl = binding.path;
        if (
            !decl.isVariableDeclarator() ||
            !decl.get('id').isIdentifier() ||
            decl.node.start >= path.node.start
        )
            return false;
        const owner = decl.parentPath.parentPath;
        if (owner.isForStatement() && decl.parentPath.key === 'init') return counter(binding, owner);
        if (!binding.constant || binding.kind !== 'const') return false;
        if (!owner.isForOfStatement()) return prove(decl.get('init'));
        if (owner.node.await || !globals()) return false;
        let array = owner.get('right');
        if (array.isIdentifier()) {
            const data = array.scope.getBinding(array.node.name);
            if (
                !data?.constant ||
                data.kind !== 'const' ||
                !data.path.isVariableDeclarator() ||
                !data.path.get('id').isIdentifier() ||
                data.path.node.start >= owner.node.start
            )
                return false;
            // const does not freeze an array. No aliases, writes, method calls
            // or exports; all references must be iteration sources.
            if (
                !data.referencePaths.every((ref) => {
                    spend();
                    return ref.key === 'right' && ref.parentPath.isForOfStatement() && !ref.parent.await;
                })
            )
                return false;
            array = data.path.get('init');
        }
        return (
            array.isArrayExpression() && array.node.elements.length > 0 && array.get('elements').every(prove)
        );
    }
    return {
        numeric: (path) => numeric(path) && globals(),
        predicate: (callee) => intrinsic(callee, predicates),
    };
}
