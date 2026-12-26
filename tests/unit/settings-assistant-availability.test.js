/** @jest-environment node */
import {BrowserWindow, ipcMain} from 'electron';
import {registerSettingsHandlers} from '../../src/ipc/settings';
import {SettingsChannels} from '../../src/ipc/channels';
import {settings} from '../../src/utils/persistence/store';
import {listBedrockModels} from '../../src/utils/ai/providers/bedrock';
import {discoverAssistantInputCapabilities} from '../../src/ipc/assistantInputCapabilities';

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
jest.mock('../../src/utils/ai/providers/bedrock', () => ({listBedrockModels: jest.fn()}));
jest.mock('../../src/ipc/assistantInputCapabilities', () => ({discoverAssistantInputCapabilities: jest.fn()}));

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

test('Codex invalidates saved authorization when its executable disappears', async () => {
    const provider = 'codex-cli';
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

test('discovers and updates a saved Bedrock model using main-process assistant settings', async () => {
    const assistant = {id: 'bedrock-1', name: 'Bedrock', provider: 'bedrock', model: 'model-old', apiKey: '',
        awsRegion: 'eu-west-1', awsProfile: 'work', modelMetadata: {model: 'model-old'}, inputCapabilities: {model: 'model-old'}};
    const nextMetadata = {provider: 'bedrock', model: 'model-new', foundationModelId: 'foundation-new'};
    const models = [{label: 'Old model', value: 'model-old', modelMetadata: assistant.modelMetadata},
        {label: 'New model', value: 'model-new', modelMetadata: nextMetadata}];
    const records = {'ai.coding': [assistant]};
    settings.get.mockImplementation((key, fallback) => records[key] || fallback);
    settings.set.mockImplementation((key, value) => {records[key] = value;});
    BrowserWindow.getAllWindows.mockReturnValue([]);
    listBedrockModels.mockResolvedValue(models);
    discoverAssistantInputCapabilities.mockResolvedValue({provider: 'bedrock', model: 'model-new', imageSupport: 'supported'});
    registerSettingsHandlers();

    const channels = SettingsChannels.ai_assistants;
    const identity = {id: assistant.id, name: assistant.name, provider: assistant.provider, purpose: 'coding'};
    const getModels = ipcMain.handle.mock.calls.find(([name]) => name === channels.GET_ASSISTANT_MODELS)[1];
    const updateModel = ipcMain.handle.mock.calls.find(([name]) => name === channels.UPDATE_ASSISTANT_MODEL)[1];
    expect(await getModels({}, identity)).toEqual(models);
    expect(listBedrockModels).toHaveBeenLastCalledWith({awsRegion: 'eu-west-1', awsProfile: 'work'});

    await expect(updateModel({}, identity, 'not-in-catalog')).rejects.toThrow('not in this assistant\'s available model catalog');
    expect(records['ai.coding'][0]).toEqual(assistant);
    await updateModel({}, identity, 'model-new');
    expect(records['ai.coding'][0]).toMatchObject({model: 'model-new', modelMetadata: nextMetadata,
        inputCapabilities: {provider: 'bedrock', model: 'model-new', imageSupport: 'supported'}});
    expect(records['ai.coding'][0].inputCapabilities.checkedAt).toEqual(expect.any(String));
    expect(records['ai.coding'][0].apiKey).toBe('');
    expect(discoverAssistantInputCapabilities).toHaveBeenCalledWith(expect.objectContaining({provider: 'bedrock', model: 'model-new', awsRegion: 'eu-west-1'}));
});
