/** @jest-environment node */
import { createDesktopSessions } from '../../src/utils/plugins/runtime/pluginDesktopSessions';
import { desktopToolNames, openDesktopTools } from '../../src/utils/plugins/runtime/pluginDesktopTools';
import { applyCapabilityToggle } from '../../src/utils/plugins/security/pluginCapabilitySelection';
import { AIHostError, createPluginAiEndpoint } from '../../src/utils/plugins/runtime/pluginAiOperations';

const tick = () => new Promise((resolve) => setImmediate(resolve));
function endpoint() {
    const selection = {
        assistant: { id: 'work', name: 'Codex', model: 'fixture' },
        server: { id: 'one', name: 'desktop', environment: { KEY: 'private' } },
        tools: ['Snapshot', 'Type'],
        fingerprint: '1',
    };
    const confirm = jest.fn(async () => true),
        run = jest.fn(async () => 'Only this session');
    const authorized = jest.fn(() => true);
    const host = createDesktopSessions({
        pluginId: 'studio',
        authorized,
        inventory: () => [selection],
        confirm,
        run,
    });
    const open = (target) => host.request({ action: 'open', target, assistantId: 'work', serverId: 'one' }).id;
    const send = (id, prompt) => host.request({ action: 'send', id, prompt, vision: false });
    const status = (id) => host.request({ action: 'status', id });
    return { host, open, send, status, selection, confirm, run, authorized };
}
test('desktop approval is separate from browser grants and removed with its prerequisites', () => {
    const grants = applyCapabilityToggle([], { capability: 'system.ai.desktop', checked: true });
    expect(grants.sort()).toEqual([
        'system.ai',
        'system.ai.assistants.list',
        'system.ai.desktop',
        'system.ai.request',
    ]);
    for (const capability of grants)
        expect(applyCapabilityToggle(grants, { capability, checked: false })).not.toContain('system.ai.desktop');
});
test('host pins target, server and recent context per session without exposing configuration', async () => {
    const { host, open, send, status, run, selection } = endpoint();
    expect(JSON.stringify(host.request({ action: 'list' }))).not.toContain('private');
    expect(open('')).toBeUndefined();
    const t = open('Terminal'),
        x = open('Microsoft Excel');
    send(t, 'Open Terminal');
    expect(send(x, 'Competing request')).toEqual({ phase: 'failed', code: 'RATE_LIMITED' });
    await tick();
    expect(status(t).phase).toBe('completed');
    send(x, 'Select Copilot');
    await tick();
    expect(run.mock.calls[1][0].prompt).not.toContain('Open Terminal');
    send(t, 'Run ls');
    await tick();
    const turn = run.mock.calls[2][0];
    expect(turn.target).toBe('Terminal');
    expect(turn.prompt).toContain('Open Terminal');
    expect(turn.prompt).toContain('Only this session');
    expect(turn.prompt).not.toContain('Copilot');
    selection.fingerprint = 'changed';
    expect(send(x, 'New turn').code).toBe('ASSISTANT_STALE');
    host.close();
    expect(status(t).code).toBe('SESSION_CLOSED');
});
test('denial, cancellation and revocation never dispatch an approved late continuation', async () => {
    const { host, open, send, status, run, confirm, authorized } = endpoint();
    const id = open('Terminal');
    confirm.mockResolvedValueOnce(false);
    send(id, 'Open Terminal');
    await tick();
    expect(status(id).code).toBe('APPROVAL_DENIED');
    let release;
    confirm.mockImplementationOnce(
        () =>
            new Promise((resolve) => {
                release = resolve;
            }),
    );
    send(id, 'Run ls');
    await tick();
    host.request({ action: 'cancel', id });
    release(true);
    await tick();
    expect(status(id).phase).toBe('cancelled');
    send(id, 'Inspect');
    authorized.mockReturnValue(false);
    await tick();
    expect(status(id).code).toBe('ACCESS_DENIED');
    expect(run).not.toHaveBeenCalled();
    host.close();
});
const terminal =
    'Focused Window:\nTerminal (com.apple.Terminal) - Active\n\nList of Interactive Elements:\n1|Terminal|TextArea|Shell|(120,60)|{}';
async function tools({
    target = 'Terminal',
    enabledTools = ['Snapshot', 'App', 'Type', 'Click', 'Shell'],
    responses = [],
    approve = jest.fn(async () => {}),
} = {}) {
    const request = jest.fn(async () => ({
        content: [
            { type: 'text', text: responses.shift() || terminal },
            { type: 'image', mimeType: 'image/png', data: 'hidden' },
        ],
    }));
    const controller = new AbortController();
    const context = {
        target,
        signal: controller.signal,
        check: jest.fn(),
        approve,
        acted: jest.fn(),
        snapshot: jest.fn(),
        fail: jest.fn(),
        vision: false,
    };
    const close = jest.fn(async () => {});
    const connection = { client: { request }, close };
    const proxy = await openDesktopTools({ transport: 'stdio', enabledTools }, context, async () => connection);
    const call = (name, args = {}) =>
        proxy.client.request({ method: 'tools/call', params: { name, arguments: args } });
    return { context, call, proxy, close, controller, calls: () => request.mock.calls.map(([r]) => r.params) };
}
test('only explicitly assigned desktop tools are forwarded and each mutation is approved', async () => {
    const { proxy, call, calls, context, controller, close } = await tools();
    expect((await proxy.client.listTools()).tools.map((t) => t.name)).toEqual([
        'Snapshot',
        'App',
        'Click',
        'Type',
    ]);
    await call('App', { mode: 'launch' });
    expect(calls()[0].arguments).toEqual({ mode: 'launch', name: 'Terminal' });
    expect((await call('Snapshot')).content).toHaveLength(1);
    const args = { loc: [120, 60], text: 'ls', press_enter: true };
    await call('Type', args);
    expect(context.approve).toHaveBeenCalledTimes(2);
    expect(context.approve).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'Type', args }));
    expect(calls().map((c) => c.name)).toEqual(['App', 'Snapshot', 'Snapshot', 'Type']);
    await expect(call('Type', args)).rejects.toThrow('TARGET_CHANGED');
    controller.abort();
    expect(close).toHaveBeenCalledTimes(1);
});
test.each([
    ['Shell', {}],
    ['App', { mode: 'launch_executable' }],
    ['App', { mode: 'launch', name: 'Other' }],
    ['Snapshot', { save_path: '/tmp/output' }],
    ['Type', { loc: [120, 60], text: 'ls\n' }],
    ['Click', { loc: [0, 0] }],
])('rejects unsupported %s parameters', async (name, args) => {
    const { call, calls } = await tools();
    await call('Snapshot');
    await expect(call(name, args)).rejects.toThrow();
    expect(calls()).toHaveLength(1);
});
test.each([
    terminal.replace('Terminal', 'Mail'),
    terminal.replace('Shell', 'Delete'),
    terminal.replace('120', '121'),
])('a changed target after confirmation blocks input', async (changed) => {
    const { call, calls } = await tools({ enabledTools: ['Snapshot', 'Click'], responses: [terminal, changed] });
    await call('Snapshot');
    await expect(call('Click', { loc: [120, 60] })).rejects.toThrow('TARGET_CHANGED');
    expect(calls().map((c) => c.name)).toEqual(['Snapshot', 'Snapshot']);
});
test('a denied click never reaches the server', async () => {
    const { call, calls } = await tools({
        approve: async () => {
            throw new AIHostError('APPROVAL_DENIED');
        },
    });
    await call('Snapshot');
    await expect(call('Click', { loc: [120, 60] })).rejects.toThrow('APPROVAL_DENIED');
    expect(calls()).toHaveLength(1);
});
test.each(['Excel', 'PowerPoint'])('Windows %s controls support Copilot with a fresh inspection', async (app) => {
    const snapshot =
        'Focused Window:\n    Name     Depth    Status    Width    Height    Handle\n---------  -----  --------  ------  -------  --------\nBook1 - Excel    0  Normal    1024    768    1234\n\nUI Tree:\ndesktop\n└── window "Book1 - Excel"\n    └── [#3] (12,23) button "Copilot"  [action: click]';
    const body = snapshot.replaceAll('Book1 - Excel', 'Document1 - ' + app);
    const { call, calls } = await tools({ target: 'Microsoft ' + app, responses: [body, body] });
    await call('Snapshot');
    await call('Click', { loc: [12, 23] });
    expect(calls().at(-1)).toEqual({ name: 'Click', arguments: { loc: [12, 23] } });
});
test('tree access needs a unique window and fresh element references', async () => {
    const enabledTools = [
        'list_windows',
        'describe_ui',
        'get_element_text',
        'set_element_value',
        'set_text_via_clipboard',
    ];
    expect(desktopToolNames({ transport: 'http', enabledTools })).toEqual([]);
    const { call, calls } = await tools({
        enabledTools,
        target: 'Scratch',
        responses: [
            'editor  [toolkit=gtk]\n    [e1] frame: Scratch\n    [e2] frame: Other',
            '[e3] frame "Scratch"\n  [e4] text "Note" (editable)',
            'Done',
        ],
    });
    expect(JSON.stringify(await call('list_windows'))).not.toContain('Other');
    await call('describe_ui', { element_ref: 'e1' });
    await call('set_element_value', { element_ref: 'e4', new_value: 'Hello' });
    await expect(call('get_element_text', { element_ref: 'e4' })).rejects.toThrow('TARGET_CHANGED');
    expect(calls()).toHaveLength(3);
});

test('ordinary AI and browser grants never authorize desktop sessions', () => {
    const base = [
        'system.ai',
        'system.ai.assistants.list',
        'system.ai.request',
        'system.ai.browser.inspect',
        'system.ai.browser.interact',
    ];
    const grants = [...base],
        declared = [...base];
    const ai = createPluginAiEndpoint({ current: () => true, grants: () => grants, declared: () => declared });
    expect(ai.authorized('desktop')).toBe(false);
    declared.push('system.ai.desktop');
    expect(ai.authorized('desktop')).toBe(false);
    grants.push('system.ai.desktop');
    expect(ai.authorized('desktop')).toBe(true);
    declared.pop();
    expect(ai.authorized('desktop')).toBe(false);
    ai.close();
});

test('unrelated window controls cannot be read or clicked through the focused app', async () => {
    const body =
        terminal +
        '\n2|Mail|Button|Send|(120,80)|{}' +
        '\n3|Terminal|TextArea|[#2] (120,80) button "Send"  [action: click]|(44,55)|{}';
    const { call, calls } = await tools({ responses: [body] });
    expect(JSON.stringify(await call('Snapshot'))).not.toContain('Mail');
    await expect(call('Click', { loc: [120, 80] })).rejects.toThrow('TARGET_CHANGED');
    expect(calls()).toHaveLength(1);
});

test('localized app names and window titles are joined by bundle ID before typing', async () => {
    const body = [
        'Focused Window:',
        'scratch — zsh (com.apple.Terminal) - Active',
        '',
        'Open Applications:',
        'Термінал (com.apple.Terminal) - Active',
        'Mail (com.apple.mail) - Visible',
        '',
        'List of Interactive Elements:',
        '1|Термінал|AXTextArea|Shell|(120,60)|{}',
        '2|Mail|AXButton|Send|(5,5)|{}',
        '',
        'List of Scrollable Elements:',
        '3|Термінал|AXScrollArea|Shell|(120,60)|{}',
    ].join('\n');
    const other = body.replace('scratch — zsh (com.apple.Terminal)', 'Terminal (com.apple.mail)');
    const { call, calls } = await tools({
        responses: [JSON.stringify([body]), 'Switched', JSON.stringify([body])],
    });
    const view = JSON.stringify(await call('Snapshot'));
    expect(view).toContain('AXTextArea');
    expect(view).not.toContain('Mail');
    await call('Type', { loc: [120, 60], text: 'ls', press_enter: true });
    expect(calls()[1]).toEqual({ name: 'App', arguments: { mode: 'switch', name: 'Термінал' } });
    expect(calls().at(-1).name).toBe('Type');
    const wrong = await tools({ responses: [other] });
    expect(JSON.stringify(await wrong.call('Snapshot'))).not.toContain('AXTextArea');
    await expect(wrong.call('Click', { loc: [120, 60] })).rejects.toThrow('TARGET_CHANGED');
});

test('each turn tracks host steps, including short waits between polls, without private content', async () => {
    const { run, send, open, status, host } = endpoint();
    const id = open('Terminal');
    run.mockImplementationOnce(async (context) => {
        const connection = {
            close: async () => {},
            client: { request: async () => ({ content: [{ type: 'text', text: terminal }] }) },
        };
        const proxy = await openDesktopTools(
            { transport: 'stdio', enabledTools: ['Snapshot', 'Type'] },
            context,
            async () => connection,
        );
        try {
            const request = (name, args = {}) =>
                proxy.client.request({ method: 'tools/call', params: { name, arguments: args } });
            context.progress('generating', 'Waiting for Codex');
            await request('Snapshot');
            await request('Type', { loc: [120, 60], text: 'private input', press_enter: true });
            await request('Snapshot');
            return 'done';
        } finally {
            await proxy.close();
        }
    });
    const started = send(id, 'private request');
    await tick();
    const result = status(id);
    expect(started.steps).toHaveLength(1);
    expect(result).toMatchObject({ phase: 'completed', snapshots: 2, actions: 1 });
    expect(result.steps.map((s) => s.label)).toEqual([
        'Waiting for permission to share desktop context',
        'Preparing Codex',
        'Connecting to the desktop server',
        'Waiting for Codex',
        'Inspecting the active window',
        'Waiting for Codex',
        'Waiting for approval to type and press Enter',
        ...(process.platform === 'darwin' ? ['Refreshing the desktop connection'] : []),
        'Rechecking the window and control',
        'Asking the server to type and press Enter',
        'Waiting for Codex',
        'Inspecting the active window',
        'Waiting for Codex',
    ]);
    expect(JSON.stringify(result.steps)).not.toMatch(/private|Shell|120,60/);
    expect(result.endedAt).toBeGreaterThanOrEqual(result.steps.at(-1).at);
    send(id, 'next');
    expect(status(id).steps).toHaveLength(1);
    await tick();
    host.close();
});
