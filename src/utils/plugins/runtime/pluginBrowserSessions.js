import { AIHostError } from './pluginAiOperations';
import { engineAvailability, engines, openIsolatedBrowser, targetPage } from './isolatedBrowser';

const fail = (code) => {
    throw new AIHostError(code);
};
const exact = (value, fields) =>
    Object.keys(value).length === fields.length && fields.every((k) => Object.hasOwn(value, k));
const supported = (selection) =>
    selection.assistant.provider === 'codex-cli' && selection.assistant.purpose === 'coding';

// One independently authorized browser per authenticated plugin worker.
export function createBrowserSessions({
    inventory,
    authorized,
    approve,
    open = openIsolatedBrowser,
    availability = engineAvailability,
}) {
    const seen = new Set();
    let session;
    function authorize(access) {
        if (!['inspect', 'interact'].includes(access) || !authorized(access) || !authorized('launch'))
            fail('ACCESS_DENIED');
    }
    function select(id) {
        const item = inventory().find((candidate) => candidate.assistant.id === id);
        if (!item) fail('ASSISTANT_STALE');
        return item;
    }
    function end(entry, code) {
        if (!entry || entry.controller.signal.aborted) return;
        clearInterval(entry.monitor);
        entry.state = code ? { phase: 'failed', code } : { phase: 'closed' };
        entry.revision++;
        entry.controller.abort();
        entry.tab = undefined;
    }
    function verify(entry) {
        if (entry !== session || entry.controller.signal.aborted) fail('BROWSER_CLOSED');
        authorize(entry.identity.access);
        const selection = select(entry.identity.assistantId);
        if (selection.fingerprint !== entry.fingerprint) fail('ASSISTANT_STALE');
        return selection;
    }
    function guard(entry) {
        try {
            return verify(entry);
        } catch (error) {
            end(entry, error instanceof AIHostError ? error.code : 'HOST_UNAVAILABLE');
            throw error;
        }
    }
    async function launch(entry) {
        const { engine, access } = entry.identity;
        const signal = entry.controller.signal;
        try {
            const selection = guard(entry);
            const value = await approve({ selection, engine, access, signal });
            guard(entry);
            if (!value) fail('APPROVAL_DENIED');
            const target = targetPage(value);
            if (!target) fail('NAVIGATION_FAILED');
            entry.state = { phase: 'launching' };
            entry.revision++;
            const tab = await open({ engine, target, signal, end: (code) => end(entry, code) });
            guard(entry);
            if (tab.origin !== target.origin) fail('ORIGIN_CHANGED');
            entry.tab = tab;
            entry.state = { phase: 'ready', origin: tab.origin };
            entry.revision++;
        } catch (error) {
            end(entry, error instanceof AIHostError ? error.code : 'BROWSER_LAUNCH_FAILED');
        }
    }
    function request(value) {
        const { action, browserSessionId, assistantId, engine, access } = value;
        if (action === 'browser.list' || action === 'browser.launch') {
            const listing = action === 'browser.list';
            const keys = ['action', 'assistantId', 'access'];
            if (!listing) keys.push('browserSessionId', 'engine');
            if (!exact(value, keys)) fail('INVALID_REQUEST');
            authorize(access);
            const selection = select(assistantId);
            const status = (name) => (supported(selection) ? availability(name) : 'assistant-unsupported');
            if (listing)
                return {
                    ok: true,
                    access,
                    assistantId,
                    engines: engines.map((name) => ({ engine: name, status: status(name) })),
                };
            if (
                typeof browserSessionId !== 'string' ||
                !/^[a-zA-Z0-9_-]{1,128}$/.test(browserSessionId) ||
                seen.has(browserSessionId) ||
                !engines.includes(engine)
            )
                fail('INVALID_REQUEST');
            if ((session && !session.controller.signal.aborted) || seen.size >= 1024) fail('RATE_LIMITED');
            if (status(engine) !== 'available') fail('BROWSER_UNAVAILABLE');
            const identity = { browserSessionId, assistantId, engine, access };
            const entry = {
                identity,
                fingerprint: selection.fingerprint,
                controller: new AbortController(),
                state: { phase: 'awaiting-approval' },
                revision: 0,
            };
            seen.add(browserSessionId);
            session = entry;
            entry.monitor = setInterval(() => {
                try {
                    guard(entry);
                } catch {
                    /* guard already closed this session */
                }
            }, 1000);
            entry.monitor.unref?.();
            setImmediate(() => void launch(entry));
            return { ok: true, ...identity };
        }
        if (!exact(value, ['action', 'browserSessionId'])) fail('INVALID_REQUEST');
        if (action === 'browser.disconnect' && seen.has(browserSessionId)) {
            if (session.identity.browserSessionId === browserSessionId) end(session);
            return { ok: true, browserSessionId };
        }
        if (action !== 'browser.status' || !session || session.identity.browserSessionId !== browserSessionId)
            fail('BROWSER_CLOSED');
        if (!session.controller.signal.aborted) guard(session);
        else authorize(session.identity.access);
        return { ok: true, ...session.identity, ...session.state, revision: session.revision };
    }
    function borrow({ browserSessionId, assistantId, access }) {
        if (!session || session.identity.browserSessionId !== browserSessionId) fail('BROWSER_CLOSED');
        if (session.identity.assistantId !== assistantId || session.identity.access !== access) fail('ACCESS_DENIED');
        guard(session);
        if (!session.tab) fail('BROWSER_NOT_READY');
        return session.tab;
    }
    // Keep the full address in Core. Bind a preview to this exact read-only session.
    function testTarget({ assistantId, origin, engines: requested }) {
        if (
            !session ||
            session.identity.assistantId !== assistantId ||
            session.identity.access !== 'inspect' ||
            requested?.length !== 1 ||
            requested[0] !== session.identity.engine
        )
            fail('ACCESS_DENIED');
        guard(session);
        if (!session.tab || session.tab.origin !== origin) fail('BROWSER_NOT_READY');
        return { href: session.tab.testTarget(), signal: session.controller.signal };
    }
    return { request, borrow, testTarget, close: () => end(session) };
}
