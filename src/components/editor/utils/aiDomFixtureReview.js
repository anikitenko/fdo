import {parse} from '@babel/parser';
import traverseModule from '@babel/traverse';
import {resolveGeneratedImport} from '../../../utils/plugins/validation/generatedWorkspaceImports';
import {isGeneratedTestFile, isImplementationRepairPath} from '../../../utils/plugins/validation/generatedWorkspaceTestDiagnostics';
import {formatPlanFiles} from './aiCodingAgentPlanRepair';

const traverse = traverseModule.default || traverseModule;
const parseModule = source => parse(source, {sourceType: 'unambiguous', plugins: ['typescript', 'jsx', 'decorators-legacy']});

function guardedAttributeRead(source) {
    if (!source.content.includes('hasAttribute')) return null;
    let line = null;
    traverse(parseModule(source.content), {
        CallExpression(path) {
            const {callee, arguments: args} = path.node;
            if (callee.type !== 'MemberExpression' || callee.computed || callee.property.name !== 'hasAttribute'
                || args.length !== 1 || args[0].value !== 'disabled') return;
            const onLoad = path.findParent(parent =>
                (parent.isClassMethod() || parent.isObjectMethod()) && parent.node.key.name === 'renderOnLoad'
                || parent.isCallExpression() && parent.node.callee.name === 'defineRenderOnLoadActions');
            // A named handler can also be defined outside the on-load method.
            const elementParam = callee.object.type === 'Identifier' && path.scope.getBinding(callee.object.name);
            const handlerElement = elementParam?.kind === 'param' && elementParam.path.isObjectPattern()
                && elementParam.path.node.properties.some(p => p.key?.name === 'element' && p.value?.name === callee.object.name);
            if (!onLoad && !handlerElement) return;
            line = path.node.loc.start.line;
            path.stop();
        },
    });
    return line;
}

// A known nullable getter allows us to implement presence without knowing the value.
// Limit the rewrite to a plain EventTarget subclass with its own Map-backed getter.
function attributeGetter(binding) {
    if (!binding?.constant || !binding.path.isClassDeclaration()) return null;
    const declaration = binding.path.node;
    if (declaration.superClass?.name !== 'EventTarget' || binding.path.scope.getBinding('EventTarget')) return null;
    const members = declaration.body.body;
    if (members.some(member => member.computed || member.key?.name === 'hasAttribute' || member.key?.value === 'hasAttribute')) return null;
    const getter = members.find(member => member.type === 'ClassMethod' && member.kind === 'method'
        && !member.static && !member.async && !member.generator && member.key.name === 'getAttribute');
    const param = getter?.params[0];
    if (getter?.params.length !== 1 || param.type !== 'Identifier' || getter.body.body.length !== 1) return null;
    const returned = getter.body.body[0];
    const expr = returned.argument;
    if (returned.type !== 'ReturnStatement' || expr?.type !== 'LogicalExpression' || expr.operator !== '??'
        || expr.right.type !== 'NullLiteral' || expr.left.type !== 'CallExpression') return null;
    const {callee, arguments: args} = expr.left;
    if (args.length !== 1 || args[0].type !== 'Identifier' || args[0].name !== param.name
        || callee.type !== 'MemberExpression' || callee.computed || callee.property.name !== 'get') return null;
    const field = callee.object;
    if (field.type !== 'MemberExpression' || field.computed || field.object.type !== 'ThisExpression') return null;
    return members.some(member => member.type === 'ClassProperty' && !member.static && member.key.name === field.property.name
        && member.value?.type === 'NewExpression' && member.value.callee.name === 'Map' && !binding.path.scope.getBinding('Map')) ? getter : null;
}

function inspectFixture(file, candidate) {
    const classes = new Set();
    const dependencies = new Set();
    const paths = new Set(candidate.map(source => source.path));
    const addImport = specifier => {
        if (typeof specifier === 'string' && specifier.startsWith('.')) dependencies.add(resolveGeneratedImport(file.path, specifier, paths));
    };
    traverse(parseModule(file.content), {
        ObjectProperty(path) {
            if (!path.parentPath.isObjectExpression() || path.node.computed || path.node.key.name !== 'Element') return;
            const value = path.get('value');
            if (value.isIdentifier()) classes.add(value.scope.getBinding(value.node.name));
        },
        ImportDeclaration({node}) { if (node.importKind !== 'type') addImport(node.source.value); },
        CallExpression(path) {
            const {callee, arguments: args} = path.node;
            if (args.length === 1 && (callee.type === 'Import' || callee.type === 'Identifier' && callee.name === 'require' && !path.scope.getBinding('require'))) addImport(args[0].value);
        },
    });
    if (classes.size !== 1) return null;
    const getter = attributeGetter([...classes][0]);
    if (!getter) return null;
    for (const source of candidate) {
        if (!dependencies.has(source.path) || !isImplementationRepairPath(source.path)) continue;
        const line = guardedAttributeRead(source);
        if (line) return {getter, source, line};
    }
    return null;
}

export function domFixtureReview({candidate, files, diagnostics}) {
    for (const file of candidate) {
        if (!isGeneratedTestFile(file.path) || !file.content.includes('getAttribute') || !file.content.includes('Element')
            || !file.content.includes('runInNewContext')
            || !diagnostics.some(message => message.startsWith(file.path + ': Generated tests failed'))) continue;
        let match;
        try { match = inspectFixture(file, candidate); } catch { continue; } // Syntax diagnostics take precedence.
        if (!match) continue;
        const {getter, source, line} = match;
        const before = file.content;
        const typed = /\.[cm]?tsx?$/.test(file.path);
        const method = typed ? 'hasAttribute(name: string): boolean' : 'hasAttribute(name)';
        const indent = before.slice(before.lastIndexOf('\n', getter.start - 1) + 1, getter.start);
        const separator = /^[ \t]*$/.test(indent) ? (before.includes('\r\n') ? '\r\n' : '\n') + indent : ' ';
        const after = before.slice(0, getter.start) + method + ' { return this.getAttribute(name) !== null; }' + separator + before.slice(getter.start);
        const merged = new Map(files.map(item => [item.path, item]));
        merged.set(file.path, {...file, content: after});
        return {paths: [file.path], reviewTestSetup: true,
            fixtureExplanation: `${file.path} substitutes a DOM Element with getAttribute() but no hasAttribute(). The on-load code at ${source.path}:${line} calls hasAttribute("disabled"). Review the local fixture correction, then run the tests to check its effect.`,
            testPreview: {name: file.path, before, after, merged: formatPlanFiles([...merged.values()]), title: 'Review test setup change'}};
    }
    return null;
}
