import { randomUUID } from 'node:crypto';
import { AIHostError } from './pluginAiOperations';

export const DESKTOP_STUDIO = 'fdo.desktop.session.v1';
// All plugin workers share the same keyboard and pointer.
let owner;
const failed = (code) => ({ phase: 'failed', code });
const errorCode = (e) => (e instanceof AIHostError ? e.code : 'PROVIDER_FAILED');
const validText = (value, limit) =>
    typeof value === 'string' &&
    value.trim() &&
    value.length <= limit &&
    !/[\x00-\x08\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(value);
const publicChoice = ({ assistant, server, tools }) => ({
    assistantId: assistant.id,
    assistant: assistant.name,
    model: assistant.model,
    serverId: server.id,
    server: server.name,
    tools,
});

function buildPrompt(session, request, vision) {
    return [
        'Application for this session: ' +
            JSON.stringify(session.target) +
            '. Stay in this app. If the user needs another application, ask them to start another session.',
        'To open it use App launch, to return use App switch if available. The host supplies the app name. App returns a fresh Snapshot for inspection, so use that result directly. If App is unavailable ask the user to focus it. Inspect with Snapshot or list_windows and describe_ui. Never reuse references across requests.',
        ...(session.localizedName && session.canSwitch
            ? [
                  'For a follow-up that requires input, the approval dialog may have taken focus. Start with App switch to return to the same application and inspect its result. For conversational questions do not change focus.',
              ]
            : []),
        'For terminal commands use Type in the visible idle terminal with press_enter=true only when the user requested execution. Explain diagnostic commands and inspect outputs. Do not change system settings without explicit instruction. For drafts leave press_enter=false.',
        vision ? 'Screenshots permitted for this turn.' : 'Text inspection only. Ask for screen access if needed.',
        'Earlier completed exchanges (context only): ' + JSON.stringify(session.history),
        'Current user request:\n' + request,
    ].join('\n');
}

export function createDesktopSessions({ pluginId, authorized, inventory, confirm, run, timeoutMs = 300000 }) {
    const sessions = new Map();
    let monitor;
    function disconnect(session) {
        const connection = session.connection;
        session.connection = undefined;
        session.localizedName = undefined;
        if (connection) void connection.close().catch(() => {});
    }
    function stop(session, code) {
        disconnect(session);
        const job = session.job;
        if (!job || job.signal.aborted) return;
        Object.assign(session.state, code === 'CANCELLED' ? { phase: 'cancelled' } : failed(code), {
            endedAt: Date.now(),
        });
        job.abort();
    }
    function close() {
        clearInterval(monitor);
        monitor = undefined;
        for (const s of sessions.values()) stop(s, 'CANCELLED');
        sessions.clear();
    }
    function selected({ assistantId, serverId }) {
        return inventory().find((item) => item.assistant.id === assistantId && item.server.id === serverId);
    }
    // One watcher for this plugin, including idle sessions with a live process.
    // No background window reads or keepalive requests.
    function watch() {
        if (monitor) return;
        monitor = setInterval(() => {
            const live = [...sessions.values()].filter((s) => s.connection || s.job);
            if (!live.length) {
                clearInterval(monitor);
                monitor = undefined;
                return;
            }
            try {
                if (!authorized()) return close();
                const choices = inventory();
                for (const s of live) {
                    if (
                        !choices.some(
                            (item) =>
                                item.assistant.id === s.assistantId &&
                                item.server.id === s.serverId &&
                                item.fingerprint === s.fingerprint,
                        )
                    ) {
                        stop(s, 'ASSISTANT_STALE');
                        s.expired = true;
                    }
                }
            } catch {
                for (const s of live) stop(s, 'HOST_UNAVAILABLE');
            }
        }, 1000);
        monitor.unref?.();
    }
    function start(session, selection, prompt, vision) {
        if (owner) return failed('RATE_LIMITED');
        if (
            !validText(prompt, 1200) ||
            typeof vision !== 'boolean' ||
            (vision && !selection.tools.includes('Snapshot'))
        )
            return failed('INVALID_REQUEST');
        const job = new AbortController();
        owner = session.job = job;
        const { signal } = job;
        const state = {
            phase: 'awaiting-approval',
            actions: 0,
            snapshots: 0,
            steps: [{ label: 'Waiting for permission to share desktop context', at: Date.now() }],
        };
        session.state = state;
        const check = () => {
            if (signal.aborted || session.job !== job) throw new AIHostError('CANCELLED');
            if (!authorized()) throw new AIHostError('ACCESS_DENIED');
            if (selected(session)?.fingerprint !== session.fingerprint) throw new AIHostError('ASSISTANT_STALE');
        };
        // Only host-authored descriptions cross the plugin boundary. Never include
        // tool arguments, private window titles, raw output or server messages.
        const progress = (phase, label) => {
            check();
            state.phase = phase;
            if (label && label !== state.steps.at(-1).label) state.steps.push({ label, at: Date.now() });
        };
        const approve = async (action) => {
            progress('awaiting-approval', action ? 'Waiting for approval to ' + action.description : undefined);
            const approved = await confirm({
                signal,
                type: 'warning',
                title: 'Desktop Studio',
                message: action
                    ? `Allow ${action.name} in ${session.target}?`
                    : `Share desktop context for ${session.target}?`,
                detail: [
                    `Plugin: ${pluginId}\nAssistant: ${selection.assistant.name} (${selection.assistant.model})\nMCP: ${selection.server.name}`,
                    action
                        ? 'Review the exact arguments. Clicking or typing can run commands, send data or modify files. Focus and coordinates can change. Check the intended window.'
                        : 'The server can see other apps. Codex receives this request, recent turns and desktop text' +
                          (vision ? ' and screenshots of the entire display' : '') +
                          '. The plugin receives the answer. The server can stay connected until you close this session. Each action needs approval.',
                    action?.detail || '',
                    action ? JSON.stringify(action.args, null, 2) : prompt,
                ].join('\n\n'),
                buttons: ['Cancel', action ? 'Allow once' : 'Continue'],
                defaultId: 0,
                cancelId: 0,
                noLink: true,
            });
            check();
            if (!approved) throw new AIHostError('APPROVAL_DENIED');
        };
        const timeout = setTimeout(() => stop(session, 'TIMEOUT'), timeoutMs);
        // Only the session owns the stdio transport. Each approved request
        // gets a new bridge, bearer token, tool budget and empty control state.
        const acquire = async (connect, replace = false) => {
            const cached = session.connection;
            if (cached && !replace) {
                progress('inspecting', 'Reusing the desktop connection');
                try {
                    await cached.client.ping({ signal, timeout: 1500 });
                } catch {
                    check();
                    disconnect(session);
                }
                check();
                if (session.connection === cached) return cached;
            }
            if (replace) {
                check();
                disconnect(session);
            }
            progress(
                'inspecting',
                cached ? 'Reconnecting to the desktop server' : 'Connecting to the desktop server',
            );
            const connection = await connect(selection.server);
            try {
                check();
                session.connection = connection;
                return connection;
            } catch (error) {
                await connection.close().catch(() => {});
                throw error;
            }
        };
        watch();
        setImmediate(async () => {
            try {
                await approve();
                progress('inspecting', 'Preparing Codex');
                const answer = await run({
                    access: 'desktop',
                    selection,
                    signal,
                    check,
                    progress,
                    approve,
                    acquire,
                    getLocalizedName: () => session.localizedName,
                    rememberLocalizedName(name) {
                        check();
                        session.localizedName = name;
                    },
                    target: session.target,
                    vision,
                    prompt: buildPrompt(session, prompt, vision),
                    snapshot() {
                        state.snapshots++;
                        progress('generating', 'Waiting for Codex');
                    },
                    acted() {
                        state.actions++;
                        progress('generating', 'Waiting for Codex');
                    },
                    fail: (code) => {
                        if (session.job === job) stop(session, code);
                    },
                });
                check();
                if (typeof answer !== 'string' || !answer.trim() || answer.length > 64000)
                    throw new AIHostError('INVALID_RESPONSE');
                session.history.push({
                    request: prompt,
                    answer: answer.slice(0, 4000),
                    actions: state.actions,
                    snapshots: state.snapshots,
                });
                session.history = session.history.slice(-8);
                Object.assign(state, { phase: 'completed', answer, endedAt: Date.now() });
            } catch (e) {
                stop(session, errorCode(e));
            } finally {
                clearTimeout(timeout);
                session.job = undefined;
                if (owner === job) owner = undefined;
            }
        });
        return { ...state, steps: state.steps.slice() };
    }
    function request(value) {
        try {
            if (!authorized()) {
                close();
                return failed('ACCESS_DENIED');
            }
            if (!value || typeof value !== 'object' || Array.isArray(value)) return failed('INVALID_REQUEST');
            const { action, id, target, assistantId, serverId } = value;
            if (action === 'list') return { choices: inventory().map(publicChoice) };
            if (action === 'open') {
                if (sessions.size >= 12) return failed('SESSION_LIMIT');
                if (
                    !validText(target, 64) ||
                    !/^[\p{L}\p{N}][\p{L}\p{N} ._()+-]*$/u.test(target) ||
                    target.trim() !== target
                )
                    return failed('INVALID_REQUEST');
                const selection = selected(value);
                if (!selection) return failed('MCP_UNAVAILABLE');
                const key = randomUUID();
                sessions.set(key, {
                    assistantId,
                    serverId,
                    target,
                    fingerprint: selection.fingerprint,
                    canSwitch: selection.tools.includes('App'),
                    history: [],
                    state: { phase: 'idle' },
                });
                return { id: key, phase: 'idle' };
            }
            const session = sessions.get(id);
            if (!session) return failed('SESSION_CLOSED');
            if (action === 'close' || action === 'cancel') {
                stop(session, 'CANCELLED');
                if (action === 'close') sessions.delete(id);
                return { phase: action === 'close' ? 'closed' : session.state.phase };
            }
            const selection = selected(session);
            if (session.expired || !selection || selection.fingerprint !== session.fingerprint) {
                stop(session, 'ASSISTANT_STALE');
                sessions.delete(id);
                return failed('ASSISTANT_STALE');
            }
            if (action === 'send') return start(session, selection, value.prompt, value.vision);
            if (action === 'status') return { ...session.state, steps: session.state.steps?.slice() };
            return failed('INVALID_REQUEST');
        } catch {
            return failed('HOST_UNAVAILABLE');
        }
    }
    return { request, close };
}
