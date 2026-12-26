import {parse} from '@babel/parser';
import {getOuterBindingIdentifiers, isFunction, traverseFast} from '@babel/types';
import traverseModule from '@babel/traverse';
import {isGeneratedTestFile} from './generatedWorkspaceTestDiagnostics';
import {resolveGeneratedImport} from './generatedWorkspaceImports';

const traverse = traverseModule.default || traverseModule;
// Hard bounds for the in-memory graph and the existing serialized supplement.
// Exceeding a bound stops the request. No partial closure is admitted.
const maxModules = 256;
const maxCharacters = 2_000_000;
const maxStatements = 16000;
const maxEdges = 64000;
const maxSupplement = 24000;
const script = /\.[cm]?[jt]sx?$/i;
const name = (node) => node?.name ?? node?.value;
const bridges = new Set(['registerHandler', 'createBackendReq', 'defineRenderOnLoadActions', 'DOMInput']);
const wireKeys = new Set(['payload', 'content', 'args']);
const channelKeys = new Set(['handler', 'channel', 'topic']);
const text = (node) =>
    node?.type === 'StringLiteral'
        ? node.value
        : node?.type === 'TemplateLiteral' && !node.expressions.length
          ? node.quasis[0].value.cooked
          : undefined;

// Follow immutable references at their actual use sites, including each
// initializer in its own lexical scope. Never evaluate calls or expressions.
function referenceResolver(references, byStatement) {
    const resolved = new Map();
    function follow(node, chain) {
        while (node) {
            if (['TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression'].includes(node.type)) {
                node = node.expression;
                continue;
            }
            if (node.type === 'MemberExpression' || node.type === 'OptionalMemberExpression')
                return {method: node.computed ? text(node.property) : name(node.property)};
            if (node.type !== 'Identifier') return {literal: text(node)};
            const binding = references.get(node);
            if (!binding) return {method: node.name};
            if (!binding.constant || chain.has(binding)) return {};
            if (resolved.has(binding)) return resolved.get(binding);
            chain.add(binding);
            const declaration = binding.path.node;
            if (binding.kind === 'module') {
                return {
                    method: name(declaration.imported) || node.name,
                    imported: byStatement.get(binding.path.parent),
                };
            }
            if (declaration.type !== 'VariableDeclarator') return {};
            if (declaration.id.type === 'ObjectPattern') {
                const field = declaration.id.properties.find((item) => item.value === binding.identifier);
                return {method: field?.computed ? text(field.key) : name(field?.key)};
            }
            if (declaration.id.type !== 'Identifier') return {};
            node = declaration.init;
        }
        return {};
    }
    return (node) => {
        const chain = new Set();
        const result = follow(node, chain);
        for (const binding of chain) resolved.set(binding, result);
        return result;
    };
}

// Keep statements whole. In particular, neither a typed return nor an
// annotated initializer is a substitute for the validator's implementation.
function describe({path, content}) {
    let ast;
    try {
        ast = parse(content, {
            sourceType: 'unambiguous',
            allowUndeclaredExports: true,
            errorRecovery: true,
            plugins: ['typescript', 'jsx', 'decorators-legacy'],
        });
    } catch {
        // A file under repair may not parse yet. Keep opaque dependencies
        // whole when referenced, leaving syntax diagnostics to validation.
        return {path, content, opaque: true, rows: []};
    }
    const bindings = new Map();
    const references = new WeakMap();
    const rows = ast.program.body.map((statement) => {
        const declaration = statement.declaration || statement;
        const row = {
            path,
            statement,
            refs: new Set(),
            exports: new Set(),
            fields: new Set(),
            inputs: new Set(),
            outputs: new Set(),
            channels: [],
            calls: [],
            literals: new Set(),
        };
        for (const key of Object.keys(getOuterBindingIdentifiers(declaration))) {
            bindings.set(key, row);
            if (statement.type === 'ExportNamedDeclaration') row.exports.add(key);
        }
        if (declaration.id?.name) {
            bindings.set(declaration.id.name, row);
            if (statement.type === 'ExportNamedDeclaration') row.exports.add(declaration.id.name);
        }
        if (statement.type === 'ExportDefaultDeclaration') row.exports.add('default');
        if (statement.type === 'ExportAllDeclaration') row.exports.add('*');
        for (const spec of statement.specifiers || []) {
            if (spec.exported) row.exports.add(name(spec.exported));
            if (!statement.source) row.refs.add(name(spec.local));
            if (spec.type.startsWith('Import')) bindings.set(spec.local.name, row);
        }
        for (const variable of declaration.declarations || []) {
            if (variable.id.name && text(variable.init)) row.literals.add(text(variable.init));
        }
        traverseFast(statement, (node) => {
            if (node.type === 'UnaryExpression' && node.operator === 'typeof') row.guard = true;
            if (isFunction(node))
                for (const param of node.params) {
                    if (wireKeys.has(param.name)) row.fields.add(param.name);
                    traverseFast(param, (part) => {
                        if (part.type === 'TSUnknownKeyword') row.unknown = true;
                        if (part.type === 'ObjectProperty' || part.type === 'TSPropertySignature') {
                            const field = name(part.key);
                            if (field) row.inputs.add(field);
                        }
                    });
                }
            if (node.type === 'ObjectExpression')
                for (const property of node.properties) {
                    const field = name(property.key);
                    if (field) row.outputs.add(field);
                }
            if (
                node.type === 'ObjectProperty' ||
                node.type === 'TSPropertySignature' ||
                node.type === 'MemberExpression' ||
                node.type === 'OptionalMemberExpression'
            ) {
                const key = name(node.key || node.property);
                if (wireKeys.has(key)) row.fields.add(key);
                if (channelKeys.has(key) && node.value) row.channels.push(node.value);
            }
            if (['CallExpression', 'OptionalCallExpression', 'NewExpression'].includes(node.type)) row.calls.push(node);
        });
        return row;
    });
    const byStatement = new Map(rows.map((row) => [row.statement, row]));
    // Resolve lexical references, not text in comments, strings, or locals
    // shadowing an import. TypeScript type-only declarations may lack a binding.
    // A rejected draft can contain duplicate declarations. Babel cannot
    // build scopes for these. Keep conservative syntax references instead.
    try {
        traverse(ast, {
            ReferencedIdentifier(p) {
                const key = p.node.name;
                const binding = p.scope.getBinding(key);
                if (binding) references.set(p.node, binding);
                if (!bindings.has(key) && binding?.kind !== 'param') return;
                const root = p.findParent((parent) => parent.parentPath?.isProgram());
                const row = byStatement.get(root?.node);
                if (!row) return;
                if (binding?.kind === 'param') row.usesInput = true;
                if (!binding || binding.scope.path.isProgram()) row.refs.add(key);
            },
        });
    } catch (error) {
        if (!error.message?.includes('Duplicate declaration')) throw error;
        for (const row of rows)
            traverseFast(row.statement, (node) => {
                if (node.type === 'Identifier' && bindings.has(node.name)) row.refs.add(node.name);
            });
    }
    // Resolve before releasing the Babel scopes. Cache only the method,
    // literal or import statement needed by the workspace graph.
    const resolve = referenceResolver(references, byStatement);
    for (const row of rows) {
        row.channels = row.channels.map(resolve);
        row.calls = row.calls.map(({callee, arguments: args}) => ({
            method: resolve(callee).method,
            channel: resolve(args[0]),
        }));
    }
    return {path, content, rows, bindings};
}

function closure(roots, links) {
    const seen = new Set(roots);
    for (const row of seen) for (const dep of links.get(row) || []) seen.add(dep);
    return seen;
}

function limit(target) {
    return Object.assign(
        new Error(
            'Required workspace runtime contracts for ' +
                target +
                ' exceed the evidence limit. Narrow the repair scope before sending. No provider request was sent for this file.',
        ),
        {code: 'CONTEXT_LIMIT'},
    );
}

function connect(rows, modules, target) {
    const paths = new Set(modules.keys());
    let edges = 0;
    const dependencies = new Map(),
        callers = new Map();
    const link = (row, dep) => {
        if (!dep || dep === row) return;
        if (++edges > maxEdges) throw limit(target);
        if (!dependencies.has(row)) dependencies.set(row, new Set());
        if (!callers.has(dep)) callers.set(dep, new Set());
        dependencies.get(row).add(dep);
        callers.get(dep).add(row);
    };
    const opaque = new Map();
    const signals = new Map();
    for (const row of rows) {
        const {statement, path} = row;
        const bindings = modules.get(path)?.bindings;
        for (const key of row.refs) link(row, bindings?.get(key));
        const source = statement.source?.value;
        if (typeof source === 'string') {
            const imported = modules.get(resolveGeneratedImport(path, source, paths));
            const names = new Set(
                statement.specifiers?.map((spec) =>
                    spec.type === 'ImportDefaultSpecifier'
                        ? 'default'
                        : spec.type === 'ImportNamespaceSpecifier'
                          ? '*'
                          : name(spec.imported || spec.local),
                ),
            );
            if (imported?.opaque) opaque.set(row, imported.path);
            for (const dep of imported?.rows || []) {
                if (
                    !names.size ||
                    names.has('*') ||
                    dep.exports.has('*') ||
                    [...dep.exports].some((key) => names.has(key))
                )
                    link(row, dep);
            }
        }
        const channels = [...row.channels];
        let bridge = false,
            ui = false;
        for (const {method, channel} of row.calls) {
            if (bridges.has(method)) bridge = true;
            if (method === 'defineRenderOnLoadActions' || method === 'DOMInput') ui = true;
            if (
                [
                    'registerHandler',
                    'on',
                    'emit',
                    'subscribe',
                    'publish',
                    'send',
                    'DOMInput',
                    'getElementById',
                ].includes(method) ||
                (method === 'createBackendReq' && channel.literal !== 'UI_MESSAGE')
            )
                channels.push(channel);
        }
        signals.set(row, {bridge, ui, channels});
    }
    return {dependencies, callers, signals, opaque};
}

// One cache per staged operation. A completed source replaces its old
// version even on a revisit. No filesystem resolution or code execution.
export function createRuntimeContractDiscovery() {
    const cache = new Map();
    return ({target, existing, completed, rejectedSource, scoped, prompt}) => {
        if (!target || !script.test(target)) return [];
        const files = new Map();
        for (const file of [...existing, ...completed]) {
            if (script.test(file.path) && (!isGeneratedTestFile(file.path) || file.path === target))
                files.set(file.path, file);
        }
        if (files.size > maxModules || [...files.values()].reduce((n, f) => n + f.content.length, 0) > maxCharacters)
            throw limit(target);
        const modules = new Map();
        const supplied = new Set();
        for (const file of files.values()) {
            if (cache.get(file.path)?.content !== file.content) cache.set(file.path, describe(file));
            modules.set(file.path, cache.get(file.path));
            // Only deduplicate a complete reference in this actual request.
            // Focused and isolated retries may omit the usual repair section.
            if (prompt.includes(`File: ${file.path}\n${file.content}\nEND REFERENCE FILE`)) supplied.add(file.path);
        }
        const rows = [...modules.values()].flatMap((mod) => mod.rows);
        if (rejectedSource) rows.push(...describe({path: target, content: rejectedSource}).rows);
        if (rows.length > maxStatements) throw limit(target);
        const generated = new Set(completed.map((file) => file.path));
        const {dependencies, callers, signals, opaque} = connect(rows, modules, target);
        const roots = rows.filter((row) => row.path === target);

        const targets = closure(roots, dependencies);
        const consumers = closure(roots, callers);
        const resolved = new Map();
        let literalSteps = 0;
        const labels = (row) => {
            if (resolved.has(row)) return resolved.get(row);
            const values = new Set();
            for (const {literal, imported} of signals.get(row).channels) {
                if (literal) values.add(literal);
                if (!imported) continue;
                for (const dep of closure([imported], dependencies)) {
                    if (++literalSteps > maxEdges) throw limit(target);
                    for (const value of dep.literals) values.add(value);
                }
            }
            resolved.set(row, values);
            return values;
        };
        const channels = new Set(),
            fields = new Set(),
            inputs = new Set(),
            outputs = new Set();
        for (const row of new Set([...targets, ...consumers])) {
            if (signals.get(row).ui && row.path !== target) continue;
            for (const key of labels(row)) channels.add(key);
            for (const key of row.fields) fields.add(key);
            if (row.unknown) for (const key of row.inputs) inputs.add(key);
            for (const key of row.outputs) outputs.add(key);
        }
        const selected = new Set();
        const forwarded = new Set();
        const overlaps = (left, right) => [...left].some((key) => right.has(key));
        // A concrete route takes precedence over a generic payload field.
        // Never mix a second registration's data into a known channel.
        const namedPeer =
            channels.size &&
            rows.some((row) => !targets.has(row) && !consumers.has(row) && overlaps(labels(row), channels));
        for (const row of rows) {
            const {bridge, ui} = signals.get(row);
            const routes = labels(row);
            if (row.path === target) continue;
            const linked =
                channels.size && (routes.size || namedPeer)
                    ? overlaps(routes, channels)
                    : overlaps(row.fields, fields) ||
                      (row.unknown && overlaps(row.inputs, outputs)) ||
                      overlaps(row.outputs, inputs);
            const endpoint = bridge || (row.unknown && row.exports.size) || row.fields.size || routes.size;
            // An action map may call every tool in a project. Its declaration
            // and bindings are evidence, not every tool's implementation.
            if (ui && !linked && supplied.has(row.path)) continue;
            const referenced = endpoint && (targets.has(row) || (!ui && consumers.has(row)));
            // A new consumer has no source yet. Keep established bridges and
            // public validators even when no literal channel is available.
            const unqualified = !routes.size && !row.fields.size && !channels.size && !fields.size;
            const validator = row.unknown && row.usesInput && row.exports.size;
            const prior =
                generated.has(row.path) && (scoped ? validator && row.guard && unqualified : bridge || validator);
            if (linked || referenced || prior) selected.add(row);
            if (linked && !routes.size) forwarded.add(row);
        }
        // Follow an unqualified payload through type imports, forwarding
        // functions and re-exports up to its caller or named registration.
        // Do this before adding implementation dependencies, so unrelated
        // users of a shared constant don't become part of the contract.
        for (const row of forwarded)
            for (const caller of callers.get(row) || []) {
                if (caller.path === target) continue;
                const routes = labels(caller);
                if (channels.size && routes.size && !overlaps(routes, channels)) continue;
                selected.add(caller);
                if (!routes.size) forwarded.add(caller);
            }
        // Stop at the editable module. Its current source already travels in
        // the repair request and must not pull unrelated siblings back in.
        for (const row of selected)
            for (const dep of dependencies.get(row) || []) {
                if (dep.path !== target) selected.add(dep);
            }
        const whole = new Set([...selected].map((row) => opaque.get(row)).filter(Boolean));
        const contracts = [];
        for (const mod of modules.values()) {
            if (mod.path === target || supplied.has(mod.path)) continue;
            const included = mod.rows.filter((row) => selected.has(row));
            if (!included.length && !whole.has(mod.path)) continue;
            const source =
                included.length === mod.rows.length
                    ? mod.content
                    : included.map(({statement}) => mod.content.slice(statement.start, statement.end)).join('\n');
            contracts.push([mod.path, source]);
        }
        if (JSON.stringify(contracts).length > maxSupplement) throw limit(target);
        return contracts;
    };
}
