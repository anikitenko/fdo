import { isGeneratedTestFile } from './generatedWorkspaceTestDiagnostics';
import { parse } from '@babel/parser';
import { inferFieldRole } from '../../ai/gateway/fieldRole.cjs';
import { resolveGeneratedImport } from './generatedWorkspaceImports';

// Follow direct, typed argument flows only. Restrict analysis to modules that
// are already visible in this repair. No imports are loaded or executed.
const id = (node) =>
    node?.type === 'Identifier' && /^[a-zA-Z_$][\w$]{0,63}$/.test(node.name) ? node.name : undefined;

function describe(member) {
    const name = id(member.key);
    if (!name || member.computed || member.type !== 'TSPropertySignature') return;
    const comment = member.leadingComments?.at(-1);
    const label =
        comment?.type === 'CommentBlock' && comment.value.startsWith('*') ? comment.value.split('@')[0] : '';
    return { name, description: name + ' ' + label };
}

export function workspaceFieldRoles(files, target, goal) {
    if (!goal || !files.length || (target !== undefined && !files.some((f) => f.path === target))) return;
    try {
        const modules = new Map(
            files.map((file) => [
                file.path,
                parse(file.content, { sourceType: 'module', plugins: ['typescript', 'jsx'] }).program.body,
            ]),
        );
        const paths = new Set(modules.keys());
        const flows = [];
        for (const [path, nodes] of modules) {
            const imports = new Map();
            for (const node of nodes)
                if (node.type === 'ImportDeclaration') {
                    const source = resolveGeneratedImport(path, node.source.value, paths);
                    for (const spec of node.specifiers)
                        if (spec.type === 'ImportSpecifier')
                            imports.set(spec.local.name, {
                                source,
                                name: id(spec.imported),
                                typeOnly: node.importKind === 'type' || spec.importKind === 'type',
                            });
                }
            function resolve(name, value = false) {
                const ref = imports.get(name);
                if ((value && ref?.typeOnly) || (ref && !ref.name)) return;
                const body = ref ? modules.get(ref.source) : nodes;
                const matches = body?.filter(
                    (n) =>
                        n.type === 'ExportNamedDeclaration' && id(n.declaration?.id) === (ref ? ref.name : name),
                );
                if (matches?.length === 1) return matches[0].declaration;
            }
            for (const node of nodes) {
                const fn = node.type === 'ExportNamedDeclaration' ? node.declaration : node;
                if (fn?.type !== 'FunctionDeclaration' || fn.typeParameters || fn.params.some((p) => !id(p)))
                    continue;
                const statements = fn.body.body;
                const last = statements.at(-1);
                const call =
                    last?.type === 'ReturnStatement'
                        ? last.argument
                        : last?.type === 'ExpressionStatement'
                          ? last.expression
                          : null;
                if (
                    call?.type !== 'CallExpression' ||
                    !id(call.callee) ||
                    fn.params.some((p) => p.name === call.callee.name)
                )
                    continue;
                const op = resolve(call.callee.name, true);
                if (op?.type !== 'FunctionDeclaration' || op === fn) continue;
                // Only immutable, straight-line aliases before the final call.
                const aliases = new Map();
                for (const s of statements.slice(0, -1)) {
                    const a = s.declarations?.[0];
                    if (
                        s.type !== 'VariableDeclaration' ||
                        s.kind !== 'const' ||
                        s.declarations.length !== 1 ||
                        !id(a.id) ||
                        a.init?.type !== 'MemberExpression' ||
                        a.init.computed
                    )
                        break;
                    aliases.set(a.id.name, a.init);
                }
                if (aliases.size !== statements.length - 1 || aliases.has(call.callee.name)) continue;
                for (const [index, arg] of call.arguments.entries()) {
                    const read = aliases.get(id(arg)) || arg;
                    if (
                        read.type !== 'MemberExpression' ||
                        read.computed ||
                        !id(read.object) ||
                        !id(read.property)
                    )
                        continue;
                    const param = fn.params.find((p) => p.name === read.object.name);
                    const type = param?.typeAnnotation?.typeAnnotation;
                    if (type?.type !== 'TSTypeReference' || type.typeParameters || !id(type.typeName)) continue;
                    const model = resolve(id(type.typeName));
                    if (!model || model.extends?.length || model.typeParameters) continue;
                    const members =
                        model.type === 'TSInterfaceDeclaration'
                            ? model.body.body
                            : model.type === 'TSTypeAliasDeclaration'
                              ? model.typeAnnotation.members
                              : null;
                    if (!members || members.length > 32 || members.some((m) => !describe(m))) continue;
                    const fields = members.map(describe);
                    if (!fields.some((f) => f.name === read.property.name)) continue;
                    const parameter = id(op.params[index]);
                    if (!parameter) continue;
                    if (flows.length >= 64) return;
                    flows.push({
                        path,
                        caller: id(fn.id),
                        op,
                        model,
                        index,
                        fields,
                        parameter,
                        field: read.property.name,
                    });
                }
            }
        }
        const evidence = [];
        for (const flow of flows.filter((f) => target === undefined || f.path === target)) {
            const peers = flows.filter(
                (f) => f !== flow && f.op === flow.op && f.model === flow.model && f.index === flow.index,
            );
            const parameter = inferFieldRole(flow.parameter, flow.fields);
            if (!parameter) continue;
            const votes = peers.map((p) => p.field);
            const role = inferFieldRole(goal, flow.fields, votes);
            if (parameter.field && role?.field && parameter.field !== role.field) {
                evidence.push({
                    caller: flow.caller,
                    operation: id(flow.op.id),
                    parameter: flow.parameter,
                    current: flow.field,
                    status: 'conflict',
                });
                continue;
            }
            if (!role || role.status === 'ambiguous') continue;
            evidence.push({
                caller: flow.caller,
                operation: id(flow.op.id),
                parameter: flow.parameter,
                current: flow.field,
                ...role,
                ...(role.field && { alignment: role.field === flow.field ? 'matched' : 'different' }),
            });
        }
        if (evidence.length) return evidence;
    } catch {
        /* Malformed or unresolved sources provide no evidence. */
    }
}

// The candidate-only feedback channel is deliberately narrower than the
// workspace context. Never forward its identifiers, comments or source.
export function fieldRetryAdvice(candidate, goal) {
    if (!goal || candidate.length > 32 || candidate.reduce((size, f) => size + f.content.length, 0) > 64000)
        return;
    const files = candidate.filter((file) => !isGeneratedTestFile(file.path) && /\.[cm]?tsx?$/.test(file.path));
    const evidence = workspaceFieldRoles(files, undefined, goal);
    if (evidence?.some((flow) => flow.status === 'conflict'))
        return 'The last draft has conflicting field-role evidence. Compare typed callers with the current requirement before reusing a binding.';
    if (evidence?.some((flow) => flow.alignment === 'different'))
        return 'A typed call in the last draft may read the wrong field. Hold the operation fixed and vary one field at a time. Check both the output and the resulting state.';
}
