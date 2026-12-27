import {repairAttributionSchema} from './repairAttribution';
import {kinds as rejectionKinds} from './proposalFailure.cjs';
import {rankDecision} from './repairRanking';
import {behaviorSchema} from './repairBehavior';
import {maskPromptSecrets, MASKED_SECRET} from './promptSecrets';
import fs from 'node:fs';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {z} from 'zod';
import {diagnosisSchema} from './repairDiagnosis';
import {independentSchema} from './independentVerification';
import {repairHistorySchema, repairReceipt, presentation, capturedResponse, generationStamp} from './repairHistory';

const day = 86400000;
const lifetime = 7 * day;
const limit = 8 * 1024 * 1024;
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const invalid = 'Invalid saved task. Discard it and start a new request.';
const stale = 'The saved task changed. Inspect the latest task before continuing.';
const id = z.string().trim().min(1).max(500);
const count = z.int().nonnegative();
const text = z.string().max(64000);
const answer = z.strictObject({question: text, answer: text});
const question = z.strictObject({question: text, options: z.array(text).max(8),
    availablePaths: z.array(id).optional(), repairPathsByOption: z.array(z.array(id)).optional()});
const admissions = z.array(z.strictObject({
    kind:z.enum(['transport','diagnosis','collaborator','correction','initial','continuation']), number:count, input:count,
    output:count, cost:z.number().nonnegative().nullable(), verifyMs:count, ms:count, needed:count,
})).max(64).optional();
const fingerprint = z.string().regex(/^[a-f0-9]{64}$/);
const dispatch = z.strictObject({
    id: z.uuid(), step: id, number: count, route: fingerprint, fingerprint,
    generation: generationStamp.optional(),
    input: count, output: count, cost: z.number().nonnegative().nullable(),
    status: z.enum(['pending', 'completed', 'uncertain']),
    outcome: z.enum(['response', 'rejected']).optional(),
});
export const recoveryUsage = z.strictObject({authority: fingerprint.optional(), started: z.array(id), requests: count, tokens: count, elapsed: count,
    dispatch: dispatch.optional(), activity: z.enum(['transport','local']).optional(),
    legacyUncertain: z.boolean().optional(),
    admissions, answerCount:count.optional(), maxRequests:count.optional(), maxTokens:count.optional(), maxDurationMs:count.optional(), requirePrice:z.boolean().optional(),
    unpriced:count.optional(), verificationMs:count.optional(), dispatchMs:count.optional(), transports:count.optional(),
    collaborators:count.optional(), diagnostics:count.optional(),
    cost: z.number().nonnegative(), ceiling: z.number().nonnegative().optional(), inFlight: count.optional()});
const proposal = z.strictObject({path: id, content: z.string().max(120000)});
const spend = {
    requests:count, tokens:count, elapsed:count, cost:z.number().nonnegative(), unpriced:count,
    transports:count, collaborators:count, diagnostics:count,
};
const allowance = z.strictObject({...spend, verificationMs:count, remainingRequests:count, remainingTokens:count,
    remainingMs:count, remainingUsd:z.number().nonnegative().nullable()});
const recoveryReason = z.enum(['context','permission','unavailable','scope','budget','stale','question','checks',
    'repeat','cancelled','interrupted','rejected','diagnosis','intentional']);
const forecast = z.strictObject({
    input:count.optional(),output:count.optional(),requests:count.optional(),tokens:count.optional(),
    ms:count.optional(),verifyMs:count.optional(),cost:z.number().nonnegative().nullable().optional(),
    limit:z.enum(['context','request','time','token','estimated cost','permission']).optional(),
});
const stepDecision = z.strictObject({
    ranking:rankDecision.optional(),
    observation:z.strictObject({
        candidate:fingerprint.optional(), passed:count.optional(),total:count.optional(),discarded:z.boolean(),
        model:z.string().regex(/^[a-z0-9_@./:~+-]{1,160}$/i).optional(),
        omitted:count.optional(),unstable:z.boolean(),
    }).optional(),
    behavior:behaviorSchema.optional(),
    round:count, action:z.enum(['correct','restore','change','decompose','diagnose','pause','stop','review']),
    cause:z.union([recoveryReason,z.enum(['progress','new-stage','first','regression','patch','cycle','stalled','separable','uncertain','passed'])]),
    remaining:count, broken:count, independentFailures:count.optional(), checkpoint:count.optional(), delta:z.strictObject(spend).optional(), forecast:forecast.optional(),
});
const validationGates = z.array(z.tuple([id, z.enum(['passed','failed','not-run','blocked','stale','skipped'])]));
const flow = z.strictObject({
    rejections:z.array(z.strictObject({
        round:count, kind:z.enum(rejectionKinds),
        action:z.enum(['retry','repeat','unsupported','permission','budget']),
    })).max(64).optional(),
    diagnosis:diagnosisSchema.optional(), independent:independentSchema.optional(), admissions, decisions:z.array(stepDecision).max(64).optional(), balance:allowance.optional(),
    phase: z.enum(['reproduce','propose','validate','recover','ready','blocked','paused','stopped','failed']),
    transition: id, dispatch: id.optional(), round: count, destination: id,
    baseline: z.enum(['pending','unavailable','passing','failing']),
    application:z.strictObject({technique:z.enum(['matched','different','unknown']),
        checks:z.enum(['passed','failed','unverified'])}).optional(),
    evidence: z.strictObject({
        contract:z.strictObject({samples:count, checked:count, conflict:z.boolean()}).optional(),
        mode:z.enum(['replayed','unsupported','limit','mismatch','missing','uncertain','omitted']),
        start:count.optional(), end:count.optional(), before:count.optional(), bytes:count.optional(), measured:z.boolean(),
    }).optional(),
    reason: recoveryReason.optional(),
    gates: validationGates,
    suite: id.optional(), measured: z.boolean().optional(), rolledBack: z.boolean().optional(),
    retained: count, fixed: count, broken: count, remaining: count,
    // Persist an unvalidated result separately from the strongest measured draft.
    search: z.strictObject({evaluated:count, selected:count, gained:count,
        synthesized:count.optional(), algorithmSelections:count.optional(), timedOutDrafts:count.optional(),
        probes:count.optional(), counterexamples:count.optional(), ambiguous:count.optional(),
        lastAlgorithm:z.enum(['decimal coefficients','compensated summation',
            'glob','history','cache','graph','intervals','scheduler','filter','wire','sdk']).optional(),
    }).optional(),
    staged: z.array(proposal).optional(), stagedRevision:fingerprint.optional(), response:capturedResponse.optional(),
    pendingCorrection:fingerprint.optional(),
    presented:presentation.optional(), reviewer:capturedResponse.optional(), measuredCandidate:fingerprint.optional(),
    rejected:z.strictObject({candidate:fingerprint, gates:validationGates, suite:id.optional(), independent:independentSchema.optional()}).optional(),
});
const repair = z.strictObject({
    attribution:repairAttributionSchema.optional().catch(undefined),
    flow: flow.optional(), contract:id.optional(), capturedDispatch: z.uuid().optional(),
    imageFingerprint: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    contextFingerprint: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    verification:fingerprint.optional(), range:z.tuple([count,count]).optional(),
    direct: z.boolean(), snapshot: z.string(), sdk: z.string(), sources: z.array(z.strictObject({path: id, hash: id})),
    paths: z.array(id).min(1).max(36), added: z.array(id), interactionPaths: z.array(id),
    completed: z.array(proposal), pending: z.array(id), questions: z.array(question).max(20),
    approvedManifest: id.optional(), guide: text.optional(), guideApproved: z.boolean().optional(),
    guidePreflight: z.literal(true).optional(),
    issueAttempt:id.optional(), policy:id.optional(), baselineChecks:z.array(z.tuple([id,z.boolean()])).optional(), receipt:repairReceipt.optional(),
    history: repairHistorySchema(proposal).optional(),
    approvedRevision:fingerprint.optional(), candidate: id.optional(), checks: z.array(id), outstanding: z.array(id),
    usage: recoveryUsage.optional(), applying: z.boolean(), recoveryPath: id.optional(), migrateGuide: z.boolean(),
});
const taskSchema = z.strictObject({
    version: z.literal(1), id: z.uuid(), sequence: count, updatedAt: count,
    workspace: id, revision: id, request: text.min(1), findings: z.array(text).max(256),
    answers: z.array(answer).max(20), steps: z.array(id).max(128), pending: z.array(id).max(128),
    repair: repair.optional(), retired: z.literal(true).optional(),
});

// The caller identity is bound by the host, never read from a plugin payload.
// Linked attempts have their own keys, independent of the active editor task.
export const workspaceRevision = files => digest(files.map(({path, content}) => [path, content])
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
export const sourceReferences = files => files.map(({path, content}) => ({path, hash: digest(content)}));
export const proposalRevision = (files, requirements) => digest([workspaceRevision(files), requirements]);

// Refuse credential-bearing checkpoints rather than redacting executable text
// and subsequently treating the altered proposal as approved source.
function validate(record) {
    const parsed = taskSchema.safeParse(record);
    if (!parsed.success) throw new Error(invalid);
    let serialized = JSON.stringify(parsed.data);
    // Optional evidence cannot consume the last bytes of an otherwise valid checkpoint.
    if (parsed.data.repair?.attribution && Buffer.byteLength(serialized)>limit) {
        delete parsed.data.repair.attribution;
        serialized=JSON.stringify(parsed.data);
    }
    if (Buffer.byteLength(serialized) > limit) throw new Error('Task is too large to save. Reduce the repair scope.');
    JSON.parse(serialized, function (key, value) {
        const source = key === 'content' && /\.[cm]?[jt]sx?$/i.test(this.path);
        if (typeof value === 'string' && (maskPromptSecrets(value, {source}) !== value ||
            (key === 'content' && value.includes(MASKED_SECRET)))) {
            throw new Error('Remove credentials before saving an AI task.');
        }
        return value;
    });
    return parsed.data;
}

export function createCoreTaskStore(directory, now = Date.now) {
    const filename = owner => path.join(directory, digest(owner) + '.json');
    // Erase expired source and evidence. A linked attempt ID must never
    // become eligible for a fresh allowance after retention expires.
    function expire(file) {
        if (fs.statSync(file).size > limit + 256) return;
        let record;
        try {
            record = JSON.parse(fs.readFileSync(file, 'utf8'));
        } catch { return; } // Do not silently replace a damaged checkpoint.
        if (!record?.data || record.data.retired) return;
        const attempt = record.data.repair?.issueAttempt;
        if (attempt) publish(file, {expiredAttempt:digest(attempt)});
        else fs.unlinkSync(file);
    }
    function prune() {
        if (!fs.existsSync(directory)) return;
        for (const name of fs.readdirSync(directory)) {
            if (!/^[a-f0-9]{64}\.json(?:\.[a-f0-9-]+\.tmp)?$/.test(name)) continue;
            const file = path.join(directory, name);
            if (name.endsWith('.tmp')) fs.unlinkSync(file);
            else if (now() - fs.statSync(file).mtimeMs >= lifetime) expire(file);
        }
    }
    function inspect(owner, legacyAttempt) {
        const file = filename(owner);
        if (!fs.existsSync(file)) return null;
        try {
            if (fs.statSync(file).size > limit + 256) throw new Error(invalid);
            const {data, checksum, expiredAttempt} = JSON.parse(fs.readFileSync(file, 'utf8'));
            // Only the legacy workspace slot may refer to a different attempt.
            if (legacyAttempt && expiredAttempt && expiredAttempt !== digest(legacyAttempt)) return null;
            if (digest([owner, data]) !== checksum) throw new Error(invalid);
            const task = validate(data);
            if (task.retired) return task;
            if (now() - task.updatedAt < lifetime) return task;
            expire(file);
            if (task.repair?.issueAttempt && (!legacyAttempt || task.repair.issueAttempt === legacyAttempt)) throw new Error(invalid);
            return null;
        } catch { throw new Error(invalid); }
    }
    // A synchronous compare-and-swap also makes a reservation durable before
    // the provider's synchronous dispatch callback returns.
    function save(owner, data, previous) {
        const current = inspect(owner);
        if (current?.id !== previous?.id || current?.sequence !== previous?.sequence) throw new Error(stale);
        return write(owner, validate({...data, sequence: (previous?.sequence ?? -1) + 1, updatedAt: now()}));
    }
    function write(owner, next) {
        publish(filename(owner), {data: next, checksum: digest([owner, next])});
        return next;
    }
    function publish(file, envelope) {
        const temporary = file + '.' + randomUUID() + '.tmp';
        fs.mkdirSync(directory, {recursive: true, mode: 0o700});
        try {
            const fd = fs.openSync(temporary, 'wx', 0o600);
            try {
                fs.writeFileSync(fd, JSON.stringify(envelope));
                fs.fsyncSync(fd);
            } finally { fs.closeSync(fd); }
            fs.renameSync(temporary, file);
        } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
    }
    function discard(owner, expected) {
        let current;
        try { current = inspect(owner); }
        catch (error) {
            if (expected !== null) throw error;
            fs.unlinkSync(filename(owner));
            return;
        }
        if (!current) return;
        if (current.id !== expected?.id || current.sequence !== expected?.sequence) throw new Error(stale);
        fs.unlinkSync(filename(owner));
    }
    // Publish the original revision first. A crash before removing the old
    // slot leaves the new key authoritative and the old token unchanged.
    function migrate(previousOwner, owner, expected) {
        const previous = inspect(previousOwner);
        assertTask(previous, expected);
        if (inspect(owner)) throw new Error(stale);
        write(owner, previous);
        discard(previousOwner, previous);
        return previous;
    }
    return {inspect, save, discard, prune, migrate};
}

export function newTask({workspace, revision, request, findings = [], answers = [], pending = []}) {
    return {version: 1, id: randomUUID(), workspace, revision, request, findings, answers, steps: [], pending};
}

export function assertTask(task, expected) {
    if (!task || task.id !== expected?.id || task.sequence !== expected?.sequence) throw new Error(stale);
}

// Public task lifecycle for Chat and plugin clients. No provider dispatch,
// workspace authority, caller-selected owners or editor approvals cross here.
export function callAIGateway(store, owner, data) {
    const {op, request, findings, pending, revision, step, answer} = data || {};
    if (op === 'discard') {
        store.discard(owner, data.corrupt ? null : data);
        return null;
    }
    const current = store.inspect(owner);
    if (op === 'inspect') return current;
    if (op === 'create') {
        if (current) throw new Error('Finish or discard the existing task first.');
        return store.save(owner, newTask({workspace: owner[1], request: maskPromptSecrets(request),
            revision, findings: findings?.map(item => maskPromptSecrets(item)), pending}));
    }
    assertTask(current, data);
    if (current.revision !== revision) throw new Error('Source revision changed. Start a new task.');
    if (op === 'resume') return store.save(owner, current, current);
    if (op === 'complete' && !current.pending.length) {
        store.discard(owner, current);
        return null;
    }
    if (op !== 'checkpoint' || !step || step !== current.pending[0]) throw new Error('Expected the next unfinished step.');
    return store.save(owner, {...current, pending: current.pending.slice(1), steps: [...current.steps, step],
        answers: answer ? [...current.answers, {...answer, question: maskPromptSecrets(answer.question),
            answer: maskPromptSecrets(answer.answer)}] : current.answers}, current);
}
