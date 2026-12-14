/** @jest-environment node */
import { setImmediate as tick } from 'node:timers/promises';
import { prepareMcpBridges } from '../../src/utils/ai/mcp/mcpRuntimeBridge';
import { createTabPicker } from '../../src/utils/plugins/runtime/pluginTabPicker';
import { openBrowserTools } from '../../src/utils/plugins/runtime/pluginBrowserTools';

const url = 'https://example.org/hidden?secret=private';
const snapshot = (href = url) => ({
    content: [
        {
            type: 'text',
            text: ['### Page', '- Page URL: ' + href, '### Snapshot', '```yaml', '- main [ref=e1]', '```'].join('\n'),
        },
    ],
});
const choose = { action: 'choose', assistantId: 'cli', access: 'inspect' };
const selected = { assistant: { id: 'cli', modes: ['inspect'] }, fingerprint: 'v1', server: {} };
function fixture(options = {}) {
    const close = jest.fn(async () => {});
    const request = jest.fn(async () => snapshot());
    const connect = jest.fn(async () => ({ close, client: { request } }));
    const picker = createTabPicker({
        authorize: () => true,
        inventory: () => [selected],
        confirm: async () => true,
        connect,
        ...options,
    });
    return { picker, close, request, connect, status: () => picker.request({ action: 'status' }) };
}
test('user selection returns only origin, keeps one connection, and releases on close', async () => {
    const { picker, close, status, connect } = fixture();
    expect(picker.request(choose).phase).toBe('awaiting-approval');
    await tick();
    expect(status()).toEqual({ phase: 'selected', origin: 'https://example.org' });
    const tab = picker.borrow(selected, 'inspect');
    expect(tab.origin).toBe('https://example.org');
    expect(picker.borrow(selected, 'inspect').client).toBe(tab.client);
    expect(connect).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();
    picker.close();
    picker.close();
    expect(tab.signal.aborted).toBe(true);
    expect(close).toHaveBeenCalledTimes(1);
});
test('Playwright revision headers work for both selection and subsequent inspection', async () => {
    const { picker, status, request } = fixture();
    const revision = (id) => {
        const result = snapshot();
        result.content[0].text = result.content[0].text.replace('### Snapshot', '### Snapshot r' + id);
        return result;
    };
    request.mockResolvedValueOnce(revision(1)).mockResolvedValueOnce(revision(27));
    const signal = new AbortController().signal;
    const inspected = jest.fn();
    try {
        picker.request(choose);
        await tick();
        expect(status()).toEqual({ phase: 'selected', origin: 'https://example.org' });
        const tools = await openBrowserTools({}, {
            pickedTab: picker.borrow(selected, 'inspect'), signal, access: 'inspect',
            check: jest.fn(), progress: jest.fn(), snapshot: inspected, fail: jest.fn(),
        });
        const result = await tools.client.request({ method: 'tools/call', params: { name: 'browser_snapshot' } }, null, { signal });
        expect(JSON.parse(result.content[0].text)).toEqual({
            origin: 'https://example.org', elements: [{ role: 'main', depth: 0 }],
        });
        expect(inspected).toHaveBeenCalledTimes(1);
        await tools.close();
    } finally {
        picker.close();
    }
});

test('idle time, successful requests and cancellation all keep the same connection', async () => {
    jest.useFakeTimers();
    const { picker, status, request, close, connect } = fixture();
    try {
        picker.request(choose);
        await tick();
        jest.advanceTimersByTime(60 * 60 * 1000);
        expect(status().phase).toBe('selected');
        expect(request).toHaveBeenCalledTimes(1);
        for (let i = 0; i < 3; i++) {
            const tab = picker.borrow(selected, 'inspect');
            const abort = new AbortController();
            const ctx = {
                pickedTab: tab,
                signal: abort.signal,
                access: 'inspect',
                check: jest.fn(),
                snapshot: jest.fn(),
                progress: jest.fn(),
                fail: jest.fn(),
            };
            const tools = await openBrowserTools({}, ctx);
            await tools.client.request({ method: 'tools/call', params: { name: 'browser_snapshot' } }, null, {
                signal: abort.signal,
            });
            expect(ctx.snapshot).toHaveBeenCalledTimes(1);
            if (i === 1) abort.abort();
            await tools.close();
            expect(close).not.toHaveBeenCalled();
        }
        expect(connect).toHaveBeenCalledTimes(1);
        expect(request).toHaveBeenCalledTimes(4);
        picker.request({ action: 'clear' });
        expect(close).toHaveBeenCalledTimes(1);
    } finally {
        picker.close();
        jest.useRealTimers();
    }
});
test('an unapproved connection never starts', async () => {
    const { picker, status, connect } = fixture({ confirm: async () => false });
    picker.request(choose);
    await tick();
    expect(status().code).toBe('APPROVAL_DENIED');
    expect(connect).not.toHaveBeenCalled();
});
test('cross-origin reads are blocked and a same-origin draft can be retried without losing the tab', async () => {
    const { picker, request, close } = fixture();
    picker.request(choose);
    await tick();
    const tab = picker.borrow(selected, 'inspect');
    const signal = new AbortController().signal;
    const ctx = {
        pickedTab: tab,
        access: 'inspect',
        signal,
        check: jest.fn(),
        snapshot: jest.fn(),
        progress: jest.fn(),
        fail: jest.fn(),
    };
    const tools = await openBrowserTools({}, ctx);
    request.mockResolvedValueOnce(snapshot('https://different.org/'));
    await expect(
        tools.client.request({ method: 'tools/call', params: { name: 'browser_snapshot' } }, null, { signal }),
    ).rejects.toThrow('TAB_CLOSED');
    expect(ctx.snapshot).not.toHaveBeenCalled();
    await tools.close();
    expect(close).not.toHaveBeenCalled();
    const next = await openBrowserTools({}, { ...ctx, pickedTab: picker.borrow(selected, 'inspect') });
    for (const href of [
        'https://example.org/app',
        'https://example.org/app?state=private',
        'https://example.org/app#events',
    ]) {
        request.mockResolvedValueOnce(snapshot(href));
        const result = await next.client.request({ method: 'tools/call', params: { name: 'browser_snapshot' } }, null, {
            signal,
        });
        expect(JSON.stringify(result)).not.toMatch(/private|#events/);
    }
    expect(ctx.snapshot).toHaveBeenCalledTimes(3);
    await next.close();
    picker.close();
    expect(close).toHaveBeenCalledTimes(1);
});
test('revoked grants, transport loss and cancellation close pending connections', async () => {
    let granted = true;
    const a = fixture({ authorize: () => granted });
    a.picker.request(choose);
    await tick();
    granted = false;
    expect(a.status().code).toBe('ACCESS_DENIED');
    expect(a.close).toHaveBeenCalledTimes(1);
    const b = fixture();
    b.picker.request(choose);
    await tick();
    b.picker.borrow(selected, 'inspect').client.onclose();
    expect(b.status().code).toBe('TAB_CLOSED');
    expect(b.close).toHaveBeenCalledTimes(1);
    expect(() => b.picker.borrow(selected, 'inspect')).toThrow('TAB_CLOSED');
    const c = fixture();
    c.picker.request(choose);
    await tick();
    c.picker.request({ action: 'clear' });
    expect(c.close).toHaveBeenCalledTimes(1);
});
test('cannot reuse a tab with another assistant or broader permissions', async () => {
    const { picker, close } = fixture();
    picker.request(choose);
    await tick();
    expect(() => picker.borrow(selected, 'interact')).toThrow('TAB_CLOSED');
    expect(close).not.toHaveBeenCalled();
    picker.close();
    expect(close).toHaveBeenCalledTimes(1);
});

(process.env.FDO_TEST_CHROME === '1' ? test : test.skip)(
    'two separate MCP request bridges reuse one actual Chrome session',
    async () => {
        const selection = {
            ...selected,
            server: {
                transport: 'stdio',
                command: process.execPath,
                args: [require.resolve('../e2e/fixtures/userscript-playwright.cjs'), '--extension'],
            },
        };
        const confirm = jest.fn(async () => true);
        const picker = createTabPicker({ authorize: () => true, inventory: () => [selection], confirm });
        try {
            picker.request(choose);
            const deadline = Date.now() + 20000;
            while (Date.now() < deadline && picker.request({ action: 'status' }).phase.startsWith('awaiting-')) {
                await new Promise((resolve) => setTimeout(resolve, 100));
            }
            expect(picker.request({ action: 'status' })).toEqual({ phase: 'selected', origin: 'https://example.org' });
            const tab = picker.borrow(selection, 'inspect');
            for (let i = 0; i < 2; i++) {
                const ctx = {
                    access: 'inspect',
                    pickedTab: picker.borrow(selection, 'inspect'),
                    signal: new AbortController().signal,
                    check: jest.fn(),
                    progress: jest.fn(),
                    snapshot: jest.fn(),
                    fail: jest.fn(),
                };
                expect(ctx.pickedTab.client).toBe(tab.client);
                const bridge = await prepareMcpBridges([{ id: 'selected_tab', enabledTools: ['browser_snapshot'] }], {
                    connect: () => openBrowserTools(selection.server, ctx),
                });
                try {
                    const { url, bearerToken } = bridge.servers[0];
                    const result = await fetch(url, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + bearerToken },
                        body: JSON.stringify({
                            jsonrpc: '2.0',
                            id: i + 1,
                            method: 'tools/call',
                            params: { name: 'browser_snapshot', arguments: {} },
                        }),
                    });
                    const response = await result.json();
                    expect(response.result.content[0].text).toContain('Expand');
                    expect(response.result.content[0].text).not.toContain('fixture-only');
                    expect(ctx.snapshot).toHaveBeenCalledTimes(1);
                } finally {
                    await bridge.close();
                }
                expect(tab.signal.aborted).toBe(false);
            }
            expect(confirm).toHaveBeenCalledTimes(1);
            picker.request({ action: 'clear' });
            expect(tab.signal.aborted).toBe(true);
        } finally {
            picker.close();
        }
    },
    40000,
);

test.each([
    ['### Error\nError: Playwright Extension not found in "/private/path/Profile 2"', 'EXTENSION_MISSING'],
    ['### Error\nPlaywright extension did not connect within 30s', 'EXTENSION_TIMEOUT'],
    ['### Error\nInvalid token provided', 'EXTENSION_FAILED'],
    ['### Error\nConnection refused by user', 'APPROVAL_DENIED'],
    ['### Open tabs\nprivate pages', 'MULTIPLE_TABS'],
])('maps picker failures to safe status codes without forwarding diagnostics (%s)', async (text, code) => {
    const onExtensionError = jest.fn();
    const {picker, request, status, close} = fixture({
        inventory: () => [{...selected, server:{chromeProfile:'Profile 2'}}], onExtensionError,
    });
    request.mockResolvedValueOnce({isError:text.startsWith('### Error'), content:[{type:'text',text}]});
    picker.request(choose);
    await tick();
    expect(status()).toEqual({phase:'failed',code});
    expect(close).toHaveBeenCalledTimes(1);
    if (['EXTENSION_MISSING','EXTENSION_TIMEOUT'].includes(code)) {
        expect(onExtensionError).toHaveBeenCalledWith(code, 'Profile 2', 'Google Chrome');
    } else expect(onExtensionError).not.toHaveBeenCalled();
});
