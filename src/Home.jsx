import {PluginDoctorFailures} from './components/PluginDoctorFailures';
import {summarizePrivilegedRuntime, pluginFailureReviewKey, hasUnreviewedPluginFailures} from './utils/plugins/security/pluginTrustTier';
import {pluginDisplayName, operationError} from './utils/desktop/notificationContent';
import {subscribePluginEvent} from './utils/plugins/runtime/subscribePluginEvent';
import React, {lazy, Suspense, useCallback, useEffect, useRef, useState} from 'react'
import classNames from "classnames";
import {
    Alignment,
    Button,
    Card,
    Dialog,
    HotkeysTarget,
    Icon,
    InputGroup,
    Menu,
    MenuItem,
    Navbar,
    NavbarDivider,
    NavbarGroup,
    PopoverNext as Popover,
    Switch,
    Tag,
} from "@blueprintjs/core";
import * as styles from './Home.module.scss'
import {NavigationPluginsButton} from "./components/NavigationPluginsButton.jsx";
import {AppToaster} from "./components/AppToaster.jsx";
import {PluginContainer} from "./components/PluginContainer.jsx";
import {SideBar} from "./components/SideBar.jsx";
import {invokePluginUiAction, normalizePluginUiExtensions, pluginUiActionKey, assertPluginUiActionResponse, pluginUiActionRefresh} from './utils/plugins/runtime/pluginUiActions';
import {requestPluginUiRender, reportPluginUiLifecycle} from './utils/plugins/runtime/pluginUiLifecycle';
import {PLUGIN_UI_PREFERENCES_KEY, readPluginUiPreferences, normalizePluginUiPreferences, orderPluginUiItems} from './utils/plugins/runtime/pluginUiPreferences';
import {PluginShortcutsDialog} from './components/PluginShortcutsDialog';
import {CommandBar} from "./components/CommandBar.jsx";
import FdoPet from "./components/common/FdoPet.jsx";
import {NotificationsPanel} from "./components/NotificationsPanel.jsx";
import {pluginTrace} from "./utils/plugins/runtime/pluginTrace";
import {classifyPluginError} from "./utils/plugins/runtime/pluginErrorClassification";
import {getCapabilityPresentation} from "./utils/presentation/capabilityPresentation";
import {parseMissingCapabilityDiagnosticsFromError} from "./utils/presentation/parseMissingCapabilitiesFromError";
import {classifyPrivilegedActionIssue, extractPrivilegedActionDiagnostics} from "./utils/presentation/privilegedActionIssuePresentation";
import {getPluginTrustTier} from "./utils/plugins/security/pluginTrustTier";
import {buildCapabilityDeclarationSummary} from "./utils/plugins/security/pluginCapabilityDeclaration";
import {resolveBlueprintIcon, sanitizeBlueprintIcon} from "./utils/presentation/blueprintIcons";
import {toCanonicalCapabilityId} from "./utils/plugins/security/pluginCapabilities";
import {
    formatDiagnosticExactFixForCode,
    getDiagnosticFixTemplateForCode,
} from "./utils/plugins/validation/diagnosticFixTemplates";
import {
    createPluginDoctorPresentation,
    DEFAULT_PLUGIN_DOCTOR_OPTIONS,
} from "./utils/plugins/runtime/pluginDoctor";

// Lazy load settings dialog (only needed when opened)
const SettingsDialog = lazy(() => import("./components/settings/SettingsDialog.jsx").then(m => ({default: m.SettingsDialog})));
const AiChatDialog = lazy(() => import("./components/ai-chat/AiChatDialog.jsx").then(m => ({default: m.AiChatDialog})));

function summarizeWorkflowContracts(events = []) {
    const workflowEvents = (Array.isArray(events) ? events : []).filter((event) => typeof event?.workflowId === "string" && event.workflowId.trim());
    const grouped = workflowEvents.reduce((acc, event) => {
        const workflowId = event.workflowId.trim();
        if (!acc.has(workflowId)) {
            acc.set(workflowId, []);
        }
        acc.get(workflowId).push(event);
        return acc;
    }, new Map());

    return [...grouped.entries()].map(([workflowId, workflowEntries]) => {
        const ordered = workflowEntries.slice().sort((left, right) => String(left?.timestamp || "").localeCompare(String(right?.timestamp || "")));
        const latest = ordered[ordered.length - 1] || {};
        const approvalEvent = ordered.find((entry) => typeof entry?.confirmationDecision === "string" && entry.confirmationDecision.trim());
        const stepEvents = ordered.filter((entry) => entry?.stepId || entry?.stepTitle);
        const stepMap = new Map();
        stepEvents.forEach((entry) => {
            const key = String(entry.stepId || entry.stepTitle || "").trim() || `step-${stepMap.size + 1}`;
            stepMap.set(key, entry);
        });
        const steps = [...stepMap.values()];
        const failedSteps = steps.filter((entry) => entry?.stepStatus === "error" || entry?.error?.code || entry?.error?.message);
        const completedSteps = steps.filter((entry) => entry?.stepStatus === "ok");
        return {
            workflowId,
            title: latest.workflowTitle || ordered.find((entry) => entry?.workflowTitle)?.workflowTitle || "",
            kind: latest.workflowKind || ordered.find((entry) => entry?.workflowKind)?.workflowKind || "",
            scope: latest.scope || ordered.find((entry) => entry?.scope)?.scope || "",
            status: latest.workflowStatus || (latest.success === true ? "completed" : latest.success === false ? "failed" : ""),
            approval: approvalEvent?.confirmationDecision || "",
            startedAt: ordered[0]?.timestamp || "",
            lastUpdatedAt: latest.timestamp || "",
            steps,
            completedStepCount: completedSteps.length,
            failedStepCount: failedSteps.length,
        };
    }).sort((left, right) => String(right.lastUpdatedAt || "").localeCompare(String(left.lastUpdatedAt || "")));
}

function getCompactTrustTierLabel(trustTier = {}) {
    switch (trustTier?.id) {
        case "high-trust-administrative":
            return "Admin";
        case "scoped-operator":
            return "Operator";
        default:
            return "Basic";
    }
}

function getCompactCapabilityIntentLabel(summary = {}) {
    switch (summary?.status) {
        case "aligned":
            return "Aligned";
        case "missing":
            return "Missing grants";
        case "extra-grants":
            return "Extra grants";
        case "undeclared":
            return "No intent";
        default:
            return "Intent";
    }
}

function getPluginStatusChip(selectedPluginTrustTier = {}, selectedPluginCapabilityIntentSummary = null, hasCapabilityIntent = false) {
    const trustLabel = getCompactTrustTierLabel(selectedPluginTrustTier);
    if (!hasCapabilityIntent || !selectedPluginCapabilityIntentSummary) {
        return {
            intent: selectedPluginTrustTier.intent === "none" ? "primary" : selectedPluginTrustTier.intent,
            label: trustLabel,
            tooltip: selectedPluginTrustTier.title || trustLabel,
        };
    }

    const chipIntent = selectedPluginCapabilityIntentSummary.intent && selectedPluginCapabilityIntentSummary.intent !== "none"
        ? selectedPluginCapabilityIntentSummary.intent
        : (selectedPluginTrustTier.intent === "none" ? "primary" : selectedPluginTrustTier.intent);
    const capabilityLabel = getCompactCapabilityIntentLabel(selectedPluginCapabilityIntentSummary);
    return {
        intent: chipIntent,
        label: `${trustLabel} · ${capabilityLabel}`,
        tooltip: `${selectedPluginTrustTier.title}. ${selectedPluginCapabilityIntentSummary.title}. ${selectedPluginCapabilityIntentSummary.summary}`,
    };
}

function shouldShowPluginStatusIndicator(summary = null, hasCapabilityIntent = false) {
    if (!hasCapabilityIntent || !summary) {
        return false;
    }
    return summary.status === "missing" || summary.status === "extra-grants" || summary.status === "undeclared";
}

function DiagnosticFixTemplateBlock({
    code = "",
    template = null,
    exactFix = "",
    onCopyExactFix = null,
}) {
    if (!template) {
        return null;
    }
    const normalizedCode = String(code || "").trim();
    const normalizedExactFix = String(exactFix || "").trim();
    const steps = Array.isArray(template.steps) ? template.steps : [];
    const docsLinks = Array.isArray(template.docsLinks) ? template.docsLinks : [];

    return (
        <Card style={{border: "1px solid #eef0f2", background: "#ffffff", marginTop: "10px"}}>
            <div className="bp6-text-small" style={{fontWeight: 600}}>
                {template.title || "Recommended fix"}
                {normalizedCode ? <> (<code>{normalizedCode}</code>)</> : null}
            </div>
            {template.summary ? (
                <div className="bp6-text-small bp6-text-muted" style={{marginTop: "6px"}}>
                    {template.summary}
                </div>
            ) : null}
            {normalizedExactFix ? (
                <div style={{marginTop: "8px"}}>
                    <div className="bp6-text-small" style={{fontWeight: 600, marginBottom: "6px"}}>Exact fix</div>
                    <pre className="bp6-code-block" style={{whiteSpace: "pre-wrap", marginBottom: "8px"}}>
                        {normalizedExactFix}
                    </pre>
                    <Button
                        size={"small"}
                        variant={"minimal"}
                        icon="duplicate"
                        onClick={onCopyExactFix}
                    >
                        Copy exact fix
                    </Button>
                </div>
            ) : null}
            {steps.length > 0 ? (
                <div style={{marginTop: "10px"}}>
                    <div className="bp6-text-small" style={{fontWeight: 600, marginBottom: "4px"}}>Steps</div>
                    <ol className="bp6-text-small bp6-text-muted" style={{margin: 0, paddingLeft: "18px"}}>
                        {steps.map((step, index) => (
                            <li key={`${normalizedCode || "fix"}-step-${index}`}>{step}</li>
                        ))}
                    </ol>
                </div>
            ) : null}
            {docsLinks.length > 0 ? (
                <div style={{marginTop: "10px"}}>
                    <div className="bp6-text-small" style={{fontWeight: 600, marginBottom: "4px"}}>Docs</div>
                    <div style={{display: "flex", flexDirection: "column", gap: "4px"}}>
                        {docsLinks.map((entry, index) => (
                            <a
                                key={`${normalizedCode || "fix"}-docs-${index}`}
                                className="bp6-text-small"
                                href={entry.url}
                                target="_blank"
                                rel="noreferrer"
                            >
                                {entry.title || entry.url}
                            </a>
                        ))}
                    </div>
                </div>
            ) : null}
        </Card>
    );
}

function classifyValidationScenario(event = {}) {
    const errorCode = String(event?.error?.code || "").trim();
    if (errorCode === "CAPABILITY_DENIED") return "Capability denial";
    if (errorCode === "PROCESS_SPAWN_ENOENT" || errorCode === "STEP_PROCESS_SPAWN_ENOENT") return "Missing CLI";
    if (errorCode === "PROCESS_EXIT_NON_ZERO" || errorCode === "TIMEOUT" || errorCode === "OS_ERROR" || errorCode === "PROCESS_SPAWN_PERMISSION_DENIED") {
        if (event?.action === "system.workflow.run" || event?.workflowId) {
            return "Workflow execution failure";
        }
        return "Process execution failure";
    }
    if (errorCode === "STEP_FAILED" || errorCode === "STEP_TIMEOUT" || errorCode === "STEP_OS_ERROR") return "Workflow execution failure";
    if (errorCode === "SCOPE_VIOLATION" || errorCode === "STEP_SCOPE_VIOLATION" || errorCode === "SCOPE_DENIED") return "Scope policy rejection";
    if (errorCode === "CLIPBOARD_UNSUPPORTED") return "Clipboard unavailable";
    if (errorCode === "CLIPBOARD_READ_FAILED" || errorCode === "CLIPBOARD_WRITE_FAILED") return "Clipboard operation failed";
    if (errorCode === "CANCELLED" || String(event?.confirmationDecision || "") === "denied") return "Confirmation rejected";
    if (event?.workflowId) {
        if (event?.workflowStatus === "completed") return "Workflow success";
        if (event?.workflowStatus === "partial") return "Workflow partial failure";
        if (event?.workflowStatus === "failed") return "Workflow failure";
        return "Workflow execution";
    }
    if (event?.action === "system.process.exec" && event?.success === true) return "Process execution success";
    if (event?.action === "system.process.exec" && event?.success === false) return "Process execution failure";
    if (event?.action === "system.clipboard.read" && event?.success === true) return "Clipboard read success";
    if (event?.action === "system.clipboard.read" && event?.success === false) return "Clipboard read failure";
    if (event?.action === "system.clipboard.write" && event?.success === true) return "Clipboard write success";
    if (event?.action === "system.clipboard.write" && event?.success === false) return "Clipboard write failure";
    if (event?.success === true) return "Privileged action success";
    if (event?.success === false) return "Privileged action failure";
    return "Observed activity";
}

function summarizeValidationScenarios(events = []) {
    const grouped = new Map();
    (Array.isArray(events) ? events : []).forEach((event) => {
        const label = classifyValidationScenario(event);
        if (!grouped.has(label)) {
            grouped.set(label, []);
        }
        grouped.get(label).push(event);
    });

    return [...grouped.entries()].map(([label, scenarioEvents]) => {
        const ordered = scenarioEvents.slice().sort((left, right) => String(right?.timestamp || "").localeCompare(String(left?.timestamp || "")));
        const latest = ordered[0] || {};
        return {
            label,
            count: ordered.length,
            latest,
            scopes: [...new Set(ordered.map((entry) => String(entry?.scope || "").trim()).filter(Boolean))],
            workflows: [...new Set(ordered.map((entry) => String(entry?.workflowId || "").trim()).filter(Boolean))],
            codes: [...new Set(ordered.map((entry) => String(entry?.error?.code || "").trim()).filter(Boolean))],
        };
    }).sort((left, right) => right.count - left.count || left.label.localeCompare(right.label));
}

function collectMissingProcessScopeIds({
    missingCapabilities = [],
    missingCapabilityDiagnostics = [],
    details = "",
    extraDetails = null,
} = {}) {
    const normalizeProcessScopeId = (value = "") => String(value || "")
        .trim()
        .replace(/^system\.process\.scope\./i, "")
        .replace(/^[`"'“”‘’([{]+|[`"'“”‘’)\]}]+$/g, "")
        .replace(/[.,;:!?]+$/g, "")
        .trim();
    const processScopeIdsFromCapabilities = (Array.isArray(missingCapabilities) ? missingCapabilities : [])
        .map((item) => String(item || "").trim())
        .filter((item) => item.startsWith("system.process.scope."))
        .map((item) => normalizeProcessScopeId(item))
        .filter(Boolean);
    const processScopeIdsFromDiagnostics = (Array.isArray(missingCapabilityDiagnostics) ? missingCapabilityDiagnostics : [])
        .map((item) => String(item?.capability || "").trim())
        .filter((item) => item.startsWith("system.process.scope."))
        .map((item) => normalizeProcessScopeId(item))
        .filter(Boolean);
    const processScopeIdsFromDetails = [...String(details || "").matchAll(/system\.process\.scope\.([a-zA-Z0-9._-]+)/g)]
        .map((match) => normalizeProcessScopeId(match?.[1]))
        .filter(Boolean);
    const processScopeIdsFromUnknownScopeDetails = [...String(details || "").matchAll(/process scope "([a-zA-Z0-9._-]+)"/gi)]
        .map((match) => normalizeProcessScopeId(match?.[1]))
        .filter(Boolean);
    const processScopeIdsFromExtraDetails = [
        extraDetails?.scope,
        extraDetails?.workflow?.scope,
    ]
        .map((item) => normalizeProcessScopeId(item))
        .filter(Boolean);

    return [...new Set([
        ...processScopeIdsFromCapabilities,
        ...processScopeIdsFromDiagnostics,
        ...processScopeIdsFromDetails,
        ...processScopeIdsFromUnknownScopeDetails,
        ...processScopeIdsFromExtraDetails,
    ])];
}

function isScopedCapability(capabilityId = "") {
    const normalizedCapabilityId = String(capabilityId || "").trim();
    return normalizedCapabilityId.startsWith("system.process.scope.")
        || normalizedCapabilityId.startsWith("system.fs.scope.")
        || normalizedCapabilityId.startsWith("system.network.scope.");
}

function getRequestedCommandPathFromIssue({
    code = "",
    details = "",
    extraDetails = null,
} = {}) {
    const diagnostics = extractPrivilegedActionDiagnostics({
        code,
        details,
        extraDetails,
    });
    return String(
        diagnostics?.command?.command
        || (diagnostics?.command?.text || "").trim().split(/\s+/)[0]
        || ""
    ).trim();
}

function shouldUseStructuredMissingCapabilities({
    code = "",
    details = "",
} = {}) {
    const normalizedCode = String(code || "").trim().toUpperCase();
    const text = String(details || "").trim();
    if (!text && normalizedCode !== "CAPABILITY_DENIED") {
        return false;
    }
    if (normalizedCode === "CAPABILITY_DENIED") {
        return true;
    }
    return (
        /\bmissing\s+required\s+capabilit(?:y|ies)\b/i.test(text)
        || /\bcapability\b\s+["`'a-zA-Z0-9._-]+\s+\bis\s+required\b/i.test(text)
        || /\bcapabilities?\b\s+.+\s+\bare\s+required\b/i.test(text)
    );
}

function isAbsolutePathCandidate(value = "") {
    const normalized = String(value || "").trim();
    if (!normalized) return false;
    return /^([a-zA-Z]:[\\/]|\\\\|\/)/.test(normalized);
}

function basenameFromCommand(command = "") {
    const normalized = String(command || "").trim();
    if (!normalized) {
        return "";
    }
    const segments = normalized.split(/[\\/]/).filter(Boolean);
    return segments[segments.length - 1] || "";
}

function extractDeniedProcessArgument({
    details = "",
    extraDetails = null,
} = {}) {
    const text = String(details || "").trim();
    const fallbackExecutableName = basenameFromCommand(extraDetails?.command || "");
    const defaultResult = {
        reason: "",
        kind: "",
        argument: "",
        argumentPath: "",
        deniedEnvKeys: [],
        scopeId: "",
        executableName: "",
        pathSource: "",
    };
    const structuredScopeViolation = (
        extraDetails?.scopeViolation && typeof extraDetails.scopeViolation === "object"
    )
        ? extraDetails.scopeViolation
        : (Array.isArray(extraDetails?.steps)
            ? (extraDetails.steps.find((step) => step?.scopeViolation && typeof step.scopeViolation === "object")?.scopeViolation || null)
            : null);
    if (structuredScopeViolation) {
        const reason = String(structuredScopeViolation.reason || "").trim().toUpperCase();
        const argument = String(structuredScopeViolation.argument || "").trim();
        const argumentPath = String(structuredScopeViolation.argumentPath || "").trim();
        const pathSource = String(structuredScopeViolation.pathSource || "").trim().toLowerCase();
        const deniedEnvKeys = [...new Set(
            (Array.isArray(structuredScopeViolation.deniedEnvKeys) ? structuredScopeViolation.deniedEnvKeys : [])
                .map((entry) => String(entry || "").trim())
                .filter(Boolean)
        )];
        const scopeId = String(
            structuredScopeViolation.scope
            || extraDetails?.scope
            || ""
        ).trim().replace(/^system\.process\.scope\./i, "");
        const executableName = String(
            structuredScopeViolation.executableName
            || fallbackExecutableName
            || ""
        ).trim();

        if (reason === "ARGUMENT_NOT_ALLOWED") {
            return {
                ...defaultResult,
                reason,
                kind: "not_allowed",
                argument,
                scopeId,
                executableName,
                pathSource,
            };
        }
        if (reason === "ARGUMENT_PATH_OUTSIDE_ALLOWED_ROOTS") {
            return {
                ...defaultResult,
                reason,
                kind: "path_outside_roots",
                argument,
                argumentPath,
                scopeId,
                executableName,
                pathSource: pathSource || "argument",
            };
        }
        if (reason === "ARGUMENT_PATH_REQUIRES_ABSOLUTE") {
            return {
                ...defaultResult,
                reason,
                kind: "path_requires_absolute",
                argument,
                argumentPath,
                scopeId,
                executableName,
                pathSource: pathSource || "argument",
            };
        }
        if (reason === "CWD_OUTSIDE_ALLOWED_ROOTS") {
            return {
                ...defaultResult,
                reason,
                argumentPath,
                scopeId,
                executableName,
                pathSource: pathSource || "cwd",
            };
        }
        if (reason === "ENV_KEYS_NOT_ALLOWED") {
            return {
                ...defaultResult,
                reason,
                kind: "env_keys_not_allowed",
                deniedEnvKeys,
                scopeId,
                executableName,
                pathSource,
            };
        }
        return {
            ...defaultResult,
            reason,
            argument,
            argumentPath,
            deniedEnvKeys,
            scopeId,
            executableName,
            pathSource,
        };
    }

    const disallowedMatch = text.match(/Argument\s+"([^"]+)"\s+is\s+not\s+allowed\s+for\s+process\s+scope\s+"([a-zA-Z0-9._-]+)"(?:\s+with\s+executable\s+"([^"]+)")?/i);
    if (disallowedMatch) {
        return {
            ...defaultResult,
            reason: "ARGUMENT_NOT_ALLOWED",
            kind: "not_allowed",
            argument: String(disallowedMatch[1] || "").trim(),
            scopeId: String(disallowedMatch[2] || "").trim().replace(/^system\.process\.scope\./i, ""),
            executableName: String(disallowedMatch[3] || "").trim() || fallbackExecutableName,
        };
    }

    const blockedPathMatch = text.match(/Argument\s+"([^"]+)"\s+path\s+"([^"]+)"\s+is\s+outside\s+allowed\s+roots\s+for\s+process\s+scope\s+"([a-zA-Z0-9._-]+)"(?:\s+with\s+executable\s+"([^"]+)")?/i);
    if (blockedPathMatch) {
        return {
            ...defaultResult,
            reason: "ARGUMENT_PATH_OUTSIDE_ALLOWED_ROOTS",
            kind: "path_outside_roots",
            argument: String(blockedPathMatch[1] || "").trim(),
            argumentPath: String(blockedPathMatch[2] || "").trim(),
            scopeId: String(blockedPathMatch[3] || "").trim().replace(/^system\.process\.scope\./i, ""),
            executableName: String(blockedPathMatch[4] || "").trim() || fallbackExecutableName,
            pathSource: "argument",
        };
    }

    const requiresAbsolutePathMatch = text.match(/Argument\s+"([^"]+)"\s+requires\s+an\s+absolute\s+path\s+value\s+for\s+process\s+scope\s+"([a-zA-Z0-9._-]+)"(?:\s+with\s+executable\s+"([^"]+)")?/i);
    if (requiresAbsolutePathMatch) {
        return {
            ...defaultResult,
            reason: "ARGUMENT_PATH_REQUIRES_ABSOLUTE",
            kind: "path_requires_absolute",
            argument: String(requiresAbsolutePathMatch[1] || "").trim(),
            scopeId: String(requiresAbsolutePathMatch[2] || "").trim().replace(/^system\.process\.scope\./i, ""),
            executableName: String(requiresAbsolutePathMatch[3] || "").trim() || fallbackExecutableName,
            pathSource: "argument",
        };
    }

    const blockedEnvKeysMatch = text.match(/Environment\s+keys?\s+are\s+not\s+allowed\s+for\s+process\s+scope\s+"([a-zA-Z0-9._-]+)"\s*:\s*(.+?)\.?$/i);
    if (blockedEnvKeysMatch) {
        const deniedEnvKeys = [...new Set(
            String(blockedEnvKeysMatch[2] || "")
                .split(",")
                .map((entry) => entry.trim())
                .filter(Boolean)
        )];
        return {
            ...defaultResult,
            reason: "ENV_KEYS_NOT_ALLOWED",
            kind: "env_keys_not_allowed",
            deniedEnvKeys,
            scopeId: String(blockedEnvKeysMatch[1] || "").trim().replace(/^system\.process\.scope\./i, ""),
            executableName: fallbackExecutableName,
        };
    }

    return defaultResult;
}

export const Home = () => {
    const [searchActions, setSearchActions] = useState(() => [
        {
            id: "system-settings",
            name: "Settings",
            subtitle: "Configure FDO",
            keywords: ["preferences", "configuration", "options"],
            icon: "settings",
            section: "FDO",
            perform: () => setShowSettingsDialog(true),
        },
        {
            id: "system-notifications",
            name: "Notifications",
            subtitle: "View system notifications",
            keywords: ["alerts", "messages"],
            icon: "notifications",
            section: "FDO",
            perform: () => setNotificationsShow(true),
        },
        {
            id: "system-ai-chat",
            name: "Chat with AI Assistant",
            subtitle: "Open the AI assistant",
            keywords: ["ai", "chat", "assistant"],
            icon: "chat",
            section: "FDO",
            perform: () => setShowAiChatDialog(true),
        },
    ])
    const [state, setState] = useState({
        plugins: [],
        activePlugins: [],
    });
    const [plugin, setPlugin] = useState("");
    const [, setSelectedPluginStatusMessage] = useState("");
    const [, setSelectedPluginLifecycleStage] = useState("");
    const [showRightSideBar, setShowRightSideBar] = useState(() => {
        return localStorage.getItem("showRightSideBar") === "true";
    });
    const [showCommandSearch, setShowCommandSearch] = useState(false)
    const [notifications, setNotifications] = useState([]);
    const unreadNotificationCount = notifications.filter(item => !item.read).length;
    const [pluginReadiness, setPluginReadiness] = useState(new Map());
    const [pluginInitStatus, setPluginInitStatus] = useState(new Map());
    const restorePluginUiActions = useRef(null);
    const [pluginRuntimeStatuses, setPluginRuntimeStatuses] = useState(new Map());
    const [pluginRenderEpochs, setPluginRenderEpochs] = useState(new Map());
    const [sideBarActionItems, setSideBarActionItems] = useState([
        {id: "system-settings", icon: "settings", name: "Settings"},
        {id: "system-ai-chat", icon: "chat", name: "Chat with AI Assistant"},
    ])
    const [notificationsShow, setNotificationsShow] = useState(false)
    const notificationsOpenRef = useRef(false);
    const notificationToastKeysRef = useRef(new Set());
    notificationsOpenRef.current = notificationsShow;
    useEffect(() => {
        if (!notificationsShow) {setNotificationFocusRequest(null); return;}
        void Promise.resolve(AppToaster).then(toaster => {
            for (const key of notificationToastKeysRef.current) toaster.dismiss(key);
            notificationToastKeysRef.current.clear();
        });
    }, [notificationsShow]);
    const [showSettingsDialog, setShowSettingsDialog] = useState(false)
    const [notificationPluginRequest, setNotificationPluginRequest] = useState(null);
    const pluginManagementRequestSequence = useRef(0);
    const consumePluginManagementRequest = useCallback((requestId) => {
        setNotificationPluginRequest(request => request?.requestId === requestId ? null : request);
    }, []);
    const [settingsNavigation, setSettingsNavigation] = useState(null);
    useEffect(() => window.electron.settings.onOpen?.((request) => {
        setSettingsNavigation({tab: request?.tab || 'general', checkNow: !!request?.checkNow, requestId: Date.now()});
        setShowSettingsDialog(true);
    }), []);
    useEffect(() => window.electron.notifications.onOpen?.(() => setNotificationsShow(true)), []);
    const [notificationFocusRequest, setNotificationFocusRequest] = useState(null);
    const [showAiChatDialog, setShowAiChatDialog] = useState(false)
    const [capabilityFocusRequest, setCapabilityFocusRequest] = useState(null);
    const [capabilityDeniedNotice, setCapabilityDeniedNotice] = useState({
        open: false,
        pluginId: "",
        missingCapabilities: [],
        missingCapabilityDiagnostics: [],
        details: "",
        code: "",
        correlationId: "",
        extraDetails: null,
    });
    const [pendingPluginScopeSuggestions, setPendingPluginScopeSuggestions] = useState({});
    const [isGrantingMissingCapabilities, setIsGrantingMissingCapabilities] = useState(false);
    const [isAllowingProcessScopeCwdRoot, setIsAllowingProcessScopeCwdRoot] = useState(false);
    const [isAllowingProcessScopeArgument, setIsAllowingProcessScopeArgument] = useState(false);
    const [isAllowingProcessScopeEnvKey, setIsAllowingProcessScopeEnvKey] = useState(false);
    const [privilegedAuditDialog, setPrivilegedAuditDialog] = useState({
        open: false,
        pluginId: "",
        loading: false,
        error: "",
        events: [],
    });
    const [runtimeValidationDialog, setRuntimeValidationDialog] = useState({
        open: false,
        pluginId: "",
        loading: false,
        error: "",
        events: [],
        diagnostics: null,
        doctorOptions: DEFAULT_PLUGIN_DOCTOR_OPTIONS,
    });
    const [reviewedPluginFailures, setReviewedPluginFailures] = useState({});
    const [doctorPresentationResult, setDoctorPresentationResult] = useState(null);
    useEffect(() => {
        const diagnostics = runtimeValidationDialog.diagnostics;
        const options = runtimeValidationDialog.doctorOptions;
        let disposed = false;
        setDoctorPresentationResult(null);
        if (!diagnostics || typeof window?.electron?.plugin?.getDoctorPresentation !== 'function') return;
        Promise.resolve().then(() => window.electron.plugin.getDoctorPresentation(diagnostics, options))
            .then(presentation => {
                if (!disposed) setDoctorPresentationResult({diagnostics, options,
                    presentation: presentation?.mode ? presentation : createPluginDoctorPresentation(diagnostics, options)});
            }).catch(() => {
                if (!disposed) setDoctorPresentationResult({diagnostics, options,
                    presentation: createPluginDoctorPresentation(diagnostics, options)});
            });
        return () => { disposed = true; };
    }, [runtimeValidationDialog.diagnostics, runtimeValidationDialog.doctorOptions]);

    const buttonMenuRef = useRef(null)
    const prevPluginReadinessRef = useRef(new Map());
    const selectedPluginRef = useRef("");
    const pluginLastActivationMsRef = useRef(new Map());
    const pendingActivationStartedAtRef = useRef(new Map());
    const pluginToastDedupRef = useRef(new Map());
    const pendingDeactivateTimersRef = useRef(new Map());
    const pluginOpenEpochRef = useRef(new Map());
    const deactivateInFlightRef = useRef(new Map());
    const stateRef = useRef(state);
    // GitOps and the editor both install new plugin directories. A deployment
    // already remounts its frame, so advance the same baseline for both paths.
    const knownPluginHomes = useRef(null);
    const searchActionsRef = useRef(searchActions);
    const sideBarActionItemsRef = useRef(sideBarActionItems);
    const showRightSideBarRef = useRef(showRightSideBar);

    useEffect(() => {
        stateRef.current = state;
    }, [state]);
    useEffect(() => {
        searchActionsRef.current = searchActions;
    }, [searchActions]);
    useEffect(() => {
        sideBarActionItemsRef.current = sideBarActionItems;
    }, [sideBarActionItems]);
    useEffect(() => {
        showRightSideBarRef.current = showRightSideBar;
    }, [showRightSideBar]);

    const deniedCapabilityItems = ((capabilityDeniedNotice.missingCapabilityDiagnostics || []).length > 0
        ? capabilityDeniedNotice.missingCapabilityDiagnostics
        : (capabilityDeniedNotice.missingCapabilities || []).map((capability) => ({
            capability,
            label: getCapabilityPresentation(capability).title,
            description: getCapabilityPresentation(capability).description,
            remediation: `Grant "${capability}" in Manage Plugins -> Capabilities.`,
            category: getCapabilityPresentation(capability).category,
            action: "",
    }))).map((item) => ({
        ...item,
        id: item.capability,
    }));
    const privilegedIssuePresentation = classifyPrivilegedActionIssue({
        code: capabilityDeniedNotice.code,
        missingCapabilities: capabilityDeniedNotice.missingCapabilities,
        details: capabilityDeniedNotice.details,
        detailsText: capabilityDeniedNotice.details,
        extraDetails: capabilityDeniedNotice.extraDetails,
    });
    const privilegedIssueDiagnostics = extractPrivilegedActionDiagnostics({
        code: capabilityDeniedNotice.code,
        details: capabilityDeniedNotice.details,
        extraDetails: capabilityDeniedNotice.extraDetails,
    });
    const capabilityDeniedFixTemplate = getDiagnosticFixTemplateForCode(capabilityDeniedNotice.code, {
        context: "capability-denied-dialog",
    });
    const capabilityDeniedExactFix = formatDiagnosticExactFixForCode(capabilityDeniedNotice.code, capabilityDeniedFixTemplate);
    const missingProcessScopeIds = collectMissingProcessScopeIds(capabilityDeniedNotice);
    const normalizedMissingCapabilities = [...new Set(
        (Array.isArray(capabilityDeniedNotice.missingCapabilities) ? capabilityDeniedNotice.missingCapabilities : [])
            .map((item) => toCanonicalCapabilityId(item))
            .filter(Boolean)
    )];
    const missingScopedCapabilities = normalizedMissingCapabilities.filter((item) => isScopedCapability(item));
    const autoGrantableMissingCapabilities = normalizedMissingCapabilities.filter(
        (item) => !isScopedCapability(item)
    );
    const hasManualProcessScopeRemediation = missingProcessScopeIds.length > 0;
    const hasManualScopeRemediation = missingScopedCapabilities.length > 0;
    const requestedCommandPath = getRequestedCommandPathFromIssue({
        code: capabilityDeniedNotice.code,
        details: capabilityDeniedNotice.details,
        extraDetails: capabilityDeniedNotice.extraDetails,
    });
    const deniedScopePolicyCode = String(capabilityDeniedNotice.code || "").trim().toUpperCase();
    const deniedArgumentDetails = extractDeniedProcessArgument({
        details: capabilityDeniedNotice.details,
        extraDetails: capabilityDeniedNotice.extraDetails,
    });
    const deniedProcessScopeId = String(
        capabilityDeniedNotice?.extraDetails?.scope
        || deniedArgumentDetails.scopeId
        || privilegedIssueDiagnostics?.workflow?.scope
        || missingProcessScopeIds[0]
        || ""
    )
        .trim()
        .replace(/^system\.process\.scope\./i, "");
    const deniedProcessCommandPath = String(
        privilegedIssueDiagnostics?.command?.command
        || capabilityDeniedNotice?.extraDetails?.command
        || ""
    ).trim();
    const deniedProcessExecutableName = basenameFromCommand(deniedProcessCommandPath);
    const deniedScopeViolationReason = String(deniedArgumentDetails.reason || "").trim().toUpperCase();
    const deniedProcessArgument = String(deniedArgumentDetails.argument || "").trim();
    const deniedProcessEnvKeys = [...new Set(
        (Array.isArray(deniedArgumentDetails.deniedEnvKeys) ? deniedArgumentDetails.deniedEnvKeys : [])
            .map((entry) => String(entry || "").trim())
            .filter(Boolean)
    )];
    const deniedProcessEnvKey = deniedProcessEnvKeys[0] || "";
    const deniedProcessArgumentKind = String(deniedArgumentDetails.kind || "").trim();
    const deniedProcessArgumentPath = String(deniedArgumentDetails.argumentPath || "").trim();
    const deniedProcessPathSource = String(deniedArgumentDetails.pathSource || "").trim().toLowerCase();
    const deniedProcessArgumentScopeId = String(deniedArgumentDetails.scopeId || "").trim();
    const deniedProcessArgumentExecutableName = String(
        deniedArgumentDetails.executableName
        || deniedProcessExecutableName
        || ""
    ).trim();
    const deniedProcessCwd = String(
        (((deniedProcessPathSource === "argument" || deniedProcessPathSource === "cwd") && isAbsolutePathCandidate(deniedProcessArgumentPath)) ? deniedProcessArgumentPath : "")
        || privilegedIssueDiagnostics?.command?.cwd
        || capabilityDeniedNotice?.extraDetails?.cwd
        || ""
    ).trim();
    const canOfferDirectoryAllowForViolationReason = (
        !deniedScopeViolationReason
        || deniedScopeViolationReason === "CWD_OUTSIDE_ALLOWED_ROOTS"
        || deniedScopeViolationReason === "ARGUMENT_PATH_OUTSIDE_ALLOWED_ROOTS"
    );
    const canAllowDeniedProcessScopeCwdRoot = (
        (deniedScopePolicyCode === "SCOPE_VIOLATION" || deniedScopePolicyCode === "STEP_SCOPE_VIOLATION")
        && !!String(capabilityDeniedNotice.pluginId || "").trim()
        && !!deniedProcessScopeId
        && !!deniedProcessCwd
        && isAbsolutePathCandidate(deniedProcessCwd)
        && canOfferDirectoryAllowForViolationReason
        && typeof window?.electron?.plugin?.allowPluginProcessScopeCwdRoot === "function"
    );
    const canAllowDeniedProcessScopeArgument = (
        (deniedScopePolicyCode === "SCOPE_VIOLATION" || deniedScopePolicyCode === "STEP_SCOPE_VIOLATION")
        && !!String(capabilityDeniedNotice.pluginId || "").trim()
        && !!deniedProcessScopeId
        && deniedProcessArgumentKind === "not_allowed"
        && (!deniedScopeViolationReason || deniedScopeViolationReason === "ARGUMENT_NOT_ALLOWED")
        && !!deniedProcessArgument
        && (!deniedProcessArgumentScopeId || deniedProcessArgumentScopeId === deniedProcessScopeId)
        && typeof window?.electron?.plugin?.allowPluginProcessScopeArgument === "function"
    );
    const canAllowDeniedProcessScopeEnvKey = (
        (deniedScopePolicyCode === "SCOPE_VIOLATION" || deniedScopePolicyCode === "STEP_SCOPE_VIOLATION")
        && !!String(capabilityDeniedNotice.pluginId || "").trim()
        && !!deniedProcessScopeId
        && deniedProcessArgumentKind === "env_keys_not_allowed"
        && (!deniedScopeViolationReason || deniedScopeViolationReason === "ENV_KEYS_NOT_ALLOWED")
        && !!deniedProcessEnvKey
        && (!deniedProcessArgumentScopeId || deniedProcessArgumentScopeId === deniedProcessScopeId)
        && typeof window?.electron?.plugin?.allowPluginProcessScopeEnvKey === "function"
    );
    const privilegedWorkflowContracts = summarizeWorkflowContracts(privilegedAuditDialog.events);
    const runtimeValidationScenarios = summarizeValidationScenarios(runtimeValidationDialog.events);
    const runtimeValidationStatus = runtimeValidationDialog.pluginId
        ? (pluginRuntimeStatuses.get(runtimeValidationDialog.pluginId) || null)
        : null;
    const runtimeValidationSummary = runtimeValidationStatus?.diagnosticsSummary || null;
    const doctorPresentationIsCurrent = doctorPresentationResult?.diagnostics === runtimeValidationDialog.diagnostics
        && doctorPresentationResult?.options === runtimeValidationDialog.doctorOptions;
    const doctorNormalizationPending = !!runtimeValidationDialog.diagnostics && !doctorPresentationIsCurrent
        && typeof window?.electron?.plugin?.getDoctorPresentation === 'function';
    const pluginDoctorPresentation = doctorPresentationIsCurrent ? doctorPresentationResult.presentation : createPluginDoctorPresentation(
        runtimeValidationDialog.diagnostics,
        runtimeValidationDialog.doctorOptions,
    );

    const pluginDoctorPanelModel = pluginDoctorPresentation.panelModel;
    const pluginHandshakeCompatibility = pluginDoctorPresentation.handshakeCompatibility || null;
    const pluginHandshake = pluginHandshakeCompatibility?.handshake || null;
    const pluginDoctorStatusIntent = !pluginDoctorPanelModel
        ? "warning"
        : pluginDoctorPanelModel.status === "healthy"
            ? "success"
            : pluginDoctorPanelModel.status === "needs-attention"
                ? "warning"
                : "danger";
    const pluginDoctorStatusLabel = !pluginDoctorPanelModel
        ? "Raw diagnostics"
        : pluginDoctorPanelModel.status === "needs-attention"
            ? "Needs attention"
            : pluginDoctorPanelModel.status === "degraded"
                ? "Degraded"
                : "Healthy";
    const pluginHandshakeStatusIntent = pluginHandshakeCompatibility?.status === "compatible"
        ? "success"
        : pluginHandshakeCompatibility?.status === "incompatible"
            ? "danger"
            : "warning";
    const pluginHandshakeStatusLabel = pluginHandshakeCompatibility?.status === "compatible"
        ? "Compatible"
        : pluginHandshakeCompatibility?.status === "incompatible"
            ? "Incompatible"
            : "Needs attention";
    const pluginHandshakeFindings = Array.isArray(pluginHandshakeCompatibility?.findings)
        ? pluginHandshakeCompatibility.findings
        : [];
    const pluginHandshakeFixTemplatesByCode = pluginHandshakeFindings.reduce((acc, finding) => {
        const code = String(finding?.code || "").trim();
        if (!code || acc[code]) {
            return acc;
        }
        const template = getDiagnosticFixTemplateForCode(code, {
            context: "plugin-doctor-handshake",
        });
        if (template) {
            acc[code] = {
                template,
                exactFix: formatDiagnosticExactFixForCode(code, template),
            };
        }
        return acc;
    }, {});
    const pluginDoctorFixTemplatesByCode = (pluginDoctorPanelModel?.prioritizedFindings || []).reduce((acc, finding) => {
        const code = String(finding?.code || "").trim();
        if (!code || acc[code]) {
            return acc;
        }
        const template = getDiagnosticFixTemplateForCode(code, {
            context: "plugin-doctor-findings",
        });
        if (template) {
            acc[code] = {
                template,
                exactFix: formatDiagnosticExactFixForCode(code, template),
            };
        }
        return acc;
    }, {});
    const pluginDoctorSectionFixTemplatesByCode = (pluginDoctorPanelModel?.sections || []).reduce((acc, section) => {
        const sectionFindings = Array.isArray(section?.findings) ? section.findings : [];
        sectionFindings.forEach((finding) => {
            const code = String(finding?.code || "").trim();
            if (!code || acc[code]) {
                return;
            }
            const template = getDiagnosticFixTemplateForCode(code, {
                context: "plugin-doctor-findings",
            });
            if (template) {
                acc[code] = {
                    template,
                    exactFix: formatDiagnosticExactFixForCode(code, template),
                };
            }
        });
        return acc;
    }, {});
    const pluginHandshakeFeatureFlags = pluginHandshake && typeof pluginHandshake.featureFlags === "object"
        ? Object.entries(pluginHandshake.featureFlags)
        : [];
    const getPluginDisplayName = useCallback((pluginId = "") => {
        const resolvedId = String(pluginId || "").trim();
        if (!resolvedId) {
            return "Active plugin";
        }
        const pluginRecord = (stateRef.current?.plugins || []).find((item) => item?.id === resolvedId);
        return pluginDisplayName(pluginRecord || {id: resolvedId});
    }, []);

    const openPrivilegedAuditDialog = useCallback(async (pluginId) => {
        const targetPluginId = String(pluginId || "").trim();
        if (!targetPluginId || typeof window?.electron?.plugin?.getPrivilegedAudit !== "function") {
            return;
        }
        setPrivilegedAuditDialog({
            open: true,
            pluginId: targetPluginId,
            loading: true,
            error: "",
            events: [],
        });
        try {
            const result = await window.electron.plugin.getPrivilegedAudit(targetPluginId, {limit: 40});
            setPrivilegedAuditDialog({
                open: true,
                pluginId: targetPluginId,
                loading: false,
                error: result?.success ? "" : (result?.error || "Could not load privileged audit trail."),
                events: Array.isArray(result?.events) ? result.events : [],
            });
        } catch (error) {
            setPrivilegedAuditDialog({
                open: true,
                pluginId: targetPluginId,
                loading: false,
                error: error?.message || String(error),
                events: [],
            });
        }
    }, []);

    const openRuntimeValidationDialog = useCallback(async (pluginId) => {
        const targetPluginId = String(pluginId || "").trim();
        if (
            !targetPluginId
            || typeof window?.electron?.plugin?.getPrivilegedAudit !== "function"
            || typeof window?.electron?.plugin?.uiMessage !== "function"
        ) {
            return;
        }
        setRuntimeValidationDialog({
            open: true,
            pluginId: targetPluginId,
            loading: true,
            error: "",
            events: [],
            diagnostics: null,
            doctorOptions: DEFAULT_PLUGIN_DOCTOR_OPTIONS,
        });
        try {
            const [auditResult, diagnosticsResult] = await Promise.all([
                Promise.resolve().then(() => window.electron.plugin.getPrivilegedAudit(targetPluginId, {limit: 80})).catch(() => ({success: false, error: "Could not load host audit history."})),
                Promise.resolve().then(() => window.electron.plugin.uiMessage(targetPluginId, {
                    handler: "__sdk.getDiagnostics",
                    content: {
                        notificationsLimit: 5,
                    },
                })).catch(() => null),
            ]);
            if (auditResult?.success) {
                const key = pluginFailureReviewKey(summarizePrivilegedRuntime(auditResult.events));
                setReviewedPluginFailures(previous => ({...previous, [targetPluginId]: key}));
            }
            setRuntimeValidationDialog({
                open: true,
                pluginId: targetPluginId,
                loading: false,
                error: (auditResult?.success || diagnosticsResult)
                    ? ""
                    : (auditResult?.error || "Could not load Plugin Doctor diagnostics."),
                events: Array.isArray(auditResult?.events) ? auditResult.events : [],
                diagnostics: diagnosticsResult && typeof diagnosticsResult === "object" ? diagnosticsResult : null,
                doctorOptions: DEFAULT_PLUGIN_DOCTOR_OPTIONS,
            });
        } catch (error) {
            setRuntimeValidationDialog({
                open: true,
                pluginId: targetPluginId,
                loading: false,
                error: error?.message || String(error),
                events: [],
                diagnostics: null,
                doctorOptions: DEFAULT_PLUGIN_DOCTOR_OPTIONS,
            });
        }
    }, []);

    const togglePluginDoctorOption = useCallback((optionKey) => {
        setRuntimeValidationDialog((prev) => ({
            ...prev,
            doctorOptions: {
                ...prev.doctorOptions,
                [optionKey]: !prev.doctorOptions?.[optionKey],
            },
        }));
    }, []);

    useEffect(() => {
        selectedPluginRef.current = plugin;
    }, [plugin]);

    const isPluginInit = (pluginID) => {
        return pluginInitStatus.get(pluginID) ?? false;
    };

    const markPluginReady = (pluginID) => {
        // A READY event belongs to the current worker, even when an active
        // plugin retained its UI while its previous worker was replaced.
        prevPluginReadinessRef.current.delete(pluginID);
        setPluginReadiness((prev) => {
            // Create a new Map to avoid mutating the state directly
            const newReadiness = new Map(prev);

            newReadiness.set(pluginID, true);

            return newReadiness;
        });
        setState(prevState => ({
            ...prevState,
            activePlugins: prevState.activePlugins.map(plugin =>
                plugin.id === pluginID ? {...plugin, loading: false} : plugin
            )
        }));
    };

    const markPluginInitComplete = (pluginID) => {
        setPluginInitStatus((prev) => {
            // Create a new Map to avoid mutating the state directly
            const status = new Map(prev);

            // Only update if the plugin exists and is not already ready
            if (status.has(pluginID) && !status.get(pluginID)) {
                status.set(pluginID, true);
            }
            return status;
        });
        setState(prevState => {
            return {
                ...prevState,
                activePlugins: prevState.activePlugins.map(plugin =>
                    plugin.id === pluginID ? {...plugin, loading: false} : plugin
                )
            };
        });
    };

    useEffect(() => {
        setSearchActions((prev) => {
            const filteredActions = prev.filter(action => !action.id.startsWith("navigate-"));
            const newActions = state.plugins.map(plugin => ({
                id: `navigate-${plugin.id}`,
                name: plugin.name,
                subtitle: `${plugin.author} | ${plugin.version}`,
                keywords: plugin.description,
                performAfterClose: true,
                perform: () => {
                    buttonMenuRef.current?.click();
                    setTimeout(() => {
                        const targetElement = document.querySelector(`[data-installed-plugin-id="${CSS.escape(plugin.id)}"]`);
                        if (targetElement) {
                            targetElement.scrollIntoView({behavior: "smooth", block: "start"});

                            // Add wiggle effect
                            targetElement.classList.add(styles["wiggle"]);

                            // Remove wiggle effect after 1.5s
                            setTimeout(() => {
                                targetElement.classList.remove(styles["wiggle"]);
                            }, 1500);
                        }
                    }, 300);
                },
                icon: <Icon icon={sanitizeBlueprintIcon(plugin.icon)} size={24}/>,
                section: "Installed plugins",
            }));

            return [...filteredActions, ...newActions];
        });
    }, [state.plugins]);

    useEffect(() => {
        // Track plugin activation and deactivation
        setPluginInitStatus((prev) => {
            const status = new Map(prev);

            // Add new plugins with INIT as false
            state.activePlugins.forEach((plugin) => {
                if (!status.has(plugin.id)) {
                    status.set(plugin.id, false);
                }
            });

            // Remove plugins that are no longer active
            prev.forEach((_, pluginID) => {
                if (!state.activePlugins.some((p) => p.id === pluginID)) {
                    status.delete(pluginID);
                }
            });

            return status;
        });

        setPluginReadiness((prev) => {
            const newReadiness = new Map(prev);

            // Add new plugins with readiness as false
            state.activePlugins.forEach((plugin) => {
                if (!newReadiness.has(plugin.id)) {
                    newReadiness.set(plugin.id, false);
                }
            });

            // Remove plugins that are no longer active
            prev.forEach((_, pluginID) => {
                if (!state.activePlugins.some((p) => p.id === pluginID)) {
                    newReadiness.delete(pluginID);
                }
            });

            return newReadiness;
        });

        setSearchActions((prev) => {
            // Remove active plugin actions for plugins that are no longer active.
            const filteredActions = prev.filter(action =>
                !(
                    (action.id.startsWith("navigate-active-") || action.id.startsWith("plugin-action-")) &&
                    !state.activePlugins.some(plugin =>
                        action.pluginId
                            ? action.pluginId === plugin.id
                            : new RegExp(`^navigate-active-.*-${plugin.id}$`).test(action.id)
                    )
                )
            );
            if (state.activePlugins.length === 0) {
                return filteredActions.filter(
                    action => !action.id.startsWith("navigate-active-") && !action.id.startsWith("plugin-action-")
                );
            }

            // Add new actions for plugins that are not yet registered
            const newActionsOpen = state.activePlugins
                .filter(plugin => !filteredActions.some(action => action.id === `navigate-active-open-${plugin.id}`))
                .map(plugin => ({
                    id: `navigate-active-open-${plugin.id}`,
                    name: "Open",
                    subtitle: "Open plugin page",
                    icon: <Icon icon={"share"} size={16}/>,
                    perform: () => handlePluginChange(plugin.id),
                    section: plugin.name,
                    sectionPriorityKey: "Active plugin actions",
                }));

            return [...filteredActions, ...newActionsOpen];
        });
        setSideBarActionItems((prev) => {
            const filteredSidePanel = prev.filter(action =>
                action.id.startsWith("system-") ||
                state.activePlugins.some(plugin => plugin.id === action.id)
            );
            if (state.activePlugins.length === 0) {
                return filteredSidePanel.filter(action => action.id.startsWith("system-"));
            }
            return [...filteredSidePanel];
        })
    }, [state.activePlugins]);

    useEffect(() => {
        const prevReadiness = prevPluginReadinessRef.current;
        const newlyReadyPlugins = [];

        pluginReadiness.forEach((ready, pluginID) => {
            if (ready && (!prevReadiness.has(pluginID) || !prevReadiness.get(pluginID))) {
                newlyReadyPlugins.push(pluginID);
            }
        });

        // Update previous readiness ref
        prevPluginReadinessRef.current = new Map(pluginReadiness);

        // Perform actions only for newly ready plugins
        if (newlyReadyPlugins.length > 0) {
            for (const pluginID of newlyReadyPlugins) {
                window.electron.plugin.init(pluginID)
            }
        }
    }, [pluginReadiness]);

    const deselectAllPlugins = () => {
        // Deactivate all plugins in Electron
        const pluginIds = state.activePlugins.map(plugin => plugin.id);
        pluginIds.forEach((id) => expectedManualUnloadRef.current.add(id));
        pluginTrace("home.deselectAll.request", {ids: pluginIds});

        Promise.all(pluginIds.map(id => window.electron.plugin.deactivate(id)))
            .then(async (results) => {
                // Check if all plugins were successfully deactivated
                const allSuccessful = results.every(result => result && result.success);

                if (allSuccessful) {
                    setState(prevState => ({
                        ...prevState,
                        activePlugins: []
                    }));
                } else {
                    pluginIds.forEach((id) => expectedManualUnloadRef.current.delete(id));
                    // Find which plugins failed to deactivate
                    const failedPlugins = results
                        .map((result, index) => !result?.success ? pluginIds[index] : null)
                        .filter(Boolean);

                    (await AppToaster).show({
                        message: `Could not stop ${failedPlugins.map(getPluginDisplayName).join(", ")}. Review their logs in Manage Plugins and try again.`,
                        intent: "danger"
                    });
                }
                setPlugin("")
                setSelectedPluginStatusMessage("")
                setSelectedPluginLifecycleStage("")
            })
            .catch(async () => {
                pluginIds.forEach((id) => expectedManualUnloadRef.current.delete(id));
                (await AppToaster).show({
                    message: `Could not stop the active plugins. Review their logs in Manage Plugins and try again.`,
                    intent: "danger"
                });
            });
    };

    const bumpPluginOpenEpoch = (pluginId) => {
        const next = (pluginOpenEpochRef.current.get(pluginId) || 0) + 1;
        pluginOpenEpochRef.current.set(pluginId, next);
        return next;
    };

    const deselectPlugin = (plugin) => {
        const MIN_UPTIME_BEFORE_DEACTIVATE_MS = 1500;
        const lastActivatedAt = pluginLastActivationMsRef.current.get(plugin.id) || 0;
        const deactivateEpoch = bumpPluginOpenEpoch(plugin.id);
        const deactivateNow = () => {
            const work = window.electron.plugin.deactivate(plugin.id).then(async (result) => {
                const superseded = (pluginOpenEpochRef.current.get(plugin.id) || 0) !== deactivateEpoch;
                if (result) {
                    if (result.success) {
                        setState(prevState => {
                            // Check if plugin exists
                            const pluginExists = prevState.activePlugins.some(item => item.id === plugin.id);

                            if (pluginExists) {
                                // Remove the plugin
                                return {
                                    ...prevState,
                                    activePlugins: prevState.activePlugins.filter(item => item.id !== plugin.id)
                                }
                            } else {
                                return prevState;
                            }
                        });
                        // A newer open owns the selection. The unload still happened,
                        // so the waiting open has to start the plugin again.
                        if (!superseded && selectedPluginRef.current === plugin.id) {
                            selectedPluginRef.current = "";
                            setPlugin("")
                            setSelectedPluginStatusMessage("")
                            setSelectedPluginLifecycleStage("")
                        }
                        return true;
                    } else {
                        expectedManualUnloadRef.current.delete(plugin.id);
                        (await AppToaster).show({message: operationError(`Could not stop ${pluginDisplayName(plugin)}`, result.error), intent: "danger"});
                    }
                } else {
                    expectedManualUnloadRef.current.delete(plugin.id);
                    (await AppToaster).show({message: `Could not stop ${pluginDisplayName(plugin)}. Try again from Manage Plugins.`, intent: "danger"});
                }
                return false;
            }).catch(async () => {
                expectedManualUnloadRef.current.delete(plugin.id);
                (await AppToaster).show({message: `Could not stop ${pluginDisplayName(plugin)}. Try again from Manage Plugins.`, intent: "danger"});
                return false;
            });
            deactivateInFlightRef.current.set(plugin.id, work);
            work.finally(() => {
                if (deactivateInFlightRef.current.get(plugin.id) === work) {
                    deactivateInFlightRef.current.delete(plugin.id);
                }
            });
            return work;
        };

        const pendingTimer = pendingDeactivateTimersRef.current.get(plugin.id);
        if (pendingTimer) {
            clearTimeout(pendingTimer);
            pendingDeactivateTimersRef.current.delete(plugin.id);
        }

        expectedManualUnloadRef.current.add(plugin.id);
        const elapsed = Date.now() - lastActivatedAt;
        if (lastActivatedAt > 0 && elapsed < MIN_UPTIME_BEFORE_DEACTIVATE_MS) {
            const remaining = Math.max(0, MIN_UPTIME_BEFORE_DEACTIVATE_MS - elapsed);
            pluginTrace("home.deselectPlugin.deferred.cooldown", {id: plugin.id, delayMs: remaining});

            // Keep plugin marked active until deactivation actually completes.
            // Removing it early causes rapid re-open to issue a duplicate activate
            // while runtime is still alive, leading to unstable render lifecycle.
            if (selectedPluginRef.current === plugin.id) {
                selectedPluginRef.current = "";
                setPlugin("");
                setSelectedPluginStatusMessage("");
                setSelectedPluginLifecycleStage("");
            }

            const timerId = window.setTimeout(() => {
                pendingDeactivateTimersRef.current.delete(plugin.id);
                deactivateNow().catch(() => {});
            }, remaining + 20);
            pendingDeactivateTimersRef.current.set(plugin.id, timerId);
            return;
        }

        pluginTrace("home.deselectPlugin.request", {id: plugin.id});
        deactivateNow().catch(() => {});
    }

    const selectPlugin = (plugin, options = {}) => {
        const { open = false } = options;
        const openEpoch = bumpPluginOpenEpoch(plugin.id);
        const pendingTimer = pendingDeactivateTimersRef.current.get(plugin.id);
        if (pendingTimer) {
            clearTimeout(pendingTimer);
            pendingDeactivateTimersRef.current.delete(plugin.id);
            expectedManualUnloadRef.current.delete(plugin.id);
            pluginTrace("home.selectPlugin.cancelPendingDeactivate", {id: plugin.id});
        }
        pluginTrace("home.selectPlugin.request", {id: plugin.id, open, selected: selectedPluginRef.current || ""});

        const finishSelect = (runtimeStopped = false) => {
            if ((pluginOpenEpochRef.current.get(plugin.id) || 0) !== openEpoch) {
                return;
            }
            const alreadyActive = !runtimeStopped
                && (stateRef.current?.activePlugins || []).some((item) => item.id === plugin.id);

            if (alreadyActive) {
                pendingActivationStartedAtRef.current.delete(plugin.id);
                if (open || !selectedPluginRef.current) {
                    pluginTrace("home.selectPlugin.alreadyActive.open", {id: plugin.id});
                    handlePluginChange(plugin.id);
                }
                return;
            }

            pendingActivationStartedAtRef.current.set(plugin.id, Date.now());
            window.electron.plugin.activate(plugin.id).then(async (result) => {
                if ((pluginOpenEpochRef.current.get(plugin.id) || 0) !== openEpoch) {
                    return;
                }
                if (result) {
                    if (result.success) {
                        setState(prevState => {
                            // Check if plugin already exists
                            const pluginExists = prevState.activePlugins.some(item => item.id === plugin.id);

                            if (pluginExists) {
                                return prevState;
                            }
                            return {
                                ...prevState,
                                activePlugins: [...prevState.activePlugins, plugin]
                            };
                        });
                        if (open || !selectedPluginRef.current) {
                            pluginTrace("home.selectPlugin.activated.open", {id: plugin.id});
                            handlePluginChange(plugin.id);
                        }
                    } else {
                        pendingActivationStartedAtRef.current.delete(plugin.id);
                        if (!result.notified) (await AppToaster).show({message: operationError(`Could not start ${pluginDisplayName(plugin)}`, result.error), intent: "danger"});
                    }
                } else {
                    pendingActivationStartedAtRef.current.delete(plugin.id);
                    (await AppToaster).show({message: `Could not start ${pluginDisplayName(plugin)}. Try again from Manage Plugins.`, intent: "danger"});
                }
            });
        };

        const inFlightDeactivate = deactivateInFlightRef.current.get(plugin.id);
        if (inFlightDeactivate) {
            inFlightDeactivate.then((stopped) => finishSelect(!!stopped)).catch(() => finishSelect(false));
            return;
        }
        finishSelect(false);
    };

    const syncActivePluginLoadingState = async (activePlugins = []) => {
        const ids = (activePlugins || []).map((item) => item.id).filter(Boolean);
        if (ids.length === 0) return;

        const hasRecentPendingActivation = (id) => {
            const activationStartedAt = Number(pendingActivationStartedAtRef.current.get(id) || 0);
            if (!(activationStartedAt > 0)) {
                return false;
            }
            return (Date.now() - activationStartedAt) <= 12000;
        };

        const result = await window.electron.plugin.getRuntimeStatus(ids).catch(() => null);
        if (!result?.success || !Array.isArray(result.statuses)) {
            setState((prevState) => ({
                ...prevState,
                activePlugins: (() => {
                    let changed = false;
                    const nextActive = prevState.activePlugins.map((plugin) => {
                        const nextLoading = hasRecentPendingActivation(plugin.id);
                        if (plugin.loading !== nextLoading) {
                            changed = true;
                            return {
                                ...plugin,
                                loading: nextLoading,
                            };
                        }
                        return plugin;
                    });
                    return changed ? nextActive : prevState.activePlugins;
                })(),
            }));
            return;
        }

        const statusById = new Map(result.statuses.map((item) => [item.id, item]));
        setPluginRuntimeStatuses((prev) => {
            if (prev.size !== statusById.size) {
                return statusById;
            }
            for (const [id, nextStatus] of statusById.entries()) {
                const prevStatus = prev.get(id);
                if (
                    !prevStatus
                    || !!prevStatus.loading !== !!nextStatus.loading
                    || !!prevStatus.loaded !== !!nextStatus.loaded
                    || !!prevStatus.ready !== !!nextStatus.ready
                    || !!prevStatus.inited !== !!nextStatus.inited
                    || pluginFailureReviewKey(prevStatus.diagnosticsSummary) !== pluginFailureReviewKey(nextStatus.diagnosticsSummary)
                    || JSON.stringify(prevStatus.capabilityIntent) !== JSON.stringify(nextStatus.capabilityIntent)
                ) {
                    return statusById;
                }
            }
            return prev;
        });
        setPluginReadiness((prev) => {
            const next = new Map(prev);
            let changed = false;
            result.statuses.forEach((status) => {
                if (status?.id && status.ready && next.get(status.id) !== true) {
                    next.set(status.id, true);
                    changed = true;
                }
            });
            return changed ? next : prev;
        });
        setPluginInitStatus((prev) => {
            const next = new Map(prev);
            let changed = false;
            result.statuses.forEach((status) => {
                if (status?.id && status.inited && next.get(status.id) !== true) {
                    next.set(status.id, true);
                    changed = true;
                }
            });
            return changed ? next : prev;
        });
        setState(prevState => {
            let changed = false;
            const nextActive = prevState.activePlugins.map((plugin) => {
                const runtimeStatus = statusById.get(plugin.id);
                if (!runtimeStatus) return plugin;
                if (runtimeStatus.loaded || runtimeStatus.ready || runtimeStatus.inited) {
                    pendingActivationStartedAtRef.current.delete(plugin.id);
                }
                const activationStartedAt = Number(pendingActivationStartedAtRef.current.get(plugin.id) || 0);
                const activationAgeMs = activationStartedAt > 0 ? Date.now() - activationStartedAt : Number.POSITIVE_INFINITY;
                const withinActivationWindow = activationAgeMs <= 12000;
                const nextLoading = withinActivationWindow && (!!runtimeStatus.loading || (!runtimeStatus.loaded && !runtimeStatus.ready));
                if (plugin.loading !== nextLoading) {
                    changed = true;
                    return {
                        ...plugin,
                        loading: nextLoading,
                    };
                }
                return plugin;
            });
            if (!changed) {
                return prevState;
            }
            return {
                ...prevState,
                activePlugins: nextActive,
            };
        });
    };

    const pluginsInitialLoad = useRef(false);
    const refreshPluginsState = useCallback(async () => {
        const [allPlugins, activePlugins] = await Promise.all([
            window.electron.plugin.getAll(),
            window.electron.plugin.getActivated(),
        ]);

        const activatedIds = new Set(activePlugins?.plugins || []);
        const activePluginIds = [...activatedIds].filter(Boolean);
        const runtimeStatusResult = activePluginIds.length > 0
            ? await window.electron.plugin.getRuntimeStatus(activePluginIds).catch(() => null)
            : null;
        const runtimeStatusById = new Map(
            Array.isArray(runtimeStatusResult?.statuses)
                ? runtimeStatusResult.statuses.map((status) => [status.id, status])
                : []
        );

        const allPluginRecords = (allPlugins?.plugins || []).map((plugin) => ({
            ...plugin,
            ...plugin.metadata,
            capabilities: Array.isArray(plugin.capabilities) ? plugin.capabilities : [],
            loading: activatedIds.has(plugin.id)
                ? (() => {
                    const runtimeStatus = runtimeStatusById.get(plugin.id);
                    if (!runtimeStatus) return false;
                    if (runtimeStatus.loading && !pendingActivationStartedAtRef.current.get(plugin.id)) {
                        pendingActivationStartedAtRef.current.set(plugin.id, Date.now());
                    }
                    if (runtimeStatus.loaded || runtimeStatus.ready || runtimeStatus.inited) {
                        pendingActivationStartedAtRef.current.delete(plugin.id);
                    }
                    const activationStartedAt = Number(pendingActivationStartedAtRef.current.get(plugin.id) || 0);
                    const activationAgeMs = activationStartedAt > 0 ? Date.now() - activationStartedAt : Number.POSITIVE_INFINITY;
                    const withinActivationWindow = activationAgeMs <= 12000;
                    return withinActivationWindow && (!!runtimeStatus.loading || (!runtimeStatus.loaded && !runtimeStatus.ready));
                })()
                : false,
        }));

        setPluginRuntimeStatuses((prev) => {
            if (prev.size !== runtimeStatusById.size) {
                return runtimeStatusById;
            }
            for (const [id, nextStatus] of runtimeStatusById.entries()) {
                const prevStatus = prev.get(id);
                if (
                    !prevStatus
                    || !!prevStatus.loading !== !!nextStatus.loading
                    || !!prevStatus.loaded !== !!nextStatus.loaded
                    || !!prevStatus.ready !== !!nextStatus.ready
                    || !!prevStatus.inited !== !!nextStatus.inited
                    || pluginFailureReviewKey(prevStatus.diagnosticsSummary) !== pluginFailureReviewKey(nextStatus.diagnosticsSummary)
                    || JSON.stringify(prevStatus.capabilityIntent) !== JSON.stringify(nextStatus.capabilityIntent)
                ) {
                    return runtimeStatusById;
                }
            }
            return prev;
        });
        setPluginReadiness((prev) => {
            const next = new Map(prev);
            let changed = false;
            runtimeStatusById.forEach((status, id) => {
                if (status?.ready && next.get(id) !== true) {
                    next.set(id, true);
                    changed = true;
                }
            });
            return changed ? next : prev;
        });
        setPluginInitStatus((prev) => {
            const next = new Map(prev);
            let changed = false;
            runtimeStatusById.forEach((status, id) => {
                if (status?.inited && next.get(id) !== true) {
                    next.set(id, true);
                    changed = true;
                }
            });
            return changed ? next : prev;
        });

        setState((prevState) => ({
            ...prevState,
            plugins: allPluginRecords,
            activePlugins: allPluginRecords.filter((plugin) => activatedIds.has(plugin.id)),
        }));
        return allPluginRecords;
    }, []);

    useEffect(() => {
        let cancelled = false;
        let pending = Promise.resolve();
        const unsubscribe = window.electron.settings?.gitops?.onUpdated?.(() => {
            // Serialize status events so one installed version produces one notification and remount.
            pending = pending.then(async () => {
                if (cancelled) return;
                knownPluginHomes.current ??= new Map(stateRef.current.plugins.map(plugin => [plugin.id, plugin.home]));
                const previous = knownPluginHomes.current;
                const records = await refreshPluginsState();
                if (cancelled) return;
                knownPluginHomes.current = new Map(records.map(plugin => [plugin.id, plugin.home]));
                const updated = records.filter(plugin => previous.has(plugin.id) && previous.get(plugin.id) !== plugin.home);
                updated.forEach(plugin => reportPluginUiLifecycle(plugin.id, 'frame-reload', 'gitops_update'));
                if (updated.length) setPluginRenderEpochs(epochs => {
                    const next = new Map(epochs);
                    updated.forEach(plugin => next.set(plugin.id, (next.get(plugin.id) || 0) + 1));
                    return next;
                });
                if (selectedPluginRef.current && !records.some(plugin => plugin.id === selectedPluginRef.current)) {
                    selectedPluginRef.current = '';
                    setPlugin('');
                }
            }).catch(() => {});
        });
        return () => {cancelled = true; unsubscribe?.();};
    }, [refreshPluginsState]);

    useEffect(() => {
        if (pluginsInitialLoad.current) return;
        pluginsInitialLoad.current = true;
        void refreshPluginsState();

    }, [refreshPluginsState]);

    const activePluginIdsKey = state.activePlugins.map((item) => item.id).filter(Boolean).join("|");
    const activePluginsLoadingKey = state.activePlugins.map((item) => `${item.id}:${item.loading ? 1 : 0}`).join("|");

    useEffect(() => {
        void syncActivePluginLoadingState(state.activePlugins);
    }, [activePluginIdsKey]);

    useEffect(() => {
        if (state.activePlugins.length === 0) {
            return;
        }

        let cancelled = false;
        let intervalId = null;

        const poll = async () => {
            if (cancelled) return;
            await syncActivePluginLoadingState(state.activePlugins);
        };

        // Immediate reconciliation after active set changes.
        poll().catch(() => {});

        // Continue observing failures after initialization, including failures in
        // background plugins. Loading plugins need a faster reconciliation loop.
        intervalId = window.setInterval(() => {
            poll().catch(() => {});
        }, state.activePlugins.some(item => item.loading) ? 900 : 3000);

        return () => {
            cancelled = true;
            if (intervalId) {
                window.clearInterval(intervalId);
            }
        };
    }, [activePluginIdsKey, activePluginsLoadingKey]);

    useEffect(() => {
        const activeIds = state.activePlugins.map((item) => item.id)
            .filter(id => id && !pendingDeactivateTimersRef.current.has(id));
        if (activeIds.length === 0) {
            return;
        }

        const hasSelectedActivePlugin = !!plugin && activeIds.includes(plugin);
        if (!hasSelectedActivePlugin) {
            handlePluginChange(activeIds[0]);
        }
    }, [plugin, activePluginIdsKey]);

    useEffect(() => {
        if (!plugin) return;
        if (isPluginInit(plugin)) return;
        if (!state.activePlugins.some((item) => item.id === plugin)) return;

        let cancelled = false;
        let attempts = 0;

        const pollRuntimeStatus = async () => {
            if (cancelled) return;
            attempts += 1;
            await syncActivePluginLoadingState(state.activePlugins.filter((item) => item.id === plugin));
            if (cancelled || attempts >= 8) return;
            if (!pluginInitStatus.get(plugin)) {
                setTimeout(pollRuntimeStatus, 250);
            }
        };

        void pollRuntimeStatus();

        return () => {
            cancelled = true;
        };
    }, [plugin, state.activePlugins, pluginInitStatus]);

    useEffect(() => {
        let disposed = false;
        const notices = new Map();
        const unsubscribe = window.electron.plugin.onResponsiveness?.(status => {
            void Promise.resolve(AppToaster).then(toaster => {
                if (disposed) return;
                const key = JSON.stringify([status.id, status.sessionId]);
                if (status.status !== 'unresponsive') {
                    const notice = notices.get(key);
                    if (notice) toaster.dismiss(notice);
                    notices.delete(key);
                    return;
                }
                if (notices.has(key)) return;
                const notice = toaster.show({
                    intent: 'warning', timeout: 0,
                    message: `${getPluginDisplayName(status.id)} is not responding. Restarting may interrupt unfinished work.`,
                    action: {text: 'Restart plugin', onClick: () => {
                        void window.electron.plugin.restart(status.id, status.sessionId).then(async result => {
                            if (!result?.success) (await AppToaster).show({intent: 'danger', message: result?.error || 'Plugin restart failed.'});
                        }).catch(() => { void Promise.resolve(AppToaster).then(current => current.show({intent: 'danger', message: 'Plugin restart failed.'})).catch(() => {}); });
                    }},
                });
                notices.set(key, notice);
            }).catch(() => {});
        });
        return () => {
            disposed = true;
            unsubscribe?.();
            void Promise.resolve(AppToaster).then(toaster => {for (const key of notices.values()) toaster.dismiss(key);}).catch(() => {});
        };
    }, [getPluginDisplayName]);

    const isProcessingPluginFromEditor = useRef(false);
    const isUnloading = useRef(false);
    const expectedManualUnloadRef = useRef(new Set());
    const sleep = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));
    const UNLOAD_STALE_GUARD_MS = 2500;
    const UNEXPECTED_MANUAL_UNLOAD_IGNORE_WINDOW_MS = 6000;
    const TOAST_DEDUP_MS = 3500;

    const isRuntimeStatusActive = (status) => {
        if (!status) return false;
        return !!(status.loading || status.loaded || status.ready || status.inited);
    };

    const showPluginErrorToast = async ({pluginId, reason, details, allowRetry = true}) => {
        const dedupeKey = `${pluginId}:${reason}:${details || ""}`;
        const now = Date.now();
        const lastAt = pluginToastDedupRef.current.get(dedupeKey) || 0;
        if (now - lastAt < TOAST_DEDUP_MS) {
            return;
        }
        pluginToastDedupRef.current.set(dedupeKey, now);

        const errorClassification = classifyPluginError(reason, details);
        const summary = errorClassification.summary;
        const canRetry = allowRetry && errorClassification.retryable;
        const pluginRecord = state.plugins.find((item) => item.id === pluginId);

        const openLogs = async () => {
            const result = await window.electron.system.openPluginLogs(pluginId);
            if (!result?.success) {
                (await AppToaster).show({
                    message: operationError(`Could not open logs for ${getPluginDisplayName(pluginId)}`, result?.error),
                    intent: "warning",
                });
            }
        };

        const reportIssue = async () => {
            const runtimeStatusResult = await window.electron.plugin.getRuntimeStatus([pluginId]).catch(() => null);
            const runtimeStatus = runtimeStatusResult?.statuses?.[0] || null;
            const payload = [
                `Plugin: ${pluginId}`,
                `Reason: ${reason}`,
                `Details: ${details || ""}`,
                `Runtime status: ${runtimeStatus ? JSON.stringify(runtimeStatus) : "unavailable"}`,
                `Latest privileged audit: ${runtimeStatus?.lastPrivilegedAudit ? JSON.stringify(runtimeStatus.lastPrivilegedAudit) : "none"}`,
                `Timestamp: ${new Date().toISOString()}`,
            ].join("\n");
            try {
                await navigator.clipboard.writeText(payload);
                (await AppToaster).show({
                    message: `${getPluginDisplayName(pluginId)}: diagnostic report copied to clipboard.`,
                    intent: "success",
                });
            } catch (error) {
                (await AppToaster).show({
                    message: `${getPluginDisplayName(pluginId)}: could not copy the diagnostic report. ${error?.message || String(error)}`,
                    intent: "warning",
                });
            }
        };

        const retryPluginOpen = () => {
            if (pluginRecord) {
                selectPlugin(pluginRecord, {open: true});
                return;
            }
            window.electron.plugin.activate(pluginId).then(async (result) => {
                if (!result?.success) {
                    (await AppToaster).show({
                        message: `${getPluginDisplayName(pluginId)}: could not restart. ${result?.error || "unknown error"}`,
                        intent: "danger",
                    });
                    return;
                }
                handlePluginChange(pluginId);
            });
        };

        (await AppToaster).show({
            intent: "danger",
            timeout: 10000,
            message: (
                <div style={{display: "flex", flexDirection: "column", gap: "8px"}}>
                    <div>{getPluginDisplayName(pluginId)}: {summary}</div>
                    <div style={{display: "flex", gap: "8px", flexWrap: "wrap"}}>
                        {canRetry && (
                            <Button size="small" variant="minimal" icon="refresh" onClick={retryPluginOpen}>
                                Retry
                            </Button>
                        )}
                        <Button size="small" variant="minimal" icon="document-open" onClick={openLogs}>
                            Open logs
                        </Button>
                        <Button size="small" variant="minimal" icon="issue" onClick={reportIssue}>
                            Report issue
                        </Button>
                    </div>
                </div>
            ),
        });
    };

    useEffect(() => {
        const onPluginReady = (pluginID) => {
            pluginTrace("home.event.ready", {id: pluginID});
            pluginLastActivationMsRef.current.set(pluginID, Date.now());
            pendingActivationStartedAtRef.current.delete(pluginID);
            setState((prevState) => {
                const alreadyActive = prevState.activePlugins.some((item) => item.id === pluginID);
                if (alreadyActive) {
                    return prevState;
                }

                const pluginRecord = prevState.plugins.find((item) => item.id === pluginID);
                if (!pluginRecord) {
                    return prevState;
                }

                return {
                    ...prevState,
                    activePlugins: [...prevState.activePlugins, pluginRecord],
                };
            });
            if (!selectedPluginRef.current && !pendingDeactivateTimersRef.current.has(pluginID)) {
                handlePluginChange(pluginID);
            }
            markPluginReady(pluginID)
        }

        const onPluginInit = (response) => {
            const id = response?.id;
            if (typeof id !== 'string' || !id) return;
            const {quickActions, sidePanelActions} = normalizePluginUiExtensions(response);
            markPluginInitComplete(id)
            if (id && !selectedPluginRef.current && !pendingDeactivateTimersRef.current.has(id)) {
                handlePluginChange(id);
            }
            const pluginSection = getPluginDisplayName(id);
            setSearchActions((prev) => {
                const base = prev.filter((action) => !(action.source === "plugin-init" && action.pluginId === id));
                if (!Array.isArray(quickActions) || quickActions.length === 0) {
                    return base;
                }
                const mapped = quickActions.map((action) => {
                    const actionName = String(action?.name || "").trim() || "Action";
                    const actionSubtitle = String(action?.subtitle || "").trim();
                    return {
                        id: pluginUiActionKey(id, action),
                        name: actionName,
                        subtitle: actionSubtitle,
                        disabled: !!action.disabled,
                        keywords: [actionName, actionSubtitle].filter(Boolean).join(" "),
                        icon: <Icon icon={sanitizeBlueprintIcon(action?.icon, "dot")} size={16}/>,
                        perform: () => runPluginUiAction(id, action, 'quick-bar'),
                        section: pluginSection,
                        sectionPriorityKey: "Active plugin actions",
                        pluginId: id,
                        source: "plugin-init",
                    };
                });
                return [...base, ...mapped];
            });
            setSideBarActionItems((prevState) => {
                const base = prevState.filter((item) => item.id !== id);
                if (!sidePanelActions) {
                    return base;
                }
                const resolvedSidePanelIcon = resolveBlueprintIcon(sidePanelActions.icon, "panel-stats");
                if (resolvedSidePanelIcon.usedFallback && typeof sidePanelActions.icon === "string" && sidePanelActions.icon.trim()) {
                    const dedupeKey = `invalid-sidepanel-icon:${id}:${String(sidePanelActions.icon).trim().toLowerCase()}`;
                    const lastAt = pluginToastDedupRef.current.get(dedupeKey) || 0;
                    const now = Date.now();
                    if (now - lastAt > TOAST_DEDUP_MS) {
                        pluginToastDedupRef.current.set(dedupeKey, now);
                        pluginTrace("home.plugin.invalid_sidepanel_icon", {
                            pluginId: id,
                            providedIcon: sidePanelActions.icon,
                            fallbackIcon: resolvedSidePanelIcon.icon,
                            reason: resolvedSidePanelIcon.reason,
                        });

                    }
                }
                return [
                    ...base,
                    {
                        id,
                        icon: resolvedSidePanelIcon.icon,
                        name: sidePanelActions.label,
                        submenu_list: sidePanelActions.submenu_list
                    }
                ];
            });
        }

        const onPluginLoaded = (loadedPlugin) => {
            if (isProcessingPluginFromEditor.current) return;
            isProcessingPluginFromEditor.current = true;
            if (loadedPlugin) {
                window.electron.plugin.get(loadedPlugin).then((loadedPlugin) => {
                    const newPlugin = {...loadedPlugin.plugin, ...loadedPlugin.plugin.metadata, loading: true};
                    knownPluginHomes.current?.set(newPlugin.id, newPlugin.home);
                    reportPluginUiLifecycle(newPlugin.id, 'frame-reload', 'deployment');
                    uiActionEpochs.current.set(newPlugin.id, (uiActionEpochs.current.get(newPlugin.id) || 0) + 1);
                    setSearchActions((prev) => prev.filter((action) => !(action.source === "plugin-init" && action.pluginId === newPlugin.id)));
                    setSideBarActionItems((prev) => prev.filter((item) => item.id !== newPlugin.id));
                    setPluginReadiness((prev) => {
                        const next = new Map(prev);
                        next.set(newPlugin.id, false);
                        return next;
                    });
                    setPluginInitStatus((prev) => {
                        const next = new Map(prev);
                        next.set(newPlugin.id, false);
                        return next;
                    });
                    setPluginRenderEpochs((prev) => {
                        const next = new Map(prev);
                        next.set(newPlugin.id, (next.get(newPlugin.id) || 0) + 1);
                        return next;
                    });
                    setState(prevState => {
                        const pluginExists = prevState.plugins.some(item => item.id === newPlugin.id);
                        const nextPlugins = pluginExists
                            ? prevState.plugins.map((item) => item.id === newPlugin.id ? {...item, ...newPlugin} : item)
                            : [...prevState.plugins, newPlugin];
                        const nextActivePlugins = prevState.activePlugins.some((item) => item.id === newPlugin.id)
                            ? prevState.activePlugins.map((item) => item.id === newPlugin.id ? {...item, ...newPlugin, loading: true} : item)
                            : prevState.activePlugins;
                        selectPlugin(newPlugin, {open: true});
                        return {
                            ...prevState,
                            plugins: nextPlugins,
                            activePlugins: nextActivePlugins,
                        };
                    });
                    const wasActive = stateRef.current.activePlugins.some((item) => item.id === newPlugin.id);
                    if (wasActive) {
                        window.setTimeout(() => {
                            if (typeof window.electron.plugin.init === "function") {
                                window.electron.plugin.init(newPlugin.id).catch(() => {});
                            }
                            if (typeof window.electron.plugin.render === "function") {
                                window.electron.plugin.render(newPlugin.id).catch(() => {});
                            }
                        }, 0);
                    }
                }).finally(() => {
                    isProcessingPluginFromEditor.current = false;
                });
                return;
            }
            isProcessingPluginFromEditor.current = false;
        }

        const onPluginUnloaded = async (unloadedPluginEvent) => {
            if (isUnloading.current) return;
            isUnloading.current = true;
            try {
                const unloadedPlugin = typeof unloadedPluginEvent === "string"
                    ? { id: unloadedPluginEvent, reason: "unloaded", message: "" }
                    : (unloadedPluginEvent || {});
                const unloadedPluginId = unloadedPlugin.id;
                const reason = unloadedPlugin.reason || "unloaded";
                if (['gitops_sync', 'gitops_rollback', 'gitops_approval', 'gitops_approval_rollback'].includes(reason)) return;
                const wasSelectedPlugin = unloadedPluginId && unloadedPluginId === selectedPluginRef.current;
                let isUnexpectedManualUnload = false;
                pluginTrace("home.event.unloaded", {
                    id: unloadedPluginId || "",
                    reason,
                    wasSelected: !!wasSelectedPlugin,
                    selected: selectedPluginRef.current || "",
                });

                if (reason === "manual_unload") {
                    const expected = unloadedPluginId ? expectedManualUnloadRef.current.has(unloadedPluginId) : false;
                    if (!expected) {
                        isUnexpectedManualUnload = true;
                        pluginTrace("home.unload.unexpectedManual", {id: unloadedPluginId || ""});
                    }
                    if (unloadedPluginId) {
                        expectedManualUnloadRef.current.delete(unloadedPluginId);
                    }
                }

                if (unloadedPluginId) {
                    const activatedAt = pluginLastActivationMsRef.current.get(unloadedPluginId) || 0;
                    const pendingActivationAt = pendingActivationStartedAtRef.current.get(unloadedPluginId) || 0;
                    const openedRecently = activatedAt > 0 && (Date.now() - activatedAt) < UNEXPECTED_MANUAL_UNLOAD_IGNORE_WINDOW_MS;
                    const activationPendingRecently = pendingActivationAt > 0 && (Date.now() - pendingActivationAt) < UNEXPECTED_MANUAL_UNLOAD_IGNORE_WINDOW_MS;
                    const preserveRecentActivation = reason === "manual_unload" && isUnexpectedManualUnload && (openedRecently || activationPendingRecently);
                    try {
                        const activatedRecently = activatedAt > 0 && (Date.now() - activatedAt) < UNLOAD_STALE_GUARD_MS;
                        if (activatedRecently) {
                            await sleep(300);
                        }

                        // Confirm runtime inactivity across a short window to filter stale unload events.
                        for (let attempt = 0; attempt < 3; attempt += 1) {
                            const runtimeStatus = await window.electron.plugin.getRuntimeStatus([unloadedPluginId]);
                            const status = runtimeStatus?.statuses?.[0];
                            pluginTrace("home.unload.runtimeStatus", {
                                id: unloadedPluginId,
                                attempt,
                                loading: !!status?.loading,
                                loaded: !!status?.loaded,
                                ready: !!status?.ready,
                                inited: !!status?.inited,
                            });
                            if (isRuntimeStatusActive(status)) {
                                if (reason === "manual_unload" && isUnexpectedManualUnload) {
                                    pluginTrace("home.unload.ignored.unexpectedManual.stale", {id: unloadedPluginId});
                                }
                                pluginTrace("home.unload.ignored.stale", {id: unloadedPluginId});
                                return;
                            }
                            if (attempt < 2) {
                                await sleep(120);
                            }
                        }
                    } catch (_) {
                        // If status probe fails, fall back to the unload event handling.
                    }

                    uiActionEpochs.current.set(unloadedPluginId, (uiActionEpochs.current.get(unloadedPluginId) || 0) + 1);
                    setSearchActions((prev) => prev.filter((action) => !(action.source === "plugin-init" && action.pluginId === unloadedPluginId)));
                    setSideBarActionItems((prev) => prev.filter((item) => item.id !== unloadedPluginId));
                    // Keep the activation UI during its grace window, but do not
                    // retain callable shortcuts for a confirmed inactive runtime.
                    if (preserveRecentActivation) {
                        pluginTrace("home.unload.ignored.unexpectedManual.recentActivation", {id: unloadedPluginId, openedRecently, activationPendingRecently});
                        return;
                    }
                    reportPluginUiLifecycle(unloadedPluginId, 'frame-reload', 'runtime_unloaded');
                    setPluginRenderEpochs((prev) => {
                        const next = new Map(prev);
                        next.set(unloadedPluginId, (next.get(unloadedPluginId) || 0) + 1);
                        return next;
                    });
                    window.electron.plugin.deactivateUsers(unloadedPluginId).then(() => {
                    })
                    setState(prevState => {
                        const pluginExists = prevState.activePlugins.some(item => item.id === unloadedPluginId);

                        if (pluginExists) {
                            return {
                                ...prevState,
                                activePlugins: prevState.activePlugins.filter(item => item.id !== unloadedPluginId)
                            }
                        } else {
                            return prevState;
                        }
                    });
                }

                if (wasSelectedPlugin) {
                    const userInitiatedReason = reason === "manual_unload" && !isUnexpectedManualUnload;
                    if (userInitiatedReason) {
                        return;
                    }
                    if (reason === "manual_unload" && isUnexpectedManualUnload) {
                        selectedPluginRef.current = "";
                        setPlugin("");
                        setSelectedPluginLifecycleStage("");
                        setSelectedPluginStatusMessage("");
                        return;
                    }
                    if (!unloadedPlugin.notificationReported) await showPluginErrorToast({
                        pluginId: unloadedPluginId,
                        reason,
                        details: unloadedPlugin.message,
                        allowRetry: reason !== "verification_failed",
                    });
                    pluginTrace("home.unload.toast", {id: unloadedPluginId, reason});
                    setSelectedPluginStatusMessage("");
                    return;
                }
                if (reason !== "manual_unload" && unloadedPluginId) {
                    if (!unloadedPlugin.notificationReported) await showPluginErrorToast({
                        pluginId: unloadedPluginId,
                        reason,
                        details: unloadedPlugin.message,
                        allowRetry: false,
                    });
                }
            } finally {
                isUnloading.current = false;
            }
        }

        const subscriptions = [
            subscribePluginEvent('ready', onPluginReady),
            subscribePluginEvent('init', onPluginInit),
            subscribePluginEvent('unloaded', onPluginUnloaded),
            subscribePluginEvent('deployFromEditor', onPluginLoaded),
        ];
        restorePluginUiActions.current = onPluginInit;
        return () => {
            restorePluginUiActions.current = null;
            subscriptions.forEach(unsubscribe => unsubscribe());
        };
    }, [])

    const activeUiPluginIds = JSON.stringify(state.activePlugins.map(item => item.id).sort());
    useEffect(() => {
        // Wait until active plugins have been restored. Applying registrations
        // earlier lets the inactive-plugin cleanup erase them during startup.
        const ids = JSON.parse(activeUiPluginIds);
        if (!ids.length) return;
        let disposed = false;
        Promise.resolve(window.electron.plugin.getRuntimeStatus?.(ids)).then(result => {
            if (disposed) return;
            for (const status of result?.statuses || []) {
                if (status.loaded && status.inited && status.uiExtensions) restorePluginUiActions.current?.({...status.uiExtensions, id: status.id});
            }
        }).catch(() => {});
        return () => { disposed = true; };
    }, [activeUiPluginIds]);

    useEffect(() => {
        const handleNotificationsUpdate = (_, updatedNotifications) => {
            setNotifications(updatedNotifications);

        };

        // Fetch initial notifications without the IPC event parameter
        window.electron.notifications.get().then((notifications) => {
            handleNotificationsUpdate(null, notifications);
        });

        window.electron.notifications.on.updated(handleNotificationsUpdate);
        const unsubscribeAlerts = window.electron.notifications.onAlert?.(notification => {
            if (notificationsOpenRef.current) return;
            const key = `notification:${notification.id}`;
            const body = notification.summary || notification.message || '';
            const preview = body.length > 180 ? `${body.slice(0, 180)}…` : body;
            notificationToastKeysRef.current.add(key);
            void Promise.resolve(AppToaster).then(toaster => toaster.show({
                icon: notification.source === 'gitops' ? 'git-repo' : 'notifications',
                intent: notification.type || 'primary', timeout: 10000,
                message: `${notification.title}${preview ? `. ${preview}` : ''}`,
                action: {text: 'View', onClick: () => {
                    setNotificationFocusRequest(previous => ({notificationId: notification.id, requestId: (previous?.requestId || 0) + 1}));
                    setNotificationsShow(true);
                }},
                onDismiss: () => notificationToastKeysRef.current.delete(key),
            }, key));
        });

        return () => {
            window.electron.notifications.off.updated(handleNotificationsUpdate);
            unsubscribeAlerts?.();
        };
    }, []);

    const handleNotificationAction = async action => {
        if (action.kind === 'view-settings') {
            if (!['general', 'certificates', 'observability', 'ai', 'gitops'].includes(action.tab)) throw new Error('This settings page is unavailable.');
            setNotificationsShow(false);
            setSettingsNavigation({tab: action.tab, requestId: Date.now()});
            setShowSettingsDialog(true);
        } else if (action.kind === 'manage-plugin') {
            if (!stateRef.current.plugins.some(item => item.id === action.pluginId)) throw new Error('This plugin is no longer installed.');
            setNotificationsShow(false);
            setNotificationPluginRequest({pluginId: action.pluginId, requestId: Date.now()});
        } else if (action.kind === 'open-plugin-logs') {
            const result = await window.electron.system.openPluginLogs(action.pluginId);
            if (!result?.success) throw new Error(result?.error || 'Could not open the plugin logs folder.');
        } else if (action.kind === 'view-plugin') {
            const target = stateRef.current.plugins.find(item => item.id === action.pluginId);
            if (!target) throw new Error('This plugin is no longer installed.');
            setNotificationsShow(false);
            if (stateRef.current.activePlugins.some(item => item.id === target.id)) handlePluginChange(target.id);
            else setNotificationPluginRequest({pluginId: target.id, requestId: Date.now()});
        } else if (action.kind === 'view-gitops') {
            const result = await window.electron.settings.gitops.list();
            if (!result.success || !result.repositories.some(item => item.id === action.repositoryId)) throw new Error('This repository subscription no longer exists.');
            setNotificationsShow(false);
            setSettingsNavigation({tab: 'gitops', repositoryId: action.repositoryId, requestId: Date.now()});
            setShowSettingsDialog(true);
        } else if (action.kind === 'open-repository') {
            const url = new URL(action.url);
            if (url.protocol !== 'https:' || url.username || url.password) throw new Error('This repository link is unavailable.');
            await window.electron.system.openExternal(url.href);
        } else if (action.kind === 'retry-gitops') {
            const api = window.electron.settings.gitops;
            const result = action.pluginName ? await api.syncPlugin(action.repositoryId, action.pluginName) : await api.sync(action.repositoryId);
            if (!result.success) throw new Error(result.error || 'The repository check failed.');
            const repository = result.repositories.find(item => item.id === action.repositoryId);
            const error = action.pluginName ? repository?.pluginStatuses?.find(item => item.name === action.pluginName)?.error : repository?.syncError;
            if (error) throw new Error(error);
        } else throw new Error('This notification action is unavailable.');
    };

    const handlePluginChange = (newPlugin, actionId = "") => {
        pluginTrace("home.handlePluginChange", {next: newPlugin || "", prev: selectedPluginRef.current || ""});
        setSelectedPluginStatusMessage("");
        if (!newPlugin) {
            selectedPluginRef.current = "";
            setPlugin("");
            setSelectedPluginLifecycleStage("");
            return;
        }

        selectedPluginRef.current = newPlugin;
        setSelectedPluginLifecycleStage("selected");
        setPlugin((prev) => {
            if (prev === newPlugin) {
                return prev;
            }
            return newPlugin;
        });
        void syncActivePluginLoadingState(state.activePlugins.filter((item) => item.id === newPlugin));

        if (actionId === "plugin-audit") {
            void openPrivilegedAuditDialog(newPlugin);
        } else if (actionId === "plugin-validate") {
            void openRuntimeValidationDialog(newPlugin);
        } else if (actionId === "plugin-capabilities") {
            setCapabilityFocusRequest({
                requestId: `${Date.now()}`,
                pluginId: newPlugin,
                capabilityIds: [],
                focusSection: "capabilities",
            });
        } else if (actionId === "plugin-export" || actionId === "plugin-metrics") {
            setNotificationPluginRequest({
                requestId: `sidebar-${++pluginManagementRequestSequence.current}`,
                pluginId: newPlugin,
                action: actionId === "plugin-export" ? "export" : "metrics",
            });
        } else if (actionId === "plugin-open-builtin-editor") {
            window.electron.system.openEditorWindow({name: newPlugin});
        }
    };

    useEffect(() => {
        window.__homeTestApi = {
            openPluginById: (pluginId) => handlePluginChange(pluginId),
            getSelectedPlugin: () => selectedPluginRef.current,
            getActivePluginIds: () => (stateRef.current?.activePlugins || []).map((item) => item.id),
            getSearchActionsSnapshot: () => searchActionsRef.current.map((action) => ({
                id: action?.id || "",
                name: action?.name || "",
                subtitle: action?.subtitle || "",
                section: action?.section || "",
                sectionPriorityKey: action?.sectionPriorityKey || "",
                pluginId: action?.pluginId || "",
                source: action?.source || "",
                keywords: action?.keywords || "",
            })),
            getRightSidebarItemsSnapshot: () => sideBarActionItemsRef.current.map((item) => ({
                id: item?.id || "",
                icon: item?.icon || "",
                name: item?.name || "",
                submenu_list: Array.isArray(item?.submenu_list)
                    ? item.submenu_list.map((subItem) => ({
                        id: subItem?.id || "",
                        name: subItem?.name || "",
                        message_type: subItem?.message_type || "",
                    }))
                    : [],
            })),
            isRightSidebarVisible: () => !!showRightSideBarRef.current,
            selectPluginById: (pluginId, options = {open: true}) => {
                const current = stateRef.current || {};
                const target = (current.plugins || []).find((item) => item.id === pluginId);
                if (!target) return false;
                selectPlugin(target, options);
                return true;
            },
            deselectPluginById: (pluginId) => {
                const current = stateRef.current || {};
                const target = (current.activePlugins || []).find((item) => item.id === pluginId)
                    || (current.plugins || []).find((item) => item.id === pluginId);
                if (!target) return false;
                deselectPlugin(target);
                return true;
            },
        };
    }, [state.activePlugins, state.plugins]);

    useEffect(() => {
        return () => {
            for (const timerId of pendingDeactivateTimersRef.current.values()) {
                clearTimeout(timerId);
            }
            pendingDeactivateTimersRef.current.clear();
            if (window.__homeTestApi) {
                delete window.__homeTestApi;
            }
        };
    }, []);

    const pendingUiActions = useRef(new Set());
    const uiActionEpochs = useRef(new Map());
    const [busyUiPlugins, setBusyUiPlugins] = useState(new Set());
    const [shortcutPreferences, setShortcutPreferences] = useState(() => readPluginUiPreferences(localStorage));
    const [shortcutStorageError, setShortcutStorageError] = useState(false);
    const [showPluginShortcuts, setShowPluginShortcuts] = useState(false);
    const updateShortcutPreferences = value => {
        const next = normalizePluginUiPreferences(value);
        setShortcutPreferences(next);
        try { localStorage.setItem(PLUGIN_UI_PREFERENCES_KEY, JSON.stringify(next)); setShortcutStorageError(false); }
        catch { setShortcutStorageError(true); }
    };
    const runPluginUiAction = async (id, action, source) => {
        if (pendingUiActions.current.has(id)) return;
        pendingUiActions.current.add(id);
        const epoch = uiActionEpochs.current.get(id) || 0;
        setBusyUiPlugins(prev => new Set(prev).add(id));
        try {
            handlePluginChange(id);
            const response = await invokePluginUiAction(id, action, source, window.electron.plugin.uiMessage);
            if ((uiActionEpochs.current.get(id) || 0) !== epoch) return;
            const refresh = pluginUiActionRefresh(action, response);
            if (refresh !== false) {
                assertPluginUiActionResponse(await requestPluginUiRender(id, {replace: refresh === true}));
            }
        } catch (error) {
            if ((uiActionEpochs.current.get(id) || 0) !== epoch) return;
            const toaster = await AppToaster;
            toaster?.show({intent: 'danger', message: `${getPluginDisplayName(id)}: ${error.message}`});
        } finally {
            pendingUiActions.current.delete(id);
            setBusyUiPlugins(prev => { const next = new Set(prev); next.delete(id); return next; });
        }
    };

    const handleSideBarItemsClick = (id, actionId) => {
        if (id === "system-notifications") {
            setNotificationsShow(true);
        } else if (id === "system-settings") {
            setShowSettingsDialog(true);
        } else if (id === "system-ai-chat") {
            setShowAiChatDialog(true)
        } else {
            const action = sideBarActionItemsRef.current.find(item => item.id === id)?.submenu_list?.find(item => item.id === actionId);
            if (action) void runPluginUiAction(id, action, 'sidebar');
            else handlePluginChange(id);
        }
    };

    const removePlugin = (pluginId) => {
        setState(prevState => ({
            ...prevState,
            plugins: prevState.plugins.filter(plugin => plugin.id !== pluginId)
        }));
    };

    const handleOpenCapabilitiesFromDenied = () => {
        if (!capabilityDeniedNotice.pluginId) {
            setCapabilityDeniedNotice((prev) => ({...prev, open: false}));
            return;
        }
        const recommendationFamily = ((Array.isArray(capabilityDeniedNotice.missingCapabilityDiagnostics) ? capabilityDeniedNotice.missingCapabilityDiagnostics : [])
            .some((item) => {
                const capability = String(item?.capability || "").trim();
                return capability.startsWith("system.network");
            }))
            ? "network"
            : "";
        const focusCapabilityIds = [
            ...new Set([
                ...(Array.isArray(capabilityDeniedNotice.missingCapabilities) ? capabilityDeniedNotice.missingCapabilities : []),
                ...((Array.isArray(capabilityDeniedNotice.missingCapabilityDiagnostics) ? capabilityDeniedNotice.missingCapabilityDiagnostics : [])
                    .map((item) => String(item?.capability || "").trim())
                    .filter(Boolean)),
            ]),
        ];
        setCapabilityFocusRequest({
            requestId: `${Date.now()}`,
            pluginId: capabilityDeniedNotice.pluginId,
            capabilityIds: focusCapabilityIds,
            focusSection: "capabilities",
            recommendationFamily,
        });
        setCapabilityDeniedNotice((prev) => ({...prev, open: false}));
    };

    const handleOpenProcessAccessFromDenied = () => {
        if (!capabilityDeniedNotice.pluginId) {
            setCapabilityDeniedNotice((prev) => ({...prev, open: false}));
            return;
        }
        const suggestedScopeId = missingProcessScopeIds[0] || "";
        setCapabilityFocusRequest({
            requestId: `${Date.now()}`,
            pluginId: capabilityDeniedNotice.pluginId,
            capabilityIds: capabilityDeniedNotice.missingCapabilities,
            focusSection: "pluginScopes",
            scopeIds: missingProcessScopeIds,
            suggestedScope: suggestedScopeId ? {
                scopeId: suggestedScopeId,
                commandPath: requestedCommandPath,
            } : null,
        });
        setCapabilityDeniedNotice((prev) => ({...prev, open: false}));
    };

    const handleCapabilityFocusRequestConsumed = (requestId) => {
        const normalizedRequestId = String(requestId || "").trim();
        if (!normalizedRequestId) {
            return;
        }
        setCapabilityFocusRequest((prev) => {
            if (!prev?.requestId || String(prev.requestId) !== normalizedRequestId) {
                return prev;
            }
            return null;
        });
    };

    const clearPendingPluginScopeSuggestion = useCallback((pluginId) => {
        const normalizedPluginId = String(pluginId || "").trim();
        if (!normalizedPluginId) {
            return;
        }
        setPendingPluginScopeSuggestions((prev) => {
            if (!prev?.[normalizedPluginId]) {
                return prev;
            }
            const next = {...prev};
            delete next[normalizedPluginId];
            return next;
        });
    }, []);

    const handleCopyCapabilityDeniedDetails = async () => {
        try {
            const details = capabilityDeniedNotice.details || "Capability denied.";
            await navigator.clipboard.writeText(details);
            (await AppToaster).show({
                message: "Permission error details copied to clipboard.",
                intent: "success",
            });
        } catch (_) {
            (await AppToaster).show({
                message: "Unable to copy details to clipboard.",
                intent: "warning",
            });
        }
    };

    const copyDiagnosticTextToClipboard = async ({
        text = "",
        successMessage = "Copied to clipboard.",
        failureMessage = "Unable to copy to clipboard.",
    } = {}) => {
        const normalizedText = String(text || "").trim();
        if (!normalizedText) {
            return;
        }
        try {
            await navigator.clipboard.writeText(normalizedText);
            (await AppToaster).show({
                message: successMessage,
                intent: "success",
            });
        } catch (_) {
            (await AppToaster).show({
                message: failureMessage,
                intent: "warning",
            });
        }
    };

    const handleGrantMissingCapabilitiesFromDenied = async () => {
        const pluginId = String(capabilityDeniedNotice.pluginId || "").trim();
        if (!pluginId) {
            return;
        }
        if (autoGrantableMissingCapabilities.length === 0) {
            (await AppToaster).show({
                message: hasManualScopeRemediation
                    ? "Scope permissions must be reviewed manually in Manage Plugins."
                    : "No missing capabilities were detected for this request.",
                intent: "warning",
            });
            return;
        }

        const pluginRecord = stateRef.current.plugins.find((item) => item.id === pluginId)
            || stateRef.current.activePlugins.find((item) => item.id === pluginId)
            || null;
        const existingCapabilities = Array.isArray(pluginRecord?.capabilities) ? pluginRecord.capabilities : [];
        const nextCapabilities = [...new Set([...existingCapabilities, ...autoGrantableMissingCapabilities])];
        const hasNewCapabilities = nextCapabilities.length !== existingCapabilities.length;
        if (!hasNewCapabilities) {
            (await AppToaster).show({
                message: "All listed capabilities are already granted.",
                intent: "primary",
            });
            return;
        }

        setIsGrantingMissingCapabilities(true);
        try {
            const result = await window.electron.plugin.setCapabilities(pluginId, nextCapabilities);
            if (!result?.success) {
                (await AppToaster).show({
                    message: operationError(`Could not save permissions for ${getPluginDisplayName(pluginId)}`, result?.error),
                    intent: "danger",
                });
                return;
            }

            await refreshPluginsState?.();
            await syncActivePluginLoadingState(stateRef.current.activePlugins);
            setCapabilityDeniedNotice((prev) => ({...prev, open: false}));
            (await AppToaster).show({
                message: `Granted ${autoGrantableMissingCapabilities.length} permission${autoGrantableMissingCapabilities.length === 1 ? "" : "s"} for ${getPluginDisplayName(pluginId)}.`,
                intent: "success",
            });
        } finally {
            setIsGrantingMissingCapabilities(false);
        }
    };

    const handleAllowProcessScopeCwdRootFromDenied = async () => {
        const pluginId = String(capabilityDeniedNotice.pluginId || "").trim();
        const scopeId = String(deniedProcessScopeId || "").trim();
        const cwdRoot = String(deniedProcessCwd || "").trim();
        if (!pluginId || !scopeId || !cwdRoot) {
            return;
        }

        setIsAllowingProcessScopeCwdRoot(true);
        try {
            const result = await window.electron.plugin.allowPluginProcessScopeCwdRoot(pluginId, scopeId, cwdRoot);
            if (!result?.success) {
                (await AppToaster).show({
                    message: operationError(`Could not allow this directory for ${getPluginDisplayName(pluginId)} in scope “${scopeId}”`, result?.error),
                    intent: "danger",
                });
                return;
            }

            setCapabilityDeniedNotice((prev) => ({...prev, open: false}));
            (await AppToaster).show({
                message: result?.alreadyPresent
                    ? `Directory already allowed for "${scopeId}" for ${getPluginDisplayName(pluginId)}.`
                    : `Allowed ${cwdRoot} for scope "${scopeId}" for ${getPluginDisplayName(pluginId)}.`,
                intent: "success",
            });
        } catch (error) {
            (await AppToaster).show({
                message: `Failed to allow directory for scope "${scopeId}": ${error?.message || String(error)}`,
                intent: "danger",
            });
        } finally {
            setIsAllowingProcessScopeCwdRoot(false);
        }
    };

    const handleAllowProcessScopeArgumentFromDenied = async () => {
        const pluginId = String(capabilityDeniedNotice.pluginId || "").trim();
        const scopeId = String(deniedProcessScopeId || "").trim();
        const blockedArgument = String(deniedProcessArgument || "").trim();
        const executableName = String(deniedProcessArgumentExecutableName || "").trim();
        if (!pluginId || !scopeId || !blockedArgument) {
            return;
        }

        setIsAllowingProcessScopeArgument(true);
        try {
            const result = await window.electron.plugin.allowPluginProcessScopeArgument(
                pluginId,
                scopeId,
                blockedArgument,
                executableName
            );
            if (!result?.success) {
                (await AppToaster).show({
                    message: operationError(`Could not allow this argument for ${getPluginDisplayName(pluginId)} in scope “${scopeId}”`, result?.error),
                    intent: "danger",
                });
                return;
            }

            setCapabilityDeniedNotice((prev) => ({...prev, open: false}));
            (await AppToaster).show({
                message: result?.alreadyPresent
                    ? `Argument "${blockedArgument}" is already allowed for "${scopeId}" for ${getPluginDisplayName(pluginId)}.`
                    : `Allowed argument "${blockedArgument}" for scope "${scopeId}" for ${getPluginDisplayName(pluginId)}.`,
                intent: "success",
            });
        } catch (error) {
            (await AppToaster).show({
                message: `Failed to allow argument "${blockedArgument}" for scope "${scopeId}": ${error?.message || String(error)}`,
                intent: "danger",
            });
        } finally {
            setIsAllowingProcessScopeArgument(false);
        }
    };

    const handleAllowProcessScopeEnvKeyFromDenied = async () => {
        const pluginId = String(capabilityDeniedNotice.pluginId || "").trim();
        const scopeId = String(deniedProcessScopeId || "").trim();
        const envKey = String(deniedProcessEnvKey || "").trim();
        if (!pluginId || !scopeId || !envKey) {
            return;
        }

        setIsAllowingProcessScopeEnvKey(true);
        try {
            const result = await window.electron.plugin.allowPluginProcessScopeEnvKey(pluginId, scopeId, envKey);
            if (!result?.success) {
                (await AppToaster).show({
                    message: operationError(`Could not allow environment variable “${envKey}” for ${getPluginDisplayName(pluginId)} in scope “${scopeId}”`, result?.error),
                    intent: "danger",
                });
                return;
            }

            setCapabilityDeniedNotice((prev) => ({...prev, open: false}));
            (await AppToaster).show({
                message: result?.alreadyPresent
                    ? `Env key "${envKey}" is already allowed for "${scopeId}" for ${getPluginDisplayName(pluginId)}.`
                    : `Allowed env key "${envKey}" for scope "${scopeId}" for ${getPluginDisplayName(pluginId)}.`,
                intent: "success",
            });
        } catch (error) {
            (await AppToaster).show({
                message: `Failed to allow env key "${envKey}" for scope "${scopeId}": ${error?.message || String(error)}`,
                intent: "danger",
            });
        } finally {
            setIsAllowingProcessScopeEnvKey(false);
        }
    };

    const hasCapabilitiesFixAction = !!privilegedIssuePresentation.showCapabilitiesButton;
    const hasPluginScopeFixAction = hasManualProcessScopeRemediation;
    const canAutoGrantMissingCapabilities = hasCapabilitiesFixAction
        && !hasManualScopeRemediation
        && autoGrantableMissingCapabilities.length > 0;
    const capabilityDeniedPrimaryAction = canAllowDeniedProcessScopeArgument
        ? {
            label: isAllowingProcessScopeArgument ? "Allowing..." : "Allow This Argument",
            onClick: handleAllowProcessScopeArgumentFromDenied,
            disabled: isAllowingProcessScopeArgument,
        }
        : (canAllowDeniedProcessScopeEnvKey
        ? {
            label: isAllowingProcessScopeEnvKey ? "Allowing..." : "Allow This Env Key",
            onClick: handleAllowProcessScopeEnvKeyFromDenied,
            disabled: isAllowingProcessScopeEnvKey,
        }
        : (canAllowDeniedProcessScopeCwdRoot
        ? {
            label: isAllowingProcessScopeCwdRoot ? "Allowing..." : "Allow This Directory",
            onClick: handleAllowProcessScopeCwdRootFromDenied,
            disabled: isAllowingProcessScopeCwdRoot,
        }
        : (hasPluginScopeFixAction
        ? {
            label: "Fix Process Access",
            onClick: handleOpenProcessAccessFromDenied,
        }
        : (hasCapabilitiesFixAction
        ? {
            label: "Open Capabilities",
            onClick: handleOpenCapabilitiesFromDenied,
        }
        : null))));
    const capabilityDeniedMoreActions = [
        ...(canAutoGrantMissingCapabilities ? [{
            key: "grant-missing-capabilities",
            text: "Grant Missing Capabilities",
            intent: "success",
            onClick: handleGrantMissingCapabilitiesFromDenied,
            disabled: isGrantingMissingCapabilities,
        }] : []),
        ...(canAllowDeniedProcessScopeArgument ? [{
            key: "allow-process-argument",
            text: isAllowingProcessScopeArgument ? "Allowing argument..." : "Allow This Argument",
            intent: "success",
            onClick: handleAllowProcessScopeArgumentFromDenied,
            disabled: isAllowingProcessScopeArgument,
        }] : []),
        ...(canAllowDeniedProcessScopeEnvKey ? [{
            key: "allow-process-env-key",
            text: isAllowingProcessScopeEnvKey ? "Allowing env key..." : "Allow This Env Key",
            intent: "success",
            onClick: handleAllowProcessScopeEnvKeyFromDenied,
            disabled: isAllowingProcessScopeEnvKey,
        }] : []),
        ...(canAllowDeniedProcessScopeCwdRoot ? [{
            key: "allow-process-cwd-root",
            text: isAllowingProcessScopeCwdRoot ? "Allowing directory..." : "Allow This Directory",
            intent: "success",
            onClick: handleAllowProcessScopeCwdRootFromDenied,
            disabled: isAllowingProcessScopeCwdRoot,
        }] : []),
        ...((hasPluginScopeFixAction && !canAllowDeniedProcessScopeCwdRoot) ? [] : (hasPluginScopeFixAction ? [{
            key: "open-process-access",
            text: "Fix Process Access",
            onClick: handleOpenProcessAccessFromDenied,
        }] : [])),
        ...(capabilityDeniedNotice.pluginId ? [{
            key: "open-audit-trail",
            text: "Open Audit Trail",
            onClick: () => openPrivilegedAuditDialog(capabilityDeniedNotice.pluginId),
        }, {
            key: "open-validation",
            text: "Open Plugin Doctor",
            onClick: () => openRuntimeValidationDialog(capabilityDeniedNotice.pluginId),
        }] : []),
    ];



    const activePluginSidebarItems = state.activePlugins.map((pluginItem) => {
        const runtimeStatus = pluginRuntimeStatuses.get(pluginItem.id) || null;
        const diagnosticsSummary = runtimeStatus?.diagnosticsSummary || {};
        const capabilityIntentSummary = buildCapabilityDeclarationSummary(runtimeStatus?.capabilityIntent || {});
        const trustTier = getPluginTrustTier(pluginItem?.capabilities || []);
        const statusChip = getPluginStatusChip(trustTier, capabilityIntentSummary, !!runtimeStatus?.capabilityIntent);
        const capabilityNeedsAttention = shouldShowPluginStatusIndicator(
            capabilityIntentSummary,
            !!runtimeStatus?.capabilityIntent
        );
        const runtimeNeedsReview = hasUnreviewedPluginFailures(diagnosticsSummary, reviewedPluginFailures[pluginItem.id]);
        const sidebarIntent = runtimeNeedsReview
            ? "warning"
            : "none";

        return {
            ...pluginItem,
            intent: sidebarIntent,
            tooltip: runtimeNeedsReview
                ? "Runtime issues detected. Open Plugin Doctor."
                : (capabilityNeedsAttention
                    ? "Capability intent differs from current grants. Review in Capabilities."
                    : pluginItem.name),
            popupActions: [
                {
                    id: "plugin-validate",
                    icon: "endorsed",
                    name: "Plugin Doctor",
                    labelElement: runtimeNeedsReview ? <Tag variant="minimal" intent="warning">Needs review</Tag> : null,
                },
                {
                    id: "plugin-capabilities",
                    icon: "shield",
                    name: "Capabilities",
                    labelElement: capabilityNeedsAttention ? <Tag variant="minimal" intent={statusChip.intent || "primary"}>Review</Tag> : null,
                },
                {
                    id: "plugin-export",
                    icon: "archive",
                    name: "Export As…",
                },
                {
                    id: "plugin-metrics",
                    icon: "timeline-line-chart",
                    name: "Runtime Metrics",
                },
                {
                    id: "plugin-open-builtin-editor",
                    icon: "code",
                    name: "Open in built-in Editor",
                },
                {
                    id: "plugin-audit",
                    icon: "history",
                    name: "Audit Trail",
                },
            ],
        };
    });
    const pluginContextBarHeight = 50;
    // Lifecycle events update these maps immediately; the diagnostic snapshot
    // can still describe the preceding loading state when init has completed.
    const actionUnavailable = id => busyUiPlugins.has(id) || pluginReadiness.get(id) !== true || pluginInitStatus.get(id) !== true;
    const quickbarActions = searchActions.map(action => {
        if (action.source !== 'plugin-init') return action;
        const pinOrder = shortcutPreferences.pinnedActionIds.indexOf(action.id);
        return {...action, disabled: action.disabled || actionUnavailable(action.pluginId),
            ...(pinOrder >= 0 ? {section: 'Pinned plugin actions', sectionPriorityKey: 'Pinned plugin actions', pinOrder,
                subtitle: [action.section, action.subtitle].filter(Boolean).join(' · ')} : {})};
    });
    const pluginShortcutActions = searchActions.filter(action => action.source === 'plugin-init')
        .map(action => ({...action, pluginName: getPluginDisplayName(action.pluginId)}));
    const sidebarItemsWithOwners = sideBarActionItems.map(item => item.id.startsWith('system-')
        ? item : {...item, pluginName: getPluginDisplayName(item.id)});
    const rightSidebarMenuItems = [...sidebarItemsWithOwners.filter(item => item.id.startsWith('system-')),
        ...orderPluginUiItems(sidebarItemsWithOwners.filter(item => !item.id.startsWith('system-') &&
            !shortcutPreferences.hiddenSidebarIds.includes(item.id)), shortcutPreferences.sidebarOrder)]
        .map(item => item.id.startsWith('system-') ? item : {...item, disabled: actionUnavailable(item.id),
            loading: busyUiPlugins.has(item.id), submenu_list: item.submenu_list?.map(action => ({...action, disabled: action.disabled || actionUnavailable(item.id)}))});

    return (
        <HotkeysTarget
            hotkeys={[
                {
                    combo: "mod + k",
                    global: true,
                    label: "Show Command Bar",
                    onKeyDown: () => setShowCommandSearch(true),
                    preventDefault: true,
                    stopPropagation: true,
                },
            ]}
        >
            <CommandBar show={showCommandSearch} actions={quickbarActions} setShow={setShowCommandSearch}/>
            <PluginShortcutsDialog isOpen={showPluginShortcuts} onClose={() => setShowPluginShortcuts(false)}
                actions={pluginShortcutActions} sidebarItems={sidebarItemsWithOwners}
                preferences={shortcutPreferences} onChange={updateShortcutPreferences} storageError={shortcutStorageError}/>
            <div className={classNames("bp6-dark", styles["main-container"])} data-testid="fdo-main-container">
                {state.activePlugins.length > 0 && (
                    <SideBar
                        position={"left"}
                        menuItems={activePluginSidebarItems}
                        click={handlePluginChange}
                        activeItemId={plugin}
                        topOffset={pluginContextBarHeight}
                    />
                )}
                <Navbar fixedToTop={true}>
                    <NavbarGroup className={styles["nav-center"]} data-testid="header-plugin-navigation">
                        <NavigationPluginsButton active={state.activePlugins} all={state.plugins}
                                                 buttonMenuRef={buttonMenuRef}
                                                 selectPlugin={selectPlugin} deselectPlugin={deselectPlugin}
                                                 deselectAllPlugins={deselectAllPlugins} removePlugin={removePlugin}
                                                 setSearchActions={setSearchActions}
                                                 refreshPluginsState={refreshPluginsState}
                                                 capabilityFocusRequest={capabilityFocusRequest}
                                                 pluginFocusRequest={notificationPluginRequest}
                                                 onPluginFocusRequestConsumed={consumePluginManagementRequest}
                                                 onCapabilityFocusRequestConsumed={handleCapabilityFocusRequestConsumed}
                                                 pendingPluginScopeSuggestions={pendingPluginScopeSuggestions}
                                                 onPendingPluginScopeSuggestionResolved={clearPendingPluginScopeSuggestion}
                        />
                    </NavbarGroup>
                    <NavbarGroup align={Alignment.END}>
                        <InputGroup
                            data-testid="header-command-search"
                            className={styles["header-search-wrapper"]}
                            leftIcon={"search"} placeholder={"Search..."} inputClassName={styles["header-search"]}
                            aria-label={"Open command search"}
                            rightElement={<Tag variant="minimal" className={"bp6-monospace-text"}
                                               style={{fontSize: "0.6rem", background: "black"}}>{navigator.platform.toLowerCase().includes("mac") ? "Cmd+K" : "Ctrl+K"}</Tag>}
                            onClick={() => setShowCommandSearch(true)}
                            value=""
                            onKeyDown={() => setShowCommandSearch(true)}
                        />
                        <NavbarDivider/>
                        <div className={styles["notification-container"]}>
                            <Button className={styles["notification-button"]} variant="minimal" icon="notifications" aria-expanded={notificationsShow}
                                aria-label={`Open notifications (${unreadNotificationCount} unread)`}
                                title="Notifications" onClick={() => setNotificationsShow(true)}>
                                {unreadNotificationCount > 0 && <span className={styles["notification-badge"]} aria-hidden="true">{unreadNotificationCount > 99 ? '99+' : unreadNotificationCount}</span>}
                            </Button>
                            <Button variant="minimal" icon="layout" aria-label="Customize plugin shortcuts" title="Customize plugin shortcuts"
                                    onClick={() => setShowPluginShortcuts(true)}/>
                            <Button variant={"minimal"} icon={showRightSideBar ? "menu-open" : "menu-closed"}
                                    aria-label={showRightSideBar ? "Hide right sidebar" : "Show right sidebar"} title={showRightSideBar ? "Hide right sidebar" : "Show right sidebar"}
                                    onClick={() => {
                                        setShowRightSideBar(!showRightSideBar);
                                        localStorage.setItem("showRightSideBar", String(!showRightSideBar))
                                    }}/>
                        </div>
                    </NavbarGroup>
                </Navbar>
                {showRightSideBar && (
                    <SideBar
                        position={"right"}
                        menuItems={rightSidebarMenuItems}
                        click={handleSideBarItemsClick}
                        activeItemId={plugin}
                        topOffset={pluginContextBarHeight}
                    />
                )}
                <div style={{
                    marginLeft: (state.plugins.length > 0 ? "50px" : ""),
                    // The fixed sidebar overlays the workspace without resizing its iframe.
                    marginRight: "0",
                    marginTop: "0"
                }}>
                    <div className={styles["plugin-workspace"]} data-testid="fdo-plugin-workspace" data-pet-scope>
                        {state.activePlugins.length === 0 && (
                            <FdoPet className={styles["workspace-pet"]} label="FDO pet · Open AI chat"
                                    onClick={() => setShowAiChatDialog(true)}/>
                        )}
                        {state.activePlugins.map((activePlugin) => {
                            const pluginId = activePlugin.id;
                            const isSelected = pluginId === plugin;
                            return (
                                <PluginContainer
                                    key={`${pluginId}:${pluginRenderEpochs.get(pluginId) || 0}`}
                                    plugin={pluginId}
                                    pluginName={getPluginDisplayName(pluginId)}
                                    capabilities={Array.isArray(activePlugin.capabilities) ? activePlugin.capabilities : []}
                                    active={isSelected}
                                    onStageChange={isSelected ? setSelectedPluginLifecycleStage : undefined}
                                    onRequestCommandBar={() => setShowCommandSearch(true)}
                                    onCapabilityDenied={(payload) => {
                                const structuredMissingCapabilities = shouldUseStructuredMissingCapabilities({
                                    code: payload?.code,
                                    details: payload?.details || payload?.error || "",
                                }) && Array.isArray(payload?.extraDetails?.missingCapabilities)
                                    ? payload.extraDetails.missingCapabilities
                                    : [];
                                const resolvedPluginId = payload?.pluginId || pluginId;
                                const missingCapabilities = [...new Set([
                                    ...(Array.isArray(payload?.missingCapabilities) ? payload.missingCapabilities : []),
                                    ...structuredMissingCapabilities,
                                ].map((item) => toCanonicalCapabilityId(item))
                                    .filter((item) => typeof item === "string" && item.trim()))];
                                const parsedMissingCapabilityDiagnostics = Array.isArray(payload?.missingCapabilityDiagnostics)
                                    ? payload.missingCapabilityDiagnostics
                                    : parseMissingCapabilityDiagnosticsFromError(payload?.details || payload?.error || "");
                                const missingCapabilityDiagnostics = parsedMissingCapabilityDiagnostics.length > 0
                                    ? parsedMissingCapabilityDiagnostics
                                    : parseMissingCapabilityDiagnosticsFromError(
                                        structuredMissingCapabilities.length > 0
                                            ? `Missing required capabilities: ${structuredMissingCapabilities.join(", ")}.`
                                            : ""
                                    );
                                const details = String(payload?.details || payload?.error || "Capability denied.");
                                const extraDetails = payload?.extraDetails || null;
                                const detectedMissingProcessScopeIds = collectMissingProcessScopeIds({
                                    missingCapabilities,
                                    missingCapabilityDiagnostics,
                                    details,
                                    extraDetails,
                                });
                                if (detectedMissingProcessScopeIds.length > 0) {
                                    const suggestedScopeId = detectedMissingProcessScopeIds[0] || "";
                                    const commandPath = getRequestedCommandPathFromIssue({
                                        code: String(payload?.code || ""),
                                        details,
                                        extraDetails,
                                    });
                                    setPendingPluginScopeSuggestions((prev) => ({
                                        ...prev,
                                        [resolvedPluginId]: {
                                            scopeIds: detectedMissingProcessScopeIds,
                                            suggestedScope: suggestedScopeId ? {
                                                scopeId: suggestedScopeId,
                                                commandPath,
                                            } : null,
                                        },
                                    }));
                                }
                                setCapabilityDeniedNotice({
                                    open: true,
                                    pluginId: resolvedPluginId,
                                    missingCapabilities,
                                    missingCapabilityDiagnostics,
                                    details,
                                    code: String(payload?.code || ""),
                                    correlationId: String(payload?.correlationId || ""),
                                    extraDetails,
                                });
                                    }}
                                />
                            );
                        })}
                    </div>
                </div>
            <NotificationsPanel notificationsShow={notificationsShow} setNotificationsShow={setNotificationsShow} notifications={notifications} plugins={state.plugins} onAction={handleNotificationAction} focusRequest={notificationFocusRequest}/>
            <Dialog
                isOpen={capabilityDeniedNotice.open}
                onClose={() => setCapabilityDeniedNotice((prev) => ({...prev, open: false}))}
                title={privilegedIssuePresentation.title}
                canEscapeKeyClose={true}
                canOutsideClickClose={true}
            >
                <div className="bp6-dialog-body">
                    <p>
                        Plugin <code>{capabilityDeniedNotice.pluginId || "unknown"}</code>: {privilegedIssuePresentation.summary}
                    </p>
                    <p className="bp6-text-muted" style={{marginBottom: "8px"}}>
                        Fix: {privilegedIssuePresentation.remediation}
                    </p>
                    {deniedCapabilityItems.length > 0 ? (
                        <>
                            <p className="bp6-text-muted" style={{marginBottom: "8px"}}>
                                Missing capabilities:
                            </p>
                            <div style={{display: "flex", flexDirection: "column", gap: "8px", marginBottom: "12px"}}>
                                {deniedCapabilityItems.map(({id, label, description, remediation, action}) => (
                                    <div key={id}>
                                        <Tag intent="warning" variant="minimal">{label}</Tag>
                                        <div className="bp6-text-small bp6-text-muted" style={{marginTop: "4px"}}>
                                            {description}
                                        </div>
                                        <div className="bp6-text-small bp6-text-muted">
                                            Technical ID: <code>{id}</code>
                                        </div>
                                        {action ? (
                                            <div className="bp6-text-small bp6-text-muted">
                                                Required for: {action}
                                            </div>
                                        ) : null}
                                        {remediation ? (
                                            <div className="bp6-text-small bp6-text-muted">
                                                Fix: {remediation}
                                            </div>
                                        ) : null}
                                    </div>
                                ))}
                            </div>
                        </>
                    ) : null}
                    {missingProcessScopeIds.length > 0 ? (
                        <Card style={{marginTop: "10px", marginBottom: "10px", border: "1px solid #d4d5d7"}}>
                            <div className="bp6-text-small" style={{fontWeight: 600}}>
                                Required Plugin-Specific Process Scope Setup
                            </div>
                            <div className="bp6-text-small bp6-text-muted" style={{marginTop: "6px"}}>
                                1. Use <strong>Fix Process Access</strong> to open Manage Plugins for <code>{capabilityDeniedNotice.pluginId || "this plugin"}</code>.
                            </div>
                            <div className="bp6-text-small bp6-text-muted">
                                2. In Capabilities, keep broad grant <code>system.process.exec</code> enabled.
                            </div>
                            <div className="bp6-text-small bp6-text-muted">
                                3. In Plugin-Specific Process Scopes, add scope ID <code>{missingProcessScopeIds[0]}</code> (and any other listed below).
                            </div>
                            <div className="bp6-text-small bp6-text-muted">
                                4. In Allowed executable paths, include <code>{requestedCommandPath || "/absolute/path/to/tool"}</code>.
                            </div>
                            <div className="bp6-text-small bp6-text-muted">
                                5. Review cwd roots, argument policy, env keys, and timeout manually. When available, <strong>Allow This Directory</strong>, <strong>Allow This Argument</strong>, and <strong>Allow This Env Key</strong> apply plugin-specific overrides for the current scope.
                            </div>
                            <div className="bp6-text-small bp6-text-muted" style={{marginTop: "6px"}}>
                                Missing scopes: <code>{missingProcessScopeIds.join(", ")}</code>
                            </div>
                        </Card>
                    ) : null}
                    <DiagnosticFixTemplateBlock
                        code={capabilityDeniedNotice.code}
                        template={capabilityDeniedFixTemplate}
                        exactFix={capabilityDeniedExactFix}
                        onCopyExactFix={() => copyDiagnosticTextToClipboard({
                            text: capabilityDeniedExactFix,
                            successMessage: "Exact fix copied to clipboard.",
                            failureMessage: "Unable to copy exact fix to clipboard.",
                        })}
                    />
                    <div className="bp6-text-small bp6-text-muted">
                        {capabilityDeniedNotice.details}
                    </div>
                    {privilegedIssueDiagnostics.command ? (
                        <div className="bp6-text-small bp6-text-muted" style={{marginTop: "8px"}}>
                            Requested command: <code>{privilegedIssueDiagnostics.command.text || privilegedIssueDiagnostics.command.command}</code>
                            {privilegedIssueDiagnostics.command.cwd ? (
                                <>
                                    {" "}in <code>{privilegedIssueDiagnostics.command.cwd}</code>
                                </>
                            ) : null}
                        </div>
                    ) : null}
                    {privilegedIssueDiagnostics.command?.allowlistedExecutables?.length > 0 ? (
                        <div className="bp6-text-small bp6-text-muted" style={{marginTop: "4px"}}>
                            Allowlisted paths: <code>{privilegedIssueDiagnostics.command.allowlistedExecutables.join(", ")}</code>
                        </div>
                    ) : null}
                    {deniedProcessArgument ? (
                        <div className="bp6-text-small bp6-text-muted" style={{marginTop: "4px"}}>
                            Blocked argument: <code>{deniedProcessArgument}</code>
                            {deniedProcessArgumentExecutableName ? (
                                <> for executable <code>{deniedProcessArgumentExecutableName}</code></>
                            ) : null}
                        </div>
                    ) : null}
                    {deniedProcessArgumentPath ? (
                        <div className="bp6-text-small bp6-text-muted" style={{marginTop: "4px"}}>
                            Blocked path value: <code>{deniedProcessArgumentPath}</code>
                            {deniedProcessArgument ? (
                                <> from <code>{deniedProcessArgument}</code></>
                            ) : null}
                        </div>
                    ) : null}
                    {deniedProcessEnvKeys.length > 0 ? (
                        <div className="bp6-text-small bp6-text-muted" style={{marginTop: "4px"}}>
                            Blocked env key{deniedProcessEnvKeys.length > 1 ? "s" : ""}: <code>{deniedProcessEnvKeys.join(", ")}</code>
                        </div>
                    ) : null}
                    {privilegedIssueDiagnostics.workflow ? (
                        <div style={{marginTop: "12px"}}>
                            <Tag variant="minimal" intent="primary">Workflow</Tag>
                            <div className="bp6-text-small bp6-text-muted" style={{marginTop: "4px"}}>
                                ID: <code>{privilegedIssueDiagnostics.workflow.workflowId || "unknown"}</code>
                                {privilegedIssueDiagnostics.workflow.title ? (
                                    <> | Title: <code>{privilegedIssueDiagnostics.workflow.title}</code></>
                                ) : null}
                                {privilegedIssueDiagnostics.workflow.kind ? (
                                    <> | Kind: <code>{privilegedIssueDiagnostics.workflow.kind}</code></>
                                ) : null}
                                {privilegedIssueDiagnostics.workflow.scope ? (
                                    <> | Scope: <code>{privilegedIssueDiagnostics.workflow.scope}</code></>
                                ) : null}
                                {privilegedIssueDiagnostics.workflow.status ? (
                                    <> | Status: <code>{privilegedIssueDiagnostics.workflow.status}</code></>
                                ) : null}
                            </div>
                            {privilegedIssueDiagnostics.workflow.summary ? (
                                <div className="bp6-text-small bp6-text-muted">
                                    Steps: {privilegedIssueDiagnostics.workflow.summary.completedSteps || 0} completed, {privilegedIssueDiagnostics.workflow.summary.failedSteps || 0} failed, {privilegedIssueDiagnostics.workflow.summary.skippedSteps || 0} skipped, {privilegedIssueDiagnostics.workflow.summary.totalSteps || 0} total.
                                </div>
                            ) : null}
                        </div>
                    ) : null}
                    {privilegedIssueDiagnostics.steps.length > 0 ? (
                        <div style={{marginTop: "12px"}}>
                            <Tag variant="minimal" intent="danger">Step failures</Tag>
                            <div style={{display: "flex", flexDirection: "column", gap: "8px", marginTop: "8px"}}>
                                {privilegedIssueDiagnostics.steps.map((step) => (
                                    <div key={`${step.stepId}-${step.correlationId || step.command || step.title}`}>
                                        <div className="bp6-text-small">
                                            <strong>{step.title || step.stepId || "Step"}</strong>
                                            {step.stepId ? <> (<code>{step.stepId}</code>)</> : null}
                                            {step.status ? <> | status: <code>{step.status}</code></> : null}
                                            {step.code ? <> | code: <code>{step.code}</code></> : null}
                                        </div>
                                        {step.command ? (
                                            <div className="bp6-text-small bp6-text-muted">
                                                Command: <code>{step.command}</code>
                                                {step.cwd ? <> | cwd: <code>{step.cwd}</code></> : null}
                                            </div>
                                        ) : null}
                                        {step.exitCode !== null && step.exitCode !== undefined ? (
                                            <div className="bp6-text-small bp6-text-muted">
                                                Exit code: <code>{String(step.exitCode)}</code>
                                                {step.durationMs !== null ? <> | Duration: <code>{String(step.durationMs)}ms</code></> : null}
                                                {step.dryRun ? <> | Dry run</> : null}
                                            </div>
                                        ) : null}
                                        {step.error ? (
                                            <div className="bp6-text-small bp6-text-muted">{step.error}</div>
                                        ) : null}
                                        {step.correlationId ? (
                                            <div className="bp6-text-small bp6-text-muted">
                                                Step correlation ID: <code>{step.correlationId}</code>
                                            </div>
                                        ) : null}
                                    </div>
                                ))}
                            </div>
                        </div>
                    ) : null}
                    {capabilityDeniedNotice.correlationId ? (
                        <div className="bp6-text-small bp6-text-muted">
                            Correlation ID: <code>{capabilityDeniedNotice.correlationId}</code>
                        </div>
                    ) : null}
                </div>
                <div className="bp6-dialog-footer">
                    <div className="bp6-dialog-footer-actions">
                        <Button variant="minimal" onClick={handleCopyCapabilityDeniedDetails}>Copy Details</Button>
                        {capabilityDeniedExactFix ? (
                            <Button
                                variant="minimal"
                                icon="duplicate"
                                onClick={() => copyDiagnosticTextToClipboard({
                                    text: capabilityDeniedExactFix,
                                    successMessage: "Exact fix copied to clipboard.",
                                    failureMessage: "Unable to copy exact fix to clipboard.",
                                })}
                            >
                                Copy Exact Fix
                            </Button>
                        ) : null}
                        {capabilityDeniedMoreActions.length > 0 ? (
                            <Popover
                                content={(
                                    <Menu>
                                        {capabilityDeniedMoreActions.map((action) => (
                                            <MenuItem
                                                key={action.key}
                                                text={action.text}
                                                intent={action.intent}
                                                disabled={action.disabled}
                                                onClick={action.onClick}
                                            />
                                        ))}
                                    </Menu>
                                )}
                            >
                                <Button variant="minimal">More Actions</Button>
                            </Popover>
                        ) : null}
                        {capabilityDeniedPrimaryAction ? (
                            <Button
                                intent="primary"
                                onClick={capabilityDeniedPrimaryAction.onClick}
                                disabled={capabilityDeniedPrimaryAction.disabled === true}
                            >
                                {capabilityDeniedPrimaryAction.label}
                            </Button>
                        ) : (
                            <Button intent="primary" onClick={() => setCapabilityDeniedNotice((prev) => ({...prev, open: false}))}>Close</Button>
                        )}
                    </div>
                </div>
            </Dialog>
            <Dialog
                isOpen={runtimeValidationDialog.open}
                onClose={() => setRuntimeValidationDialog((prev) => ({...prev, open: false}))}
                title={`Plugin Doctor${runtimeValidationDialog.pluginId ? `: ${runtimeValidationDialog.pluginId}` : ""}`}
                canEscapeKeyClose={true}
                canOutsideClickClose={true}
            >
                <div className="bp6-dialog-body">
                    {runtimeValidationDialog.loading ? (
                        <p className="bp6-text-muted">Loading Plugin Doctor diagnostics...</p>
                    ) : null}
                    {!runtimeValidationDialog.loading && runtimeValidationDialog.error ? (
                        <p className="bp6-text-muted">{runtimeValidationDialog.error}</p>
                    ) : null}
                    {!runtimeValidationDialog.loading && !runtimeValidationDialog.error ? (
                        <>
                            <div style={{display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", flexWrap: "wrap", marginBottom: "10px"}}>
                                <div>
                                    <div className="bp6-heading" style={{fontSize: "0.95rem"}}>Plugin Doctor</div>
                                    <div className="bp6-text-small bp6-text-muted">
                                        Raw diagnostics still come from <code>__sdk.getDiagnostics</code>. Plugin Doctor is the normalized presentation model on top of that transport.
                                    </div>
                                </div>
                                <div style={{display: "flex", gap: "8px", flexWrap: "wrap"}}>
                                    <Tag intent={pluginHandshakeStatusIntent} size="large">
                                        Handshake: {pluginHandshakeStatusLabel}
                                    </Tag>
                                    <Tag intent={pluginDoctorStatusIntent} size="large">
                                        {pluginDoctorStatusLabel}
                                    </Tag>
                                </div>
                            </div>
                            <Card style={{border: "1px solid #eef0f2", background: "#fafbfc", marginBottom: "16px"}}>
                                <div className="bp6-text-small" style={{fontWeight: 600, marginBottom: "6px"}}>
                                    SDK handshake compatibility
                                </div>
                                <div className="bp6-text-small bp6-text-muted" style={{marginBottom: "10px"}}>
                                    {pluginHandshakeCompatibility?.summary || "No handshake diagnostics available."}
                                </div>
                                {pluginHandshake ? (
                                    <>
                                        <div className="bp6-text-small bp6-text-muted" style={{marginBottom: "8px"}}>
                                            SDK version: <code>{pluginHandshake.sdkVersion || "unknown"}</code>
                                            {" | "}
                                            API version: <code>{pluginHandshake.apiVersion || "unknown"}</code>
                                            {" | "}
                                            Capability schema: <code>{pluginHandshake.capabilitySchemaVersion || "unknown"}</code>
                                        </div>
                                        <div className="bp6-text-small bp6-text-muted" style={{marginBottom: pluginHandshakeFeatureFlags.length > 0 ? "8px" : 0}}>
                                            Contract version: <code>{pluginHandshake.contractVersion || "unknown"}</code>
                                        </div>
                                        {pluginHandshakeFeatureFlags.length > 0 ? (
                                            <div style={{display: "flex", flexWrap: "wrap", gap: "8px", marginBottom: "8px"}}>
                                                {pluginHandshakeFeatureFlags.map(([flag, enabled]) => (
                                                    <Tag key={flag} variant="minimal" intent={enabled ? "success" : "warning"}>
                                                        {flag}: {enabled ? "enabled" : "missing"}
                                                    </Tag>
                                                ))}
                                            </div>
                                        ) : (
                                            <div className="bp6-text-small bp6-text-muted" style={{marginBottom: "8px"}}>
                                                Feature flags: <code>none reported</code>
                                            </div>
                                        )}
                                    </>
                                ) : (
                                    <div className="bp6-text-small bp6-text-muted" style={{marginBottom: "8px"}}>
                                        Legacy SDK detected. This runtime did not report a handshake contract, so the host is running in degraded compatibility mode.
                                    </div>
                                )}
                                {pluginHandshakeFindings.length > 0 ? (
                                    <div style={{display: "flex", flexDirection: "column", gap: "8px"}}>
                                        {pluginHandshakeFindings.map((finding) => (
                                            <div
                                                key={`${finding.code}-${finding.message}`}
                                                style={{
                                                    border: "1px solid #eef0f2",
                                                    borderRadius: "6px",
                                                    padding: "10px",
                                                    background: "#ffffff",
                                                }}
                                            >
                                                <div className="bp6-text-small">
                                                    <strong>{finding.message}</strong>
                                                </div>
                                                {finding.remediation ? (
                                                    <div className="bp6-text-small bp6-text-muted" style={{marginTop: "6px"}}>
                                                        Fix: {finding.remediation}
                                                    </div>
                                                ) : null}
                                                {finding.details && Object.keys(finding.details).length > 0 ? (
                                                    <details style={{marginTop: "8px"}}>
                                                        <summary className="bp6-text-small bp6-text-muted">Details</summary>
                                                        <pre className="bp6-code-block" style={{marginTop: "8px", whiteSpace: "pre-wrap"}}>
                                                            {JSON.stringify(finding.details, null, 2)}
                                                        </pre>
                                                    </details>
                                                ) : null}
                                                {(() => {
                                                    const fixEntry = pluginHandshakeFixTemplatesByCode[String(finding?.code || "").trim()] || null;
                                                    if (!fixEntry) {
                                                        return null;
                                                    }
                                                    return (
                                                        <DiagnosticFixTemplateBlock
                                                            code={finding.code}
                                                            template={fixEntry.template}
                                                            exactFix={fixEntry.exactFix}
                                                            onCopyExactFix={() => copyDiagnosticTextToClipboard({
                                                                text: fixEntry.exactFix,
                                                                successMessage: "Exact fix copied to clipboard.",
                                                                failureMessage: "Unable to copy exact fix to clipboard.",
                                                            })}
                                                        />
                                                    );
                                                })()}
                                            </div>
                                        ))}
                                    </div>
                                ) : null}
                            </Card>
                            <PluginDoctorFailures events={runtimeValidationDialog.events}/>
                            {pluginDoctorPresentation.mode === "doctor" && pluginDoctorPanelModel ? (
                                <>
                                    <div className="bp6-text-small bp6-text-muted" style={{marginBottom: "10px"}}>
                                        {pluginDoctorPanelModel.summary}
                                    </div>
                                    {pluginDoctorPanelModel.blocking === true ? (
                                        <Card style={{border: "1px solid #f6d3d3", background: "#fff5f5", marginBottom: "12px"}}>
                                            <div className="bp6-text-small" style={{fontWeight: 600, color: "#a82a2a"}}>
                                                Blocking Plugin Doctor findings detected
                                            </div>
                                            <div className="bp6-text-small bp6-text-muted" style={{marginTop: "6px"}}>
                                                Host is running degraded compatibility behavior until blocking findings are remediated.
                                            </div>
                                        </Card>
                                    ) : null}
                                    <div style={{display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "12px"}}>
                                        <Tag variant="minimal" intent="danger">Errors: {String(pluginDoctorPanelModel.counts?.error || 0)}</Tag>
                                        <Tag variant="minimal" intent="warning">Warnings: {String(pluginDoctorPanelModel.counts?.warning || 0)}</Tag>
                                        <Tag variant="minimal" intent="primary">Info: {String(pluginDoctorPanelModel.counts?.info || 0)}</Tag>
                                    </div>
                                    <div style={{display: "flex", gap: "16px", flexWrap: "wrap", marginBottom: "12px"}}>
                                        <Switch
                                            checked={runtimeValidationDialog.doctorOptions?.includeInfo !== false}
                                            label="Show info findings"
                                            onChange={() => togglePluginDoctorOption("includeInfo")}
                                        />
                                        <Switch
                                            checked={runtimeValidationDialog.doctorOptions?.includeNotificationFindings !== false}
                                            label="Show notification findings"
                                            onChange={() => togglePluginDoctorOption("includeNotificationFindings")}
                                        />
                                    </div>
                                    {Array.isArray(pluginDoctorPanelModel.prioritizedFindings) && pluginDoctorPanelModel.prioritizedFindings.length > 0 ? (
                                        <div style={{display: "flex", flexDirection: "column", gap: "8px", marginBottom: "12px"}}>
                                            <div className="bp6-text-small" style={{fontWeight: 600}}>
                                                Prioritized findings
                                            </div>
                                            {pluginDoctorPanelModel.prioritizedFindings.map((finding) => (
                                                <Card key={`prioritized-${finding.code}-${finding.message}`} style={{border: "1px solid #eef0f2", background: "#ffffff"}}>
                                                    <div className="bp6-text-small">
                                                        <strong>{finding.message}</strong>
                                                    </div>
                                                    {finding.remediation ? (
                                                        <div className="bp6-text-small bp6-text-muted" style={{marginTop: "6px"}}>
                                                            Fix: {finding.remediation}
                                                        </div>
                                                    ) : null}
                                                    {finding.exactFix ? (
                                                        <div style={{marginTop: "8px"}}>
                                                            <Button
                                                                size="small"
                                                                variant="minimal"
                                                                icon="duplicate"
                                                                onClick={() => copyDiagnosticTextToClipboard({
                                                                    text: String(finding.exactFix || ""),
                                                                    successMessage: "Exact fix copied to clipboard.",
                                                                    failureMessage: "Unable to copy exact fix to clipboard.",
                                                                })}
                                                            >
                                                                Copy exact fix
                                                            </Button>
                                                        </div>
                                                    ) : null}
                                                    {finding.details && Object.keys(finding.details).length > 0 ? (
                                                        <details style={{marginTop: "8px"}}>
                                                            <summary className="bp6-text-small bp6-text-muted">Details</summary>
                                                            <pre className="bp6-code-block" style={{marginTop: "8px", whiteSpace: "pre-wrap"}}>
                                                                {JSON.stringify(finding.details, null, 2)}
                                                            </pre>
                                                        </details>
                                                    ) : null}
                                                    {(() => {
                                                        if (finding.exactFix) {
                                                            return null;
                                                        }
                                                        const fixEntry = pluginDoctorFixTemplatesByCode[String(finding?.code || "").trim()] || null;
                                                        if (!fixEntry) {
                                                            return null;
                                                        }
                                                        return (
                                                            <DiagnosticFixTemplateBlock
                                                                code={finding.code}
                                                                template={fixEntry.template}
                                                                exactFix={fixEntry.exactFix}
                                                                onCopyExactFix={() => copyDiagnosticTextToClipboard({
                                                                    text: fixEntry.exactFix,
                                                                    successMessage: "Exact fix copied to clipboard.",
                                                                    failureMessage: "Unable to copy exact fix to clipboard.",
                                                                })}
                                                            />
                                                        );
                                                    })()}
                                                </Card>
                                            ))}
                                        </div>
                                    ) : null}
                                    {Array.isArray(pluginDoctorPanelModel.sections) && pluginDoctorPanelModel.sections.length > 0 ? (
                                        <div style={{display: "flex", flexDirection: "column", gap: "12px", marginBottom: "16px"}}>
                                            {pluginDoctorPanelModel.sections.map((section) => {
                                                const findings = Array.isArray(section?.findings) ? section.findings : [];
                                                if (findings.length === 0) {
                                                    return null;
                                                }
                                                return (
                                                    <div key={String(section?.category || section?.title || "section")}>
                                                        <div className="bp6-text-small" style={{fontWeight: 600, marginBottom: "6px"}}>
                                                            <Tag variant="minimal">
                                                                {section?.title || section?.category || "Section"}
                                                            </Tag>
                                                            {" "}
                                                            {String(section?.counts?.total || findings.length)}
                                                        </div>
                                                        <div style={{display: "flex", flexDirection: "column", gap: "8px"}}>
                                                            {findings.map((finding) => (
                                                                <Card key={`${section?.category || "section"}-${finding.code}-${finding.message}`} style={{border: "1px solid #eef0f2", background: "#fafbfc"}}>
                                                                    <div className="bp6-text-small">
                                                                        <strong>{finding.message}</strong>
                                                                    </div>
                                                                    {finding.remediation ? (
                                                                        <div className="bp6-text-small bp6-text-muted" style={{marginTop: "6px"}}>
                                                                            Fix: {finding.remediation}
                                                                        </div>
                                                                    ) : null}
                                                                    {finding.exactFix ? (
                                                                        <div style={{marginTop: "8px"}}>
                                                                            <Button
                                                                                size="small"
                                                                                variant="minimal"
                                                                                icon="duplicate"
                                                                                onClick={() => copyDiagnosticTextToClipboard({
                                                                                    text: String(finding.exactFix || ""),
                                                                                    successMessage: "Exact fix copied to clipboard.",
                                                                                    failureMessage: "Unable to copy exact fix to clipboard.",
                                                                                })}
                                                                            >
                                                                                Copy exact fix
                                                                            </Button>
                                                                        </div>
                                                                    ) : null}
                                                                    {finding.details && Object.keys(finding.details).length > 0 ? (
                                                                        <details style={{marginTop: "8px"}}>
                                                                            <summary className="bp6-text-small bp6-text-muted">Details</summary>
                                                                            <pre className="bp6-code-block" style={{marginTop: "8px", whiteSpace: "pre-wrap"}}>
                                                                                {JSON.stringify(finding.details, null, 2)}
                                                                            </pre>
                                                                        </details>
                                                                    ) : null}
                                                                    {(() => {
                                                                        if (finding.exactFix) {
                                                                            return null;
                                                                        }
                                                                        const fixEntry = pluginDoctorSectionFixTemplatesByCode[String(finding?.code || "").trim()] || null;
                                                                        if (!fixEntry) {
                                                                            return null;
                                                                        }
                                                                        return (
                                                                            <DiagnosticFixTemplateBlock
                                                                                code={finding.code}
                                                                                template={fixEntry.template}
                                                                                exactFix={fixEntry.exactFix}
                                                                                onCopyExactFix={() => copyDiagnosticTextToClipboard({
                                                                                    text: fixEntry.exactFix,
                                                                                    successMessage: "Exact fix copied to clipboard.",
                                                                                    failureMessage: "Unable to copy exact fix to clipboard.",
                                                                                })}
                                                                            />
                                                                        );
                                                                    })()}
                                                                </Card>
                                                            ))}
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    ) : (
                                        <p className="bp6-text-muted">No Plugin Doctor sections were returned for the selected options.</p>
                                    )}
                                </>
                            ) : (
                                <>
                                    <p className="bp6-text-small bp6-text-muted" style={{marginBottom: "10px"}}>
                                        {doctorNormalizationPending
                                            ? "Preparing Plugin Doctor from raw SDK diagnostics…"
                                            : "Plugin Doctor normalization is unavailable. Showing raw SDK diagnostics."}
                                    </p>
                                    {runtimeValidationDialog.diagnostics ? (
                                        <pre className="bp6-code-block" style={{whiteSpace: "pre-wrap", marginBottom: "16px"}}>
                                            {JSON.stringify(runtimeValidationDialog.diagnostics, null, 2)}
                                        </pre>
                                    ) : (
                                        <p className="bp6-text-muted">No raw diagnostics returned from the plugin runtime.</p>
                                    )}
                                </>
                            )}
                            {runtimeValidationDialog.diagnostics?.resources && (
                                <section aria-label="Plugin resource usage" style={{marginBottom: "16px"}}>
                                    <h4>Resource usage</h4>
                                    <p className="bp6-text-small">
                                        Open file descriptors: <strong>{runtimeValidationDialog.diagnostics.resources.fileDescriptors?.count ?? "Unavailable"}</strong>
                                        {" | "}Change since first sample: <strong>{runtimeValidationDialog.diagnostics.resources.fileDescriptors?.deltaSinceStart ?? "Unavailable"}</strong>
                                        {" | "}Pending storage writes: <strong>{runtimeValidationDialog.diagnostics.resources.storage?.pendingWrites ?? "Unavailable"}</strong>
                                        {" | "}Failed storage writes: <strong>{runtimeValidationDialog.diagnostics.resources.storage?.writeFailures ?? "Unavailable"}</strong>
                                    </p>
                                    {runtimeValidationDialog.diagnostics.resources.logging?.stderrFallbacks > 0 && (
                                        <p className="bp6-text-small">File logging is unavailable. Logs are being sent to runtime output until the plugin restarts.</p>
                                    )}
                                    <p className="bp6-text-small bp6-text-muted">Measured when diagnostics are refreshed. Descriptor counts include files, sockets and pipes; inspection is unavailable on some platforms.</p>
                                </section>
                            )}
                            <div className="bp6-text-small bp6-text-muted" style={{marginBottom: "10px"}}>
                                Privileged runtime evidence below comes from host audit events. Failures there are not automatically capability-denial issues.
                            </div>
                            <div className="bp6-text-small bp6-text-muted" style={{marginBottom: "10px"}}>
                                Audit events: <code>{String(runtimeValidationSummary?.totalEvents || 0)}</code>
                                {" | "}
                                Failures: <code>{String(runtimeValidationSummary?.failureCount || 0)}</code>
                                {" | "}
                                Last failure code: <code>{runtimeValidationSummary?.latestFailureCode || "none"}</code>
                            </div>
                            <p className="bp6-text-small bp6-text-muted" style={{marginBottom: "10px"}}>
                                Note: runtime validation history may reset when plugin runtime restarts (for example after reload, redeploy, or capability updates).
                            </p>
                            {runtimeValidationScenarios.length === 0 ? (
                                <p className="bp6-text-muted">
                                    No privileged runtime evidence recorded yet. Trigger a privileged action (process/workflow/clipboard) and reopen this view.
                                </p>
                            ) : (
                                <div style={{display: "flex", flexDirection: "column", gap: "12px"}}>
                                    {runtimeValidationScenarios.map((scenario) => (
                                        <div key={scenario.label} style={{border: "1px solid #eef0f2", borderRadius: "6px", padding: "10px", background: "#fafbfc"}}>
                                            <div className="bp6-text-small">
                                                <strong>{scenario.label}</strong> | occurrences: <code>{String(scenario.count)}</code>
                                            </div>
                                            <div className="bp6-text-small bp6-text-muted">
                                                Latest action: <code>{scenario.latest.action || "unknown"}</code>
                                                {scenario.latest.timestamp ? <> | Last seen: <code>{scenario.latest.timestamp}</code></> : null}
                                                {typeof scenario.latest.success === "boolean" ? <> | Latest outcome: <code>{scenario.latest.success ? "success" : "failure"}</code></> : null}
                                            </div>
                                            {scenario.scopes.length > 0 ? (
                                                <div className="bp6-text-small bp6-text-muted">
                                                    Scopes: <code>{scenario.scopes.join(", ")}</code>
                                                </div>
                                            ) : null}
                                            {scenario.workflows.length > 0 ? (
                                                <div className="bp6-text-small bp6-text-muted">
                                                    Workflows: <code>{scenario.workflows.join(", ")}</code>
                                                </div>
                                            ) : null}
                                            {scenario.codes.length > 0 ? (
                                                <div className="bp6-text-small bp6-text-muted">
                                                    Error codes: <code>{scenario.codes.join(", ")}</code>
                                                </div>
                                            ) : null}
                                        </div>
                                    ))}
                                </div>
                            )}
                        </>
                    ) : null}
                </div>
                <div className="bp6-dialog-footer">
                    <div className="bp6-dialog-footer-actions">
                        <Button intent="primary" onClick={() => setRuntimeValidationDialog((prev) => ({...prev, open: false}))}>Close</Button>
                    </div>
                </div>
            </Dialog>
            <Dialog
                isOpen={privilegedAuditDialog.open}
                onClose={() => setPrivilegedAuditDialog((prev) => ({...prev, open: false}))}
                title={`Privileged Audit Trail${privilegedAuditDialog.pluginId ? `: ${privilegedAuditDialog.pluginId}` : ""}`}
                canEscapeKeyClose={true}
                canOutsideClickClose={true}
            >
                <div className="bp6-dialog-body">
                    {privilegedAuditDialog.loading ? (
                        <p className="bp6-text-muted">Loading privileged audit events...</p>
                    ) : null}
                    {!privilegedAuditDialog.loading && privilegedAuditDialog.error ? (
                        <p className="bp6-text-muted">{privilegedAuditDialog.error}</p>
                    ) : null}
                    {!privilegedAuditDialog.loading && !privilegedAuditDialog.error && privilegedAuditDialog.events.length === 0 ? (
                        <p className="bp6-text-muted">No privileged audit events recorded for this plugin yet.</p>
                    ) : null}
                    {!privilegedAuditDialog.loading && privilegedWorkflowContracts.length > 0 ? (
                        <div style={{marginBottom: "16px"}}>
                            <Tag variant="minimal" intent="primary">Workflow Contracts</Tag>
                            <div style={{display: "flex", flexDirection: "column", gap: "12px", marginTop: "8px"}}>
                                {privilegedWorkflowContracts.map((workflow) => (
                                    <div key={workflow.workflowId} style={{border: "1px solid #eef0f2", borderRadius: "6px", padding: "10px", background: "#fafbfc"}}>
                                        <div className="bp6-text-small">
                                            <strong>{workflow.title || workflow.workflowId}</strong>
                                            {workflow.scope ? <> | scope: <code>{workflow.scope}</code></> : null}
                                            {workflow.kind ? <> | kind: <code>{workflow.kind}</code></> : null}
                                            {workflow.status ? <> | status: <code>{workflow.status}</code></> : null}
                                            {workflow.approval ? <> | approval: <code>{workflow.approval}</code></> : null}
                                        </div>
                                        <div className="bp6-text-small bp6-text-muted">
                                            Workflow ID: <code>{workflow.workflowId}</code>
                                            {workflow.startedAt ? <> | Started: <code>{workflow.startedAt}</code></> : null}
                                            {workflow.lastUpdatedAt ? <> | Updated: <code>{workflow.lastUpdatedAt}</code></> : null}
                                        </div>
                                        <div className="bp6-text-small bp6-text-muted">
                                            Steps: <code>{String(workflow.completedStepCount)}</code> completed, <code>{String(workflow.failedStepCount)}</code> failed, <code>{String(workflow.steps.length)}</code> total
                                        </div>
                                        {workflow.steps.length > 0 ? (
                                            <div style={{display: "flex", flexDirection: "column", gap: "6px", marginTop: "8px"}}>
                                                {workflow.steps.map((step) => (
                                                    <div key={`${workflow.workflowId}-${step.stepId || step.stepTitle || "step"}`} className="bp6-text-small bp6-text-muted">
                                                        <strong>{step.stepTitle || step.stepId || "Step"}</strong>
                                                        {step.stepId ? <> (<code>{step.stepId}</code>)</> : null}
                                                        {step.stepStatus ? <> | status: <code>{step.stepStatus}</code></> : null}
                                                        {step.stepCorrelationId ? <> | correlation: <code>{step.stepCorrelationId}</code></> : null}
                                                        {step.error?.code ? <> | code: <code>{step.error.code}</code></> : null}
                                                        {step.error?.message ? <> | {step.error.message}</> : null}
                                                    </div>
                                                ))}
                                            </div>
                                        ) : null}
                                    </div>
                                ))}
                            </div>
                        </div>
                    ) : null}
                    {!privilegedAuditDialog.loading && privilegedAuditDialog.events.length > 0 ? (
                        <div style={{display: "flex", flexDirection: "column", gap: "12px"}}>
                            <Tag variant="minimal">Audit Events</Tag>
                            {privilegedAuditDialog.events.map((event, index) => (
                                <div key={`${event.timestamp || "ts"}-${event.correlationId || "corr"}-${index}`}>
                                    <div className="bp6-text-small">
                                        <strong>{event.action || "unknown action"}</strong>
                                        {event.scope ? <> | scope: <code>{event.scope}</code></> : null}
                                        {typeof event.success === "boolean" ? <> | outcome: <code>{event.success ? "success" : "failure"}</code></> : null}
                                        {event.confirmationDecision ? <> | approval: <code>{event.confirmationDecision}</code></> : null}
                                    </div>
                                    <div className="bp6-text-small bp6-text-muted">
                                        Timestamp: <code>{event.timestamp || "unknown"}</code>
                                        {event.correlationId ? <> | Correlation ID: <code>{event.correlationId}</code></> : null}
                                    </div>
                                    {event.workflowId ? (
                                        <div className="bp6-text-small bp6-text-muted">
                                            Workflow: <code>{event.workflowId}</code>
                                            {event.workflowTitle ? <> | Title: <code>{event.workflowTitle}</code></> : null}
                                            {event.workflowKind ? <> | Kind: <code>{event.workflowKind}</code></> : null}
                                            {event.workflowStatus ? <> | Status: <code>{event.workflowStatus}</code></> : null}
                                        </div>
                                    ) : null}
                                    {event.stepId || event.stepTitle ? (
                                        <div className="bp6-text-small bp6-text-muted">
                                            Step: <code>{event.stepId || "unknown"}</code>
                                            {event.stepTitle ? <> | Title: <code>{event.stepTitle}</code></> : null}
                                            {event.stepStatus ? <> | Status: <code>{event.stepStatus}</code></> : null}
                                            {event.stepCorrelationId ? <> | Step correlation ID: <code>{event.stepCorrelationId}</code></> : null}
                                        </div>
                                    ) : null}
                                    {event.command ? (
                                        <div className="bp6-text-small bp6-text-muted">
                                            Command: <code>{[event.command, ...(Array.isArray(event.args) ? event.args : [])].join(" ").trim()}</code>
                                            {event.cwd ? <> | cwd: <code>{event.cwd}</code></> : null}
                                        </div>
                                    ) : null}
                                    {event.error?.code || event.error?.message ? (
                                        <div className="bp6-text-small bp6-text-muted">
                                            Error: <code>{event.error?.code || "unknown"}</code>
                                            {event.error?.message ? <> | {event.error.message}</> : null}
                                        </div>
                                    ) : null}
                                </div>
                            ))}
                        </div>
                    ) : null}
                </div>
                <div className="bp6-dialog-footer">
                    <div className="bp6-dialog-footer-actions">
                        <Button intent="primary" onClick={() => setPrivilegedAuditDialog((prev) => ({...prev, open: false}))}>Close</Button>
                    </div>
                </div>
            </Dialog>
            <Suspense fallback={null}>
                <SettingsDialog setShowSettingsDialog={setShowSettingsDialog} showSettingsDialog={showSettingsDialog} navigationRequest={settingsNavigation}/>
                <AiChatDialog setShowAiChatDialog={setShowAiChatDialog} showAiChatDialog={showAiChatDialog} />
            </Suspense>
        </div>
    </HotkeysTarget>
    );
}
