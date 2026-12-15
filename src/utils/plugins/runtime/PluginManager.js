import {GATEWAY_HANDLER, pluginGateway} from '../../ai/gateway/coreGateway';
import {watchRegistryPlugin} from '../security/registryVerificationWatch';
import {createSharedLogicBroker} from './sharedLogicBroker.cjs';
import {confirmDesktopAction} from './confirmDesktopAction.cjs';
import {createDesktopSessions} from './pluginDesktopSessions';
import {createScriptComparison} from './userscriptComparison';
import {createBrowserSessions} from './pluginBrowserSessions';
import {approveBrowserPage} from './approveBrowserPage';
import {createTabPicker} from './pluginTabPicker';
import {createPluginAiEndpoint} from './pluginAiOperations';
import {pluginAiInventory, desktopInventory, runPluginAI} from './pluginAiProviders';
import {createScopedProcessBroker} from '../security/scopedProcessSessions';
import {configureSharedLogicAuthoringCatalog} from '../../sdk/sharedLogicAuthoringCatalog';
import {sharedLogicAuthoringCatalog} from '../../sdk/sharedLogicAuthoring';
import {randomUUID} from 'node:crypto';
import {samplePluginFileDescriptors, sanitizePluginResources} from './pluginResources';
import {installedPluginCompatibility} from '../../sdk/pluginCompatibilityHost';
import {assertPluginCompatibility} from '../../sdk/pluginCompatibility';
import {auditFailureDetails} from '../security/privilegedAuditDiagnostics';
import {runGitWithProfiles, invalidateHostServices} from '../../hostServices/runtime';
import {failureNotification, pluginDisplayName} from '../../desktop/notificationContent';
import {createHostServiceEndpoint} from '../../hostServices/runtime';
import {attachHostServiceBridge, drainWorkerStorage} from '../../hostServices/workerBridge.cjs';
import {cancelPluginUiBridge} from './pluginUiMessageQueue';
import {requestPluginUiMessage, postPluginMessage} from './pluginUiRequest';
import {watchPluginWorker, createPluginRestartLimiter} from './pluginWatchdog';
import {postPluginRender, consumePluginRenderRequest} from './pluginRenderRequests';
const allowPluginRestart = createPluginRestartLimiter();
const restartingPlugins = new Map();
import UserORM from "../../persistence/UserORM";
import {pluginTray, PLUGIN_TRAY_HANDLER} from './pluginTray';
import {browserName, profileOf} from '../../ai/mcp/playwrightExtension';
import {app, dialog, shell, utilityProcess} from "electron";
import PluginORM from "../../persistence/PluginORM";
import {PluginChannels} from "../../../ipc/channels";
import {Certs} from "../../system/certs";
import {NotificationCenter} from "../../desktop/NotificationCenter";
import {buildPluginRuntimeBundle, getHostPluginNodeModulesPath} from "./pluginRuntimeBundle";
import path from "node:path";
import {mkdirSync, readdirSync, statSync} from "node:fs";
import {buildPluginRuntimePolicy, ensurePluginRuntimeBootstrap, resolveHostGrantedCapabilities} from "../security/pluginRuntimeSecurity";
import {buildPluginWorkerEnvironment} from '../security/pluginWorkerEnvironment';
import {
    executeHostPrivilegedAction,
    HOST_PRIVILEGED_ACTION_SYSTEM_CLIPBOARD_READ,
    HOST_PRIVILEGED_ACTION_SYSTEM_CLIPBOARD_WRITE,
    HOST_PRIVILEGED_HANDLER,
    HOST_PRIVILEGED_ACTION_SYSTEM_PROCESS_EXEC,
} from "../security/hostPrivilegedActions";
import {extractCapabilityDeclarationComparison} from "../security/pluginCapabilityDeclaration";
import {evaluatePluginHandshakeCompatibility, normalizeDiagnosticsHandshake} from "../../sdk/pluginHandshakeCompatibility";
import {
    FDO_AI_LIST_ASSISTANTS_HANDLER_ID,
    FDO_AI_REQUEST_HANDLER_ID,
    handleHostAiAssistantsListRequest,
    handleHostAiRequest,
} from "./pluginHostAi";
import {
    FDO_AUTH_LOGOUT_HANDLER_ID,
    FDO_AUTH_REFRESH_HANDLER_ID,
    FDO_AUTH_START_HANDLER_ID,
    FDO_SESSION_REQUEST_HANDLER_ID,
    handleHostAuthBrokerLogoutRequest,
    handleHostAuthBrokerRefreshRequest,
    handleHostAuthBrokerStartRequest,
    handleHostSessionRequest,
} from "./pluginHostAuth";
import {FDO_BROWSER_OPEN_HANDLER_ID, handleHostBrowserOpenRequest} from "./pluginHostBrowser";

function createHostPluginMessage(message, content = undefined) {
    const envelope = { message };
    if (content !== undefined) {
        envelope.content = content;
    }
    return {
        ...envelope,
        data: envelope,
    };
}

const BACKEND_BRIDGE_REQUEST = "HOST_BACKEND_REQUEST";
const BACKEND_BRIDGE_RESPONSE = "HOST_BACKEND_RESPONSE";
const SDK_DIAGNOSTICS_HANDLER = "__sdk.getDiagnostics";
const SDK_PRIVILEGED_ACTION_HANDLER = "requestPrivilegedAction";

let sharedLogicBroker;
const scopedProcessBroker = createScopedProcessBroker();
function notifySharedLogic(notice) {
    try { void Promise.resolve(NotificationCenter.addNotification(notice)).catch(() => {}); }
    catch { /* Notifications must not break permission requests or shared calls. */ }
}
function getSharedLogicBroker() {
    return sharedLogicBroker ||= createSharedLogicBroker({
        getWorker: id => PluginManager.loadedPlugins[id],
        getGrants: id => new PluginORM(PluginManager.pluginConfigFile).getPlugin(id)?.capabilities || [],
        resolveTarget: (id, target) => new PluginORM(PluginManager.pluginConfigFile).resolveSharedLogicTarget(id, target),
        audit: event => PluginManager.tracePluginEvent(event.consumerId, event.event, event),
        registered: service => new PluginORM(PluginManager.pluginConfigFile).rememberSharedLogicExport(service),
        unavailable: target => {
            const registry = new PluginORM(PluginManager.pluginConfigFile);
            const provider = registry.getPlugin(target.providerId);
            const running = !!PluginManager.loadedPlugins[target.providerId];
            const missingBinding = !provider;
            const candidates = missingBinding ? registry.getApprovedSharedLogicProviders?.(target.consumerId, target) || [] : [];
            notifySharedLogic({source:'plugins',type:'warning',
                groupKey:`shared-unavailable:${target.consumerId}:${target.providerId}:${target.name}:v${target.version}`,
                title:missingBinding ? 'Shared provider binding needs attention' : running ? 'Shared service is unavailable' : 'Shared provider is not running',
                message:`${pluginDisplayName(registry.getPlugin(target.consumerId) || {id:target.consumerId})} needs ${pluginDisplayName(provider || {id:target.providerId})}: ${target.name} v${target.version}. `
                    + (missingBinding ? (candidates.length > 1 ? 'Multiple approved providers export this service. Choose the intended binding in the consumer’s Shared-service access panel.'
                        : 'This target ID is not installed. Select the installed provider in the consumer’s Shared-service access panel, or install the exact target ID.')
                        : running ? 'The provider is running but has not exported this service. Review its permissions and service version in Manage Plugins.'
                            : 'Start the provider in Manage Plugins, then try again.'),
                actions:[{kind:'manage-plugin',pluginId:missingBinding ? target.consumerId : target.providerId}],
            });
        },
    });
}

const PluginManager = {
    requestSharedLogicAccess(id, target) {
        const result = new PluginORM(this.pluginConfigFile).requestSharedLogicAccess(id, target);
        if (result.created) notifySharedLogic({source:'plugins',type:'warning',
            groupKey:`shared-access:${id}:${result.request.capability}`,title:'Shared-service access needs approval',
            message:`Review ${target.name} v${target.version} from ${target.providerId} for ${id} in Manage Plugins. No permission has been granted.`,
            actions:[{kind:'manage-plugin',pluginId:id}]});
        return result;
    },
    getSharedLogicCatalog() {
        const registry = new PluginORM(this.pluginConfigFile);
        const services = new Map(registry.getAllPlugins().flatMap(plugin => (Array.isArray(plugin.sharedLogicExports) ? plugin.sharedLogicExports : [])
            .filter(service => service && typeof service === 'object')
            .map(service => [JSON.stringify([plugin.id,service.name,service.version]),{...service,providerId:plugin.id,available:false}])));
        for (const service of getSharedLogicBroker().catalog()) services.set(JSON.stringify([service.providerId,service.name,service.version]), {...service,available:true});
        return sharedLogicAuthoringCatalog([...services.values()]).map(service => ({...service,
            providerName: pluginDisplayName(registry.getPlugin(service.providerId) || {id: service.providerId})}));
    },
    invalidateSharedLogic(id) { getSharedLogicBroker().invalidate(id); },
    mainWindow: null,
    userConfigFile: "",
    pluginConfigFile: "",
    loadedPlugins: {},
    drainingPlugins: {},
    loadingPlugins: {},
    loadingPluginsStartedAt: {},
    pluginProcessEpoch: {},
    pluginSessionCounter: {},
    pendingUnloadTimers: {},
    pluginCodeSnapshots: {},
    pluginCodeMutationNotified: {},
    pluginRuntimeOutputTail: {},
    lastUnloadByPlugin: {},
    pluginEventTraceByPlugin: {},
    privilegedAuditByPlugin: {},
    privilegedApprovalSessionByPlugin: {},
    pluginDiagnosticsByPlugin: {},
    setMainWindow(mainWindow) {
        if (mainWindow === this.mainWindow) return;
        this.detachTabCleanup?.();
        this.mainWindow = mainWindow;
        const contents = mainWindow?.webContents;
        if (!contents?.on) return;
        const release = () => {
            for (const plugin of Object.values(this.loadedPlugins || {})) {
                plugin.instance?.__pickBrowserTab?.({action:'clear'});
                plugin.instance?.__disconnectBrowser?.();
                plugin.instance?.__closeDesktop?.();
            }
        };
        const navigation = (_event, _url, inPlace, mainFrame) => {
            if (mainFrame && !inPlace) release();
        };
        contents.on('render-process-gone', release);
        contents.on('did-start-navigation', navigation);
        this.detachTabCleanup = () => {
            contents.removeListener('render-process-gone', release);
            contents.removeListener('did-start-navigation', navigation);
            this.detachTabCleanup = null;
            release();
        };
    },
    setUserConfigFile(userConfigFile) {
        this.userConfigFile = userConfigFile;
    },
    setPluginsRegistryFile(pluginConfigFile) {
        this.pluginConfigFile = pluginConfigFile;
        try { new PluginORM(pluginConfigFile).repairApprovedSharedLogicBindings?.(); }
        catch (error) { console.warn('[SHARED_LOGIC_BINDING_REPAIR_FAILED]', error.message); }
    },
    setPluginLoading(id, loading) {
        const pluginId = String(id || "").trim();
        if (!pluginId) return;
        this.loadingPlugins = this.loadingPlugins || {};
        this.loadingPluginsStartedAt = this.loadingPluginsStartedAt || {};
        if (loading) {
            this.loadingPlugins[pluginId] = true;
            this.loadingPluginsStartedAt[pluginId] = Date.now();
            return;
        }
        delete this.loadingPlugins[pluginId];
        delete this.loadingPluginsStartedAt[pluginId];
    },
    pruneStaleLoadingPlugins(maxAgeMs = 20000) {
        const threshold = Math.max(1000, Number(maxAgeMs) || 20000);
        const now = Date.now();
        const staleIds = Object.keys(this.loadingPlugins || {}).filter((id) => {
            const startedAt = Number(this.loadingPluginsStartedAt?.[id] || 0);
            const ageMs = startedAt > 0 ? now - startedAt : Number.POSITIVE_INFINITY;
            const hasLoadedEntry = !!this.loadedPlugins?.[id];
            const hasAliveProcess = this.isPluginProcessAlive(id);
            return !hasLoadedEntry && !hasAliveProcess && ageMs >= threshold;
        });
        staleIds.forEach((id) => this.setPluginLoading(id, false));
        return staleIds;
    },
    isPluginProcessAlive(id) {
        const loaded = this.loadedPlugins?.[id];
        if (!loaded?.instance) {
            return false;
        }
        return !loaded.instance.killed;
    },
    sanitizePrivilegedAuditEvent(pluginId, event = {}) {
        const error = event?.error && typeof event.error === "object" ? event.error : null;
        const result = event?.result && typeof event.result === "object" ? event.result : null;
        return {
            id: typeof event?.id === 'string' ? event.id : '',
            pluginId: String(pluginId || "").trim(),
            timestamp: typeof event?.timestamp === "string" ? event.timestamp : new Date().toISOString(),
            correlationId: typeof event?.correlationId === "string" ? event.correlationId : "",
            action: typeof event?.action === "string" ? event.action : "",
            scope: typeof event?.scope === "string" ? event.scope : "",
            workflowId: typeof event?.workflowId === "string" ? event.workflowId : "",
            workflowTitle: typeof event?.workflowTitle === "string" ? event.workflowTitle : "",
            workflowKind: typeof event?.workflowKind === "string" ? event.workflowKind : "",
            workflowStatus: typeof event?.workflowStatus === "string" ? event.workflowStatus : "",
            confirmationDecision: typeof event?.confirmationDecision === "string" ? event.confirmationDecision : "",
            dryRun: event?.dryRun === true,
            success: event?.success === true,
            stepIndex: Number.isInteger(event?.stepIndex) ? event.stepIndex : null,
            stepId: typeof event?.stepId === "string" ? event.stepId : "",
            stepTitle: typeof event?.stepTitle === "string" ? event.stepTitle : "",
            stepStatus: typeof event?.stepStatus === "string" ? event.stepStatus : "",
            stepCorrelationId: typeof event?.stepCorrelationId === "string" ? event.stepCorrelationId : "",
            command: event?.scope === 'git' ? '' : typeof event?.command === "string" ? event.command : "",
            args: event?.scope === 'git' ? [] : Array.isArray(event?.args) ? event.args.filter((value) => typeof value === "string") : [],
            cwd: event?.scope === 'git' ? '' : typeof event?.cwd === "string" ? event.cwd : "",
            durationMs: Number.isFinite(event?.durationMs) ? Number(event.durationMs) : null,
            timedOut: event?.timedOut === true,
            error: error ? {
                code: typeof error?.code === "string" ? error.code : "",
                message: event?.scope === 'git' ? `Git operation failed (${error?.code || 'UNKNOWN_ERROR'}).` : typeof error?.error === "string" ? error.error : (typeof error?.message === "string" ? error.message : ""),
                diagnosticDetails: auditFailureDetails(error?.diagnosticDetails ? {code: error.code, details: {gitFailure: error.diagnosticDetails.reason}, result: error.diagnosticDetails} : error),
                correlationId: typeof error?.correlationId === "string" ? error.correlationId : "",
            } : null,
            result: result ? {
                ok: result?.ok === true,
                correlationId: typeof result?.correlationId === "string" ? result.correlationId : "",
                status: typeof result?.result?.status === "string" ? result.result.status : "",
                workflowId: typeof result?.result?.workflowId === "string" ? result.result.workflowId : "",
            } : null,
        };
    },
    recordPrivilegedAudit(pluginId, event = {}) {
        const id = String(pluginId || "").trim();
        if (!id) return;
        const normalized = {...this.sanitizePrivilegedAuditEvent(id, event), id: randomUUID()};
        const existing = Array.isArray(this.privilegedAuditByPlugin?.[id]) ? this.privilegedAuditByPlugin[id] : [];
        const next = [...existing, normalized].slice(-200);
        this.privilegedAuditByPlugin = {
            ...this.privilegedAuditByPlugin,
            [id]: next,
        };
    },
    getPrivilegedAuditTrail(pluginId, options = {}) {
        const id = String(pluginId || "").trim();
        const limit = Math.max(1, Math.min(200, Number(options?.limit || 40)));
        const events = Array.isArray(this.privilegedAuditByPlugin?.[id]) ? this.privilegedAuditByPlugin[id] : [];
        return events.slice(-limit);
    },
    clearPrivilegedAuditTrail(pluginId) {
        const id = String(pluginId || "").trim();
        if (!id || !this.privilegedAuditByPlugin?.[id]) {
            return;
        }
        const next = {...this.privilegedAuditByPlugin};
        delete next[id];
        this.privilegedAuditByPlugin = next;
    },
    getPrivilegedApprovalSession(pluginId) {
        const id = String(pluginId || "").trim();
        if (!id) {
            return new Map();
        }
        if (!(this.privilegedApprovalSessionByPlugin?.[id] instanceof Map)) {
            this.privilegedApprovalSessionByPlugin = {
                ...this.privilegedApprovalSessionByPlugin,
                [id]: new Map(),
            };
        }
        return this.privilegedApprovalSessionByPlugin[id];
    },
    clearPrivilegedApprovalSession(pluginId) {
        const id = String(pluginId || "").trim();
        if (!id || !this.privilegedApprovalSessionByPlugin?.[id]) {
            return;
        }
        delete this.privilegedApprovalSessionByPlugin[id];
    },
    sanitizePluginDiagnostics(pluginId, diagnostics = {}) {
        const registeredHandlers = Array.isArray(diagnostics?.capabilities?.registeredHandlers)
            ? diagnostics.capabilities.registeredHandlers.filter((value) => typeof value === "string" && value.trim())
            : [];
        const grantedCapabilities = Array.isArray(this.loadedPlugins?.[pluginId]?.grantedCapabilities)
            ? this.loadedPlugins[pluginId].grantedCapabilities
            : [];
        const runtimeSessionId = typeof this.loadedPlugins?.[pluginId]?.sessionId === "string"
            ? this.loadedPlugins[pluginId].sessionId
            : "";
        const capabilityComparison = extractCapabilityDeclarationComparison(diagnostics, grantedCapabilities);
        const handshake = normalizeDiagnosticsHandshake(diagnostics?.handshake);
        const handshakeCompatibility = evaluatePluginHandshakeCompatibility({
            handshake,
        });
        return {
            pluginId: typeof diagnostics?.pluginId === "string" ? diagnostics.pluginId : String(pluginId || ""),
            runtimeSessionId,
            resources: sanitizePluginResources(diagnostics?.resources),
            apiVersion: typeof diagnostics?.apiVersion === "string" ? diagnostics.apiVersion : "",
            health: {
                status: typeof diagnostics?.health?.status === "string" ? diagnostics.health.status : "",
                lastErrorMessage: typeof diagnostics?.health?.lastErrorMessage === "string" ? diagnostics.health.lastErrorMessage : "",
                initCount: Number.isFinite(diagnostics?.health?.initCount) ? Number(diagnostics.health.initCount) : 0,
                renderCount: Number.isFinite(diagnostics?.health?.renderCount) ? Number(diagnostics.health.renderCount) : 0,
                handlerCount: Number.isFinite(diagnostics?.health?.handlerCount) ? Number(diagnostics.health.handlerCount) : 0,
                errorCount: Number.isFinite(diagnostics?.health?.errorCount) ? Number(diagnostics.health.errorCount) : 0,
            },
            capabilities: {
                registeredHandlers,
                declaration: capabilityComparison,
                permissions: {
                    granted: capabilityComparison.granted,
                },
            },
            handshake,
            handshakeCompatibility,
        };
    },
    async postPluginUiMessageAndAwaitResult(pluginId, content, options = {}) {
        const loadedPlugin = this.loadedPlugins?.[pluginId];
        const child = loadedPlugin?.instance;
        const expectedSessionId = typeof options?.expectedSessionId === "string" && options.expectedSessionId.trim()
            ? options.expectedSessionId.trim()
            : (typeof loadedPlugin?.sessionId === "string" ? loadedPlugin.sessionId : "");
        const timeoutMs = Math.max(500, Math.min(30000, Number(options?.timeoutMs || 2500)));
        if (!child || typeof child.postMessage !== "function" || typeof child.on !== "function" || typeof child.off !== "function") {
            return null;
        }
        return requestPluginUiMessage(child, pluginId, expectedSessionId, content, {
            timeoutMs,
            isCurrent: () => this.getLoadedPluginSessionId(pluginId) === expectedSessionId,
        });
    },

    async collectPluginResources(pluginId, workerResources, expectedPlugin = this.loadedPlugins?.[pluginId]) {
        if (!expectedPlugin || this.loadedPlugins?.[pluginId] !== expectedPlugin) return null;
        const descriptors = await samplePluginFileDescriptors(expectedPlugin.instance?.pid, expectedPlugin.resourceDescriptorBaseline);
        if (this.loadedPlugins?.[pluginId] !== expectedPlugin) return null;
        if (descriptors.count !== null && !Number.isSafeInteger(expectedPlugin.resourceDescriptorBaseline)) {
            expectedPlugin.resourceDescriptorBaseline = descriptors.count;
        }
        return {...sanitizePluginResources(workerResources), fileDescriptors: descriptors};
    },
    async refreshPluginDiagnostics(pluginId, options = {}) {
        const id = String(pluginId || "").trim();
        if (!id) return null;
        const loadedPlugin = this.loadedPlugins?.[id];
        if (!loadedPlugin?.ready) {
            return this.pluginDiagnosticsByPlugin?.[id] || null;
        }
        const response = await this.postPluginUiMessageAndAwaitResult(id, {
            handler: SDK_DIAGNOSTICS_HANDLER,
            content: {
                notificationsLimit: 5,
            },
        }, {
            ...options,
            expectedSessionId: loadedPlugin?.sessionId || "",
        });
        if (!response || typeof response !== "object") {
            return this.pluginDiagnosticsByPlugin?.[id] || null;
        }
        if (this.loadedPlugins?.[id] !== loadedPlugin) return null;
        const resources = await this.collectPluginResources(id, response.resources, loadedPlugin);
        if (!resources) return null;
        const sanitized = this.sanitizePluginDiagnostics(id, response);
        sanitized.resources = resources;
        sanitized.processOperations = loadedPlugin.instance?.__processDiagnostics?.() || [];
        this.pluginDiagnosticsByPlugin = {
            ...this.pluginDiagnosticsByPlugin,
            [id]: sanitized,
        };
        const reason = typeof options?.reason === "string" && options.reason.trim()
            ? options.reason.trim()
            : "refresh";
        this.tracePluginEvent(id, "diagnostics.refreshed", {
            reason,
            resources: sanitized.resources,
            runtimeSessionId: sanitized.runtimeSessionId || "",
            registeredHandlers: sanitized?.capabilities?.registeredHandlers || [],
        });
        console.info("[PLUGIN_HANDLER_REGISTRY]", JSON.stringify({
            pluginId: id,
            reason,
            resources: sanitized.resources,
            runtimeSessionId: sanitized.runtimeSessionId || "",
            registeredHandlers: sanitized?.capabilities?.registeredHandlers || [],
        }));
        return sanitized;
    },
    async getPluginDiagnostics(pluginId, options = {}) {
        const id = String(pluginId || "").trim();
        if (!id) return null;
        const refresh = options?.refresh === true || (options?.refreshIfMissing === true && !this.pluginDiagnosticsByPlugin?.[id]);
        if (refresh) {
            return this.refreshPluginDiagnostics(id, options);
        }
        return this.pluginDiagnosticsByPlugin?.[id] || null;
    },
    async resolveBackendBridgeResponse(pluginId, payload = {}, correlationId = "") {
        const caller = this.loadedPlugins?.[pluginId];
        const normalizedHandler = String(payload?.handler || "").trim();
        if (normalizedHandler === PLUGIN_TRAY_HANDLER) return pluginTray.request(pluginId, payload?.content);
        const grantedCapabilities = this.loadedPlugins?.[pluginId]?.grantedCapabilities || [];
        const diagnostics = await this.getPluginDiagnostics(pluginId, {refreshIfMissing: true, timeoutMs: 1800});
        const declaredCapabilities = Array.isArray(diagnostics?.capabilities?.declaration?.declared)
            ? diagnostics.capabilities.declaration.declared
            : [];
        const requestPayload = payload?.content && typeof payload.content === "object" ? payload.content : {};

        if (normalizedHandler === GATEWAY_HANDLER) {
            return pluginGateway({pluginId, declared: declaredCapabilities, granted: caller?.grantedCapabilities || [],
                current: () => !!caller?.ready && this.loadedPlugins?.[pluginId] === caller}, requestPayload);
        }
        if (normalizedHandler === FDO_AI_LIST_ASSISTANTS_HANDLER_ID) {
            return await handleHostAiAssistantsListRequest(requestPayload, {
                pluginId,
                grantedCapabilities,
            });
        }
        if (normalizedHandler === FDO_AI_REQUEST_HANDLER_ID) {
            return await handleHostAiRequest(requestPayload, {
                pluginId,
                grantedCapabilities,
            });
        }
        if (normalizedHandler === FDO_AUTH_START_HANDLER_ID) {
            return await handleHostAuthBrokerStartRequest(requestPayload, {
                pluginId,
                grantedCapabilities,
                declaredCapabilities,
            });
        }
        if (normalizedHandler === FDO_AUTH_REFRESH_HANDLER_ID) {
            return await handleHostAuthBrokerRefreshRequest(requestPayload, {
                pluginId,
                grantedCapabilities,
                declaredCapabilities,
            });
        }
        if (normalizedHandler === FDO_AUTH_LOGOUT_HANDLER_ID) {
            return await handleHostAuthBrokerLogoutRequest(requestPayload, {
                pluginId,
                grantedCapabilities,
                declaredCapabilities,
            });
        }
        if (normalizedHandler === FDO_SESSION_REQUEST_HANDLER_ID) {
            return await handleHostSessionRequest(requestPayload, {
                pluginId,
                grantedCapabilities,
                declaredCapabilities,
            });
        }
        if (normalizedHandler === FDO_BROWSER_OPEN_HANDLER_ID) {
            return await handleHostBrowserOpenRequest(requestPayload, {
                pluginId,
                openExternal: (url) => shell.openExternal(url),
            });
        }

        const privilegedPayload = requestPayload?.request ?? requestPayload;
        if (
            normalizedHandler === HOST_PRIVILEGED_HANDLER
            || normalizedHandler === SDK_PRIVILEGED_ACTION_HANDLER
            || !normalizedHandler
        ) {
            return await executeHostPrivilegedAction(privilegedPayload || {}, {
                pluginId,
                correlationId,
                grantedCapabilities,
                runGit: plan => runGitWithProfiles(pluginId, plan, correlationId),
                onAudit: (event) => {
                    this.recordPrivilegedAudit(pluginId, event);
                    console.info("[PLUGIN_PRIVILEGED_AUDIT]", JSON.stringify(event));
                },
                approvalSessionStore: this.getPrivilegedApprovalSession(pluginId),
                confirmPrivilegedAction: async ({title, message: confirmMessage, detail, confirmLabel, cancelLabel, action}) => {
                    if (process.env.FDO_E2E === "1") {
                        const confirmMode = String(process.env.FDO_E2E_PRIVILEGED_CONFIRM_MODE || "").toLowerCase().trim();
                        if (confirmMode === "approve") {
                            return true;
                        }
                        if (confirmMode === "deny") {
                            return false;
                        }
                        if (process.env.FDO_E2E_AUTO_APPROVE_PRIVILEGED !== "0") {
                            return true;
                        }
                    }
                    const defaultTitle = action === HOST_PRIVILEGED_ACTION_SYSTEM_PROCESS_EXEC
                        ? "Confirm Scoped Process Execution"
                        : action === HOST_PRIVILEGED_ACTION_SYSTEM_CLIPBOARD_READ
                            ? "Confirm Clipboard Read"
                            : action === HOST_PRIVILEGED_ACTION_SYSTEM_CLIPBOARD_WRITE
                                ? "Confirm Clipboard Write"
                                : "Confirm Privileged Plugin Action";
                    const defaultMessage = action === HOST_PRIVILEGED_ACTION_SYSTEM_PROCESS_EXEC
                        ? "Plugin requests running an approved external tool"
                        : action === HOST_PRIVILEGED_ACTION_SYSTEM_CLIPBOARD_READ
                            ? "Plugin requests reading text from the host clipboard"
                            : action === HOST_PRIVILEGED_ACTION_SYSTEM_CLIPBOARD_WRITE
                                ? "Plugin requests writing text to the host clipboard"
                                : "Plugin requests a privileged host action";
                    const result = await Promise.race([
                        dialog.showMessageBox({
                            type: "warning",
                            title: title || defaultTitle,
                            message: confirmMessage || defaultMessage,
                            detail: detail || "",
                            buttons: [cancelLabel || "Cancel", confirmLabel || "Apply"],
                            cancelId: 0,
                            defaultId: 1,
                            noLink: true,
                        }),
                        new Promise((resolve) => setTimeout(() => resolve({response: 0}), 45000)),
                    ]);
                    return result.response === 1;
                },
            });
        }

        return {
            ok: false,
            correlationId,
            code: "BACKEND_BRIDGE_HANDLER_UNSUPPORTED",
            error: `Unsupported backend bridge handler "${normalizedHandler}".`,
        };
    },
    capturePluginCodeSnapshot(pluginHome, options = {}) {
        const {
            maxFiles = 2000,
        } = options;
        const snapshot = new Map();
        let scannedFiles = 0;
        let truncated = false;

        const visit = (currentPath) => {
            if (truncated) return;
            const entries = readdirSync(currentPath, {withFileTypes: true});
            for (const entry of entries) {
                if (truncated) break;
                if (entry.name === ".git" || entry.name === "node_modules") {
                    continue;
                }
                const fullPath = path.join(currentPath, entry.name);
                const relPath = path.relative(pluginHome, fullPath);
                if (entry.isDirectory()) {
                    visit(fullPath);
                    continue;
                }
                if (!entry.isFile()) {
                    continue;
                }
                scannedFiles += 1;
                if (scannedFiles > maxFiles) {
                    truncated = true;
                    break;
                }
                const stats = statSync(fullPath);
                snapshot.set(relPath, {size: stats.size, mtimeMs: stats.mtimeMs});
            }
        };

        try {
            visit(pluginHome);
        } catch (error) {
            return {
                ok: false,
                error: error?.message || String(error),
                snapshot: new Map(),
                truncated: false,
            };
        }

        return {
            ok: true,
            snapshot,
            truncated,
        };
    },
    maybeWarnPluginCodeMutation(id, pluginHome) {
        if (app.isPackaged || !pluginHome) {
            return;
        }
        const beforeCapture = this.pluginCodeSnapshots[id];
        delete this.pluginCodeSnapshots[id];
        if (!beforeCapture?.ok || !beforeCapture.snapshot) {
            return;
        }

        const afterCapture = this.capturePluginCodeSnapshot(pluginHome);
        if (!afterCapture.ok) {
            return;
        }

        const before = beforeCapture.snapshot;
        const after = afterCapture.snapshot;
        const changed = [];

        for (const [filePath, stat] of after.entries()) {
            const prev = before.get(filePath);
            if (!prev || prev.size !== stat.size || Math.floor(prev.mtimeMs) !== Math.floor(stat.mtimeMs)) {
                changed.push(filePath);
                if (changed.length >= 8) break;
            }
        }
        if (changed.length < 8) {
            for (const filePath of before.keys()) {
                if (!after.has(filePath)) {
                    changed.push(filePath);
                    if (changed.length >= 8) break;
                }
            }
        }

        if (changed.length === 0) {
            return;
        }
        if (this.pluginCodeMutationNotified[id]) {
            return;
        }
        this.pluginCodeMutationNotified[id] = true;

        const suffix = changed.length > 3 ? "…" : "";
        const sample = changed.slice(0, 3).join(", ");
        NotificationCenter.addNotification({
            source: "plugins",
            title: `${pluginDisplayName(new PluginORM(this.pluginConfigFile).getPlugin(id))} changed its installed code`,
            details: `Plugin ID: ${id}\nThe plugin wrote to PLUGIN_CODE_HOME. Maintainers should use PLUGIN_HOME for writable state. Changed files: ${sample}${suffix}`,
            actions: [{kind: "manage-plugin", pluginId: id}],
            message: "Files changed inside the signed installation. A future launch may fail signature verification. Review the plugin before restarting it.",
            type: "warning",
        });
    },
    async loadPlugins() {
        const userORM = new UserORM(this.userConfigFile);
        const plugins = userORM.getActivatedPlugins();

        const loadPromises = plugins.map((id) => this.loadPlugin(id));

        // Each failure already has a named, actionable incident.
        await Promise.allSettled(loadPromises);
    },

    async compileRuntimeBundle(id, plugin, result, notificationContext, displayName) {
        let runtimeBundle = null, failure = null;
        try {
            runtimeBundle = result.registry ? await buildPluginRuntimeBundle(id, plugin.home, {verifiedFiles: result.verifiedFiles}) : await buildPluginRuntimeBundle(id, plugin.home);
        } catch (error) {failure = error;}
        if (runtimeBundle?.entry) return runtimeBundle;
        if (result.registry) {
            throw failure
                ? new Error('Registry plugins must compile from verified source; stale bundle fallback is disabled.', {cause: failure})
                : new Error('Verified registry source could not be compiled.');
        }
        if (failure) {
            this.tracePluginEvent(id, "runtime.bundle_rebuild_failed", {
                error: failure?.message || String(failure),
            });
            NotificationCenter.addNotification({
                ...notificationContext,
                title: `${displayName}: runtime compilation failed`,
                message: "FDO will try the previously compiled bundle. If the plugin does not open, review its logs or rebuild it.",
                details: `Plugin ID: ${id}\n${failure.message || failure}`,
                type: "warning",
            });
        }
        return null;
    },

    registryInstallHolds: new Set(),
    holdRegistryInstall(ids) {
        for (const id of ids) this.registryInstallHolds.add(id);
        return () => {for (const id of ids) this.registryInstallHolds.delete(id);};
    },
    async loadPlugin(id) {
        if(this.drainingPlugins[id])await this.drainingPlugins[id];
        if (this.registryInstallHolds.has(id)) return {success: false, error: 'Wait for the stack installation to finish before starting this plugin.'};
        this.tracePluginEvent(id, "load.requested");
        if (this.pendingUnloadTimers[id]) {
            clearTimeout(this.pendingUnloadTimers[id]);
            delete this.pendingUnloadTimers[id];
        }
        if (this.isPluginProcessAlive(id)) {
            return { success: true };
        }

        if (this.loadingPlugins[id]) {
            return { success: true };
        }

        this.setPluginLoading(id, true);
        delete this.lastUnloadByPlugin[id];
        const epoch = (this.pluginProcessEpoch[id] || 0) + 1;
        const sessionSequence = (this.pluginSessionCounter[id] || 0) + 1;
        this.pluginSessionCounter[id] = sessionSequence;
        const sessionId = `${id}:${epoch}:${sessionSequence}:${Date.now()}`;
        this.pluginProcessEpoch[id] = epoch;
        this.tracePluginEvent(id, "load.epoch", {epoch, sessionId});
        console.info("[PLUGIN_SESSION_START]", JSON.stringify({pluginId: id, epoch, sessionId}));

        const pluginORM = new PluginORM(this.pluginConfigFile);
        const plugin = pluginORM.getPlugin(id);
        const displayName = pluginDisplayName(plugin);
        const notificationContext = {source: "plugins", groupKey: `plugin-runtime:${id}`, details: `Plugin ID: ${id}`, actions: [{kind: "manage-plugin", pluginId: id}, {kind: "open-plugin-logs", pluginId: id}]};

        try {
            const result = await Certs.verifyPlugin(plugin.home, {registryOrigin: plugin.registry?.origin});
            if (!result.success) {
                delete this.pluginCodeSnapshots[id];
                this.setPluginLoading(id, false);
                this.tracePluginEvent(id, "load.verification_failed", {error: result.error});
                this.sendToMainWindow(PluginChannels.on_off.UNLOADED, {
                    id,
                    reason: "verification_failed",
                    notificationReported: true,
                    message: result.error,
                });
                NotificationCenter.addNotification(failureNotification({...notificationContext, source: "security", title: `${displayName} was blocked by signature verification`, message: "The installed plugin could not be verified and was not started. Review its signer in Manage Plugins. Reinstall from a trusted source if its files changed.", error: result.error}));
                return { success: false, error: result.error, notified: true };
            }

            const compatibility = installedPluginCompatibility(plugin.home, plugin.entry);
            assertPluginCompatibility(compatibility);
            if (compatibility.status === 'unverified') {
                NotificationCenter.addNotification({...notificationContext, type: 'warning', title: `${displayName}: supported FDO versions unknown`,
                    message: `${compatibility.summary} ${compatibility.remediation}`});
            }
            const runtimeBundle = await this.compileRuntimeBundle(id, plugin, result, notificationContext, displayName);
            let runtimeEntry = runtimeBundle?.entry || plugin.entry;
            const hostNodeModulesPath = runtimeBundle?.entry
                ? runtimeBundle.nodeModulesPath || getHostPluginNodeModulesPath()
                : getHostPluginNodeModulesPath();
            if (typeof runtimeEntry === "string" && !path.isAbsolute(runtimeEntry)) {
                runtimeEntry = path.join(plugin.home, runtimeEntry);
            }

            const userDataRoot = process.env.FDO_E2E_USER_DATA_DIR || app.getPath("userData");
            const pluginDataHome = path.join(userDataRoot, "plugin-data", id);
            mkdirSync(pluginDataHome, {recursive: true, mode: 0o700});
            if (!app.isPackaged) {
                this.pluginCodeSnapshots[id] = this.capturePluginCodeSnapshot(plugin.home);
            }
            const grantedCapabilities = resolveHostGrantedCapabilities({
                pluginCapabilities: plugin?.capabilities || [],
            });
            const runtimePolicy = buildPluginRuntimePolicy(grantedCapabilities);
            const bootstrapEntry = ensurePluginRuntimeBootstrap(id);
            const workerEnv = buildPluginWorkerEnvironment({
                pluginHome: pluginDataHome, pluginCodeHome: plugin.home,
                runtimeEntry, bootstrapEntry, nodeModulesPath: hostNodeModulesPath,
                grantedCapabilities, runtimePolicy,
            });
            mkdirSync(workerEnv.TMPDIR, {recursive: true, mode: 0o700});

            const child = utilityProcess.fork(bootstrapEntry, [], {
                serviceName: `plugin-${id}`,
                cwd: pluginDataHome,
                stdio: "pipe",
                env: workerEnv,
            });
            child.__drainStorage = () => drainWorkerStorage(child);
            const hostEndpoint = createHostServiceEndpoint(id);
            const sharedEndpoint = getSharedLogicBroker().bind(id, child, sessionId);
            const current = () => this.loadedPlugins[id]?.instance === child && this.pluginProcessEpoch[id] === epoch;
            const grants = () => resolveHostGrantedCapabilities({
                pluginCapabilities: new PluginORM(this.pluginConfigFile).getPlugin(id)?.capabilities || [],
            });
            const confirmBrowser = async (context, click, persistent = false) => {
                const {assistant, server} = context.selection;
                const result = await dialog.showMessageBox({
                    type: 'warning', title: 'Plugin browser access', signal: context.signal,
                    message: click ? `Click “${click.label}” on ${click.origin}?` : 'Analyze a browser tab with this assistant?',
                    detail: [
                        `Plugin: ${id}`, `Assistant: ${assistant.name} (${assistant.model})`, context.pickedTab?.read ? 'Isolated Playwright browser' : `MCP: ${server.name}`,
                        !click && `Browser: ${browserName(server.browserChannel)} · Profile: ${profileOf(server)}`,
                        click ? 'This action can change the page or submit data. Only approve a button you recognize.'
                            : 'Choose one tab in the selected browser. FDO checks the page and shows its origin to the plugin. Analysis shares its origin, structure, page metrics and control labels with the assistant. Avoid sensitive tabs.',
                        persistent && 'This plugin can request fresh snapshots from the selected tab on the same site until you disconnect or close the plugin.',
                        !click && (context.access === 'interact' ? 'Each requested click needs approval.' : 'Read-only access.'),
                    ].filter(Boolean).join('\n'),
                    buttons: ['Cancel', click ? 'Click once' : 'Choose tab'], defaultId: 0, cancelId: 0, noLink: true,
                });
                return result.response === 1;
            };
            const hostPaths = [app.getAppPath(), app.getPath('userData'), process.resourcesPath, process.execPath];
            const ai = createPluginAiEndpoint({
                current, grants, inventory: pluginAiInventory,
                createBrowsers: options => createBrowserSessions({
                    ...options, approve: context => approveBrowserPage(id, context),
                }),
                declared: () => {
                    const info = this.pluginDiagnosticsByPlugin?.[id];
                    return info?.runtimeSessionId === sessionId ? info.capabilities.declaration.declared : [];
                },
                run: context => runPluginAI({
                    ...context, hostPaths,
                    picker, confirm: click => confirmBrowser(context, click),
                }),
            });
            const desktop = createDesktopSessions({
                pluginId: id, authorized: () => ai.authorized('desktop'), inventory: desktopInventory,
                run: context => runPluginAI({...context, hostPaths}),
                confirm: confirmDesktopAction,
            });
            child.__closeDesktop = desktop.close;
            const picker = createTabPicker({
                authorize: ai.authorized, inventory: pluginAiInventory,
                confirm: context => confirmBrowser(context, null, true),
                onExtensionError: (code, profile, browser) => {
                    if (!current()) return;
                    void dialog.showMessageBox({
                        type: 'warning', title: 'Playwright connection',
                        message: code === 'EXTENSION_MISSING'
                            ? `Playwright could not find its extension in ${browser} profile “${profile}”.`
                            : `The Playwright extension in ${browser} profile “${profile}” did not respond.`,
                        detail: 'Open AI Extensions → MCP Tools → Tools and settings. Select the browser and profile with Playwright installed, save MCP permissions, then retry Choose tab. Check that the extension is enabled in that profile.',
                        buttons: ['OK'],
                    }).catch(() => {});
                },
            });
            const comparison = createScriptComparison({
                testTarget: ai.testTarget,
                pluginId: id, current: () => ai.authorized('inspect') && ai.authorized('launch'),
            });
            child.__compareScript = comparison.request;
            child.__disconnectBrowser = () => { comparison.close(); ai.disconnectBrowser(); };
            child.__pickBrowserTab = data => data?.action === 'choose' && ai.busy()
                ? {phase:'failed', code:'RATE_LIMITED'}
                : picker.request(data || {});
            const processEndpoint = scopedProcessBroker.bind({
                pluginId: id, installation: plugin.home, sessionId,
                isCurrent: current, getGrants: grants,
                audit: event => {
                    this.tracePluginEvent(id, `process.${event.event}`, event);
                    // Keep actionable diagnostics for workers with a legacy SDK.
                    if (event.reason === 'CWD_OUTSIDE_ALLOWED_ROOTS') {
                        void Promise.resolve(NotificationCenter.addNotification({...notificationContext, type: 'warning',
                            groupKey: `process-cwd:${id}:${event.scopeId}`,
                            title: `${displayName} could not start a process`, message: event.message,
                        })).catch(() => {});
                    }
                },
                confirm: async preview => {
                    const result = await dialog.showMessageBox({
                        type: 'warning', ...preview, buttons: ['Cancel', 'Start'],
                        cancelId: 0, defaultId: 0, noLink: true,
                    });
                    return result.response === 1;
                },
            });
            child.__processDiagnostics = processEndpoint.diagnostics;
            const closeHostBridge = attachHostServiceBridge(child, {
                ...hostEndpoint,
                request(value, requestId) {
                    if (value?.action === 'plugins.shared') {
                        if (Object.keys(value).some(key => !['action', 'payload'].includes(key))) return Promise.reject(Object.assign(new Error('Invalid shared logic request.'), {code: 'INVALID_REQUEST'}));
                        if (value.payload?.op === 'requestAccess') {
                            if (Object.keys(value.payload).some(key => !['op','target'].includes(key))) return Promise.reject(new Error('Invalid shared-access request.'));
                            return Promise.resolve(PluginManager.requestSharedLogicAccess(id, value.payload.target));
                        }
                        return sharedEndpoint.request(value.payload);
                    }
                    return hostEndpoint.request(value, requestId);
                },
                operation(operation, value, requestId) {
                    if (operation === 'ai.operation.v1') {
                        return typeof value?.action === 'string' && value.action.startsWith('desktop.')
                            ? desktop.request(value) : ai.request(value);
                    }
                    return operation.startsWith('process.')
                        ? processEndpoint.operation(operation, value)
                        : hostEndpoint.operation(operation, value, requestId);
                },
                close() { desktop.close(); comparison.close(); picker.close(); ai.close(); processEndpoint.close(); sharedEndpoint.close(); hostEndpoint.close(); },
            });
            child.__closeHostServices = () => {invalidateHostServices(id); closeHostBridge();};

            const appendRuntimeOutput = (kind, chunk) => {
                const text = String(chunk || "").trim();
                if (!text) return;
                const buffer = this.pluginRuntimeOutputTail[id] || [];
                buffer.push(`[${kind}] ${text}`);
                if (buffer.length > 16) {
                    buffer.splice(0, buffer.length - 16);
                }
                this.pluginRuntimeOutputTail[id] = buffer;
                this.tracePluginEvent(id, "runtime.output", {
                    kind,
                    text: text.length > 500 ? `${text.slice(0, 500)}...` : text,
                });
            };

            const attachOutputStream = (stream, kind) => {
                if (!stream || typeof stream.on !== "function") {
                    return;
                }
                stream.on("data", (data) => {
                    appendRuntimeOutput(kind, data);
                });
            };

            attachOutputStream(child.stdout, "stdout");
            attachOutputStream(child.stderr, "stderr");

            const cleanup = (payload = {}) => {
                child.__stopRegistryVerification?.();
                child.__stopWatchdog?.();
                this.sendToMainWindow(PluginChannels.on_off.RESPONSIVENESS, {id, sessionId, status: 'stopped'});
                cancelPluginUiBridge(id, sessionId);
                closeHostBridge();
                if (this.pluginProcessEpoch[id] !== epoch) {
                    return;
                }

                this.setPluginLoading(id, false);
                const activeProcess = this.loadedPlugins[id]?.instance;
                if (activeProcess && activeProcess !== child) {
                    return;
                }
                pluginTray.remove(id);
                delete this.loadedPlugins[id];
                const outputTail = (this.pluginRuntimeOutputTail[id] || []).join("\n").trim();
                delete this.pluginRuntimeOutputTail[id];
                const messageWithOutput = payload.message || "";
                const message = outputTail
                    ? `${messageWithOutput}${messageWithOutput ? "\n" : ""}Runtime output:\n${outputTail}`
                    : messageWithOutput;
                const unloadPayload = {
                    id,
                    sessionId,
                    reason: payload.reason || "unloaded",
                    message,
                    code: payload.code,
                    notificationReported: payload.notify !== false,
                };
                this.maybeWarnPluginCodeMutation(id, plugin.home);
                this.lastUnloadByPlugin[id] = {
                    ...unloadPayload,
                    ts: Date.now(),
                };
                this.tracePluginEvent(id, "process.unloaded", unloadPayload);
                console.info("[PLUGIN_SESSION_END]", JSON.stringify({
                    pluginId: id,
                    sessionId,
                    reason: unloadPayload.reason || "",
                    code: unloadPayload.code ?? null,
                }));
                this.sendToMainWindow(PluginChannels.on_off.UNLOADED, unloadPayload);
                if (payload.notify !== false) {
                    NotificationCenter.addNotification(failureNotification({
                        ...notificationContext,
                        title: payload.title || `${displayName} stopped unexpectedly`,
                        message: "The plugin stopped and its actions are unavailable. Review the logs, then start it again from Manage Plugins.",
                        error: message,
                        type: payload.type || 'warning',
                    }));
                }
            };

            child.once("spawn", () => {
                if (this.pluginProcessEpoch[id] !== epoch) {
                    child.kill();
                    return;
                }

                // Guard against duplicate spawns for the same plugin id.
                // This can happen if activate is triggered repeatedly in quick succession.
                if (this.isPluginProcessAlive(id)) {
                    this.setPluginLoading(id, false);
                    child.kill();
                    return;
                }

                this.loadedPlugins[id] = {
                    instance: child,
                    home: plugin.home,
                    grantedCapabilities,
                    sessionId,
                    ready: false,
                    inited: false,
                    initRequested: false,
                    readyAt: 0,
                };
                if (result.registry) {
                    child.__stopRegistryVerification = watchRegistryPlugin({
                        isCurrent: () => this.loadedPlugins[id]?.instance === child,
                        verify: () => Certs.verifyPlugin(plugin.home, {registryOrigin: plugin.registry?.origin}),
                        blocked: verification => {
                            this.tracePluginEvent(id, 'registry.trust_blocked', {error: verification.error});
                            this.unLoadPlugin(id, {force:true, reason:'registry_verification_failed'});
                            NotificationCenter.addNotification(failureNotification({...notificationContext, source:'security', title:`${displayName} stopped by registry verification`, message:'Its certificate or publication is revoked, expired or could not be checked.', error:verification.error}));
                        },
                    });
                }
                this.tracePluginEvent(id, "process.spawned", {sessionId});
                this.setPluginLoading(id, false);
                let readyHandshakeTimer = null;
                let readyHandshakeDeadline = null;
                const clearReadyHandshake = () => {
                    if (readyHandshakeTimer) {
                        clearInterval(readyHandshakeTimer);
                        readyHandshakeTimer = null;
                    }
                    if (readyHandshakeDeadline) {
                        clearTimeout(readyHandshakeDeadline);
                        readyHandshakeDeadline = null;
                    }
                };
                const sendReadyProbe = () => {
                    if (this.pluginProcessEpoch[id] !== epoch) {
                        clearReadyHandshake();
                        return;
                    }
                    const loadedPlugin = this.loadedPlugins[id];
                    if (!loadedPlugin || loadedPlugin.ready || child.killed) {
                        clearReadyHandshake();
                        return;
                    }
                    try {
                        child.postMessage(createHostPluginMessage("PLUGIN_READY"));
                    } catch (_) {
                        // Let child error/exit paths handle cleanup.
                    }
                };

                child.on("message", (message) => {
                    const activeSessionId = this.getLoadedPluginSessionId(id);
                    if (this.pluginProcessEpoch[id] !== epoch || this.loadedPlugins?.[id]?.instance !== child) {
                        this.tracePluginEvent(id, "runtime.message.ignored_stale_instance", {
                            messageType: message?.type || "",
                            sessionId,
                            activeSessionId: activeSessionId || "",
                        });
                        return;
                    }
                    if (message.type === 'HOST_UI_CORRELATION_V1') {
                        child.__correlatedUi = true;
                        return;
                    }
                    if (message.type === "PLUGIN_READY") {
                        clearReadyHandshake();
                        this.setPluginReady(id);
                        void this.refreshPluginDiagnostics(id, {timeoutMs: 2500, reason: "plugin_ready"});
                        this.tracePluginEvent(id, "runtime.ready", {sessionId});
                        this.sendToMainWindow(PluginChannels.on_off.READY, id)
                        // Successful starts are quiet unless they resolve a saved runtime failure.
                        NotificationCenter.addNotification({...notificationContext, status: 'resolved', type: 'success',
                            title: `${displayName} started after an earlier failure`, message: 'The plugin process started successfully. Open the plugin to load its interface.'});
                    } else if (message.type === 'PLUGIN_INIT') {
                        if (this.loadedPlugins[id]) {
                            this.loadedPlugins[id].initRequested = false;
                            this.loadedPlugins[id].uiExtensions = {
                                quickActions: message.response?.quickActions || [],
                                sidePanelActions: message.response?.sidePanelActions || null,
                            };
                        }
                        this.setPluginInited(id);
                        void this.refreshPluginDiagnostics(id, {timeoutMs: 2500, reason: "plugin_init"});
                        this.tracePluginEvent(id, "runtime.init", {sessionId});
                        this.sendToMainWindow(PluginChannels.on_off.INIT, {...message.response, id})
                        // Host-side safety net: always request a render right after init.
                        // This avoids UI deadlocks when renderer-side render trigger is missed.
                        try {
                            postPluginRender(child);
                            console.info("[PLUGIN_RENDER_REQUEST_AFTER_INIT]", JSON.stringify({
                                pluginId: id,
                                sessionId,
                            }));
                            this.tracePluginEvent(id, "runtime.render.requested_after_init", {sessionId});
                        } catch (error) {
                            this.tracePluginEvent(id, "runtime.render.request_after_init_failed", {
                                sessionId,
                                error: error?.message || String(error),
                            });
                        }
                    } else if (message.type === 'PLUGIN_RENDER') {
                        const renderPayload = message.response;
                        const renderPayloadType = renderPayload && typeof renderPayload === "object"
                            ? `object:${Object.keys(renderPayload).join(",")}`
                            : typeof renderPayload;
                        console.info("[PLUGIN_RENDER_RESPONSE]", JSON.stringify({
                            pluginId: id,
                            sessionId,
                            payloadType: renderPayloadType,
                            hasRender: typeof renderPayload?.render === "string",
                            hasOnLoad: typeof renderPayload?.onLoad === "string",
                        }));
                        this.tracePluginEvent(id, "runtime.render", {sessionId});
                        this.sendToMainWindow(PluginChannels.on_off.RENDER, {
                            id,
                            sessionId,
                            content: message.response,
                            renderRequest: consumePluginRenderRequest(child),
                        })
                    } else if (message.type === 'UI_MESSAGE' && !message.requestId) {
                        this.tracePluginEvent(id, "runtime.ui_message", {sessionId});
                        this.sendToMainWindow(PluginChannels.on_off.UI_MESSAGE, {
                            id,
                            sessionId,
                            content: message.response,
                        })
                    } else if (message.type === BACKEND_BRIDGE_REQUEST) {
                        const requestId = typeof message.requestId === "string" ? message.requestId : "";
                        const payload = message.message || {};
                        const correlationId = typeof payload?.content?.correlationId === "string" && payload.content.correlationId.trim()
                            ? payload.content.correlationId.trim()
                            : `priv-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
                        this.tracePluginEvent(id, "runtime.backend_bridge_request", {
                            requestId,
                            handler: payload?.handler || "",
                            correlationId,
                            sessionId,
                        });
                        Promise.resolve().then(() => this.resolveBackendBridgeResponse(id, payload, correlationId)).then((response) => {
                            if (this.loadedPlugins[id]?.instance !== child) return;
                            postPluginMessage(child, createHostPluginMessage(BACKEND_BRIDGE_RESPONSE, {
                                requestId,
                                response,
                            }));
                            this.tracePluginEvent(id, "runtime.backend_bridge_response", {
                                requestId,
                                correlationId: response?.correlationId || correlationId,
                                code: response?.code || "",
                                ok: response?.ok,
                                sessionId,
                            });
                        }).catch((error) => {
                            if (this.loadedPlugins[id]?.instance !== child) return;
                            const failure = {
                                ok: false,
                                correlationId,
                                error: error?.message || String(error),
                                code: error?.code || "HOST_ACTION_FAILED",
                            };
                            postPluginMessage(child, createHostPluginMessage(BACKEND_BRIDGE_RESPONSE, {
                                requestId,
                                response: failure,
                            }));
                            this.tracePluginEvent(id, "runtime.backend_bridge_error", {
                                requestId,
                                correlationId,
                                code: failure.code,
                                error: failure.error,
                                sessionId,
                            });
                        }).catch(() => {});
                    }
                });

                sendReadyProbe();
                readyHandshakeTimer = setInterval(sendReadyProbe, 320);
                readyHandshakeDeadline = setTimeout(() => {
                    const loadedPlugin = this.loadedPlugins[id];
                    if (!loadedPlugin || loadedPlugin.ready) {
                        clearReadyHandshake();
                        return;
                    }
                    clearReadyHandshake();
                    try {
                        child.kill();
                    } catch (_) {
                        // Ignore kill errors; cleanup is handled via exit/error.
                    }
                }, 12000);

                child.once("exit", () => {
                    clearReadyHandshake();
                });
                child.once("error", () => {
                    clearReadyHandshake();
                });
            });

            child.once("error", (err) => {
                cleanup({
                    reason: "process_error",
                    message: err?.message || String(err),
                    title: `${displayName} encountered a runtime error`,
                    type: "danger",
                });
            });

            child.once("exit", (code) => {
                cleanup({
                    reason: "process_exit",
                    code,
                    message: `Exit code ${code}`,
                    title: `${displayName} stopped unexpectedly`,
                    type: code === 0 ? "warning" : "danger",
                });
            });

            return { success: true };
        } catch (err) {
            delete this.pluginCodeSnapshots[id];
            this.setPluginLoading(id, false);
            this.tracePluginEvent(id, "load.failed", {error: err?.message || String(err)});
            if (process.platform === 'darwin' && err.code === 'EPERM') {
                const result = await dialog.showMessageBox({
                    type: 'error',
                    title: 'Permission Denied',
                    message: `macOS has blocked access for ${displayName}:\n${plugin.home}\n\nPlease grant access in System Settings > Privacy & Security > Files and Folders.`,
                    buttons: ['Open Settings', 'Cancel'],
                    defaultId: 0
                });

                if (result.response === 0) {
                    await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders');
                }
                NotificationCenter.addNotification(failureNotification({...notificationContext, source: 'security', title: `macOS blocked file access for ${displayName}`,
                    message: 'Review System Settings → Privacy & Security → Files and Folders, then try starting this plugin again.', error: err}));
                return {success: false, error: err.message, notified: true};
            } else {
                NotificationCenter.addNotification(failureNotification({...notificationContext, title: `Couldn’t start ${displayName}`, message: err.code === 'PLUGIN_HOST_INCOMPATIBLE' ? err.message : "The plugin did not start. Review its logs and permissions in Manage Plugins, then try again.", error: err}));
                this.sendToMainWindow(PluginChannels.on_off.UNLOADED, {
                    id,
                    reason: "load_failed",
                    notificationReported: true,
                    message: err?.message || String(err),
                });
                return {success: false, error: err.message, code: err.code, compatibility: err.compatibility, notified: true};
            }
        }
    },

    setPluginReady(id) {
        if (!this.loadedPlugins[id]) return;
        this.loadedPlugins[id].ready = true;
        this.loadedPlugins[id].readyAt = Date.now();
        const worker = this.loadedPlugins[id];
        if (!worker.instance.__stopWatchdog && typeof worker.instance.on === 'function' && typeof worker.instance.off === 'function') {
            worker.responsiveness = {status: 'responsive', missed: 0, checkedAt: Date.now()};
            worker.instance.__stopWatchdog = watchPluginWorker(worker.instance, status => {
                if (this.loadedPlugins[id] !== worker) return;
                worker.responsiveness = status;
                this.tracePluginEvent(id, 'worker.responsiveness', {...status, sessionId: worker.sessionId});
                this.sendToMainWindow(PluginChannels.on_off.RESPONSIVENESS, {id, sessionId: worker.sessionId, ...status});
            });
        }
        this.setPluginLoading(id, false);
    },
    setPluginInited(id) {
        if (this.loadedPlugins[id]) {
            this.loadedPlugins[id].inited = true;
            this.setPluginLoading(id, false);
        }
    },
    getLoadedPlugin(id) {
        return this.loadedPlugins[id];
    },
    getLoadedPluginSessionId(id) {
        return this.loadedPlugins[id]?.sessionId || "";
    },
    getLoadedPluginInstance(id) {
        return this.loadedPlugins[id]?.instance;
    },
    getLoadedPluginReady(id) {
        return this.loadedPlugins[id]?.ready;
    },
    getLoadedPluginInited(id) {
        return this.loadedPlugins[id]?.inited;
    },
    async restartPlugin(id, expectedSessionId) {
        if (restartingPlugins.has(id)) return restartingPlugins.get(id);
        const worker = this.loadedPlugins[id];
        if (!worker || !expectedSessionId || worker.sessionId !== expectedSessionId) {
            return {success: false, code: 'PLUGIN_BACKEND_STALE_SESSION', error: 'Plugin session changed. Refresh its status before restarting.'};
        }
        if (!allowPluginRestart(id)) return {success: false, code: 'PLUGIN_RESTART_LIMIT', error: 'Restart limit reached (3 attempts per 10 minutes).'};
        const work = Promise.resolve().then(async () => {
            if (this.loadedPlugins[id] !== worker) return {success: false, code: 'PLUGIN_BACKEND_STALE_SESSION', error: 'Plugin session changed before restart.'};
            await this.unLoadPlugin(id, {force: true, reason: 'unresponsive_restart'});
            return await this.loadPlugin(id);
        }).catch(() => ({success: false, error: 'Plugin restart failed. Review runtime output.'}))
            .finally(() => restartingPlugins.delete(id));
        restartingPlugins.set(id, work);
        return work;
    },
    unLoadPlugins() {
        for(const id in this.loadedPlugins) {
            this.unLoadPlugin(id);
        }
        Object.keys(this.loadingPlugins || {}).forEach((id) => this.setPluginLoading(id, false));
    },
    unLoadPlugin(id, options = {}) {
        const { force = false, reason = "manual_unload" } = options || {};
        // Revoke immediately even when normal UI unloading is deferred.
        invalidateHostServices(id);
        this.loadedPlugins[id]?.instance.__closeHostServices?.();
        if (!this.loadedPlugins[id]) {
            this.setPluginLoading(id, false);
        }
        if (this.loadedPlugins[id]) {
            const pluginHome = this.loadedPlugins[id]?.home;
            const sessionId = this.loadedPlugins[id]?.sessionId || "";
            const readyAt = this.loadedPlugins[id]?.readyAt || 0;
            const elapsed = Date.now() - readyAt;
            if (!force && readyAt > 0 && elapsed < 1800) {
                const remaining = Math.max(0, 1800 - elapsed);
                this.tracePluginEvent(id, "unload.deferred", {remainingMs: remaining});
                if (this.pendingUnloadTimers[id]) {
                    clearTimeout(this.pendingUnloadTimers[id]);
                }
                this.pendingUnloadTimers[id] = setTimeout(() => {
                    delete this.pendingUnloadTimers[id];
                    this.unLoadPlugin(id, { force: true, reason });
                }, remaining + 20);
                return;
            }
            if (this.pendingUnloadTimers[id]) {
                clearTimeout(this.pendingUnloadTimers[id]);
                delete this.pendingUnloadTimers[id];
            }
            this.pluginProcessEpoch[id] = (this.pluginProcessEpoch[id] || 0) + 1;
            const removedHandlers = Array.isArray(this.pluginDiagnosticsByPlugin?.[id]?.capabilities?.registeredHandlers)
                ? [...this.pluginDiagnosticsByPlugin[id].capabilities.registeredHandlers]
                : [];
            const child = this.loadedPlugins[id]?.instance;
            child?.__stopRegistryVerification?.();
            child?.__stopWatchdog?.();
            this.sendToMainWindow(PluginChannels.on_off.RESPONSIVENESS, {id, sessionId, status: 'stopped'});
            cancelPluginUiBridge(id, sessionId);
            if(child?.__drainStorage) {
                const draining=child.__drainStorage().then(result=>{
                    if(!result.success) {
                        this.tracePluginEvent(id,'storage.flush_failed',{code:'STORAGE_FLUSH_FAILED'});
                        console.error('[FDO_STORAGE_FLUSH_FAILED]',id,'Plugin resource cleanup or storage shutdown was not acknowledged. Check plugin diagnostics.');
                    }
                }).catch(()=>{console.error('[FDO_STORAGE_FLUSH_FAILED]',id);}).finally(()=>{
                    child.kill();if(this.drainingPlugins[id]===draining)delete this.drainingPlugins[id];
                });
                this.drainingPlugins[id]=draining;
            } else child?.kill();
            this.setPluginLoading(id, false);
            pluginTray.remove(id);
            delete this.loadedPlugins[id];
            delete this.pluginDiagnosticsByPlugin[id];
            delete this.pluginRuntimeOutputTail[id];
            this.clearPrivilegedApprovalSession(id);
            this.sendToMainWindow(PluginChannels.on_off.UNLOADED, {
                id,
                sessionId,
                reason,
                message: "",
            });
            this.tracePluginEvent(id, "unload.manual", {
                sessionId,
                reason,
                removedHandlers,
            });
            console.info("[PLUGIN_HANDLER_REGISTRY_CLEAR]", JSON.stringify({
                pluginId: id,
                sessionId,
                reason,
                removedHandlers,
            }));
            this.lastUnloadByPlugin[id] = {
                id,
                sessionId,
                reason,
                message: "",
                ts: Date.now(),
            };
            // Best-effort dev-only warning for plugins mutating code directories.
            setTimeout(() => {
                this.maybeWarnPluginCodeMutation(id, pluginHome);
            }, 220);
        }
        return this.drainingPlugins[id];
    },
    async drainPluginWorkers() {
        for(const id of Object.keys(this.loadedPlugins))this.unLoadPlugin(id,{force:true,reason:'host_shutdown'});
        await Promise.allSettled([...Object.values(this.drainingPlugins), scopedProcessBroker.close()]);
    },
    tracePluginEvent(id, event, details = {}) {
        const pluginId = String(id || "").trim();
        if (!pluginId) {
            return;
        }
        const eventName = String(event || "").trim() || "unknown";
        const bucket = this.pluginEventTraceByPlugin[pluginId] || [];
        bucket.push({
            ts: Date.now(),
            event: eventName,
            details,
        });
        if (bucket.length > 200) {
            bucket.splice(0, bucket.length - 200);
        }
        this.pluginEventTraceByPlugin[pluginId] = bucket;
    },
    getPluginEventTrace(id, options = {}) {
        const pluginId = String(id || "").trim();
        if (!pluginId) {
            return [];
        }
        const limit = Math.max(1, Math.min(200, Number(options?.limit || 80)));
        const events = this.pluginEventTraceByPlugin[pluginId] || [];
        return events.slice(-limit);
    },
    sendToMainWindow(type, ...data) {
        try {
            if (this.mainWindow && !this.mainWindow.isDestroyed()
                && this.mainWindow.webContents && !this.mainWindow.webContents.isDestroyed()) {
                this.mainWindow.webContents.send(type, ...data);
                return true;
            }
        } catch { /* Window destruction can race an asynchronous worker reply. */ }
        return false;
    },
}

configureSharedLogicAuthoringCatalog(() => PluginManager.getSharedLogicCatalog());
export default PluginManager
