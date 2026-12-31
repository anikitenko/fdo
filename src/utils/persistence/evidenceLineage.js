import {createHash, randomUUID} from 'node:crypto';
import {parse} from '@babel/parser';
import {z} from 'zod';
import {readPluginAcceptanceCriteria, validatePluginAcceptanceCriteria} from '../plugins/authoring/pluginAcceptanceCriteria';
import {components, observationKeys} from './evidenceIdentity';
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
    aliases: z.array(z.uuid()).max(maxEdges).optional(),
    edgesComplete: z.literal(true).optional(),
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
    const first = traces.find(Boolean);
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
    const origins = new Set(traces.flatMap(t => t ? [t.origin, ...(t.aliases || [])] : []));
    origins.delete(first.origin);
    const aliases = [...origins].slice(0, maxEdges);
    const external = traces.some(t => t?.external);
    const bounded = !external && edges.size <= maxEdges && origins.size <= maxEdges;
    const complete = bounded && traces.every(t => t?.complete);
    // An absent receipt leaves discovery unresolved. Preserve every known
    // dependency across repeated merges. Overflow or an incomplete host
    // trace cannot be upgraded by a later receipt.
    const edgesComplete = !complete && bounded && traces.every(t => !t || t.complete || t.edgesComplete);
    return {...(aliases.length && {aliases}), ...(edgesComplete && {edgesComplete}),
        version: 1, origin: first.origin, ...(external && {external}), complete,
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

const validRevision = n => Number.isSafeInteger(n) && n > 0;
const outcomeOf = entry => last(entry).outcome;

// The same snapshot answers three different questions. Is the observation
// available? Can it veto advice? Which independent origins can it credit?
// A directly checked and applied edit stands on its own. Recurrence,
// discovery and copied proofs still need their pinned observations.
export function evidenceGraph(entries, {capacity, now = Date.now(), derived, historical = false, currentIssue, active} = {}) {
    const links = e => derived?.get(e.id) || e.links || [];
    const superseded = new Set(entries.flatMap(e => links(e).filter(l => l.relation === 'supersedes').map(l => l.id)));
    const deadlines = new Map(capacity?.records?.map(r => [r.id, r]));
    const records = new Map(entries.map(e => [e.id, e]));
    // A withheld observation can still prove two IDs are aliases. Restrict
    // eligibility after joining identities, or revocation could add a vote.
    const component = components(entries, e => observationKeys(outcomeOf(e)));
    function baseExclusion(entry, counterexample = false) {
        const {status, outcome, revision} = last(entry);
        const record = deadlines.get(entry.id);
        if (!validRevision(revision) || !records.has(entry.id) || last(records.get(entry.id)).revision !== revision)
            return 'superseded';
        if (capacity?.records && !(record?.expires > now)) return 'expired';
        if ((record && record.revision !== revision) || superseded.has(entry.id)) return 'superseded';
        if ((active && !active.has(entry.id)) || status !== 'curated' || entry.attribution === 'wrong') return 'withdrawn';
        // An explicitly linked case stays historical during a release check.
        // No later drift, cancellation or inconclusive check renews influence.
        if (entry.release) return 'withdrawn';
        if (counterexample) return;
        if (outcome?.claim === 'stale' || outcome?.reversal || ['wrong', 'obsolete'].includes(outcome?.feedback))
            return 'withdrawn';
    }
    function exclusion(entry) {
        const reason = baseExclusion(entry);
        if (reason || historical) return reason;
        for (const link of links(entry)) {
            if (link.relation !== 'contradicts') continue;
            // Unattributed conflicts still withhold this case. A historical
            // link to a specific withdrawal requires a live counterexample.
            if (!link.id || !validRevision(link.revision)) return 'contradicted';
            const peer = records.get(link.id);
            if (peer && last(peer).revision === link.revision && availableCounterexample(peer)) return 'contradicted';
        }
    }
    function parentOf(link, mode) {
        const parent = records.get(link.id);
        if (!parent || !validRevision(link.revision) || last(parent).revision !== link.revision || baseExclusion(parent)) return;
        if (link.strategy && (!validRevision(link.strategy.revision) || parent.strategy?.id !== link.strategy.id ||
            parent.strategy.revision !== link.strategy.revision || parent.strategy.status === 'disabled')) return;
        if (link.kind === 'guidance' && (!link.derived || !parent.guides?.some(g =>
            g.digest === link.derived && g.revision === link.revision))) return;
        const prior = outcomeOf(parent);
        if (!historical && prior?.issue && !active && !currentIssue?.(parent)) return;
        // A v1 chain may retain a veto. Its incomplete SDK identity cannot
        // establish the positive eligibility of a v2 descendant.
        const refs = prior?.dependencies;
        if (!historical && prior && (!refs?.complete || (refs.version !== 2 && mode !== 'negative'))) return;
        return parent;
    }
    const caches = {positive: new Map(), dependencies: new Map(), discovery: new Map(), negative: new Map()};
    function walk(entry, mode) {
        // A counterexample cannot recursively veto its own parent through
        // a derived contradiction. Its explicit ancestry is still mandatory.
        if (!entry || (mode === 'negative' ? baseExclusion(entry, true) : exclusion(entry))) return null;
        entry = records.get(entry.id);
        const cache = caches[mode];
        if (cache.has(entry.id)) return cache.get(entry.id);
        // In-progress is unresolved. A completed shared ancestor in a diamond
        // can be reused only after each incoming edge passes parentOf.
        cache.set(entry.id, null);
        const o = outcomeOf(entry);
        const trace = o?.lineage;
        const discovery = mode === 'discovery';
        const direct = o?.checked && o.applied && !o.rejected && !o.verifiedRepair;
        if (discovery && !trace?.complete) return null;
        if (trace?.external || (trace && !trace.complete && !(direct && trace.edgesComplete))) return null;
        const parents = trace?.edges.filter(edge => edge.stages.includes('included')) || [];
        const retry = o?.evolution?.retryOf;
        if (retry && (discovery || !direct)) parents.push(retry);
        const roots = new Set();
        // Dispatch needs every contributor, including intermediate nodes
        // in diamonds. Use exactly the positive walk, never discovery retries.
        if (!parents.length || mode === 'dependencies') roots.add(entry);
        for (const link of parents) {
            const parent = parentOf(link, mode);
            if (!parent) return null;
            const prior = outcomeOf(parent);
            if (link === retry && o.verifiedRepair) {
                // A task ID alone cannot substitute for a verified experiment.
                const aliases = observationKeys({lineage: trace, verifiedRepair: o.verifiedRepair});
                if (!prior?.verifiedRepair || !observationKeys(prior).some(key => aliases.includes(key))) return null;
            } else if (!prior?.lineage?.complete && (link !== retry || prior?.task !== o.task)) return null;
            const ancestors = walk(parent, mode);
            if (!ancestors) return null;
            for (const ancestor of ancestors) roots.add(ancestor);
        }
        cache.set(entry.id, roots);
        return roots;
    }
    const available = entry => !!walk(entry, 'positive');
    const availableCounterexample = entry => !!walk(entry, 'negative');
    const resolve = entry => walk(entry, 'discovery');
    function independent(entry) {
        if (!available(entry)) return false;
        const o = outcomeOf(entry);
        return !!o && !o.evolution?.retryOf && !o.verifiedRepair?.assisted && o.lineage?.complete !== false &&
            !o.lineage?.edges.some(edge => edge.stages.includes('included'));
    }
    const live = new Map(entries.filter(e => !exclusion(e)).map(e => [e.id, e]));
    const summary = (candidates, contrary = []) => summarize({live, resolve, component}, candidates, contrary);
    const dependencies = entry => walk(entry, 'dependencies');
    return {live, resolve, dependencies, available, availableCounterexample, independent, component, summary, exclusion};
}

// Historical confirmations remain inspectable beside contrary results.
// Active consumers reuse their current graph, including its exact deadlines.
export function evidenceSummary(entries, candidates, contrary = []) {
    return evidenceGraph(entries, {historical: true}).summary(candidates, contrary);
}

function summarize({live, resolve, component}, candidates, contrary) {
    const eligible = candidates.filter(e => live.has(e.id) && last(live.get(e.id)).revision === last(e).revision)
        .sort((a, b) => a.id.localeCompare(b.id));
    const allowed = new Set(eligible.map(e => e.id));
    const uses = new Set(), discoveries = new Set(), validations = new Map();
    const roots = [], unresolved = [];
    for (const entry of eligible) {
        const o = last(entry).outcome;
        uses.add(o.task);
        const ancestors = resolve(entry);
        const qualified = [...(ancestors || [])].filter(root => allowed.has(root.id));
        if (!qualified.length) unresolved.push(reference(entry));
        for (const root of qualified) {
            const identity = component(root);
            if (discoveries.has(identity)) continue;
            discoveries.add(identity);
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
