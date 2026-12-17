jest.mock("electron", () => ({
    BrowserWindow: {getAllWindows: jest.fn(() => []), fromWebContents: jest.fn(() => null)},
    app: {
        isPackaged: false,
        getAppPath: jest.fn(() => "/tmp/app"),
    },
    ipcMain: {
        handle: jest.fn(),
    },
    dialog: {
        showMessageBox: jest.fn(async () => ({response: 1})),
    },
}));

jest.mock("../../src/main.js", () => ({
    PLUGINS_DIR: "/tmp/plugins",
    PLUGINS_REGISTRY_FILE: "/tmp/plugins-registry.json",
    USER_CONFIG_FILE: "/tmp/user-config.json",
}));

jest.mock("../../src/components/plugin/ValidatePlugin", () => ({
    __esModule: true,
    default: class ValidatePluginMock {
        async validate() { return {success: true}; }
    },
}));

const mockGetPlugin = jest.fn((id) => ({
    id,
    home: `/tmp/plugins/${id}`,
    entry: "dist/index.cjs",
    capabilities: ["system.process.exec"],
}));
const mockAddPlugin = jest.fn();
const mockGetAllPlugins = jest.fn(() => []);

jest.mock("../../src/utils/persistence/PluginORM", () => ({
    __esModule: true,
    default: class PluginORMMock {
        getAllPlugins() {
            return mockGetAllPlugins();
        }
        getPlugin(...args) {
            return mockGetPlugin(...args);
        }
        addPlugin(...args) {
            return mockAddPlugin(...args);
        }
    },
}));

jest.mock("../../src/components/editor/utils/generatePluginName", () => ({
    __esModule: true,
    default: jest.fn(() => "generated-plugin-name"),
}));

const mockGetActivatedPlugins = jest.fn(() => ["plugin-a"]);

jest.mock("../../src/utils/persistence/UserORM", () => ({
    __esModule: true,
    default: class UserORMMock {
        activatePlugin() {}
        deactivatePlugin() {}
        deactivateAllPlugins() {}
        getActivatedPlugins() { return mockGetActivatedPlugins(); }
        getSharedProcessScopes() { return []; }
    },
}));

const mockLoadPlugin = jest.fn(async () => ({success: true}));
const mockUnloadPlugin = jest.fn();
const mockGetLoadedPlugin = jest.fn(() => ({id: "plugin-a"}));

jest.mock("../../src/utils/plugins/runtime/PluginManager", () => ({
    __esModule: true,
    default: {
        loadPlugin: (...args) => mockLoadPlugin(...args),
        unLoadPlugin: (...args) => mockUnloadPlugin(...args),
        unLoadPlugins: jest.fn(),
        getLoadedPlugin: (...args) => mockGetLoadedPlugin(...args),
        getLoadedPluginReady: jest.fn(() => true),
        getLoadedPluginInited: jest.fn(() => true),
        getPrivilegedApprovalSession: jest.fn(() => new Map()),
        clearPrivilegedApprovalSession: jest.fn(),
        loadingPlugins: {},
        mainWindow: {focus: jest.fn(), webContents: {send: jest.fn()}},
        sendToMainWindow: jest.fn(),
    },
}));

jest.mock("../../src/utils/filesystem/ensureAndWrite", () => ({__esModule: true, default: jest.fn(async () => undefined)}));
jest.mock("../../src/utils/esbuild/plugins/virtual-fs", () => ({EsbuildVirtualFsPlugin: jest.fn(() => ({name: "virtual-fs"}))}));
jest.mock("../../src/utils/system/certs", () => ({
    Certs: {
        signPlugin: jest.fn(() => ({success: true})),
        signWithCertificate: jest.fn(async () => ({success: true})),
        verifyPlugin: jest.fn(async () => ({success: true})),
    },
}));
jest.mock("../../src/utils/plugins/runtime/syncPluginDir", () => ({syncPluginDir: jest.fn(async () => undefined)}));
jest.mock("../../src/utils/desktop/NotificationCenter", () => ({NotificationCenter: {addNotification: jest.fn()}}));
jest.mock("../../src/utils/desktop/editorWindow", () => ({editorWindow: {getWindow: jest.fn(() => null)}}));
jest.mock("../../src/utils/filesystem/getIgnoreInstance", () => ({getIgnoreInstance: jest.fn(async () => ({ignores: () => false}))}));
jest.mock("../../src/utils/filesystem/getAllFilesWithIgnorance", () => ({getAllFilesWithIgnorance: jest.fn(async () => [])}));
jest.mock("../../src/utils/plugins/runtime/extractMetadata", () => ({extractMetadata: jest.fn(async () => ({}))}));
jest.mock("../../src/utils/plugins/runtime/pluginMetadataContract", () => ({normalizeAndValidatePluginMetadata: jest.fn((m) => m)}));
jest.mock("../../src/utils/plugins/runtime/pluginTestRunner", () => ({runPluginWorkspaceTests: jest.fn(async () => ({success: true}))}));

describe("plugin IPC deploy from editor", () => {
    test('draft release rejects installed IDs and open or unidentified editors', () => {
        jest.resetModules();
        const {ipcMain, BrowserWindow} = require('electron');
        const {registerPluginHandlers} = require('../../src/ipc/plugin');
        const {PluginChannels} = require('../../src/ipc/channels');
        ipcMain.handle.mockClear(); registerPluginHandlers();
        const handler = ipcMain.handle.mock.calls.find(([channel]) => channel === PluginChannels.CHECK_DRAFT_RELEASE)[1];
        expect(handler({}, '../bad').success).toBe(false);
        expect(handler({}, 'draft-tools').success).toBe(true);
        mockGetAllPlugins.mockReturnValue([{id: 'draft-tools'}]);
        expect(handler({}, 'draft-tools').error).toContain('installed plugin');
        mockGetAllPlugins.mockReturnValue([]);
        BrowserWindow.getAllWindows.mockReturnValue([{isDestroyed: () => false, __fdoEditorWindow:true, __fdoPluginId:'draft-tools'}]);
        expect(handler({}, 'draft-tools').error).toContain('Close the editor');
        BrowserWindow.getAllWindows.mockReturnValue([{isDestroyed: () => false, __fdoEditorWindow:true}]);
        expect(handler({}, 'draft-tools').success).toBe(false);
        BrowserWindow.getAllWindows.mockReturnValue([]);
    });
    test.each(['SAVE_FROM_EDITOR', 'DEPLOY_FROM_EDITOR'])('%s registers a draft with its host workspace ID', async channel => {
        jest.resetModules();
        const {ipcMain} = require('electron');
        const {PluginChannels} = require('../../src/ipc/channels');
        const memory = require('../../src/ipc/codingMemory');
        const identity = jest.spyOn(memory, 'editorWorkspaceId').mockResolvedValue('host-generation');
        const {registerPluginHandlers} = require('../../src/ipc/plugin');
        ipcMain.handle.mockClear();
        mockAddPlugin.mockClear();
        registerPluginHandlers();
        mockGetPlugin.mockReturnValueOnce(null).mockReturnValueOnce(null);
        const handler = ipcMain.handle.mock.calls.find(([key]) => key === PluginChannels[channel])[1];
        const event = {sender: {send: jest.fn()}};
        try {
            const result = await handler(event, {
                name: 'draft-a', sandbox: 'sandbox_draft-a', dir: 'sandbox', editorWorkspaceId: 'untrusted',
                entrypoint: 'dist/index.cjs', rootCert: 'root-cert', metadata: {name: 'Draft A'},
                content: channel === 'SAVE_FROM_EDITOR' ? [] : 'module.exports = {};',
                packageJson: JSON.stringify({name: 'draft-a', fdo: {compatibility: {fdo: '^1.0.0'}}}),
            });
            expect(result.success).toBe(true);
            expect(identity).toHaveBeenCalledWith(event, 'draft-a');
            expect(mockAddPlugin.mock.calls[0].at(-1)).toBe('host-generation');
        } finally { identity.mockRestore(); }
    });
    test("reloads an already active plugin after deploy", async () => {
        jest.resetModules();
        const {ipcMain} = require("electron");
        const {registerPluginHandlers} = require("../../src/ipc/plugin");
        const {PluginChannels} = require("../../src/ipc/channels");

        ipcMain.handle.mockClear();
        registerPluginHandlers();

        const deployHandler = ipcMain.handle.mock.calls.find(([channel]) => channel === PluginChannels.DEPLOY_FROM_EDITOR)[1];
        const send = jest.fn();
        const result = await deployHandler({sender: {send, isDestroyed: () => false}}, {
            requestId: "deploy-test",
            name: "plugin-a",
            sandbox: "sandbox-1",
            entrypoint: "dist/index.cjs",
            metadata: {name: "Plugin A", version: "1.0.0", author: "A", description: "d", icon: "cube"},
            content: "module.exports = {};",
            packageJson: JSON.stringify({name: 'plugin-a', fdo: {compatibility: {fdo: '^1.0.0'}}}),
            rootCert: "root-cert",
        });

        expect(result).toEqual({success: true});
        expect(send.mock.calls.map(([channel, payload]) => [channel, payload.requestId, payload.progress])).toEqual(
            [60, 70, 80, 90, 100].map(progress => [PluginChannels.on_off.DEPLOY_PROGRESS, "deploy-test", progress])
        );
        expect(mockUnloadPlugin).toHaveBeenCalledWith("plugin-a", {force: true});
        expect(mockLoadPlugin).toHaveBeenCalledWith("plugin-a");
        expect(mockAddPlugin).toHaveBeenCalled();
        expect(require('../../src/utils/filesystem/ensureAndWrite').default).toHaveBeenCalledWith(
            '/tmp/plugins/plugin-a/package.json', expect.stringContaining('compatibility'));
    });
    test('saving an existing plugin outside a sandbox broadcasts the signature update', async () => {
        jest.resetModules();
        const {ipcMain} = require('electron');
        const {registerPluginHandlers} = require('../../src/ipc/plugin');
        const {PluginChannels} = require('../../src/ipc/channels');
        const manager = require('../../src/utils/plugins/runtime/PluginManager').default;
        manager.sendToMainWindow.mockClear();
        ipcMain.handle.mockClear();
        registerPluginHandlers();
        const handler=ipcMain.handle.mock.calls.find(([channel])=>channel===PluginChannels.SAVE_FROM_EDITOR)[1];
        const result=await handler({sender:{}}, {name:'plugin-a',sandbox:'sandbox-1',dir:'/tmp/plugins/plugin-a',
            entrypoint:'dist/index.cjs',metadata:{name:'Plugin A'},rootCert:'new-signer',content:[]});
        expect(result).toEqual({success:true});
        expect(manager.sendToMainWindow).toHaveBeenCalledWith(PluginChannels.on_off.SIGNATURE_CHANGED,'plugin-a');
    });
    test('successful re-signing broadcasts an update; failed signing does not', async () => {
        jest.resetModules();
        const {ipcMain}=require('electron');
        const {registerPluginHandlers}=require('../../src/ipc/plugin');
        const {PluginChannels}=require('../../src/ipc/channels');
        const manager=require('../../src/utils/plugins/runtime/PluginManager').default;
        const {Certs}=require('../../src/utils/system/certs');
        manager.sendToMainWindow.mockClear();
        ipcMain.handle.mockClear();registerPluginHandlers();
        const handler=ipcMain.handle.mock.calls.find(([channel])=>channel===PluginChannels.SIGN)[1];
        expect(await handler({},'plugin-a','new-signer')).toEqual({success:true});
        expect(manager.sendToMainWindow).toHaveBeenCalledWith(PluginChannels.on_off.SIGNATURE_CHANGED,'plugin-a');
        manager.sendToMainWindow.mockClear();
        Certs.signWithCertificate.mockResolvedValueOnce({success:false,error:'Key unavailable'});
        expect(await handler({},'plugin-a','new-signer')).toMatchObject({success:false});
        expect(manager.sendToMainWindow).not.toHaveBeenCalled();
    });
    test.each(['DEPLOY_FROM_EDITOR','SAVE_FROM_EDITOR'])('%s rejects an editor opened against a replaced installation', async channelKey => {
        jest.resetModules();
        const {ipcMain} = require('electron');
        const {registerPluginHandlers} = require('../../src/ipc/plugin');
        const {PluginChannels} = require('../../src/ipc/channels');
        mockGetPlugin.mockReturnValueOnce({
            id: 'plugin-a',
            home: '/tmp/plugins/plugin-a-installation-b',
            gitops: {paused: true},
        });
        ipcMain.handle.mockClear();
        registerPluginHandlers();
        const handler = ipcMain.handle.mock.calls.find(([channel]) => channel === PluginChannels[channelKey])[1];
        const data = {
            name: 'plugin-a',
            sandbox: 'sandbox-1',
            dir: '/tmp/plugins/plugin-a-installation-a',
            installationHome: '/tmp/plugins/plugin-a-installation-a',
            entrypoint: 'dist/index.cjs',
            metadata: {name: 'Plugin A'},
            rootCert: 'root-cert',
            content: [],
        };
        const result = await handler({sender: {}}, data);
        expect(result.success).toBe(false);
        expect(result.error).toContain('installation changed');
        expect(require('../../src/utils/filesystem/ensureAndWrite').default).not.toHaveBeenCalled();
        expect(require('../../src/utils/plugins/runtime/syncPluginDir').syncPluginDir).not.toHaveBeenCalled();
    });

});
test.each(['DEPLOY_FROM_EDITOR','SAVE_FROM_EDITOR','SIGN'])('registry-managed plugins reject local %s mutations',async channelKey=>{
    jest.resetModules();const {ipcMain}=require('electron');const {registerPluginHandlers}=require('../../src/ipc/plugin');const {PluginChannels}=require('../../src/ipc/channels');
    mockGetPlugin.mockReturnValueOnce({id:'registry-plugin',home:'/tmp/registry-managed',registry:{pluginId:'registry-plugin',version:'1.0.0'}});
    ipcMain.handle.mockClear();registerPluginHandlers();
    const handler=ipcMain.handle.mock.calls.find(([channel])=>channel===PluginChannels[channelKey])[1];
    const result=await handler({sender:{send:jest.fn()}},channelKey==='SIGN'?'registry-plugin':{name:'registry-plugin',sandbox:'draft'},'root');
    expect(result.success).toBe(false);expect(result.error).toMatch(/registry|Registry/);
});

test('registry preflight checks supplied unsaved content without deploying it', async () => {
    const {ipcMain} = require('electron');
    const {registerPluginHandlers} = require('../../src/ipc/plugin');
    const {PluginChannels} = require('../../src/ipc/channels');
    const {publishingFixture} = require('../helpers/publishingFixture');
    ipcMain.handle.mockClear();
    registerPluginHandlers();
    const handler = ipcMain.handle.mock.calls.find(([channel]) => channel === PluginChannels.CHECK_PUBLISHING)[1];
    const files = Object.entries(publishingFixture()).map(([name, content]) => ({path: '/' + name, content}));
    expect((await handler({}, files)).valid).toBe(true);
    const invalid = await handler({}, [...files, {path:'/view.ts', content:'navigator.platform;'}]);
    expect(invalid.valid).toBe(false);
    expect(invalid.errors[0]).toMatch(/DANGEROUS_RUNTIME_API: view.ts:1:1/);
});
