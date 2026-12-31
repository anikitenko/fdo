import {releaseRecord} from './revalidation';
import {commitRelease, startRelease} from './codingMemoryDatabase.cjs';
import {lessonDecision,lessonReview} from '../ai/gateway/verifiedLessons';
import {discoveryState} from './improvementReview';
import {memoryEvolution} from './memoryEvolution';
import {issueLearning} from './pluginIssueLearning';
import {engineeringLibrary, libraryCommands, libraryView} from './engineeringLibrary';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {existsSync} from 'node:fs';
import {isDeepStrictEqual} from 'node:util';
import {z} from 'zod';
import {maskPromptSecrets} from '../ai/gateway/promptSecrets';
import {createStorageWorker} from './storageWorkerClient';
import {decryptDiagnostic, encryptDiagnostic} from './osProtection';
import {personalPreference, reviewedDecision, shortcutSchema} from '../ai/gateway/decisionMemory';
import {regressionHints, registryPolicyRevision, feedbackCommand, outcomeCommands, outcomeFiles, outcomeNote, outcomeSchema, transition} from './repairOutcomes';
import {captureDependencies, dependencySchema, revisionLinks} from './memoryDependencies';
import {strategySchema, strategyCommands, draftStrategy, changeStrategy, techniques} from './strategyReview';
import {guideSchema, repairEvidence} from './evidenceLineage';
import {attribution, failureGroups} from './failureGroups';
import {capacityCommands, capacityView, category, captureLimit, defaults, planMaintenance, retention} from './memoryCapacity';
import limits from './codingMemoryLimits.cjs';

const note = {
    kind: z.enum(['case', 'fact', 'preference', 'workflow', 'decision']),
    text: z.string().trim().min(1).max(limits.text),
    evidence: z.string().trim().max(limits.evidence),
};
const version = {token: z.uuid().nullable()};
const target = {...version, id: z.uuid()};
const command = z.discriminatedUnion('op', [
    ...outcomeCommands,
    z.strictObject({op: z.literal('memoryEvolution'), files: outcomeFiles,
        assistantId: z.string().min(1).max(256).optional(), threshold: z.int().positive().max(limits.sources).optional(),
        repairPolicy: z.array(z.unknown()).max(3).optional()}),
    z.strictObject({op:z.literal('reviewRepairLesson'),...target,files:outcomeFiles,
        repairPolicy:z.array(z.unknown()).max(3).optional(),verification:z.string().length(64),
        decision:lessonDecision,correction:z.string().trim().max(320)}),
    ...libraryCommands(target, outcomeFiles),
    ...capacityCommands(version),
    z.strictObject({op: z.literal('linkGuidance'), ...target}),
    z.strictObject({op: z.literal('guidanceChoice'), ...target, revision: z.int().positive(),
        choice: z.enum(['private', 'reopened'])}),
    z.strictObject({op: z.literal('attribute'), ...target, attribution}),
    ...strategyCommands(target, outcomeFiles),
    z.strictObject({op: z.literal('review'), ...version, id: z.uuid().optional(), reviewed: z.literal(true),
        decision: reviewedDecision, manifest: z.string().optional(),
        guides: z.array(z.strictObject({path: z.string(), content: z.string()})).max(4096).optional()}),
    z.strictObject({op: z.literal('learning'), ...version, enabled: z.boolean()}),
    z.strictObject({op: z.literal('feedback'), ...target, ...feedbackCommand}),
    z.strictObject({op: z.literal('read')}),
    z.strictObject({op: z.literal('configure'), ...version, enabled: z.boolean()}),
    z.strictObject({op: z.literal('clear'), ...version}),
    z.strictObject({op: z.literal('create'), ...version, ...note}),
    z.strictObject({op: z.literal('edit'), ...target, ...note}),
    z.strictObject({op: z.literal('rollback'), ...target, revision: z.int().positive()}),
    z.strictObject({op: z.literal('status'), ...target, disabled: z.boolean()}),
    z.strictObject({op: z.literal('forget'), ...target}),
]);
const revision = z.strictObject({
    decision: reviewedDecision.optional(),
    constraints: z.strictObject({dependencies: dependencySchema.optional(), host: z.string(), sdk: z.string().nullable(), policy: z.string()}).optional(),
    ...note, outcome: outcomeSchema.optional(), status: z.enum(['curated', 'disabled']), revision: z.int().positive(), supersedes: z.int().positive().nullable(),
    restoredFrom: z.int().positive().optional(), updated: z.int().nonnegative(),
});
const envelope = z.strictObject({
    lessonReview:lessonReview.optional(), release:releaseRecord.optional(),
    reviews: z.array(z.strictObject({revision: z.int().positive(), updated: z.int().nonnegative(),
        action: z.enum(['private', 'reopened', 'applied', 'reversed'])})).max(16).optional(),
    guides: guideSchema.optional(),
    attribution: attribution.optional(),
    strategy: strategySchema.optional(),
    schema: z.union([z.literal(1), z.literal(2)]), scope: z.string(), id: z.uuid(), created: z.int().nonnegative(),
    history: z.array(revision).min(1).max(limits.revisions),
});

const conflict = 'Memory changed in another operation. Reload before editing.';
const unavailable = 'Local memory is unavailable. Check disk access and unlock your OS credential store. Coding can continue without memory.';

function decode(scope, row) {
    const entry = envelope.parse(decryptDiagnostic(row.payload));
    if (entry.scope !== scope || entry.id !== row.id || entry.history.some((item, i) =>
        item.supersedes !== (item.revision === 1 ? null : item.revision - 1)
        || (i && item.revision !== entry.history[i - 1].revision + 1))) throw new Error('Invalid memory');
    return entry;
}

function append(entry, source, status = 'curated', restoredFrom, capture = false) {
    const {kind, text, evidence, outcome, decision, constraints} = source;
    const previous = entry.history.at(-1)?.revision;
    entry.history.push({kind, text, evidence, ...(outcome && {outcome}), ...(decision && {decision, constraints}), status, updated: Date.now(),
        revision: (previous || 0) + 1, supersedes: previous ?? null, ...(restoredFrom && {restoredFrom})});
    entry.history = entry.history.slice(-limits.revisions);
    entry.schema = 2;
    if (entry.strategy) {
        // A different case revision can never inherit an earlier review.
        entry.strategy.revision++;
        if (entry.strategy.status !== 'disabled') entry.strategy.status = 'draft';
    } else if (capture && outcome?.applied) {
        const draft = draftStrategy(entry, outcome);
        if (draft) entry.strategy = draft;
    }
    return encryptDiagnostic(envelope.parse(entry));
}

export function createCodingMemory(client, services) {
    const skipped = new Map();
    const library = engineeringLibrary(client, services, read);
    async function read(scope, grant, discovery = false, inspection) {
        const pinStorage = !!(inspection && services?.release);
        const {rows, subscriptions, policy, now, storage, discovery:protectedReview, ...state} =
            await client.request('read', pinStorage ? {scope,pinStorage} : {scope});
        try {
            // Only host-side eligibility checks may reopen a published source.
            // Pin the encrypted contribution as well as the source token. A
            // restored row can have the same token but different authority.
            if (grant) {
                const row = rows.find(item => item.id === grant.id);
                if (!row?.contribution || state.token !== grant.sourceToken ||
                    !Buffer.from(row.contribution).equals(grant.contribution)) return;
            }
            if (discovery && state.enabled && state.capture) {
                const local = protectedReview && discoveryState.parse(decryptDiagnostic(protectedReview));
                state.discovery = local?.scope === scope && local.capture === state.capture ? local :
                    {version:1, scope, capture:state.capture, threshold:3, sharing:false, decisions:[]};
            }
            const entries = rows.map(row => decode(scope, row));
            if (pinStorage) {
                inspection.storage = storage;
                inspection.originals = new Map(rows.map(r=>[r.id,r.payload]));
            }
            const rules = policy ? retention.parse(decryptDiagnostic(policy)) : defaults;
            const capacity = state.enabled && capacityView(entries, rows, now);
            if (capacity && skipped.has(scope)) capacity.skipped = skipped.get(scope);
            return {...state, limits, entries, ...(capacity && {capacity, policy: rules, library: libraryView(scope, subscriptions, rows)})};
        } catch {
            // Keep disable and clear available even if a protected record cannot be opened.
            return {...state, limits, entries: [], error: unavailable};
        }
    }

    async function record(scope, data, receipt) {
        const state = await read(scope);
        if (state.error || !state.enabled || state.capture !== data.capture) return {};
        const result = transition(data, state.entries, services, receipt?.trace, receipt);
        if (!result) return {};
        const {outcome} = result;
        const entry = result.entry || {schema: 1, scope, id: randomUUID(), created: Date.now(), history: []};
        const previous = entry.history.at(-1);
        // Recombined lineage can have a different key order from the decoded record.
        if (previous && isDeepStrictEqual(previous.outcome, outcome)) {
            return {id: entry.id, revision: previous.revision};
        }
        if (!previous) {
            const reason = captureLimit(state);
            if (reason) {
                skipped.set(scope, reason);
                return {skipped: reason};
            }
            skipped.delete(scope);
        }
        const payload = append(entry, outcomeNote(outcome), 'curated', undefined, true);
        const saved = await client.request(previous ? 'revise' : 'create', {scope, token: state.token, id: entry.id, payload,
            days: state.policy[category(entry)], invalidateLessons: outcome.rejected || outcome.claim === 'stale'});
        return saved === 'ok' ? {id: entry.id, revision: entry.history.at(-1).revision, changed: true} : {};
    }

    async function run(scope, input, receipt) {
        const parsed = command.safeParse(input);
        if (!parsed.success) return {error: 'Invalid memory request. Check the entry and its length.'};
        const data = parsed.data;
        const {op, token, id} = data;
        if (isInspection(op)) {
            const state = await read(scope, undefined, op === 'memoryEvolution', receipt?.inspection);
            // Recheck the worker snapshot after queued reads, including any
            // expiry pruning. A renderer cannot supply these comparison keys.
            if (receipt?.inspection && state.enabled && state.capture) {
                const check = await client.request('captureState', {scope, token:state.token});
                if (!check.current || check.capture !== state.capture ||
                    !receipt.inspection.bind(state, data.assistantId) || !receipt.current()) return {error:conflict};
            }
            if (op === 'memoryEvolution') {
                const threshold = data.threshold ?? state.discovery?.threshold ?? 3;
                const context = {...data, threshold, services, receipt, policy:registryPolicyRevision};
                if (receipt?.inspection && !state.error) receipt.inspection.discovery = state.discovery;
                const projection = memoryEvolution(state, context);
                if (!state.error && state.discovery && receipt?.inspection) {
                    if (services.release) services.release(state,context,projection,receipt.inspection);
                    else if (state.entries.some(e=>e.history.at(-1).outcome?.applied))
                        projection.releaseReason = 'No trusted release control is available for these lessons. Their history is unchanged.';
                }
                return {...projection, threshold, token:state.token, sharing:!!state.discovery?.sharing && !state.error};
            }
            const projection = issueLearning(state, {services, receipt, policy:registryPolicyRevision,
                files:data.files, assistantId:data.assistantId});
            if (op === 'issueLearning') {
                // A discarded IPC read must not register a library source.
                const observe = () => library.observe(scope,state,projection,receipt,data.files);
                if (receipt?.inspection) receipt.inspection.observe = observe;
                else observe();
                return projection;
            }
            const verified = new Set(projection.lessons?.filter(item => item.verified && !['rejected','restricted'].includes(item.engineering?.decision)).map(item => item.entryId));
            return {hints:regressionHints(state, data, verified)};
        }
        if (op === 'captureState') return client.request(op, {scope});
        if (data.capture) return record(scope, data, receipt);
        if (op === 'read') return read(scope);
        let result;
        if (op==='reviewRepairLesson') {
            const state=await read(scope);
            if (!state.enabled || !state.capture || state.error || token!==state.token) return {error:conflict};
            const entry=state.entries.find(item=>item.id===id);
            const projection=issueLearning(state,{services,receipt,files:data.files,policy:registryPolicyRevision,
                restrictId:data.decision==='restricted' ? id : undefined});
            const proof=projection.lessons?.find(row=>row.entryId===id)?.engineering;
            if (!entry || !proof || proof.verification!==data.verification) return {error:conflict};
            if (maskPromptSecrets(data.correction)!==data.correction || (data.decision==='restricted' && !data.correction))
                return {error:'Describe the correction without credentials.'};
            entry.lessonReview={decision:data.decision,revision:entry.history.at(-1).revision,verification:proof.verification,
                updated:Date.now(),correction:data.correction};
            result=await client.request('revise',{scope,id,token,preserve:true,payload:encryptDiagnostic(envelope.parse(entry))});
        } else if (['subscribe', 'lessonPreview', 'cancelLesson', 'publishLesson', 'withdrawLesson'].includes(op)) {
            const state = await read(scope);
            if (state.error || !state.enabled || state.token !== token) return {error: conflict};
            const projection=data.files && state.entries.some(e=>e.id===id && e.history.at(-1).outcome?.verifiedRepair) ?
                issueLearning(state,{services,receipt,files:data.files,policy:registryPolicyRevision}) : undefined;
            result = await library.change(scope, state, data, projection,receipt);
            if (typeof result === 'object') return result;
        } else if (['combine', 'separate', 'cleanup', 'retention'].includes(op)) {
            const state = await read(scope);
            if (!state.enabled || state.error || token !== state.token) return {error: conflict};
            const plan = planMaintenance(state, data);
            if (!plan) return {error: 'Selection is incompatible or no longer available. Reload the preview.'};
            result = await client.request(op, {scope, token, ...plan,
                ...(data.policy && {policy: encryptDiagnostic(data.policy)})});
        } else if (op === 'configure') {
            // Confirm protection works before authorizing the first write.
            if (data.enabled && decryptDiagnostic(encryptDiagnostic(scope)) !== scope) throw new Error();
            result = await client.request(op, {scope, token, enabled: data.enabled});
        } else if (op === 'learning') {
            result = await client.request(op, {scope, token, enabled: data.enabled});
        } else if (op === 'clear' || op === 'forget') {
            result = await client.request(op, {scope, token, id});
        } else if (op === 'linkGuidance' || op === 'guidanceChoice' || op === 'attribute' || op.startsWith('strategy')) {
            const state = await read(scope);
            const entry = state.entries.find(item => item.id === id);
            if (state.error || !entry || !state.enabled || state.token !== token) return {error: state.error || conflict};
            if (entry.release && op!=='strategyForget' && op!=='strategyCheck' &&
                !(op==='strategyDisable' && data.disabled) && !(op==='linkGuidance' && receipt?.guide?.reverse))
                return {error:'This release review has withheld the supporting lesson.'};
            if (op === 'linkGuidance' || op === 'guidanceChoice') {
                const last = entry.history.at(-1);
                const guide = receipt?.guide;
                let action = data.choice;
                let revision = data.revision;
                if (op === 'guidanceChoice') {
                    if (last.status !== 'curated' || last.revision !== revision ||
                        !(last.decision?.shortcut || last.outcome?.claim === 'local source pass')) return {error: conflict};
                } else {
                    if (!guide || guide.id !== id || guide.token !== token) return {error: conflict};
                    revision = guide.revision;
                    action = guide.reverse ? 'reversed' : 'applied';
                    // Keep ancestry even after removal. Restoring a snapshot can restore this guide.
                    if (!guide.reverse) {
                        if (revision !== last.revision) return {error: conflict};
                        entry.guides = [...(entry.guides || []).filter(g => g.digest !== guide.digest),
                            {revision, digest: guide.digest}].slice(-8);
                    }
                }
                entry.reviews = [...(entry.reviews || []), {revision, updated: Date.now(), action}].slice(-16);
            } else if (op === 'attribute') {
                if (!entry.history.at(-1).outcome?.rejected) return {error: conflict};
                entry.attribution = data.attribution;
            } else {
                const response = changeStrategy(entry, state.entries, data, services);
                if (response) return response;
            }
            // Preserve the original case revision, timestamp and Phase 16 score.
            const payload = encryptDiagnostic(envelope.parse(entry));
            result = await client.request('revise', {scope, token, id, payload, preserve: true});
        } else {
            const state = await read(scope);
            if (state.error) return state;
            if (!state.enabled || state.token !== token) return {error: conflict};
            const now = Date.now();
            const creating = op === 'create' || (op === 'review' && !id);
            const entry = creating
                ? {schema: 1, scope, id: randomUUID(), created: now, history: []}
                : state.entries.find(item => item.id === id);
            if (!entry) return {error: conflict};
            const last = entry.history.at(-1);
            let source = data;
            if (last?.outcome && !['status', 'feedback'].includes(op)) return {error: conflict};
            if (op === 'review') {
                const {kind, text, evidence} = data.decision;
                const files = data.manifest === undefined ? [] : [{path: '/package.json', content: data.manifest}];
                source = {kind, text, evidence, decision: data.decision, constraints: {
                    dependencies: captureDependencies(data.guides || [], []),
                    host: services?.host() || '', sdk: services?.sdk(files) || null, policy: registryPolicyRevision,
                }};
            }
            if ((op === 'create' || op === 'edit') && (data.kind === 'workflow' || last?.decision)) {
                return {error: 'Review this entry and its required fields before saving.'};
            }
            if (op === 'feedback') {
                if (!last?.outcome || maskPromptSecrets(data.correction) !== data.correction) {
                    return {error: 'Check the repair case and remove credentials from the correction.'};
                }
                const claim = data.feedback === 'helpful' ? last.outcome.claim : 'stale';
                source = outcomeNote({...last.outcome, claim, feedback: data.feedback, correction: data.correction});
            }
            if (op === 'status') source = last;
            if (op === 'rollback') source = entry.history.find(item => item.revision === data.revision);
            if (!source || data.revision && data.revision === last.revision) return {error: conflict};
            if ([source.text, source.evidence].some(value => maskPromptSecrets(value) !== value)) {
                return {error: 'Remove credentials from the note and evidence before saving.'};
            }
            const status = op === 'status' ? (data.disabled ? 'disabled' : 'curated') : last?.status || 'curated';
            const payload = append(entry, source, status, data.revision);
            result = await client.request(creating ? 'create' : 'revise', {scope, token, id: entry.id, payload,
                days: state.policy[category(entry)], invalidateLessons: source.outcome?.claim === 'stale', preserve: op === 'status' || op === 'rollback'});
        }
        if (result === 'full') return {error: 'Workspace memory is full. Forget an entry to make room.'};
        if (result !== 'ok') return {error: conflict};
        if (['configure', 'learning', 'clear', 'forget', 'cleanup'].includes(op)) skipped.delete(scope);
        return read(scope);
    }

    // Only a closed, project-free choice can cross the workspace boundary.
    // Never return this scope's history or allow general commands against it.
    const personalScope = 'personal-shortcut';
    const personalCommand = z.discriminatedUnion('op', [
        z.strictObject({op: z.literal('personalRead')}),
        z.strictObject({op: z.literal('personalSave'), ...version, shortcut: shortcutSchema.nullable()}),
    ]);
    async function personal(input) {
        const parsed = personalCommand.safeParse(input);
        if (!parsed.success) return {error: 'Choose a personal default from the list.'};
        let state = await read(personalScope);
        if (state.error) return {error: state.error};
        if (input.op === 'personalSave') {
            if (input.token !== state.token) return {error: conflict};
            if (!state.enabled) state = await run(personalScope, {op: 'configure', enabled: true, token: input.token});
            if (state.error) return {error: state.error};
            state = await run(personalScope, input.shortcut ? {op: 'review', token: state.token,
                id: state.entries[0]?.id, reviewed: true, decision: personalPreference(input.shortcut)}
                : {op: 'clear', token: state.token});
            if (state.error) return {error: state.error};
        }
        return {personalToken: state.token, shortcut: state.entries[0]?.history.at(-1).decision.shortcut || null};
    }

    // Preserve event order across overlapping retries and editor windows.
    // Manual writes still require the token the developer actually viewed.
    const pending = new Map();
    // A scope has a generation only while reads are in flight. Detaching
    // the generation retires all its readers without affecting a new one.
    const inspections = new Map();
    const isInspection = op => ['memoryEvolution', 'issueLearning', 'regressionHints'].includes(op);
    let closed = false;
    // Only unresolved invocations need to remember events. Record exact
    // keys, never workspace names. A newer inspection may already have
    // released its generation by the time the draft worker replies.
    const resolving = new Set();
    let sequence = 0;
    function reserveInspection(owner, op) {
        if (closed || !isInspection(op)) return;
        const request = {owner, op, order:++sequence, retired:new Set()};
        resolving.add(request);
        return request;
    }
    function cancelInspections(scope) {
        services?.retireDiscovery?.(scope);
        inspections.delete(scope);
        for (const request of resolving) request.retired.add(scope);
    }
    function inspect(scope, op, reservation) {
        if (!isInspection(op)) return;
        const order = reservation?.order ?? ++sequence;
        if (op === 'memoryEvolution') {
            for (const request of resolving) {
                if (request.op === op && request.order < order) request.retired.add(scope);
            }
        }
        const generation = inspections.get(scope) || {readers:0};
        inspections.set(scope, generation);
        generation.readers++;
        let expires = Infinity;
        const ticket = {
            current: () => !closed && inspections.get(scope) === generation &&
                (op !== 'memoryEvolution' || generation.latest === ticket) && Date.now() < expires,
            assistants: new Set(),
            bind(state, assistantId) {
                if (assistantId) ticket.assistants.add(assistantId);
                for (const entry of state.entries) {
                    const id = entry.history.at(-1).outcome?.issue?.assistant;
                    if (id) ticket.assistants.add(id);
                }
                for (const row of state.capacity?.records || []) expires = Math.min(expires, row.expires);
                return ticket.current();
            },
            release() {
                generation.readers--;
                if (!generation.readers && inspections.get(scope) === generation) inspections.delete(scope);
            },
        };
        if (op === 'memoryEvolution') {
            generation.latest?.onRetire?.();
            generation.latest = ticket;
        }
        return ticket;
    }
    const access = async (scope, input, receipt) => {
        const isPersonal = ['personalRead', 'personalSave'].includes(input?.op);
        if (scope === personalScope) return {error: conflict};
        const key = isPersonal ? personalScope : scope;
        const write = !['read', 'memoryEvolution', 'regressionHints', 'issueLearning', 'captureState', 'lessonPreview', 'cancelLesson', 'strategyCheck', 'personalRead'].includes(input?.op);
        if (write) {
            cancelInspections(key);
            library.invalidate(key, 1);
        }
        const ticket = receipt?.inspection || inspect(key, input?.op);
        const request = (pending.get(key) || Promise.resolve()).then(() => isPersonal ? personal(input) : run(scope, input, receipt))
            .catch(() => ({error: unavailable}));
        pending.set(key, request);
        const result = await request;
        const obsolete = ticket && (!ticket.current() || (receipt?.current && !receipt.current()));
        if (write) library.invalidate(key, -1);
        if (pending.get(key) === request) pending.delete(key);
        if (!receipt?.inspection) ticket?.release();
        if (obsolete) return {error: conflict};
        if (result.entries) {
            const links = revisionLinks(result.entries);
            for (const entry of result.entries) {
                entry.links = links.get(entry.id) || [];
            }
            if (result.enabled) result.failures = failureGroups(result.entries);
            for (const entry of result.entries) {
                const outcome = entry.history.at(-1).outcome;
                if (entry.strategy) entry.techniques = entry.release ? [] : techniques(outcome);
                if (outcome?.claim === 'local source pass') {
                    entry.evidenceSummary = repairEvidence(result.entries, outcome);
                    entry.confirmations = entry.evidenceSummary.roots.length;
                }
            }
        }
        return result;
    };
    // Only the host can pass a newly constructed review document. The
    // worker compares the token and deadline before committing it in place.
    access.saveDiscovery = async (scope, token, document, expires) => {
        if (closed || document.scope !== scope) return {error:conflict};
        const payload = encryptDiagnostic(discoveryState.parse(document));
        cancelInspections(scope);
        library.invalidate(scope, 1);
        try {
            const saved = await client.request('discovery', {scope,token,payload,expires});
            return saved === 'ok' ? {changed:true} : {error:conflict};
        } finally {
            library.invalidate(scope, -1);
        }
    };
    access.startRelease = (plan, start) => !closed && !!services.release &&
        startRelease(services.filename,plan,start);
    access.saveRelease = (plan, record, current) => {
        const {entry,scope,id,token,capture,original,expires,storage} = plan;
        if (closed || !services.release || !original || !current()) return {error:conflict};
        const payload = encryptDiagnostic(envelope.parse({...entry,release:releaseRecord.parse(record)}));
        const saved = commitRelease(services.filename,{scope,id,token,capture,original,payload,expires,storage},current);
        if (!saved) return {error:conflict};
        cancelInspections(scope);
        library.drop(scope);
        return {changed:true};
    };
    access.library = library.lookup;
    access.inspect = inspect;
    access.reserveInspection = reserveInspection;
    access.releaseReservation = request => resolving.delete(request);
    access.cancelReservations = owner => {
        for (const request of resolving) if (request.owner === owner) resolving.delete(request);
    };
    access.cancelInspections = cancelInspections;
    access.invalidate = scope => {
        access.cancelInspections(scope);
        library.drop(scope);
    };
    access.close = () => {
        closed = true;
        resolving.clear();
        for (const g of inspections.values()) g.latest?.onRetire?.();
        inspections.clear();
        library.close?.();
    };
    return access;
}

let worker, activeMemory;
export function openCodingMemory(directory, services) {
    const filename = path.join(directory, 'coding-memory.sqlite');
    worker = createStorageWorker('Coding memory', 'codingMemoryWorker.cjs', () => ({filename}));
    // Prune existing records even if the developer never reopens the panel.
    if (existsSync(filename)) worker.request('prune').catch(() => {});
    activeMemory = createCodingMemory(worker, {...services,filename});
    return activeMemory;
}
export function draftMemoryScope(scope, fresh) {
    return worker.request('draft', {scope, fresh}).catch(() => null);
}

export function closeCodingMemory() {
    activeMemory?.close();
    activeMemory = undefined;
    const current = worker;
    worker = undefined;
    return current?.close();
}
