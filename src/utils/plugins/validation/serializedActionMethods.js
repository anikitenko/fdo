import {parse} from '@babel/parser';
import traverseModule from '@babel/traverse';
import {traverseFast} from '@babel/types';

const traverse = traverseModule.default || traverseModule;
const factories = new Set(['defineRenderOnLoadActions', 'createRenderOnLoadActionsSource']);

// SDK serialization embeds Function.toString() in an expression. Method
// shorthand is valid in an object literal but not in that expression.
export function normalizeSerializedActionMethods(path, content) {
    if (!/\.[cm]?[jt]sx?$/.test(path) || !content.includes('RenderOnLoadActions')) return content;
    const edits = [];
    try {
        const ast = parse(content, {sourceType: 'unambiguous', plugins: ['typescript', 'jsx', 'decorators-legacy']});
        traverse(ast, {CallExpression(call) {
            const callee = call.get('callee');
            if (!callee.isIdentifier()) return;
            const binding = call.scope.getBinding(callee.node.name)?.path;
            if (!binding?.isImportSpecifier() || binding.parent.source.value !== '@anikitenko/fdo-sdk'
                || !factories.has(binding.node.imported.name)) return;
            const options = call.node.arguments[0];
            if (options?.type !== 'ObjectExpression') return;
            const normalize = method => {
                if (method.type !== 'ObjectMethod' || method.computed || method.generator || method.kind !== 'method'
                    || method.key.type !== 'Identifier' || method.key.name === '__proto__' || method.decorators?.length) return;
                let usesSuper = false;
                traverseFast(method.body, node => { if (node.type === 'Super') usesSuper = true; });
                if (usesSuper) return;
                edits.push({start: method.start, end: method.key.end,
                    text: method.key.name + (method.async ? ': async function' : ': function')});
            };
            for (const property of options.properties) {
                if (property.computed) continue;
                if (property.key?.name === 'setup') normalize(property);
                if (property.key?.name === 'handlers' && property.value?.type === 'ObjectExpression') {
                    for (const method of property.value.properties) normalize(method);
                }
            }
        }});
    } catch { return content; }
    for (const edit of edits.sort((a, b) => b.start - a.start)) {
        content = content.slice(0, edit.start) + edit.text + content.slice(edit.end);
    }
    return content;
}
