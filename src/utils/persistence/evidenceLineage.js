import {createHash, randomUUID} from 'node:crypto';
import {parse} from '@babel/parser';
import {z} from 'zod';
import {readPluginAcceptanceCriteria, validatePluginAcceptanceCriteria} from '../plugins/authoring/pluginAcceptanceCriteria';
import limits from './codingMemoryLimits.cjs';

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const version = z.int().positive();
const ref = {id: z.uuid(), revision: version};
const edge = z.strictObject({
    ...ref, kind: z.enum(['repair', 'decision', 'strategy', 'guidance', 'failure']),
    stages: z.array(z.enum(['retrieved', 'previewed', 'cited', 'included'])).min(1).max(4),
    derived: digest.optional(), strategy: z.strictObject(ref).optional(),
});
const maxEdges = limits.entries * 3;
export const lineageSchema = z.strictObject({
    version: z.literal(1), origin: z.uuid(), external: z.literal(true).optional(), complete: z.boolean(), edges: z.array(edge).max(maxEdges),
});
export const guideSchema = z.array(z.strictObject({revision: version, digest})).max(8);
export const validationSchema = z.array(z.strictObject({claim: digest, test: digest})).max(24);
const last = e => e.history.at(-1);
const reference = e => ({id: e.id, revision: last(e).revision});
export const guideDigest = text => createHash('sha256').update(text).digest('hex');

// One origin per editor task. Combine retries conservatively. A dropped edge
// must never turn an inherited answer into an independent observation.
export function combineEvidence(traces) {
    const first = traces[0];
    if (!first) return;
    const edges = new Map();
    for (const trace of traces) {
        for (const {stages, ...link} of trace?.edges || []) {
            const key = JSON.stringify([link.kind, link.id, link.revision, link.derived,
                link.strategy?.id, link.strategy?.revision]);
            const previous = edges.get(key)?.stages || [];
            edges.set(key, {...link, stages: [...new Set([...previous, ...stages])]});
        }
    }
    const external = traces.some(t => t?.external);
    return {version: 1, origin: first.origin, ...(external && {external}), complete: !external && traces.every(t => t?.complete) && edges.size <= maxEdges,
        edges: [...edges.values()].slice(0, maxEdges)};
}

// In-flight receipts are private to the host editor binding. They contain
// only opaque revisions, never prompts, provider responses or source text.
export function evidenceJournal() {
    const attempts = new Map();
    return {
        dispatch(key, capture, trace) {
            if (!capture || typeof key !== 'string' || !key || key.length > 256) return;
            const previous = attempts.get(key);
            const prior = previous?.capture === capture ? previous.trace : undefined;
            attempts.set(key, {capture, trace: prior ? combineEvidence([prior, trace]) : trace});
            if (attempts.size > limits.entries) attempts.delete(attempts.keys().next().value);
        },
        read(key, capture) {
            const saved = attempts.get(key);
            if (capture && saved?.capture === capture) return saved.trace;
        },
        clear: () => attempts.clear(),
    };
}

export function dispatchEvidence({state, records, citations, failures, previews, guides, resumed}) {
    const edges = [];
    let complete = !resumed;
    let external = false;
    for (const item of records) {
        if (item.source === 'library') {
            if (item.action === 'included') external = true;
            continue;
        }
        const stages = ['retrieved'];
        if (previews.has(item.revision)) stages.push('previewed');
        if (item.action === 'included') stages.push('included');
        if (item.sharing === 'ask') {
            const entry = state.entries.find(e => e.id + '/' + last(e).revision === item.revision);
            if (!entry) { complete = false; continue; }
            const strategy = entry.strategy;
            const structural = item.source === 'repair' && !item.validation;
            edges.push({...reference(entry), stages, kind: item.source !== 'repair' ? 'decision' :
                structural ? 'strategy' : 'repair', ...(structural && strategy &&
                    {strategy: {id: strategy.id, revision: strategy.revision}})});
        }
        const guide = guides.get(item.revision);
        if (!guide) continue;
        const parents = state.entries.flatMap(e => (e.guides || []).filter(g => g.digest === guide.digest)
            .map(g => ({id: e.id, revision: g.revision})));
        if (parents.length !== 1 && stages.includes('included')) complete = false;
        for (const parent of parents) edges.push({...parent, kind: 'guidance', derived: guide.digest, stages});
    }
    for (const {id, revision} of citations) edges.push({id, revision, kind: 'decision', stages: ['cited']});
    for (const group of failures) {
        for (const {id, revision} of group.cases) edges.push({id, revision, kind: 'failure',
            derived: group.revision, stages: ['retrieved', 'cited']});
    }
    return combineEvidence([{version: 1, origin: randomUUID(), complete, edges, ...(external && {external})}]);
}

export function behaviorDigest(callback) {
    const syntax = JSON.stringify(callback, (key, value) =>
        /^(start|end|loc|extra|.*Comments)$/.test(key) ? undefined : value);
    return guideDigest(syntax);
}

// Only a passing named acceptance execution qualifies. Hash the callback
// syntax, ignoring formatting and the test's name, to deduplicate copies.
export function checkedBehavior(files, checks) {
    if (checks.tests !== 'passed' || checks.acceptance !== 'passed') return [];
    try {
        const guide = files.find(f => f.path === '/SKILL.md');
        if (validatePluginAcceptanceCriteria(files).length) return [];
        return readPluginAcceptanceCriteria(guide?.content).flatMap(item => {
            const file = files.find(f => f.path === item.testFile);
            if (!file || file.content.length > 512000) return [];
            const body = parse(file.content, {sourceType: 'module', plugins: ['typescript', 'jsx']}).program.body;
            const calls = body.map(s => s.expression).filter(c => c?.type === 'CallExpression' &&
                c.arguments[0]?.value === item.testName);
            const callback = calls[0]?.arguments.at(-1);
            if (calls.length !== 1 || !['ArrowFunctionExpression', 'FunctionExpression'].includes(callback?.type)) return [];
            return [{claim: guideDigest(item.description.trim()), test: behaviorDigest(callback)}];
        });
    } catch { return []; }
}

export function sameClaim(a, b) {
    return !!a && a.change === b.change && a.sdk === b.sdk && a.policy === b.policy && a.host === b.host;
}

// Resolve only exact, live revisions. A root may be reached through several
// paths, but must itself qualify for the claim being scored. Never substitute
// a newer revision or treat a broken link as the end of a valid chain.
export function evidenceSummary(entries, candidates, contrary = []) {
    const superseded = new Set(entries.flatMap(e => (e.links || []).filter(l => l.relation === 'supersedes').map(l => l.id)));
    const live = new Map(entries.filter(e => last(e).status === 'curated' && !superseded.has(e.id) &&
        last(e).outcome?.claim !== 'stale' && !last(e).outcome?.reversal).map(e => [e.id, e]));
    const eligible = candidates.filter(e => live.has(e.id)).sort((a, b) => a.id.localeCompare(b.id));
    const allowed = new Set(eligible.map(e => e.id));
    const cache = new Map();
    function resolve(entry, path = new Set()) {
        if (!entry || path.has(entry.id) || path.size >= limits.entries) return null;
        if (cache.has(entry.id)) return cache.get(entry.id);
        const trace = last(entry).outcome?.lineage;
        if (!trace?.complete) return null;
        const parents = trace.edges.filter(edge => edge.stages.includes('included'));
        const roots = new Set();
        if (!parents.length && allowed.has(entry.id)) roots.add(entry);
        path.add(entry.id);
        for (const link of parents) {
            const parent = live.get(link.id);
            if (!parent || last(parent).revision !== link.revision ||
                (link.strategy && (parent.strategy?.id !== link.strategy.id ||
                    parent.strategy.revision !== link.strategy.revision || parent.strategy.status === 'disabled')) ||
                (link.kind === 'guidance' && !parent.guides?.some(g =>
                    g.digest === link.derived && g.revision === link.revision))) return null;
            const ancestors = resolve(parent, new Set(path));
            if (!ancestors) return null;
            for (const ancestor of ancestors) roots.add(ancestor);
        }
        cache.set(entry.id, roots);
        return roots;
    }
    // Connected components, not a greedy first match. A retry and a copy
    // can bridge two IDs even if the joining record is read last.
    const components = new Map();
    for (const entry of eligible) {
        const {task, lineage} = last(entry).outcome;
        const group = components.get(task) || new Set([task]);
        if (lineage) {
            for (const alias of components.get(lineage.origin) || [lineage.origin]) group.add(alias);
        }
        for (const alias of group) components.set(alias, group);
    }
    const uses = new Set(), discoveries = new Set(), validations = new Map();
    const roots = [], unresolved = [];
    for (const entry of eligible) {
        const o = last(entry).outcome;
        uses.add(o.task);
        const ancestors = resolve(entry);
        if (!ancestors?.size) unresolved.push(reference(entry));
        for (const root of ancestors || []) {
            const component = components.get(last(root).outcome.task);
            if (discoveries.has(component)) continue;
            discoveries.add(component);
            roots.push(reference(root));
        }
        if ((ancestors || o.lineage?.external) && o.applied && !o.rejected) {
            for (const v of o.validations || []) validations.set(v.claim + v.test, v);
        }
    }
    return {uses: uses.size, roots, unresolved, validations: [...validations.values()], contrary: contrary.map(reference)};
}

export function repairEvidence(entries, outcome) {
    const related = entries.filter(e => last(e).status === 'curated' && sameClaim(last(e).outcome, outcome));
    return evidenceSummary(entries, related.filter(e => last(e).outcome.claim === 'local source pass'),
        related.filter(e => last(e).outcome.claim === 'stale' || last(e).outcome.rejected));
}
