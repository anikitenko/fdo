import { parse } from '@babel/parser';
import generatorModule from '@babel/generator';
import { catalog, modules } from './synthesis/programs.cjs';
import { synthesize } from './synthesis/search.cjs';
import { searchCandidates } from './candidateSearch.cjs';
import { canExplore } from './repairCandidates';
import { approvedMigration, comparablePublicChecks, revisionOf } from './repairHistory';
import { resolveGeneratedImport } from '../../plugins/validation/generatedWorkspaceImports';
import { isGeneratedTestFile } from '../../plugins/validation/generatedWorkspaceTestDiagnostics';
import { reviewedRegressionPlan } from '../../plugins/validation/regressionContext';

const generate = generatorModule.default || generatorModule;
const declarations = (source) =>
    parse(source, { sourceType: 'module', plugins: ['typescript', 'jsx'] }).program.body;
const signature = (fn) =>
    generate(
        { ...fn, body: { type: 'BlockStatement', body: [], directives: [] } },
        { compact: true, comments: false },
    ).code;
const imports = (body) => body.filter((node) => node.type === 'ImportDeclaration' && node.importKind !== 'type');
const binding = (node, name) =>
    node.specifiers.some((s) => s.importKind !== 'type' && s.imported?.name === name && s.local.name === name);
const exported = (node) =>
    node.type === 'ExportNamedDeclaration' && node.declaration?.type === 'FunctionDeclaration';
const pathFor = (name) => '/' + name + '.ts';

// Only the approved baseline may identify a contract. Require a complete,
// unambiguous mapping and direct imports in reviewed failing public tests.
export function identifyDomain({ workspace, paths, results, selection }) {
    const scope = paths.filter((path) => path !== '/SKILL.md');
    if (!scope.length || scope.length > 2 || !results.some((r) => r.passed && !r.skipped && !r.todo)) return;
    const targets = workspace.filter((file) => scope.includes(file.path));
    if (
        targets.length !== scope.length ||
        targets.some(
            (f) => !f.path.endsWith('.ts') || isGeneratedTestFile(f.path) || Buffer.byteLength(f.content) > 64000,
        )
    )
        return;
    const allowed = selection === undefined ? null : reviewedRegressionPlan(workspace, selection).items;
    try {
        const parsed = targets.map((file) => ({ file, body: declarations(file.content) }));
        const matches = [];
        for (const [id, rule] of Object.entries(catalog)) {
            const parts = rule.build(0, 0);
            if (parts.length !== scope.length) continue;
            const roles = [];
            for (const { name } of parts) {
                const found = parsed.filter(({ body }) =>
                    body.some((node) => exported(node) && node.declaration.id.name === name),
                );
                if (found.length !== 1) break;
                const [{ file, body }] = found;
                if (
                    id === 'sdk' &&
                    !imports(body).some(
                        (node) => node.source.value === '@anikitenko/fdo-sdk' && binding(node, 'PluginRegistry'),
                    )
                )
                    break;
                const functions = body.filter((node) => exported(node) && node.declaration.id.name === name);
                if (functions.length !== 1) break;
                const fn = functions[0].declaration;
                const contract = declarations(modules(id, [0, 0])[pathFor(name)]).find(exported);
                if (signature(fn) !== signature(contract.declaration)) break;
                roles.push({ name, file, start: fn.body.start, end: fn.body.end });
            }
            if (new Set(roles.map((role) => role.file.path)).size === scope.length) matches.push({ id, roles });
        }
        if (matches.length !== 1) return;
        const [match] = matches;
        const failed = new Set(
            results.filter((row) => row.passed === false && !row.skipped && !row.todo).map((row) => row.file),
        );
        const all = new Set(workspace.map((f) => f.path));
        const linked = new Set();
        for (const test of workspace) {
            if (
                !failed.has(test.path) ||
                !isGeneratedTestFile(test.path) ||
                Buffer.byteLength(test.content) > 64000 ||
                (allowed && !allowed.some((item) => item.path === test.path && !item.partial))
            )
                continue;
            for (const node of imports(declarations(test.content))) {
                const path = resolveGeneratedImport(test.path, node.source.value, all);
                for (const role of match.roles)
                    if (role.file.path === path && binding(node, role.name)) linked.add(path);
            }
        }
        if (linked.size === scope.length) return match;
    } catch {
        /* Unsupported syntax leaves ordinary recovery in charge. */
    }
}

// Use syntax overlap only to order the finite grammar. No tokens from an
// untrusted draft become emitted code, assertions or subsequent prompts.
function initialPlan(domain, files) {
    const tokens = (text) => new Set(text.match(/\w+|[^\s\w]/g));
    const input = domain.roles.map(({ file }) =>
        tokens((files.find((f) => f.path === file.path) ?? file).content),
    );
    let best,
        score = -1;
    for (const a of [0, 1])
        for (const b of [0, 1]) {
            const parts = catalog[domain.id].build(a, b);
            const similarity = parts.reduce((sum, part, i) => {
                const words = tokens(part.body);
                return (
                    sum +
                    [...words].filter((word) => input[i].has(word)).length / new Set([...words, ...input[i]]).size
                );
            }, 0);
            if (similarity > score) {
                score = similarity;
                best = [a, b];
            }
        }
    return best;
}

export async function exploreDomain({ domain, workspace, files, result, state, budget, seen, probe, validate }) {
    const key = revisionOf(['domain', domain.id]);
    if (
        seen.has(key) ||
        files.some((file) =>
            file.path === '/SKILL.md'
                ? !approvedMigration(state, workspace, files)
                : !domain.roles.some((role) => role.file.path === file.path) ||
                  Buffer.byteLength(file.content) > 64000,
        ) ||
        domain.roles.some((role) => !files.some((f) => f.path === role.file.path))
    )
        return;
    const prior = state.history?.best || state.history?.reference;
    const retained = state.history?.best?.executed ?? state.baselineChecks;
    const fromCheckpoint = result.testTimedOut === true;
    const draft = fromCheckpoint ? retained : comparablePublicChecks(workspace, files, result, prior);
    if (
        !draft?.some(([, ok]) => !ok) ||
        draft.length !== retained?.length ||
        draft.some(([key], i) => retained[i][0] !== key)
    )
        return;
    seen.add(key);
    const admit = () => canExplore(budget);
    const start = initialPlan(domain, fromCheckpoint ? (prior?.files ?? workspace) : files);
    const plan = await synthesize(domain.id, start, probe, admit, { failedDraft: true });
    const counts = {
        probes: plan.evaluated + plan.challenges.length,
        counterexamples:
            plan.witnesses.length + plan.challenges.filter((row) => row.refutedBy !== undefined).length,
        ambiguous: plan.status === 'ambiguous',
        fromCheckpoint,
    };
    if (!plan.files) return { ...counts, evaluated: 0, synthesized: 0, gained: 0 };
    const proposal = files.map((file) => {
        if (file.path === '/SKILL.md') return file;
        // Splice only the host-generated block. No workspace body goes to
        // a provider, including parser code containing token assignments.
        const { name, start, end, file: original } = domain.roles.find((role) => role.file.path === file.path);
        const source = plan.files[pathFor(name)];
        const block = declarations(source).find(exported).declaration.body;
        return {
            path: file.path,
            content:
                original.content.slice(0, start) +
                source.slice(block.start, block.end) +
                original.content.slice(end),
        };
    });
    // Validate every role together on the original workspace. Public probes
    // cannot stand in for the real checks or authorize Apply.
    const alternatives = [{ id: revisionOf(proposal) }];
    const search = await searchCandidates({
        draft,
        retained,
        alternatives,
        limit: alternatives.length,
        admit,
        evaluate: async () => {
            const report = await validate(proposal);
            if (report.testTimedOut || report.errors.length) return;
            const checks = comparablePublicChecks(workspace, proposal, report, prior);
            if (checks?.every(([, ok]) => ok))
                return { files: proposal, result: report, checks, algorithm: domain.id };
        },
    });
    return { ...search, ...counts, synthesized: search.evaluated };
}
