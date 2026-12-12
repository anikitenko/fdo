import {parse} from '@babel/parser';
import traverseModule from '@babel/traverse';
const traverse = traverseModule.default || traverseModule;

// When stack lines cannot identify a callback, the caller accepts at most one
// implementation dependency. An unresolved dynamic load makes that set unknown.
export function runtimeTestImports(ast) {
    const imports = new Set();
    let unknown = false;
    const collect = node => {
        if (node?.type === 'StringLiteral') imports.add(node.value);
        else unknown = true;
    };
    traverse(ast, {
        ImportDeclaration({node}) {
            if (node.importKind !== 'type' && (!node.specifiers.length || node.specifiers.some(spec => spec.importKind !== 'type'))) collect(node.source);
        },
        ImportExpression({node}) { collect(node.source); },
        CallExpression(path) {
            const {callee, arguments: args} = path.node;
            if (callee.type === 'Import' || (callee.type === 'Identifier' && callee.name === 'require' && !path.scope.getBinding('require'))) collect(args[0]);
        },
    });
    return {imports, unknown};
}

// Follow referenced bindings from the failing node:test callback, including
// fixtures and local helper functions. Return null when locations are uncertain.
export function failingTestImports(source, lines) {
    if (!lines?.length) return null;
    try {
        const ast = parse(source, {sourceType: 'module', plugins: ['typescript', 'jsx']});
        const callbacks = [];
        let hasHooks = false;
        traverse(ast, {CallExpression(p) {
            const callee = p.get('callee');
            if (!callee.isIdentifier()) return;
            const binding = p.scope.getBinding(callee.node.name)?.path;
            if (binding?.isImportSpecifier() && binding.parent.source.value === 'node:test'
                && ['before', 'beforeEach', 'after', 'afterEach'].includes(binding.node.imported.name)) hasHooks = true;
            const namedTest = binding?.isImportSpecifier() && ['test', 'it'].includes(binding.node.imported.name);
            if (!(namedTest || binding?.isImportDefaultSpecifier()) || binding.parent.source.value !== 'node:test') return;
            const callback = p.get('arguments').find(arg => arg.isFunctionExpression() || arg.isArrowFunctionExpression());
            if (callback) callbacks.push({call: p, callback});
        }});
        if (hasHooks) return null;
        const selected = lines.map(line => callbacks.filter(({call}) => call.node.loc.start.line <= line && call.node.loc.end.line >= line)
            .sort((a, b) => (a.call.node.end - a.call.node.start) - (b.call.node.end - b.call.node.start))[0]?.callback);
        if (selected.some(value => !value)) return null;
        const imports = new Set();
        const seen = new Set();
        const inspect = p => {
            if (!p?.node || seen.has(p.node)) return;
            seen.add(p.node);
            const reference = ref => {
                const binding = ref.scope.getBinding(ref.node.name);
                if (!binding) return;
                if (binding.path.isImportSpecifier() || binding.path.isImportDefaultSpecifier() || binding.path.isImportNamespaceSpecifier()) {
                    if (binding.path.parent.importKind !== 'type' && binding.path.node.importKind !== 'type') {
                        imports.add(binding.path.parent.source.value);
                    }
                } else {
                    // Mutable bindings may be initialized by hooks outside the
                    // callback. Fall back rather than omit those dependencies.
                    if (!binding.constant) throw new Error('Mutable test dependency');
                    inspect(binding.path);
                }
            };
            const collectRequire = call => {
                const {callee, arguments: args} = call.node;
                if (args[0]?.type === 'StringLiteral' && callee.type === 'Identifier'
                    && callee.name === 'require' && !call.scope.getBinding('require')) imports.add(args[0].value);
            };
            const collectImport = expr => {
                if (expr.node.source.type === 'StringLiteral') imports.add(expr.node.source.value);
            };
            if (p.isReferencedIdentifier()) reference(p);
            if (p.isImportExpression()) collectImport(p);
            if (p.isCallExpression()) collectRequire(p);
            p.traverse({ReferencedIdentifier: reference, ImportExpression: collectImport, CallExpression: collectRequire});
        };
        selected.forEach(inspect);
        return imports;
    } catch { return null; }
}
