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
            type Step = { label: string; at: number };
            type Progress = { steps: Step[]; endedAt?: number; phase: string };
            type Session = {
                progress?: Progress;
                approval?: string;
                id: string;
                target: string;
                choice: Choice;
                draft: string;
                messages: { role: string; text: string; evidence?: string; capture?: string }[];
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
                timer: ReturnType<typeof setTimeout> | undefined,
                clock: ReturnType<typeof setInterval> | undefined;
            const messages: Record<string, string> = {
                ACCESS_DENIED: 'Desktop access is unavailable. Check Control desktop apps in Manage plugins. If already granted, reload the plugin.',
                ASSISTANT_STALE: 'Assistant or MCP permissions changed. Close this session and create a new one.',
                SESSION_CLOSED: 'Session expired. Start a new session.',
                SESSION_LIMIT: 'Close a session before adding another.',
                APPROVAL_DENIED: 'Declined. No further actions will run.',
                RATE_LIMITED: 'A desktop request is still running. Wait for it to finish before sending another.',
                TARGET_CHANGED: 'Could not verify the target. Check the active app and window before retrying.',
                INSPECTION_FAILED: 'Desktop tool failed. Check server permissions and the target window.',
                INVALID_REQUEST: 'Check the app name, request length and supported desktop actions.',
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
                    handler: 'desktop.session',
                    content: { action, ...data },
                });
                const result = reply?.result ?? reply?.data?.result ?? reply;
                if (!result || result.success === false || (action !== 'status' && result.phase === 'failed'))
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
                for (const id of ['prompt-field', 'vision-label', 'send']) el(id).hidden = !!running;
                el('composer').dataset.running = el('chat').dataset.running = running ? 'yes' : 'no';
                btn('cancel').hidden = !running;
                el('approval-state').hidden = !current?.approval;
                el('approval-state').textContent = current?.approval || '';
                btn('reset-approval').hidden = !current?.approval || !!running;
                btn('reset-approval').disabled = busy;
                if (!running) btn('cancel').disabled = false;
                el('tips').hidden = busy;
                el('sessions')
                    .querySelectorAll('button')
                    .forEach((b) => (b.disabled = busy));
            }
            function duration(ms: number) {
                const seconds = Math.max(0, Math.floor(ms / 1000));
                return seconds < 60 ? seconds + 's' : Math.floor(seconds / 60) + 'm ' + (seconds % 60) + 's';
            }
            function elapsed() {
                const progress = current?.progress;
                if (!progress?.steps.length) return;
                const { steps, endedAt } = progress;
                const now = endedAt ?? Date.now();
                const stepTime = duration(now - steps[steps.length - 1].at);
                el('step-time').textContent =
                    (endedAt ? '' : stepTime + ' on step · ') + duration(now - steps[0].at) + ' total';
                const last = el('steps').lastElementChild?.querySelector('small');
                if (last && !endedAt) last.textContent = stepTime;
            }
            function renderProgress(s: Session) {
                const progress = s.progress;
                el('progress').hidden = !progress?.steps.length;
                const list = el('steps');
                list.replaceChildren();
                if (!progress?.steps.length) return;
                const { steps, phase, endedAt } = progress;
                el('progress').dataset.state = phase;
                el('step-number').textContent = endedAt
                    ? steps.length + (steps.length === 1 ? ' step' : ' steps')
                    : 'Step ' + steps.length;
                el('step-label').textContent =
                    phase === 'completed'
                        ? 'Request complete'
                        : phase === 'cancelled'
                          ? 'Request cancelled'
                          : (endedAt ? 'Stopped · ' : '') + steps[steps.length - 1].label;
                steps.forEach((step, index) => {
                    const row = document.createElement('li');
                    const timing = document.createElement('small');
                    const end = steps[index + 1]?.at ?? endedAt;
                    if (end) timing.textContent = end - step.at < 1000 ? '<1s' : duration(end - step.at);
                    else row.setAttribute('aria-current', 'step');
                    row.append(timing, document.createTextNode(step.label));
                    list.append(row);
                });
                elapsed();
                list.scrollTop = list.scrollHeight;
            }
            function expandSteps(open: boolean) {
                el('steps').hidden = !open;
                btn('progress-toggle').setAttribute('aria-expanded', String(open));
                if (open) el('steps').scrollTop = el('steps').scrollHeight;
            }
            on('progress-toggle', 'click', () => expandSteps(el('steps').hidden));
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
            // Build a small set of trusted elements. Raw HTML, images and URLs
            // stay inert, even when an answer quotes text from the desktop.
            function markdown(parent: HTMLElement, source: string) {
                const body = document.createElement('div');
                body.className = 'reply';
                parent.append(body);
                function inline(node: HTMLElement, line: string) {
                    const tokens = /\x60([^\x60\n]+)\x60|\*\*([^*\n]+)\*\*|__([^_\n]+)__|\*([^*\n]+)\*|~~([^~\n]+)~~/g;
                    let offset = 0;
                    for (const match of line.matchAll(tokens)) {
                        node.append(document.createTextNode(line.slice(offset, match.index)));
                        const part = document.createElement(match[1] ? 'code' : match[4] ? 'em' : match[5] ? 'del' : 'strong');
                        part.textContent = match[1] || match[2] || match[3] || match[4] || match[5];
                        node.append(part);
                        offset = match.index! + match[0].length;
                    }
                    node.append(document.createTextNode(line.slice(offset)));
                }
                const lines = source.replace(/\r\n?/g, '\n').split('\n');
                const cells = (row: string) => row.trim().replace(/^\||\|$/g, '').split('|').map(cell => cell.trim());
                let group: HTMLElement | undefined;
                for (let i = 0; i < lines.length; i++) {
                    const line = lines[i];
                    const fence = /^\s*(\x60{3}|~~~)\s*([\w+-]*)/.exec(line);
                    if (fence) {
                        const rows = [];
                        while (++i < lines.length && lines[i].trim() !== fence[1]) rows.push(lines[i]);
                        const pre = document.createElement('pre');
                        const code = document.createElement('code');
                        code.textContent = rows.join('\n');
                        pre.append(code);
                        body.append(pre);
                        const language = fence[2].toLowerCase();
                        if (language && code.textContent.length < 16000 && window.hljs?.getLanguage(language)) {
                            code.className = 'language-' + language;
                            try {
                                window.hljs.highlightElement(code);
                            } catch {
                                code.textContent = rows.join('\n');
                            }
                        }
                        group = undefined;
                        continue;
                    }
                    if (!line.trim()) {
                        group = undefined;
                        continue;
                    }
                    if (line.includes('|') && lines[i + 1]?.includes('|')) {
                        const headers = cells(line);
                        const separators = cells(lines[i + 1]);
                        if (headers.length === separators.length && separators.every(cell => /^:?-{3,}:?$/.test(cell))) {
                            const table = document.createElement('table');
                            const header = table.createTHead().insertRow();
                            for (const label of headers) {
                                const th = document.createElement('th');
                                inline(th, label);
                                header.append(th);
                            }
                            const rows = table.createTBody();
                            i++;
                            while (lines[i + 1]?.includes('|')) {
                                const values = cells(lines[i + 1]);
                                if (values.length !== headers.length) break;
                                i++;
                                const row = rows.insertRow();
                                for (const value of values) inline(row.insertCell(), value);
                            }
                            body.append(table);
                            group = undefined;
                            continue;
                        }
                    }
                    const title = /^(#{1,6})\s+(.+)/.exec(line);
                    const item = /^\s*(?:[-+*]|(\d{1,6})[.)])\s+(.+)/.exec(line);
                    if (title) {
                        const h = document.createElement('h' + Math.min(6, title[1].length + 2));
                        inline(h, title[2]);
                        body.append(h);
                        group = undefined;
                    } else if (item) {
                        const tag = item[1] ? 'ol' : 'ul';
                        if (group?.localName !== tag) {
                            group = document.createElement(tag);
                            if (item[1]) group.setAttribute('start', item[1]);
                            body.append(group);
                        }
                        const li = document.createElement('li');
                        inline(li, item[2]);
                        group.append(li);
                    } else {
                        const tag = line.startsWith('> ') ? 'blockquote' : 'p';
                        if (group?.localName !== tag) {
                            group = document.createElement(tag);
                            body.append(group);
                        } else group.append(document.createElement('br'));
                        inline(group, tag === 'p' ? line : line.slice(2));
                    }
                }
            }
            function preview(url: string, trigger: HTMLButtonElement) {
                const dialog = document.createElement('dialog');
                dialog.className = 'capture-preview';
                dialog.setAttribute('aria-label', 'Enlarged desktop screenshot');
                const bar = document.createElement('div');
                const title = document.createElement('strong');
                title.textContent = 'Desktop screenshot';
                const zoom = document.createElement('button');
                zoom.textContent = 'Actual size';
                const close = document.createElement('button');
                close.textContent = 'Close';
                const stage = document.createElement('div');
                stage.className = 'capture-stage';
                const image = document.createElement('img');
                image.alt = 'Desktop screenshot';
                image.onerror = () => {
                    stage.textContent = 'This screenshot is no longer available.';
                    zoom.disabled = true;
                };
                image.src = url;
                zoom.onclick = () => {
                    const full = stage.classList.toggle('full');
                    zoom.textContent = full ? 'Fit to window' : 'Actual size';
                };
                image.onclick = () => zoom.click();
                close.onclick = () => dialog.close();
                dialog.onclick = (event) => {
                    if (event.target === dialog) dialog.close();
                };
                dialog.onclose = () => {
                    dialog.remove();
                    trigger.focus();
                };
                bar.append(title, zoom, close);
                stage.append(image);
                dialog.append(bar, stage);
                el('chat').append(dialog);
                dialog.showModal();
                close.focus();
            }
            function thumbnail(block: HTMLElement, url: string) {
                const button = document.createElement('button');
                button.className = 'capture-thumb';
                button.setAttribute('aria-label', 'Enlarge desktop screenshot');
                const image = document.createElement('img');
                image.alt = 'Desktop screenshot';
                image.onerror = () => {
                    button.textContent = 'Screenshot expired';
                    button.disabled = true;
                };
                image.src = url;
                const caption = document.createElement('span');
                caption.textContent = 'View screenshot ↗';
                button.append(image, caption);
                button.onclick = () => preview(url, button);
                block.append(button);
            }
            function log(s: Session) {
                const thread = el('thread');
                thread.replaceChildren();
                if (!s.messages.length)
                    thread.textContent =
                        'Describe what you want to do in ' +
                        s.target +
                        '. You can send several steps in one request.';
                for (const message of s.messages) {
                    const block = document.createElement('article');
                    block.dataset.role = message.role;
                    const heading = document.createElement('strong');
                    heading.textContent = message.role;
                    heading.className = 'speaker';
                    block.append(heading);
                    if (message.role === 'Codex') markdown(block, message.text);
                    else block.append(document.createTextNode(message.text));
                    if (message.capture) thumbnail(block, message.capture);
                    if (message.evidence) {
                        const info = document.createElement('small');
                        info.className = 'evidence';
                        info.textContent = message.evidence;
                        block.append(info);
                    }
                    thread.append(block);
                }
                thread.scrollTop = thread.scrollHeight;
                el('activity').textContent = s.note;
                renderProgress(s);
            }
            function show(s?: Session) {
                if (current) current.draft = input.value;
                current = s;
                el('setup').hidden = !!s;
                el('chat').hidden = !s;
                expandSteps(false);
                manualVision = false;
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
                        suggestCapture();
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
            const matches = el('app-matches');
            let active = -1;
            function dismissMatches() {
                active = -1;
                matches.hidden = true;
                target.setAttribute('aria-expanded', 'false');
                target.removeAttribute('aria-activedescendant');
            }
            function selectTarget(name: string) {
                dismissMatches();
                if (target.value !== name) target.value = name;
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
            function suggest() {
                const query = target.value.trim().toLowerCase();
                const names = [...Array.from(apps.options, (o) => o.value), ...sessions.map((s) => s.target)];
                const found = names.filter(
                    (name, i) =>
                        name &&
                        name.toLowerCase().includes(query) &&
                        names.findIndex((item) => item.toLowerCase() === name.toLowerCase()) === i,
                );
                found.sort(
                    (a, b) =>
                        Number(b.toLowerCase().startsWith(query)) - Number(a.toLowerCase().startsWith(query)),
                );
                matches.replaceChildren();
                dismissMatches();
                if (!found.length || (found.length === 1 && found[0] === target.value)) return;
                for (const name of found) {
                    const row = document.createElement('div');
                    row.setAttribute('role', 'option');
                    row.setAttribute('aria-selected', 'false');
                    row.id = 'app-match-' + matches.childElementCount;
                    row.textContent = name;
                    row.onmousedown = (e) => e.preventDefault();
                    row.onclick = () => selectTarget(name);
                    matches.append(row);
                }
                matches.hidden = false;
                target.setAttribute('aria-expanded', 'true');
            }
            on('target', 'input', () => {
                selectTarget(target.value);
                if (target.value.trim()) suggest();
            });
            on('target', 'blur', dismissMatches);
            target.addEventListener(
                'keydown',
                (e) => {
                    if (e.isComposing) return;
                    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                        if (matches.hidden) suggest();
                        if (matches.hidden) return;
                        e.preventDefault();
                        const size = matches.childElementCount;
                        if (active >= 0) matches.children[active].setAttribute('aria-selected', 'false');
                        active = e.key === 'ArrowDown' ? (active + 1) % size : active <= 0 ? size - 1 : active - 1;
                        const row = matches.children[active];
                        row.setAttribute('aria-selected', 'true');
                        target.setAttribute('aria-activedescendant', row.id);
                        row.scrollIntoView({ block: 'nearest' });
                    } else if (!matches.hidden && e.key === 'Escape') {
                        e.preventDefault();
                        dismissMatches();
                    } else if (
                        !matches.hidden &&
                        (e.key === 'Enter' ||
                            (e.key === 'Tab' && !e.shiftKey && (active >= 0 || matches.childElementCount === 1)))
                    ) {
                        if (e.key === 'Enter') e.preventDefault();
                        selectTarget(matches.children[Math.max(0, active)].textContent || target.value);
                    }
                },
                { signal: events.signal },
            );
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
            on('reset-approval', 'click', async () => {
                const s = current;
                if (!s || running || loading) return;
                loading = true;
                buttons();
                try {
                    // Cancelling an idle handle clears host approval and disconnects
                    // its MCP transport while retaining this conversation.
                    await call('cancel', { id: s.id });
                    s.approval = undefined;
                    status('Approval reset');
                } finally {
                    loading = false;
                    buttons();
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
                clearInterval(clock);
                if (s.progress && !s.progress.endedAt) {
                    s.progress.endedAt = Date.now();
                    s.progress.phase = 'failed';
                }
                running = undefined;
                s.note = note;
                if (s.messages[s.messages.length - 1]?.role === 'You') {
                    s.messages.push({ role: 'Desktop Studio', text: note });
                }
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
                    if (
                        result.steps?.length &&
                        (result.endedAt || result.steps.length !== s.progress?.steps.length)
                    ) {
                        s.progress = { steps: result.steps, endedAt: result.endedAt, phase: result.phase };
                        renderProgress(s);
                    }
                    // Host-authored progress is display-only. The host checks the
                    // scope on every call, including requests for screenshots.
                    const approval = result.steps?.find((step: Step) =>
                        step.label.startsWith('Session approval active'),
                    );
                    s.approval = ['failed', 'cancelled'].includes(result.phase) ? undefined : approval?.label;
                    buttons();
                    if (result.phase === 'failed') {
                        if (result.code === 'RATE_LIMITED') {
                            const note = 'Tool limit reached after ' + result.actions + ' actions and ' + result.snapshots +
                                ' inspections. Check the app, then ask to continue from the last verified step.';
                            status('Tool limit reached', true);
                            finish(s, note);
                        } else finish(s, problem(Error(result.code)));
                        return;
                    }
                    const counts =
                        result.snapshots +
                        (result.snapshots === 1 ? ' inspection' : ' inspections') +
                        ' · ' +
                        result.actions +
                        (result.actions === 1 ? ' action' : ' actions');
                    if (result.phase === 'completed') {
                        const images = result.steps.filter((step: Step) => step.label === 'Screenshot returned for inspection').length;
                        // Only a host-issued attachment on this completed turn can
                        // create an image. Model Markdown and remote URLs stay inert.
                        const attached = result.steps.some((step: Step) => step.label === 'Screenshot attached');
                        const match = attached && /\n\n!\[Desktop screenshot\]\((static:\/\/desktop-capture\/[a-f0-9]{64})\)$/.exec(result.answer);
                        const evidence = counts + ' · ' + (match ? 'Screenshot attached' : images ? 'No final screenshot available' : 'No screenshot returned');
                        s.messages.push({
                            role: 'Codex',
                            text: match ? result.answer.slice(0, match.index) : result.answer,
                            evidence,
                            capture: match ? match[1] : undefined,
                        });
                        status('Ready');
                        finish(s, counts + ' reported by MCP');
                    } else if (result.phase === 'cancelled') {
                        status('Cancelled');
                        finish(s, 'Stopped. Completed actions cannot be undone.');
                    } else {
                        const label =
                            result.phase === 'awaiting-approval' ? 'Approval needed' : 'Request in progress';
                        if (el('status').textContent !== label && !btn('cancel').disabled) status(label);
                        if (el('activity').textContent !== counts) el('activity').textContent = counts;
                        timer = setTimeout(() => void poll(s), 550);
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
                expandSteps(false);
                s.progress = {
                    steps: [{ label: 'Checking session approval', at: Date.now() }],
                    phase: 'awaiting-approval',
                };
                renderProgress(s);
                clock = setInterval(elapsed, 1000);
                el('activity').textContent = 'Checking session approval';
                status('Starting request…');
                s.messages.push({ role: 'You', text: prompt });
                log(s);
                try {
                    const initial = await call('send', { id: s.id, prompt, vision: vision.checked });
                    if (initial.steps?.length) s.progress = { steps: initial.steps, phase: initial.phase };
                    if (events.signal.aborted) return;
                    s.draft = input.value = '';
                    vision.checked = false;
                    manualVision = false;
                    log(s);
                    await poll(s);
                } catch (error) {
                    finish(s, problem(error));
                }
            }
            let manualVision = false;
            on('vision', 'change', () => { manualVision = true; });
            function suggestCapture() {
                if (!input.value.trim()) manualVision = false;
                if (manualVision || vision.disabled) return;
                const text = input.value.toLowerCase();
                const request = /(?:take|capture|show|attach|send|make|зроби|зробіть|покажи|надішли|додай)\s+(?:(?:a|the|me|an|мені)\s+)*(?:screen[ -]?shot|screen capture|скр[іи]н(?:шот)?|знімок екрана)/u;
                vision.checked = request.test(text) && !/(?:do not|don't|never|without|не|без)\s/u.test(text);
            }
            on('prompt', 'input', () => { suggestCapture(); buttons(); });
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
                    btn('cancel').disabled = true;
                    status('Cancelling…');
                    try {
                        await call('cancel', { id: running.id });
                    } catch (error) {
                        btn('cancel').disabled = false;
                        throw error;
                    }
                }
            });
            list();
            void refresh();
            return () => {
                events.abort();
                clearTimeout(timer);
                clearInterval(clock);
                for (const s of sessions) void call('close', { id: s.id }).catch(() => {});
            };
        },
    });
}
