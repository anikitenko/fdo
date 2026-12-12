import {parse} from '@babel/parser';
import traverseModule from '@babel/traverse';
import {isGeneratedTestFile} from '../../../utils/plugins/validation/generatedWorkspaceTestDiagnostics';

const traverse = traverseModule.default || traverseModule;
const inputFields = new Set(['handlers', 'bindings']);

function unwrap(path) {
    while (path?.isTSAsExpression() || path?.isTSNonNullExpression() || path?.isTSTypeAssertion() || path?.isAwaitExpression()) {
        path = path.get(path.isAwaitExpression() ? 'argument' : 'expression');
    }
    return path;
}

// Follow only immutable local aliases and transparent string operations.
// JSON.parse, resolveRenderOnLoadSource and arbitrary helper calls stop the trace.
function serializedInput(path, seen = new Set()) {
    path = unwrap(path);
    if (path?.isIdentifier()) {
        const binding = path.scope.getBinding(path.node.name);
        if (!binding?.constant || seen.has(binding) || !binding.path.isVariableDeclarator()) return false;
        seen.add(binding);
        return serializedInput(binding.path.get('init'), seen);
    }
    if (!path?.isCallExpression()) return false;
    const callee = path.get('callee');
    if (!callee.isMemberExpression() || callee.node.computed || path.node.arguments.length) return false;
    return callee.node.property.name === 'serializeRenderOnLoad' ||
        (callee.node.property.name === 'trim' && serializedInput(callee.get('object'), seen));
}

export function serializedMountFinding(file) {
    if (!isGeneratedTestFile(file.path) || !file.content.includes('serializeRenderOnLoad') || !file.content.includes('runInNewContext')) return null;
    let finding = null;
    try {
        traverse(parse(file.content, {sourceType: 'unambiguous', plugins: ['typescript', 'jsx']}), {
            CallExpression(path) {
                const callee = path.get('callee');
                const receiver = callee.isMemberExpression() ? callee.get('object') : callee;
                if (!receiver.isIdentifier()) return;
                const binding = receiver.scope.getBinding(receiver.node.name)?.path;
                if (binding?.parentPath?.node.source?.value !== 'node:vm') return;
                const vmCall = callee.isIdentifier() ? binding.isImportSpecifier() && binding.node.imported.name === 'runInNewContext'
                    : !callee.node.computed && callee.node.property.name === 'runInNewContext' && (binding.isImportNamespaceSpecifier() || binding.isImportDefaultSpecifier());
                if (!vmCall || !serializedInput(path.get('arguments')[0])) return;
                finding = {file: file.path, severity: 'error', issue: 'The test evaluates the SDK transport string instead of mounting the UI.',
                    evidence: `${file.path}:${path.node.loc.start.line} passes serializeRenderOnLoad() output to node:vm. Evaluation yields a string and attaches no listeners.`,
                    repair: 'For defineRenderOnLoadActions, use resolveRenderOnLoadSource(plugin.renderOnLoad()) from the public SDK. Evaluate that action script once in the fixture VM. Await the result and retain any returned cleanup function for dispose(); invoking it during mount removes listeners. Preserve the original click, storage, approval, process and disposal assertions.'};
                path.stop();
            },
        });
    } catch { /* Syntax failures have separate diagnostics. */ }
    return finding;
}

function readsRenderResult(path, seen = new Set()) {
    path = unwrap(path);
    if (path?.isCallExpression() || path?.isOptionalCallExpression()) {
        const callee = path.get('callee');
        return (callee.isMemberExpression() || callee.isOptionalMemberExpression()) && !callee.node.computed
            && callee.node.property.name === 'renderOnLoad';
    }
    if (!path?.isIdentifier()) return false;
    const binding = path.scope.getBinding(path.node.name);
    if (!binding?.constant || !binding.path.isVariableDeclarator() || seen.has(binding)) return false;
    seen.add(binding);
    return readsRenderResult(binding.path.get('init'), seen);
}

// Source locations are evidence only. The actual SDK declaration is checked
// separately before offering a change to a proposed test.
export function renderActionTestReads(file) {
    if (!isGeneratedTestFile(file.path) || !file.content.includes('renderOnLoad')) return [];
    const reads = [];
    try {
        const ast = parse(file.content, {sourceType: 'unambiguous', plugins: ['typescript', 'jsx']});
        traverse(ast, {
            'MemberExpression|OptionalMemberExpression'(path) {
                const property = path.node.property;
                const name = path.node.computed ? property.value : property.name;
                if (inputFields.has(name) && readsRenderResult(path.get('object'))) reads.push({field: name, line: property.loc.start.line});
            },
            BinaryExpression(path) {
                if (path.node.operator === 'in' && inputFields.has(path.node.left.value) && readsRenderResult(path.get('right'))) {
                    reads.push({field: path.node.left.value, line: path.node.loc.start.line});
                }
            },
            VariableDeclarator(path) {
                if (path.node.id.type !== 'ObjectPattern' || !readsRenderResult(path.get('init'))) return;
                for (const property of path.node.id.properties) {
                    const name = property.key?.name || property.key?.value;
                    if (inputFields.has(name)) reads.push({field: name, line: property.loc.start.line});
                }
            },
        });
    } catch { /* Other validation stages own syntax errors. */ }
    return reads;
}

export function implicatedRenderTest(recovery, file, reads) {
    if (!reads.length) return false;
    const locations = new Set();
    for (const message of recovery.diagnostics) {
        for (const match of message.split(file.path + ':').slice(1)) {
            const line = /^(\d+):\d+/.exec(match);
            if (line) locations.add(Number(line[1]));
        }
    }
    return reads.some(read => locations.has(read.line));
}

export async function lookupRenderActionContract(lookupSdk) {
    if (!lookupSdk) return '';
    const [type, helper] = await Promise.all(['RenderOnLoadModule', 'defineRenderOnLoadActions'].map(async symbol => {
        const evidence = await lookupSdk(symbol);
        return Array.from(String(evidence || '').matchAll(/^SDK File: [^\n]+\.d\.ts\n(?:Symbols: [^\n]*\n)?```typescript\n([\s\S]*?)\n```/gm), match => match[1]).join('\n');
    }));
    const declaration = /export\s+type\s+RenderOnLoadModule\s*=\s*\{[^{}]{1,1500}\}\s*;/.exec(type || '')?.[0];
    const signature = /export\s+declare\s+function\s+defineRenderOnLoadActions\s*\(\s*\w+\s*:\s*RenderOnLoadActionBindingsModuleOptions\s*\)\s*:\s*RenderOnLoadModule\s*;/.exec(helper || '')?.[0];
    if (!signature || !declaration || !/\bsource\s*:/.test(declaration)
        || /\b(?:handlers|bindings)\s*\??\s*:|\[\s*\w+\s*:/.test(declaration)) return '';
    return signature + '\n' + declaration;
}
