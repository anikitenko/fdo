/** @jest-environment node */
import { createDesktopSessions } from '../../src/utils/plugins/runtime/pluginDesktopSessions';
import { desktopToolNames, openDesktopTools } from '../../src/utils/plugins/runtime/pluginDesktopTools';
import { applyCapabilityToggle } from '../../src/utils/plugins/security/pluginCapabilitySelection';
import { AIHostError, createPluginAiEndpoint } from '../../src/utils/plugins/runtime/pluginAiOperations';

import { foregroundOwner } from '../../src/utils/plugins/runtime/desktopWindowsFocus';
jest.mock('../../src/utils/plugins/runtime/desktopWindowsFocus', () => ({ foregroundOwner: jest.fn() }));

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
    let nextId = 0;
    const open = (target) =>
        host.request({
            action: 'desktop.open',
            desktopSessionId: String(++nextId),
            target,
            assistantId: 'work',
            serverId: 'one',
        }).desktopSessionId;
    const send = (id, prompt) =>
        host.request({ action: 'desktop.send', desktopSessionId: id, prompt, vision: false });
    const status = (id) => host.request({ action: 'desktop.status', desktopSessionId: id });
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
    expect(JSON.stringify(host.request({ action: 'desktop.list' }))).not.toContain('private');
    expect(open('')).toBeUndefined();
    const t = open('Terminal'),
        x = open('Microsoft Excel');
    send(t, 'Open Terminal');
    expect(send(x, 'Competing request')).toEqual({ ok: false, code: 'RATE_LIMITED' });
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
    host.request({ action: 'desktop.cancel', desktopSessionId: id });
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
    vision = false,
    imageData = 'hidden',
    approve = jest.fn(async () => {}),
} = {}) {
    const request = jest.fn(async () => ({
        content: [
            { type: 'text', text: responses.shift() || terminal },
            { type: 'image', mimeType: 'image/png', data: imageData },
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
        vision,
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
    const view = await call('App', { mode: 'launch' });
    expect(calls()[0].arguments).toEqual({ mode: 'launch', name: 'Terminal' });
    expect(view.content).toHaveLength(1);
    expect(view.content[0].text).toContain('id|window|control_type');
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

    ['App', { mode: 'launch_executable' }],
    ['App', { mode: 'launch', name: 'Other' }],
    ['Snapshot', { save_path: '/tmp/output' }],
    ['Type', { loc: [120, 60], text: 'ls\n' }],

])('rejects unsupported %s parameters', async (name, args) => {
    const { call, calls } = await tools();
    await call('Snapshot');
    await expect(call(name, args)).resolves.toMatchObject({isError: true});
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
            'editor  [toolkit=gtk]\n    [e5] frame: Scratch\n    [e6] frame: Other',
            '[e7] text "Note" (editable)',
            'Done',
        ],
    });
    expect(JSON.stringify(await call('list_windows'))).not.toContain('Other');
    await call('describe_ui', { element_ref: 'e1' });
    await call('set_element_value', { element_ref: 'e4', new_value: 'Hello' });
    await expect(call('get_element_text', { element_ref: 'e4' })).rejects.toThrow('TARGET_CHANGED');
    expect(calls()).toHaveLength(5);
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

const localizedTerminal = [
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

test('localized app names and window titles are joined by bundle ID before typing', async () => {
    const body = localizedTerminal;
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
        ...(process.platform === 'darwin' ? ['Reconnecting to the desktop server'] : []),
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

function connectedSession(snapshot = terminal) {
    const api = endpoint();
    Object.assign(api.selection.server, { transport: 'stdio', enabledTools: ['Snapshot', 'App', 'Type'] });
    api.selection.tools = api.selection.server.enabledTools;
    const connections = [];
    const connect = jest.fn(async () => {
        const connection = {
            client: {
                ping: jest.fn(async () => ({})),
                request: jest.fn(async () => ({ content: [{ type: 'text', text: snapshot }] })),
            },
            close: jest.fn(async () => {}),
        };
        connections.push(connection);
        return connection;
    });
    const bridges = [];
    const turn = async (id, commands = [['Snapshot']]) => {
        api.run.mockImplementationOnce(async (context) => {
            const bridge = await openDesktopTools(context.selection.server, context, connect);
            bridges.push(bridge);
            try {
                for (const [name, args = {}] of commands) {
                    await bridge.client.request({ method: 'tools/call', params: { name, arguments: args } });
                }
                return 'done';
            } finally {
                await bridge.close();
            }
        });
        api.send(id, 'request');
        await tick();
        return api.status(id);
    };
    return { ...api, connections, connect, bridges, turn };
}

test('by default a session reuses the server but never a bridge, desktop approval or previous coordinates', async () => {
    const { open, host, turn, connections, bridges, confirm } = connectedSession();
    const first = open('Terminal'),
        second = open('Terminal');
    expect(connections).toHaveLength(0);
    expect((await turn(first, [['App', { mode: 'launch' }]])).phase).toBe('completed');
    const original = connections[0];
    expect(original.close).not.toHaveBeenCalled();
    await expect(bridges[0].client.listTools()).rejects.toThrow('CANCELLED');
    expect((await turn(first)).steps.map((s) => s.label)).toContain('Reusing the desktop connection');
    expect(original.client.ping).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledTimes(3);
    expect(connections).toHaveLength(1);
    await turn(second);
    expect(connections).toHaveLength(2);
    const denied = await turn(first, [['Type', { loc: [120, 60], text: 'ls', press_enter: true }]]);
    expect(denied.code).toBe('TARGET_CHANGED');
    expect(original.client.request.mock.calls.map(([r]) => r.params.name)).toEqual([
        'App',
        'Snapshot',
        'Snapshot',
    ]);
    expect(original.close).toHaveBeenCalledTimes(1);
    expect(connections[1].close).not.toHaveBeenCalled();
    host.request({ action: 'desktop.close', desktopSessionId: second });
    expect(connections[1].close).toHaveBeenCalledTimes(1);
    host.close();
});

test('a warm Terminal turn uses the localized name and checks the control again before typing once', async () => {
    const { open, turn, host, connections, confirm } = connectedSession(JSON.stringify([localizedTerminal]));
    const id = open('Terminal');
    await turn(id, [['App', { mode: 'launch' }]]);
    const result = await turn(id, [
        ['App', { mode: 'switch' }],
        ['Type', { loc: [120, 60], text: 'ls', press_enter: true }],
        ['Snapshot'],
    ]);
    expect(result.phase).toBe('completed');
    expect(connections).toHaveLength(1);
    const { client, close } = connections[0];
    expect(client.ping).toHaveBeenCalledTimes(1);
    const calls = client.request.mock.calls.map(([r]) => r.params);
    expect(calls.map((c) => c.name)).toEqual([
        'App',
        'Snapshot',
        'App',
        'Snapshot',
        'App',
        'Snapshot',
        'Type',
        'Snapshot',
    ]);
    for (const i of [2, 4]) expect(calls[i].arguments).toEqual({ mode: 'switch', name: 'Термінал' });
    expect(confirm).toHaveBeenCalledTimes(5);
    expect(confirm.mock.invocationCallOrder[4]).toBeLessThan(client.request.mock.invocationCallOrder[4]);
    host.close();
    expect(close).toHaveBeenCalledTimes(1);
});

test('stale focus after switching can only retry a read, never the app action', async () => {
    const { open, turn, host, connections } = connectedSession();
    const id = open('Terminal');
    await turn(id);
    const first = connections[0];
    first.client.request
        .mockResolvedValueOnce({ content: [{ type: 'text', text: 'Switched' }] })
        .mockResolvedValueOnce({
            content: [{ type: 'text', text: terminal.replace('com.apple.Terminal', 'com.apple.mail') }],
        });
    const result = await turn(id, [['App', { mode: 'switch' }]]);
    expect(result.phase).toBe('completed');
    expect(first.client.request.mock.calls.map(([r]) => r.params.name)).toEqual(['Snapshot', 'App', 'Snapshot']);
    if (process.platform === 'darwin') {
        expect(first.close).toHaveBeenCalledTimes(1);
        expect(connections[1].client.request.mock.calls.map(([r]) => r.params.name)).toEqual(['Snapshot']);
    } else expect(connections).toHaveLength(1);
    host.close();
});

test('a failed MacOS-MCP refocus blocks input even when the cached window still matches', async () => {
    const { call, calls } = await tools({
        responses: [localizedTerminal, "Application 'Термінал' not found.", localizedTerminal],
    });
    await call('Snapshot');
    await expect(call('Type', { loc: [120, 60], text: 'ls' })).rejects.toThrow('TARGET_CHANGED');
    expect(calls().map((c) => c.name)).toEqual(['Snapshot', 'App']);
});

test('dead connections are replaced before use, and failed input is never replayed', async () => {
    const { open, host, turn, connections } = connectedSession();
    const id = open('Terminal');
    await turn(id);
    connections[0].client.ping.mockRejectedValueOnce(Error('transport gone'));
    expect((await turn(id)).phase).toBe('completed');
    expect(connections[0].close).toHaveBeenCalledTimes(1);
    expect(connections).toHaveLength(2);
    const client = connections[1].client;
    client.request.mockImplementation(async ({ params }) => {
        if (params.name === 'Type') throw Error('lost response');
        return { content: [{ type: 'text', text: localizedTerminal }] };
    });
    const failed = await turn(id, [['Snapshot'], ['Type', { loc: [120, 60], text: 'ls' }]]);
    expect(failed.code).toBe('INSPECTION_FAILED');
    expect(client.request.mock.calls.filter(([r]) => r.params.name === 'Type')).toHaveLength(1);
    expect(connections).toHaveLength(2);
    expect(connections[1].close).toHaveBeenCalledTimes(1);
    host.close();
});

test.each(['grants', 'assignment'])('idle connections close on changed %s without a new turn', async (change) => {
    jest.useFakeTimers({ doNotFake: ['setImmediate'] });
    const { open, turn, selection, authorized, connections, host } = connectedSession();
    try {
        const id = open('Terminal');
        await turn(id);
        if (change === 'grants') authorized.mockReturnValue(false);
        else selection.fingerprint = 'changed';
        jest.advanceTimersByTime(1100);
        expect(connections[0].close).toHaveBeenCalledTimes(1);
    } finally {
        host.close();
        jest.useRealTimers();
    }
});

test('a declined turn disconnects an idle process before pinging it', async () => {
    const { open, host, turn, connections, confirm } = connectedSession();
    const id = open('Terminal');
    await turn(id);
    confirm.mockResolvedValueOnce(false);
    expect((await turn(id)).code).toBe('APPROVAL_DENIED');
    expect(connections[0].client.ping).not.toHaveBeenCalled();
    expect(connections[0].close).toHaveBeenCalledTimes(1);
    host.close();
});

test('late server startup cannot reattach after the session is closed', async () => {
    const { open, host, connect, turn } = connectedSession();
    let release;
    connect.mockImplementationOnce(
        () =>
            new Promise((resolve) => {
                release = resolve;
            }),
    );
    await turn(open('Terminal'));
    host.close();
    const close = jest.fn(async () => {});
    release({ client: {}, close });
    await tick();
    expect(close).toHaveBeenCalledTimes(1);
});

test('SDK receipts stay with the originating handle and requests cannot add an approval or replace an open session', async () => {
    const { host, open, confirm } = endpoint();
    const desktopSessionId = open('Terminal');
    const request = (action, data = {}) =>
        host.request({ action: 'desktop.' + action, desktopSessionId, ...data });
    const bad = { ok: false, code: 'INVALID_REQUEST' };
    expect(request('open', { assistantId: 'work', serverId: 'one', target: 'Excel' })).toEqual(bad);
    expect(request('send', { prompt: 'type', vision: false, approved: true })).toEqual(bad);
    expect(request('send', { prompt: 'type', vision: false, grant: { vision: true } })).toEqual(bad);
    expect(request('send', { prompt: 'type', vision: false, desktopSessionId: 'other' }).code).toBe(
        'SESSION_CLOSED',
    );
    expect(confirm).not.toHaveBeenCalled();
    expect(request('send', { prompt: 'describe', vision: false })).toMatchObject({
        ok: true,
        desktopSessionId,
        phase: 'awaiting-approval',
    });
    await tick();
    expect(request('status')).toMatchObject({
        ok: true,
        desktopSessionId,
        phase: 'completed',
        answer: 'Only this session',
    });
    expect(request('close')).toEqual({ ok: true, desktopSessionId });
    expect(request('close')).toEqual({ ok: true, desktopSessionId });
    host.close();
});

test('a Ukrainian retry recalls a failed Excel task only in that session and keeps the original failure', async () => {
    const { open, send, host, status, run, confirm } = endpoint();
    const excel = open('Microsoft Excel');
    const other = open('Microsoft Excel');
    const request =
        'Створи документ "тестова автоматизація", збережи в Downloads і відкрий Copilot подвійним кліком.';
    run.mockImplementationOnce(async (turn) => {
        turn.snapshot();
        turn.acted();
        turn.fail('TARGET_CHANGED');
        throw Error('private provider text');
    });
    send(excel, request);
    await tick();
    expect(status(excel)).toMatchObject({ phase: 'failed', code: 'TARGET_CHANGED' });
    send(other, 'спробуй ще раз');
    await tick();
    expect(run.mock.calls[1][0].prompt).not.toContain(request);
    send(excel, 'спробуй ще раз');
    await tick();
    const retry = run.mock.calls[2][0].prompt;
    expect(retry).toContain(
        JSON.stringify({ request, phase: 'failed', code: 'TARGET_CHANGED', actions: 1, snapshots: 1 }),
    );
    expect(retry).toContain('Current user request:\nспробуй ще раз');
    expect(retry).not.toContain('private provider text');
    expect(confirm).toHaveBeenCalledTimes(3);
    expect(status(excel)).toMatchObject({ phase: 'completed', actions: 0 });
    host.close();
});

test('unshared requests never enter history and failed turns count towards its eight-turn limit', async () => {
    const { open, send, host, run, confirm } = endpoint();
    const id = open('Microsoft Excel');
    confirm.mockResolvedValueOnce(false);
    send(id, 'private denied message');
    await tick();
    run.mockRejectedValue(new AIHostError('TARGET_CHANGED'));
    for (let n = 0; n < 10; n++) {
        send(id, 'task-' + n);
        await tick();
    }
    expect(run.mock.calls[0][0].prompt).not.toContain('private denied message');
    const last = run.mock.calls.at(-1)[0].prompt;
    expect(last).not.toContain('task-0');
    expect(last).toContain('task-1');
    expect(last).toContain('task-8');
    host.close();
});

const excel = [
    'Focused Window:',
    'Книга1 (com.microsoft.Excel) - Active',
    '',
    'Open Applications:',
    'Microsoft Excel (com.microsoft.Excel) - Active',
    '',
    'List of Interactive Elements:',
    '2|Microsoft Excel|AXButton|Copilot|(940,61)|{}',
].join('\n');

test('one approved double click uses the inspected Excel coordinates after focus restoration', async () => {
    const args = { loc: [940, 61], clicks: 2 };
    const approve = jest.fn(async () => {
        // The pointer moved to the approval button during review.
        args.loc[0] = 300;
        args.loc[1] = 400;
    });
    const { call, calls } = await tools({
        target: 'Microsoft Excel',
        approve,
        responses: [excel, 'Switched to Microsoft Excel.', excel.replace('2|', '7|'), 'Double clicked.'],
    });
    await call('Snapshot');
    await call('Click', args);
    expect(approve).toHaveBeenCalledTimes(1);
    expect(approve).toHaveBeenCalledWith(
        expect.objectContaining({
            description: 'double-click a control',
            args: { loc: [940, 61], clicks: 2 },
        }),
    );
    expect(calls().map((c) => c.name)).toEqual(['Snapshot', 'App', 'Snapshot', 'Click']);
    expect(calls().at(-1).arguments).toEqual({ loc: [940, 61], clicks: 2 });
});

test.each([0, 3, '2', null, 1.5])('blocks unsupported click count %p before approval', async (clicks) => {
    const { call, calls, context } = await tools();
    await call('Snapshot');
    await expect(call('Click', { loc: [120, 60], clicks })).resolves.toMatchObject({isError: true});
    expect(context.approve).not.toHaveBeenCalled();
    expect(calls()).toHaveLength(1);
});

const saveDialog = excel
    .replaceAll(' - Active', ' - Active - dialog: "Зберегти як"')
    .replace('AXButton|Copilot', 'AXTextField|Назва');
test('an Excel Save dialog keeps its own identity during approval', async () => {
    const { call, calls } = await tools({
        target: 'Microsoft Excel',
        responses: [saveDialog, 'Switched', saveDialog],
    });
    expect((await call('Snapshot')).content[0].text).toContain('AXTextField|Назва');
    await call('Type', { loc: [940, 61], text: 'тестова автоматизація' });
    expect(calls().at(-1).name).toBe('Type');
});

test.each([
    saveDialog.replaceAll('Зберегти як', 'Інший діалог'),
    saveDialog.replaceAll(' - dialog: "Зберегти як"', ''),
    saveDialog.replace('Книга1', 'Книга2'),
    saveDialog.replace('(940,61)', '(940,62)'),
])('a changed Excel dialog, workbook or field blocks the reviewed input', async (fresh) => {
    const { call, calls } = await tools({ target: 'Microsoft Excel', responses: [saveDialog, 'Switched', fresh] });
    await call('Snapshot');
    await expect(call('Type', { loc: [940, 61], text: 'тестова автоматизація' })).rejects.toThrow(
        'TARGET_CHANGED',
    );
    expect(calls().map((c) => c.name)).toEqual(['Snapshot', 'App', 'Snapshot']);
});

const dialogButton = { loc: [64, 23], clicks: 2 };
test('a custom macOS application can double-click a dialog control once', async () => {
    const dialog = [
        'Focused Window:',
        'Untitled (org.example.paper) - Active - dialog: "Export"',
        '',
        'Open Applications:',
        'Paper (org.example.paper) - Active - dialog: "Export"',
        '',
        'List of Interactive Elements:',
        '1|Paper|AXButton|Folder|(64,23)|{}',
    ].join('\n');
    const { call, calls, context } = await tools({
        target: 'Paper',
        responses: [dialog, 'Switched', dialog, 'ok'],
    });
    await call('Snapshot');
    await call('Click', dialogButton);
    expect(context.approve).toHaveBeenCalledTimes(1);
    expect(calls().filter((item) => item.name === 'Click')).toEqual([{ name: 'Click', arguments: dialogButton }]);
});

const windowsDialog = [
    'Focused Window:',
    'Name   Depth    Status    Width    Height    Handle',
    '-----  -------  --------  -------  --------  --------',
    'Save As  0  Normal  500  450  222',
    '',
    'Opened Windows:',
    'Name   Depth    Status    Width    Height    Handle',
    '-----  -------  --------  -------  --------  --------',
    'Sketch  01 — Canvas  1  Normal  1200  700  111',
    'Inbox - Mail  2  Normal  1000  800  333',
    '',
    'UI Tree:',
    'desktop',
    '├── window "Save As"',
    '│   └── [#9] (64,23) button "Folder"  [action: click]',
    '└── window "Inbox - Mail"',
    '    └── [#4] (22,33) button "Send"  [action: click]',
].join('\n');
test('Windows generic dialog checks real owner handles before and after approval', async () => {
    foregroundOwner
        .mockResolvedValueOnce({ active: '222', owner: '111' })
        .mockResolvedValueOnce({ active: '222', owner: '111' });
    const { call, calls, context } = await tools({
        target: 'Canvas',
        responses: [windowsDialog, windowsDialog, 'done'],
    });
    const result = await call('Snapshot');
    expect(result.content[0].text).toContain('Folder');
    expect(result.content[0].text).not.toContain('Inbox');
    await call('Click', dialogButton);
    expect(context.approve).toHaveBeenCalledTimes(1);
    expect(calls().at(-1)).toEqual({ name: 'Click', arguments: dialogButton });
});

test.each([null, { active: '222', owner: '333' }, { active: '444', owner: '111' }])(
    'Windows refuses a dialog whose owner or foreground cannot be reverified (%p)',
    async (handles) => {
        foregroundOwner.mockResolvedValueOnce({ active: '222', owner: '111' }).mockResolvedValueOnce(handles);
        const { call, calls } = await tools({
            target: 'Canvas',
            enabledTools: ['Snapshot', 'Click'],
            responses: [windowsDialog, windowsDialog],
        });
        await call('Snapshot');
        await expect(call('Click', dialogButton)).rejects.toThrow('TARGET_CHANGED');
        expect(calls().map((item) => item.name)).toEqual(['Snapshot', 'Snapshot']);
    },
);

const linuxTools = ['list_windows', 'describe_ui', 'invoke_element_action'];
const linuxWindows =
    'Paper  [toolkit=gtk]\n    [e1] frame: Document\n    [e2] dialog: Export\nMail  [toolkit=gtk]\n    [e3] dialog: Export';
const folder = 'list item "Folder" actions=click|double-click';
test('Linux selects the app dialog and invokes one advertised double-click after rechecking', async () => {
    const { call, calls, context } = await tools({
        target: 'Paper',
        enabledTools: linuxTools,
        responses: [
            linuxWindows,
            '[e4] dialog "Export"\n  [e5] ' + folder,
            linuxWindows.replace('e2', 'e7'),
            '[e8] ' + folder,
            'done',
        ],
    });
    expect((await call('list_windows')).content[0].text).toContain('[e2] dialog');
    await call('describe_ui', { element_ref: 'e2' });
    const action = { element_ref: 'e5', action_name: 'double-click' };
    await call('invoke_element_action', action);
    expect(context.approve).toHaveBeenCalledTimes(1);
    expect(calls().filter((item) => item.name === 'invoke_element_action')).toEqual([
        { name: 'invoke_element_action', arguments: action },
    ]);
});

test('Linux double-click cannot be simulated with two clicks on a control without that action', async () => {
    const { call, calls, context } = await tools({
        target: 'Paper',
        enabledTools: linuxTools,
        responses: [linuxWindows, '[e5] list item "Folder" actions=click'],
    });
    await call('list_windows');
    await call('describe_ui', { element_ref: 'e2' });
    await expect(
        call('invoke_element_action', { element_ref: 'e5', action_name: 'double-click' }),
    ).rejects.toThrow('INVALID_REQUEST');
    expect(context.approve).not.toHaveBeenCalled();
    expect(calls()).toHaveLength(2);
});

test('an ambiguous or changed Linux dialog blocks input', async () => {
    const changed = linuxWindows.replace('[e2] dialog: Export', '[e2] dialog: Export\n    [e9] dialog: Cancel');
    const { call, calls } = await tools({
        target: 'Paper',
        enabledTools: linuxTools,
        responses: [linuxWindows, '[e5] ' + folder, changed],
    });
    await call('list_windows');
    await call('describe_ui', { element_ref: 'e2' });
    await expect(
        call('invoke_element_action', { element_ref: 'e5', action_name: 'double-click' }),
    ).rejects.toThrow('TARGET_CHANGED');
    expect(calls().at(-1).name).toBe('list_windows');
});

test('an exact Linux document title follows a single sibling dialog but rejects ambiguous parents', async () => {
    const { call } = await tools({
        target: 'Document',
        enabledTools: linuxTools,
        responses: [linuxWindows, linuxWindows.replace('[e2] dialog', '[e6] frame: Other\n    [e2] dialog')],
    });
    expect((await call('list_windows')).content[0].text).toContain('[e2] dialog: Export');
    expect((await call('list_windows')).content[0].text).toContain('No unique window');
});

test('Linux blocks input if the live control changes during approval', async () => {
    const { call, calls } = await tools({
        target: 'Paper',
        enabledTools: linuxTools,
        responses: [linuxWindows, '[e5] ' + folder, linuxWindows, '[e6] ' + folder.replace('Folder', 'Other')],
    });
    await call('list_windows');
    await call('describe_ui', { element_ref: 'e2' });
    await expect(
        call('invoke_element_action', { element_ref: 'e5', action_name: 'double-click' }),
    ).rejects.toThrow('TARGET_CHANGED');
    expect(calls().at(-1)).toEqual({ name: 'describe_ui', arguments: { element_ref: 'e5' } });
});

test.each(['shortcut', 'session-approved'])(
    '%s inspects an open menu without activating the app or replaying the click',
    async (approval) => {
        const menu = excel.replace('AXButton|Copilot', 'AXMenuItem|Save As');
        const { call, calls } = await tools({
            target: 'Microsoft Excel',
            responses: [menu, menu, 'clicked'],
            approve: async () => approval,
        });
        await call('Snapshot');
        await call('Click', { loc: [940, 61] });
        expect(calls().map((c) => c.name)).toEqual(['Snapshot', 'Snapshot', 'Click']);
    },
);
test.each(['shortcut', 'session-approved'])('%s fails closed if the menu disappears', async (approval) => {
    const menu = excel.replace('AXButton|Copilot', 'AXMenuItem|Save As');
    const { call, calls } = await tools({
        target: 'Microsoft Excel',
        responses: [menu, excel],
        approve: async () => approval,
    });
    await call('Snapshot');
    await expect(call('Click', { loc: [940, 61] })).rejects.toThrow('TARGET_CHANGED');
    expect(calls().map((c) => c.name)).toEqual(['Snapshot', 'Snapshot']);
});
test('a multiline task goes to the assistant intact without using any starter', async () => {
    const { open, send, run, host } = endpoint();
    const message =
        '1. відкрий Excel\n\n2. створи новий документ "тестова автоматизація"\n3. заповни дати\n4. відкрий Copilot подвійним кліком';
    send(open('Microsoft Excel'), message);
    await tick();
    expect(run.mock.calls[0][0].prompt).toContain('Current user request:\n' + message);
    expect(run.mock.calls[0][0].prompt).toContain('Perform the current request directly');
    host.close();
});

test.each(['context', 'action'])(
    'session approval at %s skips subsequent dialogs only for that handle',
    async (stage) => {
        const { open, turn, confirm, connections, host } = connectedSession(
            JSON.stringify([localizedTerminal]),
        );
        const first = open('Terminal'),
            other = open('Terminal');
        if (stage === 'action') confirm.mockResolvedValueOnce(true);
        confirm.mockResolvedValueOnce('session');
        const start = ['App', { mode: 'launch' }];
        const type = ['Type', { loc: [120, 60], text: 'ls', press_enter: true }];
        const result = await turn(first, [start, type]);
        expect(result.phase).toBe('completed');
        expect(result.steps.map((step) => step.label)).toContain('Session approval active');
        expect((await turn(first, [['Snapshot'], type])).phase).toBe('completed');
        const count = stage === 'action' ? 2 : 1;
        expect(confirm).toHaveBeenCalledTimes(count);
        expect(connections[0].client.request.mock.calls.map(([r]) => r.params.name)).toEqual([
            'App',
            'Snapshot',
            'Snapshot',
            'Type',
            'Snapshot',
            'Snapshot',
            'Type',
        ]);
        await turn(other, [start]);
        expect(confirm).toHaveBeenCalledTimes(count + 2);
        host.request({ action: 'desktop.cancel', desktopSessionId: first });
        expect(connections[0].close).toHaveBeenCalledTimes(1);
        await turn(first, [start]);
        expect(confirm).toHaveBeenCalledTimes(count + 4);
        host.close();
    },
);

test('a text grant asks again for images, with separate once and session options', async () => {
    const { host, open, confirm, run, status } = endpoint();
    const id = open('Terminal');
    const send = async (vision) => {
        host.request({ action: 'desktop.send', desktopSessionId: id, prompt: 'describe', vision });
        await tick();
        expect(status(id).phase).toBe('completed');
    };
    confirm.mockResolvedValueOnce('session').mockResolvedValueOnce(true).mockResolvedValueOnce('session');
    await send(false);
    await send(false);
    await send(true);
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(confirm.mock.calls[1][0].detail).toContain('full-screen images');
    await send(true);
    await send(true);
    await send(false);
    expect(confirm).toHaveBeenCalledTimes(3);
    expect(run.mock.calls.map(([c]) => c.vision)).toEqual([false, false, true, true, true, false]);
    host.close();
});

test('a lost target revokes session approval and a fresh request asks again', async () => {
    const { host, open, confirm, turn } = connectedSession();
    const id = open('Terminal');
    confirm.mockResolvedValueOnce('session');
    await turn(id);
    const result = await turn(id, [['Type', { loc: [120, 60], text: 'ls' }]]);
    expect(result.code).toBe('TARGET_CHANGED');
    expect(confirm).toHaveBeenCalledTimes(1);
    await turn(id);
    expect(confirm).toHaveBeenCalledTimes(2);
    host.close();
});

test('late session grants after cancellation cannot authorize a later request', async () => {
    const { host, open, confirm, run, send } = endpoint();
    const id = open('Terminal');
    let release;
    confirm.mockImplementationOnce(
        () =>
            new Promise((resolve) => {
                release = resolve;
            }),
    );
    send(id, 'first');
    await tick();
    host.request({ action: 'desktop.cancel', desktopSessionId: id });
    release('session');
    await tick();
    send(id, 'second');
    await tick();
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(run).toHaveBeenCalledTimes(1);
    host.close();
});

test('an unavailable tool and an unverified location still stop the request', async () => {
    for (const [name, args, code] of [
        ['Shell', {}, 'MCP_UNAVAILABLE'],
        ['Click', { loc: [0, 0] }, 'TARGET_CHANGED'],
    ]) {
        const { call, calls, context } = await tools();
        await call('Snapshot');
        await expect(call(name, args)).rejects.toThrow(code);
        expect(context.fail).toHaveBeenCalledWith(code);
        expect(calls()).toHaveLength(1);
    }
});

test('invalid table input can be corrected without losing session approval or dispatching bad text', async () => {
    const { open, turn, confirm, connections, host } = connectedSession(JSON.stringify([localizedTerminal]));
    confirm.mockResolvedValueOnce('session');
    const id = open('Terminal');
    const loc = [120, 60];
    const result = await turn(id, [
        ['Snapshot'],
        ['Type', { loc, text: 'private\tdata\n' }],
        ['Type', { loc, text: 'corrected' }],
    ]);
    expect(result.phase).toBe('completed');
    expect(result.steps.map(s => s.label)).toContain('Rejected invalid Type arguments before execution');
    expect(JSON.stringify(result.steps)).not.toContain('private');
    const sent = connections[0].client.request.mock.calls.map(([r]) => r.params);
    expect(sent.filter(c => c.name === 'Type').map(c => c.arguments.text)).toEqual(['corrected']);
    await turn(id);
    expect(confirm).toHaveBeenCalledTimes(1);
    host.close();
});

test('a request over the tool limit reports a limit, not missing plugin access', async () => {
    const { call, context, calls } = await tools();
    for (let i = 0; i < 32; i++) await call('Snapshot');
    await expect(call('Snapshot')).rejects.toThrow('RATE_LIMITED');
    expect(context.fail).toHaveBeenCalledWith('RATE_LIMITED');
    expect(calls()).toHaveLength(32);
});

test('desktop instructions cover validation dialogs and preserve intended spreadsheet types', async () => {
    const { open, send, run, host } = endpoint();
    send(open('Microsoft Excel'), 'Fill the next row');
    await tick();
    const { prompt } = run.mock.calls[0][0];
    expect(prompt).toContain('verified dismiss button');
    expect(prompt).toContain('After dismissal inspect again');
    expect(prompt).toContain('If the same error returns');
    expect(prompt).toContain('locale-specific separators');
    expect(prompt).toContain('Never turn an intended formula into text');
    host.close();
});

test('Excel formula alert is visible to the agent and its OK coordinates expire after dismissal', async () => {
    const alert = excel
        .replaceAll(' - Active', ' - Active - dialog: "There’s a problem with this formula."')
        .replace('Copilot|(940,61)', 'OK|(392,889)');
    const { call, calls } = await tools({
        target: 'Microsoft Excel',
        responses: [alert, alert, 'dismissed', excel],
        approve: async () => 'session-approved',
    });
    const message = (await call('Snapshot')).content[0].text;
    expect(message).toContain('problem with this formula');
    expect(message).toContain('AXButton|OK');
    await call('Click', { loc: [392, 889] });
    expect((await call('Snapshot')).content[0].text).not.toContain('problem with this formula');
    await expect(call('Click', { loc: [392, 889] })).rejects.toThrow('TARGET_CHANGED');
    expect(calls().map(c => c.name)).toEqual(['Snapshot', 'Snapshot', 'Click', 'Snapshot']);
});

test('warns about the remaining budget before the hard stop', async () => {
    const { call } = await tools();
    for (let i = 0; i < 26; i++) await call('Snapshot');
    expect((await call('Snapshot')).content.at(-1).text).toContain('calls remaining: 5');
    for (let i = 0; i < 4; i++) await call('Snapshot');
    expect((await call('Snapshot')).content.at(-1).text).toContain('Make no more calls');
});

test('spreadsheet guidance distinguishes actual displayed dates from a spill formula', async () => {
    const { open, send, run, host } = endpoint();
    send(open('Microsoft Excel'), 'Заповни дати та зроби скріншот');
    await tick();
    const { prompt } = run.mock.calls[0][0];
    expect(prompt).toContain('inclusive count');
    expect(prompt).toContain('first, an interior and the last displayed values');
    expect(prompt).toContain('Never claim to have captured a screenshot');
    host.close();
});

test.each([[false, true], [true, false], [true, true]])('image evidence requires both permission %s and an actual image %s', async (vision, returned) => {
    const { call, context } = await tools({ vision, imageData: returned ? 'aW1hZ2U=' : '' });
    context.progress = jest.fn();
    const result = await call('Snapshot');
    expect(result.content.some(c => c.type === 'image')).toBe(vision && returned);
    expect(context.progress.mock.calls.some(([, label]) => label === 'Screenshot returned for inspection')).toBe(vision && returned);
    if (vision && !returned) expect(result.content.at(-1).text).toContain('No screenshot');
});

const { desktopCaptureResponse, storeDesktopCapture, clearDesktopCaptures } = require('../../src/utils/plugins/runtime/desktopCaptures.cjs');
const png = { mimeType: 'image/png', data:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aC8AAAAASUVORK5CYII=' };

test('a final screenshot is available only for the approved session and stays out of prompt history', async () => {
    const { host, open, run, status, send } = endpoint();
    const id = open('Terminal');
    run.mockImplementationOnce(async context => {
        context.capture(png);
        context.acted();
        context.capture(png);
        return 'Ready';
    });
    host.request({action:'desktop.send',desktopSessionId:id,prompt:'Take a screenshot',vision:true});
    await tick();
    const result = status(id);
    const url = result.answer.match(/static:\/\/desktop-capture\/[a-f0-9]{64}/)[0];
    expect(result.steps.at(-1).label).toEqual('Screenshot attached');
    expect(result.answer).not.toContain(png.data);
    const read = () => desktopCaptureResponse({url,method:'GET'});
    expect(read().headers.get('cache-control')).toEqual('no-store');
    expect(Buffer.from(await read().arrayBuffer()).toString('base64')).toBe(png.data);
    send(id,'What happened?');
    await tick();
    expect(run.mock.calls[1][0].prompt).not.toContain(url);
    expect(status(id).answer).not.toContain(url);
    expect(read().status).toBe(200);
    host.request({action:'desktop.close',desktopSessionId:id});
    expect(read().status).toBe(404);
    host.close();
});

test.each(['no-permission','later-action','missing-image','wrong-format'])('no misleading attachment for %s', async reason=>{
    const {host,open,run,status} = endpoint();
    const id=open('Terminal');
    run.mockImplementationOnce(async context=>{
        context.capture(reason === 'wrong-format' ? {...png,mimeType:'image/jpeg'} : png);
        if(reason === 'later-action') context.acted();
        if(reason === 'missing-image') context.capture(undefined);
        return '![Desktop screenshot](static://desktop-capture/' + 'a'.repeat(64) + ')';
    });
    host.request({action:'desktop.send',desktopSessionId:id,prompt:'Inspect',vision:reason!=='no-permission'});
    await tick();
    expect(status(id).phase).toBe('completed');
    expect(status(id).answer).not.toContain('static://desktop-capture/');
    expect(status(id).steps.map(s=>s.label)).not.toContain('Screenshot attached');
    host.close();
});

test('capture links expire on access loss or eviction and never serve arbitrary markup', ()=>{
    const owner={};
    let access=true;
    const save = ()=>storeDesktopCapture(owner,png,()=>access);
    const read = url=>desktopCaptureResponse({url,method:'GET'}).status;
    expect(storeDesktopCapture(owner,{...png,data:Buffer.from('<svg/>').toString('base64')},()=>true)).toBeUndefined();
    const first=save();
    const others=Array.from({length:32},save);
    expect(read(first)).toBe(404);
    access=false;
    expect(read(others[0])).toBe(404);
    access=true;
    expect(read(others[0])).toBe(404);
    expect(read(others[1])).toBe(200);
    clearDesktopCaptures(owner);
    expect(read(others[1])).toBe(404);
});
