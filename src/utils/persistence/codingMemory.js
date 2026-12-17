import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {existsSync} from 'node:fs';
import {z} from 'zod';
import {maskPromptSecrets} from '../ai/gateway/promptSecrets';
import {createStorageWorker} from './storageWorkerClient';
import {decryptDiagnostic, encryptDiagnostic} from './osProtection';
import limits from './codingMemoryLimits.cjs';

const note = {
    kind: z.enum(['case', 'fact', 'preference', 'workflow', 'decision']),
    text: z.string().trim().min(1).max(limits.text),
    evidence: z.string().trim().max(limits.evidence),
};
const version = {token: z.uuid().nullable()};
const target = {...version, id: z.uuid()};
const command = z.discriminatedUnion('op', [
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
    ...note, status: z.enum(['curated', 'disabled']), revision: z.int().positive(), supersedes: z.int().positive().nullable(),
    restoredFrom: z.int().positive().optional(), updated: z.int().nonnegative(),
});
const envelope = z.strictObject({
    schema: z.literal(1), scope: z.string(), id: z.uuid(), created: z.int().nonnegative(),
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

export function createCodingMemory(client) {
    async function read(scope) {
        const {rows, ...state} = await client.request('read', {scope});
        try {
            return {...state, limits, entries: rows.map(row => decode(scope, row))};
        } catch {
            // Keep disable and clear available even if a protected record cannot be opened.
            return {...state, limits, entries: [], error: unavailable};
        }
    }

    async function run(scope, input) {
        const parsed = command.safeParse(input);
        if (!parsed.success) return {error: 'Invalid memory request. Check the entry and its length.'};
        const data = parsed.data;
        const {op, token, id} = data;
        if (op === 'read') return read(scope);
        let result;
        if (op === 'configure') {
            // Confirm protection works before authorizing the first write.
            if (data.enabled && decryptDiagnostic(encryptDiagnostic(scope)) !== scope) throw new Error();
            result = await client.request(op, {scope, token, enabled: data.enabled});
        } else if (op === 'clear' || op === 'forget') {
            result = await client.request(op, {scope, token, id});
        } else {
            const state = await read(scope);
            if (state.error) return state;
            if (!state.enabled || state.token !== token) return {error: conflict};
            const now = Date.now();
            const entry = op === 'create'
                ? {schema: 1, scope, id: randomUUID(), created: now, history: []}
                : state.entries.find(item => item.id === id);
            if (!entry) return {error: conflict};
            const previous = entry.history.at(-1)?.revision;
            let source = data;
            if (op === 'status') source = entry.history.at(-1);
            if (op === 'rollback') source = entry.history.find(item => item.revision === data.revision);
            if (!source || data.revision && data.revision === previous) return {error: conflict};
            const {kind, text, evidence} = source;
            if ([text, evidence].some(value => maskPromptSecrets(value) !== value)) {
                return {error: 'Remove credentials from the note and evidence before saving.'};
            }
            const status = op === 'status' ? (data.disabled ? 'disabled' : 'curated') : entry.history.at(-1)?.status || 'curated';
            entry.history.push({kind, text, evidence, status, updated: now, revision: (previous || 0) + 1,
                supersedes: previous ?? null, ...(op === 'rollback' && {restoredFrom: data.revision})});
            entry.history = entry.history.slice(-limits.revisions);
            const payload = encryptDiagnostic(envelope.parse(entry));
            result = await client.request(op === 'create' ? 'create' : 'revise', {scope, token, id: entry.id, payload});
        }
        if (result === 'full') return {error: 'Workspace memory is full. Forget an entry to make room.'};
        if (result !== 'ok') return {error: conflict};
        return read(scope);
    }

    return async (scope, input) => {
        try { return await run(scope, input); }
        catch { return {error: unavailable}; }
    };
}

let worker;
export function openCodingMemory(directory) {
    const filename = path.join(directory, 'coding-memory.sqlite');
    worker = createStorageWorker('Coding memory', 'codingMemoryWorker.cjs', () => ({filename}));
    // Prune existing records even if the developer never reopens the panel.
    if (existsSync(filename)) worker.request('prune').catch(() => {});
    return createCodingMemory(worker);
}
export function draftMemoryScope(scope, fresh) {
    return worker.request('draft', {scope, fresh}).catch(() => null);
}

export function closeCodingMemory() {
    const current = worker;
    worker = undefined;
    return current?.close();
}
