import { defineRenderOnLoadActions } from '@anikitenko/fdo-sdk';

export function desktopActions() {
    return defineRenderOnLoadActions({
        strict: true,
        language: 'typescript',
        handlers: {},
        bindings: [],
        setup: () => {
            type Choice = {
                assistant: string;
                server: string;
                assistantId: string;
                serverId: string;
                model: string;
                tools: string[];
            };
            type Session = {
                id: string;
                target: string;
                choice: Choice;
                draft: string;
                messages: { role: string; text: string }[];
                note: string;
            };
            const events = new AbortController();
            const el = (id: string) => document.getElementById(id)!;
            const btn = (id: string) => el(id) as HTMLButtonElement;
            const apps = el('app-list') as HTMLSelectElement;
            const target = el('target') as HTMLInputElement;
            const choice = el('choice') as HTMLSelectElement;
            const input = el('prompt') as HTMLTextAreaElement;
            const vision = el('vision') as HTMLInputElement;
            const sessions: Session[] = [];
            let choices: Choice[] = [],
                current: Session | undefined,
                running: Session | undefined;
            let loading = false,
                timer = 0;
            const messages: Record<string, string> = {
                ACCESS_DENIED: 'Grant Control desktop apps in Manage plugins, then refresh.',
                ASSISTANT_STALE: 'Assistant or MCP permissions changed. Close this session and create a new one.',
                SESSION_CLOSED: 'Session expired. Start a new session.',
                SESSION_LIMIT: 'Close a session before adding another.',
                APPROVAL_DENIED: 'Declined. No further actions will run.',
                RATE_LIMITED: 'Another desktop request is running or finishing. Try again shortly.',
                TARGET_CHANGED: 'Could not verify the target. Check the active app and window before retrying.',
                INSPECTION_FAILED: 'Desktop tool failed. Check server permissions and the target window.',
                INVALID_REQUEST: 'Check the app name and request length.',
                MCP_UNAVAILABLE: 'Check your MCP server and its assignment in AI Extensions.',
                PROVIDER_UNAVAILABLE: 'Check the Codex CLI installation and sign-in.',
                PROVIDER_FAILED: 'Codex could not complete the request. Check sign-in and model availability.',
                TIMEOUT: 'Request timed out. Check the app before retrying.',
            };
            const status = (text: string, error = false) => {
                el('status').textContent = text;
                el('status').dataset.error = error ? 'yes' : 'no';
            };
            async function call(action: string, data: Record<string, unknown> = {}) {
                const reply = await window.createBackendReq('UI_MESSAGE', {
                    handler: 'fdo.desktop.session.v1',
                    content: { action, ...data },
                });
                const result = reply?.result ?? reply?.data?.result ?? reply;
                if (!result || result.success === false || result.phase === 'failed')
                    throw Error(result?.code || 'HOST_UNAVAILABLE');
                return result;
            }
            function problem(error: unknown) {
                const reason =
                    messages[(error as Error)?.message] ||
                    'Desktop sessions unavailable. Check the FDO version and plugin permissions.';
                status(reason, true);
                return reason;
            }
            function on(id: string, event: string, fn: () => unknown) {
                el(id).addEventListener(
                    event,
                    () => {
                        void Promise.resolve().then(fn).catch(problem);
                    },
                    { signal: events.signal },
                );
            }
            const label = (c: Choice) => c.assistant + ' · ' + c.model + ' / ' + c.server;
            function buttons() {
                const busy = !!running || loading;
                for (const id of ['new', 'close', 'refresh', 'terminal', 'excel', 'powerpoint'])
                    btn(id).disabled = busy;
                apps.disabled = target.disabled = choice.disabled = busy;
                btn('start').disabled = busy || !target.value.trim() || !choices[choice.selectedIndex];
                btn('send').disabled = busy || !input.value.trim();
                input.disabled = busy;
                vision.disabled = busy || !current?.choice.tools.includes('Snapshot');
                btn('cancel').hidden = !running;
                el('tips').hidden = busy;
                el('sessions')
                    .querySelectorAll('button')
                    .forEach((b) => (b.disabled = busy));
            }
            function list() {
                el('sessions').replaceChildren();
                if (!sessions.length) el('sessions').textContent = 'No sessions yet';
                sessions.forEach((s, index) => {
                    const b = document.createElement('button');
                    b.setAttribute('aria-current', String(s === current));
                    const description = document.createElement('span');
                    const info = document.createElement('small');
                    info.textContent = 'Session ' + (index + 1) + ' · ' + s.choice.server;
                    description.textContent = s.target;
                    description.append(info);
                    b.append(description);
                    b.onclick = () => {
                        if (!running && !loading) show(s);
                    };
                    el('sessions').append(b);
                });
            }
            function log(s: Session) {
                const thread = el('thread');
                thread.replaceChildren();
                if (!s.messages.length)
                    thread.textContent =
                        'Ask to open ' +
                        s.target +
                        ' or inspect an existing window. Use a starter below to draft your first request.';
                for (const message of s.messages) {
                    const block = document.createElement('article');
                    block.dataset.role = message.role;
                    const heading = document.createElement('strong');
                    heading.textContent = message.role;
                    block.append(heading, document.createTextNode(message.text));
                    thread.append(block);
                }
                thread.scrollTop = thread.scrollHeight;
                el('activity').textContent = s.note;
            }
            function show(s?: Session) {
                if (current) current.draft = input.value;
                current = s;
                el('setup').hidden = !!s;
                el('chat').hidden = !s;
                vision.checked = false;
                input.value = s?.draft || '';
                list();
                buttons();
                if (!s) {
                    status(choices.length ? 'Choose an application' : 'Check connections');
                    return;
                }
                el('name').textContent = s.target;
                el('connection').textContent = label(s.choice);
                el('prompt-label').textContent = 'Ask about ' + s.target;
                const tips = el('tips');
                tips.replaceChildren();
                const starters = [
                    ['Inspect', 'Inspect ' + s.target + ' and describe what you see. Do not change anything.'],
                ];
                if (s.choice.tools.includes('App'))
                    starters.unshift(['Open app', 'Open ' + s.target + ' and confirm it is ready.']);
                if (/terminal|powershell|iterm|command prompt/i.test(s.target)) {
                    starters.push(
                        ['Run ls', 'Run the command ls here and summarize the output.'],
                        [
                            'Debug DNS',
                            'Debug my DNS using read-only diagnostics in this terminal. Explain findings and ask before changing settings.',
                        ],
                    );
                } else if (/powerpoint/i.test(s.target)) {
                    starters.push(
                        [
                            'Review slide',
                            'Review the current slide and suggest clearer wording without editing it.',
                        ],
                        ['Find Copilot', 'Find and click Copilot in this presentation.'],
                        [
                            'Draft a prompt',
                            'Enter this prompt in Copilot without submitting it: Suggest a concise title and three key points for the current slide.',
                        ],
                    );
                } else if (/excel/i.test(s.target)) {
                    starters.push(
                        ['Find Copilot', 'Find and click the Copilot icon in this workbook.'],
                        [
                            'Draft a prompt',
                            'Enter this prompt in Copilot without submitting it: Summarize this sheet and flag missing values.',
                        ],
                    );
                }
                for (const [title, request] of starters) {
                    const b = document.createElement('button');
                    b.textContent = title;
                    b.onclick = () => {
                        input.value = request;
                        input.focus();
                        buttons();
                    };
                    tips.append(b);
                }
                status('Ready');
                log(s);
                input.focus();
            }
            function describe() {
                const selected = choices[choice.selectedIndex];
                el('help').textContent = selected
                    ? 'Allowed tools · ' + selected.tools.join(', ')
                    : 'In AI Extensions → MCP Tools, assign an enabled command server with Snapshot or list_windows and describe_ui to a Codex coding assistant.';
                buttons();
            }
            async function refresh() {
                loading = true;
                buttons();
                try {
                    const response = await call('list');
                    if (!Array.isArray(response.choices)) throw Error('HOST_UNAVAILABLE');
                    choices = response.choices;
                    status(choices.length ? 'Ready' : 'No desktop server assigned');
                } catch (e) {
                    choices = [];
                    problem(e);
                } finally {
                    choice.replaceChildren();
                    for (const c of choices) {
                        const option = document.createElement('option');
                        option.textContent = label(c);
                        choice.append(option);
                    }
                    loading = false;
                    describe();
                }
            }
            const templates = {
                terminal: 'Terminal',
                excel: 'Microsoft Excel',
                powerpoint: 'Microsoft PowerPoint',
            };
            function selectTarget(name: string) {
                target.value = name;
                apps.value = name;
                if (apps.selectedIndex < 0) apps.selectedIndex = 0;
                for (const [id, app] of Object.entries(templates))
                    btn(id).setAttribute('aria-pressed', String(name === app));
                buttons();
            }
            for (const [id, name] of Object.entries(templates)) {
                on(id, 'click', () => {
                    selectTarget(name);
                    target.focus();
                });
            }
            on('app-list', 'change', () => {
                selectTarget(apps.value);
                if (!apps.value) target.focus();
            });
            on('target', 'input', () => selectTarget(target.value));
            on('choice', 'change', describe);
            on('refresh', 'click', refresh);
            on('new', 'click', () => {
                show();
                selectTarget('');
                return refresh();
            });
            on('start', 'click', async () => {
                const selected = choices[choice.selectedIndex],
                    name = target.value.trim();
                if (!selected || !name || loading || running) return;
                loading = true;
                buttons();
                try {
                    const { id } = await call('open', {
                        target: name,
                        assistantId: selected.assistantId,
                        serverId: selected.serverId,
                    });
                    if (!id) throw Error('HOST_UNAVAILABLE');
                    if (events.signal.aborted) {
                        await call('close', { id });
                        return;
                    }
                    const s = {
                        id,
                        target: name,
                        choice: selected,
                        draft: '',
                        messages: [],
                        note: 'Command or Ctrl + Enter to send. Check the target before approving input.',
                    };
                    sessions.push(s);
                    show(s);
                } finally {
                    loading = false;
                    buttons();
                    input.focus();
                }
            });
            on('close', 'click', async () => {
                if (!current || running || loading) return;
                const s = current;
                loading = true;
                buttons();
                try {
                    await call('close', { id: s.id });
                } catch (error) {
                    problem(error);
                } finally {
                    sessions.splice(sessions.indexOf(s), 1);
                    loading = false;
                    show(sessions[sessions.length - 1]);
                    if (!current) await refresh();
                }
            });
            function finish(s: Session, note: string) {
                running = undefined;
                s.note = note;
                s.messages = s.messages.slice(-32);
                log(s);
                buttons();
                input.focus();
            }
            async function poll(s: Session) {
                if (events.signal.aborted || running !== s) return;
                try {
                    const result = await call('status', { id: s.id });
                    if (events.signal.aborted || running !== s) return;
                    if (result.phase === 'completed') {
                        s.messages.push({ role: 'Codex', text: result.answer });
                        status('Ready');
                        finish(
                            s,
                            result.snapshots + ' inspections · ' + result.actions + ' actions reported by MCP',
                        );
                    } else if (result.phase === 'cancelled') {
                        status('Cancelled');
                        finish(s, 'Stopped. Completed actions cannot be undone.');
                    } else {
                        const label =
                            result.phase === 'awaiting-approval'
                                ? 'Waiting for your approval'
                                : result.phase === 'inspecting'
                                  ? 'Connecting to desktop…'
                                  : 'Working…';
                        status(label);
                        el('activity').textContent =
                            label + ' · ' + result.snapshots + ' inspections · ' + result.actions + ' actions';
                        timer = window.setTimeout(() => void poll(s), 550);
                    }
                } catch (error) {
                    if (running === s) {
                        void call('cancel', { id: s.id }).catch(() => {});
                        finish(s, problem(error) + ' Check the app before retrying.');
                    }
                }
            }
            async function send() {
                const s = current,
                    prompt = input.value.trim();
                if (!s || !prompt || loading || running) return;
                running = s;
                buttons();
                status('Requesting approval…');
                try {
                    await call('send', { id: s.id, prompt, vision: vision.checked });
                    if (events.signal.aborted) return;
                    s.messages.push({ role: 'You', text: prompt });
                    s.draft = input.value = '';
                    vision.checked = false;
                    log(s);
                    await poll(s);
                } catch (error) {
                    finish(s, problem(error));
                }
            }
            on('prompt', 'input', buttons);
            on('send', 'click', send);
            input.addEventListener(
                'keydown',
                (e) => {
                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) {
                        e.preventDefault();
                        void send();
                    }
                },
                { signal: events.signal },
            );
            on('cancel', 'click', async () => {
                if (running) {
                    status('Cancelling…');
                    await call('cancel', { id: running.id });
                }
            });
            list();
            void refresh();
            return () => {
                events.abort();
                window.clearTimeout(timer);
                for (const s of sessions) void call('close', { id: s.id }).catch(() => {});
            };
        },
    });
}
