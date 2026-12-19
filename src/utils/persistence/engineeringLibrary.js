import {createHash, randomUUID} from 'node:crypto';
import {z} from 'zod';
import {publishingIntent} from '../../components/editor/utils/publishingIntent';
import {decryptDiagnostic, encryptDiagnostic} from './osProtection';
import {strategyProblem, techniques} from './strategyReview';
import {registryPolicyRevision} from './repairOutcomes';
import {captureDependencies, skillRevisions} from './memoryDependencies';
import {currentPatterns, timerSubstitution} from './repairPatterns';
import {pageContract, paginationIntent} from './pageContract';
import {readKind, readStamp, readTarget} from './readContracts';
import {lessonText} from './lessonText';

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const audience = z.enum(['AWS', 'FinOps', 'Global']);
const audiences = z.array(audience).max(3).refine(values => new Set(values).size === values.length);
const membership = z.strictObject({scope: z.string(), audiences});
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const selection = {audience, detailed: z.boolean()};
const common = {
    scope: z.string(), id: z.uuid(), revision: z.int().positive(),
    strategy: z.uuid(), strategyRevision: z.int().positive(), origin: z.uuid(), expires: z.int().positive(),
    conditions: digest, content: digest, ...selection,
};
const grant = z.discriminatedUnion('version', [
    z.strictObject({...common, version: z.literal(1), kind: z.enum(['timer', 'pagination'])}),
    z.strictObject({...common, version: z.literal(2), kind: readKind, contract: digest}),
]);
const last = e => e.history.at(-1);
const unavailable = {error: 'Review a current, independent, tested strategy with a supported contract first.'};

export function libraryCommands(target, files) {
    const fields = {...target, ...selection, files, assistantId: z.string().min(1).max(256).optional()};
    return [
        z.strictObject({op: z.literal('subscribe'), token: target.token, audiences}),
        z.strictObject({op: z.literal('lessonPreview'), ...fields}),
        z.strictObject({op: z.literal('publishLesson'), ...fields, preview: z.uuid(), approved: z.literal(true)}),
        z.strictObject({op: z.literal('withdrawLesson'), ...target}),
        z.strictObject({op: z.literal('cancelLesson'), token: target.token, preview: z.uuid()}),
    ];
}

function subscriptions(scope, input) {
    if (!input) return [];
    const record = membership.parse(decryptDiagnostic(input));
    if (scope !== record.scope) throw new Error();
    return record.audiences;
}

function describe({kind, detailed, audience, expires}) {
    return {audience, detailed, expires, text: lessonText(kind, detailed)};
}

function openGrant(row) {
    const record = grant.parse(decryptDiagnostic(row.contribution));
    if (row.scope !== record.scope || row.id !== record.id || row.expires !== record.expires) throw new Error();
    if (record.version === 2 && record.contract !== readStamp(record.kind)) return {...record, stale: true};
    if (record.content !== hash(describe(record).text)) throw new Error();
    return record;
}

// Only the owner sees outgoing reviews. The catalog is never a renderer command.
export function libraryView(scope, input, rows) {
    return {audiences: subscriptions(scope, input), outgoing: rows.filter(row => row.contribution)
        .map(row => {
            const record = openGrant({...row, scope});
            if (record.stale) return {id: row.id, audience: record.audience, stale: true};
            return {id: row.id, ...describe(record)};
        })};
}

function conditions(files, refs, host, sdk) {
    if (!sdk || !host || !refs?.complete) return;
    const guides = refs.guidance.filter(g => refs.guideScope.includes(g.key)).map(g => g.key + g.revision).sort();
    const environment = files.filter(f => /(?:^|\/)(?:[^/]*lock[^/]*|tsconfig[^/]*\.json|\.fdoignore)$/.test(f.path))
        .map(f => hash([f.path, f.content])).sort();
    const manifest = JSON.parse(files.find(f => f.path === '/package.json')?.content || '{}');
    return hash([host, sdk, registryPolicyRevision, guides, refs.skills, environment,
        manifest.dependencies, manifest.devDependencies, manifest.fdo?.compatibility]);
}

function eligible(entry) {
    const o = last(entry).outcome;
    const s = entry.strategy;
    return s?.status === 'reviewed' && s.restriction === 'contract' && s.caseRevision === last(entry).revision &&
        last(entry).status === 'curated' && ['pagination', 'timer', ...readKind.options].includes(s.technique) &&
        techniques(o).includes(s.technique) && o.lineage?.complete && !o.lineage.external &&
        !o.lineage.edges.some(edge => edge.stages.includes('included')) && o.dependencies?.complete &&
        o.checks.types === 'passed' && o.checks.tests === 'passed' && o.policy === registryPolicyRevision;
}

function match({intent, targets, files, sdk, host, skills, publish}) {
    if (!sdk || !intent || targets.length !== 1 ||
        /\b(?:logs?|trace|stdout|stderr|read.only|explain|never|avoid|instead|stop|only|not|offset|reverse)\b|n't/i.test(intent)) return;
    const file = files.find(f => f.path === targets[0]);
    if (!file) return;
    let kind = readTarget(files, targets, sdk, intent)?.kind;
    if (!kind && paginationIntent(intent) && pageContract(file)) kind = 'pagination';
    else if (!kind && publishingIntent(intent) && currentPatterns(files, targets).some(p => p.kind === 'timer') &&
        timerSubstitution(files, [{...file, content: file.content.replaceAll('window.clearTimeout(', 'clearTimeout(')}]) &&
        publish(files).errors.some(e => /^DANGEROUS_RUNTIME_API: .*: Reference to window is forbidden\.$/.test(e))) kind = 'timer';
    if (!kind) return;
    const stamp = conditions(files, captureDependencies(files, targets, skills), host, sdk);
    if (stamp) return {kind, stamp};
}

function related(o, kind) {
    if (readKind.options.includes(kind)) return o?.readRepair?.kind === kind;
    return kind === 'pagination' ? o?.pagination : o?.patterns?.some(p => p.kind === 'timer');
}

export function engineeringLibrary(client, services) {
    const previews = new Map();
    // The desktop host owns the worker. Invalidate both before enqueue and
    // after commit, including writes racing with an asynchronous lookup.
    const epochs = new Map();
    const writing = new Map();
    function invalidate(scope, delta) {
        epochs.set(scope, (epochs.get(scope) || 0) + 1);
        const active = (writing.get(scope) || 0) + delta;
        if (active) writing.set(scope, active);
        else writing.delete(scope);
    }

    function change(scope, state, data) {
        const {op, id, token, audience, detailed, files, assistantId} = data;
        if (op === 'subscribe') {
            const payload = data.audiences.length ? encryptDiagnostic({scope, audiences: data.audiences}) : null;
            return client.request(op, {scope, token, payload});
        }
        if (op === 'withdrawLesson') return client.request(op, {scope, id, token});
        const prior = previews.get(scope);
        if (op === 'cancelLesson') {
            if (prior?.key === data.preview) previews.delete(scope);
            return {cancelled: true};
        }
        previews.delete(scope);
        const entry = state.entries.find(e => e.id === id);
        if (!entry || !eligible(entry) || strategyProblem(entry, state.entries, files, assistantId, services)) return unavailable;
        const o = last(entry).outcome;
        const skills = assistantId ? services.skills(assistantId) : [];
        if (!skills || hash(skillRevisions(skills)) !== hash(o.dependencies.skills)) return unavailable;
        const kind = entry.strategy.technique;
        if (state.entries.some(e => last(e).status === 'curated' && related(last(e).outcome, kind) &&
            (last(e).outcome.rejected || last(e).outcome.claim === 'stale'))) return unavailable;
        const version = readKind.options.includes(kind) ? {version: 2, contract: readStamp(kind)} : {version: 1};
        const record = grant.parse({...version, scope, id, revision: last(entry).revision, strategy: entry.strategy.id,
            strategyRevision: entry.strategy.revision, origin: o.lineage.origin, kind, audience, detailed,
            conditions: conditions(files, o.dependencies, o.host, o.sdk), content: hash(lessonText(kind, detailed)),
            expires: state.capacity.records.find(r => r.id === id).expires});
        const signature = hash([token, record, assistantId]);
        if (op === 'lessonPreview') {
            const key = randomUUID();
            previews.set(scope, {key, signature, until: Date.now() + 300000});
            return {preview: key, ...describe(record)};
        }
        if (prior?.key !== data.preview || prior.signature !== signature || prior.until <= Date.now())
            return {error: 'Preview this exact revision and audience again.'};
        return client.request(op, {scope, token, id, payload: encryptDiagnostic(record)});
    }

    async function lookup(scope, token, query) {
        const {state} = query;
        if (!state.enabled || state.error || state.token !== token || !state.library?.audiences.length) return;
        const target = match(query);
        if (!target) return;
        // A conflicting, failed or reviewed local case takes precedence.
        if (state.entries.some(e => last(e).status === 'curated' && related(last(e).outcome, target.kind) &&
            (last(e).outcome.claim === 'stale' || last(e).outcome.rejected || e.strategy?.status === 'reviewed'))) return;
        const before = new Map(epochs);
        const catalog = await client.request('catalog', {scope, token});
        if (!catalog?.grants) return;
        const allowed = subscriptions(scope, catalog.subscriptions);
        const candidates = new Map();
        for (const row of catalog.grants) {
            try {
                const record = openGrant(row);
                if (record.stale) continue;
                if (!allowed.includes(record.audience) || record.kind !== target.kind ||
                    record.conditions !== target.stamp || record.expires <= catalog.now) continue;
                const old = candidates.get(record.origin);
                if (!old || old.audience === 'Global') candidates.set(record.origin, record);
            } catch { /* A damaged or inaccessible grant is indistinguishable from absence. */ }
        }
        const options = [...candidates.values()];
        const best = options.find(r => r.audience !== 'Global') || options[0];
        if (!best) return;
        function valid() {
            if (Date.now() >= best.expires || [scope, best.scope].some(key =>
                writing.has(key) || before.get(key) !== epochs.get(key))) return false;
            try {
                return subscriptions(scope, catalog.subscriptions).includes(best.audience);
            } catch { return false; }
        }
        if (valid()) return {text: describe(best).text, scope: best.audience, valid};
    }
    return {change, lookup, invalidate};
}
