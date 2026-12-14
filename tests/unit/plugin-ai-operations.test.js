/** @jest-environment node */
import { setImmediate as tick } from 'node:timers/promises';
import { PluginRegistry, startAIOperation, listAIAssistants } from '@anikitenko/fdo-sdk';
import { createPluginAiEndpoint } from '../../src/utils/plugins/runtime/pluginAiOperations';
import { openBrowserTools, parseTabSnapshot } from '../../src/utils/plugins/runtime/pluginBrowserTools';
import { applyCapabilityToggle } from '../../src/utils/plugins/security/pluginCapabilitySelection';

const grants = [
    'system.ai',
    'system.ai.request',
    'system.ai.assistants.list',
    'system.ai.browser.inspect',
    'system.ai.browser.interact',
];
const assistant = {
    id: 'selected',
    name: 'Tester',
    model: 'test',
    provider: 'codex-cli',
    purpose: 'coding',
    default: true,
    modes: ['text', 'inspect', 'interact'],
};
const start = {
    action: 'start',
    operationId: 'id',
    assistantId: 'selected',
    prompt: 'Make a button',
    access: 'inspect',
};
const status = { action: 'status', operationId: 'id' };
const cancel = { ...status, action: 'cancel' };
const endpoints = [];
function fixture(options = {}) {
    const context = {
        current: () => true,
        grants: () => grants,
        declared: () => grants,
        inventory: () => [{ assistant, fingerprint: 'initial', secret: 'private' }],
        run: jest.fn(async ({ snapshot }) => {
            snapshot();
            return 'result';
        }),
        ...options,
    };
    const endpoint = createPluginAiEndpoint(context);
    endpoints.push(endpoint);
    return { ...endpoint, run: context.run };
}
afterEach(() => {
    endpoints.splice(0).forEach((e) => e.close());
    PluginRegistry.configureAIOperations(null);
    PluginRegistry.configureCapabilities({ granted: [] });
});
test('SDK 1.13.0 discovery, receipt and verified completion across a bound endpoint', async () => {
    const endpoint = fixture();
    PluginRegistry.configureCapabilities({ granted: grants });
    PluginRegistry.configureAIOperations({ requestV1: async (req) => endpoint.request(req) });
    expect(await listAIAssistants()).toEqual([assistant]);
    const operation = await startAIOperation({ assistantId: 'selected', access: 'inspect', prompt: start.prompt });
    expect((await operation.status()).phase).toBe('queued');
    await tick();
    expect(await operation.status()).toMatchObject({ phase: 'completed', text: 'result', snapshots: 1 });
});
test('AI grants are explicit and dependent grants are removed on deselection', () => {
    const toggle = (current, capability, checked) =>
        applyCapabilityToggle(current, { capability, checked, baseCapability: 'system.ai' });
    expect(toggle(['system.ai'], 'system.ai.request', true)).toEqual(['system.ai', 'system.ai.request']);
    const interactive = toggle([], 'system.ai.browser.interact', true);
    expect(interactive.sort()).toEqual(grants.filter((g) => !g.endsWith('list')).sort());
    expect(toggle(grants, 'system.ai', false)).toEqual([]);
    expect(toggle(interactive, 'system.ai.request', false)).toEqual(['system.ai']);
    expect(toggle(interactive, 'system.ai.browser.inspect', false)).not.toContain('system.ai.browser.interact');
});
test.each(['declared', 'grants'])('%s must include every access prerequisite', (dimension) => {
    for (const grant of grants) {
        const { request, run } = fixture({ [dimension]: () => grants.filter((id) => id !== grant) });
        expect(request(grant.endsWith('list') ? { action: 'list' } : { ...start, access: 'interact' }).code).toBe(
            'ACCESS_DENIED',
        );
        expect(run).not.toHaveBeenCalled();
    }
});
test('a stale assistant never falls back and a plugin cannot choose tool arguments', () => {
    const { request } = fixture();
    expect(request({ ...start, assistantId: 'removed' }).code).toBe('ASSISTANT_STALE');
    expect(request({ ...start, approved: true }).code).toBe('INVALID_REQUEST');
    expect(request({ ...start, args: [] }).code).toBe('INVALID_REQUEST');
    expect(request({ ...start, prompt: ' ' }).code).toBe('INVALID_REQUEST');
    expect(request({ ...start, access: 'arbitrary' }).code).toBe('INVALID_REQUEST');
    expect(fixture({ inventory: () => [{ assistant: { ...assistant, modes: ['text'] } }] }).request(start).code).toBe(
        'MCP_UNAVAILABLE',
    );
});
test('single flight, duplicate IDs, cancellation and worker isolation', async () => {
    const { request, run } = fixture();
    expect(request(start).ok).toBe(true);
    expect(request(start).code).toBe('INVALID_REQUEST');
    expect(request({ ...start, operationId: 'two' }).code).toBe('RATE_LIMITED');
    expect(fixture().request(status).code).toBe('OPERATION_NOT_FOUND');
    expect(request(cancel).ok).toBe(true);
    expect(request(cancel).ok).toBe(true);
    await tick();
    expect(run).not.toHaveBeenCalled();
    expect(request(status).phase).toBe('cancelled');
});
test('a provider answer without a successful snapshot is never released', async () => {
    const { request } = fixture({ run: async () => 'private result' });
    request(start);
    await tick();
    expect(request(status)).toMatchObject({ phase: 'failed', code: 'INSPECTION_FAILED' });
    expect(request(status)).not.toHaveProperty('text');
});
test('late results cannot escape revocation or an assistant change', async () => {
    let permitted = true,
        fingerprint = 'initial';
    const { request } = fixture({
        grants: () => (permitted ? grants : []),
        inventory: () => [{ assistant, fingerprint }],
    });
    request(start);
    await tick();
    fingerprint = 'changed';
    expect(request(status)).toEqual({ ok: false, code: 'ASSISTANT_STALE' });
    permitted = false;
    expect(request(status)).toEqual({ ok: false, code: 'ACCESS_DENIED' });
    expect(request(cancel).ok).toBe(true);
});
test('worker loss and timeout abort the provider without passing raw errors to a plugin', async () => {
    const run = jest.fn(
        ({ signal }) => new Promise((resolve) => signal.addEventListener('abort', () => resolve('late'))),
    );
    const a = fixture({ run }),
        b = fixture({ run, timeoutMs: 20 });
    a.request(start);
    b.request(start);
    await tick();
    a.close();
    expect(a.request(status).code).toBe('HOST_UNAVAILABLE');
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(b.request(status)).toMatchObject({ phase: 'failed', code: 'TIMEOUT' });
    expect(run.mock.calls.every(([ctx]) => ctx.signal.aborted)).toBe(true);
    const c = fixture({
        run: async () => {
            throw Error('private');
        },
    });
    c.request(start);
    await tick();
    expect(JSON.stringify(c.request(status))).not.toContain('private');
});
const page = (url = 'https://example.org/?secret=private', label = 'Expand') => ({
    content: [
        {
            type: 'text',
            text: [
                '### Page',
                '- Page URL: ' + url,
                '- Page Title: private',
                '### Snapshot',
                '```yaml',
                '- main [ref=e1]:',
                '  - textbox "Password" [ref=e2]: private',
                '  - button "' + label + '" [ref=e3]',
                '  - text: private',
                '  - link "private@example.org" [ref=e4]',
                '```',
                '### Events',
                'private',
            ].join('\n'),
        },
    ],
});
async function browser(access = 'inspect', approve = true) {
    const controller = new AbortController();
    const context = {
        access,
        signal: controller.signal,
        check: jest.fn(),
        progress: jest.fn(),
        snapshot: jest.fn(),
        confirm: jest.fn(async () => approve),
        fail: jest.fn(),
    };
    const invoke = jest.fn(async () => page());
    const connection = { client: { request: invoke }, close: jest.fn() };
    const tools = await openBrowserTools({}, context, async () => connection);
    const call = (name, args = {}) =>
        tools.client.request({ method: 'tools/call', params: { name, arguments: args } }, null, {
            signal: controller.signal,
        });
    return { context, invoke, tools, call, controller, connection };
}
test('snapshot revisions must be numeric and cannot disambiguate multiple snapshots', () => {
    const text = page().content[0].text;
    const body = text.slice(text.indexOf('### Snapshot'));
    for (const bad of [
        text.replace('### Snapshot', '### Snapshot rX'),
        text.replace('### Snapshot', '### Snapshot changes since r1'),
        text + '\n' + body.replace('### Snapshot', '### Snapshot r2'),
    ]) {
        expect(() => parseTabSnapshot({ content: [{ text: bad }] })).toThrow('INSPECTION_FAILED');
    }
});

test('browser proxy exposes a minimal snapshot and rejects multi-tab and non-web pages', async () => {
    const { call, tools, context, controller, connection } = await browser();
    expect((await tools.client.listTools()).tools.map((t) => t.name)).toEqual(['browser_snapshot']);
    const reply = await call('browser_snapshot');
    expect(JSON.stringify(reply)).not.toMatch(/private|Password|secret/);
    expect(JSON.stringify(reply)).toContain('Expand');
    expect(context.snapshot).toHaveBeenCalledTimes(1);
    for (const result of [
        page('file:///private'),
        page('https://user:pass@example.org'),
        { isError: true },
        { content: [{ text: '### Open tabs\n' + page().content[0].text }] },
    ]) {
        expect(() => parseTabSnapshot(result)).toThrow();
    }
    controller.abort();
    await tools.close();
    expect(connection.close).toHaveBeenCalledTimes(1);
});
test.each([
    ['browser_evaluate', {}],
    ['browser_click', { ref: 'e3' }],
    ['browser_snapshot', { filename: '/tmp/test' }],
    ['browser_tabs', {}],
])('read-only mode rejects %s with unapproved parameters', async (name, args) => {
    const { call, invoke } = await browser();
    await expect(call(name, args)).rejects.toThrow('ACCESS_DENIED');
    expect(invoke).not.toHaveBeenCalled();
});
test('each click needs consent and a matching fresh target', async () => {
    const { call, invoke, context } = await browser('interact');
    await call('browser_snapshot');
    await call('browser_click', { ref: 'e3' });
    expect(context.confirm).toHaveBeenCalledWith({ origin: 'https://example.org', label: 'Expand' });
    expect(invoke.mock.calls.map(([v]) => v.params.name)).toEqual([
        'browser_snapshot',
        'browser_snapshot',
        'browser_click',
        'browser_snapshot',
    ]);
    invoke.mockResolvedValueOnce(page('https://other.org'));
    await expect(call('browser_click', { ref: 'e3' })).rejects.toThrow('TAB_CLOSED');
    expect(context.confirm).toHaveBeenCalledTimes(2);
    expect(invoke.mock.calls.filter(([v]) => v.params.name === 'browser_click')).toHaveLength(1);
});
test('declined clicks never execute', async () => {
    const { call, invoke } = await browser('interact', false);
    await call('browser_snapshot');
    await expect(call('browser_click', { ref: 'e3' })).rejects.toThrow('APPROVAL_DENIED');
    expect(invoke).toHaveBeenCalledTimes(1);
});

(process.env.FDO_TEST_CHROME === '1' ? test : test.skip)(
    'Playwright MCP projects a disposable Chrome tab and verifies an approved target',
    async () => {
        const controller = new AbortController();
        const context = {
            access: 'interact',
            signal: controller.signal,
            check: jest.fn(),
            progress: jest.fn(),
            snapshot: jest.fn(),
            confirm: jest.fn(async () => true),
            fail: jest.fn(),
        };
        const tools = await openBrowserTools(
            {
                transport: 'stdio',
                command: process.execPath,
                args: [require.resolve('../e2e/fixtures/userscript-playwright.cjs'), '--extension'],
            },
            context,
        );
        const call = (name, args = {}) =>
            tools.client.request({ method: 'tools/call', params: { name, arguments: args } }, null, {
                signal: controller.signal,
            });
        try {
            const result = await call('browser_snapshot');
            expect(JSON.stringify(result)).not.toMatch(/fixture-only|private|Sample|console-/);
            const data = JSON.parse(result.content[0].text);
            const button = data.elements.find((e) => e.role === 'button');
            expect(button.label).toBe('Expand');
            expect(data.origin).toBe('https://example.org');
            await call('browser_click', { ref: button.ref });
            expect(context.confirm).toHaveBeenCalledWith({ origin: data.origin, label: 'Expand' });
            expect(context.snapshot).toHaveBeenCalledTimes(2);
        } finally {
            await tools.close();
        }
    },
    40000,
);

test('cancelling a stuck provider frees the slot and its late reply cannot overwrite a new request', async () => {
    let release;
    const run = jest.fn(
        () =>
            new Promise((resolve) => {
                release = resolve;
            }),
    );
    const endpoint = fixture({ run });
    endpoint.request(start);
    await tick();
    const finishOld = release;
    endpoint.request(cancel);
    expect(endpoint.request({ ...start, operationId: 'second' }).ok).toBe(true);
    await tick();
    finishOld('stale');
    await tick();
    expect(endpoint.request(status).phase).toBe('cancelled');
    expect(endpoint.request({ ...start, operationId: 'third' }).code).toBe('RATE_LIMITED');
    release('next');
    await tick();
});

test('a click is refused if the same site changed paths after approval', async () => {
    const { call, invoke } = await browser('interact');
    await call('browser_snapshot');
    invoke.mockResolvedValueOnce(page('https://example.org/other'));
    await expect(call('browser_click', { ref: 'e3' })).rejects.toThrow('TAB_CLOSED');
    expect(invoke.mock.calls.every(([v]) => v.params.name === 'browser_snapshot')).toBe(true);
});
