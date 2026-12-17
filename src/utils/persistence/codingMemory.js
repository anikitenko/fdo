import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {existsSync} from 'node:fs';
import {z} from 'zod';
import {maskPromptSecrets} from '../ai/gateway/promptSecrets';
import {createStorageWorker} from './storageWorkerClient';
import {decryptDiagnostic, encryptDiagnostic} from './osProtection';
import {confirmations, feedbackCommand, outcomeCommands, outcomeNote, outcomeSchema, transition} from './repairOutcomes';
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
    ...note, outcome: outcomeSchema.optional(), status: z.enum(['curated', 'disabled']), revision: z.int().positive(), supersedes: z.int().positive().nullable(),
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

function append(entry, source, status = 'curated', restoredFrom) {
    const {kind, text, evidence, outcome} = source;
    const previous = entry.history.at(-1)?.revision;
    entry.history.push({kind, text, evidence, ...(outcome && {outcome}), status, updated: Date.now(),
        revision: (previous || 0) + 1, supersedes: previous ?? null, ...(restoredFrom && {restoredFrom})});
    entry.history = entry.history.slice(-limits.revisions);
    return encryptDiagnostic(envelope.parse(entry));
}

export function createCodingMemory(client, services) {
    async function read(scope) {
        const {rows, ...state} = await client.request('read', {scope});
        try {
            return {...state, limits, entries: rows.map(row => decode(scope, row))};
        } catch {
            // Keep disable and clear available even if a protected record cannot be opened.
            return {...state, limits, entries: [], error: unavailable};
        }
    }

    async function record(scope, data) {
        const state = await read(scope);
        if (state.error || !state.enabled || state.capture !== data.capture) return {};
        const result = transition(data, state.entries, services);
        if (!result) return {};
        const {outcome} = result;
        const entry = result.entry || {schema: 1, scope, id: randomUUID(), created: Date.now(), history: []};
        const previous = entry.history.at(-1);
        if (previous && JSON.stringify(previous.outcome) === JSON.stringify(outcome)) {
            return {id: entry.id, revision: previous.revision};
        }
        const payload = append(entry, outcomeNote(outcome));
        const saved = await client.request(previous ? 'revise' : 'create', {scope, token: state.token, id: entry.id, payload});
        return saved === 'ok' ? {id: entry.id, revision: entry.history.at(-1).revision, changed: true} : {};
    }

    async function run(scope, input) {
        const parsed = command.safeParse(input);
        if (!parsed.success) return {error: 'Invalid memory request. Check the entry and its length.'};
        const data = parsed.data;
        const {op, token, id} = data;
        if (op === 'captureState') return client.request(op, {scope});
        if (data.capture) return record(scope, data);
        if (op === 'read') return read(scope);
        let result;
        if (op === 'configure') {
            // Confirm protection works before authorizing the first write.
            if (data.enabled && decryptDiagnostic(encryptDiagnostic(scope)) !== scope) throw new Error();
            result = await client.request(op, {scope, token, enabled: data.enabled});
        } else if (op === 'learning') {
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
            const last = entry.history.at(-1);
            let source = data;
            if (last?.outcome && !['status', 'feedback'].includes(op)) return {error: conflict};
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
            result = await client.request(op === 'create' ? 'create' : 'revise', {scope, token, id: entry.id, payload});
        }
        if (result === 'full') return {error: 'Workspace memory is full. Forget an entry to make room.'};
        if (result !== 'ok') return {error: conflict};
        return read(scope);
    }

    // Preserve event order across overlapping retries and editor windows.
    // Manual writes still require the token the developer actually viewed.
    const pending = new Map();
    return async (scope, input) => {
        const request = (pending.get(scope) || Promise.resolve()).then(() => run(scope, input))
            .catch(() => ({error: unavailable}));
        pending.set(scope, request);
        const result = await request;
        if (pending.get(scope) === request) pending.delete(scope);
        if (result.entries) {
            for (const entry of result.entries) {
                const outcome = entry.history.at(-1).outcome;
                if (outcome?.claim === 'local source pass') entry.confirmations = confirmations(result.entries, outcome);
            }
        }
        return result;
    };
}

let worker;
export function openCodingMemory(directory, services) {
    const filename = path.join(directory, 'coding-memory.sqlite');
    worker = createStorageWorker('Coding memory', 'codingMemoryWorker.cjs', () => ({filename}));
    // Prune existing records even if the developer never reopens the panel.
    if (existsSync(filename)) worker.request('prune').catch(() => {});
    return createCodingMemory(worker, services);
}
export function draftMemoryScope(scope, fresh) {
    return worker.request('draft', {scope, fresh}).catch(() => null);
}

export function closeCodingMemory() {
    const current = worker;
    worker = undefined;
    return current?.close();
}
