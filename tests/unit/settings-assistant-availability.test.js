/** @jest-environment node */
import {BrowserWindow, ipcMain} from 'electron';
import {registerSettingsHandlers} from '../../src/ipc/settings';
import {SettingsChannels} from '../../src/ipc/channels';
import {settings} from '../../src/utils/persistence/store';

jest.mock('electron', () => ({
    app: {getAppPath: () => '/app', isPackaged: false},
    ipcMain: {handle: jest.fn()}, BrowserWindow: {getAllWindows: jest.fn()},
}));
jest.mock('../../src/utils/persistence/store', () => ({settings: {get: jest.fn(), set: jest.fn()}}));
jest.mock('../../src/ipc/registryCertificates', () => ({registerRegistryCertificateHandlers: jest.fn()}));
jest.mock('../../src/ipc/aiExtensions', () => ({registerAiExtensionsHandlers: jest.fn()}));
jest.mock('../../src/utils/system/installFDOCLI', () => ({cliExecutable: () => 'fdo'}));
jest.mock('../../src/utils/system/certificateImports', () => ({}));
jest.mock('../../src/utils/system/certs', () => ({}));
jest.mock('../../src/utils/persistence/certificateStorage', () => ({}));
jest.mock('../../src/utils/desktop/NotificationCenter', () => ({}));
jest.mock('../../src/utils/ai/assistant/retiredProviders.cjs', () => ({removeRetiredProviderData: jest.fn()}));

test('removal broadcasts the current metadata, including removal of the final coding assistant', async () => {
    const send = jest.fn();
    BrowserWindow.getAllWindows.mockReturnValue([{isDestroyed: () => false, webContents: {send}}]);
    const records = {'ai.coding': [
        {id: 'a', name: 'First', default: true, provider: 'ollama'},
        {id: 'b', name: 'Second', provider: 'openai', apiKey: 'private-test-value'},
    ]};
    settings.get.mockImplementation((key, fallback) => records[key] || fallback);
    settings.set.mockImplementation((key, value) => {records[key] = value;});
    registerSettingsHandlers();
    const channels = SettingsChannels.ai_assistants;
    const remove = ipcMain.handle.mock.calls.find(([name]) => name === channels.REMOVE)[1];
    await remove({}, {purpose: 'coding', id: 'a'});
    expect(send).toHaveBeenLastCalledWith(channels.on_off.UPDATED, [
        expect.objectContaining({id: 'b', default: true, purpose: 'coding', apiKey: '', hasApiKey: true}),
    ]);
    await remove({}, {purpose: 'coding', id: 'b'});
    expect(send).toHaveBeenLastCalledWith(channels.on_off.UPDATED, []);
});

test.each(['codex-cli', 'gemini-cli'])('%s invalidates saved authorization when its executable disappears', async provider => {
    const records = {'ai.coding': [{id: 'old', provider, executablePath: '/missing/fdo-test/cli',
        codexAuth: {status: 'authorized', checkedAt: '2026-04-17T20:32:33.000Z'}}]};
    settings.get.mockImplementation((key, fallback) => records[key] || fallback);
    settings.set.mockImplementation((key, value) => {records[key] = value;});
    BrowserWindow.getAllWindows.mockReturnValue([]);
    registerSettingsHandlers();
    const check = ipcMain.handle.mock.calls.find(([name]) => name === SettingsChannels.ai_assistants.CODEX_AUTH_STATUS)[1];
    const result = await check({}, 'old');
    expect(result.status).toBe('error');
    expect(result.message).toMatch(/CLI/);
    expect(records['ai.coding'][0].codexAuth).toEqual(result);
    expect(records['ai.coding'][0].executablePath).toBe('/missing/fdo-test/cli');
});
