import {parse} from '@babel/parser';
import traverseModule from '@babel/traverse';
import {isGeneratedTestFile} from '../../plugins/validation/generatedWorkspaceTestDiagnostics';
import {resolveGeneratedImport, resolveGeneratedTarget} from '../../plugins/validation/generatedWorkspaceImports';

const traverse = traverseModule.default || traverseModule;
const code = /\.[cm]?[jt]sx?$/i;
const convention = path => isGeneratedTestFile(path) ||
    /(?:^|[/.])(?:__)?(?:tests?|spec|fixtures?|mocks?|snapshots?|snap|test[-_.]?(?:helpers?|utils?|setup)|setupTests)(?:__)?(?:\/|\.|$)/i.test(path);

function resolveInput(path, specifier, sources) {
    if (typeof specifier !== 'string') return;
    const base = resolveGeneratedTarget(path,specifier);
    if (!base) return;
    // The workspace runner bundles with esbuild's default resolution order.
    if (sources.has(base)) return base;
    for (const stem of [base,base+'/index']) {
        for (const ext of ['.tsx','.ts','.jsx','.js','.css','.json']) {
            if (sources.has(stem+ext)) return stem+ext;
        }
    }
    return resolveGeneratedImport(path,specifier,sources);
}

const literal = node => node?.type==='StringLiteral' ? node.value :
    node?.type==='TemplateLiteral' && !node.expressions.length ? node.quasis[0].value.cooked : undefined;

// Follow the bindings feeding assertions, including aliases and destructuring.
// A call on the actual side identifies a subject, not an oracle dependency.
// Explicit verification roles always win, including when both roles occur.
function inputs(ast) {
    const dependencies = new Set(), oracle = new Set(), subjects = new Set();
    const seen = new Set();
    const load = (path, into) => {
        const {callee,arguments:args} = path.node;
        if (callee.type==='Import' || (callee.name==='require' && !path.scope.getBinding('require')))
            into.add(literal(args[0]));
    };
    function inspect(path, into=oracle) {
        if (!path?.node || seen.has(path.node) && into===oracle) return;
        if (into===oracle) seen.add(path.node);
        const reference = ref => {
            const binding = ref.scope.getBinding(ref.node.name)?.path;
            if (binding?.parentPath.isImportDeclaration()) into.add(binding.parent.source.value);
            else if (into===oracle && binding?.isVariableDeclarator()) inspect(binding.get('init'));
            else if (into===oracle && binding?.isFunctionDeclaration()) inspect(binding);
        };
        if (path.isReferencedIdentifier()) reference(path);
        path.traverse({
            ReferencedIdentifier:reference,
            CallExpression(p) { load(p,into); },
            ImportExpression(p) { into.add(literal(p.node.source)); },
        });
        if (path.isCallExpression()) load(path,into);
        if (path.isImportExpression()) into.add(literal(path.node.source));
    }
    function actual(path) {
        if (!path?.node) return;
        if (path.isAwaitExpression()) return actual(path.get('argument'));
        if (path.isIdentifier()) {
            const binding = path.scope.getBinding(path.node.name)?.path;
            if (binding?.isVariableDeclarator() && binding.get('init').isCallExpression()) return actual(binding.get('init'));
        }
        if (!path.isCallExpression()) return;
        inspect(path.get('callee'),subjects);
        for (const arg of path.get('arguments')) inspect(arg);
    }
    traverse(ast,{
        ImportDeclaration({node}) {
            if (node.importKind==='type') return;
            dependencies.add(node.source.value);
            if (!node.specifiers.length || node.specifiers.some(s=>
                /^(?:expected|fixtures?|mocks?|snapshots?|oracle|cases|testData)/i.test(s.imported?.name || s.local.name)))
                oracle.add(node.source.value);
        },
        ExportNamedDeclaration({node}) { if (node.source) dependencies.add(node.source.value); },
        ExportAllDeclaration({node}) { dependencies.add(node.source.value); },
        ImportExpression({node}) { dependencies.add(literal(node.source)); },
        NewExpression({node}) { if (node.callee.name==='URL') oracle.add(literal(node.arguments[0])); },
        ForOfStatement(path) { if (!path.get('right').isCallExpression()) inspect(path.get('right')); },
        CallExpression(path) {
            load(path,dependencies);
            const callee = path.get('callee');
            const binding = callee.isIdentifier() && path.scope.getBinding(callee.node.name)?.path;
            const method = callee.node.property?.name || binding?.node.imported?.name || callee.node.name;
            const args = path.get('arguments');
            if (/^(?:equal|notEqual|strictEqual|notStrictEqual|deepEqual|notDeepEqual|deepStrictEqual|notDeepStrictEqual|match|doesNotMatch|throws|rejects|partialDeepStrictEqual)$/.test(method)) {
                actual(args[0]);
                inspect(args[1]);
            }
            if (/^(?:ok|assert|expect)$/.test(method)) {
                if (args[0]?.isBinaryExpression()) {
                    actual(args[0].get('left'));
                    inspect(args[0].get('right'));
                } else actual(args[0]);
            }
            if (/^(?:toEqual|toStrictEqual|toBe|toMatch|each)$/.test(method)) inspect(args[0]);
            if (callee.isMemberExpression() && ['forEach','map'].includes(method) && callee.get('object').isIdentifier())
                inspect(callee.get('object'));
            if (/^readFile(?:Sync)?$/.test(method)) {
                const file = literal(args[0]?.node);
                if (file) oracle.add(file.startsWith('/') ? file : './'+file);
            }
        },
    });
    if (dependencies.has(undefined)) throw new Error('Cannot resolve a dynamic verification import. Review the test setup separately.');
    return {dependencies,oracle,subjects};
}

// Compute from virtual sources only. Re-resolve after overlaying a proposal
// so adding a higher-priority resolver target cannot silently redirect a test.
export function verificationPaths(files) {
    const sources = new Map(files.map(({path,content})=>[path,content]));
    const protectedPaths = new Set([...sources.keys()].filter(convention));
    // Set iteration visits newly discovered helpers and terminates on cycles.
    for (const path of protectedPaths) {
        if (!code.test(path)) continue;
        const ast = parse(sources.get(path),{sourceType:'unambiguous',plugins:['typescript','jsx']});
        const {dependencies,oracle,subjects} = inputs(ast);
        for (const specifier of oracle) {
            const target = resolveInput(path,specifier,sources);
            if (target) protectedPaths.add(target);
        }
        for (const specifier of dependencies) {
            const target = resolveInput(path,specifier,sources);
            if (!target || subjects.has(specifier)) continue;
            if (!isGeneratedTestFile(path) || !code.test(target) ||
                /['"](?:node:)?(?:test|assert(?:\/strict)?)['"]/.test(sources.get(target)))
                protectedPaths.add(target);
        }
    }
    return protectedPaths;
}
