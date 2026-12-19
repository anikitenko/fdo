import {createHash} from 'node:crypto';
import {parse} from '@babel/parser';
import traverseModule from '@babel/traverse';
import {z} from 'zod';
import {resolveGeneratedTarget} from '../plugins/validation/generatedWorkspaceImports';
// Other IPC handlers read memory metadata without a compiler. Load the
// registry scanner only for a potential browser-global finding.
const scanTypeScript = archive =>
    require('../plugins/publishing/registryPolicy/typescript-security').scanTypeScript(archive);

const traverse = traverseModule.default || traverseModule;
const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const patternSchema = z.strictObject({
    kind: z.enum(['timer', 'object', 'binding', 'array', 'cache']),
    path: digest,
    symbol: digest,
    contract: digest,
    environment: digest,
});

// Only compare simple, unambiguous declarations. Never consult disk or
// resolve a binding by its spelling when it has been shadowed.
function inspect(files, targets) {
    const sources = files.filter((f) => /\.[cm]?[jt]sx?$/.test(f.path));
    if (sources.length > 96 || sources.reduce((n, f) => n + f.content.length, 0) > 512000) return [];
    const ast = new Map(
        sources.map((f) => [f.path, parse(f.content, {sourceType: 'module', plugins: ['typescript', 'jsx']})]),
    );
    const exports = new Map();
    const classes = new Map();
    for (const [path, tree] of ast) {
        const names = new Map();
        exports.set(path, names);
        for (const statement of tree.program.body) {
            if (statement.type !== 'ExportNamedDeclaration' || !statement.declaration) continue;
            const d = statement.declaration;
            const name = d.id?.name;
            if (d.type === 'ClassDeclaration' && name) classes.set(name, classes.has(name) ? null : path);
            if (name) names.set(name, names.has(name) ? null : d);
            for (const part of d.declarations || []) if (part.id.name) names.set(part.id.name, part.init);
        }
    }
    const environment = hash(
        files
            .filter((f) => /(?:^|\/)(?:[^/]*lock[^/]*|tsconfig[^/]*\.json|\.fdoignore)$/.test(f.path))
            .map((f) => hash([f.path, f.content]))
            .sort(),
    );
    const manifest = JSON.parse(files.find((f) => f.path === '/package.json')?.content ?? '{}');
    const versions = [manifest.dependencies, manifest.devDependencies, manifest.fdo?.compatibility?.sdk];
    const results = [];
    for (const path of targets) {
        if (!ast.has(path) || path.endsWith('.d.ts')) continue;
        function imported(binding) {
            if (!binding?.path.isImportSpecifier() || binding.path.node.importKind === 'type') return;
            const statement = binding.path.parent;
            if (statement.importKind === 'type') return;
            const base = resolveGeneratedTarget(path, statement.source.value);
            if (!base) return;
            const matches = [base, base + '.ts', base + '.js', base + '.d.ts'].filter((p) => exports.has(p));
            if (matches.length !== 1) return;
            const name = binding.path.node.imported.name;
            return {name, declaration: exports.get(matches[0]).get(name), source: matches[0]};
        }
        function add(kind, symbol, signature, state) {
            results.push({
                state,
                pattern: {
                    kind,
                    path: hash(path),
                    symbol: hash(symbol),
                    contract: hash(signature),
                    // A standalone source may still be checked under the current
                    // registry's ban on window. It makes no SDK method claim.
                    environment: kind === 'timer' ? environment : hash([environment, versions]),
                },
            });
        }
        let unsafe = 0,
            safe = 0,
            arity = 0,
            validCalls = 0;
        const constructors = [];
        traverse(ast.get(path), {
            NewExpression({node, scope}) {
                const name = node.callee.name;
                if (!classes.get(name)) return;
                const binding = scope.getBinding(name);
                if (!binding) constructors.push([name, 'missing']);
                else if (imported(binding)?.declaration?.type === 'ClassDeclaration')
                    constructors.push([name, 'fixed']);
            },
            CallExpression({node, scope}) {
                const fn = node.callee;
                if (
                    fn.type === 'MemberExpression' &&
                    !fn.computed &&
                    fn.object.name === 'window' &&
                    fn.property.name === 'clearTimeout' &&
                    !scope.getBinding('window') &&
                    node.arguments.length === 1
                )
                    unsafe++;
                if (fn.name === 'clearTimeout' && !scope.getBinding(fn.name) && node.arguments.length === 1) safe++;
                if (!fn.name || node.arguments.some((a) => a.type === 'SpreadElement')) return;
                const ref = imported(scope.getBinding(fn.name));
                const d = ref?.declaration;
                if (!d?.params || !d.params.every((p) => p.type === 'Identifier' && !p.optional)) return;
                if (node.arguments.length !== d.params.length) arity++;
                else validCalls++;
                if (d.type !== 'TSDeclareFunction' || d.params.length !== 1) return;
                const input = d.params[0].typeAnnotation?.typeAnnotation;
                const output = d.returnType?.typeAnnotation;
                const result = output?.typeName?.name === 'Promise' && output.typeArguments?.params[0];
                if (input?.type === 'TSArrayType' && node.arguments.length === 1) {
                    const arg = node.arguments[0];
                    if (
                        arg.type === 'ArrayExpression' ||
                        (arg.type === 'Identifier' &&
                            scope.getBinding(arg.name)?.identifier.typeAnnotation?.typeAnnotation.type ===
                                input.elementType.type)
                    ) {
                        add(
                            'array',
                            ref.name,
                            [ref.name, input.elementType.type],
                            arg.type === 'ArrayExpression' ? 'fixed' : 'missing',
                        );
                    }
                }
                const simple = (type) =>
                    type?.type === 'TSTypeLiteral' &&
                    type.members.length &&
                    type.members.every(
                        (m) =>
                            m.type === 'TSPropertySignature' &&
                            !m.optional &&
                            ['TSStringKeyword', 'TSNumberKeyword', 'TSBooleanKeyword'].includes(
                                m.typeAnnotation?.typeAnnotation.type,
                            ),
                    );
                if (!simple(input) || !simple(result)) return;
                const types = (type) => type.members.map((m) => m.typeAnnotation.typeAnnotation.type);
                const shape = [types(input), types(result)];
                if (node.arguments.length > 1 && node.arguments.length === input.members.length)
                    add('object', ref.name, shape, 'missing');
                if (node.arguments.length === 1 && node.arguments[0].type === 'ObjectExpression')
                    add('object', ref.name, shape, 'fixed');
            },
            VariableDeclarator(item) {
                const {id, init} = item.node;
                if (
                    !id.name ||
                    init?.type !== 'BinaryExpression' ||
                    init.operator !== '+' ||
                    init.left.operator !== '+' ||
                    init.left.right.type !== 'StringLiteral'
                )
                    return;
                const variable = item.scope.getBinding(id.name);
                if (!variable?.constant) return;
                for (const ref of variable.referencePaths) {
                    const call = ref.parent;
                    const fn = call.callee;
                    if (
                        call.type !== 'CallExpression' ||
                        call.arguments[0] !== ref.node ||
                        fn?.type !== 'MemberExpression' ||
                        fn.computed ||
                        fn.property.name !== 'set' ||
                        !fn.object.name
                    )
                        continue;
                    const map = ref.scope.getBinding(fn.object.name)?.path.node.init;
                    if (map?.type !== 'NewExpression' || map.callee.name !== 'Map' || ref.scope.getBinding('Map'))
                        continue;
                    const value = call.arguments[1];
                    const promise =
                        value?.type === 'CallExpression' &&
                        value.callee.type === 'Identifier' &&
                        ref.scope.getBinding(value.callee.name)?.identifier.typeAnnotation?.typeAnnotation.returnType
                            ?.typeAnnotation.typeName?.name === 'Promise';
                    add('cache', 'Map.set', 'composite-key', promise ? 'promise' : 'missing');
                }
            },
        });
        for (const [name, state] of constructors)
            if (state === 'missing' ? arity : validCalls && !arity) {
                add('binding', name, 'constructor-and-arity', state);
            }
        if (unsafe || safe) {
            const content = files.find((f) => f.path === path).content;
            const forbidden =
                unsafe &&
                scanTypeScript({files: [[path.slice(1), content]]}).findings.some(
                    (f) =>
                        f.code === 'DANGEROUS_RUNTIME_API' && f.message.endsWith('Reference to window is forbidden.'),
                );
            if (forbidden || !unsafe) add('timer', 'clearTimeout', 'global', forbidden ? 'missing' : 'fixed');
        }
    }
    return results;
}

export function currentPatterns(files, targets) {
    try {
        return inspect(files, targets)
            .filter((r) => r.state === 'missing')
            .map((r) => r.pattern);
    } catch {
        return [];
    }
}

export function learnedPatterns(before, after, targets) {
    try {
        const previous = currentPatterns(before, targets);
        if (!previous.length) return [];
        const next = inspect(after, targets);
        return previous
            .filter((p) => {
                const same = next.filter(
                    (n) =>
                        n.pattern.path === p.path &&
                        n.pattern.symbol === p.symbol &&
                        n.pattern.kind === p.kind &&
                        n.pattern.contract === p.contract &&
                        n.pattern.environment === p.environment,
                );
                return same.length && same.every((n) => n.state === (p.kind === 'cache' ? 'promise' : 'fixed'));
            })
            .slice(0, 8);
    } catch {
        return [];
    }
}

// For local strategy review only. A registry pass alone also accepts deleting
// cleanup. Verify a narrow substitution without executing workspace code.
export function timerSubstitution(before, changes) {
    try {
        let calls = 0;
        for (const file of changes) {
            const source = before.find(item => item.path === file.path)?.content;
            if (source === file.content) continue;
            if (!source || !/\.[cm]?[jt]sx?$/.test(file.path) || source.length > 512000) return false;
            const tree = parse(source, {sourceType: 'module', plugins: ['typescript', 'jsx']});
            let expected = '', offset = 0;
            traverse(tree, {
                CallExpression({node, scope}) {
                    const fn = node.callee;
                    if (fn.type !== 'MemberExpression' || fn.computed || fn.object.name !== 'window' ||
                        fn.property.name !== 'clearTimeout' || node.arguments.length !== 1 ||
                        scope.getBinding('window') || scope.getBinding('clearTimeout')) return;
                    expected += source.slice(offset, fn.start) + 'clearTimeout';
                    offset = fn.end;
                    calls++;
                },
            });
            if (expected + source.slice(offset) !== file.content) return false;
        }
        return calls > 0;
    } catch {
        return false;
    }
}
