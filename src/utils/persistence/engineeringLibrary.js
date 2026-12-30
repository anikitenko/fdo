import {verifiedKind,lessonMatches} from '../ai/gateway/verifiedLessons';
import {evidenceGraph} from './evidenceLineage';
import {rankingMeasurements} from '../ai/gateway/repairRanking';
import {watchVerification} from './pluginIssueLearning';
import {createHash, randomUUID} from 'node:crypto';
import {z} from 'zod';
import {publishingIntent} from '../../components/editor/utils/publishingIntent';
import {decryptDiagnostic, encryptDiagnostic} from './osProtection';
import {strategyProblem, techniques} from './strategyReview';
import {registryPolicyRevision} from './repairOutcomes';
import {environmentFile, captureDependencies, dependencyIndex, revisionLinks, skillRevisions} from './memoryDependencies';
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
    z.strictObject({...common,version:z.literal(3),kind:verifiedKind,verification:digest}),
    z.strictObject({...common, version: z.literal(1), kind: z.enum(['timer', 'pagination'])}),
    z.strictObject({...common, version: z.literal(2), kind: readKind, contract: digest}),
]);
const last = e => e.history.at(-1);
const unavailable = {error: 'Review a current, independent, tested strategy with a supported contract first.'};

export function libraryCommands(target, files) {
    const fields = {...target, ...selection, files, assistantId: z.string().min(1).max(256).optional()};
    fields.repairPolicy=z.array(z.unknown()).max(3).optional();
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
    if (record.version===3 && record.content!==hash(describe(record).text)) return {...record,stale:true};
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
    const environment = files.filter(environmentFile)
        .map(f => hash([f.path, f.content])).sort();
    let manifest;
    try { manifest = JSON.parse(files.find(f => f.path === '/package.json')?.content || '{}'); }
    catch { return; }
    if (!manifest) return;
    return hash([host, sdk, registryPolicyRevision, guides, refs.skills, environment,
        manifest.dependencies, manifest.devDependencies, manifest.fdo?.compatibility]);
}

function eligible(entry, state) {
    if (!entry || !state.enabled || state.error) return false;
    const o = last(entry).outcome;
    const s = entry.strategy;
    return s?.status === 'reviewed' && s.caseId === entry.id && s.restriction === 'contract' && s.caseRevision === last(entry).revision &&
        last(entry).status === 'curated' && ['pagination', 'timer', ...readKind.options].includes(s.technique) &&
        techniques(o).includes(s.technique) && o.lineage?.complete && o.dependencies?.version === 2 && o.dependencies.complete && o.dependencies.targets.length &&
        evidenceGraph(state.entries, {capacity: state.capacity, derived: revisionLinks(state.entries)}).independent(entry) &&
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

// The source must be independently transferable, not just retrievable.
// Seal the decoded case and review into the existing conditions digest.
// Earlier unbound digests can be inspected and withdrawn, never renewed
// by a read. Older hosts also fail their stamp comparison on new grants.
function strategyGrant(state, entry, stamp, audience, detailed, services) {
    if (!stamp || !eligible(entry, state)) return;
    const revision = last(entry);
    const o = revision.outcome;
    if (o.evolution?.assistant && !services.assignmentMatches?.(o.evolution.assistant, o.dependencies.skills)) return;
    const {technique: kind, id: strategy, revision: strategyRevision} = entry.strategy;
    if (state.entries.some(e => last(e).status === 'curated' && related(last(e).outcome, kind) &&
        (last(e).outcome.rejected || last(e).outcome.claim === 'stale'))) return;
    const version = readKind.options.includes(kind) ? {version: 2, contract: readStamp(kind)} : {version: 1};
    const fields = {...version, scope: entry.scope, id: entry.id, revision: revision.revision, strategy,
        strategyRevision, origin: o.lineage.origin, kind, audience, detailed, content: hash(lessonText(kind, detailed)),
        expires: state.capacity.records.find(r => r.id === entry.id).expires};
    return grant.parse({...fields, conditions: hash(['strategy-grant/v1', stamp, fields, revision, entry.strategy])});
}

export function engineeringLibrary(client, services, read) {
    let closed = false;
    const previews = new Map();
    // No cached positive verdict. Revalidate the source on every lookup,
    // again after permission, and immediately before provider dispatch.
    const sources=new Map();
    function drop(scope) {
        previews.delete(scope);
        sources.delete(scope);
        epochs.set(scope,(epochs.get(scope)||0)+1);
    }
    function observe(scope,state,projection,receipt,files) {
        if (!state.enabled || !state.capture || state.error) return drop(scope);
        const group=new Map();
        const graph = evidenceGraph(state.entries, {capacity: state.capacity, derived: revisionLinks(state.entries)});
        for (const row of projection.lessons || []) {
            const e=row.engineering;
            if (!e || e.decision!=='reviewed' || e.assisted) continue;
            const entry=state.entries.find(item=>item.id===row.entryId);
            const o=last(entry).outcome;
            if (!graph.independent(entry)) continue;
            const valid=watchVerification(services,receipt,o,e.verification);
            const stamp=conditions(files,o.dependencies,o.host,o.sdk);
            const prior=sources.get(scope)?.get(entry.id);
            // A replay can link two approved measurements without being
            // eligible for transfer itself. Keep this join inside the host.
            const component=hash(graph.component(entry).id);
            if (prior?.verification===e.verification && prior.component===component && prior.revision===last(entry).revision &&
                prior.valid() && valid()) group.set(entry.id,prior);
            else if (valid()) group.set(entry.id,{verification:e.verification,valid,proof:o.verifiedRepair,host:o.host,sdk:o.sdk,
                component,task:hash(o.issue.id),at:o.appliedAt,
                revision:last(entry).revision,stamp,skills:o.verifiedRepair.generation.skills,
                expires:state.capacity.records.find(r=>r.id===entry.id).expires});
        }
        if (group.size) sources.set(scope,group);
        else sources.delete(scope);
    }
    // The desktop host owns the worker. Invalidate both before enqueue and
    // after commit, including writes racing with an asynchronous lookup.
    const epochs = new Map();
    const writing = new Map();
    function invalidate(scope, delta) {
        if (delta>0) sources.delete(scope);
        epochs.set(scope, (epochs.get(scope) || 0) + 1);
        const active = (writing.get(scope) || 0) + delta;
        if (active) writing.set(scope, active);
        else writing.delete(scope);
    }

    function change(scope, state, data,projection,receipt) {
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
        if (projection) {
            observe(scope,state,projection,receipt,files);
            const source=sources.get(scope)?.get(id);
            if (!source?.valid() || !detailed || !source.stamp) return unavailable;
            const record=grant.parse({version:3,scope,id,revision:source.revision,kind:source.proof.kind,
                verification:source.verification,origin:last(entry).outcome.issue.id,strategy:entry.id,
                strategyRevision:source.revision,conditions:source.stamp,expires:source.expires,audience,detailed,
                content:hash(lessonText(source.proof.kind,true))});
            return commit(record);
        }
        if (!entry || strategyProblem(entry, state.entries, files, assistantId, services)) return unavailable;
        const o = last(entry).outcome;
        const skills = assistantId ? services.skills(assistantId) : [];
        if (!skills || hash(skillRevisions(skills)) !== hash(o.dependencies.skills)) return unavailable;
        const record = strategyGrant(state, entry, conditions(files, o.dependencies, o.host, o.sdk), audience, detailed, services);
        return record ? commit(record) : unavailable;
        function commit(record) {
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
    }

    async function lookup(scope, token, query) {
        const {state} = query;
        if (!state.enabled || state.error || state.token !== token) return;
        if (query.verifiedTarget) return lookupVerified(scope,token,query);
        if (!state.library?.audiences.length) return;
        const target = match(query);
        if (!target) return;
        // A conflicting, failed or reviewed local case takes precedence.
        if (state.entries.some(e => last(e).status === 'curated' && related(last(e).outcome, target.kind) &&
            (last(e).outcome.claim === 'stale' || last(e).outcome.rejected || e.strategy?.status === 'reviewed'))) return;
        const before = new Map(epochs);
        const catalog = await client.request('catalog', {scope, token});
        if (!catalog?.grants) return;
        const allowed = subscriptions(scope, catalog.subscriptions);
        const index = dependencyIndex(query);
        const current = key => !closed && !writing.has(key) && before.get(key) === epochs.get(key);
        // Prefer domain grants. Only an eligible source can win its origin.
        const candidates = [];
        for (const row of catalog.grants) {
            try {
                const record = openGrant(row);
                if (record.version === 3 || record.stale || !allowed.includes(record.audience) ||
                    record.kind !== target.kind || record.expires <= catalog.now) continue;
                candidates.push({record, row});
            } catch { /* A damaged or inaccessible grant is indistinguishable from absence. */ }
        }
        candidates.sort((a,b) => Number(a.record.audience === 'Global') - Number(b.record.audience === 'Global'));
        for (const {record, row} of candidates) {
            const live = () => current(scope) && current(row.scope) && Date.now() < record.expires;
            let support;
            function valid(destination = state) {
                try {
                    if (!destination.library?.audiences.includes(record.audience) || !live() || !support || support.error || !subscriptions(scope, catalog.subscriptions).includes(record.audience))
                        return false;
                    const entry = support.entries.find(e => e.id === row.id);
                    const expected = strategyGrant(support, entry, target.stamp, record.audience, record.detailed, services);
                    if (!expected || hash(expected) !== hash(record)) return false;
                    const o = last(entry).outcome;
                    return services.host() === o.host && query.sdk === o.sdk && index.sameSkills(o.dependencies.skills) &&
                        !index.checkSdk(o.dependencies);
                } catch { return false; }
            }
            async function revalidate() {
                if (!live()) return false;
                support = undefined;
                try { support = await read(row.scope, row); }
                catch { return false; }
                return valid();
            }
            if (await revalidate() && live())
                return {text: describe(record).text, scope: record.audience, valid, revalidate};
        }
    }
    async function lookupVerified(scope,token,query) {
        const {state,verifiedTarget,files,targets,skills,host,sdk}=query;
        if (!state.capture || !sdk || !skills || !verifiedTarget) return;
        const before=new Map(epochs);
        const stamp=conditions(files,captureDependencies(files,targets,skills),host,sdk);
        // Ranking consumes only anonymous measured steps. No excerpt, issue
        // identifier or source scope leaves this host-side lookup.
        const rows=[],checks=[];
        const samples=()=>query.ranking ? {
            rows:rankingMeasurements(rows,Date.now()).map(({component,...row})=>row),
            valid:()=>checks.every(check=>check()),
        } : undefined;
        const candidate=(key,id,audience,record)=>{
            const source=sources.get(key)?.get(id);
            if (!source || source.sdk!==sdk || source.host!==host || source.skills!==hash(skillRevisions(skills)) ||
                (record && (record.verification!==source.verification || record.revision!==source.revision ||
                record.conditions!==stamp || record.kind!==source.proof.kind))) return;
            const local=scope===key;
            function valid(destination = state) {
                if (!local && !destination.library?.audiences.includes(audience)) return false;
                return !closed && ![key,scope].some(k=>writing.has(k) || epochs.get(k)!==before.get(k)) &&
                    sources.get(key)?.get(id)===source && Date.now()<source.expires &&
                    source.valid() && query.currentTarget?.() &&
                    (local ? source.proof.after===verifiedTarget.current &&
                        source.proof.contract===verifiedTarget.contract && source.proof.policy===verifiedTarget.policy
                        : lessonMatches(source.proof,verifiedTarget));
            }
            if (!valid()) return;
            if (query.ranking) {
                if (source.proof.ranking?.steps.length && source.at) {
                    rows.push({component:source.component,task:source.task,lineage:source.proof.lineage,dispatch:hash(source.proof.generation.dispatch),
                        at:source.at,record:source.proof.ranking});
                    checks.push(valid);
                }
                return;
            }
            return {text:lessonText(source.proof.kind,true),scope:audience,kind:source.proof.kind,valid};
        };
        for (const entry of state.entries) {
            const result=candidate(scope,entry.id,'Workspace');
            if (result) return result;
        }
        if (!state.library?.audiences.length) return samples();
        const catalog=await client.request('catalog',{scope,token});
        if (!catalog?.grants) return samples();
        const allowed=subscriptions(scope,catalog.subscriptions);
        for (const row of catalog.grants) {
            try {
                const record=openGrant(row);
                if (record.version!==3 || record.stale || !allowed.includes(record.audience) ||
                    record.expires<=catalog.now) continue;
                const result=candidate(record.scope,record.id,record.audience,record);
                if (result) return result;
            } catch { /* Unavailable evidence is never permission. */ }
        }
        return samples();
    }
    return {change, lookup, invalidate, observe, drop, close() { closed = true; sources.clear(); previews.clear(); }};
}
