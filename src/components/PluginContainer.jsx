import {failureNotification, publishNotification, pluginDisplayName} from '../utils/desktop/notificationContent';
import {subscribePluginEvent} from '../utils/plugins/runtime/subscribePluginEvent';
import {loadPluginHostDocument} from './plugin/utils/loadPluginHostDocument';
import {samePluginRenderContent} from './plugin/utils/pluginRenderContent';
import {reportPluginUiLifecycle} from '../utils/plugins/runtime/pluginUiLifecycle';
import React, {useEffect, useMemo, useRef, useState} from "react";
import PropTypes from "prop-types";
import {Button, Spinner} from "@blueprintjs/core";
import {pluginTrace} from "../utils/plugins/runtime/pluginTrace";
import {AppToaster} from "./AppToaster.jsx";
import {parseMissingCapabilityDiagnosticsFromError} from "../utils/presentation/parseMissingCapabilitiesFromError";
import {
    isAllowedPluginExternalUrl,
    isValidPluginUiRequestMessage,
    normalizePluginRenderPayload,
} from "./plugin/utils/pluginRenderSecurity";

function injectPluginCapabilityMetadata(html, capabilities = []) {
    if (typeof html !== "string" || !html) {
        return "";
    }

    const serializedCapabilities = JSON.stringify(
        (Array.isArray(capabilities) ? capabilities : [])
            .filter((value) => typeof value === "string" && value.trim())
            .map((value) => value.trim())
    );
    const metaTag = `<meta name="fdo-plugin-capabilities" content=${JSON.stringify(serializedCapabilities)} />`;

    if (html.includes('name="fdo-plugin-capabilities"')) {
        return html.replace(
            /<meta\s+name="fdo-plugin-capabilities"\s+content=(?:"[^"]*"|'[^']*')\s*\/?>/i,
            metaTag
        );
    }

    if (html.includes("</head>")) {
        return html.replace("</head>", `    ${metaTag}\n</head>`);
    }

    return `${metaTag}\n${html}`;
}

function toSerializedStringSegment(value, fallback = "") {
    if (typeof value === "string") {
        try {
            const parsed = JSON.parse(value);
            if (typeof parsed === "string") {
                return value;
            }
        } catch (_) {
            // Raw string, not JSON.
        }
        return JSON.stringify(value);
    }

    if (value == null) {
        return JSON.stringify(fallback);
    }

    return JSON.stringify(String(value));
}

function normalizeIncomingRenderContent(rawContent) {
    if (rawContent && typeof rawContent === "object") {
        if (typeof rawContent.render === "string") {
            return {
                render: toSerializedStringSegment(rawContent.render),
                onLoad: toSerializedStringSegment(rawContent.onLoad, "() => {}"),
            };
        }

        if (typeof rawContent.html === "string") {
            return {
                render: JSON.stringify(rawContent.html),
                onLoad: toSerializedStringSegment(rawContent.onLoad, "() => {}"),
            };
        }
    }

    if (typeof rawContent === "string") {
        try {
            const parsed = JSON.parse(rawContent);
            if (parsed && typeof parsed === "object" && typeof parsed.render === "string") {
                return {
                    render: toSerializedStringSegment(parsed.render),
                    onLoad: toSerializedStringSegment(parsed.onLoad, "() => {}"),
                };
            }
            if (typeof parsed === "string") {
                return {
                    render: JSON.stringify(parsed),
                    onLoad: JSON.stringify("() => {}"),
                };
            }
        } catch (_) {
            return {
                render: JSON.stringify(rawContent),
                onLoad: JSON.stringify("() => {}"),
            };
        }
    }

    return null;
}

function emitIframeMetric(metric, plugin, extra = {}) {
    try {
        window.__FDO_PLUGIN_METRICS__ = window.__FDO_PLUGIN_METRICS__ || [];
        window.__FDO_PLUGIN_METRICS__.push({
            metric,
            plugin,
            ts: Date.now(),
            ...extra,
        });
        if (window.__FDO_PLUGIN_METRICS__.length > 1000) {
            window.__FDO_PLUGIN_METRICS__.shift();
        }
    } catch (_) {
        // Best-effort metrics only.
    }
}

function isPrivilegedFailureCode(code = "") {
    const normalized = String(code || "").trim().toUpperCase();
    if (!normalized) return false;
    if (normalized === "CAPABILITY_DENIED") return true;
    if (normalized === "CANCELLED") return true;
    if (normalized === "CONFIRMATION_DENIED") return true;
    if (normalized.startsWith("SCOPE_")) return true;
    if (normalized === "STEP_SCOPE_VIOLATION") return true;
    return normalized.endsWith("_POLICY_DENIED");

}

function shouldSurfacePluginBackendFailure(code = "") {
    const normalized = String(code || "").trim().toUpperCase();
    return normalized === "PLUGIN_BACKEND_EMPTY_RESPONSE"
        || normalized === "PLUGIN_BACKEND_HANDLER_NOT_REGISTERED"
        || normalized === "PLUGIN_BACKEND_SESSION_EXPIRED"
        || normalized === "PLUGIN_BACKEND_QUEUE_TIMEOUT"
        || normalized === "PLUGIN_BACKEND_UNAVAILABLE"
        || normalized === "PLUGIN_BACKEND_TIMEOUT";
}

function getHandshakeCompatibilityMessage(compatibility = null) {
    if (!compatibility || compatibility.status !== "incompatible") {
        return "";
    }
    const findings = Array.isArray(compatibility.findings) ? compatibility.findings : [];
    const apiMismatchFinding = findings.find((finding) => String(finding?.code || "").trim() === "HANDSHAKE_API_INCOMPATIBLE");
    return String(
        apiMismatchFinding?.message
        || compatibility.summary
        || "Plugin SDK handshake is incompatible with the current host."
    ).trim();
}

export const PluginContainer = ({
    plugin,
    capabilities,
    pluginName,
    active = true,
    onStageChange,
    onCapabilityDenied,
    onRequestCommandBar,
}) => {
    const iframeRef = useRef(null);
    const onCapabilityDeniedRef = useRef(onCapabilityDenied);
    const onRequestCommandBarRef = useRef(onRequestCommandBar);
    const contentRef = useRef("");
    const requestedInitRef = useRef(false);
    const lastPostedRenderSignatureRef = useRef(null);
    const lastIncomingRenderSignatureRef = useRef(null);
    const lastIncomingRenderAtRef = useRef(0);
    const lastCapabilityDeniedDigestRef = useRef("");
    const helloRecoveryAttemptsRef = useRef(0);
    const layoutRecoveryAttemptsRef = useRef(0);
    const viewStartedRef = useRef(false);
    const documentIdRef = useRef(null);
    const retiredDocumentIdsRef = useRef(new Set());
    const awaitingHelloRef = useRef(true);
    const previousDocumentKeyRef = useRef(null);
    const [pendingContent, setPendingContent] = useState(null);
    const pendingContentRef = useRef(null);
    const dismissedContentRef = useRef(null);

    const [hostDocument, setHostDocument] = useState(null);
    const [hostError, setHostError] = useState("");
    const uiIncidentRef = useRef(false);
    useEffect(() => {
        if (!hostError) return;
        uiIncidentRef.current = true;
        publishNotification(failureNotification({source: 'plugins', groupKey: `plugin-ui:${plugin}`,
            title: `${pluginName || pluginDisplayName({id: plugin})}: interface could not open`,
            message: 'The plugin interface could not be displayed. Try reloading it. If it still fails, review its logs or contact its maintainer.',
            error: hostError, details: `Plugin ID: ${plugin}`,
            actions: [{kind: 'manage-plugin', pluginId: plugin}, {kind: 'open-plugin-logs', pluginId: plugin}]}));
    }, [hostError, plugin, pluginName]);
    const [debugStage, setDebugStage] = useState("mounting");
    const [renderAttempt, setRenderAttempt] = useState(0);
    const [showRecovery, setShowRecovery] = useState(false);
    const [pluginCanRender, setPluginCanRender] = useState(false);
    const [content, setContent] = useState(null);
    const [iframeLoaded, setIframeLoaded] = useState(false);
    const [iframeHello, setIframeHello] = useState(false);
    const [iframeDocumentVersion, setIframeDocumentVersion] = useState(0);
    const [iframeLayoutReady, setIframeLayoutReady] = useState(false);
    const [iframeMounted, setIframeMounted] = useState(false);
    // Runtime polling can supply a new array with the same permissions.
    // Only a change to the permission set should reset the frame.
    const capabilitiesKey = JSON.stringify([...new Set(
        (Array.isArray(capabilities) ? capabilities : [])
            .filter((value) => typeof value === "string" && value.trim())
            .map((value) => value.trim())
    )].sort());
    const hostDocumentKey = JSON.stringify([plugin, capabilitiesKey, renderAttempt]);
    const currentHostDocument = hostDocument?.key === hostDocumentKey ? hostDocument.html : "";
    const normalizedCapabilities = useMemo(() => JSON.parse(capabilitiesKey), [capabilitiesKey]);

    const showPluginStageDebug = (
        localStorage.getItem("fdo:plugin-stage-debug-ui") === "1"
        && (window.__E2E__ === true || localStorage.getItem("fdo:plugin-stage-debug-ui-force") === "1")
    );
    const iframeSandbox = window.__E2E__ === true
        ? "allow-scripts allow-same-origin"
        : "allow-scripts";
    const iframeReady = iframeHello && iframeLayoutReady;

    const stageToken = useMemo(() => String(debugStage || "").split(":")[0], [debugStage]);
    const statusLabelByStage = {
        mounting: "Preparing plugin host",
        "host-document-loaded": "Loading plugin frame",
        "iframe-loaded": "Starting plugin frame",
        "iframe-ready": "Connecting plugin runtime",
        "waiting-runtime-status": "Checking plugin runtime",
        "requesting-plugin-init": "Initializing plugin",
        "plugin-inited": "Preparing plugin UI",
        "requesting-plugin-render": "Rendering plugin UI",
        "plugin-render-received": "Rendering plugin UI",
        "posting-render": "Finalizing plugin UI",
    };
    const userStatusLabel = hostError
        ? "Plugin UI failed to load"
        : (statusLabelByStage[stageToken] || "Loading plugin UI");

    const handleRetry = () => {
        reportPluginUiLifecycle(plugin, 'frame-reload', 'manual_retry', renderAttempt);
        helloRecoveryAttemptsRef.current = 0;
        layoutRecoveryAttemptsRef.current = 0;
        setShowRecovery(false);
        setHostError("");
        setDebugStage("retrying-plugin-render");
        setRenderAttempt((prev) => prev + 1);
    };

    const applyPendingContent = () => {
        if (!pendingContent) return;
        reportPluginUiLifecycle(plugin, 'render-replaced', 'user_opened_update', renderAttempt);
        setContent(pendingContent);
        contentRef.current = pendingContent;
        pendingContentRef.current = null;
        dismissedContentRef.current = null;
        setPendingContent(null);
    };

    const reportCapabilityDenied = ({
        details = "",
        code = "",
        correlationId = "",
        missingCapabilityDiagnostics = [],
        extraDetails = null,
    } = {}) => {
        const normalizedDetails = String(details || "").trim();
        const diagnostics = Array.isArray(missingCapabilityDiagnostics) && missingCapabilityDiagnostics.length > 0
            ? missingCapabilityDiagnostics
            : parseMissingCapabilityDiagnosticsFromError(normalizedDetails);
        const missingCapabilities = diagnostics.map((item) => item.capability).filter(Boolean);
        const privilegedFailure = (
            isPrivilegedFailureCode(code)
            || missingCapabilities.length > 0
        );
        if (!privilegedFailure) {
            return false;
        }
        const digest = [
            String(code || "").trim(),
            String(correlationId || "").trim(),
            missingCapabilities.join(","),
            normalizedDetails.slice(0, 300),
            String(extraDetails?.scope || "").trim(),
            String(extraDetails?.command || "").trim(),
        ].join(":");
        if (digest === lastCapabilityDeniedDigestRef.current) {
            return true;
        }
        lastCapabilityDeniedDigestRef.current = digest;
        onCapabilityDeniedRef.current?.({
            pluginId: plugin,
            missingCapabilities,
            missingCapabilityDiagnostics: diagnostics,
            details: normalizedDetails || "Capability denied.",
            code: String(code || "").trim(),
            correlationId: String(correlationId || "").trim(),
            extraDetails,
        });
        return true;
    };

    const reportCapabilityDeniedFromText = (detailsText = "", code = "", extraDetails = null, correlationId = "") => {
        return reportCapabilityDenied({
            details: detailsText,
            code,
            correlationId,
            extraDetails,
        });
    };

    const reportCapabilityDeniedFromAudit = (event = {}) => {
        const errorCode = String(event?.error?.code || "").trim();
        const errorMessage = String(event?.error?.message || event?.error || "").trim();
        const workflowId = String(event?.workflowId || "").trim();
        const extraDetails = workflowId
            ? {
                workflowId,
                kind: String(event?.workflowKind || "").trim(),
                scope: String(event?.scope || "").trim(),
                title: String(event?.workflowTitle || "").trim(),
                status: String(event?.workflowStatus || "").trim(),
                command: String(event?.command || "").trim(),
                args: Array.isArray(event?.args) ? event.args : [],
                cwd: String(event?.cwd || "").trim(),
            }
            : {
                scope: String(event?.scope || "").trim(),
                command: String(event?.command || "").trim(),
                args: Array.isArray(event?.args) ? event.args : [],
                cwd: String(event?.cwd || "").trim(),
            };
        return reportCapabilityDenied({
            details: errorMessage,
            code: errorCode,
            correlationId: String(event?.correlationId || "").trim(),
            extraDetails,
        });
    };

    useEffect(() => {
        const api=window.electron?.credentialSettings;
        if(!plugin||!api?.terminalView)return;
        const leaseId=crypto.randomUUID();
        const renew=()=>{void api.terminalView(plugin,leaseId,true).catch(()=>{});};renew();
        const timer=setInterval(renew,10000);
        return ()=>{clearInterval(timer);void api.terminalView(plugin,leaseId,false).catch(()=>{});};
    },[plugin,renderAttempt]);

    useEffect(() => {
        onCapabilityDeniedRef.current = onCapabilityDenied;
    }, [onCapabilityDenied]);

    useEffect(() => {
        onRequestCommandBarRef.current = onRequestCommandBar;
    }, [onRequestCommandBar]);

    useEffect(() => {
        onStageChange?.(debugStage);
    }, [debugStage, onStageChange]);

    useEffect(() => {
        contentRef.current = content;
    }, [content]);

    useEffect(() => {
        helloRecoveryAttemptsRef.current = 0;
        layoutRecoveryAttemptsRef.current = 0;
    }, [plugin, capabilitiesKey]);

    useEffect(() => {
        if (previousDocumentKeyRef.current !== hostDocumentKey) {
            const reason = previousDocumentKeyRef.current === null ? 'initial_load' : 'frame_configuration_changed';
            reportPluginUiLifecycle(plugin, 'frame-created', reason, renderAttempt);
            if (previousDocumentKeyRef.current !== null && viewStartedRef.current
                && JSON.parse(previousDocumentKeyRef.current)[1] !== capabilitiesKey) {
                publishNotification({source: 'plugins', type: 'warning',
                    title: `${pluginName || pluginDisplayName({id: plugin})}: interface restarted`,
                    message: 'Plugin permissions changed. The interface restarted and temporary settings may have reset.',
                    actions: [{kind: 'open-plugin-logs', pluginId: plugin}]});
            }
            previousDocumentKeyRef.current = hostDocumentKey;
        }
        documentIdRef.current = null;
        retiredDocumentIdsRef.current.clear();
        awaitingHelloRef.current = true;
        pendingContentRef.current = null;
        dismissedContentRef.current = null;
        setPendingContent(null);
        setIframeLoaded(false);
        setIframeHello(false);
        setIframeLayoutReady(false);
        setIframeMounted(false);
        setHostError("");
        setContent("");
        // Request effects for the new frame must not see the old render guard.
        contentRef.current = "";
        setPluginCanRender(false);
        setShowRecovery(false);
        requestedInitRef.current = false;
        lastPostedRenderSignatureRef.current = null;
        lastIncomingRenderSignatureRef.current = null;
        lastIncomingRenderAtRef.current = 0;
        let cancelled = false;

        loadPluginHostDocument()
            .then((html) => {
                if (cancelled) return;
                setHostDocument({key: hostDocumentKey, html: injectPluginCapabilityMetadata(html, normalizedCapabilities)});
                setDebugStage("host-document-loaded");
            })
            .catch((error) => {
                if (cancelled) return;
                setHostError(error?.message || String(error));
                setDebugStage("host-document-failed");
            });

        return () => {
            cancelled = true;
        };
    }, [normalizedCapabilities, plugin, renderAttempt, hostDocumentKey]);

    useEffect(() => {
        let cancelled = false;
        setPluginCanRender(false);
        requestedInitRef.current = false;
        setDebugStage("waiting-runtime-status");

        if (!plugin) {
            return () => {
                cancelled = true;
            };
        }

        const startedAt = Date.now();
        const pollRuntimeStatus = async () => {
            if (cancelled) return;
            try {
                const result = await window.electron.plugin.getRuntimeStatus([plugin]);
                if (cancelled) return;

                const status = result.statuses?.[0];
                pluginTrace("container.runtimeStatus", {
                    plugin,
                    success: !!result?.success,
                    loading: !!status?.loading,
                    loaded: !!status?.loaded,
                    ready: !!status?.ready,
                    inited: !!status?.inited,
                });

                if (status?.diagnosticsLastError) {
                    reportCapabilityDeniedFromText(String(status.diagnosticsLastError || ""), String(status?.diagnosticsLastCode || ""));
                }

                if (status?.lastPrivilegedAudit?.success === false && status?.lastPrivilegedAudit?.error?.code) {
                    reportCapabilityDeniedFromAudit(status.lastPrivilegedAudit);
                }

                const handshakeCompatibilityMessage = getHandshakeCompatibilityMessage(status?.handshakeCompatibility);
                if (handshakeCompatibilityMessage) {
                    setHostError(handshakeCompatibilityMessage);
                    setDebugStage("plugin-handshake-incompatible");
                    return;
                }

                if (status?.inited) {
                    setPluginCanRender(true);
                    setDebugStage("plugin-inited");
                    return;
                }

                if (status?.ready && !status?.inited && !requestedInitRef.current) {
                    requestedInitRef.current = true;
                    setDebugStage("requesting-plugin-init");
                    const initResult = await window.electron.plugin.init(plugin);
                    if (cancelled) return;
                    if (initResult?.success === false) {
                        if (String(initResult?.code || "").trim() === "HANDSHAKE_API_INCOMPATIBLE") {
                            setHostError(String(
                                initResult?.error
                                || initResult?.details?.handshakeCompatibility?.summary
                                || "Plugin SDK handshake is incompatible with the current host."
                            ));
                            setDebugStage("plugin-handshake-incompatible");
                            return;
                        }
                        reportCapabilityDeniedFromText(String(initResult?.error || ""), String(initResult?.code || ""));
                        requestedInitRef.current = false;
                    }
                }
            } catch (_) {
                if (!cancelled) {
                    setDebugStage("runtime-status-poll-failed");
                }
            }

            if (cancelled) return;
            if (Date.now() - startedAt > 12000) {
                setHostError("Plugin initialization timed out. Retry loading the plugin UI.");
                setDebugStage("plugin-runtime-timeout");
                return;
            }
            window.setTimeout(pollRuntimeStatus, 250);
        };

        pollRuntimeStatus().catch(() => {});

        return () => {
            cancelled = true;
        };
    }, [plugin, capabilitiesKey, renderAttempt]);

    useEffect(() => {
        if (!plugin) return;

        const handlePluginRender = (payload) => {
            if (!payload || payload.id !== plugin) {
                return;
            }
            const normalizedContent = normalizeIncomingRenderContent(payload.content);
            if (!normalizedContent) {
                setHostError("Invalid plugin render payload received from runtime.");
                setDebugStage("plugin-render-payload-invalid");
                return;
            }

            const incomingSignature = normalizedContent;
            const replace = payload.renderRequest?.replace === true;
            if (viewStartedRef.current && contentRef.current?.render) {
                if (samePluginRenderContent(normalizedContent, contentRef.current)) {
                    pendingContentRef.current = null;
                    setPendingContent(null);
                    return;
                }
                if (!replace) {
                    if (samePluginRenderContent(pendingContentRef.current, normalizedContent)
                        || samePluginRenderContent(dismissedContentRef.current, normalizedContent)) return;
                    reportPluginUiLifecycle(plugin, 'render-deferred', 'background_update', renderAttempt);
                    pendingContentRef.current = normalizedContent;
                    setPendingContent(normalizedContent);
                    return;
                }
                reportPluginUiLifecycle(plugin, 'render-replaced', 'navigation_action', renderAttempt);
                pendingContentRef.current = null;
                dismissedContentRef.current = null;
                setPendingContent(null);
            }
            const incomingNow = Date.now();
            if (
                samePluginRenderContent(incomingSignature,lastIncomingRenderSignatureRef.current)
                && (incomingNow - lastIncomingRenderAtRef.current) < 250
            ) {
                return;
            }
            lastIncomingRenderSignatureRef.current = incomingSignature;
            lastIncomingRenderAtRef.current = incomingNow;
            setHostError("");
            setDebugStage("plugin-render-received");
            contentRef.current = normalizedContent;
            setContent(normalizedContent);
        };

        const unsubscribeRender = subscribePluginEvent("render", handlePluginRender);

        if (!pluginCanRender) {
            return () => {
                unsubscribeRender();
            };
        }

        const MAX_RENDER_REQUEST_ATTEMPTS = 5;
        const RENDER_BACKOFF_DELAYS_MS = [250, 500, 900, 1400, 2000];
        let cancelled = false;
        let scheduledRetryTimer = null;
        let attempt = 0;

        const scheduleRetry = (reason, errorText = "") => {
            if (cancelled || contentRef.current?.render) return;

            if (attempt >= MAX_RENDER_REQUEST_ATTEMPTS) {
                setHostError(`Plugin render request timed out after retries.${errorText ? ` ${errorText}` : ""}`);
                setDebugStage(`plugin-render-request-timeout:${reason}`);
                return;
            }

            const delayMs = RENDER_BACKOFF_DELAYS_MS[Math.min(attempt - 1, RENDER_BACKOFF_DELAYS_MS.length - 1)];
            setDebugStage("plugin-render-request-retry-pending");
            scheduledRetryTimer = window.setTimeout(() => {
                scheduledRetryTimer = null;
                void requestRender();
            }, delayMs);
        };

        const requestRender = async () => {
            if (cancelled || contentRef.current?.render) return;

            attempt += 1;
            setDebugStage(attempt === 1 ? "requesting-plugin-render" : `requesting-plugin-render-retry-${attempt}`);
            try {
                const result = await window.electron.plugin.render(plugin);
                if (cancelled || contentRef.current?.render) return;
                if (result?.success === false) {
                    reportCapabilityDeniedFromText(String(result?.error || ""), String(result?.code || ""));
                    scheduleRetry("render-rejected", result.error || "");
                    return;
                }
                const watchdogMs = Math.min(1100 + attempt * 250, 2200);
                scheduledRetryTimer = window.setTimeout(() => {
                    scheduledRetryTimer = null;
                    if (!contentRef.current?.render) {
                        scheduleRetry("render-payload-timeout");
                    }
                }, watchdogMs);
            } catch (error) {
                if (cancelled || contentRef.current?.render) return;
                reportCapabilityDeniedFromText(String(error?.message || String(error || "")), "");
                scheduleRetry("render-request-error", error?.message || String(error));
            }
        };

        requestRender().catch(() => {});

        return () => {
            cancelled = true;
            if (scheduledRetryTimer) {
                window.clearTimeout(scheduledRetryTimer);
            }
            unsubscribeRender();
        };
    }, [plugin, capabilitiesKey, pluginCanRender, renderAttempt]);

    useEffect(() => {
        const failures = new Map();
        const toastKey = 'backend-' + plugin;
        let detached = false;
        const handlePluginUiMessage = (payload) => {
            if (!payload || payload.id !== plugin) return;
            iframeRef.current?.contentWindow?.postMessage({type: "UI_MESSAGE", content: payload.content}, "*");
        };

        const handlePluginMessages = (event) => {
            const activeIframeWindow = iframeRef.current?.contentWindow;
            if (!activeIframeWindow || event?.source !== activeIframeWindow) {
                return;
            }

            if (event.data.type === "PLUGIN_HELLO") {
                const documentId = typeof event.data.documentId === 'string' ? event.data.documentId.slice(0, 128) : '';
                if (documentId && documentId === documentIdRef.current) return;
                if (documentId && retiredDocumentIdsRef.current.has(documentId)) return;
                if (!documentId && !awaitingHelloRef.current) return;
                if (documentIdRef.current !== null && viewStartedRef.current) {
                    reportPluginUiLifecycle(plugin, 'frame-reload', 'unexpected_document_navigation', renderAttempt);
                    publishNotification({source: 'plugins', type: 'warning',
                        title: `${pluginName || pluginDisplayName({id: plugin})}: interface restarted`,
                        message: 'The plugin frame navigated to a new document. Temporary interface settings may have reset.',
                        actions: [{kind: 'open-plugin-logs', pluginId: plugin}]});
                }
                if (documentIdRef.current) {
                    retiredDocumentIdsRef.current.add(documentIdRef.current);
                    if (retiredDocumentIdsRef.current.size > 16) {
                        retiredDocumentIdsRef.current.delete(retiredDocumentIdsRef.current.values().next().value);
                    }
                }
                documentIdRef.current = documentId;
                awaitingHelloRef.current = false;
                // contentWindow survives a srcdoc navigation. A new document
                // needs the render payload even when its content is unchanged.
                lastPostedRenderSignatureRef.current = null;
                setIframeMounted(false);
                setIframeLayoutReady(false);
                setIframeDocumentVersion((version) => version + 1);
                setIframeHello(true);
                setDebugStage("iframe-ready");
                return;
            }

            if (event.data.documentId && event.data.documentId !== documentIdRef.current) return;

            if (event.data.type === "PLUGIN_LAYOUT_READY") {
                const layout = event.data.layout || {};
                const docW = Number(layout?.docElRect?.width || 0);
                const docH = Number(layout?.docElRect?.height || 0);
                const bodyW = Number(layout?.bodyRect?.width || 0);
                const bodyH = Number(layout?.bodyRect?.height || 0);
                const rootW = Number(layout?.rootRect?.width || 0);
                const rootH = Number(layout?.rootRect?.height || 0);
                if (docW > 0 && docH > 0 && bodyW > 0 && bodyH > 0 && rootW > 0 && rootH > 0) {
                    setIframeLayoutReady(true);
                }
                return;
            }

            if (event.data.type === "PLUGIN_STAGE" && typeof event.data.stage === "string") {
                if (event.data.stage === "iframe-component-mounted" || event.data.stage === "iframe-dom-after-mount") {
                    viewStartedRef.current = true;
                    setIframeMounted(true);
                }
                if (/iframe-(?:module-import-failed|default-export-missing|render-handle-failed|render-crashed)/.test(event.data.stage)) setHostError(event.data.message || 'The plugin interface failed to render.');
                if (event.data.stage === "iframe-dom-after-mount") {
                    setHostError('');
                    if (uiIncidentRef.current) {
                        uiIncidentRef.current = false;
                        publishNotification({source: 'plugins', groupKey: `plugin-ui:${plugin}`, status: 'resolved', type: 'success',
                            title: `${pluginName || pluginDisplayName({id: plugin})}: interface recovered`, message: 'The plugin interface loaded successfully after the earlier failure.'});
                    }
                    if (layoutRecoveryAttemptsRef.current > 0) {
                        emitIframeMetric("plugin_iframe_recovery_success", plugin, {
                            layoutRecoveries: layoutRecoveryAttemptsRef.current,
                            stageRecoveries: 0,
                        });
                    }
                    layoutRecoveryAttemptsRef.current = 0;
                }
                const nextStage = event.data.message
                    ? `${event.data.stage}: ${event.data.message}`
                    : event.data.stage;
                setDebugStage(nextStage);
                return;
            }

            if (event.data.type === "OPEN_EXTERNAL_LINK") {
                if (isAllowedPluginExternalUrl(event.data.url)) {
                    window.electron.system.openExternal(event.data.url);
                }
                return;
            }

            if (event.data.type === "PLUGIN_SHORTCUT" && event.data.shortcut === "command-bar") {
                onRequestCommandBarRef.current?.();
                return;
            }

            if (event.data.type === "PLUGIN_IFRAME_INTERACTION") {
                try {
                    window.dispatchEvent(new CustomEvent("fdo:plugin-iframe-interaction", {
                        detail: {
                            pluginId: plugin,
                            kind: String(event?.data?.kind || "").trim(),
                        },
                    }));
                } catch (_) {
                    // Best-effort bridge for host UI dismissal behavior.
                }
                return;
            }

            if (event.data.type === "UI_MESSAGE_REQUEST") {
                if (typeof event.data.requestId !== "string" || !isValidPluginUiRequestMessage(event.data.message)) {
                    return;
                }

                const handlerName = String(event?.data?.message?.handler || "").trim();
                const isPrivilegedHandler = handlerName === "requestPrivilegedAction" || handlerName === "__host.privilegedAction";
                const poll = /(?:^|[.:-])(?:get)?(?:status|state|progress|reconcile|health)$/i.test(handlerName);
                const last = failures.get(handlerName);
                if (poll && last && last.retryAt > Date.now()) {
                    activeIframeWindow.postMessage({type:"UI_MESSAGE_RESPONSE", requestId:event.data.requestId,
                        content:{ok:false, code:last.code, error:"Waiting for the plugin to recover."}}, "*");
                    return;
                }
                const documentId = documentIdRef.current;
                const obsolete = () => detached || documentId !== documentIdRef.current || activeIframeWindow !== iframeRef.current?.contentWindow;
                window.electron.plugin.uiMessage(plugin, event.data.message).catch(error => {
                    if (!poll) throw error;
                    return {ok: false, code: "PLUGIN_BACKEND_UNAVAILABLE", error: "Could not retrieve plugin status."};
                }).then((response) => {
                    if (obsolete()) return;
                    const hasErrorCode = typeof response?.code === "string" && response.code.trim().length > 0;
                    const failedResponse = response?.ok === false || response?.success === false ||
                        (hasErrorCode && response?.ok !== true && response?.success !== true);
                    if (failedResponse) {
                        const missingCapabilityDiagnostics = parseMissingCapabilityDiagnosticsFromError(response?.error || "");
                        const missingCapabilities = missingCapabilityDiagnostics.map((item) => item.capability);
                        const privilegedFailure = (
                            isPrivilegedFailureCode(response?.code)
                            || missingCapabilities.length > 0
                        );
                        const backendBridgeFailure = shouldSurfacePluginBackendFailure(response?.code);
                        const previous = failures.get(handlerName);
                        const isNew = !previous || previous.code !== response.code;
                        const attempts = Math.min(5, (previous?.attempts || 0) + 1);
                        if (failures.size >= 32 && !previous) failures.delete(failures.keys().next().value);
                        failures.set(handlerName, {
                            code: response.code, attempts,
                            retryAt: Date.now() + Math.min(30000, 1000 * 2 ** attempts),
                        });
                        if (isNew) {
                            const recoverable = response?.code !== "PLUGIN_BACKEND_SESSION_EXPIRED" && (backendBridgeFailure || poll);
                            AppToaster.show({
                                message: response?.code === "CAPABILITY_DENIED"
                                    ? `${pluginName || pluginDisplayName({id: plugin})} needs additional permission${missingCapabilities.length > 1 ? "s" : ""}. Review the permission request before granting access.`
                                    : `${pluginName || pluginDisplayName({id: plugin})} could not complete the requested action. Open its diagnostic details to review the cause.`,
                                intent: response?.code === "CAPABILITY_DENIED" ? "warning" : "danger",
                                ...(recoverable ? {action: {text: "Reload view", onClick: handleRetry}} : {}),
                            }, toastKey);
                        }
                        if (isNew && (privilegedFailure || backendBridgeFailure)) {
                            onCapabilityDeniedRef.current?.({
                                pluginId: plugin,
                                missingCapabilities,
                                missingCapabilityDiagnostics,
                                details: response?.error || "Capability denied.",
                                code: response?.code,
                                correlationId: response?.correlationId || "",
                                extraDetails: response?.reason ? {reason:response.reason} : response?.details || response?.result || null,
                            });
                        }
                    } else if (failures.delete(handlerName) && failures.size === 0) {
                        AppToaster.dismiss?.(toastKey);
                    }
                    iframeRef.current?.contentWindow?.postMessage({
                        type: "UI_MESSAGE_RESPONSE",
                        requestId: event.data.requestId,
                        content: response,
                    }, "*");
                }).catch((error) => {
                    if (obsolete()) return;
                    iframeRef.current?.contentWindow?.postMessage({
                        type: "UI_MESSAGE_RESPONSE",
                        requestId: event.data.requestId,
                        error: error?.message || String(error),
                    }, "*");
                    if (isPrivilegedHandler) {
                        const detailsText = error?.message || String(error) || "Privileged host action failed.";
                        const surfaced = reportCapabilityDenied({
                            details: detailsText,
                            code: String(error?.code || "PLUGIN_UI_BRIDGE_ERROR"),
                            correlationId: "",
                            extraDetails: null,
                        });
                        if (!surfaced) {
                            onCapabilityDeniedRef.current?.({
                                pluginId: plugin,
                                missingCapabilities: [],
                                missingCapabilityDiagnostics: [],
                                details: detailsText,
                                code: String(error?.code || "PLUGIN_UI_BRIDGE_ERROR"),
                                correlationId: "",
                                extraDetails: null,
                            });
                        }
                    }
                });
                return;
            }

            if (event.data.type === "UI_MESSAGE") {
                if (!isValidPluginUiRequestMessage(event.data.message)) {
                    return;
                }
                window.electron.plugin.uiMessage(plugin, event.data.message).then(() => {});
            }
        };

        const unsubscribeUiMessage = subscribePluginEvent("uiMessage", handlePluginUiMessage);
        window.addEventListener("message", handlePluginMessages);
        return () => {
            detached = true;
            if (failures.size) AppToaster.dismiss?.(toastKey);
            unsubscribeUiMessage();
            window.removeEventListener("message", handlePluginMessages);
        };
    }, [plugin, renderAttempt]);

    useEffect(() => {
        if (!iframeLoaded || !iframeReady || !content?.render) {
            return;
        }
        let normalized;
        try {
            normalized = normalizePluginRenderPayload(content);
        } catch (error) {
            setHostError(error?.message || "Invalid plugin render payload.");
            setDebugStage("plugin-render-validation-failed");
            return;
        }
        const signature = {...normalized,attempt:renderAttempt};
        if (lastPostedRenderSignatureRef.current?.attempt === renderAttempt && samePluginRenderContent(lastPostedRenderSignatureRef.current,signature)) {
            return;
        }
        lastPostedRenderSignatureRef.current = signature;
        reportPluginUiLifecycle(plugin, 'render-posted', viewStartedRef.current ? 'view_update' : 'initial_render', renderAttempt);
        // The iframe can become interactive before its mount signal reaches
        // this renderer. Protect state as soon as any UI payload is posted.
        viewStartedRef.current = true;
        setIframeMounted(false);
        setDebugStage("posting-render");
        iframeRef.current?.contentWindow?.postMessage({
            type: "PLUGIN_RENDER",
            content: {
                code: JSON.stringify(normalized.render),
                onLoad: normalized.onLoad,
            },
        }, "*");
    }, [content, iframeLoaded, iframeReady, iframeDocumentVersion, renderAttempt]);

    useEffect(() => {
        if (!hostError || !hostError.trim()) return;
        setShowRecovery(true);
    }, [hostError]);

    useEffect(() => {
        if (hostError || !iframeLoaded || iframeHello) {
            return;
        }
        const timer = window.setTimeout(() => {
            if (iframeHello) return;
            if (viewStartedRef.current) {
                reportPluginUiLifecycle(plugin, 'recovery-blocked', 'hello_missing', renderAttempt);
                setHostError('The plugin frame stopped responding. Reloading it will reset temporary interface settings.');
                return;
            }
            if (helloRecoveryAttemptsRef.current >= 2) {
                setHostError("The plugin frame did not respond. Reload the plugin frame.");
                emitIframeMetric("plugin_iframe_terminal_failure", plugin, {reason: "hello_missing"});
                return;
            }
            helloRecoveryAttemptsRef.current += 1;
            reportPluginUiLifecycle(plugin, 'frame-recovery', 'hello_missing', renderAttempt);
            emitIframeMetric("plugin_iframe_recovery_attempt", plugin, {reason: "hello_missing"});
            setRenderAttempt((prev) => prev + 1);
        }, 2200);
        return () => window.clearTimeout(timer);
    }, [hostError, iframeLoaded, iframeHello, plugin]);

    useEffect(() => {
        if (hostError || !iframeLoaded || !iframeHello || iframeLayoutReady) {
            return;
        }
        const timer = window.setTimeout(() => {
            if (iframeLayoutReady) return;
            if (viewStartedRef.current) {
                reportPluginUiLifecycle(plugin, 'recovery-blocked', 'layout_not_ready', renderAttempt);
                setHostError('The plugin frame layout is unavailable. Reloading it will reset temporary interface settings.');
                return;
            }
            emitIframeMetric("plugin_iframe_layout_collapsed", plugin, {reason: "pre_render_geometry_zero"});
            if (layoutRecoveryAttemptsRef.current >= 2) {
                setHostError("Plugin frame layout is unstable. Reload the plugin frame.");
                emitIframeMetric("plugin_iframe_terminal_failure", plugin, {reason: "layout_not_ready"});
                return;
            }
            layoutRecoveryAttemptsRef.current += 1;
            reportPluginUiLifecycle(plugin, 'frame-recovery', 'layout_not_ready', renderAttempt);
            emitIframeMetric("plugin_iframe_recovery_attempt", plugin, {reason: "layout_not_ready"});
            setRenderAttempt((prev) => prev + 1);
        }, 1800);
        return () => window.clearTimeout(timer);
    }, [hostError, iframeLoaded, iframeHello, iframeLayoutReady, plugin]);

    useEffect(() => {
        if (hostError || !iframeLoaded || !iframeReady || !content?.render || iframeMounted) {
            return;
        }
        const timer = window.setTimeout(() => {
            reportPluginUiLifecycle(plugin, 'recovery-blocked', 'component_mount_missing', renderAttempt);
            setHostError('The plugin view did not finish loading. Reloading it will reset temporary interface settings.');
            emitIframeMetric("plugin_iframe_terminal_failure", plugin, {reason: "component_mount_missing"});
        }, 5000);
        return () => window.clearTimeout(timer);
    }, [hostError, iframeLoaded, iframeReady, iframeDocumentVersion, content, plugin, iframeMounted]);

    useEffect(() => {
        if (hostError || content?.render || iframeMounted) {
            setShowRecovery(false);
            return;
        }
        const timer = window.setTimeout(() => {
            if (!content?.render) {
                setShowRecovery(true);
            }
        }, 8000);
        return () => window.clearTimeout(timer);
    }, [hostError, content, iframeMounted]);

    const shouldShowLoadingOverlay = active && (
        Boolean(hostError)
        || !currentHostDocument
        || !iframeLoaded
        || (!content?.render && !iframeMounted && !iframeReady)
    );

    return (
        <div
            id={active ? "plugin-container" : undefined}
            data-plugin-id={plugin}
            data-plugin-active={active ? "true" : "false"}
            style={{
                position: "absolute",
                inset: 0,
                display: "flex",
                alignItems: "stretch",
                justifyContent: "stretch",
                height: "100%",
                width: "100%",
                minHeight: 0,
                minWidth: 0,
                margin: 0,
                padding: 0,
                overflow: "hidden",
                background: "transparent",
                opacity: active ? 1 : 0,
                visibility: active ? "visible" : "hidden",
                pointerEvents: active ? "auto" : "none",
                zIndex: active ? 2 : 1,
                transition: "opacity 120ms ease",
            }}
        >
            {pendingContent && active && <div role="status" style={{position: 'absolute', top: 8, left: 8, right: 8,
                zIndex: 4, background: '#fff', color: '#1f2933', border: '1px solid #8f99a8', borderRadius: 4,
                padding: 12, display: 'flex', alignItems: 'center', gap: 12}}>
                <span style={{flex: 1}}>An updated view is ready. Opening it will reset temporary interface settings.</span>
                <Button intent="primary" text="Open updated view" onClick={applyPendingContent}/>
                <Button text="Keep current view" onClick={() => {
                    dismissedContentRef.current = pendingContentRef.current;
                    pendingContentRef.current = null;
                    setPendingContent(null);
                }}/>
            </div>}
            {shouldShowLoadingOverlay && (
                <div style={{
                    position: "absolute",
                    inset: 0,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: hostError ? "rgba(255, 255, 255, 0.97)" : "transparent",
                    zIndex: 3,
                }}>
                    {hostError ? (
                        <div style={{maxWidth: "560px", padding: "24px", textAlign: "left"}}>
                            <h2 style={{marginTop: 0, color: "#1f2933"}}>Plugin UI failed to load</h2>
                            <p style={{marginBottom: 0, color: "#394b59"}}>{hostError}</p>
                            <div style={{display: "flex", gap: "8px", marginTop: "16px"}}>
                                <Button intent="primary" text="Reload plugin frame" onClick={handleRetry}/>
                            </div>
                            {showPluginStageDebug && (
                                <p style={{marginTop: "12px", marginBottom: 0, fontSize: "12px", opacity: 0.8}}>
                                    Stage: {debugStage}
                                </p>
                            )}
                        </div>
                    ) : (
                        <div style={{display: "flex", flexDirection: "column", alignItems: "center", gap: "12px"}}>
                            <Spinner size={100} intent={"primary"}/>
                            <div style={{fontSize: "13px", color: "#394b59"}}>{userStatusLabel}</div>
                            {showRecovery && (
                                <div style={{display: "flex", gap: "8px"}}>
                                    <Button intent="primary" text="Retry Loading" onClick={handleRetry}/>
                                </div>
                            )}
                            {showPluginStageDebug && (
                                <div style={{fontSize: "12px", color: "#5f6b7c"}}>Stage: {debugStage}</div>
                            )}
                        </div>
                    )}
                </div>
            )}
            {/* Replace the security document and WindowProxy together on a
                permission change; reusing a srcdoc context can stay blank after
                the Windows worker restart. */}
            <iframe
                key={hostDocumentKey}
                ref={iframeRef}
                title={active ? plugin : `${plugin} (inactive)`}
                data-plugin-id={plugin}
                data-plugin-active={active ? "true" : "false"}
                aria-hidden={!active}
                srcDoc={currentHostDocument || undefined}
                sandbox={iframeSandbox}
                referrerPolicy="no-referrer"
                onLoad={() => {
                    // about:blank may load while the trusted host HTML is still
                    // being fetched. It has no plugin handshake to wait for.
                    if (!currentHostDocument) return;
                    awaitingHelloRef.current = true;
                    setIframeLoaded(true);
                    setDebugStage("iframe-loaded");
                }}
                style={{
                    width: "100%",
                    height: "100%",
                    minWidth: "1px",
                    minHeight: "1px",
                    display: "block",
                    flex: "1 1 auto",
                    border: "none",
                    position: "static",
                    inset: "auto",
                    visibility: "visible",
                    opacity: 1,
                    overflow: "hidden",
                    boxSizing: "border-box",
                    background: "transparent",
                }}
            />
        </div>
    );
};

PluginContainer.propTypes = {
    capabilities: PropTypes.arrayOf(PropTypes.string),
    plugin: PropTypes.string.isRequired,
    active: PropTypes.bool,
    onStageChange: PropTypes.func,
    onCapabilityDenied: PropTypes.func,
    onRequestCommandBar: PropTypes.func,
};
