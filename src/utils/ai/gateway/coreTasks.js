import fs from 'node:fs';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {z} from 'zod';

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
const usage = z.strictObject({started: z.array(id), requests: count, tokens: count, elapsed: count,
    cost: z.number().nonnegative(), ceiling: z.number().nonnegative().optional(), inFlight: count.optional()});
const proposal = z.strictObject({path: id, content: z.string().max(120000)});
const repair = z.strictObject({
    direct: z.boolean(), snapshot: z.string(), sdk: z.string(), sources: z.array(z.strictObject({path: id, hash: id})),
    paths: z.array(id).min(1).max(36), added: z.array(id), interactionPaths: z.array(id),
    completed: z.array(proposal), pending: z.array(id), questions: z.array(question).max(20),
    approvedManifest: id.optional(), guide: text.optional(), guideApproved: z.boolean().optional(),
    candidate: id.optional(), checks: z.array(id), outstanding: z.array(id),
    usage: usage.optional(), applying: z.boolean(), recoveryPath: id.optional(), migrateGuide: z.boolean(),
});
const taskSchema = z.strictObject({
    version: z.literal(1), id: z.uuid(), sequence: count, updatedAt: count,
    workspace: id, revision: id, request: text.min(1), findings: z.array(text).max(256),
    answers: z.array(answer).max(20), steps: z.array(id).max(128), pending: z.array(id).max(128),
    repair: repair.optional(),
});

// The caller identity is bound by the host, never read from a plugin payload.
// One active record per workspace, conversation or installed plugin.
export const workspaceRevision = files => digest(files.map(({path, content}) => [path, content])
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
export const sourceReferences = files => files.map(({path, content}) => ({path, hash: digest(content)}));
export const proposalRevision = (files, requirements) => digest([workspaceRevision(files), requirements]);

const credentialMarker = /-----BEGIN [\w ]*PRIVATE KEY-----|\b(?:bearer\s+(?!\$\{)\S{6,}|sk-[\w-]{12,}|gh[pousr]_[\w-]{12,}|github_pat_\w+|AKIA[A-Z0-9]{16})|https?:\/\/[^/\s:@]+:[^/\s@]+@/i;
const credentialAssignment = /([?&]?)(password|api[_-]?key|access[_-]?token|client[_-]?secret|authorization|private[_-]?key)["']?\s*[:=]\s*(["'`]?)([^\s"'`$,;}{]{5,})/gi;

function containsCredential(value, source) {
    if (credentialMarker.test(value)) return true;
    // In JS/TS a bare right-hand side can be a reference, call or await
    // expression. In free text and .env files, it can be the password itself.
    for (const [, query, field, quote, token] of value.matchAll(credentialAssignment)) {
        // A dynamic Authorization header may contain only the literal scheme.
        if (/^authorization$/i.test(field) && /^bearer$/i.test(token)) continue;
        if (quote || query || !source || /^\d+$/.test(token)) return true;
    }
    return false;
}

// Refuse credential-bearing checkpoints rather than redacting executable text
// and subsequently treating the altered proposal as approved source.
function validate(record) {
    const parsed = taskSchema.safeParse(record);
    if (!parsed.success) throw new Error(invalid);
    const serialized = JSON.stringify(parsed.data);
    if (Buffer.byteLength(serialized) > limit) throw new Error('Task is too large to save. Reduce the repair scope.');
    JSON.parse(serialized, function (key, value) {
        const source = key === 'content' && /\.[cm]?[jt]sx?$/i.test(this.path);
        if (typeof value === 'string' && containsCredential(value, source)) {
            throw new Error('Remove credentials before saving an AI task.');
        }
        return value;
    });
    return parsed.data;
}

export function createCoreTaskStore(directory, now = Date.now) {
    const filename = owner => path.join(directory, digest(owner) + '.json');
    function prune() {
        if (!fs.existsSync(directory)) return;
        for (const name of fs.readdirSync(directory)) {
            if (!/^[a-f0-9]{64}\.json(?:\.[a-f0-9-]+\.tmp)?$/.test(name)) continue;
            const file = path.join(directory, name);
            if (now() - fs.statSync(file).mtimeMs >= lifetime || name.endsWith('.tmp')) fs.unlinkSync(file);
        }
    }
    function inspect(owner) {
        const file = filename(owner);
        if (!fs.existsSync(file)) return null;
        try {
            if (fs.statSync(file).size > limit + 256) throw new Error(invalid);
            const {data, checksum} = JSON.parse(fs.readFileSync(file, 'utf8'));
            if (digest([owner, data]) !== checksum) throw new Error(invalid);
            const task = validate(data);
            if (now() - task.updatedAt < lifetime) return task;
            fs.unlinkSync(file);
            return null;
        } catch { throw new Error(invalid); }
    }
    // A synchronous compare-and-swap also makes a reservation durable before
    // the provider's synchronous dispatch callback returns.
    function save(owner, data, previous) {
        const current = inspect(owner);
        if (current?.id !== previous?.id || current?.sequence !== previous?.sequence) throw new Error(stale);
        const next = validate({...data, sequence: (previous?.sequence ?? -1) + 1, updatedAt: now()});
        const file = filename(owner);
        const temporary = file + '.' + randomUUID() + '.tmp';
        fs.mkdirSync(directory, {recursive: true, mode: 0o700});
        try {
            const fd = fs.openSync(temporary, 'wx', 0o600);
            try {
                fs.writeFileSync(fd, JSON.stringify({data: next, checksum: digest([owner, next])}));
                fs.fsyncSync(fd);
            } finally { fs.closeSync(fd); }
            fs.renameSync(temporary, file);
        } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
        return next;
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
    return {inspect, save, discard, prune};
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
        return store.save(owner, newTask({workspace: owner[1], request, revision, findings, pending}));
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
        answers: answer ? [...current.answers, answer] : current.answers}, current);
}
