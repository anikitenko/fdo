import { defineRenderOnLoadActions, type AIAssistant } from '@anikitenko/fdo-sdk';

export function studioActions() {
    return defineRenderOnLoadActions({
        strict: true,
        language: 'typescript',
        handlers: {},
        bindings: [],
        setup: () => {
            const events = new AbortController();
            const byId = (id: string) => document.getElementById(id)!;
            const button = (id: string) => byId(id) as HTMLButtonElement;
            const select = (id: string) => byId(id) as HTMLSelectElement;
            const input = byId('prompt') as HTMLTextAreaElement;
            const file = byId('file') as HTMLInputElement;
            const fallback = byId('fallback') as HTMLTextAreaElement;
            const assistant = select('assistant'),
                access = select('access'),
                engine = select('engine'),
                versions = select('versions');
            const text = (id: string, value: string) => {
                byId(id).textContent = value;
            };
            const messages: Record<string, string> = {
                ACCESS_DENIED:
                    'Check AI, assistant listing, request and selected browser permissions in Manage plugins.',
                ASSISTANT_STALE: 'Assistant settings changed. Refresh and choose again.',
                MCP_UNAVAILABLE: 'Check the Playwright assignment and enabled tools in AI Extensions.',
                APPROVAL_DENIED: 'Approval declined. Your draft is unchanged.',
                TAB_CLOSED: 'No supported page is connected. Choose a fully loaded HTTP or HTTPS tab.',
                EXTENSION_MISSING: 'In AI Extensions, choose the browser profile with Playwright installed and save MCP permissions.',
                EXTENSION_TIMEOUT: 'Playwright did not respond. Check that the extension is enabled in the selected browser profile.',
                EXTENSION_FAILED: 'Playwright could not connect. Check the browser profile, update Playwright MCP and retry.',
                MULTIPLE_TABS: 'Select exactly one browser tab. Avoid selecting a group or multiple tabs.',
                INSPECTION_FAILED: 'Open a fully loaded page with visible controls, close any browser dialogs and select the tab again.',
                BROWSER_UNAVAILABLE: 'Browser unavailable. Refresh the assistant list for setup details.',
                BROWSER_CLOSED: 'The temporary browser closed. Launch a new session to continue.',
                BROWSER_NOT_READY: 'Wait for the approved page to finish opening.',
                BROWSER_LAUNCH_FAILED: 'The browser could not start. Check the Playwright installation and desktop session.',
                NAVIGATION_FAILED: 'The page could not load. Check the address and try again.',
                ORIGIN_CHANGED: 'The page left the approved site. The temporary browser has closed.',
                TIMEOUT: 'The request timed out. Check the selected assistant and tab.',
                RATE_LIMITED: 'Another operation is still running. Try again shortly.',
                INVALID_REQUEST: 'Check the request and shorten the draft.',
                PROVIDER_FAILED: 'Generation failed. Check the assistant connection and model.',
                PROVIDER_UNAVAILABLE: 'Check the selected provider and its configuration.',
                INVALID_RESPONSE: 'The response was empty or too large. Try a smaller change.',
                HOST_UNSUPPORTED: 'Update FDO to a build with SDK 1.14.0 operation support.',
                STORAGE: 'Check JSON storage permissions for version history.',
            };
            function stage(phase: string, label: string, snapshots = 0) {
                const kind =
                    phase === 'failed'
                        ? 'error'
                        : (busy || choosing) && phase !== 'completed' && phase !== 'cancelled'
                          ? 'busy'
                          : 'idle';
                byId('status').dataset.phase = phase;
                byId('status').dataset.snapshots = String(snapshots);
                byId('state').dataset.kind = byId('status').dataset.kind = kind;
                text('state', label);
            }
            function failure(error: unknown) {
                const code = (error as Error)?.message;
                if (site && code === 'ASSISTANT_STALE') {
                    releaseTab();
                    controls();
                }
                stage('failed', 'Needs attention');
                byId('status').dataset.error = Object.hasOwn(messages, code) ? code : 'REQUEST_FAILED';
                text(
                    'status',
                    site && code === 'TAB_CLOSED'
                        ? 'The snapshot did not match the approved page. Return to that site and retry, or choose Change tab.'
                        : messages[code] || 'Request failed. Check plugin permissions and try again.',
                );
            }
            function on(id: string, name: string, run: () => unknown) {
                byId(id).addEventListener(
                    name,
                    () => {
                        void Promise.resolve().then(run).catch(failure);
                    },
                    { signal: events.signal },
                );
            }
            const click = (id: string, run: () => unknown) => on(id, 'click', run);
            async function call(handler: string, content: Record<string, unknown> = {}) {
                const reply = await window.createBackendReq('UI_MESSAGE', { handler, content });
                const data = reply?.result ?? reply?.data?.result ?? reply;
                if (!data || data.phase === 'failed') throw Error(data?.code || data?.reason || 'REQUEST_FAILED');
                return data;
            }
            let editor: any;
            let typing = false;
            function emptyState() {
                const empty = !typing && !source();
                byId('empty').hidden = !empty;
                byId('studio-editor').style.visibility = fallback.style.visibility = empty ? 'hidden' : 'visible';
                if (!empty) editor?.resize();
            }
            let busy = false,
                checking = 0,
                polling = 0,
                revision = 0;
            let agents: AIAssistant[] = [],
                granted: string[] = [];
            let history: { time: number; source: string }[] = [];
            const source = (): string => (editor ? editor.getValue() : fallback.value);
            let confirmAction: (() => unknown) | undefined;
            function confirmChange(message: string, action?: () => unknown) {
                confirmAction = action;
                text('warning', message);
                byId('confirm').hidden = !action;
                if (action) button('accept').focus();
            }
            click('accept', () => {
                const action = confirmAction;
                confirmChange('');
                return action?.();
            });
            click('decline', () => confirmChange(''));
            function compare() {
                const selected = history[versions.selectedIndex];
                button('clear').disabled = button('restore').disabled = busy || !selected;
                if (!selected) return text('preview', 'No saved versions.');
                const before = selected.source.split('\n'),
                    after = source().split('\n');
                let start = 0,
                    end = 0;
                while (start < before.length && before[start] === after[start]) start++;
                while (
                    end < Math.min(before.length, after.length) - start &&
                    before[before.length - 1 - end] === after[after.length - 1 - end]
                )
                    end++;
                const diff = before
                    .slice(start, before.length - end)
                    .map((line) => '- ' + line)
                    .concat(after.slice(start, after.length - end).map((line) => '+ ' + line))
                    .join('\n');
                text(
                    'preview',
                    diff ? 'From line ' + (start + 1) + ' · − saved / + draft\n' + diff : 'Identical to the draft.',
                );
            }
            let choosing = false,
                site = '',
                tabEpoch = 0,
                tabTimer = 0;
            const picker = (action: string) =>
                engine.value
                    ? call('studio.browser', { action, assistantId: assistant.value, access: access.value, engine: engine.value })
                    : call('fdo.ai.browser.pick.v1', { action, assistantId: assistant.value, access: access.value });
            function releaseTab() {
                tabEpoch++;
                window.clearTimeout(tabTimer);
                if (choosing || site) void picker('clear').catch(() => {});
                site = '';
                choosing = false;
            }
            function controls() {
                const browser = access.value !== 'text';
                byId('tab-picker').hidden = !browser;
                button('choose-tab').hidden = !!engine.value && !!site;
                button('choose-tab').disabled = choosing || busy || !!(engine.value && engine.selectedOptions[0].disabled);
                button('clear-tab').hidden = !(site || choosing);
                byId('connected-hint').hidden = !site;
                text('clear-tab', choosing ? 'Cancel' : 'Disconnect');
                text('tab-site', site || (choosing ? 'Waiting for selection…' : 'No tab selected'));
                text('choose-tab', engine.value ? 'Launch ' + engineLabel() : site ? 'Change tab' : 'Choose tab');
                engine.disabled = assistant.disabled = access.disabled = choosing || busy || !!site;
                input.disabled = busy;
                editor?.setReadOnly(busy);
                fallback.readOnly = busy;
                button('cancel').hidden = !busy;
                button('generate').disabled =
                    busy ||
                    (browser && !site) ||
                    !assistant.value ||
                    !granted.includes('system.ai.request') ||
                    !input.value.trim();
                button('refresh').disabled =
                    button('pick').disabled =
                    button('blank').disabled =
                    button('import').disabled =
                        busy;
                button('refresh').disabled = busy || choosing || !!site;
                button('generate').hidden = busy;
                button('cancel').disabled = false;
                emptyState();
                for (const id of ['copy', 'save', 'test', 'record']) button(id).disabled = busy || !source().trim();
                compare();
            }
            function changed() {
                confirmChange('');
                controls();
                text('generate', source() ? 'Revise script' : 'Generate script');
                if (!busy && !choosing && !site) stage('idle', source() ? 'Editing draft' : 'New draft');
                const lines = source().split('\n').length;
                text('count', source() ? lines + (lines === 1 ? ' line' : ' lines') : '');
                byId('diagnostics').dataset.kind = 'idle';
                text(
                    'test-result',
                    'Tests use a disposable sample page without your browser login or Tampermonkey APIs.',
                );
                const n = ++revision;
                window.clearTimeout(checking);
                text('diagnostics', source() ? 'Checking metadata…' : 'Scripts run only when you choose Test script.');
                if (source())
                    checking = window.setTimeout(() => {
                        void call('studio.review', { source: source() })
                            .then((result) => {
                                if (n === revision) {
                                    byId('diagnostics').dataset.kind = result.issues.length ? 'warning' : 'ok';
                                    text(
                                        'diagnostics',
                                        result.issues.join(' ') || 'Metadata checks passed. Review the site scope.',
                                    );
                                }
                            })
                            .catch(failure);
                    }, 300);
            }
            function write(value: string) {
                if (!value || value.length > 120000) throw Error('INVALID_RESPONSE');
                typing = true;
                if (editor) editor.setValue(value, -1);
                else {
                    fallback.value = value;
                    changed();
                }
            }
            const engineLabel = () => engine.value === 'firefox' ? 'Firefox' : 'WebKit';
            let inventoryEpoch = 0;
            async function browsers() {
                const ticket = ++inventoryEpoch;
                const selected = agents.find((a) => a.id === assistant.value);
                const supported = selected?.provider === 'codex-cli' && selected.purpose === 'coding';
                byId('browser-source').hidden = !supported;
                if (!supported) return;
                const choices = Array.from(engine.options).slice(1);
                for (const item of choices) item.disabled = true;
                if (!granted.includes('system.ai.browser.launch')) {
                    text('engine-help', 'Enable Launch isolated browser in Manage plugins for Firefox and WebKit.');
                    return;
                }
                const result = await call('studio.engines', {
                    assistantId: assistant.value, access: access.value === 'interact' ? 'interact' : 'inspect',
                });
                if (ticket !== inventoryEpoch) return;
                const notes: string[] = [];
                for (const item of choices) {
                    const state = result.engines.find((e: { engine: string }) => e.engine === item.value)?.status;
                    item.disabled = state !== 'available';
                    const name = item.value === 'firefox' ? 'Firefox' : 'WebKit';
                    item.text = name + ' · ' + (item.disabled ? String(state || 'unavailable').replace(/-/g, ' ') : 'Isolated');
                    if (state === 'not-installed' || state === 'missing-dependencies') {
                        const linux = /Linux/i.test(navigator.platform);
                        const command = 'npx playwright@1.64.1 install ' + (linux ? '--with-deps ' : '') + item.value;
                        notes.push(name + ' setup in ' + (/Win/i.test(navigator.platform) ? 'PowerShell' : 'Terminal') + ' · ' + command +
                            (state === 'missing-dependencies' ? ' · Restart FDO after installing dependencies.' : ''));
                    }
                }
                if (engine.value) notes.unshift(engine.value === 'webkit'
                    ? 'Temporary WebKit window, separate from Safari. No personal profile or extension.'
                    : 'Temporary Firefox window. No personal profile or extension.');
                text('engine-help', notes.join(' · '));
                controls();
            }
            function modes(reset: boolean) {
                stage('idle', source() ? 'Editing draft' : 'New draft');
                text('status', '');
                const selected = agents.find((a) => a.id === assistant.value);
                if (reset) engine.value = '';
                void browsers().catch(failure);
                for (const option of Array.from(access.options))
                    option.disabled =
                        (engine.value ? option.value === 'text' : !selected?.modes.some((mode) => mode === option.value)) ||
                        (option.value !== 'text' && !granted.includes('system.ai.browser.inspect')) ||
                        (option.value === 'interact' && !granted.includes('system.ai.browser.interact'));
                if (reset || access.selectedOptions[0]?.disabled)
                    access.value =
                        (engine.value || selected?.modes.includes('inspect')) && granted.includes('system.ai.browser.inspect')
                            ? 'inspect'
                            : 'text';
                text(
                    'explain',
                    !selected
                        ? 'Choose an assistant to see available access modes.'
                        : !granted.includes('system.ai.request')
                          ? 'Enable Send AI requests in Manage plugins.'
                          : access.value === 'text' &&
                              selected.modes.includes('inspect') &&
                              !granted.includes('system.ai.browser.inspect')
                            ? 'Enable Inspect a browser tab in Manage plugins to analyze a page.'
                            : access.value === 'text'
                              ? 'Include the site in your prompt. For tab access, assign Playwright MCP with --extension and browser_snapshot to Codex.'
                              : (engine.value ? 'Choose the page in FDO. ' : 'Choose from Playwright’s tab list. ') +
                                'Generation shares the site, layout and control labels. ' +
                                (access.value === 'interact'
                                    ? 'Approve each button click separately.'
                                    : 'No clicks allowed.'),
                );
                controls();
            }
            async function refresh() {
                const previous = assistant.value;
                assistant.replaceChildren(new Option('Choose an assistant', ''));
                agents = [];
                modes(true);
                text('status', 'Loading assistants…');
                const inventory = await call('studio.assistants');
                agents = inventory.assistants;
                granted = inventory.granted;
                for (const a of agents) {
                    const option = new Option(a.name + '  /  ' + a.model + '  ·  ' + a.provider, a.id);
                    option.disabled = !a.modes.length;
                    assistant.add(option);
                    if (previous === a.id && !option.disabled) assistant.value = previous;
                }
                modes(true);
                text('status', agents.length ? '' : 'Add an assistant in AI Extensions and refresh.');
            }
            on('assistant', 'change', () => modes(true));
            on('engine', 'change', () => {
                access.value = engine.value ? 'inspect' : 'text';
                modes(false);
            });
            on('access', 'change', () => modes(false));
            on('prompt', 'input', controls);
            click('refresh', refresh);
            click('clear-tab', () => {
                if (busy) void call('studio.cancel').catch(failure);
                releaseTab();
                stage('idle', 'Disconnected');
                text('status', 'Tab released. Your draft is unchanged.');
                controls();
            });
            click('choose-tab', async () => {
                if (busy || choosing) return;
                const epoch = ++tabEpoch;
                window.clearTimeout(tabTimer);
                choosing = true;
                site = '';
                controls();
                stage('awaiting-approval', 'Awaiting approval');
                text('status', engine.value ? 'Enter and approve the page in FDO.' : 'Approve in FDO to open the list in the selected browser.');
                async function checkTab(action: string) {
                    try {
                        const state = await picker(action);
                        if (epoch !== tabEpoch || events.signal.aborted) return;
                        if (state.phase === 'selected' && state.origin) {
                            if (choosing) {
                                site = state.origin;
                                choosing = false;
                                controls();
                                stage('selected', engine.value ? engineLabel() + ' connected' : 'Tab selected');
                                text('status', '');
                                input.focus();
                            }
                        } else if (state.phase === 'launching') {
                            stage('launching', 'Opening ' + engineLabel());
                            text('status', 'Loading the approved page…');
                        } else if (state.phase === 'awaiting-tab') {
                            stage('awaiting-tab', 'Choose a tab');
                            text('status', 'Select a tab in the Playwright window in the selected browser.');
                        } else if (state.phase !== 'awaiting-approval') throw Error('TAB_CLOSED');
                        tabTimer = window.setTimeout(() => void checkTab('status'), choosing ? 500 : 4000);
                    } catch (error) {
                        if (epoch !== tabEpoch || events.signal.aborted) return;
                        releaseTab();
                        controls();
                        failure(error);
                    }
                }
                await checkTab('choose');
            });
            function log(message: string) {
                const row = document.createElement('p');
                row.dataset.author = message.startsWith('You · ') ? 'user' : 'assistant';
                row.textContent = message;
                const list = byId('log');
                list.appendChild(row);
                if (list.children.length > 16) list.firstElementChild?.remove();
                list.scrollTop = list.scrollHeight;
            }
            const phases: Record<string, string> = {
                queued: 'Waiting for the assistant…',
                'awaiting-approval': 'Review the FDO approval dialog.',
                'awaiting-tab': 'Select a tab in the Playwright extension…',
                inspecting: 'Inspecting page structure…',
                generating: 'Writing the script…',
                cancelling: 'Cancelling…',
            };
            const labels: Record<string, string> = {
                queued: 'Queued',
                'awaiting-approval': 'Awaiting approval',
                'awaiting-tab': 'Choose a tab',
                inspecting: 'Inspecting',
                generating: 'Generating',
                cancelling: 'Cancelling',
            };
            function finish() {
                busy = false;
                controls();
            }
            async function poll() {
                if (events.signal.aborted) return;
                try {
                    const state = await call('studio.status');
                    if (events.signal.aborted) return;
                    const evidence = state.snapshots
                        ? ' · ' +
                          state.snapshots +
                          (state.snapshots === 1 ? ' verified snapshot' : ' verified snapshots')
                        : '';
                    if (phases[state.phase]) {
                        stage(state.phase, labels[state.phase], state.snapshots);
                        text('status', phases[state.phase] + evidence);
                        polling = window.setTimeout(poll, 650);
                        return;
                    }
                    if (state.phase === 'completed') {
                        write(state.source);
                        stage('completed', 'Ready for review', state.snapshots);
                        input.value = '';
                        log(assistant.selectedOptions[0].text + ' · Draft ready' + evidence);
                        text('status', 'Ready for review. No script was installed.');
                    } else {
                        stage('cancelled', site ? 'Stopped · Tab connected' : 'Stopped');
                        text('status', 'Stopped. Your draft is unchanged.');
                    }
                } catch (error) {
                    failure(error);
                }
                finish();
            }
            text('shortcut', /Mac/.test(navigator.platform) ? '⌘ Enter' : 'Ctrl + Enter');
            input.addEventListener(
                'keydown',
                (e) => {
                    if (
                        !e.isComposing &&
                        (e.metaKey || e.ctrlKey) &&
                        e.key === 'Enter' &&
                        !button('generate').disabled
                    ) {
                        e.preventDefault();
                        button('generate').click();
                    }
                },
                { signal: events.signal },
            );
            click('generate', async () => {
                if (busy || button('generate').disabled) return;
                busy = true;
                controls();
                confirmChange('');
                stage('queued', 'Queued');
                text('status', phases.queued);
                try {
                    const request = input.value.trim();
                    await call('studio.generate', {
                        assistantId: assistant.value,
                        access: access.value,
                        engine: engine.value,
                        request,
                        source: source(),
                    });
                    log('You · ' + request);
                    await poll();
                } catch (error) {
                    finish();
                    throw error;
                }
            });
            click('cancel', async () => {
                button('cancel').disabled = true;
                stage('cancelling', 'Cancelling');
                text('status', phases.cancelling);
                await call('studio.cancel');
            });
            click('import', () => file.click());
            click('pick', () => file.click());
            click('blank', () => {
                typing = true;
                emptyState();
                if (editor) editor.focus();
                else fallback.focus();
            });
            on('file', 'change', async () => {
                const selected = file.files?.[0];
                file.value = '';
                if (!selected) return;
                if (selected.size > 120000 || !/\.js$/i.test(selected.name)) throw Error('INVALID_REQUEST');
                const value = await selected.text();
                if (source()) confirmChange('Replace the draft with this file?', () => write(value));
                else write(value);
            });
            click('copy', async () => {
                const reply = await window.createBackendReq('requestPrivilegedAction', {
                    correlationId: 'copy-' + Date.now(),
                    request: {
                        action: 'system.clipboard.write',
                        payload: { text: source(), reason: 'Copy the reviewed userscript' },
                    },
                });
                text('status', reply?.ok ? 'Copied to clipboard.' : 'Check clipboard write permission.');
            });
            for (const id of ['test', 'save'])
                click(id, async () => {
                    const n = revision;
                    const result = await call('fdo.userscript.' + id + '.v1', { source: source() });
                    if (n === revision) text(id === 'test' ? 'test-result' : 'status', result.message);
                });
            async function loadHistory(params: Record<string, unknown> = {}) {
                try {
                    history = (await call('studio.history', params)).versions;
                } catch {
                    throw Error('STORAGE');
                }
                versions.replaceChildren(
                    ...history.map(
                        (v, i) =>
                            new Option(
                                new Date(v.time).toLocaleString() + ' · ' + v.source.length + ' characters',
                                String(i),
                            ),
                    ),
                );
                compare();
            }
            on('versions', 'change', () => {
                confirmChange('');
                compare();
            });
            on('history', 'toggle', () => {
                if ((byId('history') as HTMLDetailsElement).open) return loadHistory();
            });
            click('record', async () => {
                await loadHistory({ source: source() });
                text('status', 'Version saved locally.');
            });
            click('restore', () => {
                const value = history[versions.selectedIndex].source;
                confirmChange('Replace the draft with this version?', () => write(value));
            });
            click('clear', () => confirmChange('Delete all saved versions?', () => loadHistory({ clear: true })));
            try {
                editor = (window as any).ace.edit('studio-editor');
                editor.session.setUseWorker(false);
                editor.session.setMode('ace/mode/javascript');
                editor.setTheme('ace/theme/one_dark');
                editor.setAutoScrollEditorIntoView(false);
                editor.setOptions({ fontSize: 14, wrap: true, showPrintMargin: false });
                editor.on('change', changed);
                const sizeObserver = new ResizeObserver(() => editor?.resize());
                sizeObserver.observe(byId('editor-area'));
                events.signal.addEventListener('abort', () => sizeObserver.disconnect(), { once: true });
            } catch {
                editor?.destroy();
                editor = undefined;
                byId('studio-editor').hidden = true;
                fallback.hidden = false;
                on('fallback', 'input', changed);
            }
            changed();
            void refresh().catch(failure);
            return () => {
                releaseTab();
                events.abort();
                window.clearTimeout(checking);
                window.clearTimeout(polling);
                if (busy) void call('studio.cancel').catch(() => {});
                editor?.destroy();
            };
        },
    });
}
