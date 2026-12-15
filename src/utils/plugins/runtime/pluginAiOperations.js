// One endpoint per authenticated worker. Only the host can produce progress or snapshot evidence.
const permissions = {
    list: ['system.ai', 'system.ai.assistants.list'],
    desktop: ['system.ai', 'system.ai.assistants.list', 'system.ai.request', 'system.ai.desktop'],
    launch: ['system.ai.browser.launch'],
    text: ['system.ai', 'system.ai.request'],
    inspect: ['system.ai', 'system.ai.request', 'system.ai.browser.inspect'],
    interact: ['system.ai', 'system.ai.request', 'system.ai.browser.inspect', 'system.ai.browser.interact'],
};
const terminal = new Set(['completed', 'failed', 'cancelled']);
const denied = (code) => ({ ok: false, code });
const exact = (input, keys) =>
    Object.keys(input).length === keys.length && keys.every((key) => Object.hasOwn(input, key));
const validId = (id) => typeof id === 'string' && /^[a-zA-Z0-9_.:-]{1,128}$/.test(id);
export class AIHostError extends Error {
    constructor(code) {
        super(code);
        this.code = code;
    }
}

export function createPluginAiEndpoint({
    current,
    grants,
    declared,
    inventory,
    run,
    createBrowsers,
    timeoutMs = 300000,
}) {
    const records = new Map();
    let disposed = false;
    let active;
    const authorized = (mode) => {
        if (disposed || !current()) return false;
        const allowed = grants(),
            wanted = declared();
        return permissions[mode].every((id) => allowed.includes(id) && wanted.includes(id));
    };
    const browsers = createBrowsers?.({ inventory, authorized });
    function update(entry, changes) {
        if (terminal.has(entry.state.phase)) return;
        entry.state = { ...entry.state, ...changes, revision: entry.state.revision + 1 };
        if (terminal.has(entry.state.phase)) {
            if (active === entry) active = undefined;
            clearInterval(entry.monitor);
            clearTimeout(entry.deadline);
            entry.expiry = setTimeout(() => records.delete(entry.state.operationId), 600000);
            entry.expiry.unref?.();
        }
    }
    function abort(entry, code) {
        if (terminal.has(entry.state.phase)) return;
        update(entry, code === 'CANCELLED' ? { phase: 'cancelled' } : { phase: 'failed', code });
        entry.controller.abort();
    }
    function check(entry) {
        if (entry.controller.signal.aborted) throw new AIHostError('CANCELLED');
        if (!authorized(entry.state.access)) throw new AIHostError('ACCESS_DENIED');
        if (entry.state.browserSessionId) browsers.borrow(entry.state);
        const match = inventory().find((item) => item.assistant.id === entry.state.assistantId);
        if (!match || match.fingerprint !== entry.fingerprint) throw new AIHostError('ASSISTANT_STALE');
    }
    const failure = (error) => (error instanceof AIHostError ? error.code : 'PROVIDER_FAILED');
    async function execute(entry, selection, prompt) {
        const { access } = entry.state;
        const progress = (phase) => {
            check(entry);
            update(entry, { phase });
        };
        try {
            check(entry);
            const text = await run({
                selection,
                prompt,
                access,
                pickedTab: entry.state.browserSessionId ? browsers.borrow(entry.state) : undefined,
                signal: entry.controller.signal,
                progress,
                check: () => check(entry),
                fail: (code) => abort(entry, code),
                snapshot() {
                    check(entry);
                    if (access === 'text') throw new AIHostError('ACCESS_DENIED');
                    update(entry, { phase: 'generating', snapshots: entry.state.snapshots + 1 });
                },
            });
            check(entry);
            if (access !== 'text' && entry.state.snapshots === 0) throw new AIHostError('INSPECTION_FAILED');
            if (typeof text !== 'string' || !text.trim() || text.length > 524288)
                throw new AIHostError('INVALID_RESPONSE');
            update(entry, { phase: 'completed', text });
        } catch (error) {
            abort(entry, failure(error));
        }
    }
    function request(value) {
        if (disposed || !current()) return denied('HOST_UNAVAILABLE');
        if (!value || typeof value !== 'object' || Array.isArray(value)) return denied('INVALID_REQUEST');
        const { action, operationId, assistantId, access, prompt } = value;
        if (action === 'list' && exact(value, ['action'])) {
            if (!authorized('list')) return denied('ACCESS_DENIED');
            return { ok: true, assistants: inventory().map((item) => item.assistant) };
        }
        const managed = action === 'browser.start';
        if (['browser.list', 'browser.launch', 'browser.status', 'browser.disconnect'].includes(action)) {
            if (!browsers) return denied('HOST_UNSUPPORTED');
            if (active && action === 'browser.launch') return denied('RATE_LIMITED');
            return browsers.request(value);
        }
        if (!validId(operationId)) return denied('INVALID_REQUEST');
        if (action === 'start' || managed) {
            const keys = ['action', 'operationId', 'assistantId', 'access', 'prompt'];
            if (managed) keys.push('browserSessionId');
            if (
                !exact(value, keys) ||
                !validId(assistantId) ||
                !['text', 'inspect', 'interact'].includes(access) ||
                typeof prompt !== 'string' ||
                prompt.length > 131072 ||
                !prompt.trim() ||
                records.has(operationId)
            ) {
                return denied('INVALID_REQUEST');
            }
            if (!authorized(access)) return denied('ACCESS_DENIED');
            if (active) return denied('RATE_LIMITED');
            const selected = inventory().find((item) => item.assistant.id === assistantId);
            if (!selected) return denied('ASSISTANT_STALE');
            if (managed) {
                if (!browsers) return denied('HOST_UNSUPPORTED');
                browsers.borrow(value);
            } else if (!selected.assistant.modes.includes(access))
                return denied(access === 'text' ? 'PROVIDER_UNAVAILABLE' : 'MCP_UNAVAILABLE');
            if (records.size >= 8) {
                const oldest = records.keys().next().value;
                clearTimeout(records.get(oldest).expiry);
                records.delete(oldest);
            }
            const identity = { operationId, assistantId, access };
            if (managed) identity.browserSessionId = value.browserSessionId;
            const entry = {
                controller: new AbortController(),
                fingerprint: selected.fingerprint,
                state: { ...identity, phase: 'queued', revision: 0, snapshots: 0 },
            };
            records.set(operationId, entry);
            active = entry;
            entry.deadline = setTimeout(() => abort(entry, 'TIMEOUT'), timeoutMs);
            entry.monitor = setInterval(() => {
                try {
                    check(entry);
                } catch (error) {
                    abort(entry, failure(error));
                }
            }, 1000);
            // Return before prompting, opening an MCP connection or dispatching inference.
            setImmediate(() => void execute(entry, selected, prompt));
            return { ok: true, ...identity };
        }
        if (!['status', 'cancel'].includes(action) || !exact(value, ['action', 'operationId']))
            return denied('INVALID_REQUEST');
        const entry = records.get(operationId);
        if (!entry) return denied('OPERATION_NOT_FOUND');
        if (action === 'cancel') {
            abort(entry, 'CANCELLED');
            return { ok: true, operationId };
        }
        if (!authorized(entry.state.access)) {
            abort(entry, 'ACCESS_DENIED');
            return denied('ACCESS_DENIED');
        }
        if (entry.state.browserSessionId) browsers.borrow(entry.state);
        if (entry.state.phase === 'completed') check(entry);
        return { ok: true, ...entry.state };
    }
    return {
        busy: () => !!active,
        testTarget: (value) => browsers?.testTarget(value),
        disconnectBrowser: () => browsers?.close(),
        authorized,
        request(value) {
            try {
                return request(value);
            } catch (error) {
                return denied(error instanceof AIHostError ? error.code : 'HOST_UNAVAILABLE');
            }
        },
        close() {
            disposed = true;
            browsers?.close();
            for (const entry of records.values()) {
                abort(entry, 'CANCELLED');
                clearTimeout(entry.expiry);
            }
            records.clear();
        },
    };
}
