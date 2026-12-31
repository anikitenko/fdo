import {parse} from '@babel/parser';
import {getOuterBindingIdentifiers, traverseFast} from '@babel/types';

// Read the published modules as syntax only. The frontend bundle must never
// execute in the desktop host. Unknown CommonJS loaders provide no evidence.
function esmNames(body) {
    const names = [];
    for (const statement of body) {
        if (statement.type !== 'ExportNamedDeclaration' || statement.source) continue;
        if (statement.declaration) names.push(...Object.keys(getOuterBindingIdentifiers(statement.declaration)));
        for (const {exported} of statement.specifiers) names.push(exported.name ?? exported.value);
    }
    return names;
}

const property = node => node?.computed ? node.property.value : node?.property?.name;
const moduleExports = node => node?.type === 'MemberExpression' && node.object.name === 'module' && property(node) === 'exports';
function keys(object) {
    if (object?.type !== 'ObjectExpression' || object.properties.some(p =>
        p.computed || !p.key || ['get', 'set'].includes(p.kind) || (p.key.name ?? p.key.value) === '__proto__')) return;
    return object.properties.map(p => p.key.name ?? p.key.value);
}

function mentions(node, names) {
    return traverseFast(node, child => {
        if (child.type === 'Identifier' && names.includes(child.name)) return traverseFast.stop;
    });
}

const variable = (body, name) => body.flatMap(s => s.declarations || []).find(d => d.id.name === name)?.init;

// Both SDK bundles use webpack harmony getters. Only the actual entry
// module contributes names, never similarly named exports of nested modules.
function webpackNames(body) {
    const output = body.at(-1)?.expression;
    if (output?.type !== 'AssignmentExpression' || output.operator !== '=' || !moduleExports(output.left) ||
        output.right.name !== '__webpack_exports__') return [];
    const start = variable(body, '__webpack_exports__');
    if (start?.type === 'CallExpression' && start.callee.name === '__webpack_require__') {
        const modules = variable(body, '__webpack_modules__');
        const entry = modules?.properties?.find(p => p.key?.value === start.arguments[0]?.value);
        if (body.at(-2)?.declarations?.[0]?.init !== start) return [];
        body = entry?.body?.body || entry?.value?.body?.body || [];
    } else {
        if (start?.type !== 'ObjectExpression' || start.properties.length) return [];
        body = body.slice(body.findIndex(s => s.declarations?.[0]?.init === start) + 1, -1);
    }
    let definition;
    for (const statement of body) {
        if (!mentions(statement, ['__webpack_exports__'])) continue;
        const call = statement.expression;
        if (call?.type !== 'CallExpression' || call.callee.object?.name !== '__webpack_require__' ||
            call.arguments[0]?.name !== '__webpack_exports__') return [];
        if (property(call.callee) === 'r' && call.arguments.length === 1) continue;
        if (property(call.callee) !== 'd' || call.arguments.length !== 2 || definition ||
            mentions(call.arguments[1], ['__webpack_exports__'])) return [];
        definition = call.arguments[1];
    }
    return keys(definition) ?? [];
}

// Interpret only straight-line writes to a known exports object. Replacing
// module.exports detaches the original exports alias. Unknown mutations,
// references escaping through an alias or call, and branches give no proof.
function cjsNames(body) {
    const single = body.length === 1 && body[0].expression;
    if (single?.type === 'CallExpression' && single.callee.body?.type === 'BlockStatement')
        return webpackNames(single.callee.body.body);
    let names = new Set(), attached = true;
    // In a CommonJS wrapper, top-level this and arguments[0] also alias
    // the original exports. Ordinary functions introduce their own this.
    const referencesExports = node => mentions(node, ['module', 'exports', 'arguments', 'eval']) ||
        traverseFast(node, child => {
            if (child.type === 'ThisExpression') return traverseFast.stop;
            if (['FunctionExpression', 'FunctionDeclaration', 'ClassMethod', 'ObjectMethod'].includes(child.type)
                && !child.computed) return traverseFast.skip;
        });
    for (const statement of body) {
        if (statement.type === 'EmptyStatement') continue;
        if (['VariableDeclaration', 'FunctionDeclaration', 'ClassDeclaration'].includes(statement.type)
            && !referencesExports(statement)) continue;
        const op = statement.expression;
        const remove = op?.type === 'UnaryExpression' && op.operator === 'delete';
        if (!remove && !(op?.type === 'AssignmentExpression' && op.operator === '=')) return [];
        const target = remove ? op.argument : op.left;
        if (!remove && target.name === 'exports' && moduleExports(op.right)) {
            attached = true;
            continue;
        }
        if (!remove && referencesExports(op.right)) return [];
        if (moduleExports(target)) {
            const replacement = !remove && keys(op.right);
            if (!replacement) return [];
            names = new Set(replacement);
            attached = false;
            continue;
        }
        if (target.type !== 'MemberExpression' ||
            !(moduleExports(target.object) || target.object.name === 'exports')) return [];
        const name = property(target);
        if (typeof name !== 'string' || name === '__proto__') return [];
        if (target.object.name === 'exports' && !attached) continue;
        if (remove) names.delete(name);
        else names.add(name);
    }
    return names;
}

// Cache only bounded public name sets by immutable content, never by path
// or timestamps. Each fresh validation still reads and hashes both modules.
const cache = new Map();
export function runtimeNames(format, bytes, digest) {
    const key = format + digest;
    if (cache.has(key)) return cache.get(key);
    const esm = format === 'import';
    let names;
    try {
        const {program} = parse(bytes.toString('utf8'), {sourceType: esm ? 'module' : 'script', attachComment: false});
        names = new Set(esm ? esmNames(program.body) : cjsNames(program.body));
    } catch { return new Set(); }
    if (cache.size >= 12) cache.clear();
    cache.set(key, names);
    return names;
}
