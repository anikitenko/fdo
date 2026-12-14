/** @jest-environment node */
import { setImmediate as tick } from 'node:timers/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { PluginRegistry, launchAIBrowserSession, listAIBrowserEngines } from '@anikitenko/fdo-sdk';
import { createBrowserSessions } from '../../src/utils/plugins/runtime/pluginBrowserSessions';
import { createPluginAiEndpoint } from '../../src/utils/plugins/runtime/pluginAiOperations';
import { engineAvailability, openIsolatedBrowser, targetPage } from '../../src/utils/plugins/runtime/isolatedBrowser';
import { openBrowserTools } from '../../src/utils/plugins/runtime/pluginBrowserTools';
import { applyCapabilityToggle } from '../../src/utils/plugins/security/pluginCapabilitySelection';

const launch = 'system.ai.browser.launch';
const grants = ['system.ai', 'system.ai.request', 'system.ai.browser.inspect', launch];
const options = { assistantId: 'codex', engine: 'webkit' };
const target = 'https://example.org/path?private=value';
function fixture(overrides = {}) {
    let granted = [...grants];
    const selection = {
        assistant: { id: 'codex', provider: 'codex-cli', purpose: 'coding', modes: ['text'] },
        fingerprint: 'one',
    };
    const open = jest.fn(async ({ signal, target }) => ({ origin: target.origin, signal }));
    const approve = jest.fn(async () => target);
    const run = jest.fn(async (context) => {
        context.snapshot();
        return 'inert source';
    });
    const endpoint = createPluginAiEndpoint({
        inventory: () => [selection],
        current: () => true,
        grants: () => granted,
        declared: () => grants,
        run,
        createBrowsers: (config) =>
            createBrowserSessions({ ...config, availability: () => 'available', approve, open, ...overrides }),
    });
    PluginRegistry.configureCapabilities({ granted: grants });
    PluginRegistry.configureAIOperations({ requestV1: async (request) => endpoint.request(request) });
    return {
        endpoint,
        selection,
        run,
        open,
        approve,
        revoke: () => {
            granted = granted.filter((x) => x !== launch);
        },
    };
}

afterEach(() => PluginRegistry.configureAIOperations(null));

test('launch and interaction are independent grants with common inspection prerequisites', () => {
    const toggle = (current, capability, checked) =>
        applyCapabilityToggle(current, { capability, checked, baseCapability: 'system.ai' });
    expect(toggle([], launch, true).sort()).toEqual([...grants].sort());
    const both = toggle(grants, 'system.ai.browser.interact', true);
    expect(toggle(both, 'system.ai.browser.interact', false)).toContain(launch);
    expect(toggle(both, launch, false)).toContain('system.ai.browser.interact');
    expect(toggle(both, 'system.ai.browser.inspect', false)).not.toContain(launch);
});

test.each(['linux', 'darwin', 'win32'])('probe either engine without launching on %s', (platform) => {
    for (const name of ['firefox', 'webkit']) {
        expect(engineAvailability(name, platform, () => true)).toBe('available');
        expect(engineAvailability(name, platform, () => false)).toBe('not-installed');
    }
    expect(engineAvailability('safari', platform)).toBe('unsupported-platform');
});
test.each([
    'file:///tmp/file',
    'http://user:pass@localhost/',
    'javascript:alert(1)',
    'data:,hello',
    'https://',
    'https://x/ a',
])('rejects unsafe destinations %#', (value) => {
    expect(targetPage(value)).toBeNull();
});

test('SDK 1.14.0 can use a managed-only assistant with no extension and no fallback', async () => {
    const { endpoint, open, run, revoke } = fixture();
    try {
        expect(await listAIBrowserEngines('codex')).toEqual([
            { engine: 'firefox', status: 'available' },
            { engine: 'webkit', status: 'available' },
        ]);
        const browser = await launchAIBrowserSession(options);
        expect(open).not.toHaveBeenCalled();
        expect((await browser.status()).phase).toBe('awaiting-approval');
        await tick();
        const ready = await browser.status();
        expect(ready).toMatchObject({ phase: 'ready', origin: 'https://example.org' });
        expect(JSON.stringify(ready)).not.toContain('private');
        const op = await browser.start('generate');
        await tick();
        expect(await op.status()).toMatchObject({
            phase: 'completed',
            snapshots: 1,
            browserSessionId: browser.browserSessionId,
        });
        expect(run.mock.calls[0][0].pickedTab.origin).toBe(ready.origin);
        const request = {
            action: 'browser.start',
            browserSessionId: browser.browserSessionId,
            assistantId: 'codex',
            operationId: 'second',
            access: 'inspect',
            prompt: 'x',
        };
        expect(endpoint.request({ ...request, browserSessionId: 'wrong' }).code).toBe('BROWSER_CLOSED');
        expect(endpoint.request({ ...request, access: 'interact' }).code).toBe('ACCESS_DENIED');
        revoke();
        await expect(browser.status()).rejects.toMatchObject({ code: 'ACCESS_DENIED' });
        expect(open.mock.calls[0][0].signal.aborted).toBe(true);
        await browser.disconnect();
    } finally {
        endpoint.close();
    }
});

test('cancel pending approval and ignore late consent', async () => {
    let resolve;
    const { endpoint, open } = fixture({
        approve: () =>
            new Promise((done) => {
                resolve = done;
            }),
    });
    try {
        const session = await launchAIBrowserSession(options);
        await tick();
        await session.disconnect();
        resolve(target);
        await tick();
        expect(open).not.toHaveBeenCalled();
    } finally {
        endpoint.close();
    }
});

test('missing binary, spoofed approval and unsupported assistants never open a browser', async () => {
    const { endpoint, approve, selection } = fixture({ availability: () => 'not-installed' });
    try {
        await expect(launchAIBrowserSession(options)).rejects.toMatchObject({ code: 'BROWSER_UNAVAILABLE' });
        const request = { action: 'browser.launch', ...options, access: 'inspect', browserSessionId: 's' };
        expect(endpoint.request({ ...request, url: target }).code).toBe('INVALID_REQUEST');
        selection.assistant.provider = 'openai';
        expect((await listAIBrowserEngines('codex'))[0].status).toBe('assistant-unsupported');
        expect(approve).not.toHaveBeenCalled();
    } finally {
        endpoint.close();
    }
});

test.each([null, 'file:///tmp/example'])('reject denial and invalid destinations %#', async (value) => {
    const { endpoint, open } = fixture({ approve: async () => value });
    try {
        const session = await launchAIBrowserSession(options);
        await tick();
        expect((await session.status()).code).toBe(value ? 'NAVIGATION_FAILED' : 'APPROVAL_DENIED');
        expect(open).not.toHaveBeenCalled();
    } finally {
        endpoint.close();
    }
});

test('worker shutdown and stale assistants release the session', async () => {
    for (const stale of [true, false]) {
        const { endpoint, selection, open } = fixture();
        const session = await launchAIBrowserSession(options);
        await tick();
        if (stale) {
            selection.fingerprint = 'changed';
            await expect(session.status()).rejects.toMatchObject({ code: 'ASSISTANT_STALE' });
        }
        endpoint.close();
        expect(open.mock.calls[0][0].signal.aborted).toBe(true);
    }
});

test('preview uses only a matching active inspection and closes with that session', async () => {
    const { endpoint } = fixture({
        open: async ({ signal, target }) => ({ origin: target.origin, signal, testTarget: () => target.href }),
    });
    const browser = await launchAIBrowserSession(options);
    const args = { assistantId: 'codex', origin: 'https://example.org', engines: ['webkit'] };
    try {
        expect(() => endpoint.testTarget(args)).toThrow();
        await tick();
        const bound = endpoint.testTarget(args);
        expect(bound.href).toBe(target);
        for (const mismatch of [{ assistantId: 'other' }, { origin: 'https://other.org' }, { engines: ['firefox'] }])
            expect(() => endpoint.testTarget({ ...args, ...mismatch })).toThrow();
        await browser.disconnect();
        expect(bound.signal.aborted).toBe(true);
        expect(() => endpoint.testTarget(args)).toThrow();
    } finally {
        endpoint.close();
    }
});

test.each([
    ['replaced', 'TAB_CLOSED'],
    ['detached', 'TAB_CLOSED'],
    ['denied', 'APPROVAL_DENIED'],
    ['cancelled', 'CANCELLED'],
])('isolated click releases its original handle when %s during approval', async (change, code) => {
    const original = { isConnected: true, click: jest.fn(), dispose: jest.fn(async () => {}) };
    const replacement = { ...original, click: jest.fn(), dispose: jest.fn(async () => {}) };
    let matches = [original];
    const url = new URL(target);
    const page = {
        once: jest.fn(),
        on: jest.fn(),
        goto: jest.fn(),
        isClosed: () => false,
        url: () => url.href,
        // Even a fresh accessibility snapshot can have exactly the same generated reference.
        locator: () => ({ ariaSnapshot: async () => '- button "Expand"' }),
        evaluate: async () => Array(16).fill(0),
        getByRole: () => ({
            count: async () => matches.length,
            elementHandle: async () => matches[0],
            evaluateAll: async (fn, handle) => fn(matches, handle),
        }),
    };
    const launch = jest.spyOn(require('playwright-core').webkit, 'launch').mockResolvedValue({
        once: jest.fn(),
        close: async () => {},
        newContext: async () => ({ newPage: async () => page, on: jest.fn(), route: jest.fn() }),
    });
    const operation = new AbortController();
    let tab, tools;
    try {
        tab = await openIsolatedBrowser({ engine: 'webkit', target: url, signal: new AbortController().signal });
        const confirm = jest.fn(async () => {
            if (change === 'replaced') matches = [replacement];
            if (change === 'detached') original.isConnected = false;
            if (change === 'cancelled') operation.abort();
            return change !== 'denied';
        });
        tools = await openBrowserTools(null, {
            pickedTab: tab,
            access: 'interact',
            signal: operation.signal,
            confirm,
            progress: jest.fn(),
            check: jest.fn(),
            snapshot: jest.fn(),
            fail: jest.fn(),
        });
        const call = (name, args = {}) =>
            tools.client.request({ method: 'tools/call', params: { name, arguments: args } }, null, {
                signal: operation.signal,
            });
        await call('browser_snapshot');
        await expect(call('browser_click', { ref: 'e1' })).rejects.toThrow(code);
        expect(confirm).toHaveBeenCalledTimes(1);
        expect(original.click).not.toHaveBeenCalled();
        expect(replacement.click).not.toHaveBeenCalled();
        expect(original.dispose).toHaveBeenCalledTimes(1);
    } finally {
        launch.mockRestore();
        await tools?.close();
        await tab?.close();
    }
});

const live = process.env.FDO_TEST_MANAGED_BROWSERS === '1' ? test : test.skip;
live.each(['firefox', 'webkit'])(
    'real %s runs in a clean profile and closes on origin change',
    async (engine) => {
        const server = createServer((req, res) => {
            res.setHeader('Content-Type', 'text/html');
            res.end(`<main><button onclick="location.hash='ok'">Expand</button>
            <button onclick="location.href='http://localhost:${server.address().port}/other'">Leave</button>
            <input value="private"><script>
                if (localStorage.seen) document.querySelector('button').textContent='Reused';
                localStorage.seen='yes';
            </script></main>`);
        });
        server.listen(0, '127.0.0.1');
        await once(server, 'listening');
        const url = new URL('http://127.0.0.1:' + server.address().port + '/page?private=yes');
        try {
            for (const interactive of [false, true]) {
                const lifetime = new AbortController();
                const end = jest.fn((code) => lifetime.abort(code));
                const launcher = jest.spyOn(require('playwright-core')[engine], 'launch');
                let tab;
                try {
                    tab = await openIsolatedBrowser({ engine, signal: lifetime.signal, target: url, end }, true);
                    const signal = new AbortController().signal;
                    const confirm = jest.fn(async () => true);
                    const tools = await openBrowserTools(null, {
                        pickedTab: tab,
                        access: interactive ? 'interact' : 'inspect',
                        signal,
                        progress: jest.fn(),
                        check: jest.fn(),
                        snapshot: jest.fn(),
                        fail: jest.fn(),
                        confirm,
                    });
                    const call = (name, args = {}) =>
                        tools.client.request({ method: 'tools/call', params: { name, arguments: args } }, null, {
                            signal,
                        });
                    const data = (await call('browser_snapshot')).content[0].text;
                    expect(data).not.toContain('private');
                    expect(JSON.parse(data).pageSignals).toMatchObject({ titleLength: 0, images: 0, links: 0 });
                    const buttons = JSON.parse(data).elements.filter((item) => item.role === 'button');
                    expect(buttons.map((item) => item.label)).toEqual(['Expand', 'Leave']);
                    if (interactive) {
                        await call('browser_click', { ref: buttons[0].ref });
                        expect((await tab.read()).url).toContain('#ok');
                        const browser = await launcher.mock.results[0].value;
                        const page = browser.contexts()[0].pages()[0];
                        confirm.mockImplementationOnce(async () => {
                            await page.evaluate(() => {
                                const original = document.querySelector('button');
                                const clone = original.cloneNode(true);
                                clone.onclick = () => (location.hash = 'replacement');
                                original.replaceWith(clone);
                            });
                            return true;
                        });
                        await expect(call('browser_click', { ref: buttons[0].ref })).rejects.toThrow('TAB_CLOSED');
                        expect(page.url()).toBe(url.href + '#ok');
                        await call('browser_click', { ref: buttons[1].ref }).catch(() => {});
                        expect(confirm).toHaveBeenCalledTimes(3);
                        expect(end).toHaveBeenCalledWith('ORIGIN_CHANGED');
                    } else {
                        await expect(call('browser_click', { ref: buttons[0].ref })).rejects.toThrow('ACCESS_DENIED');
                        expect(confirm).not.toHaveBeenCalled();
                    }
                    await tools.close();
                } finally {
                    launcher.mockRestore();
                    lifetime.abort();
                    await tab?.close();
                }
            }
        } finally {
            server.closeAllConnections();
            server.close();
        }
    },
    60000,
);
