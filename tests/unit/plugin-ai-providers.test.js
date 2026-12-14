/** @jest-environment node */
jest.mock('../../src/utils/persistence/store', () => ({ settings: { get: jest.fn() } }));
jest.mock('../../src/utils/ai/providers/aiProviderClient', () => jest.fn());
jest.mock('../../src/utils/ai/codex/codexCli', () => ({ resolveCodexCliInvocation: jest.fn() }));
jest.mock('../../src/utils/ai/testing/liveAiTestBudget', () => ({ reserveLiveAiTestRequest: jest.fn() }));
import { settings } from '../../src/utils/persistence/store';
import { pluginAiInventory, desktopInventory, runPluginAI } from '../../src/utils/plugins/runtime/pluginAiProviders';
import { resolveCodexCliInvocation } from '../../src/utils/ai/codex/codexCli';
import AiProviderClient from '../../src/utils/ai/providers/aiProviderClient';

const codex = { id: 'cli', provider: 'codex-cli', name: 'Code', model: 'model', executablePath: '/private' };
const direct = {
    id: 'direct',
    provider: 'ollama',
    name: 'Local',
    model: 'local',
    baseUrl: 'http://localhost',
    apiKey: 'private-key',
};
const server = {
    id: 'playwright',
    name: 'Tab',
    transport: 'stdio',
    command: 'npx',
    args: ['@playwright/mcp', '--extension'],
    enabled: true,
    assistantIds: ['cli'],
    enabledTools: ['browser_snapshot', 'browser_click'],
};
const inventory = (servers = [server], chat = [direct]) => {
    settings.get.mockImplementation(
        (key) => ({ 'ai.coding': [codex], 'ai.chat': chat, 'ai.codexMcpServers': servers })[key],
    );
    return pluginAiInventory();
};
test('inventory reports assistant modes without configuration or secrets and excludes ambiguous IDs', () => {
    const list = inventory().map((s) => s.assistant);
    expect(list.map((a) => a.modes)).toEqual([['text', 'inspect', 'interact'], ['text']]);
    expect(JSON.stringify(list)).not.toMatch(/private|localhost|playwright/);
    expect(inventory([], [codex])).toEqual([]);
    expect(inventory([{ ...server, enabledTools: ['browser_snapshot'] }])[0].assistant.modes).toEqual([
        'text',
        'inspect',
    ]);
});
test.each([
    [server, server],
    [{ ...server, assistantIds: [] }],
    [{ ...server, enabled: false }],
    [{ ...server, transport: 'http' }],
    [{ ...server, environment: { PLAYWRIGHT_MCP_CONFIG: 'private' } }],
    [{ ...server, args: ['--extension', '--config=private'] }],
    [{ ...server, enabledTools: ['browser_click'] }],
])('ambiguous or ineligible browser assignments are text only', (...servers) => {
    expect(inventory(servers)[0].assistant.modes).toEqual(['text']);
});
test('denial happens before launching any provider', async () => {
    await expect(
        runPluginAI({ selection: inventory()[0], access: 'inspect', progress: jest.fn(), confirm: async () => false }),
    ).rejects.toThrow('APPROVAL_DENIED');
    expect(resolveCodexCliInvocation).not.toHaveBeenCalled();
});
test('direct requests are cancellable, use the exact model and never invoke browser tooling', async () => {
    const controller = new AbortController();
    const abort = jest.fn(),
        chat = jest.fn(async () => {
            controller.abort();
            return 'ok';
        });
    AiProviderClient.mockImplementation(() => ({ chat, abort }));
    const ctx = {
        selection: inventory()[1],
        prompt: 'revise',
        signal: controller.signal,
        check: jest.fn(),
        progress: jest.fn(),
    };
    await expect(runPluginAI({ ...ctx, access: 'inspect' })).rejects.toThrow('PROVIDER_UNAVAILABLE');
    await expect(runPluginAI({ ...ctx, access: 'text' })).resolves.toBe('ok');
    expect(AiProviderClient).toHaveBeenCalledWith(
        expect.objectContaining({ model: 'local', baseUrl: direct.baseUrl, stream: false }),
    );
    expect(abort).toHaveBeenCalledTimes(1);
    expect(chat).toHaveBeenCalledWith('revise');
});

test('token-enabled Playwright remains selectable without auto-connecting Studio', () => {
    const configured = {...server, chromeProfile:'Profile 2', environment:{PLAYWRIGHT_MCP_EXTENSION_TOKEN:'private-value'}};
    const [selected] = inventory([configured]);
    expect(selected.assistant.modes).toEqual(['text','inspect','interact']);
    expect(selected.server.chromeProfile).toBe('Profile 2');
    expect(JSON.stringify(selected)).not.toContain('private-value');
    expect(configured.environment.PLAYWRIGHT_MCP_EXTENSION_TOKEN).toBe('private-value');
    expect(inventory([{...configured, chromeProfile:'Default'}])[0].fingerprint).not.toBe(selected.fingerprint);
});

test('desktop inventory keeps servers separate and excludes disabled or unrelated assignments', () => {
    const desktop = {...server, id: 'mac', enabledTools: ['App', 'Shell', 'Snapshot', 'Type']};
    inventory([server, desktop, {...desktop, id: 'other', assistantIds: ['direct']},
        {...desktop, id: 'disabled', enabled: false}, {...desktop, id: 'remote', transport: 'http'}]);
    expect(desktopInventory().map(({server, tools}) => [server.id, tools])).toEqual([
        ['mac', ['Snapshot', 'App', 'Type']],
    ]);
    expect(pluginAiInventory()[0].assistant.modes).toEqual(['text', 'inspect', 'interact']);
    const previous = desktopInventory()[0].fingerprint;
    inventory([{...desktop, enabledTools: ['Snapshot']}]);
    expect(desktopInventory()[0].fingerprint).not.toBe(previous);
});
