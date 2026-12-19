jest.mock("electron", () => ({
    app: {
        isPackaged: false,
        getAppPath: jest.fn(() => "/tmp/fdo-app"),
        getPath: jest.fn(() => "/tmp/fdo-user-data"),
    },
    ipcMain: {
        handle: jest.fn(),
    },
    dialog: {
        showMessageBox: jest.fn(async () => ({response: 1})),
    },
}));

// This suite exercises host log IPC, not SDK initialization or its filesystem.
jest.mock("../../src/ipc/pluginDoctorPresentation", () => ({
    normalizePluginDoctorPresentation: jest.fn(),
}));

// Export analysis imports the SDK too. Its handlers have a dedicated IPC suite;
// keep SDK initialization away from this suite's deliberately mocked filesystem.
jest.mock("../../src/ipc/pluginExport", () => ({
    registerPluginExportHandlers: jest.fn(),
}));

// The registry parser initializes its own Node filesystem adapter.
jest.mock("../../src/utils/plugins/publishing/publishingWorkspace", () => ({
    checkPublishingWorkspace: jest.fn(),
}));

jest.mock("node:fs", () => ({
    rmSync: jest.fn(),
    chmodSync: jest.fn(),
    existsSync: jest.fn(() => false),
    statSync: jest.fn(() => ({mode: 0o755})),
}));

jest.mock("node:fs/promises", () => ({
    readFile: jest.fn(),
    readdir: jest.fn(),
    stat: jest.fn(),
}));

jest.mock("archiver", () => {
    return {ZipArchive: jest.fn(() => ({
        on: jest.fn(),
        pipe: jest.fn(),
        file: jest.fn(),
        finalize: jest.fn(async () => undefined),
    }))};
});

jest.mock("../../src/main.js", () => ({
    PLUGINS_DIR: "/tmp/plugins",
    PLUGINS_REGISTRY_FILE: "/tmp/plugins-registry.json",
    USER_CONFIG_FILE: "/tmp/user-config.json",
}));

jest.mock("../../src/components/plugin/ValidatePlugin", () => ({
    __esModule: true,
    default: class ValidatePluginMock {
        async validate() {
            return {success: true};
        }
    },
}));

jest.mock("../../src/utils/persistence/PluginORM", () => ({
    __esModule: true,
    default: jest.fn(() => ({
        getPlugin: jest.fn(id => ({
                id,
                home: `/tmp/plugins/${id}`,
                entry: "dist/index.js",
        })),
        getAllPlugins: jest.fn(() => [{
                id: "trace-plugin",
                customProcessScopes: [],
        }]),
    })),
}));

jest.mock("../../src/components/editor/utils/generatePluginName", () => ({
    __esModule: true,
    default: jest.fn(() => "generated-plugin-name"),
}));

jest.mock("../../src/utils/persistence/UserORM", () => ({
    __esModule: true,
    default: jest.fn(() => ({
        activatePlugin: jest.fn(),
        deactivatePlugin: jest.fn(),
        deactivateAllPlugins: jest.fn(),
        getActivatedPlugins: jest.fn(() => []),
        getSharedProcessScopes: jest.fn(() => []),
        setSharedProcessScopes: jest.fn(scopes => scopes),
        getCustomProcessScopes: jest.fn(() => []),
        setCustomProcessScopes: jest.fn(scopes => scopes),
    })),
}));

jest.mock("../../src/utils/plugins/runtime/PluginManager", () => ({
    __esModule: true,
    default: {
        loadPlugin: jest.fn(async () => ({success: true})),
        unLoadPlugin: jest.fn(),
        unLoadPlugins: jest.fn(),
        getLoadedPluginReady: jest.fn(() => true),
        getLoadedPluginInited: jest.fn(() => true),
        getPluginDiagnostics: jest.fn(async () => ({
            pluginId: "trace-plugin",
            capabilities: {
                declaration: {
                    available: true,
                    hasDeclaration: true,
                    declared: ["system.process.exec", "system.process.scope.system-observe"],
                    granted: ["system.process.exec", "system.process.scope.system-observe"],
                    missingDeclared: [],
                    undeclaredGranted: [],
                },
            },
        })),
        getPluginEventTrace: jest.fn(() => [
            {ts: Date.parse("2026-03-29T10:00:00.000Z"), event: "runtime.ready", details: {}},
        ]),
        getPrivilegedAuditTrail: jest.fn(() => [
            {
                timestamp: "2026-03-29T10:00:10.000Z",
                action: "system.workflow.run",
                success: false,
                scope: "terraform",
                workflowId: "wf-trace-1",
                workflowStatus: "failed",
                correlationId: "corr-trace",
                stepId: "apply",
                stepStatus: "error",
                error: {
                    code: "STEP_FAILED",
                    message: 'Workflow step "apply" exited with code 1.',
                },
            },
        ]),
        pluginRuntimeOutputTail: {
            "trace-plugin": ["[stdout] plugin says hi"],
        },
        loadingPlugins: {},
        lastUnloadByPlugin: {
            "trace-plugin": {reason: "manual_unload", ts: Date.parse("2026-03-29T10:01:00.000Z")},
        },
        mainWindow: {
            focus: jest.fn(),
            webContents: {send: jest.fn()},
        },
        getLoadedPlugin: jest.fn(() => ({
            instance: {postMessage: jest.fn()},
            grantedCapabilities: ["system.process.exec", "system.process.scope.system-observe"],
        })),
    },
}));

jest.mock("../../src/utils/filesystem/ensureAndWrite", () => ({
    __esModule: true,
    default: jest.fn(async () => undefined),
}));

jest.mock("../../src/utils/esbuild/plugins/virtual-fs", () => ({
    EsbuildVirtualFsPlugin: jest.fn(() => ({name: "virtual-fs"})),
}));

jest.mock("../../src/utils/system/certs", () => ({
    Certs: {
        signPlugin: jest.fn(() => ({success: true})),
        verifyPlugin: jest.fn(async () => ({success: true})),
    },
}));

jest.mock("../../src/utils/plugins/runtime/syncPluginDir", () => ({
    syncPluginDir: jest.fn(async () => undefined),
}));

jest.mock("../../src/utils/desktop/NotificationCenter", () => ({
    NotificationCenter: {
        addNotification: jest.fn(),
        getAllNotifications: jest.fn(() => [
            {
                title: "Plugin trace-plugin alert",
                message: "Something happened for trace-plugin",
                createdAt: "2026-03-29T10:00:20.000Z",
            },
            {
                title: "Other plugin",
                message: "unrelated",
                createdAt: "2026-03-29T10:00:21.000Z",
            },
            {title: 'Rose Calculator: deployment completed', message: 'Signed and installed.', actions: [{kind: 'manage-plugin', pluginId: 'trace-plugin'}]},
            {title: 'Rose Calculator: interface could not open', message: 'Review logs.', details: 'Plugin ID: trace-plugin\nUI import failed'},
        ]),
    },
}));

jest.mock("../../src/utils/desktop/editorWindow", () => ({
    editorWindow: {
        getWindow: jest.fn(() => null),
    },
}));

jest.mock("../../src/utils/filesystem/getIgnoreInstance", () => ({
    getIgnoreInstance: jest.fn(async () => ({ignores: () => false})),
}));

jest.mock("../../src/utils/filesystem/getAllFilesWithIgnorance", () => ({
    getAllFilesWithIgnorance: jest.fn(async () => []),
}));

jest.mock("../../src/utils/plugins/runtime/extractMetadata", () => ({
    extractMetadata: jest.fn(async () => ({})),
}));

jest.mock("../../src/utils/plugins/runtime/pluginMetadataContract", () => ({
    normalizeAndValidatePluginMetadata: jest.fn((metadata) => metadata),
}));

jest.mock("../../src/utils/plugins/runtime/pluginTestRunner", () => ({
    runPluginWorkspaceTests: jest.fn(async () => ({success: true, output: ""})),
}));

jest.mock("../../src/utils/plugins/security/hostPrivilegedActions", () => ({
    HOST_PRIVILEGED_HANDLER: "__host.privilegedAction",
    executeHostPrivilegedAction: jest.fn(async (_request, ctx) => ({
        ok: true,
        correlationId: ctx.correlationId,
        result: {action: "system.hosts.write", dryRun: true},
    })),
}));

jest.mock("../../src/utils/plugins/security/privilegedFsScopeRegistry", () => ({
    // Derive from the real module so newly added exports (for example
    // setHostSharedFilesystemScopes) never silently go missing again; only
    // the host scope registry itself is overridden to keep this suite hermetic.
    ...jest.requireActual("../../src/utils/plugins/security/privilegedFsScopeRegistry"),
    HOST_FS_SCOPE_REGISTRY: Object.freeze([]),
}));

test('only the main renderer can authorize destructive render intent, and dispatch failures cancel it', async () => {
    const {ipcMain} = require('electron');
    const {PluginChannels} = require('../../src/ipc/channels');
    const manager = require('../../src/utils/plugins/runtime/PluginManager').default;
    const {registerPluginHandlers} = require('../../src/ipc/plugin');
    const postMessage = jest.fn();
    manager.getLoadedPlugin.mockReturnValue({ready: true, instance: {postMessage}});
    const {consumePluginRenderRequest} = require('../../src/utils/plugins/runtime/pluginRenderRequests');
    const worker = {postMessage};
    manager.getLoadedPlugin.mockReturnValue({ready: true, instance: worker});
    ipcMain.handle.mockClear();
    registerPluginHandlers();
    const handler = ipcMain.handle.mock.calls.find(([channel]) => channel === PluginChannels.RENDER)[1];
    const sender = manager.mainWindow.webContents;
    await expect(handler({sender}, 'trace-plugin', {replace: true})).resolves.toEqual({success: true});
    expect(consumePluginRenderRequest(worker)).toMatchObject({replace: true});
    await handler({sender: {}}, 'trace-plugin', {replace: true});
    expect(consumePluginRenderRequest(worker)).toMatchObject({replace: false});
    postMessage.mockImplementation(() => {throw new Error('Worker exited');});
    await expect(handler({sender}, 'trace-plugin', {replace: true})).resolves.toMatchObject({success: false});
    expect(consumePluginRenderRequest(worker)).toMatchObject({replace: false});
});

test('rejects lifecycle log writes from other renderer contents', async () => {
    const {ipcMain} = require('electron');
    const {PluginChannels} = require('../../src/ipc/channels');
    const manager = require('../../src/utils/plugins/runtime/PluginManager').default;
    manager.tracePluginEvent = jest.fn();
    ipcMain.handle.mockClear();
    require('../../src/ipc/plugin').registerPluginHandlers();
    const handler = ipcMain.handle.mock.calls.find(([channel]) => channel === PluginChannels.RECORD_UI_LIFECYCLE)[1];
    expect(handler({sender: {}}, 'trace-plugin', {event: 'frame-created', reason: 'initial_load', attempt: 0})).toEqual({success: false});
    expect(manager.tracePluginEvent).not.toHaveBeenCalled();
});

describe("plugin IPC log trace", () => {
    afterEach(() => {
        const fs = require("node:fs");
        const fsPromises = require("node:fs/promises");
        const {app} = require("electron");

        fs.existsSync.mockImplementation(() => false);
        fsPromises.readFile.mockReset();
        fsPromises.readdir.mockReset();
        fsPromises.stat.mockReset();
        app.getPath.mockImplementation(() => "/tmp/fdo-user-data");
    });

    test("returns combined plugin trace bundle with lifecycle and live output", async () => {
        jest.resetModules();
        const {ipcMain} = require("electron");
        const {registerPluginHandlers} = require("../../src/ipc/plugin");
        const {PluginChannels} = require("../../src/ipc/channels");

        ipcMain.handle.mockClear();
        registerPluginHandlers();
        const handler = ipcMain.handle.mock.calls.find(([channel]) => channel === PluginChannels.GET_LOG_TRACE)?.[1];
        expect(typeof handler).toBe("function");

        const response = await handler({}, "trace-plugin", {maxFiles: 2, maxChars: 4000});

        expect(response).toEqual(expect.objectContaining({
            success: true,
            pluginId: "trace-plugin",
            runtimeStatus: expect.objectContaining({
                loaded: true,
                ready: true,
                inited: true,
                capabilityIntentSummary: expect.objectContaining({
                    title: "Declared and granted aligned",
                }),
            }),
            lifecycleEvents: expect.any(Array),
            liveOutputTail: expect.any(Array),
            notifications: expect.any(Array),
            privilegedAuditEvents: expect.any(Array),
        }));
        expect(response.combined).toContain("Host lifecycle trace:");
        expect(response.combined).toContain("capabilityIntent=Declared and granted aligned");
        expect(response.combined).toContain("runtime.ready");
        expect(response.combined).toContain("Privileged audit trail:");
        expect(response.combined).toContain("wf-trace-1");
        expect(response.combined).toContain("STEP_FAILED");
        expect(response.combined).toContain("Live runtime output tail:");
        expect(response.combined).toContain("[stdout] plugin says hi");
        expect(response.combined).toContain("Related host notifications:");
        expect(response.combined).toContain("Plugin trace-plugin alert");
        expect(response.combined).toContain('Rose Calculator: deployment completed');
        expect(response.combined).toContain('UI import failed');
        expect(response.notifications).toHaveLength(3);
    });

    test('runtime and AI trace expose public running grants without copying worker environment values',async()=>{
        jest.resetModules();
        const {ipcMain}=require('electron');
        const {registerPluginHandlers}=require('../../src/ipc/plugin');
        const {PluginChannels}=require('../../src/ipc/channels');
        const manager=require('../../src/utils/plugins/runtime/PluginManager').default;
        manager.getLoadedPlugin.mockReturnValue({grantedCapabilities:['system.network','system.network.https','system.network.scope.public-web-secure'],env:{HYPERSTACK_KEY:'synthetic-private'}});
        ipcMain.handle.mockClear();registerPluginHandlers();
        const handler=channel=>ipcMain.handle.mock.calls.find(([name])=>name===channel)[1];
        const status=await handler(PluginChannels.GET_RUNTIME_STATUS)({},['trace-plugin']);
        const trace=await handler(PluginChannels.GET_LOG_TRACE)({},'trace-plugin');
        const contract=status.statuses[0].runtimeContract;
        expect(contract.grantSource).toBe('running-worker');expect(contract.network).toMatchObject({https:true,tcp:false,dns:false});
        expect(trace.runtimeStatus.runtimeContract).toEqual(contract);
        expect(trace.combined).toContain('Desktop runtime contract');
        expect(trace.combined).toContain('"inheritsHostEnvironment":false');
        expect(trace.combined).not.toContain('synthetic-private');
        manager.getLoadedPlugin.mockReturnValue(null);
        const stopped=await handler(PluginChannels.GET_RUNTIME_STATUS)({},['trace-plugin']);
        expect(stopped.statuses[0].runtimeContract.grantSource).toBe('configured');
        expect(stopped.statuses[0].runtimeContract.grantedCapabilities).toEqual([]);
    });

    test("reads exact sdk log lines from the per-plugin logs directory under userData", async () => {
        jest.resetModules();
        const actualFs = jest.requireActual("node:fs");
        const actualFsPromises = jest.requireActual("node:fs/promises");
        const actualOs = jest.requireActual("node:os");
        const actualPath = jest.requireActual("node:path");
        const {ipcMain, app} = require("electron");
        const fs = require("node:fs");
        const fsPromises = require("node:fs/promises");
        const {registerPluginHandlers} = require("../../src/ipc/plugin");
        const {PluginChannels} = require("../../src/ipc/channels");

        const userDataRoot = actualFs.mkdtempSync(actualPath.join(actualOs.tmpdir(), "fdo-log-trace-"));
        const pluginId = "trace-plugin";
        const logDir = actualPath.join(userDataRoot, "plugin-data", pluginId, "logs");
        const infoLogPath = actualPath.join(logDir, "info-2026-04-06.log");
        const auditPath = actualPath.join(logDir, ".rotation-audit.json");
        const exactLogLine = "Terraform preview completed with exitCode=0";

        actualFs.mkdirSync(logDir, {recursive: true});
        actualFs.writeFileSync(infoLogPath, `${exactLogLine}\nnext-line\n`, "utf8");
        actualFs.writeFileSync(auditPath, JSON.stringify({files: [infoLogPath]}), "utf8");

        app.getPath.mockImplementation((name) => {
            if (name === "userData") {
                return userDataRoot;
            }
            return "/tmp/fdo-user-data";
        });
        fs.existsSync.mockImplementation(actualFs.existsSync);
        fsPromises.readdir.mockImplementation((...args) => actualFsPromises.readdir(...args));
        fsPromises.readFile.mockImplementation((...args) => actualFsPromises.readFile(...args));
        fsPromises.stat.mockImplementation((...args) => actualFsPromises.stat(...args));

        ipcMain.handle.mockClear();
        registerPluginHandlers();
        const handler = ipcMain.handle.mock.calls.find(([channel]) => channel === PluginChannels.GET_LOG_TRACE)?.[1];
        expect(typeof handler).toBe("function");

        const response = await handler({}, pluginId, {maxFiles: 1, maxChars: 4000});

        expect(response.success).toBe(true);
        expect(response.logTail.logDir).toBe(logDir);
        expect(response.logTail.logs).toEqual(expect.arrayContaining([
            expect.objectContaining({
                file: "info-2026-04-06.log",
            }),
        ]));
        expect(response.logTail.logs).not.toEqual(expect.arrayContaining([
            expect.objectContaining({file: ".rotation-audit.json"}),
        ]));
        expect(response.combined).toContain("Plugin runtime logs:");
        expect(response.combined).toContain(exactLogLine);

        actualFs.rmSync(userDataRoot, {recursive: true, force: true});
    });

    test("returns structured privileged audit events over IPC and exposes summary on runtime status", async () => {
        jest.resetModules();
        const {ipcMain} = require("electron");
        const PluginManager = require("../../src/utils/plugins/runtime/PluginManager").default;
        const {registerPluginHandlers} = require("../../src/ipc/plugin");
        const {PluginChannels} = require("../../src/ipc/channels");

        ipcMain.handle.mockClear();
        registerPluginHandlers();

        const getAuditHandler = ipcMain.handle.mock.calls.find(([channel]) => channel === PluginChannels.GET_PRIVILEGED_AUDIT)?.[1];
        const getRuntimeStatusHandler = ipcMain.handle.mock.calls.find(([channel]) => channel === PluginChannels.GET_RUNTIME_STATUS)?.[1];

        expect(typeof getAuditHandler).toBe("function");
        expect(typeof getRuntimeStatusHandler).toBe("function");

        const auditResponse = await getAuditHandler({}, "trace-plugin", {limit: 5});
        expect(auditResponse).toEqual(expect.objectContaining({
            success: true,
            pluginId: "trace-plugin",
            events: expect.arrayContaining([
                expect.objectContaining({
                    workflowId: "wf-trace-1",
                    stepId: "apply",
                }),
            ]),
        }));

        const runtimeResponse = await getRuntimeStatusHandler({}, ["trace-plugin"]);
        expect(runtimeResponse.statuses[0]).toEqual(expect.objectContaining({
            id: "trace-plugin",
            trustTier: expect.objectContaining({
                id: "high-trust-administrative",
            }),
            privilegedAuditCount: PluginManager.getPrivilegedAuditTrail("trace-plugin", {limit: 200}).length,
            lastPrivilegedAudit: expect.objectContaining({
                workflowId: "wf-trace-1",
            }),
            diagnosticsSummary: expect.objectContaining({
                totalEvents: expect.any(Number),
                failureCount: expect.any(Number),
                latestFailureCode: expect.any(String),
            }),
            capabilityIntent: expect.objectContaining({
                declared: ["system.process.exec", "system.process.scope.system-observe"],
                missingDeclared: [],
                undeclaredGranted: [],
            }),
            capabilityIntentSummary: expect.objectContaining({
                title: "Declared and granted aligned",
            }),
        }));
    });
});


test('Plugin Doctor UI requests receive host-measured resources while retaining raw SDK diagnostics', async () => {
    jest.resetModules();
    const {EventEmitter} = require('node:events');
    const {ipcMain} = require('electron');
    const {PluginChannels} = require('../../src/ipc/channels');
    const manager = require('../../src/utils/plugins/runtime/PluginManager').default;
    const child = new EventEmitter();
    const raw = {pluginId: 'trace-plugin', health: {status: 'healthy'}, resources: {fileDescriptors: {count: 9999}}};
    child.postMessage = jest.fn(() => queueMicrotask(() => child.emit('message', {type: 'UI_MESSAGE', response: raw})));
    const worker = {ready: true, sessionId: 'resource-ui', instance: child};
    manager.getLoadedPlugin.mockReturnValue(worker);
    manager.getPluginDiagnostics.mockResolvedValue(null);
    const measured = {fileDescriptors: {count: 22, deltaSinceStart: 0, status: 'ok'}};
    manager.collectPluginResources = jest.fn(async () => measured);
    const {registerPluginHandlers} = require('../../src/ipc/plugin');
    ipcMain.handle.mockClear();
    registerPluginHandlers();
    const handler = ipcMain.handle.mock.calls.find(([name]) => name === PluginChannels.UI_MESSAGE)[1];
    const result = await handler({}, 'trace-plugin', {handler: '__sdk.getDiagnostics', content: {}});
    expect(manager.collectPluginResources).toHaveBeenCalledWith('trace-plugin', raw.resources, worker);
    expect(result).toEqual({...raw, resources: measured});
    expect(child.listenerCount('message')).toBe(0);
});
