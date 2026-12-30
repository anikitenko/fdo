import {createHash} from 'node:crypto';
import {parse} from '@babel/parser';
import traverseModule from '@babel/traverse';
import {z} from 'zod';
import {publishingIntent, publishingOwner} from '../../components/editor/utils/publishingIntent';
import {evidenceGraph} from './evidenceLineage';
import {environmentFile, dependencyIndex} from './memoryDependencies';

const traverse = traverseModule.default || traverseModule;
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const members = ['clearTimeout', 'setTimeout', 'clearInterval', 'setInterval', 'fetch', 'alert'];
const features = ['renderOnLoadModuleAuthoring', 'renderOnLoadDeclarativeActions', 'aiDesktopSessions',
    'privilegedActionTransportPipeline', 'pluginDoctorReport'];
// Persist only opaque operation codes. Resolve the finite display vocabulary
// when constructing a local summary, never from arbitrary stored text.
const operations = [...members.map(name => 'window.' + name), ...features];
const operation = z.enum(operations.map(hash));
const code = name => name && hash(name);
export const observationSchema = z.strictObject({
    version: z.literal(1), before: operation.optional(), after: operation.optional(),
    environment: z.string().regex(/^[a-f0-9]{64}$/),
});
export const attribution = z.enum(['split', 'wrong', 'automatic']);

export function environment(files) {
    return hash(files.filter(f => environmentFile(f) || f.path === '/package.json')
        .map(f => hash([f.path, f.content])).sort());
}

// Attribute only one concrete finding owned by a changed file. A diagnostic
// code alone cannot distinguish two different operations in the same file.
function identify(files, errors, targets) {
    const owned = errors.filter(error => targets.includes(publishingOwner(error)));
    if (owned.length !== 1) return;
    const [error] = owned;
    const feature = /^MISSING_FEATURE: package\.json: Add "([a-zA-Z]+)" to /.exec(error)?.[1];
    if (features.includes(feature)) return feature;
    if (!/^DANGEROUS_RUNTIME_API: .*: Reference to window is forbidden\.$/.test(error)) return;
    const file = files.find(item => item.path === publishingOwner(error));
    if (!file || file.content.length > 512000) return;
    const uses = [];
    try {
        traverse(parse(file.content, {sourceType: 'unambiguous', plugins: ['typescript', 'jsx']}), {
            ReferencedIdentifier(path) {
                if (path.node.name !== 'window' || path.scope.getBinding('window')) return;
                const member = path.parent;
                const name = member.computed ? member.property?.value : member.property?.name;
                uses.push(member.type === 'MemberExpression' && member.object === path.node &&
                    path.parentPath.parent.callee === member && members.includes(name) ? 'window.' + name : null);
            },
        });
    } catch { return; }
    if (uses.length === 1 && uses[0]) return uses[0];
}

export function observeFindings(before, after, targets, initial, remaining) {
    return {version: 1, environment: environment(after),
        before: code(identify(before, initial.errors, targets)), after: code(identify(after, remaining.errors, targets))};
}

const last = entry => entry.history.at(-1);
function classify(o) {
    if (o.reversal === 'tests') return 'behavioral regression';
    if (!o.checked || !o.rejected || o.reversal || o.claim === 'stale') return 'unknown';
    if (o.checks.tests === 'failed') return 'behavioral check failed';
    if (o.checks.publishing !== 'failed' || !o.observation?.after) return 'unknown';
    if (o.observation.after === o.observation.before) return 'incomplete repair';
    return features.some(name => code(name) === o.observation.after) ? 'violated precondition' : 'unsupported API';
}
function conditions(o) {
    const d = o.dependencies;
    return hash([o.sdk, o.host, o.policy, o.observation.environment, d.tests, d.skills,
        d.guidance.filter(g => d.guideScope.includes(g.key)).map(g => g.revision).sort()]);
}
function reference(entry) {
    return {id: entry.id, revision: last(entry).revision, ...(entry.strategy && {
        strategy: {id: entry.strategy.id, revision: entry.strategy.revision},
    })};
}

function summarize(graph, group, members, counterexamples) {
    const cases = members.map(reference).sort((a, b) => a.id.localeCompare(b.id));
    const evidence = graph.summary(members);
    return {...group, cases, counterexamples, discoveries: evidence.roots.length, revision: hash([group, cases, counterexamples]),
        occurrences: new Set(members.map(e => last(e).outcome.task)).size};
}

// A failed suite has no stable assertion identity. Keep it inspectable as an
// individual observation, never a transferable claim about a technique.
export function failureGroups(entries) {
    const groups = new Map();
    const successes = [];
    for (const entry of entries) {
        const {status, outcome: o} = last(entry);
        if (status !== 'curated' || !o) continue;
        const kind = classify(o);
        if (o.rejected || o.reversal) entry.failure = {kind, attribution: entry.attribution || 'automatic'};
        if (o.lineage?.external || !o.observation || !o.sdk || !o.dependencies?.complete || entry.attribution === 'wrong') continue;
        if (o.claim === 'local source pass' && o.observation.before) successes.push(entry);
        if (kind === 'unknown' || kind.startsWith('behavioral')) continue;
        const operation = operations.find(name => code(name) === o.observation.after);
        const diagnostic = features.includes(operation) ? 'MISSING_FEATURE' : 'DANGEROUS_RUNTIME_API';
        const key = hash([1, kind, operation, conditions(o), entry.attribution === 'split' ? entry.id : null]);
        if (!groups.has(key)) groups.set(key, {version: 1, kind, operation, diagnostic, host: o.host,
            sdk: o.sdk, policy: o.policy, members: []});
        groups.get(key).members.push(entry);
    }
    const graph = evidenceGraph(entries, {historical: true});
    return [...groups.values()].map(({members, ...group}) => {
        const counterexamples = successes.filter(e => last(e).outcome.observation.before === code(group.operation))
            .map(e => ({...reference(e), changed: conditions(last(e).outcome) !== conditions(last(members[0]).outcome)}))
            .sort((a, b) => a.id.localeCompare(b.id));
        return summarize(graph, group, members, counterexamples);
    });
}

// A match takes precedence over library fallback in codingContext. Keep
// unresolved ancestry in local history, but never give it that precedence.
export function matchingFailures({state, files, intent, targets, host, sdk, skills, capabilities, publish, now}, policy) {
    if (!state?.enabled || state.error || !state.failures?.length || !targets.length || !publishingIntent(intent)) return [];
    const errors = publish(files).errors;
    const operation = identify(files, errors, targets);
    if (!operation) return [];
    const owner = hash(publishingOwner(errors.find(error => targets.includes(publishingOwner(error)))));
    const index = dependencyIndex({files, targets, skills, capabilities});
    const stamp = environment(files);
    const graph = evidenceGraph(state.entries, {capacity: state.capacity, now});
    const matches = [];
    for (const {cases, counterexamples, revision, discoveries, occurrences, ...group} of state.failures) {
        if (group.operation !== operation || group.host !== host || group.sdk !== sdk || group.policy !== policy) continue;
        const members = [];
        for (const ref of cases) {
            const entry = graph.live.get(ref.id);
            if (!entry || last(entry).revision !== ref.revision || !graph.available(entry)) continue;
            const o = last(entry).outcome;
            if (o?.observation?.environment !== stamp || !o.dependencies?.complete ||
                !index.sameSkills(o.dependencies.skills)) continue;
            // The current diagnostic independently identifies this owner.
            // All other source, guide, test and SDK dependencies stay pinned.
            const sources = o.dependencies.sources.filter(source => source.key !== owner);
            if (!index.check({...o.dependencies, sources})) members.push(entry);
        }
        if (members.length) matches.push(summarize(graph, group, members, counterexamples));
    }
    return matches;
}
