import {GATEWAY_HANDLER, pluginGateway} from '../utils/ai/gateway/aiGateway';
import {checkPublishingWorkspace} from '../utils/plugins/publishing/publishingWorkspace';
import {folderReplacement} from '../utils/plugins/importing/folderReplacement';
import {COMPARE_SCRIPT} from '../utils/plugins/runtime/userscriptComparison';
import {PICK_TAB} from '../utils/plugins/runtime/pluginTabPicker';
import {reviewUserscript, TEST_SCRIPT, SAVE_SCRIPT} from '../utils/plugins/runtime/userscriptReview';
import {randomUUID} from 'node:crypto';
import {createRegistryInstallStore} from '../utils/plugins/importing/registryInstallStore';
import {buildWorkspace} from '../utils/plugins/runtime/buildWorkspace';
import {inspectPluginFolder, installPluginFolder} from '../utils/plugins/importing/pluginFolderImport';
import {registerPluginExportHandlers} from './pluginExport';
import {assertPluginCompatibility} from '../utils/sdk/pluginCompatibility';
import {installedPluginCompatibility, inspectPluginCompatibility} from '../utils/sdk/pluginCompatibilityHost';
import {validateNewPluginName} from '../utils/plugins/authoring/pluginNameValidation';
import {pluginDisplayName} from '../utils/desktop/notificationContent';
import {requestPluginUiMessage} from '../utils/plugins/runtime/pluginUiRequest';
import {createPluginUiLifecycleRecorder} from '../utils/plugins/runtime/pluginUiLifecycleRecorder';
import {postPluginRender} from '../utils/plugins/runtime/pluginRenderRequests';
import {typecheckPluginWorkspace} from '../utils/sdk/pluginWorkspaceTypecheck';
import {normalizePluginDoctorPresentation} from './pluginDoctorPresentation';
import {app, BrowserWindow, dialog, ipcMain, shell} from "electron";
import {pluginTray, PLUGIN_TRAY_HANDLER} from '../utils/plugins/runtime/pluginTray';
import ValidatePlugin from "../components/plugin/ValidatePlugin";
import {rmSync, chmodSync, existsSync, statSync} from "node:fs";
import {readFile, readdir, stat} from 'node:fs/promises';
import Module from 'node:module';
import PluginORM from "../utils/persistence/PluginORM";
import {capability as sharedCapability, target as validateSharedTarget} from '../utils/plugins/runtime/sharedLogicContracts.cjs';
import {PLUGINS_DIR, PLUGINS_REGISTRY_FILE, USER_CONFIG_FILE} from "../main.js";
import {invalidateHostServices, removeHostServices} from '../utils/hostServices/runtime';
import generatePluginName from "../components/editor/utils/generatePluginName";
import path from "node:path";
import UserORM from "../utils/persistence/UserORM";
import PluginManager from "../utils/plugins/runtime/PluginManager";
import {PluginChannels} from "./channels";
import ensureAndWrite from "../utils/filesystem/ensureAndWrite";
import {Certs} from "../utils/system/certs";
import {syncPluginDir} from "../utils/plugins/runtime/syncPluginDir";
import {NotificationCenter} from "../utils/desktop/NotificationCenter";
import {editorWorkspaceId} from './codingMemory';
import {editorWindow} from "../utils/desktop/editorWindow";
import {getIgnoreInstance} from "../utils/filesystem/getIgnoreInstance";
import {getAllFilesWithIgnorance} from "../utils/filesystem/getAllFilesWithIgnorance";
import * as stream from "node:stream";

import {v4 as uuidv4} from 'uuid';

import {ZipArchive} from "archiver"
import {extractMetadata} from "../utils/plugins/runtime/extractMetadata";
import {normalizeAndValidatePluginMetadata} from "../utils/plugins/runtime/pluginMetadataContract";
import {runPluginWorkspaceTests} from "../utils/plugins/runtime/pluginTestRunner";
import {buildPluginInitPayload, resolveHostGrantedCapabilities} from "../utils/plugins/security/pluginRuntimeSecurity";
import {buildPluginRuntimeAuthoringContext} from '../utils/plugins/authoring/pluginRuntimeAuthoringContext';
import {HANDSHAKE_API_INCOMPATIBLE} from "../utils/sdk/pluginHandshakeCompatibility";
import {
    executeHostPrivilegedAction,
    HOST_PRIVILEGED_HANDLER,
    HOST_PRIVILEGED_ACTION_SYSTEM_CLIPBOARD_READ,
    HOST_PRIVILEGED_ACTION_SYSTEM_CLIPBOARD_WRITE,
    HOST_PRIVILEGED_ACTION_SYSTEM_PROCESS_EXEC,
} from "../utils/plugins/security/hostPrivilegedActions";
import {
    getAllHostFilesystemScopePolicies,
    getHostPluginCustomFilesystemScopes,
    getHostSharedFilesystemScopes,
    normalizeCustomFilesystemScope,
    removeHostPluginCustomFilesystemScopes,
    sanitizeCustomFilesystemScopeId,
    setHostPluginCustomFilesystemScopes,
    setHostSharedFilesystemScopes,
} from "../utils/plugins/security/privilegedFsScopeRegistry";
import {getAllHostNetworkScopePolicies} from "../utils/plugins/security/networkScopeRegistry";
import {
    getAllHostProcessScopePolicies,
    getHostPluginCustomProcessScopes,
    getHostSharedProcessScopes,
    normalizeCustomProcessScope,
    removeHostPluginCustomProcessScopes,
    sanitizeCustomProcessScopeId,
    setHostPluginCustomProcessScopes,
    setHostSharedProcessScopes,
} from "../utils/plugins/security/privilegedProcessScopeRegistry";
import {getPluginTrustTier, summarizePrivilegedRuntime} from "../utils/plugins/security/pluginTrustTier";
import {buildCapabilityDeclarationSummary, extractCapabilityDeclarationComparison} from "../utils/plugins/security/pluginCapabilityDeclaration";
import {
    NETWORK_CAPABILITY,
    NETWORK_DNS_CAPABILITY,
    NETWORK_HTTPS_CAPABILITY,
    NETWORK_HTTP_CAPABILITY,
    NETWORK_TCP_CAPABILITY,
    NETWORK_UDP_CAPABILITY,
    NETWORK_WEBSOCKET_CAPABILITY,
    STORAGE_CAPABILITY,
    STORAGE_JSON_CAPABILITY
} from "../utils/plugins/security/pluginCapabilities";
import {
    FDO_AI_LIST_ASSISTANTS_HANDLER_ID,
    FDO_AI_REQUEST_HANDLER_ID,
    handleHostAiAssistantsListRequest,
    handleHostAiRequest,
} from "../utils/plugins/runtime/pluginHostAi";
import {
    FDO_AUTH_LOGOUT_HANDLER_ID,
    FDO_AUTH_REFRESH_HANDLER_ID,
    FDO_AUTH_START_HANDLER_ID,
    FDO_SESSION_REQUEST_HANDLER_ID,
    handleHostAuthBrokerLogoutRequest,
    handleHostAuthBrokerRefreshRequest,
    handleHostAuthBrokerStartRequest,
    handleHostSessionRequest,
} from "../utils/plugins/runtime/pluginHostAuth";
import {FDO_BROWSER_OPEN_HANDLER_ID, handleHostBrowserOpenRequest} from "../utils/plugins/runtime/pluginHostBrowser";

function buildHostPluginMessage(message, content = undefined) {
    const envelope = { message };
    if (content !== undefined) {
        envelope.content = content;
    }
    return {
        ...envelope,
        data: envelope,
    };
}

const PLUGIN_UI_BRIDGE_TIMEOUT_MS = 15000;
const SDK_DIAGNOSTICS_HANDLER = "__sdk.getDiagnostics";
const SDK_PRIVILEGED_ACTION_HANDLER = "requestPrivilegedAction";
const privilegedEnvelopeDeprecationShown = new Set();

function getPluginRuntimeSessionId(pluginId, loadedPlugin = null) {
    if (loadedPlugin && typeof loadedPlugin?.sessionId === "string" && loadedPlugin.sessionId.trim()) {
        return loadedPlugin.sessionId.trim();
    }
    if (typeof PluginManager.getLoadedPluginSessionId === "function") {
        return String(PluginManager.getLoadedPluginSessionId(pluginId) || "").trim();
    }
    return "";
}

function normalizePluginUiBridgeResponse(response, { handlerName = "" } = {}) {
    if (response === undefined || response === null) {
        return {
            ok: false,
            error: `Plugin backend handler "${handlerName || "unknown"}" returned no response.`,
            code: "PLUGIN_BACKEND_EMPTY_RESPONSE",
        };
    }

    if (typeof response !== "object") {
        return response;
    }

    if (Object.prototype.hasOwnProperty.call(response, "ok")) {
        return response;
    }

    if (typeof response.error === "string" && response.error.trim()) {
        return {
            ok: false,
            code: response.code || "PLUGIN_BACKEND_ERROR",
            ...response,
        };
    }

    return response;
}

function extractPrivilegedActionRequestEnvelope(payload = {}) {
    const candidate = (payload && typeof payload === "object") ? payload : {};
    const nestedResult = (candidate.result && typeof candidate.result === "object") ? candidate.result : null;
    const nestedContent = (candidate.content && typeof candidate.content === "object") ? candidate.content : null;
    const nestedData = (candidate.data && typeof candidate.data === "object") ? candidate.data : null;

    let requestSource = "direct";
    let request = candidate;
    if (candidate.request) {
        request = candidate.request;
        requestSource = "request";
    } else if (nestedResult?.request) {
        request = nestedResult.request;
        requestSource = "result.request";
    } else if (nestedContent?.request) {
        request = nestedContent.request;
        requestSource = "content.request";
    } else if (nestedData?.request) {
        request = nestedData.request;
        requestSource = "data.request";
    }

    const correlationId = (
        candidate.correlationId
        || nestedResult?.correlationId
        || nestedContent?.correlationId
        || nestedData?.correlationId
        || ""
    );

    return {
        request,
        correlationId: typeof correlationId === "string" ? correlationId.trim() : "",
        requestSource,
    };
}

function isForwardedPrivilegedBridgeFailure(payload = {}) {
    if (!payload || typeof payload !== "object") {
        return false;
    }
    const hasAction = typeof payload.action === "string" && payload.action.trim();
    if (hasAction) {
        return false;
    }
    const hasCode = typeof payload.code === "string" && payload.code.trim();
    const hasError = typeof payload.error === "string" && payload.error.trim();
    return payload.ok === false || payload.success === false || hasCode || hasError;
}

function normalizeForwardedPrivilegedBridgeFailure(payload = {}, fallbackCorrelationId = "") {
    const rawCode = typeof payload?.code === "string" ? payload.code.trim() : "";
    const rawError = typeof payload?.error === "string" ? payload.error.trim() : "";
    const rawCorrelationId = typeof payload?.correlationId === "string" ? payload.correlationId.trim() : "";
    const code = rawCode || "PLUGIN_BACKEND_HANDLER_FAILED";
    const error = rawError || "Plugin backend handler failed before building privileged request.";
    const correlationId = rawCorrelationId || String(fallbackCorrelationId || "").trim();

    return {
        ok: false,
        code,
        error,
        correlationId,
    };
}

function toCapabilitySet(capabilities = []) {
    return new Set((Array.isArray(capabilities) ? capabilities : [])
        .filter((value) => typeof value === "string" && value.trim())
        .map((value) => value.trim()));
}

function didStorageCapabilityFamilyChange(previousCapabilities = [], nextCapabilities = []) {
    const previousSet = toCapabilitySet(previousCapabilities);
    const nextSet = toCapabilitySet(nextCapabilities);
    const previousStorageBase = previousSet.has(STORAGE_CAPABILITY);
    const previousStorageJson = previousSet.has(STORAGE_JSON_CAPABILITY);
    const nextStorageBase = nextSet.has(STORAGE_CAPABILITY);
    const nextStorageJson = nextSet.has(STORAGE_JSON_CAPABILITY);
    return previousStorageBase !== nextStorageBase || previousStorageJson !== nextStorageJson;
}

function didNetworkCapabilityFamilyChange(previousCapabilities = [], nextCapabilities = []) {
    const previousSet = toCapabilitySet(previousCapabilities);
    const nextSet = toCapabilitySet(nextCapabilities);
    const networkCapabilities = [
        NETWORK_CAPABILITY,
        NETWORK_HTTPS_CAPABILITY,
        NETWORK_HTTP_CAPABILITY,
        NETWORK_WEBSOCKET_CAPABILITY,
        NETWORK_TCP_CAPABILITY,
        NETWORK_UDP_CAPABILITY,
        NETWORK_DNS_CAPABILITY,
    ];
    const networkScopeCapabilities = new Set([
        ...[...previousSet].filter((capability) => capability.startsWith("system.network.scope.")),
        ...[...nextSet].filter((capability) => capability.startsWith("system.network.scope.")),
    ]);
    return networkCapabilities.some((capability) => previousSet.has(capability) !== nextSet.has(capability))
        || [...networkScopeCapabilities].some((capability) => previousSet.has(capability) !== nextSet.has(capability));
}

function uniqueNormalizedStrings(values = []) {
    return [...new Set((Array.isArray(values) ? values : [])
        .filter((value) => typeof value === "string" && value.trim())
        .map((value) => value.trim()))];
}

function uniqueAbsolutePaths(values = []) {
    return [...new Set((Array.isArray(values) ? values : [])
        .map((value) => (typeof value === "string" ? value.trim() : ""))
        .filter(Boolean)
        .map((value) => path.resolve(value))
        .filter((value) => path.isAbsolute(value)))];
}

function basenameWithoutPath(command = "") {
    const normalized = String(command || "").trim();
    if (!normalized) {
        return "";
    }
    return normalized.split(/[\\/]/).pop() || "";
}

function normalizeAdditionalAllowedFirstArgsByExecutableMap(values = {}) {
    return Object.fromEntries(
        Object.entries((values && typeof values === "object") ? values : {})
            .map(([executableName, firstArgs]) => [
                String(executableName || "").trim(),
                uniqueNormalizedStrings(firstArgs),
            ])
            .filter(([executableName, firstArgs]) => executableName && firstArgs.length > 0)
    );
}

function mergeAdditionalAllowedFirstArgsByExecutableMaps(...maps) {
    const accumulator = {};
    maps.forEach((map) => {
        Object.entries(normalizeAdditionalAllowedFirstArgsByExecutableMap(map)).forEach(([executableName, firstArgs]) => {
            accumulator[executableName] = uniqueNormalizedStrings([
                ...(Array.isArray(accumulator[executableName]) ? accumulator[executableName] : []),
                ...firstArgs,
            ]);
        });
    });
    return accumulator;
}

function sanitizeArgumentRulesByExecutable(rulesByExecutable = {}) {
    return Object.fromEntries(
        Object.entries((rulesByExecutable && typeof rulesByExecutable === "object") ? rulesByExecutable : {})
            .map(([executableName, rule]) => {
                const normalizedExecutableName = String(executableName || "").trim();
                if (!normalizedExecutableName) {
                    return null;
                }
                return [
                    normalizedExecutableName,
                    {
                        allowedFirstArgs: Array.isArray(rule?.allowedFirstArgs)
                            ? [...new Set(rule.allowedFirstArgs.map((value) => String(value || "").trim()).filter(Boolean))]
                            : [],
                        deniedFirstArgs: Array.isArray(rule?.deniedFirstArgs)
                            ? [...new Set(rule.deniedFirstArgs.map((value) => String(value || "").trim()).filter(Boolean))]
                            : [],
                        allowedLeadingOptions: Array.isArray(rule?.allowedLeadingOptions)
                            ? [...new Set(rule.allowedLeadingOptions.map((value) => String(value || "").trim()).filter(Boolean))]
                            : [],
                        pathRestrictedLeadingOptions: Array.isArray(rule?.pathRestrictedLeadingOptions)
                            ? [...new Set(rule.pathRestrictedLeadingOptions.map((value) => String(value || "").trim()).filter(Boolean))]
                            : [],
                    },
                ];
            })
            .filter(Boolean)
    );
}

function sanitizeArgumentPolicy(policy = {}) {
    if (!policy || typeof policy !== "object") {
        return undefined;
    }
    const version = Number.isFinite(Number(policy?.version)) && Number(policy.version) > 0
        ? Math.trunc(Number(policy.version))
        : 1;
    const mode = String(policy?.mode || "").trim();
    if (mode === "first-arg") {
        return {
            version,
            mode,
            allowedFirstArgs: Array.isArray(policy?.allowedFirstArgs)
                ? [...new Set(policy.allowedFirstArgs.map((value) => String(value || "").trim()).filter(Boolean))]
                : [],
            deniedFirstArgs: Array.isArray(policy?.deniedFirstArgs)
                ? [...new Set(policy.deniedFirstArgs.map((value) => String(value || "").trim()).filter(Boolean))]
                : [],
            allowedLeadingOptions: Array.isArray(policy?.allowedLeadingOptions)
                ? [...new Set(policy.allowedLeadingOptions.map((value) => String(value || "").trim()).filter(Boolean))]
                : [],
            pathRestrictedLeadingOptions: Array.isArray(policy?.pathRestrictedLeadingOptions)
                ? [...new Set(policy.pathRestrictedLeadingOptions.map((value) => String(value || "").trim()).filter(Boolean))]
                : [],
        };
    }
    if (mode === "first-arg-by-executable") {
        const rulesByExecutable = sanitizeArgumentRulesByExecutable(policy?.rulesByExecutable);
        return {
            version,
            mode,
            rulesByExecutable,
        };
    }
    return undefined;
}

function resolveScopeArgumentPolicy(scopePolicy = {}) {
    return sanitizeArgumentPolicy(scopePolicy?.argumentPolicy || scopePolicy?.validateArgs?.argumentPolicy);
}

function sanitizeScopePolicy(policy = {}) {
    const sanitizedArgumentPolicy = sanitizeArgumentPolicy(policy?.argumentPolicy || policy?.validateArgs?.argumentPolicy);
    return {
        scope: typeof policy.scope === "string" ? policy.scope : "",
        kind: typeof policy.kind === "string" ? policy.kind : "",
        title: typeof policy.title === "string" ? policy.title : "",
        category: typeof policy.category === "string" ? policy.category : "",
        description: typeof policy.description === "string" ? policy.description : "",
        fallback: policy.fallback === true,
        userDefined: policy.userDefined === true,
        shared: policy.shared === true,
        ownerType: typeof policy.ownerType === "string" ? policy.ownerType : "",
        ownerPluginId: typeof policy.ownerPluginId === "string" ? policy.ownerPluginId : "",
        requireConfirmation: policy.requireConfirmation === true,
        ...(policy.kind === "process" ? {reuseElevation: policy.reuseElevation === true} : {}),
        policyVersion: (Number.isFinite(Number(policy.policyVersion)) && Number(policy.policyVersion) > 0)
            ? Math.trunc(Number(policy.policyVersion))
            : undefined,
        allowedRoots: Array.isArray(policy.allowedRoots) ? [...policy.allowedRoots] : undefined,
        allowedOperationTypes: Array.isArray(policy.allowedOperationTypes) ? [...policy.allowedOperationTypes] : undefined,
        allowedExecutables: Array.isArray(policy.allowedExecutables) ? [...policy.allowedExecutables] : undefined,
        allowedCwdRoots: Array.isArray(policy.allowedCwdRoots) ? [...policy.allowedCwdRoots] : undefined,
        allowedEnvKeys: Array.isArray(policy.allowedEnvKeys) ? [...policy.allowedEnvKeys] : undefined,
        additionalAllowedFirstArgs: Array.isArray(policy.additionalAllowedFirstArgs) ? [...policy.additionalAllowedFirstArgs] : undefined,
        additionalAllowedFirstArgsByExecutable: normalizeAdditionalAllowedFirstArgsByExecutableMap(policy?.additionalAllowedFirstArgsByExecutable),
        additionalAllowedLeadingOptions: Array.isArray(policy.additionalAllowedLeadingOptions) ? [...policy.additionalAllowedLeadingOptions] : undefined,
        additionalAllowedLeadingOptionsByExecutable: normalizeAdditionalAllowedFirstArgsByExecutableMap(policy?.additionalAllowedLeadingOptionsByExecutable),
        argumentPolicy: sanitizedArgumentPolicy,
        timeoutCeilingMs: Number.isFinite(policy.timeoutCeilingMs) ? Number(policy.timeoutCeilingMs) : undefined,
    };
}

function formatPrivilegedAuditEventText(event = {}) {
    const isoTs = typeof event?.timestamp === "string" && event.timestamp.trim() ? event.timestamp : "unknown-ts";
    const parts = [`- [${isoTs}] action=${event?.action || "unknown"}`];
    if (event?.success === true) parts.push("outcome=success");
    else if (event?.success === false) parts.push("outcome=failure");
    if (event?.scope) parts.push(`scope=${event.scope}`);
    if (event?.confirmationDecision) parts.push(`approval=${event.confirmationDecision}`);
    if (event?.workflowId) parts.push(`workflowId=${event.workflowId}`);
    if (event?.workflowStatus) parts.push(`workflowStatus=${event.workflowStatus}`);
    if (event?.stepId) parts.push(`stepId=${event.stepId}`);
    if (event?.stepStatus) parts.push(`stepStatus=${event.stepStatus}`);
    if (event?.correlationId) parts.push(`correlationId=${event.correlationId}`);
    if (event?.stepCorrelationId) parts.push(`stepCorrelationId=${event.stepCorrelationId}`);
    if (event?.error?.code) parts.push(`code=${event.error.code}`);
    const lines = [parts.join(" | ")];
    if (event?.workflowTitle) lines.push(`  workflowTitle=${event.workflowTitle}`);
    if (event?.stepTitle) lines.push(`  stepTitle=${event.stepTitle}`);
    if (event?.command) {
        const args = Array.isArray(event?.args) ? event.args.join(" ") : "";
        lines.push(`  command=${[event.command, args].filter(Boolean).join(" ").trim()}`);
    }
    if (event?.cwd) lines.push(`  cwd=${event.cwd}`);
    if (event?.error?.message) lines.push(`  error=${event.error.message}`);
    return lines.join("\n");
}

async function postPluginUiMessageAndAwaitResult(child, pluginId, content, options = {}) {
    return requestPluginUiMessage(child, pluginId, options.sessionId || '', content, {
        requestId: options.requestId,
        timeoutMs: options.timeoutMs || PLUGIN_UI_BRIDGE_TIMEOUT_MS,
        isCurrent: options.isCurrent,
    });
}

async function fetchPluginBackendDiagnostics(child, pluginId, sessionId) {
    try {
        return await postPluginUiMessageAndAwaitResult(child, pluginId, {
            handler: SDK_DIAGNOSTICS_HANDLER,
            content: {
                notificationsLimit: 5,
            },
        }, {
            timeoutMs: 2500,
            sessionId,
            isCurrent: () => getPluginRuntimeSessionId(pluginId, PluginManager.getLoadedPlugin(pluginId)) === sessionId,
        });
    } catch (_) {
        return null;
    }
}

function enrichEmptyPluginUiBridgeResponse(handlerName, diagnostics) {
    const registeredHandlers = Array.isArray(diagnostics?.capabilities?.registeredHandlers)
        ? diagnostics.capabilities.registeredHandlers.filter((entry) => typeof entry === "string" && entry.trim())
        : [];
    const lastErrorMessage = typeof diagnostics?.health?.lastErrorMessage === "string"
        ? diagnostics.health.lastErrorMessage.trim()
        : "";
    const pluginId = typeof diagnostics?.pluginId === "string" ? diagnostics.pluginId.trim() : "";

    if (registeredHandlers.length > 0 && !registeredHandlers.includes(handlerName)) {
        return {
            ok: false,
            error: `Plugin backend handler "${handlerName}" is not registered.${pluginId ? ` Plugin scope: ${pluginId}.` : ""} Registered handlers: ${registeredHandlers.join(", ")}.`,
            code: "PLUGIN_BACKEND_HANDLER_NOT_REGISTERED",
            details: {
                registeredHandlers,
                pluginId,
            },
        };
    }

    if (lastErrorMessage) {
        return {
            ok: false,
            error: `Plugin backend handler "${handlerName}" failed before returning a response. ${lastErrorMessage}`,
            code: "PLUGIN_BACKEND_HANDLER_FAILED",
            details: {
                pluginId,
                lastErrorMessage,
            },
        };
    }

    return {
        ok: false,
        error: `Plugin backend handler "${handlerName}" returned no response. Check that the handler is registered and returns the result of the SDK request helper.`,
        code: "PLUGIN_BACKEND_EMPTY_RESPONSE",
        details: {
            pluginId,
            registeredHandlers,
        },
    };
}

async function dispatchPluginUiMessageAndAwaitResult(pluginId, plugin, content, options = {}) {
    const handlerName = String(content?.handler || "").trim() || "unknown";
    const timeoutMs = Math.max(500, Math.min(60000, Number(options?.timeoutMs || PLUGIN_UI_BRIDGE_TIMEOUT_MS)));
    const child = plugin?.instance;
    const requestedSessionId = getPluginRuntimeSessionId(pluginId, plugin);

    if (!child || typeof child.postMessage !== "function") {
        return {
            ok: false,
            error: `Plugin "${pluginId}" backend bridge is unavailable.`,
            code: "PLUGIN_BACKEND_UNAVAILABLE",
        };
    }

    if (typeof child.on !== "function" || typeof child.off !== "function") {
        return {
            ok: false,
            error: `Plugin "${pluginId}" backend bridge does not support response waiting.`,
            code: "PLUGIN_BACKEND_UNSUPPORTED_BRIDGE",
        };
    }

    return (async () => {
        const requestId = randomUUID();
        const dispatchedAt = Date.now();
        console.info("[PLUGIN_UI_BRIDGE_REQUEST]", JSON.stringify({
            requestId,
            pluginId,
            sessionId: requestedSessionId,
            handler: handlerName,
            timeoutMs,
        }));

        const rawResponse = await postPluginUiMessageAndAwaitResult(child, pluginId, content, {timeoutMs, requestId, sessionId: requestedSessionId,
            isCurrent: () => getPluginRuntimeSessionId(pluginId, PluginManager.getLoadedPlugin(pluginId)) === requestedSessionId});
        const activePlugin = PluginManager.getLoadedPlugin(pluginId);
        const activeSessionId = getPluginRuntimeSessionId(pluginId, activePlugin);
        if (activePlugin?.instance !== child || (requestedSessionId && activeSessionId !== requestedSessionId)) {
            console.warn("[PLUGIN_UI_BRIDGE_STALE_SESSION]", JSON.stringify({
                pluginId,
                requestedSessionId,
                activeSessionId,
                handler: handlerName,
            }));
            return {
                ok: false,
                error: `Plugin "${pluginId}" backend response was ignored because runtime session changed during request.`,
                code: "PLUGIN_BACKEND_STALE_SESSION",
                details: {
                    requestedSessionId,
                    activeSessionId,
                },
            };
        }
        let normalized = normalizePluginUiBridgeResponse(rawResponse, { handlerName });

        if (normalized?.code === "PLUGIN_BACKEND_EMPTY_RESPONSE" && handlerName !== SDK_DIAGNOSTICS_HANDLER) {
            const diagnostics = await fetchPluginBackendDiagnostics(child, pluginId, requestedSessionId);
            normalized = enrichEmptyPluginUiBridgeResponse(handlerName, diagnostics);
        }

        if (handlerName === SDK_DIAGNOSTICS_HANDLER && normalized && typeof normalized === 'object'
            && typeof PluginManager.collectPluginResources === 'function') {
            const resources = await PluginManager.collectPluginResources(pluginId, normalized.resources, plugin);
            if (!resources) return {ok: false, code: 'PLUGIN_BACKEND_STALE_SESSION', error: 'Plugin session changed during resource sampling.'};
            normalized = {...normalized, resources};
        }

        const operationId = normalized?.result?.operationId || normalized?.operationId;
        const owned = typeof operationId === "string" && child.__processDiagnostics?.().some(item => item.operationId === operationId);
        console.info("[PLUGIN_UI_BRIDGE_RESPONSE]", JSON.stringify({
            requestId,
            elapsedMs: Date.now() - dispatchedAt,
            ...(owned ? {operationId} : {}),
            pluginId,
            sessionId: activeSessionId || requestedSessionId,
            handler: handlerName,
            ok: normalized?.ok,
            code: normalized?.code || "",
            correlationId: normalized?.correlationId || "",
        }));
        return normalized;
    })();
}

export async function buildUsingEsbuild(virtualData) {
    const isDev = !app.isPackaged;
    
    // Construct the path to unpacked node_modules
    const nodePath = isDev 
        ? path.join(app.getAppPath(), "dist", "main", "node_modules")
        : path.join(process.resourcesPath, "app.asar.unpacked", "dist", "main", "node_modules");
    
    const esbuildBinary = path.join(nodePath, "@esbuild", process.platform + "-" + process.arch, "bin", "esbuild");
    
    // Packaged installs under locations like /opt may be root-owned, so chmod must stay best-effort.
    try {
        if (existsSync(esbuildBinary)) {
            const mode = statSync(esbuildBinary).mode & 0o777;
            if ((mode & 0o111) !== 0o111) {
                chmodSync(esbuildBinary, 0o755);
            }
        }
    } catch {
        // Packaging should have already fixed executable permissions.
    }

    // Ensure esbuild uses the correct binary
    process.env.ESBUILD_BINARY_PATH = esbuildBinary;
    process.env.NODE_PATH = nodePath;

    // Plugins keep the SDK external, so esbuild cannot detect a named export that
    // is absent at runtime. Resolve the exact SDK package the plugin process uses
    // and validate value imports before producing a deployable bundle.
    let runtimeSdk;
    try {
        const requireRuntimeSdk = Module.createRequire(path.join(nodePath, "fdo-plugin-sdk-contract.cjs"));
        runtimeSdk = requireRuntimeSdk("@anikitenko/fdo-sdk");
    } catch (error) {
        throw new Error(`Unable to load the plugin SDK runtime for contract validation: ${error?.message || String(error)}`);
    }
    // Use Module._load to load esbuild from the unpacked directory
    // This bypasses the normal require() resolution and works with absolute paths
    const esbuildMainPath = path.join(nodePath, "esbuild", "lib", "main.js");
    const esbuild = Module._load(esbuildMainPath, module, false)
    return buildWorkspace(virtualData, runtimeSdk, esbuild);
}

async function getPluginLogTail(pluginId, options = {}) {
    const maxFiles = Math.max(1, Math.min(8, Number(options?.maxFiles || 4)));
    const maxChars = Math.max(1000, Math.min(40000, Number(options?.maxChars || 12000)));
    const pluginORM = new PluginORM(PLUGINS_REGISTRY_FILE);
    const plugin = pluginORM.getPlugin(pluginId);

    if (!plugin?.id) {
        return {success: false, error: `Plugin "${pluginId}" not found`, pluginId, logs: [], combined: ""};
    }

    const userDataRoot = process.env.FDO_E2E_USER_DATA_DIR || app.getPath("userData");
    const logDir = path.join(userDataRoot, "plugin-data", pluginId, "logs");
    if (!existsSync(logDir)) {
        return {success: false, error: "No plugin runtime logs found", pluginId, logDir, logs: [], combined: ""};
    }

    const entries = await readdir(logDir, {withFileTypes: true});
    const fileStats = [];
    for (const entry of entries) {
        if (!entry.isFile() || entry.name.endsWith("-audit.json")) continue;
        const filePath = path.join(logDir, entry.name);
        try {
            const details = await stat(filePath);
            fileStats.push({
                filePath,
                fileName: entry.name,
                mtimeMs: details.mtimeMs || 0,
            });
        } catch (_) {
            // Ignore unreadable files and continue.
        }
    }

    const selectedFiles = fileStats
        .sort((a, b) => b.mtimeMs - a.mtimeMs || a.fileName.localeCompare(b.fileName))
        .slice(0, maxFiles);

    if (selectedFiles.length === 0) {
        return {success: false, error: "No plugin runtime logs found", pluginId, logDir, logs: [], combined: ""};
    }

    const logs = [];
    const combinedParts = [];
    const perFileBudget = Math.max(500, Math.floor(maxChars / selectedFiles.length));

    for (const file of selectedFiles) {
        try {
            const content = await readFile(file.filePath, "utf8");
            const tail = String(content || "").slice(-perFileBudget);
            logs.push({
                file: file.fileName,
                size: tail.length,
                tail,
            });
            combinedParts.push(`Log file: ${file.fileName}\n\`\`\`\n${tail}\n\`\`\``);
        } catch (error) {
            logs.push({
                file: file.fileName,
                size: 0,
                tail: "",
                error: error?.message || String(error),
            });
        }
    }

    return {
        success: true,
        pluginId,
        logDir,
        logs,
        combined: combinedParts.join("\n\n"),
    };
}

async function getPluginLogTrace(pluginId, options = {}) {
    const maxNotifications = Math.max(1, Math.min(20, Number(options?.maxNotifications || 8)));
    const maxLifecycleEvents = Math.max(5, Math.min(200, Number(options?.maxLifecycleEvents || 80)));
    const diagnostics = typeof PluginManager.getPluginDiagnostics === "function"
        ? await PluginManager.getPluginDiagnostics(pluginId, {refreshIfMissing: true, timeoutMs: 1800})
        : null;
    const capabilityIntent = diagnostics?.capabilities?.declaration || null;
    const capabilityIntentSummary = buildCapabilityDeclarationSummary(capabilityIntent || {});
    const runtimeStatus = {
        runtimeContract:getPluginRuntimeAuthoringContext(pluginId),
        loading: !!PluginManager.loadingPlugins?.[pluginId],
        loaded: !!PluginManager.getLoadedPlugin(pluginId),
        ready: !!PluginManager.getLoadedPluginReady(pluginId),
        inited: !!PluginManager.getLoadedPluginInited(pluginId),
        lastUnload: PluginManager.lastUnloadByPlugin?.[pluginId] || null,
        capabilityIntent,
        capabilityIntentSummary,
    };
    const lifecycleEvents = typeof PluginManager.getPluginEventTrace === "function"
        ? PluginManager.getPluginEventTrace(pluginId, {limit: maxLifecycleEvents})
        : [];
    const privilegedAuditEvents = typeof PluginManager.getPrivilegedAuditTrail === "function"
        ? PluginManager.getPrivilegedAuditTrail(pluginId, {limit: 40})
        : [];
    const liveOutputTail = Array.isArray(PluginManager.pluginRuntimeOutputTail?.[pluginId])
        ? PluginManager.pluginRuntimeOutputTail[pluginId]
        : [];

    const tail = await getPluginLogTail(pluginId, options).catch((error) => ({
        success: false,
        error: error?.message || String(error),
        pluginId,
        logs: [],
        combined: "",
    }));

    const pluginToken = String(pluginId || "").toLowerCase();
    const relatedNotifications = (await NotificationCenter.getAllNotifications())
        .filter((item) => {
            const title = String(item?.title || "").toLowerCase();
            const message = String(item?.message || "").toLowerCase();
            const details = String(item?.details || '').toLowerCase();
            const linked = item?.actions?.some(action => action.pluginId === pluginId);
            return pluginToken && (linked || title.includes(pluginToken) || message.includes(pluginToken) || details.includes(pluginToken));
        })
        .slice(-maxNotifications);

    const notificationText = relatedNotifications.length > 0
        ? relatedNotifications.map((item) => {
            return [
                `- [${item?.createdAt || ""}] ${item?.title || ""}`,
                String(item?.message || ""),
                String(item?.details || ''),
            ].join("\n");
        }).join("\n\n")
        : "No recent host notifications mentioning this plugin.";

    const runtimeText = [
        `Runtime status for "${pluginId}":`,
        `loading=${runtimeStatus.loading}; loaded=${runtimeStatus.loaded}; ready=${runtimeStatus.ready}; inited=${runtimeStatus.inited}`,
        `Desktop runtime contract (public policy metadata; no environment values): ${JSON.stringify(runtimeStatus.runtimeContract)}`,
        runtimeStatus.lastUnload
            ? `lastUnload=${JSON.stringify(runtimeStatus.lastUnload)}`
            : "lastUnload=none",
        capabilityIntentSummary?.title
            ? `capabilityIntent=${capabilityIntentSummary.title}; declared=${capabilityIntent?.declared?.length || 0}; missingDeclared=${capabilityIntent?.missingDeclared?.length || 0}; undeclaredGranted=${capabilityIntent?.undeclaredGranted?.length || 0}`
            : "capabilityIntent=unavailable",
    ].join("\n");
    const lifecycleText = lifecycleEvents.length > 0
        ? lifecycleEvents.map((entry) => {
            const isoTs = Number.isFinite(entry?.ts) ? new Date(entry.ts).toISOString() : "unknown-ts";
            return `- [${isoTs}] ${entry?.event || "unknown"} ${JSON.stringify(entry?.details || {})}`;
        }).join("\n")
        : "No in-memory lifecycle trace available.";
    const liveOutputText = liveOutputTail.length > 0
        ? liveOutputTail.join("\n")
        : "No active runtime stdout/stderr tail available.";
    const privilegedAuditText = privilegedAuditEvents.length > 0
        ? privilegedAuditEvents.map((entry) => formatPrivilegedAuditEventText(entry)).join("\n\n")
        : "No in-memory privileged audit trail available.";

    const combined = [
        runtimeText,
        "",
        "Host lifecycle trace:",
        lifecycleText,
        "",
        "Privileged audit trail:",
        privilegedAuditText,
        "",
        "Live runtime output tail:",
        liveOutputText,
        "",
        "Related host notifications:",
        notificationText,
        "",
        "Plugin runtime logs:",
        tail?.combined || "No runtime log files found.",
    ].join("\n");

    return {
        success: true,
        pluginId,
        runtimeStatus,
        lifecycleEvents,
        privilegedAuditEvents,
        liveOutputTail,
        notifications: relatedNotifications,
        logTail: tail,
        combined,
    };
}

function getPluginRuntimeAuthoringContext(id,configuredCapabilities) {
    const running=PluginManager.getLoadedPlugin(id)?.grantedCapabilities;
    const configured=configuredCapabilities ?? new PluginORM(PLUGINS_REGISTRY_FILE).getPlugin(id)?.capabilities ?? [];
    return buildPluginRuntimeAuthoringContext({grantedCapabilities:Array.isArray(running)?running:configured,
        grantSource:Array.isArray(running)?'running-worker':'configured'});
}

async function registerEditorBuild(event, name, metadata, home, entrypoint, capabilities) {
    const workspaceId = await editorWorkspaceId(event, name);
    const registry = new PluginORM(PLUGINS_REGISTRY_FILE);
    const current = registry.getPlugin(name);
    if (current?.gitops && (!current.gitops.paused || current.home !== home)) {
        throw new Error('GitOps changed this installation. Reopen the plugin before editing.');
    }
    registry.addPlugin(name, metadata, home, entrypoint, true, capabilities, current?.editorWorkspaceId || workspaceId);
}

function assertEditorInstallationIdentity(plugin, installationHome) {
    if (!installationHome) return;
    if (!plugin) throw new Error('The plugin installation changed. Reopen the plugin before saving or deploying.');
    if (path.resolve(plugin.home) !== path.resolve(installationHome)) {
        throw new Error('The plugin installation changed. Reopen the plugin before saving or deploying.');
    }
}

export function registerPluginHandlers() {
    const recordUiLifecycle = createPluginUiLifecycleRecorder({
        root: () => process.env.FDO_E2E_USER_DATA_DIR || app.getPath('userData'),
        getPlugin: id => new PluginORM(PLUGINS_REGISTRY_FILE).getPlugin(id),
        trace: (id, event, details) => PluginManager.tracePluginEvent(id, event, details),
    });
    ipcMain.handle(PluginChannels.RECORD_UI_LIFECYCLE, (event, id, entry) => {
        if (event.sender !== PluginManager.mainWindow?.webContents) return {success: false};
        try {return recordUiLifecycle(id, entry);} catch {return {success: false};}
    });
    registerPluginExportHandlers({getPlugin:id=>new PluginORM(PLUGINS_REGISTRY_FILE).getPlugin(id)});
    const folderPreviews = new Map();
    const importingIds = new Set();
    const inspectingFolders = new Set();
    const watchedImportOwners = new WeakSet();
    ipcMain.handle(PluginChannels.CHECK_DRAFT_RELEASE, (_event, id) => {
        if (typeof id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) return {success: false, error: 'Invalid plugin ID.'};
        const plugins = new PluginORM(PLUGINS_REGISTRY_FILE).getAllPlugins();
        if (validateNewPluginName(id, {plugins}).code === 'plugin_exists') return {success: false, error: 'An installed plugin uses this ID. Its workspace cannot be released here.'};
        if (BrowserWindow.getAllWindows().some(window => !window.isDestroyed() && (window.__fdoPluginId === id || window.__fdoEditorWindow && !window.__fdoPluginId))) return {success: false, error: 'Close the editor for this plugin before releasing its ID.'};
        return {success: true};
    });
    ipcMain.handle(PluginChannels.INSPECT_FOLDER, async (event, directory) => {
        const owner = event.sender.id;
        for (const [key, preview] of folderPreviews) if (preview.expires < Date.now()) folderPreviews.delete(key);
        if (inspectingFolders.has(owner)) return {success: false, error: 'Folder inspection is already in progress.'};
        if (!folderPreviews.has(owner) && folderPreviews.size + inspectingFolders.size >= 4) return {success: false, error: 'Finish another folder import before opening another preview.'};
        inspectingFolders.add(owner);
        folderPreviews.delete(owner);
        if (!watchedImportOwners.has(event.sender)) {
            watchedImportOwners.add(event.sender);
            event.sender.once('destroyed', () => folderPreviews.delete(owner));
        }
        try {
            const snapshot = await inspectPluginFolder(directory);
            if (event.sender.isDestroyed()) return {success: false, error: 'The importing window was closed.'};
            const token = uuidv4();
            const installations = new Map(createRegistryInstallStore(PLUGINS_REGISTRY_FILE).all().map(plugin => [plugin.id, plugin]));
            folderPreviews.set(owner, {token, snapshot, installations, expires: Date.now() + 10 * 60 * 1000});
            let metadataError = snapshot.bundleError || '', sourceMetadataError = '';
            try {normalizeAndValidatePluginMetadata(snapshot.metadata);} catch (error) {metadataError = error.message;}
            if (snapshot.sourceMetadata) try {normalizeAndValidatePluginMetadata(snapshot.sourceMetadata);} catch (error) {sourceMetadataError = error.message;}
            const previewMetadata = value => value ? Object.fromEntries(['name', 'version', 'author', 'description', 'icon'].map(key => [key, typeof value[key] === 'string' ? value[key] : ''])) : null;
            return {success: true, token, proposedId: snapshot.proposedId, metadata: previewMetadata(snapshot.metadata), metadataError, sourceMetadata: previewMetadata(snapshot.sourceMetadata), sourceMetadataError,
                compatibility: snapshot.compatibility, sourceCompatibility: snapshot.sourceCompatibility,
                publishing: snapshot.sourceEntry ? checkPublishingWorkspace(snapshot.files) : null,
                hasSource: !!snapshot.sourceEntry, hasCompiled: snapshot.hasCompiled, signed: snapshot.signed,
                sourceEntry: snapshot.sourceEntry, entryPoint: snapshot.runtimeEntry, fileCount: snapshot.files.length, bytes: snapshot.bytes};
        } catch (error) {return {success: false, error: error.message};}
        finally {inspectingFolders.delete(owner);}
    });
    ipcMain.handle(PluginChannels.INSTALL_FOLDER, async (event, data = {}) => {
        if (!data || typeof data !== 'object') return {success: false, error: 'Invalid import request.'};
        const pending = folderPreviews.get(event.sender.id);
        if (!pending || pending.token !== data.token || pending.expires < Date.now()) return {success: false, error: 'This import preview expired. Select the folder again.'};
        if (importingIds.has(data.id)) return {success: false, error: 'An import for this ID is already in progress.'};
        importingIds.add(data.id);
        try {
            const {existing: previous, blocked} = folderReplacement([...pending.installations.values()], data.id);
            if (blocked) return {success: false, error: blocked};
            if (previous && !data.replace) return {success: false, error: 'Review the installed plugin before replacing it.'};
            if (data.replace && (!previous || data.replace.id !== previous.id || data.replace.home !== previous.home || data.replace.mode !== data.mode))
                return {success: false, error: 'The installation changed. Select the folder again.'};
            const result = await installPluginFolder(pending.snapshot, {id: data.id, mode: data.mode,
                replacement: data.replace ? {previous, store: createRegistryInstallStore(PLUGINS_REGISTRY_FILE), runtime: PluginManager} : undefined,
                pluginsDir: PLUGINS_DIR, registry: () => new PluginORM(PLUGINS_REGISTRY_FILE), build: buildUsingEsbuild,
                normalizeMetadata: normalizeAndValidatePluginMetadata, sign: (home, label) => Certs.signPlugin(home, label), verify: home => Certs.verifyPlugin(home)});
            folderPreviews.delete(event.sender.id);
            PluginManager.sendToMainWindow(PluginChannels.on_off.DEPLOY_FROM_EDITOR, result.id);
            NotificationCenter.addNotification({source: 'plugins', type: 'success', title: `${pending.snapshot.metadata.name}: ${result.replaced ? 'replaced' : 'imported'}`,
                message: result.replaced ? 'Settings, saved credentials and existing permissions were kept.' : 'The plugin was installed inactive with no granted capabilities. Review it in Manage Plugins before activation.', actions: [{kind: 'manage-plugin', pluginId: result.id}]});
            return result;
        } catch (error) {return {success: false, error: error.message};}
        finally {importingIds.delete(data.id);}
    });
    pluginTray.configure({
        getPlugin: id => PluginManager.getLoadedPlugin(id),
        invoke: (id, plugin, content) => dispatchPluginUiMessageAndAwaitResult(id, plugin, content),
        reportError: (id, error) => NotificationCenter.addNotification({source: 'plugins',
            title: `${new PluginORM(PLUGINS_REGISTRY_FILE).getPlugin(id)?.metadata?.name || 'Plugin'}: tray action failed`,
            message: error, type: 'danger', details: `Plugin ID: ${id}`, actions: [{kind: 'view-plugin', pluginId: id}]}),
    });
    const userORM = new UserORM(USER_CONFIG_FILE);
    const syncScopeRegistries = () => {
        const pluginORM = new PluginORM(PLUGINS_REGISTRY_FILE);
        const sharedProcessScopes = typeof userORM.getSharedProcessScopes === "function"
            ? userORM.getSharedProcessScopes()
            : [];
        const sharedFilesystemScopes = typeof userORM.getSharedFilesystemScopes === "function"
            ? userORM.getSharedFilesystemScopes()
            : (typeof userORM.getCustomFilesystemScopes === "function" ? userORM.getCustomFilesystemScopes() : []);
        setHostSharedProcessScopes(sharedProcessScopes);
        setHostSharedFilesystemScopes(sharedFilesystemScopes);
        for (const plugin of pluginORM.getAllPlugins()) {
            setHostPluginCustomProcessScopes(plugin.id, plugin.customProcessScopes || []);
            setHostPluginCustomFilesystemScopes(plugin.id, plugin.customFilesystemScopes || []);
        }
    };
    syncScopeRegistries();

    const emitPrivilegedAudit = (event) => {
        if (event?.pluginId) {
            PluginManager.recordPrivilegedAudit(event.pluginId, event);
        }
        console.info("[PLUGIN_PRIVILEGED_AUDIT]", JSON.stringify(event));
    };

    const handlePrivilegedAction = async (pluginId, loadedPlugin, payload = {}) => {
        const normalizedEnvelope = extractPrivilegedActionRequestEnvelope(payload);
        const correlationId = normalizedEnvelope.correlationId
            ? normalizedEnvelope.correlationId
            : `priv-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
        const request = normalizedEnvelope.request;
        const source = String(normalizedEnvelope.requestSource || "");
        const usedEnvelopeFallback = source === "result.request" || source === "content.request" || source === "data.request";

        if (usedEnvelopeFallback) {
            const warningText = `[DEPRECATION][plugin=${pluginId}][corr=${correlationId}] requestPrivilegedAction received envelope shape; auto-unwrapped to request (${source}). Migrate plugin code to requestPrivilegedActionFromEnvelope(...) or pass the extracted request object directly before next major.`;
            console.warn(warningText);
            const dedupeKey = `${pluginId}:${source}`;
            if (!privilegedEnvelopeDeprecationShown.has(dedupeKey)) {
                privilegedEnvelopeDeprecationShown.add(dedupeKey);
                NotificationCenter.addNotification({
                    source: 'plugins',
                    title: `${pluginDisplayName(new PluginORM(PLUGINS_REGISTRY_FILE).getPlugin(pluginId))} uses an older permission interface`,
                    message: "The request still works through compatibility support. Update the plugin when its maintainer publishes a compatible version.",
                    details: "Maintainer guidance: use requestPrivilegedActionFromEnvelope(...) or pass the extracted request object. Compatibility auto-unwrapping is temporary.",
                    actions: [{kind: 'manage-plugin', pluginId}], type: "warning",
                });
            }
        }

        if (isForwardedPrivilegedBridgeFailure(request)) {
            const forwardedFailure = normalizeForwardedPrivilegedBridgeFailure(request, correlationId);
            console.warn("[PLUGIN_UI_BRIDGE_PRIVILEGED_BACKEND_FAILURE]", JSON.stringify({
                pluginId,
                code: forwardedFailure.code,
                correlationId: forwardedFailure.correlationId,
                source,
            }));
            return forwardedFailure;
        }

        return executeHostPrivilegedAction(request, {
            pluginId,
            correlationId,
            grantedCapabilities: loadedPlugin?.grantedCapabilities || [],
            onAudit: emitPrivilegedAudit,
            approvalSessionStore: typeof PluginManager.getPrivilegedApprovalSession === "function"
                ? PluginManager.getPrivilegedApprovalSession(pluginId)
                : null,
            confirmPrivilegedAction: async ({title, message, detail, confirmLabel, cancelLabel, action}) => {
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
                        ? "Plugin requests reading host clipboard text"
                        : action === HOST_PRIVILEGED_ACTION_SYSTEM_CLIPBOARD_WRITE
                            ? "Plugin requests writing host clipboard text"
                            : "Plugin requests a privileged host action";
                const result = await Promise.race([
                    dialog.showMessageBox({
                        type: "warning",
                        title: title || defaultTitle,
                        message: message || defaultMessage,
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
    };

    ipcMain.handle(PluginChannels.GET_DATA, async (event, pluginPath) => {
        try {
            if (process.env.FDO_E2E === "1" && typeof pluginPath === "string" && pluginPath.startsWith("/tmp/e2e-")) {
                const fixtureName = path.basename(pluginPath);
                const content = [
                    {
                        path: "/index.ts",
                        content: `export const hello = "${fixtureName}";\n`,
                    },
                    {
                        path: "/render.tsx",
                        content: "export const render = () => null;\n",
                    },
                    {
                        path: "/package.json",
                        content: JSON.stringify({
                            name: fixtureName,
                            version: "1.0.0",
                            source: "index.ts",
                            main: "dist/index.cjs",
                        }, null, 2),
                    },
                ];
                return {
                    success: true,
                    content,
                    metadata: null,
                    entryPoint: "dist/index.cjs",
                };
            }

            const ig = await getIgnoreInstance(pluginPath, []);
            const directories = [];
            const existingFiles = await getAllFilesWithIgnorance(pluginPath, (relativePath) => {
                return !ig.ignores(relativePath);
            }, pluginPath, directory => directories.push('/' + path.relative(pluginPath, directory).replace(/\\/g, '/')));
            let metadata;
            let sourceFile = "index.ts";
            let entryPoint = "dist/index.cjs";
            const content = await Promise.all(
                existingFiles.map(async (filePath) => {
                    const relPath = `/${path.relative(pluginPath, filePath).replace(/\\/g, "/")}`;
                    const text = await readFile(filePath, "utf8");

                    if (relPath === "/package.json") {
                        try {
                            const json = JSON.parse(text);
                            sourceFile = json.source || "index.ts";
                            entryPoint = json.module || json.main || "dist/index.cjs"
                        } catch (err) {
                            return {success: false, error: `Invalid package.json: ${err}`};
                        }
                    }

                    return {
                        path: relPath,
                        content: text,
                    };
                })
            );

            const source = content.find(file => file.path === `/${sourceFile}`);
            if (source) {
                const match = await extractMetadata(source.content);
                if (match) {
                    metadata = {
                        name: match.name,
                        version: match.version,
                        author: match.author,
                        description: match.description,
                        icon: match.icon,
                    };
                }
            } else {
                return {success: false, error: "No source file found"};
            }

            return {success: true, content, directories, metadata, entryPoint};
        } catch (error) {
            return {success: false, error: error.message};
        }
    });

    ipcMain.handle(PluginChannels.SAVE, async (event, data) => {
        const {name, content, metadata, entrypoint} = data;
        const capabilities = Array.isArray(data?.capabilities) ? data.capabilities : [];
        try {
            const pluginORM = new PluginORM(PLUGINS_REGISTRY_FILE);
            const pluginName = generatePluginName(name)
            const pluginPath = path.join(PLUGINS_DIR, uuidv4());
            if (!pluginORM.isInstalled(pluginName)) {
                await syncPluginDir(pluginPath, content)
                const result = await ValidatePlugin(pluginPath);
                if (!result) {
                    rmSync(pluginPath, {recursive: true, force: true})
                }
                const compatibility = installedPluginCompatibility(pluginPath, entrypoint);
                if (compatibility.status === 'incompatible') {
                    rmSync(pluginPath, {recursive: true, force: true});
                    assertPluginCompatibility(compatibility);
                }
                pluginORM.addPlugin(pluginName, metadata, pluginPath, entrypoint, false, capabilities)

                PluginManager.sendToMainWindow(PluginChannels.on_off.DEPLOY_FROM_EDITOR, pluginName)
                NotificationCenter.addNotification({source: 'plugins', title: `${pluginDisplayName({metadata, name})} added`, type: 'success',
                    message: 'The plugin was added to FDO. Review its signature and permissions in Manage Plugins before using it.',
                    actions: [{kind: 'manage-plugin', pluginId: pluginName}]});
                return { success: true }
            } else {
                return {success: false, error: "Plugin already installed!"};
            }
        } catch (error) {
            return {success: false, error: error.message};
        }
    });

    ipcMain.handle(PluginChannels.REMOVE, async (event, id) => {
        const pluginORM = new PluginORM(PLUGINS_REGISTRY_FILE);
        try {
            const plugin = pluginORM.getPlugin(id)
            if (plugin?.gitops) return {success: false, error: 'This plugin is managed by GitOps. Update the collection manifest or remove the repository subscription first.'};
            await PluginManager.unLoadPlugin(id, {force: true, reason: 'uninstall'});
            removeHostServices(id);
            rmSync(plugin.home, {recursive: true, force: true})
            pluginORM.removePlugin(plugin.id)
            removeHostPluginCustomProcessScopes(plugin.id)
            removeHostPluginCustomFilesystemScopes(plugin.id)
            NotificationCenter.addNotification({source: 'plugins', title: `${pluginDisplayName(plugin)} removed`, type: 'success',
                message: 'The plugin registration, installed code, saved credentials and SSH profiles were removed from FDO.'});
            return {success: true};
        } catch (error) {
            return {success: false, error: error.message};
        }
    });

    ipcMain.handle(PluginChannels.GET_ALL, async () => {
        const pluginORM = new PluginORM(PLUGINS_REGISTRY_FILE);
        try {
            const plugins = pluginORM.getAllPlugins();
            return {success: true, plugins: plugins.map(plugin => ({...plugin, compatibility: installedPluginCompatibility(plugin.home, plugin.entry)}))};
        } catch (error) {
            return {success: false, error: error.message};
        }
    });

    ipcMain.handle(PluginChannels.GET, async (event, id) => {
        const pluginORM = new PluginORM(PLUGINS_REGISTRY_FILE);
        try {
            const plugin = pluginORM.getPlugin(id);
            return {success: true, plugin: plugin ? {...plugin, compatibility: installedPluginCompatibility(plugin.home, plugin.entry)} : plugin};
        } catch (error) {
            return {success: false, error: error.message};
        }
    });

    ipcMain.handle(PluginChannels.GET_SCOPE_POLICIES, async (_event, pluginId = "") => {
        try {
            return {
                success: true,
                scopes: [
                    ...Object.values(getAllHostFilesystemScopePolicies({pluginId}) || {}).map((policy) => sanitizeScopePolicy(policy)),
                    ...Object.values(getAllHostNetworkScopePolicies({pluginId}) || {}).map((policy) => sanitizeScopePolicy(policy)),
                    ...Object.values(getAllHostProcessScopePolicies({pluginId}) || {}).map((policy) => sanitizeScopePolicy(policy)),
                ].filter((policy) => policy.scope),
            };
        } catch (error) {
            return {success: false, error: error.message, scopes: []};
        }
    });

    ipcMain.handle(PluginChannels.GET_SHARED_PROCESS_SCOPES, async () => {
        try {
            const scopes = userORM.getSharedProcessScopes().map((scope) => sanitizeScopePolicy(normalizeCustomProcessScope(scope, {shared: true})));
            setHostSharedProcessScopes(scopes);
            return {success: true, scopes};
        } catch (error) {
            return {success: false, error: error?.message || String(error), scopes: []};
        }
    });

    ipcMain.handle(PluginChannels.UPSERT_SHARED_PROCESS_SCOPE, async (_event, scope) => {
        try {
            const existing = userORM.getSharedProcessScopes();
            const normalized = normalizeCustomProcessScope(scope, {shared: true});
            const nextScopes = [
                ...existing.filter((item) => sanitizeCustomProcessScopeId(String(item?.scope || "").trim()) !== normalized.scope),
                normalized,
            ].sort((left, right) => String(left?.scope || "").localeCompare(String(right?.scope || "")));
            userORM.setSharedProcessScopes(nextScopes);
            setHostSharedProcessScopes(nextScopes);
            return {
                success: true,
                scope: sanitizeScopePolicy(normalized),
                scopes: getHostSharedProcessScopes().map((item) => sanitizeScopePolicy(item)),
            };
        } catch (error) {
            return {success: false, error: error?.message || String(error), scopes: []};
        }
    });

    ipcMain.handle(PluginChannels.DELETE_SHARED_PROCESS_SCOPE, async (_event, scopeId) => {
        try {
            const normalizedScopeId = sanitizeCustomProcessScopeId(scopeId);
            if (!normalizedScopeId) {
                return {success: false, error: "Custom process scope id is required.", scopes: []};
            }
            const nextScopes = userORM.getSharedProcessScopes()
                .filter((item) => sanitizeCustomProcessScopeId(String(item?.scope || "").trim()) !== normalizedScopeId);
            userORM.setSharedProcessScopes(nextScopes);
            setHostSharedProcessScopes(nextScopes);
            return {
                success: true,
                scopes: getHostSharedProcessScopes().map((item) => sanitizeScopePolicy(item)),
            };
        } catch (error) {
            return {success: false, error: error?.message || String(error), scopes: []};
        }
    });

    ipcMain.handle(PluginChannels.GET_SHARED_FILESYSTEM_SCOPES, async () => {
        try {
            const scopes = userORM.getSharedFilesystemScopes().map((scope) => sanitizeScopePolicy(normalizeCustomFilesystemScope(scope, {shared: true})));
            setHostSharedFilesystemScopes(scopes);
            return {success: true, scopes};
        } catch (error) {
            return {success: false, error: error?.message || String(error), scopes: []};
        }
    });

    ipcMain.handle(PluginChannels.UPSERT_SHARED_FILESYSTEM_SCOPE, async (_event, scope) => {
        try {
            const existing = userORM.getSharedFilesystemScopes();
            const normalized = normalizeCustomFilesystemScope(scope, {shared: true});
            const nextScopes = [
                ...existing.filter((item) => sanitizeCustomFilesystemScopeId(String(item?.scope || "").trim()) !== normalized.scope),
                normalized,
            ].sort((left, right) => String(left?.scope || "").localeCompare(String(right?.scope || "")));
            userORM.setSharedFilesystemScopes(nextScopes);
            setHostSharedFilesystemScopes(nextScopes);
            return {
                success: true,
                scope: sanitizeScopePolicy(normalized),
                scopes: getHostSharedFilesystemScopes().map((item) => sanitizeScopePolicy(item)),
            };
        } catch (error) {
            return {success: false, error: error?.message || String(error), scopes: []};
        }
    });

    ipcMain.handle(PluginChannels.DELETE_SHARED_FILESYSTEM_SCOPE, async (_event, scopeId) => {
        try {
            const normalizedScopeId = sanitizeCustomFilesystemScopeId(scopeId);
            if (!normalizedScopeId) {
                return {success: false, error: "Custom filesystem scope id is required.", scopes: []};
            }
            const nextScopes = userORM.getSharedFilesystemScopes()
                .filter((item) => sanitizeCustomFilesystemScopeId(String(item?.scope || "").trim()) !== normalizedScopeId);
            userORM.setSharedFilesystemScopes(nextScopes);
            setHostSharedFilesystemScopes(nextScopes);
            return {
                success: true,
                scopes: getHostSharedFilesystemScopes().map((item) => sanitizeScopePolicy(item)),
            };
        } catch (error) {
            return {success: false, error: error?.message || String(error), scopes: []};
        }
    });

    ipcMain.handle(PluginChannels.GET_PLUGIN_CUSTOM_PROCESS_SCOPES, async (_event, pluginId = "") => {
        try {
            const pluginORM = new PluginORM(PLUGINS_REGISTRY_FILE);
            const scopes = pluginORM.getPluginCustomProcessScopes(pluginId)
                .map((scope) => sanitizeScopePolicy(normalizeCustomProcessScope(scope, {pluginId})));
            setHostPluginCustomProcessScopes(pluginId, scopes);
            return {success: true, scopes};
        } catch (error) {
            return {success: false, error: error?.message || String(error), scopes: []};
        }
    });

    ipcMain.handle(PluginChannels.UPSERT_PLUGIN_CUSTOM_PROCESS_SCOPE, async (_event, pluginId = "", scope) => {
        try {
            const pluginORM = new PluginORM(PLUGINS_REGISTRY_FILE);
            const existing = pluginORM.getPluginCustomProcessScopes(pluginId);
            const normalized = normalizeCustomProcessScope(scope, {pluginId});
            const nextScopes = [
                ...existing.filter((item) => sanitizeCustomProcessScopeId(String(item?.scope || "").trim()) !== normalized.scope),
                normalized,
            ].sort((left, right) => String(left?.scope || "").localeCompare(String(right?.scope || "")));
            const result = pluginORM.setPluginCustomProcessScopes(pluginId, nextScopes);
            if (!result.success) {
                return {success: false, error: result.error, scopes: []};
            }
            setHostPluginCustomProcessScopes(pluginId, nextScopes);
            return {
                success: true,
                scope: sanitizeScopePolicy(normalized),
                scopes: getHostPluginCustomProcessScopes(pluginId).map((item) => sanitizeScopePolicy(item)),
            };
        } catch (error) {
            return {success: false, error: error?.message || String(error), scopes: []};
        }
    });

    ipcMain.handle(PluginChannels.DELETE_PLUGIN_CUSTOM_PROCESS_SCOPE, async (_event, pluginId = "", scopeId) => {
        try {
            const normalizedScopeId = sanitizeCustomProcessScopeId(scopeId);
            if (!normalizedScopeId) {
                return {success: false, error: "Custom process scope id is required.", scopes: []};
            }
            const pluginORM = new PluginORM(PLUGINS_REGISTRY_FILE);
            const nextScopes = pluginORM.getPluginCustomProcessScopes(pluginId)
                .filter((item) => sanitizeCustomProcessScopeId(String(item?.scope || "").trim()) !== normalizedScopeId);
            const result = pluginORM.setPluginCustomProcessScopes(pluginId, nextScopes);
            if (!result.success) {
                return {success: false, error: result.error, scopes: []};
            }
            setHostPluginCustomProcessScopes(pluginId, nextScopes);
            return {
                success: true,
                scopes: getHostPluginCustomProcessScopes(pluginId).map((item) => sanitizeScopePolicy(item)),
            };
        } catch (error) {
            return {success: false, error: error?.message || String(error), scopes: []};
        }
    });

    ipcMain.handle(PluginChannels.ALLOW_PLUGIN_PROCESS_SCOPE_CWD_ROOT, async (_event, pluginId = "", scopeId = "", cwdRoot = "") => {
        try {
            const safePluginId = String(pluginId || "").trim();
            if (!safePluginId) {
                return {success: false, error: "Plugin id is required.", scope: null};
            }
            const normalizedScopeId = sanitizeCustomProcessScopeId(scopeId);
            if (!normalizedScopeId) {
                return {success: false, error: "Process scope id is required.", scope: null};
            }
            const normalizedCwdRoot = String(cwdRoot || "").trim() ? path.resolve(String(cwdRoot || "").trim()) : "";
            if (!normalizedCwdRoot || !path.isAbsolute(normalizedCwdRoot)) {
                return {success: false, error: "Allowed cwd root must be an absolute path.", scope: null};
            }

            const scopePolicies = getAllHostProcessScopePolicies({pluginId: safePluginId}) || {};
            const currentPolicy = scopePolicies[normalizedScopeId];
            if (!currentPolicy) {
                return {
                    success: false,
                    error: `Process scope "${normalizedScopeId}" is not configured for plugin "${safePluginId}".`,
                    scope: null,
                };
            }

            const pluginORM = new PluginORM(PLUGINS_REGISTRY_FILE);
            const existingScopes = pluginORM.getPluginCustomProcessScopes(safePluginId);
            const existingScope = existingScopes.find(
                (item) => sanitizeCustomProcessScopeId(String(item?.scope || "").trim()) === normalizedScopeId
            ) || null;
            const currentAllowedCwdRoots = uniqueAbsolutePaths([
                ...(Array.isArray(currentPolicy?.allowedCwdRoots) ? currentPolicy.allowedCwdRoots : []),
                ...(Array.isArray(existingScope?.allowedCwdRoots) ? existingScope.allowedCwdRoots : []),
            ]);
            const alreadyPresent = currentAllowedCwdRoots.includes(normalizedCwdRoot);
            const nextAllowedCwdRoots = uniqueAbsolutePaths([...currentAllowedCwdRoots, normalizedCwdRoot]);
            const nextAllowedExecutables = uniqueNormalizedStrings([
                ...(Array.isArray(existingScope?.allowedExecutables) ? existingScope.allowedExecutables : []),
                ...(Array.isArray(currentPolicy?.allowedExecutables) ? currentPolicy.allowedExecutables : []),
            ]);
            const nextAdditionalAllowedFirstArgs = uniqueNormalizedStrings([
                ...(Array.isArray(existingScope?.additionalAllowedFirstArgs) ? existingScope.additionalAllowedFirstArgs : []),
                ...(Array.isArray(currentPolicy?.additionalAllowedFirstArgs) ? currentPolicy.additionalAllowedFirstArgs : []),
            ]);
            const nextAdditionalAllowedFirstArgsByExecutable = mergeAdditionalAllowedFirstArgsByExecutableMaps(
                existingScope?.additionalAllowedFirstArgsByExecutable,
                currentPolicy?.additionalAllowedFirstArgsByExecutable,
            );
            const nextAdditionalAllowedLeadingOptions = uniqueNormalizedStrings([
                ...(Array.isArray(existingScope?.additionalAllowedLeadingOptions) ? existingScope.additionalAllowedLeadingOptions : []),
                ...(Array.isArray(currentPolicy?.additionalAllowedLeadingOptions) ? currentPolicy.additionalAllowedLeadingOptions : []),
            ]);
            const nextAdditionalAllowedLeadingOptionsByExecutable = mergeAdditionalAllowedFirstArgsByExecutableMaps(
                existingScope?.additionalAllowedLeadingOptionsByExecutable,
                currentPolicy?.additionalAllowedLeadingOptionsByExecutable,
            );
            const persistedArgumentPolicy = resolveScopeArgumentPolicy(existingScope);

            if (nextAllowedExecutables.length === 0) {
                return {
                    success: false,
                    error: `Process scope "${normalizedScopeId}" does not define allowlisted executables and cannot be patched automatically.`,
                    scope: null,
                };
            }

            const normalizedScope = normalizeCustomProcessScope({
                scope: normalizedScopeId,
                title: String(existingScope?.title || currentPolicy?.title || "").trim(),
                description: String(existingScope?.description || currentPolicy?.description || "").trim(),
                allowedExecutables: nextAllowedExecutables,
                allowedCwdRoots: nextAllowedCwdRoots,
                allowedEnvKeys: uniqueNormalizedStrings([
                    ...(Array.isArray(existingScope?.allowedEnvKeys) ? existingScope.allowedEnvKeys : []),
                    ...(Array.isArray(currentPolicy?.allowedEnvKeys) ? currentPolicy.allowedEnvKeys : []),
                ]),
                timeoutCeilingMs: Number.isFinite(existingScope?.timeoutCeilingMs)
                    ? Number(existingScope.timeoutCeilingMs)
                    : Number(currentPolicy?.timeoutCeilingMs),
                requireConfirmation: existingScope?.requireConfirmation !== undefined
                    ? existingScope.requireConfirmation !== false
                    : currentPolicy?.requireConfirmation !== false,
                additionalAllowedFirstArgs: nextAdditionalAllowedFirstArgs,
                additionalAllowedFirstArgsByExecutable: nextAdditionalAllowedFirstArgsByExecutable,
                additionalAllowedLeadingOptions: nextAdditionalAllowedLeadingOptions,
                additionalAllowedLeadingOptionsByExecutable: nextAdditionalAllowedLeadingOptionsByExecutable,
                argumentPolicy: persistedArgumentPolicy,
            }, {pluginId: safePluginId});

            const nextScopes = [
                ...existingScopes.filter((item) => sanitizeCustomProcessScopeId(String(item?.scope || "").trim()) !== normalizedScope.scope),
                normalizedScope,
            ].sort((left, right) => String(left?.scope || "").localeCompare(String(right?.scope || "")));
            const persisted = pluginORM.setPluginCustomProcessScopes(safePluginId, nextScopes);
            if (!persisted?.success) {
                return {
                    success: false,
                    error: persisted?.error || `Failed to persist process scope "${normalizedScope.scope}".`,
                    scope: null,
                };
            }
            setHostPluginCustomProcessScopes(safePluginId, nextScopes);
            return {
                success: true,
                alreadyPresent,
                addedRoot: normalizedCwdRoot,
                scope: sanitizeScopePolicy(normalizedScope),
                scopes: getHostPluginCustomProcessScopes(safePluginId).map((item) => sanitizeScopePolicy(item)),
            };
        } catch (error) {
            return {success: false, error: error?.message || String(error), scope: null};
        }
    });

    ipcMain.handle(PluginChannels.ALLOW_PLUGIN_PROCESS_SCOPE_ARGUMENT, async (_event, pluginId = "", scopeId = "", firstArgument = "", executableName = "") => {
        try {
            const safePluginId = String(pluginId || "").trim();
            if (!safePluginId) {
                return {success: false, error: "Plugin id is required.", scope: null};
            }
            const normalizedScopeId = sanitizeCustomProcessScopeId(scopeId);
            if (!normalizedScopeId) {
                return {success: false, error: "Process scope id is required.", scope: null};
            }
            const normalizedFirstArgument = String(firstArgument || "").trim();
            if (!normalizedFirstArgument) {
                return {success: false, error: "Argument value is required.", scope: null};
            }
            const normalizedExecutableName = basenameWithoutPath(executableName);
            const isOptionLikeArgument = normalizedFirstArgument.startsWith("-");

            const scopePolicies = getAllHostProcessScopePolicies({pluginId: safePluginId}) || {};
            const currentPolicy = scopePolicies[normalizedScopeId];
            if (!currentPolicy) {
                return {
                    success: false,
                    error: `Process scope "${normalizedScopeId}" is not configured for plugin "${safePluginId}".`,
                    scope: null,
                };
            }

            const argumentPolicy = resolveScopeArgumentPolicy(currentPolicy);
            if (!argumentPolicy) {
                return {
                    success: false,
                    error: `Process scope "${normalizedScopeId}" does not expose argument-policy metadata, so one-click argument grants are unavailable.`,
                    scope: null,
                };
            }

            const nextAdditionalAllowedFirstArgsBase = uniqueNormalizedStrings([
                ...(Array.isArray(currentPolicy?.additionalAllowedFirstArgs) ? currentPolicy.additionalAllowedFirstArgs : []),
            ]);
            const nextAdditionalAllowedFirstArgsByExecutableBase = mergeAdditionalAllowedFirstArgsByExecutableMaps(
                currentPolicy?.additionalAllowedFirstArgsByExecutable
            );
            const nextAdditionalAllowedLeadingOptionsBase = uniqueNormalizedStrings([
                ...(Array.isArray(currentPolicy?.additionalAllowedLeadingOptions) ? currentPolicy.additionalAllowedLeadingOptions : []),
            ]);
            const nextAdditionalAllowedLeadingOptionsByExecutableBase = mergeAdditionalAllowedFirstArgsByExecutableMaps(
                currentPolicy?.additionalAllowedLeadingOptionsByExecutable
            );

            let targetExecutableName = "";
            let alreadyPresent = false;

            if (argumentPolicy.mode === "first-arg") {
                const denied = new Set(Array.isArray(argumentPolicy.deniedFirstArgs) ? argumentPolicy.deniedFirstArgs : []);
                if (denied.has(normalizedFirstArgument)) {
                    return {
                        success: false,
                        error: `Argument "${normalizedFirstArgument}" is explicitly denied by process scope "${normalizedScopeId}" and cannot be allowlisted by one-click override.`,
                        scope: null,
                    };
                }
                if (isOptionLikeArgument) {
                    const allowedLeadingOptions = new Set(Array.isArray(argumentPolicy.allowedLeadingOptions) ? argumentPolicy.allowedLeadingOptions : []);
                    alreadyPresent = allowedLeadingOptions.has(normalizedFirstArgument);
                    if (!alreadyPresent) {
                        nextAdditionalAllowedLeadingOptionsBase.push(normalizedFirstArgument);
                    }
                } else {
                    const allowed = new Set(Array.isArray(argumentPolicy.allowedFirstArgs) ? argumentPolicy.allowedFirstArgs : []);
                    alreadyPresent = allowed.has(normalizedFirstArgument);
                    if (!alreadyPresent) {
                        nextAdditionalAllowedFirstArgsBase.push(normalizedFirstArgument);
                    }
                }
            } else if (argumentPolicy.mode === "first-arg-by-executable") {
                targetExecutableName = normalizedExecutableName;
                if (!targetExecutableName) {
                    return {
                        success: false,
                        error: "Executable name is required for this scope's argument policy.",
                        scope: null,
                    };
                }
                const executableRule = argumentPolicy?.rulesByExecutable?.[targetExecutableName];
                if (!executableRule) {
                    const supportedExecutables = Object.keys(argumentPolicy?.rulesByExecutable || {});
                    return {
                        success: false,
                        error: supportedExecutables.length > 0
                            ? `Executable "${targetExecutableName}" is not governed by scope "${normalizedScopeId}" argument policy. Supported executables: ${supportedExecutables.join(", ")}.`
                            : `Executable "${targetExecutableName}" is not governed by scope "${normalizedScopeId}" argument policy.`,
                        scope: null,
                    };
                }
                const denied = new Set(Array.isArray(executableRule.deniedFirstArgs) ? executableRule.deniedFirstArgs : []);
                if (denied.has(normalizedFirstArgument)) {
                    return {
                        success: false,
                        error: `Argument "${normalizedFirstArgument}" is explicitly denied for executable "${targetExecutableName}" in scope "${normalizedScopeId}" and cannot be allowlisted by one-click override.`,
                        scope: null,
                    };
                }
                if (isOptionLikeArgument) {
                    const allowedLeadingOptions = new Set(Array.isArray(executableRule.allowedLeadingOptions) ? executableRule.allowedLeadingOptions : []);
                    alreadyPresent = allowedLeadingOptions.has(normalizedFirstArgument);
                    if (!alreadyPresent) {
                        nextAdditionalAllowedLeadingOptionsByExecutableBase[targetExecutableName] = uniqueNormalizedStrings([
                            ...(Array.isArray(nextAdditionalAllowedLeadingOptionsByExecutableBase[targetExecutableName])
                                ? nextAdditionalAllowedLeadingOptionsByExecutableBase[targetExecutableName]
                                : []),
                            normalizedFirstArgument,
                        ]);
                    }
                } else {
                    const allowed = new Set(Array.isArray(executableRule.allowedFirstArgs) ? executableRule.allowedFirstArgs : []);
                    alreadyPresent = allowed.has(normalizedFirstArgument);
                    if (!alreadyPresent) {
                        nextAdditionalAllowedFirstArgsByExecutableBase[targetExecutableName] = uniqueNormalizedStrings([
                            ...(Array.isArray(nextAdditionalAllowedFirstArgsByExecutableBase[targetExecutableName])
                                ? nextAdditionalAllowedFirstArgsByExecutableBase[targetExecutableName]
                                : []),
                            normalizedFirstArgument,
                        ]);
                    }
                }
            } else {
                return {
                    success: false,
                    error: `Unsupported argument-policy mode "${String(argumentPolicy.mode || "unknown")}" for scope "${normalizedScopeId}".`,
                    scope: null,
                };
            }

            const pluginORM = new PluginORM(PLUGINS_REGISTRY_FILE);
            const existingScopes = pluginORM.getPluginCustomProcessScopes(safePluginId);
            const existingScope = existingScopes.find(
                (item) => sanitizeCustomProcessScopeId(String(item?.scope || "").trim()) === normalizedScopeId
            ) || null;

            const nextAllowedExecutables = uniqueNormalizedStrings([
                ...(Array.isArray(existingScope?.allowedExecutables) ? existingScope.allowedExecutables : []),
                ...(Array.isArray(currentPolicy?.allowedExecutables) ? currentPolicy.allowedExecutables : []),
            ]);
            const nextAllowedCwdRoots = uniqueAbsolutePaths([
                ...(Array.isArray(currentPolicy?.allowedCwdRoots) ? currentPolicy.allowedCwdRoots : []),
                ...(Array.isArray(existingScope?.allowedCwdRoots) ? existingScope.allowedCwdRoots : []),
            ]);
            const nextAllowedEnvKeys = uniqueNormalizedStrings([
                ...(Array.isArray(existingScope?.allowedEnvKeys) ? existingScope.allowedEnvKeys : []),
                ...(Array.isArray(currentPolicy?.allowedEnvKeys) ? currentPolicy.allowedEnvKeys : []),
            ]);
            const nextAdditionalAllowedFirstArgs = uniqueNormalizedStrings([
                ...(Array.isArray(existingScope?.additionalAllowedFirstArgs) ? existingScope.additionalAllowedFirstArgs : []),
                ...nextAdditionalAllowedFirstArgsBase,
            ]);
            const nextAdditionalAllowedFirstArgsByExecutable = mergeAdditionalAllowedFirstArgsByExecutableMaps(
                existingScope?.additionalAllowedFirstArgsByExecutable,
                nextAdditionalAllowedFirstArgsByExecutableBase,
            );
            const nextAdditionalAllowedLeadingOptions = uniqueNormalizedStrings([
                ...(Array.isArray(existingScope?.additionalAllowedLeadingOptions) ? existingScope.additionalAllowedLeadingOptions : []),
                ...nextAdditionalAllowedLeadingOptionsBase,
            ]);
            const nextAdditionalAllowedLeadingOptionsByExecutable = mergeAdditionalAllowedFirstArgsByExecutableMaps(
                existingScope?.additionalAllowedLeadingOptionsByExecutable,
                nextAdditionalAllowedLeadingOptionsByExecutableBase,
            );
            const persistedArgumentPolicy = resolveScopeArgumentPolicy(existingScope);

            if (nextAllowedExecutables.length === 0) {
                return {
                    success: false,
                    error: `Process scope "${normalizedScopeId}" does not define allowlisted executables and cannot be patched automatically.`,
                    scope: null,
                };
            }

            const normalizedScope = normalizeCustomProcessScope({
                scope: normalizedScopeId,
                title: String(existingScope?.title || currentPolicy?.title || "").trim(),
                description: String(existingScope?.description || currentPolicy?.description || "").trim(),
                allowedExecutables: nextAllowedExecutables,
                allowedCwdRoots: nextAllowedCwdRoots,
                allowedEnvKeys: nextAllowedEnvKeys,
                timeoutCeilingMs: Number.isFinite(existingScope?.timeoutCeilingMs)
                    ? Number(existingScope.timeoutCeilingMs)
                    : Number(currentPolicy?.timeoutCeilingMs),
                requireConfirmation: existingScope?.requireConfirmation !== undefined
                    ? existingScope.requireConfirmation !== false
                    : currentPolicy?.requireConfirmation !== false,
                additionalAllowedFirstArgs: nextAdditionalAllowedFirstArgs,
                additionalAllowedFirstArgsByExecutable: nextAdditionalAllowedFirstArgsByExecutable,
                additionalAllowedLeadingOptions: nextAdditionalAllowedLeadingOptions,
                additionalAllowedLeadingOptionsByExecutable: nextAdditionalAllowedLeadingOptionsByExecutable,
                argumentPolicy: persistedArgumentPolicy,
            }, {pluginId: safePluginId});

            const nextScopes = [
                ...existingScopes.filter((item) => sanitizeCustomProcessScopeId(String(item?.scope || "").trim()) !== normalizedScope.scope),
                normalizedScope,
            ].sort((left, right) => String(left?.scope || "").localeCompare(String(right?.scope || "")));
            const persisted = pluginORM.setPluginCustomProcessScopes(safePluginId, nextScopes);
            if (!persisted?.success) {
                return {
                    success: false,
                    error: persisted?.error || `Failed to persist process scope "${normalizedScope.scope}".`,
                    scope: null,
                };
            }
            setHostPluginCustomProcessScopes(safePluginId, nextScopes);
            return {
                success: true,
                alreadyPresent,
                addedArgument: normalizedFirstArgument,
                executableName: targetExecutableName,
                scope: sanitizeScopePolicy(normalizedScope),
                scopes: getHostPluginCustomProcessScopes(safePluginId).map((item) => sanitizeScopePolicy(item)),
            };
        } catch (error) {
            return {success: false, error: error?.message || String(error), scope: null};
        }
    });

    ipcMain.handle(PluginChannels.ALLOW_PLUGIN_PROCESS_SCOPE_ENV_KEY, async (_event, pluginId = "", scopeId = "", envKey = "") => {
        try {
            const safePluginId = String(pluginId || "").trim();
            if (!safePluginId) {
                return {success: false, error: "Plugin id is required.", scope: null};
            }
            const normalizedScopeId = sanitizeCustomProcessScopeId(scopeId);
            if (!normalizedScopeId) {
                return {success: false, error: "Process scope id is required.", scope: null};
            }
            const normalizedEnvKey = String(envKey || "").trim();
            if (!normalizedEnvKey) {
                return {success: false, error: "Env key is required.", scope: null};
            }
            if (!/^[A-Z_][A-Z0-9_]*$/i.test(normalizedEnvKey)) {
                return {success: false, error: `Env key "${normalizedEnvKey}" is invalid.`, scope: null};
            }

            const scopePolicies = getAllHostProcessScopePolicies({pluginId: safePluginId}) || {};
            const currentPolicy = scopePolicies[normalizedScopeId];
            if (!currentPolicy) {
                return {
                    success: false,
                    error: `Process scope "${normalizedScopeId}" is not configured for plugin "${safePluginId}".`,
                    scope: null,
                };
            }

            const pluginORM = new PluginORM(PLUGINS_REGISTRY_FILE);
            const existingScopes = pluginORM.getPluginCustomProcessScopes(safePluginId);
            const existingScope = existingScopes.find(
                (item) => sanitizeCustomProcessScopeId(String(item?.scope || "").trim()) === normalizedScopeId
            ) || null;

            const currentAllowedEnvKeys = uniqueNormalizedStrings([
                ...(Array.isArray(existingScope?.allowedEnvKeys) ? existingScope.allowedEnvKeys : []),
                ...(Array.isArray(currentPolicy?.allowedEnvKeys) ? currentPolicy.allowedEnvKeys : []),
            ]);
            const alreadyPresent = currentAllowedEnvKeys.includes(normalizedEnvKey);
            const nextAllowedEnvKeys = uniqueNormalizedStrings([...currentAllowedEnvKeys, normalizedEnvKey]);

            const nextAllowedExecutables = uniqueNormalizedStrings([
                ...(Array.isArray(existingScope?.allowedExecutables) ? existingScope.allowedExecutables : []),
                ...(Array.isArray(currentPolicy?.allowedExecutables) ? currentPolicy.allowedExecutables : []),
            ]);
            const nextAllowedCwdRoots = uniqueAbsolutePaths([
                ...(Array.isArray(existingScope?.allowedCwdRoots) ? existingScope.allowedCwdRoots : []),
                ...(Array.isArray(currentPolicy?.allowedCwdRoots) ? currentPolicy.allowedCwdRoots : []),
            ]);
            const nextAdditionalAllowedFirstArgs = uniqueNormalizedStrings([
                ...(Array.isArray(existingScope?.additionalAllowedFirstArgs) ? existingScope.additionalAllowedFirstArgs : []),
                ...(Array.isArray(currentPolicy?.additionalAllowedFirstArgs) ? currentPolicy.additionalAllowedFirstArgs : []),
            ]);
            const nextAdditionalAllowedFirstArgsByExecutable = mergeAdditionalAllowedFirstArgsByExecutableMaps(
                existingScope?.additionalAllowedFirstArgsByExecutable,
                currentPolicy?.additionalAllowedFirstArgsByExecutable,
            );
            const nextAdditionalAllowedLeadingOptions = uniqueNormalizedStrings([
                ...(Array.isArray(existingScope?.additionalAllowedLeadingOptions) ? existingScope.additionalAllowedLeadingOptions : []),
                ...(Array.isArray(currentPolicy?.additionalAllowedLeadingOptions) ? currentPolicy.additionalAllowedLeadingOptions : []),
            ]);
            const nextAdditionalAllowedLeadingOptionsByExecutable = mergeAdditionalAllowedFirstArgsByExecutableMaps(
                existingScope?.additionalAllowedLeadingOptionsByExecutable,
                currentPolicy?.additionalAllowedLeadingOptionsByExecutable,
            );
            const persistedArgumentPolicy = resolveScopeArgumentPolicy(existingScope);

            if (nextAllowedExecutables.length === 0) {
                return {
                    success: false,
                    error: `Process scope "${normalizedScopeId}" does not define allowlisted executables and cannot be patched automatically.`,
                    scope: null,
                };
            }

            const normalizedScope = normalizeCustomProcessScope({
                scope: normalizedScopeId,
                title: String(existingScope?.title || currentPolicy?.title || "").trim(),
                description: String(existingScope?.description || currentPolicy?.description || "").trim(),
                allowedExecutables: nextAllowedExecutables,
                allowedCwdRoots: nextAllowedCwdRoots,
                allowedEnvKeys: nextAllowedEnvKeys,
                timeoutCeilingMs: Number.isFinite(existingScope?.timeoutCeilingMs)
                    ? Number(existingScope.timeoutCeilingMs)
                    : Number(currentPolicy?.timeoutCeilingMs),
                requireConfirmation: existingScope?.requireConfirmation !== undefined
                    ? existingScope.requireConfirmation !== false
                    : currentPolicy?.requireConfirmation !== false,
                additionalAllowedFirstArgs: nextAdditionalAllowedFirstArgs,
                additionalAllowedFirstArgsByExecutable: nextAdditionalAllowedFirstArgsByExecutable,
                additionalAllowedLeadingOptions: nextAdditionalAllowedLeadingOptions,
                additionalAllowedLeadingOptionsByExecutable: nextAdditionalAllowedLeadingOptionsByExecutable,
                argumentPolicy: persistedArgumentPolicy,
                policyVersion: Number.isFinite(Number(existingScope?.policyVersion))
                    ? Number(existingScope.policyVersion)
                    : Number(currentPolicy?.policyVersion),
            }, {pluginId: safePluginId});

            const nextScopes = [
                ...existingScopes.filter((item) => sanitizeCustomProcessScopeId(String(item?.scope || "").trim()) !== normalizedScope.scope),
                normalizedScope,
            ].sort((left, right) => String(left?.scope || "").localeCompare(String(right?.scope || "")));
            const persisted = pluginORM.setPluginCustomProcessScopes(safePluginId, nextScopes);
            if (!persisted?.success) {
                return {
                    success: false,
                    error: persisted?.error || `Failed to persist process scope "${normalizedScope.scope}".`,
                    scope: null,
                };
            }
            setHostPluginCustomProcessScopes(safePluginId, nextScopes);
            return {
                success: true,
                alreadyPresent,
                addedEnvKey: normalizedEnvKey,
                scope: sanitizeScopePolicy(normalizedScope),
                scopes: getHostPluginCustomProcessScopes(safePluginId).map((item) => sanitizeScopePolicy(item)),
            };
        } catch (error) {
            return {success: false, error: error?.message || String(error), scope: null};
        }
    });

    ipcMain.handle(PluginChannels.GET_PLUGIN_CUSTOM_FILESYSTEM_SCOPES, async (_event, pluginId = "") => {
        try {
            const pluginORM = new PluginORM(PLUGINS_REGISTRY_FILE);
            const scopes = pluginORM.getPluginCustomFilesystemScopes(pluginId)
                .map((scope) => sanitizeScopePolicy(normalizeCustomFilesystemScope(scope, {pluginId})));
            setHostPluginCustomFilesystemScopes(pluginId, scopes);
            return {success: true, scopes};
        } catch (error) {
            return {success: false, error: error?.message || String(error), scopes: []};
        }
    });

    ipcMain.handle(PluginChannels.UPSERT_PLUGIN_CUSTOM_FILESYSTEM_SCOPE, async (_event, pluginId = "", scope) => {
        try {
            const pluginORM = new PluginORM(PLUGINS_REGISTRY_FILE);
            const existing = pluginORM.getPluginCustomFilesystemScopes(pluginId);
            const normalized = normalizeCustomFilesystemScope(scope, {pluginId});
            const nextScopes = [
                ...existing.filter((item) => sanitizeCustomFilesystemScopeId(String(item?.scope || "").trim()) !== normalized.scope),
                normalized,
            ].sort((left, right) => String(left?.scope || "").localeCompare(String(right?.scope || "")));
            const result = pluginORM.setPluginCustomFilesystemScopes(pluginId, nextScopes);
            if (!result.success) {
                return {success: false, error: result.error, scopes: []};
            }
            setHostPluginCustomFilesystemScopes(pluginId, nextScopes);
            return {
                success: true,
                scope: sanitizeScopePolicy(normalized),
                scopes: getHostPluginCustomFilesystemScopes(pluginId).map((item) => sanitizeScopePolicy(item)),
            };
        } catch (error) {
            return {success: false, error: error?.message || String(error), scopes: []};
        }
    });

    ipcMain.handle(PluginChannels.DELETE_PLUGIN_CUSTOM_FILESYSTEM_SCOPE, async (_event, pluginId = "", scopeId) => {
        try {
            const normalizedScopeId = sanitizeCustomFilesystemScopeId(scopeId);
            if (!normalizedScopeId) {
                return {success: false, error: "Custom filesystem scope id is required.", scopes: []};
            }
            const pluginORM = new PluginORM(PLUGINS_REGISTRY_FILE);
            const nextScopes = pluginORM.getPluginCustomFilesystemScopes(pluginId)
                .filter((item) => sanitizeCustomFilesystemScopeId(String(item?.scope || "").trim()) !== normalizedScopeId);
            const result = pluginORM.setPluginCustomFilesystemScopes(pluginId, nextScopes);
            if (!result.success) {
                return {success: false, error: result.error, scopes: []};
            }
            setHostPluginCustomFilesystemScopes(pluginId, nextScopes);
            return {
                success: true,
                scopes: getHostPluginCustomFilesystemScopes(pluginId).map((item) => sanitizeScopePolicy(item)),
            };
        } catch (error) {
            return {success: false, error: error?.message || String(error), scopes: []};
        }
    });

    ipcMain.handle(PluginChannels.GET_CUSTOM_PROCESS_SCOPES, async () => {
        try {
            const scopes = userORM.getSharedProcessScopes().map((scope) => sanitizeScopePolicy(normalizeCustomProcessScope(scope, {shared: true})));
            setHostSharedProcessScopes(scopes);
            return {success: true, scopes};
        } catch (error) {
            return {success: false, error: error?.message || String(error), scopes: []};
        }
    });
    ipcMain.handle(PluginChannels.UPSERT_CUSTOM_PROCESS_SCOPE, async (_event, scope) => {
        try {
            const existing = userORM.getSharedProcessScopes();
            const normalized = normalizeCustomProcessScope(scope, {shared: true});
            const nextScopes = [
                ...existing.filter((item) => String(item?.scope || "").trim() !== normalized.scope),
                normalized,
            ].sort((left, right) => String(left?.scope || "").localeCompare(String(right?.scope || "")));
            userORM.setSharedProcessScopes(nextScopes);
            setHostSharedProcessScopes(nextScopes);
            return {
                success: true,
                scope: sanitizeScopePolicy(normalized),
                scopes: getHostSharedProcessScopes().map((item) => sanitizeScopePolicy(item)),
            };
        } catch (error) {
            return {success: false, error: error?.message || String(error), scopes: []};
        }
    });
    ipcMain.handle(PluginChannels.DELETE_CUSTOM_PROCESS_SCOPE, async (_event, scopeId) => {
        try {
            const normalizedScopeId = sanitizeCustomProcessScopeId(scopeId);
            if (!normalizedScopeId) {
                return {success: false, error: "Custom process scope id is required.", scopes: []};
            }
            const nextScopes = userORM.getSharedProcessScopes()
                .filter((item) => String(item?.scope || "").trim() !== normalizedScopeId);
            userORM.setSharedProcessScopes(nextScopes);
            setHostSharedProcessScopes(nextScopes);
            return {
                success: true,
                scopes: getHostSharedProcessScopes().map((item) => sanitizeScopePolicy(item)),
            };
        } catch (error) {
            return {success: false, error: error?.message || String(error), scopes: []};
        }
    });

    ipcMain.handle(PluginChannels.SHARED_LOGIC_CATALOG, async () => {
        try { return {success: true, services: PluginManager.getSharedLogicCatalog()}; }
        catch { return {success: false, services: [], error: 'Shared services are unavailable.'}; }
    });
    ipcMain.handle(PluginChannels.SHARED_LOGIC_REQUEST, (_event, id, target) => {
        try { return {success:true,...PluginManager.requestSharedLogicAccess(id, target)}; }
        catch (error) { return {success:false,error:error.message}; }
    });
    ipcMain.handle(PluginChannels.RESTART, async (_event, id, sessionId) => {
        if (typeof id !== 'string' || typeof sessionId !== 'string') return {success: false, error: 'Invalid plugin restart request.'};
        return PluginManager.restartPlugin(id, sessionId);
    });

    ipcMain.handle(PluginChannels.GET_RUNTIME_STATUS, async (event, ids = []) => {
        try {
            if (typeof PluginManager.pruneStaleLoadingPlugins === "function") {
                PluginManager.pruneStaleLoadingPlugins(15000);
            }
            const pluginORM = new PluginORM(PLUGINS_REGISTRY_FILE);
            const requestedIds = Array.isArray(ids) ? ids : [];
            const statuses = await Promise.all(requestedIds.map(async (id) => {
                const diagnostics = typeof PluginManager.getPluginDiagnostics === "function"
                    ? await PluginManager.getPluginDiagnostics(id, {refreshIfMissing: true, timeoutMs: 1800})
                    : null;
                const persistedPlugin = pluginORM.getPlugin(id);
                const persistedCapabilities = Array.isArray(persistedPlugin?.capabilities)
                    ? persistedPlugin.capabilities
                    : [];
                const loadedPluginCapabilities = Array.isArray(PluginManager.getLoadedPlugin(id)?.grantedCapabilities)
                    ? PluginManager.getLoadedPlugin(id).grantedCapabilities
                    : null;
                const currentGrantedCapabilities = loadedPluginCapabilities ?? persistedCapabilities;
                const capabilityIntent = extractCapabilityDeclarationComparison(diagnostics, currentGrantedCapabilities);
                const handshakeCompatibility = diagnostics?.handshakeCompatibility && typeof diagnostics.handshakeCompatibility === "object"
                    ? diagnostics.handshakeCompatibility
                    : null;
                return {
                    id,
                    runtimeContract:getPluginRuntimeAuthoringContext(id,persistedCapabilities),
                    processOperations: PluginManager.getLoadedPlugin(id)?.instance?.__processDiagnostics?.() || [],
                    loading: !!PluginManager.loadingPlugins?.[id] && !PluginManager.getLoadedPluginReady(id) && !PluginManager.getLoadedPluginInited(id),
                    loaded: !!PluginManager.getLoadedPlugin(id),
                    ready: !!PluginManager.getLoadedPluginReady(id),
                    inited: !!PluginManager.getLoadedPluginInited(id),
                    uiExtensions: PluginManager.getLoadedPlugin(id)?.uiExtensions || null,
                    responsiveness: PluginManager.getLoadedPlugin(id)?.responsiveness || null,
                    diagnosticsLastError: typeof diagnostics?.health?.lastErrorMessage === "string"
                        ? diagnostics.health.lastErrorMessage
                        : "",
                    lastUnload: PluginManager.lastUnloadByPlugin?.[id] || null,
                    trustTier: getPluginTrustTier(currentGrantedCapabilities),
                    privilegedAuditCount: typeof PluginManager.getPrivilegedAuditTrail === "function"
                        ? PluginManager.getPrivilegedAuditTrail(id, {limit: 200}).length
                        : 0,
                    lastPrivilegedAudit: typeof PluginManager.getPrivilegedAuditTrail === "function"
                        ? (PluginManager.getPrivilegedAuditTrail(id, {limit: 1})[0] || null)
                        : null,
                    diagnosticsSummary: typeof PluginManager.getPrivilegedAuditTrail === "function"
                        ? summarizePrivilegedRuntime(PluginManager.getPrivilegedAuditTrail(id, {limit: 80}))
                        : summarizePrivilegedRuntime([]),
                    handshake: diagnostics?.handshake || null,
                    handshakeCompatibility,
                    capabilityIntent,
                    capabilityIntentSummary: buildCapabilityDeclarationSummary(capabilityIntent || {}),
                };
            }));
            return { success: true, statuses };
        } catch (error) {
            return { success: false, error: error.message, statuses: [] };
        }
    });

    ipcMain.handle(PluginChannels.GET_PRIVILEGED_AUDIT, async (_event, id, options = {}) => {
        try {
            const events = typeof PluginManager.getPrivilegedAuditTrail === "function"
                ? PluginManager.getPrivilegedAuditTrail(id, options)
                : [];
            return {
                success: true,
                pluginId: id,
                events,
            };
        } catch (error) {
            return {
                success: false,
                pluginId: id,
                error: error?.message || String(error),
                events: [],
            };
        }
    });

    ipcMain.handle(PluginChannels.ACTIVATE, async (event, id) => {
        const userORM = new UserORM(USER_CONFIG_FILE);
        try {
            const result = await PluginManager.loadPlugin(id)
            if (!result.success) {
                return {success: false, error: result.error, ...(result.notified ? {notified: true} : {}),
                    ...(result.code ? {code: result.code, compatibility: result.compatibility} : {})};
            }
            userORM.activatePlugin(id)
            return {success: true};
        } catch (error) {
            return {success: false, error: error.message || String(error)};
        }
    });

    ipcMain.handle(PluginChannels.DEACTIVATE, async (event, id) => {
        const userORM = new UserORM(USER_CONFIG_FILE);
        try {
            PluginManager.unLoadPlugin(id, {force: true, reason: "manual_unload"})
            userORM.deactivatePlugin(id)
            return {success: true};
        } catch (error) {
            return {success: false, error: error.message};
        }
    });

    ipcMain.handle(PluginChannels.DEACTIVATE_USERS, async (event, id) => {
        const userORM = new UserORM(USER_CONFIG_FILE);
        userORM.deactivatePlugin(id)
        return {success: true};
    });

    ipcMain.handle(PluginChannels.GET_ACTIVATED, async () => {
        const userORM = new UserORM(USER_CONFIG_FILE);
        try {
            const plugins = userORM.getActivatedPlugins()
            return {success: true, plugins: plugins};
        } catch (error) {
            return {success: false, error: error.message};
        }
    });

    ipcMain.handle(PluginChannels.DEACTIVATE_ALL, async () => {
        const userORM = new UserORM(USER_CONFIG_FILE);
        try {
            PluginManager.unLoadPlugins()
            userORM.deactivateAllPlugins()
            return {success: true};
        } catch (error) {
            return {success: false, error: error.message};
        }
    })

    ipcMain.handle(PluginChannels.INIT, async (event, id) => {
        const plugin = PluginManager.getLoadedPlugin(id)
        if (!plugin) {
            return {success: false, error: `Plugin "${id}" is not loaded`};
        }
        if (!plugin.ready) {
            return {success: false, error: `Plugin "${id}" is not ready`};
        }
        const diagnostics = typeof PluginManager.getPluginDiagnostics === "function"
            ? await PluginManager.getPluginDiagnostics(id, {refreshIfMissing: true, timeoutMs: 1800})
            : null;
        const handshakeCompatibility = diagnostics?.handshakeCompatibility && typeof diagnostics.handshakeCompatibility === "object"
            ? diagnostics.handshakeCompatibility
            : null;
        if (handshakeCompatibility?.status === "incompatible") {
            const primaryFinding = Array.isArray(handshakeCompatibility?.findings)
                ? handshakeCompatibility.findings.find((finding) => String(finding?.code || "").trim() === HANDSHAKE_API_INCOMPATIBLE)
                    || handshakeCompatibility.findings[0]
                : null;
            return {
                success: false,
                code: HANDSHAKE_API_INCOMPATIBLE,
                error: String(
                    primaryFinding?.message
                    || handshakeCompatibility?.summary
                    || `Plugin "${id}" is incompatible with the current host handshake contract.`
                ),
                details: {
                    handshake: diagnostics?.handshake || null,
                    handshakeCompatibility,
                },
            };
        }
        // Idempotent init: avoid duplicate init/render cascades when multiple
        // renderer paths request init during startup reconciliation.
        if (plugin.inited) {
            return {success: true, alreadyInited: true};
        }
        if (plugin.initRequested) {
            return {success: true, initInFlight: true};
        }
        plugin.initRequested = true;
        try {
            const initPayload = buildPluginInitPayload(
                plugin.grantedCapabilities || resolveHostGrantedCapabilities()
            );
            console.info("[PLUGIN_INIT_CAPABILITIES]", JSON.stringify({
                pluginId: id,
                sessionId: getPluginRuntimeSessionId(id, plugin),
                apiVersion: initPayload?.apiVersion || "",
                capabilities: Array.isArray(initPayload?.capabilities) ? initPayload.capabilities : [],
                capabilityCount: Array.isArray(initPayload?.capabilities) ? initPayload.capabilities.length : 0,
            }));
            plugin.instance.postMessage(buildHostPluginMessage("PLUGIN_INIT", {
                ...initPayload,
            }))
            return {success: true};
        } catch (error) {
            plugin.initRequested = false;
            return {success: false, error: error?.message || String(error)};
        }
    })

    ipcMain.handle(PluginChannels.RENDER, async (event, id, options) => {
        const plugin = PluginManager.getLoadedPlugin(id)
        if (!plugin) {
            console.warn("[PLUGIN_RENDER_REQUEST_REJECTED]", JSON.stringify({
                pluginId: id,
                reason: "not_loaded",
            }));
            return {success: false, error: `Plugin "${id}" is not loaded`};
        }
        if (!plugin.ready) {
            console.warn("[PLUGIN_RENDER_REQUEST_REJECTED]", JSON.stringify({
                pluginId: id,
                reason: "not_ready",
                sessionId: getPluginRuntimeSessionId(id, plugin),
            }));
            return {success: false, error: `Plugin "${id}" is not ready`};
        }
        console.info("[PLUGIN_RENDER_REQUEST]", JSON.stringify({
            pluginId: id,
            sessionId: getPluginRuntimeSessionId(id, plugin),
        }));
        try {
            postPluginRender(plugin.instance, {replace: options?.replace === true && event.sender === PluginManager.mainWindow?.webContents});
        } catch {
            return {success: false, error: 'Plugin render request could not be delivered.'};
        }
        return {success: true};
    })

    ipcMain.handle(PluginChannels.UI_MESSAGE, async (event, id, content) => {
        const plugin = PluginManager.getLoadedPlugin(id)
        if (!plugin) {
            return {success: false, error: `Plugin "${id}" is not loaded`};
        }
        if (!plugin.ready) {
            return {success: false, error: `Plugin "${id}" is not ready`};
        }
        if (content?.handler === PLUGIN_TRAY_HANDLER) return pluginTray.request(id, content?.content);
        const sessionId = getPluginRuntimeSessionId(id, plugin);
        console.info("[PLUGIN_UI_MESSAGE_RESOLVE]", JSON.stringify({
            pluginId: id,
            sessionId,
            handler: String(content?.handler || "").trim(),
        }));
        const diagnostics = typeof PluginManager.getPluginDiagnostics === "function"
            ? await PluginManager.getPluginDiagnostics(id, {refreshIfMissing: true, timeoutMs: 1800})
            : null;
        const declaredCapabilities = Array.isArray(diagnostics?.capabilities?.declaration?.declared)
            ? diagnostics.capabilities.declaration.declared
            : [];
        if (content?.handler === GATEWAY_HANDLER) {
            return pluginGateway({pluginId: id, declared: declaredCapabilities, granted: plugin.grantedCapabilities || [],
                current: () => PluginManager.getLoadedPlugin(id) === plugin && plugin.ready &&
                    getPluginRuntimeSessionId(id, plugin) === sessionId}, content.content);
        }
        if (content?.handler === COMPARE_SCRIPT) {
            if (PluginManager.getLoadedPlugin(id) !== plugin || !plugin.instance?.__compareScript)
                return {phase:'failed',code:'HOST_UNAVAILABLE'};
            return plugin.instance.__compareScript(content.content);
        }
        if (content?.handler === PICK_TAB) {
            if (PluginManager.getLoadedPlugin(id) !== plugin || !plugin.instance?.__pickBrowserTab)
                return {phase:'failed',code:'HOST_UNAVAILABLE'};
            return plugin.instance.__pickBrowserTab(content.content);
        }
        if (content?.handler === TEST_SCRIPT || content?.handler === SAVE_SCRIPT) {
            return reviewUserscript({pluginId:id, handler:content.handler, source:content.content?.source,
                current: () => PluginManager.getLoadedPlugin(id) === plugin && plugin.ready &&
                    getPluginRuntimeSessionId(id, plugin) === sessionId &&
                    ['system.ai','system.ai.request'].every(grant =>
                        declaredCapabilities.includes(grant) && plugin.grantedCapabilities?.includes(grant)),
            });
        }
        if (content?.handler === FDO_AI_LIST_ASSISTANTS_HANDLER_ID) {
            return await handleHostAiAssistantsListRequest(content?.content || {}, {
                pluginId: id,
                grantedCapabilities: plugin?.grantedCapabilities || [],
            });
        }
        if (content?.handler === FDO_AI_REQUEST_HANDLER_ID) {
            return await handleHostAiRequest(content?.content || {}, {
                pluginId: id,
                grantedCapabilities: plugin?.grantedCapabilities || [],
            });
        }
        if (content?.handler === FDO_AUTH_START_HANDLER_ID) {
            const response = await handleHostAuthBrokerStartRequest(content?.content || {}, {
                pluginId: id,
                sessionId,
                grantedCapabilities: plugin?.grantedCapabilities || [],
                declaredCapabilities,
            });
            console.info("[PLUGIN_AUTH_BROKER_RESULT]", JSON.stringify({
                pluginId: id,
                sessionId,
                handler: FDO_AUTH_START_HANDLER_ID,
                ok: response?.ok === true,
                code: String(response?.code || ""),
                correlationId: String(response?.correlationId || ""),
            }));
            return response;
        }
        if (content?.handler === FDO_AUTH_REFRESH_HANDLER_ID) {
            const response = await handleHostAuthBrokerRefreshRequest(content?.content || {}, {
                pluginId: id,
                sessionId,
                grantedCapabilities: plugin?.grantedCapabilities || [],
                declaredCapabilities,
            });
            console.info("[PLUGIN_AUTH_BROKER_RESULT]", JSON.stringify({
                pluginId: id,
                sessionId,
                handler: FDO_AUTH_REFRESH_HANDLER_ID,
                ok: response?.ok === true,
                code: String(response?.code || ""),
                correlationId: String(response?.correlationId || ""),
            }));
            return response;
        }
        if (content?.handler === FDO_AUTH_LOGOUT_HANDLER_ID) {
            const response = await handleHostAuthBrokerLogoutRequest(content?.content || {}, {
                pluginId: id,
                sessionId,
                grantedCapabilities: plugin?.grantedCapabilities || [],
                declaredCapabilities,
            });
            console.info("[PLUGIN_AUTH_BROKER_RESULT]", JSON.stringify({
                pluginId: id,
                sessionId,
                handler: FDO_AUTH_LOGOUT_HANDLER_ID,
                ok: response?.ok === true,
                code: String(response?.code || ""),
                correlationId: String(response?.correlationId || ""),
            }));
            return response;
        }
        if (content?.handler === FDO_SESSION_REQUEST_HANDLER_ID) {
            const response = await handleHostSessionRequest(content?.content || {}, {
                pluginId: id,
                sessionId,
                grantedCapabilities: plugin?.grantedCapabilities || [],
                declaredCapabilities,
            });
            console.info("[PLUGIN_SESSION_REQUEST_RESULT]", JSON.stringify({
                pluginId: id,
                sessionId,
                ok: response?.ok === true,
                code: String(response?.code || ""),
                correlationId: String(response?.correlationId || ""),
                status: Number.isFinite(response?.status) ? Number(response.status) : undefined,
            }));
            return response;
        }
        if (content?.handler === FDO_BROWSER_OPEN_HANDLER_ID) {
            return await handleHostBrowserOpenRequest(content?.content || {}, {
                pluginId: id,
                openExternal: (url) => shell.openExternal(url),
            });
        }
        if (content?.handler === HOST_PRIVILEGED_HANDLER || content?.handler === SDK_PRIVILEGED_ACTION_HANDLER) {
            try {
                const response = await handlePrivilegedAction(id, plugin, content?.content || {});
                console.info("[PLUGIN_UI_BRIDGE_PRIVILEGED_RESULT]", JSON.stringify({
                    pluginId: id,
                    sessionId,
                    handler: content?.handler || HOST_PRIVILEGED_HANDLER,
                    ok: response?.ok,
                    code: response?.code || "",
                    correlationId: response?.correlationId || "",
                }));
                return response;
            } catch (error) {
                const correlationId = typeof content?.content?.correlationId === "string"
                    ? content.content.correlationId
                    : `priv-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
                const failure = {
                    ok: false,
                    correlationId,
                    error: error?.message || String(error),
                    code: error?.code || "HOST_ACTION_FAILED",
                };
                console.warn("[PLUGIN_UI_BRIDGE_PRIVILEGED_ERROR]", JSON.stringify({
                    pluginId: id,
                    sessionId,
                    handler: content?.handler || HOST_PRIVILEGED_HANDLER,
                    code: failure.code,
                    correlationId: failure.correlationId,
                    error: failure.error,
                }));
                return failure;
            }
        }
        return await dispatchPluginUiMessageAndAwaitResult(id, plugin, content);
    })

    ipcMain.handle(PluginChannels.GET_DOCTOR_PRESENTATION, (_event, diagnostics, options) => normalizePluginDoctorPresentation(diagnostics, options));

    ipcMain.handle(PluginChannels.CHECK_PUBLISHING, (_event, files) => checkPublishingWorkspace(files));
    ipcMain.handle(PluginChannels.TYPECHECK, async (_event, data) => {
        try { return typecheckPluginWorkspace(data?.latestContent); }
        catch (error) { return {success: false, error: error.message}; }
    });
    ipcMain.handle(PluginChannels.BUILD, async (event, data) => {
        try {
            const latestContent = data?.latestContent || {};
            const result = await buildUsingEsbuild(latestContent)
            const runtime = result.outputFiles?.find(file => !file.path.endsWith('.map'));
            return {success: true, files: result, compatibility: inspectPluginCompatibility(latestContent['/package.json'], runtime?.text)}
        } catch (error) {
            return {success: false, error: "Build error: "+error.toString()};
        }
    });

    ipcMain.handle(PluginChannels.RUN_TESTS, async (event, data) => {
        try {
            return await runPluginWorkspaceTests(data?.latestContent || {},
                data?.restricted === true ? {restricted:true,timeoutMs:10000} : {});
        } catch (error) {
            return {success: false, error: `Test error: ${error.toString()}`, output: ""};
        }
    });

    ipcMain.handle(PluginChannels.DEPLOY_FROM_EDITOR, async (event, data) => {
        const reportProgress = (progress, message) => {
            if (!event.sender?.isDestroyed?.()) {
                event.sender?.send?.(PluginChannels.on_off.DEPLOY_PROGRESS, {
                    requestId: data.requestId, progress, message,
                });
            }
        };
        try {
            const pluginORM = new PluginORM(PLUGINS_REGISTRY_FILE);
            const userORM = new UserORM(USER_CONFIG_FILE);
            const plugin = pluginORM.getPlugin(data.name);
            assertEditorInstallationIdentity(plugin, data.installationHome);
            let pathToDir = path.join(PLUGINS_DIR, `${data.name}_${data.sandbox}`)
            if (plugin?.registry) return {success: false, error: 'This plugin is managed by the registry. Install a registry release, or export a source copy for local development.'};
            if (plugin?.gitops && !plugin.gitops.paused) return {success: false, error: 'This plugin is managed by GitOps. Pause sync before deploying local edits.'};
            if (plugin) {
                pathToDir = plugin.home
            }
            const pathToPlugin = path.join(pathToDir, data.entrypoint)
            const metadata = normalizeAndValidatePluginMetadata(data.metadata)

            let packageText = data.packageJson;
            if (packageText === undefined) {
                packageText = await readFile(path.join(pathToDir, 'package.json'), 'utf8').catch(error => {
                    if (error.code === 'ENOENT') return '{}';
                    throw error;
                });
            }
            assertPluginCompatibility(inspectPluginCompatibility(packageText, data.content));
            if (data.packageJson !== undefined) {
                const manifest = JSON.parse(packageText);
                manifest.main = data.entrypoint;
                packageText = JSON.stringify(manifest, null, 2);
            }
            reportProgress(60, "Writing plugin files…");
            await ensureAndWrite(pathToPlugin, data.content)
            if (data.packageJson !== undefined) await ensureAndWrite(path.join(pathToDir, 'package.json'), packageText);
            reportProgress(70, "Signing plugin…");
            const signResult = await Certs.signWithCertificate(pathToDir, data.rootCert)
            if (!signResult.success) {
                return signResult
            }
            const capabilities = Array.isArray(data?.capabilities) ? data.capabilities : (plugin?.capabilities || []);
            reportProgress(80, "Registering plugin…");
            await registerEditorBuild(event, data.name, metadata, pathToDir, data.entrypoint, capabilities);
            PluginManager.sendToMainWindow(PluginChannels.on_off.SIGNATURE_CHANGED, data.name);
            const shouldReload = !!PluginManager.getLoadedPlugin(data.name) || userORM.getActivatedPlugins().includes(data.name);
            if (shouldReload) {
                reportProgress(90, "Restarting plugin…");
                await PluginManager.unLoadPlugin(data.name, {force: true});
                const reloadResult = await PluginManager.loadPlugin(data.name);
                if (!reloadResult?.success) {
                    return {success: false, error: reloadResult?.error || `Failed to reload plugin "${data.name}" after deploy.`};
                }
            }

            const mainWindow = PluginManager.mainWindow
            if (mainWindow) {
                mainWindow.focus()
            }
            mainWindow?.webContents.send(PluginChannels.on_off.DEPLOY_FROM_EDITOR, data.name);
            reportProgress(100, "Deployment complete");
            NotificationCenter.addNotification({source: 'builds', title: `${metadata.name}: deployment completed`, type: 'success',
                message: shouldReload ? `Version ${metadata.version} was signed and installed. The enabled plugin was restarted.` : `Version ${metadata.version} was signed and installed. Open Manage Plugins to review its activation and permissions.`,
                actions: [{kind: 'manage-plugin', pluginId: data.name}]});
            return {success: true}
        } catch (error) {
            return {success: false, error: error.message};
        }
    })

    ipcMain.handle(PluginChannels.SAVE_FROM_EDITOR, async (event, data) => {
        try {
            const pluginORM = new PluginORM(PLUGINS_REGISTRY_FILE);
            const plugin = pluginORM.getPlugin(data.name);
            assertEditorInstallationIdentity(plugin, data.installationHome);
            let pathToDir;
            if (plugin?.registry) return {success: false, error: 'This plugin is managed by the registry. Install a registry release, or export a source copy for local development.'};
            if (plugin?.gitops && !plugin.gitops.paused) return {success: false, error: 'This plugin is managed by GitOps. Pause sync before saving local edits.'};
            if (!plugin?.gitops?.paused && (data.dir === "sandbox" || data.dir.includes(data.sandbox) || !plugin)) {
                pathToDir = path.join(PLUGINS_DIR, data.name)
            } else {
                pathToDir = plugin.home
            }

            await syncPluginDir(pathToDir, data.content, data.directories || [])

            const signResult = await Certs.signWithCertificate(pathToDir, data.rootCert)
            if (!signResult.success) {
                return signResult
            }

            const metadata = normalizeAndValidatePluginMetadata(data.metadata)
            const capabilities = Array.isArray(data?.capabilities) ? data.capabilities : (plugin?.capabilities || []);
            await registerEditorBuild(event, data.name, metadata, pathToDir, data.entrypoint, capabilities);
            PluginManager.sendToMainWindow(PluginChannels.on_off.SIGNATURE_CHANGED, data.name);

            if (data.dir.includes(data.sandbox)) {
                rmSync(data.dir, {recursive: true, force: true})
                const mainWindow = PluginManager.mainWindow
                mainWindow.webContents.send(PluginChannels.on_off.DEPLOY_FROM_EDITOR, data.name);
            }

            NotificationCenter.addNotification({source: 'builds', title: `${metadata.name}: plugin changes saved`, type: 'success',
                message: `Version ${metadata.version} and its source files were saved and signed. Reopen or restart the plugin to use the saved changes.`,
                actions: [{kind: 'manage-plugin', pluginId: data.name}]});
            const senderWindow = BrowserWindow.fromWebContents(event.sender);
            if (senderWindow && !senderWindow.isDestroyed()) {
                senderWindow.destroy();
            } else {
                const editorWindowInstance = editorWindow.getWindow();
                if (editorWindowInstance && !editorWindowInstance.isDestroyed()) {
                    editorWindowInstance.destroy();
                }
            }

            return {success: true}
        } catch (error) {
            return {success: false, error: error.message};
        }
    })

    ipcMain.handle(PluginChannels.VERIFY_SIGNATURE, async (event, id) => {
        const pluginORM = new PluginORM(PLUGINS_REGISTRY_FILE);
        const plugin = pluginORM.getPlugin(id)
        return Certs.verifyPlugin(plugin.home, {registryOrigin: plugin.registry?.origin})
    })

    ipcMain.handle(PluginChannels.SIGN, async (event, id, signerLabel) => {
        const pluginORM = new PluginORM(PLUGINS_REGISTRY_FILE);
        const plugin = pluginORM.getPlugin(id)
        if (plugin?.registry) return {success: false, error: 'Registry source retains its publisher signature. Export a source copy to sign local changes.'};
        const result = await Certs.signWithCertificate(plugin.home, signerLabel);
        if (result.success) PluginManager.sendToMainWindow(PluginChannels.on_off.SIGNATURE_CHANGED, id);
        return result;
    })

    ipcMain.handle(PluginChannels.EXPORT, async (event, id) => {
        const pluginORM = new PluginORM(PLUGINS_REGISTRY_FILE);
        const plugin = pluginORM.getPlugin(id)

        const archive = new ZipArchive({ zlib: { level: 9 } });
        const passThrough = new stream.PassThrough();
        const chunks = [];

        archive.on('error', err => {
            NotificationCenter.addNotification({source: 'plugins', title: `${pluginDisplayName(plugin)} could not be exported`, message: 'The plugin archive could not be created. Check disk space and plugin file access, then export again.', details: err.toString(), type: "danger", actions: [{kind: 'manage-plugin', pluginId: id}]});
        });

        passThrough.on('data', chunk => chunks.push(chunk));

        archive.pipe(passThrough);

        const ig = await getIgnoreInstance(plugin.home, [], {includeDist: true});
        const existingFiles = await getAllFilesWithIgnorance(plugin.home, relativePath => !ig.ignores(relativePath));

        for (const absFile of existingFiles) {
            const relativePath = path.relative(plugin.home, absFile);
            archive.file(absFile, { name: relativePath });
        }

        return new Promise((resolve, reject) => {
            passThrough.on('end', () => resolve(Buffer.concat(chunks)));
            passThrough.on('error', reject);
            archive.on('error', reject);
            void archive.finalize().catch(reject);
        });
    })

    const setCapabilities = async (id, capabilities = []) => {
        try {
            const loadedPlugin = PluginManager.getLoadedPlugin(id);
            const previousGrantedCapabilities = Array.isArray(loadedPlugin?.grantedCapabilities)
                ? [...loadedPlugin.grantedCapabilities]
                : [];
            const pluginORM = new PluginORM(PLUGINS_REGISTRY_FILE);
            const result = pluginORM.setPluginCapabilities(id, capabilities);
            if (!result.success) {
                return result;
            }
            // Diagnostics reflect persisted grants even for inactive plugins or
            // when restarting an active worker subsequently fails.
            for (const window of BrowserWindow.getAllWindows()) {
                if (!window.isDestroyed() && window.__fdoEditorWindow) {
                    window.webContents.send(PluginChannels.on_off.CAPABILITIES_CHANGED, {pluginId: id});
                }
            }
            invalidateHostServices(id);
            PluginManager.invalidateSharedLogic?.(id);
            const plugin = pluginORM.getPlugin(id);
            const nextGrantedCapabilities = Array.isArray(result.capabilities)
                ? [...result.capabilities]
                : [];
            let runtimeRestarted = false;
            let runtimeRestartError = "";
            if (loadedPlugin) {
                const storageChanged = didStorageCapabilityFamilyChange(previousGrantedCapabilities, nextGrantedCapabilities);
                const networkChanged = didNetworkCapabilityFamilyChange(previousGrantedCapabilities, nextGrantedCapabilities);
                const hostServicesChanged = JSON.stringify(previousGrantedCapabilities.filter(cap => /^(secrets|ssh)\./.test(cap)).sort()) !== JSON.stringify(nextGrantedCapabilities.filter(cap => /^(secrets|ssh)\./.test(cap)).sort());
                // Every SDK grant and the sandbox policy are installed at worker
                // bootstrap. Updating only the host record leaves process grants stale.
                const grantsChanged = JSON.stringify([...previousGrantedCapabilities].sort()) !== JSON.stringify([...nextGrantedCapabilities].sort());
                if (grantsChanged) {
                    const restartReason = storageChanged
                        ? "capabilities_storage_changed"
                        : networkChanged ? "capabilities_network_changed"
                            : hostServicesChanged ? "capabilities_host_services_changed" : "capabilities_changed";
                    try {
                        await PluginManager.unLoadPlugin(id, {force: true, reason: restartReason});
                        const restartResult = await PluginManager.loadPlugin(id);
                        if (restartResult?.success) {
                            runtimeRestarted = true;
                        } else {
                            runtimeRestartError = restartResult?.error || "Failed to restart plugin runtime after capability family update.";
                        }
                    } catch (restartError) {
                        runtimeRestartError = restartError?.message || String(restartError);
                    }
                } else {
                    loadedPlugin.grantedCapabilities = nextGrantedCapabilities;
                    if (!nextGrantedCapabilities.includes('system.tray')) pluginTray.remove(id);
                }
                if (typeof PluginManager.clearPrivilegedApprovalSession === "function") {
                    PluginManager.clearPrivilegedApprovalSession(id);
                }
                if (typeof PluginManager.clearPrivilegedAuditTrail === "function") {
                    PluginManager.clearPrivilegedAuditTrail(id);
                }
                if (typeof PluginManager.refreshPluginDiagnostics === "function") {
                    void PluginManager.refreshPluginDiagnostics(id, {timeoutMs: 1800});
                }
            }
            return {
                success: true,
                capabilities: result.capabilities,
                plugin,
                runtimeRestarted,
                runtimeRestartError,
            };
        } catch (error) {
            return {success: false, error: error?.message || String(error)};
        }
    };

    ipcMain.handle(PluginChannels.SET_CAPABILITIES, (_event, id, capabilities) => setCapabilities(id, capabilities));
    const grantSharedLogicAccess = async (id, target, installedProviderId = target.providerId) => {
        validateSharedTarget(target);
        const resolvedTarget = {...target, providerId: installedProviderId};
        validateSharedTarget(resolvedTarget);
        const registry = new PluginORM(PLUGINS_REGISTRY_FILE);
        const plugin = registry.getPlugin(id);
        if (!plugin) throw new Error('Save or deploy the consumer before adding shared-service access.');
        registry.setSharedLogicBinding(id, target, installedProviderId);
        const capabilities = [...new Set([...(plugin.capabilities || []), 'plugins.shared.use', sharedCapability(target), sharedCapability(resolvedTarget)])];
        const result = await setCapabilities(id, capabilities);
        if (!result.success) return result;
        const persisted = new PluginORM(PLUGINS_REGISTRY_FILE).getPlugin(id)?.capabilities || [];
        if (!persisted.includes(sharedCapability(target)) || !persisted.includes(sharedCapability(resolvedTarget))) throw new Error('The access could not be saved. Try again.');
        new PluginORM(PLUGINS_REGISTRY_FILE).dismissGrantedSharedLogicRequests(id, capabilities);
        return {...result, target, installedProviderId};
    };
    ipcMain.handle(PluginChannels.SHARED_LOGIC_GRANT, async (_event, id, target, installedProviderId) => {
        try {return await grantSharedLogicAccess(id, target, installedProviderId);}
        catch (error) {return {success: false, error: error.message};}
    });
    ipcMain.handle(PluginChannels.SHARED_LOGIC_REVIEW, async (_event, id, requestId, decision, installedProviderId) => {
        try {
            if (!['approve','dismiss'].includes(decision)) return {success:false,error:'Choose approve or dismiss.'};
            const registry = new PluginORM(PLUGINS_REGISTRY_FILE);
            const plugin = registry.getPlugin(id);
            const request = plugin?.sharedLogicRequests?.find(item => item.id === requestId);
            if (!request) return {success:false,error:'This request is no longer pending.'};
            if (decision === 'approve') {
                return await grantSharedLogicAccess(id, {providerId: request.providerId, name: request.name, version: request.version}, installedProviderId);
            }
            registry.dismissSharedLogicRequest(id, requestId);
            return {success:true};
        } catch (error) { return {success:false,error:error.message}; }
    });

    ipcMain.handle(PluginChannels.GET_LOG_TAIL, async (_event, id, options = {}) => {
        try {
            return await getPluginLogTail(id, options);
        } catch (error) {
            return {success: false, error: error?.message || String(error), pluginId: id, logs: [], combined: ""};
        }
    });

    ipcMain.handle(PluginChannels.GET_LOG_TRACE, async (_event, id, options = {}) => {
        try {
            return await getPluginLogTrace(id, options);
        } catch (error) {
            return {success: false, error: error?.message || String(error), pluginId: id, combined: ""};
        }
    });
}
