import RegistrySourceStatus from './RegistrySourceStatus';
import ContainerToolSetup from '../plugin/ToolInstallationGuide';
import SourceControl from './SourceControl';
import AiPendingFiles from './AiPendingFiles';
import {useLocation} from "react-router-dom";
import Split from "react-split-grid";
import * as monaco from 'monaco-editor';
import {Editor, loader} from '@monaco-editor/react';
import React from "react";

import * as styles from './EditorPage.module.css'
import {useEffect, useRef, useState} from "react";
import * as toolbar from './EditorToolbar.module.css';
import {Button, Icon, Spinner} from "@blueprintjs/core";
import {setupVirtualWorkspace} from "./utils/setupVirtualWorkspace";
import virtualFS from "./utils/VirtualFS";
import {packageDefaultContent} from "./utils/packageDefaultContent";
import FileBrowserComponent from "./FileBrowserComponent";
import FileTabs from "./FileTabComponent";
import MarkdownEditorSurface from './MarkdownEditorSurface';
import MonacoEditorContextMenu from './MonacoEditorContextMenu';
import FileDialogComponent from "./FileDialogComponent";
import CodeDeployActions from "./CodeDeployActions";
import SnapshotToolbarMount from "./snapshots/SnapshotMount.jsx";
import codeEditorActions from "./utils/codeEditorActions";
import EditorStyle from "./monaco/EditorStyle";
import {installSharedLogicMonaco} from './utils/sharedLogicMonaco';
import {installPluginPackageSchema} from './utils/pluginPackageSchema';
import {installWorkspaceDiagnostics} from './utils/workspaceDiagnostics';
import BuildOutputTerminalComponent from "./BuildOutputTerminalComponent";
import generatePluginName from "./utils/generatePluginName";
import {
    buildCapabilityAndDeprecationCodeActions,
    buildMetadataIconCodeActions,
    computeCapabilityAndDeprecationMarkers,
    mergeMonacoValidationMarkers,
    suggestBlueprintIcons,
} from "./utils/monacoCapabilityDiagnostics";
import {
    applyRenderOnLoadActionsStrictMode,
    buildRenderOnLoadMigrationFix,
    getRenderOnLoadTemplateWithFallback,
    getRenderOnLoadMonacoHintsWithFallback,
    isLikelyRenderOnLoadContext,
    listRenderOnLoadTemplatesWithFallback,
    mapRenderOnLoadHintKind,
} from "./utils/renderOnLoadMonacoSupport";

loader.config({monaco});

let editorOpenerRegistered = false;
let fdoCodeActionProvidersRegistered = false;
let fdoRenderOnLoadCompletionProvidersRegistered = false;
let fdoPrivilegedHelperCompletionProvidersRegistered = false;
let activeCodeEditor = null;
const ONLOAD_FILE_PATTERN = /\.onload\.[cm]?[jt]sx?$/i;

const FDO_PRIVILEGED_HELPER_MONACO_HINTS = Object.freeze([
    {
        label: "requestPrivilegedActionFromEnvelope helper",
        detail: "Unwrap legacy or modern envelopes through the SDK helper",
        documentation: "Preferred privileged bridge helper for generated/plugin code. Works with raw requests and legacy envelope-compatible shapes.",
        insertText: [
            "const { response, errorMessage } = await requestPrivilegedActionFromEnvelope(${1:envelopeOrRequest}, {",
            "    context: \"${2:Run privileged action}\",",
            "});",
            "if (!response.ok) {",
            "    throw new Error(errorMessage || response.error);",
            "}",
            "${3:return response.result;}",
        ].join("\n"),
        sortText: "1_requestPrivilegedActionFromEnvelope",
    },
    {
        label: "runCapabilityPreflight helper",
        detail: "Preview missing capabilities before action execution",
        documentation: "Use host-known declared and granted capabilities to surface summary, missing items, remediations, and extra grants before the action path fails.",
        insertText: [
            "const preflight = runCapabilityPreflight({",
            "    declared: ${1:declaredCapabilities},",
            "    granted: ${2:grantedCapabilities},",
            "    action: \"${3:Run privileged action}\",",
            "});",
            "if (!preflight.ok) {",
            "    console.warn(preflight.summary, preflight.missing, preflight.remediations);",
            "}",
            "${4:return preflight;}",
        ].join("\n"),
        sortText: "1_runCapabilityPreflight",
    },
]);

function ensureFdoCodeActionProvidersRegistered() {
    if (fdoCodeActionProvidersRegistered) {
        return;
    }
    if (typeof monaco?.languages?.registerCodeActionProvider !== "function") {
        return;
    }

    const createProvider = () => ({
        provideCodeActions(model, _range, context) {
            const source = model?.getValue?.() || "";
            const markers = Array.isArray(context?.markers) ? context.markers : [];
            const actions = [];

            markers.forEach((marker) => {
                const fixes = [
                    ...buildMetadataIconCodeActions({source, marker}),
                    ...buildCapabilityAndDeprecationCodeActions({source, marker}),
                ];
                fixes.forEach((fix) => {
                    actions.push({
                        title: fix.title,
                        kind: "quickfix.fdo",
                        diagnostics: [marker],
                        edit: {
                            edits: [{
                                resource: model.uri,
                                textEdit: fix.edit,
                            }],
                        },
                        isPreferred: true,
                    });
                });
            });

            const renderOnLoadMigrationFix = buildRenderOnLoadMigrationFix({model, range: context?.range || _range});
            if (renderOnLoadMigrationFix) {
                actions.push({
                    title: renderOnLoadMigrationFix.title,
                    kind: "refactor.rewrite.fdo",
                    edit: {
                        edits: [{
                            resource: model.uri,
                            textEdit: renderOnLoadMigrationFix.edit,
                        }],
                    },
                    isPreferred: false,
                });
            }

            return {actions, dispose: () => {}};
        },
    });

    monaco.languages.registerCodeActionProvider("typescript", createProvider());
    monaco.languages.registerCodeActionProvider("javascript", createProvider());
    monaco.languages.registerCodeActionProvider("typescriptreact", createProvider());
    monaco.languages.registerCodeActionProvider("javascriptreact", createProvider());
    fdoCodeActionProvidersRegistered = true;
}

function ensureFdoRenderOnLoadCompletionProvidersRegistered() {
    if (fdoRenderOnLoadCompletionProvidersRegistered) {
        return;
    }
    if (typeof monaco?.languages?.registerCompletionItemProvider !== "function") {
        return;
    }

    const languages = ["typescript", "javascript", "typescriptreact", "javascriptreact"];
    const createProvider = () => ({
        async provideCompletionItems(model, position) {
            if (!isLikelyRenderOnLoadContext(model, position)) {
                return {suggestions: []};
            }
            const hints = await getRenderOnLoadMonacoHintsWithFallback();
            return {
                suggestions: hints.map((hint, index) => ({
                    label: hint.label,
                    kind: mapRenderOnLoadHintKind(monaco, hint.kind),
                    insertText: hint.insertText,
                    insertTextRules: monaco.languages.CompletionItemInsertTextRule?.InsertAsSnippet,
                    detail: hint.detail || "renderOnLoad helper",
                    documentation: hint.documentation || "",
                    sortText: hint.sortText || `renderOnLoad_${String(index).padStart(3, "0")}`,
                    filterText: hint.filterText || hint.label,
                    range: undefined,
                })),
            };
        },
    });

    languages.forEach((languageId) => {
        monaco.languages.registerCompletionItemProvider(languageId, createProvider());
    });
    fdoRenderOnLoadCompletionProvidersRegistered = true;
}

function isLikelyPrivilegedHelperContext(model) {
    const modelPath = String(model?.uri?.path || model?.uri?.toString?.() || "").trim().toLowerCase();
    if (/\/index\.[cm]?[jt]sx?$/.test(modelPath) || /plugin/.test(modelPath)) {
        return true;
    }
    const source = String(model?.getValue?.() || "");
    if (!source) {
        return false;
    }
    return (
        source.includes("@anikitenko/fdo-sdk")
        || source.includes("declareCapabilities")
        || source.includes("requestPrivilegedAction")
        || source.includes("createPrivilegedActionBackendRequest")
        || source.includes("window.createBackendReq(\"requestPrivilegedAction\"")
        || source.includes("window.createBackendReq('requestPrivilegedAction'")
    );
}

function ensureFdoPrivilegedHelperCompletionProvidersRegistered() {
    if (fdoPrivilegedHelperCompletionProvidersRegistered) {
        return;
    }
    if (typeof monaco?.languages?.registerCompletionItemProvider !== "function") {
        return;
    }

    const languages = ["typescript", "javascript", "typescriptreact", "javascriptreact"];
    const createProvider = () => ({
        provideCompletionItems(model) {
            if (!isLikelyPrivilegedHelperContext(model)) {
                return {suggestions: []};
            }
            return {
                suggestions: FDO_PRIVILEGED_HELPER_MONACO_HINTS.map((hint) => ({
                    label: hint.label,
                    kind: monaco.languages.CompletionItemKind?.Snippet || monaco.languages.CompletionItemKind?.Function,
                    insertText: hint.insertText,
                    insertTextRules: monaco.languages.CompletionItemInsertTextRule?.InsertAsSnippet,
                    detail: hint.detail,
                    documentation: hint.documentation,
                    sortText: hint.sortText,
                    filterText: hint.label,
                    range: undefined,
                })),
            };
        },
    });

    languages.forEach((languageId) => {
        monaco.languages.registerCompletionItemProvider(languageId, createProvider());
    });
    fdoPrivilegedHelperCompletionProvidersRegistered = true;
}

export const EditorPage = () => {
    const location = useLocation();
    // Extract data from the query parameter
    const searchParams = new URLSearchParams(location.search);
    const pluginData = JSON.parse(decodeURIComponent(searchParams.get("data") || "{}"));
    // Existing installation IDs are opaque (GitOps aliases contain underscores).
    // Normalize only new draft names; changing an installed ID loses its grants
    // and can make editor deployment target a different plugin.
    const pluginName = pluginData.dir && pluginData.dir !== 'sandbox' ? pluginData.name : generatePluginName(pluginData.name)
    const pluginTemplate = pluginData.template
    const pluginDirectory = pluginData.dir
    const [editorModelPath, setEditorModelPath] = useState(virtualFS.getTreeObjectItemSelected()?.id)
    const [sourceDocked, setSourceDocked] = useState(false);
    const [sidebarColumns, setSidebarColumns] = useState('290px 2px 1fr');
    const [dockedColumns, setDockedColumns] = useState('44% 2px 1fr');
    const [sidebarRows, setSidebarRows] = useState('47% 2px 1fr');
    const [dockedRows, setDockedRows] = useState('75% 2px 1fr');
    const [codeEditor, setCodeEditor] = useState(null)
    const [jumpTo, setJumpTo] = useState(null)
    const [buildOutputSelectedTabId, setBuildOutputSelectedTabId] = useState("problems")
    const [workspaceReady, setWorkspaceReady] = useState(false)
    const [workspaceError, setWorkspaceError] = useState("")
    const [hasOpenTabs, setHasOpenTabs] = useState(virtualFS.tabs.get().length > 0)
    const [restoreLoading, setRestoreLoading] = useState(virtualFS.fs.getRestoreLoading())
    const [restorePhase, setRestorePhase] = useState("idle")
    const [debugRenderStats, setDebugRenderStats] = useState({ shell: 0, tabs: 0, tree: 0, lastComponent: "", lastTs: 0 })
    const [grantedCapabilities, setGrantedCapabilities] = useState([]);
    const [markdownToolbarTarget, setMarkdownToolbarTarget] = useState(null);
    const [pluginPersisted, setPluginPersisted] = useState(false);
    const [renderOnLoadTemplates, setRenderOnLoadTemplates] = useState([]);
    const [renderOnLoadTemplateId, setRenderOnLoadTemplateId] = useState("");
    const [renderOnLoadStrictMode, setRenderOnLoadStrictMode] = useState(true);
    const [renderOnLoadTemplateApplying, setRenderOnLoadTemplateApplying] = useState(false);
    const [renderOnLoadTemplateError, setRenderOnLoadTemplateError] = useState("");
    const diagnosticsListenerDisposeRef = useRef(null);
    const initialSnapshotCreatedRef = useRef(false)
    // Request deduplication flags for window close/reload
    // These are synchronous event guards; React state/effects can lag behind
    // duplicate native close/reload notifications and must not reset the lock.
    const closeInProgressRef = useRef(false)
    const reloadInProgressRef = useRef(false)
    const suppressBeforeUnloadPromptRef = useRef(false)
    const pendingTabSwitchFrameRef = useRef(null)
    const closeTab = (fileID) => {
        if (virtualFS.getModel(fileID))
            virtualFS.updateModelState(fileID, codeEditor.saveViewState())
        virtualFS.tabs.removeById(fileID)
    }

    useEffect(() => {
        document.title = "Plugin Editor";
        const packageSchema = installPluginPackageSchema(monaco.json?.jsonDefaults);
        const sharedLogic = installSharedLogicMonaco(monaco, () => window.electron?.plugin?.listSharedLogic?.());
        const workspaceDiagnostics = installWorkspaceDiagnostics(monaco, virtualFS);
        return () => {
            workspaceDiagnostics.dispose();
            sharedLogic.dispose();
            packageSchema?.dispose();
            activeCodeEditor = null;
        };
    }, []);

    useEffect(() => {
        let cancelled = false;

        const initializeWorkspace = async () => {
            try {
                virtualFS.resetWorkspaceState();
                initialSnapshotCreatedRef.current = false;
                setWorkspaceReady(false);
                setWorkspaceError("");
                await setupVirtualWorkspace(pluginName, pluginData.name.trim(), pluginTemplate, pluginDirectory);
                if (cancelled) return;

                if (!editorOpenerRegistered) {
                    monaco.editor.registerEditorOpener({
                        openCodeEditor(source, resource, selectionOrPosition) {
                            setJumpTo({
                                id: resource.toString(true).replace("file://", ""),
                                options: {
                                    selection: selectionOrPosition
                                }
                            })
                            return true;
                        }
                    });
                    editorOpenerRegistered = true;
                }

                const activeTabId = virtualFS.tabs.getActiveTabId();
                const requestedFile = pluginData.purpose === 'deployment-tools' ? virtualFS.getTreeObjectItemById('/package.json') : null;
                const initialFile =
                    requestedFile || virtualFS.getTreeObjectItemSelected() ||
                    virtualFS.getTreeObjectItemById(activeTabId) ||
                    virtualFS.getTreeObjectItemById(virtualFS.DEFAULT_FILE_MAIN);

                if (initialFile) {
                    virtualFS.setTreeObjectItemSelectedSilent(initialFile.id);

                    if (requestedFile || virtualFS.tabs.get().length === 0) {
                        virtualFS.tabs.add(initialFile);
                        if (requestedFile) virtualFS.tabs.setActiveTab(initialFile);
                    } else if (!activeTabId) {
                        virtualFS.tabs.setActiveTab(initialFile);
                    }
                }

                setEditorModelPath(initialFile?.id || virtualFS.DEFAULT_FILE_MAIN);
                setHasOpenTabs(virtualFS.tabs.get().length > 0);
                setWorkspaceReady(true);
            } catch (error) {
                if (!cancelled) {
                    setWorkspaceError(error?.message || "Failed to initialize editor workspace");
                }
            }
        };

        initializeWorkspace();
        return () => {
            cancelled = true;
        };
    }, [pluginDirectory, pluginName, pluginTemplate, pluginData.name, pluginData.purpose]);

    useEffect(() => codeEditorActions(codeEditor, {onCompile: () => setBuildOutputSelectedTabId('output')}), [codeEditor]);

    const getWorkspaceFileIds = () => {
        try {
            return Object.keys(virtualFS.getLatestContent?.() || {});
        } catch (_) {
            return [];
        }
    };

    const isLikelyMultiBindingSource = (source = "") => {
        if (typeof source !== "string" || !source) {
            return false;
        }
        const addEventListenerCount = (source.match(/addEventListener\s*\(/g) || []).length;
        const bindingsArraySize = (source.match(/selector\s*:\s*["'`]/g) || []).length;
        return addEventListenerCount >= 2 || bindingsArraySize >= 2;
    };

    const findMatchingBraceIndex = (content, openBraceIndex) => {
        if (typeof content !== "string" || openBraceIndex < 0) {
            return -1;
        }
        let depth = 0;
        for (let i = openBraceIndex; i < content.length; i += 1) {
            if (content[i] === "{") depth += 1;
            if (content[i] === "}") {
                depth -= 1;
                if (depth === 0) return i;
            }
        }
        return -1;
    };

    const replaceOrInsertRenderOnLoadMethod = (source = "", methodSource = "") => {
        const normalizedSource = typeof source === "string" ? source : "";
        const normalizedMethod = String(methodSource || "").trim();
        if (!normalizedMethod) {
            return normalizedSource;
        }
        const existingMethodMatch = /\brenderOnLoad\s*\([^)]*\)\s*\{/m.exec(normalizedSource);
        if (existingMethodMatch) {
            const methodStart = existingMethodMatch.index;
            const bodyStart = normalizedSource.indexOf("{", methodStart);
            const methodEnd = findMatchingBraceIndex(normalizedSource, bodyStart);
            if (methodEnd > methodStart) {
                return `${normalizedSource.slice(0, methodStart)}${normalizedMethod}${normalizedSource.slice(methodEnd + 1)}`;
            }
        }

        const classMatch = /class\s+[A-Za-z0-9_$]+\s+[^{]*\{/m.exec(normalizedSource);
        if (classMatch) {
            const classOpenBrace = normalizedSource.indexOf("{", classMatch.index);
            const classCloseBrace = findMatchingBraceIndex(normalizedSource, classOpenBrace);
            if (classCloseBrace > classOpenBrace) {
                const prefix = normalizedSource.slice(0, classCloseBrace).replace(/\s*$/, "");
                const suffix = normalizedSource.slice(classCloseBrace);
                return `${prefix}\n\n${normalizedMethod}\n${suffix}`;
            }
        }

        return `${normalizedSource.trimEnd()}\n\n${normalizedMethod}\n`;
    };

    const setActiveEditorPath = (filePath) => {
        const selected = virtualFS.getTreeObjectItemById(filePath);
        if (selected) {
            virtualFS.setTreeObjectItemSelectedSilent(filePath);
            virtualFS.tabs.add(selected);
        }
        setHasOpenTabs(true);
        setEditorModelPath(filePath);
    };

    const getPluginMethodTemplateTargetPath = () => {
        const preferred = ["/index.ts", "/index.tsx", "/index.js", "/index.jsx", editorModelPath];
        const selected = preferred.find((filePath) => (
            typeof filePath === "string"
            && filePath
            && virtualFS.getModel(filePath)
        ));
        if (selected) {
            return selected;
        }
        const fallback = getWorkspaceFileIds().find((filePath) => (
            /^\/.+\.[cm]?[jt]sx?$/.test(filePath)
            && !filePath.startsWith("/node_modules/")
            && !ONLOAD_FILE_PATTERN.test(filePath)
        ));
        return fallback || "/index.ts";
    };

    const getRuntimeSourceTemplateTargetPath = (language = "typescript") => {
        const existing = getWorkspaceFileIds().find((filePath) => ONLOAD_FILE_PATTERN.test(filePath));
        if (existing) {
            return existing;
        }
        return language === "javascript" ? "/render.onload.js" : "/render.onload.ts";
    };

    const applyTemplateToFile = (filePath, source = "", language = "typescript") => {
        let model = virtualFS.getModel(filePath);
        if (!model) {
            const monacoLanguage = language === "javascript" ? "javascript" : "typescript";
            model = monaco.editor.createModel(source, monacoLanguage, monaco.Uri.file(filePath));
            virtualFS.createFile(filePath, model);
        } else {
            model.setValue(source);
        }
        setActiveEditorPath(filePath);
    };

    const applyRenderOnLoadTemplate = async () => {
        const templateId = String(renderOnLoadTemplateId || "").trim();
        if (!templateId) {
            return;
        }
        setRenderOnLoadTemplateApplying(true);
        setRenderOnLoadTemplateError("");
        // Validation failures intentionally share this boundary with operation failures.
        try {
            const template = await getRenderOnLoadTemplateWithFallback(templateId);
            if (!template?.source) {
                //noinspection ExceptionCaughtLocallyJS
                throw new Error("Template content is not available in the installed SDK.");
            }
            let source = template.source;
            source = applyRenderOnLoadActionsStrictMode(source, renderOnLoadStrictMode);
            if (template.context === "runtime-source") {
                const targetPath = getRuntimeSourceTemplateTargetPath(template.language);
                applyTemplateToFile(targetPath, source, template.language);
            } else {
                const targetPath = getPluginMethodTemplateTargetPath();
                const model = virtualFS.getModel(targetPath);
                const currentSource = model?.getValue?.() || "";
                const nextSource = replaceOrInsertRenderOnLoadMethod(currentSource, source);
                applyTemplateToFile(targetPath, nextSource, targetPath.endsWith(".js") || targetPath.endsWith(".jsx") ? "javascript" : "typescript");
            }
        } catch (error) {
            setRenderOnLoadTemplateError(error?.message || "Failed to apply renderOnLoad template.");
        } finally {
            setRenderOnLoadTemplateApplying(false);
        }
    };

    useEffect(() => {
        ensureFdoCodeActionProvidersRegistered();
        ensureFdoRenderOnLoadCompletionProvidersRegistered();
        ensureFdoPrivilegedHelperCompletionProvidersRegistered();
    }, []);

    useEffect(() => {
        let cancelled = false;
        const loadTemplates = async () => {
            const templates = await listRenderOnLoadTemplatesWithFallback();
            if (cancelled) {
                return;
            }
            setRenderOnLoadTemplates(templates);
            if (!templates.length) {
                setRenderOnLoadTemplateId("");
                return;
            }

            const currentSource = virtualFS.getModel(editorModelPath)?.getValue?.() || "";
            const preferActionBindings = isLikelyMultiBindingSource(currentSource);
            const actionTemplate = templates.find((template) => (
                template.context === "plugin-method"
                && String(template?.source || "").includes("defineRenderOnLoadActions(")
            ));
            const defaultTemplate = (
                (preferActionBindings && actionTemplate)
                || actionTemplate
                || templates[0]
            );
            setRenderOnLoadTemplateId((currentId) => (
                templates.some((template) => template.id === currentId)
                    ? currentId
                    : (defaultTemplate?.id || "")
            ));
        };
        loadTemplates();
        return () => {
            cancelled = true;
        };
    }, [editorModelPath]);

    const getBaseMonacoMarkersForModel = (model) => {
        if (!model?.uri) {
            return [];
        }
        return monaco.editor
            .getModelMarkers({resource: model.uri})
            .filter((marker) => {
                if (String(marker?.source || "").toLowerCase() === "fdo-capability") {
                    return false;
                }
                const markerCode = String(marker?.code || "");
                return !markerCode.startsWith("FDO_");
            });
    };

    const applyFdoCapabilityDiagnostics = (modelPath, baseMarkers = null) => {
        if (!modelPath || modelPath.startsWith("/node_modules/")) return;
        const model = virtualFS.getModel(modelPath);
        if (!model) return;

        const source = model?.getValue?.() || "";
        const capabilityMarkers = computeCapabilityAndDeprecationMarkers({
            source,
            grantedCapabilities,
            pluginPersisted,
        });

        monaco.editor.setModelMarkers(model, "fdo-capability", capabilityMarkers);
        const mergedMarkers = mergeMonacoValidationMarkers(
            Array.isArray(baseMarkers) ? baseMarkers : getBaseMonacoMarkersForModel(model),
            capabilityMarkers
        );
        const tab = virtualFS.tabs.get().find(item => item.id === modelPath);
        if (!tab || JSON.stringify(tab.markers || []) === JSON.stringify(mergedMarkers)) return;
        if (mergedMarkers.length > 0) {
            virtualFS.tabs.addMarkers(modelPath, mergedMarkers);
        } else {
            virtualFS.tabs.removeMarkers(modelPath);
        }
    };

    useEffect(() => {
        let cancelled = false;
        let requestVersion = 0;
        const pluginId = pluginName;
        if (!pluginId || !window?.electron?.plugin?.get) {
            setGrantedCapabilities([]);
            setPluginPersisted(false);
            return () => {
                cancelled = true;
            };
        }

        const refresh = async () => {
            const version = ++requestVersion;
            try {
                const result = await window.electron.plugin.get(pluginId);
                if (cancelled || version !== requestVersion) return;
                setPluginPersisted(!!result?.plugin?.id);
                setGrantedCapabilities(Array.isArray(result?.plugin?.capabilities) ? result.plugin.capabilities : []);
            } catch {
                if (!cancelled && version === requestVersion) {
                    setGrantedCapabilities([]);
                    setPluginPersisted(false);
                }
            }
        };
        const onChanged = payload => {if (payload?.pluginId === pluginId) void refresh();};
        const onDeployed = id => {if (id === pluginId) void refresh();};
        const unsubscribe = window.electron.plugin.on?.capabilitiesChanged?.(onChanged);
        const unsubscribeDeploy = window.electron.plugin.on?.deployFromEditor?.(onDeployed);
        window.addEventListener('focus', refresh);
        void refresh();

        return () => {
            cancelled = true;
            window.removeEventListener('focus', refresh);
            if (typeof unsubscribe === 'function') unsubscribe();
            else window.electron.plugin.off?.capabilitiesChanged?.(onChanged);
            if (typeof unsubscribeDeploy === 'function') unsubscribeDeploy();
            else window.electron.plugin.off?.deployFromEditor?.(onDeployed);
        };
    }, [pluginName]);

    useEffect(() => {
        if (typeof window === "undefined" || !window.__E2E__) {
            return;
        }

        const collectTreeIds = (nodes = []) => {
            const ids = [];
            for (const node of nodes) {
                ids.push(node.id);
                if (node.childNodes?.length) {
                    ids.push(...collectTreeIds(node.childNodes));
                }
            }
            return ids;
        };

        const isWorkspaceTreeId = (id) => (
            typeof id === "string" &&
            !id.startsWith("/node_modules") &&
            !id.startsWith("/dist")
        );

        const getState = () => {
            const treeIds = collectTreeIds(virtualFS.getTreeObjectSortedAsc());
            return {
            treeIds,
            workspaceTreeIds: treeIds.filter(isWorkspaceTreeId),
            filesKeys: Object.keys(virtualFS.files || {}),
            tabs: virtualFS.tabs.get().map((tab) => ({ id: tab.id, active: !!tab.active })),
            activeTabId: virtualFS.tabs.getActiveTabId(),
            selectedId: virtualFS.getTreeObjectItemSelected()?.id || null,
            currentVersion: virtualFS.fs.version().version,
            versions: virtualFS.fs.list().map((version) => ({
                version: version.version,
                current: !!version.current,
                prev: version.prev,
            })),
            restoreLoading: virtualFS.fs.getRestoreLoading(),
            nodeModulesLoading: virtualFS.fs.getNodeModulesLoading(),
            initWorkspace: virtualFS.isInitWorkspace(),
            sandboxName: virtualFS.sandboxName,
            markers: virtualFS.tabs.listMarkers(),
        };
        };

        window.__editorTestApi = {
            getState,
            getEditorLocation() {
                return {uri: activeCodeEditor?.getModel?.()?.uri?.toString(), selection: activeCodeEditor?.getSelection?.()};
            },
            createFile(filePath, content, language = "typescript") {
                const uri = monaco.Uri.file(filePath);
                let model = monaco.editor.getModel(uri);
                if (!model) {
                    model = monaco.editor.createModel(content, language, uri);
                } else {
                    model.setValue(content);
                }
                virtualFS.createFile(filePath, model, { suppressDefaultSelection: true });
                return getState();
            },
            getModelMarkers(filePath = "/index.ts") {
                const uri = monaco.Uri.file(filePath);
                const model = monaco.editor.getModel(uri);
                if (!model) {
                    return [];
                }
                return monaco.editor.getModelMarkers({resource: model.uri}).map((marker) => ({
                    message: marker?.message || "",
                    source: marker?.source || "",
                    code: marker?.code || "",
                    startLineNumber: marker?.startLineNumber || 0,
                    endLineNumber: marker?.endLineNumber || 0,
                    startColumn: marker?.startColumn || 0,
                    endColumn: marker?.endColumn || 0,
                }));
            },
            getFileVersion(filePath) {
                return monaco.editor.getModel(monaco.Uri.file(filePath))?.getVersionId();
            },
            getFileContent(filePath = "/index.ts") {
                const uri = monaco.Uri.file(filePath);
                const model = monaco.editor.getModel(uri);
                if (!model) {
                    return null;
                }
                return model.getValue?.() ?? null;
            },
            suggestBlueprintIcons(input = "", limit = 5) {
                return suggestBlueprintIcons(input, limit);
            },
            getMetadataIconQuickFixTitles(iconValue = "zzbzfbfb") {
                const source = `
                    private readonly _metadata: PluginMetadata = {
                        name: "Example",
                        version: "1.0.0",
                        author: "Test",
                        description: "Demo",
                        icon: "${String(iconValue || "")}",
                    };
                `;
                const markers = computeCapabilityAndDeprecationMarkers({
                    source,
                    grantedCapabilities: [],
                });
                const invalidMarker = markers.find((marker) => marker.code === "FDO_INVALID_METADATA_ICON");
                if (!invalidMarker) {
                    return [];
                }
                return buildMetadataIconCodeActions({source, marker: invalidMarker}).map((fix) => fix.title);
            },
            getMetadataIconQuickFixTitlesForPath(filePath = "/index.ts") {
                const uri = monaco.Uri.file(filePath);
                const model = monaco.editor.getModel(uri);
                if (!model) {
                    return [];
                }
                const source = model.getValue?.() || "";
                const markers = computeCapabilityAndDeprecationMarkers({
                    source,
                    grantedCapabilities,
                    pluginPersisted,
                });
                const invalidMarker = markers.find((marker) => marker.code === "FDO_INVALID_METADATA_ICON");
                if (!invalidMarker) {
                    return [];
                }
                return buildMetadataIconCodeActions({source, marker: invalidMarker}).map((fix) => fix.title);
            },
            focusEditor() {
                activeCodeEditor?.focus?.();
                return !!activeCodeEditor;
            },
            getEditorScroll() {
                if (!activeCodeEditor) return null;
                return {top: activeCodeEditor.getScrollTop(),
                    range: Math.max(0, activeCodeEditor.getScrollHeight() - activeCodeEditor.getLayoutInfo().height)};
            },
            setEditorPosition(lineNumber = 1, column = 1) {
                if (!activeCodeEditor?.setPosition) {
                    return false;
                }
                activeCodeEditor.setPosition({lineNumber, column});
                activeCodeEditor.revealPositionInCenter?.({lineNumber, column});
                activeCodeEditor.focus?.();
                return true;
            },
            triggerSuggestions() {
                activeCodeEditor.trigger('keyboard', 'editor.action.triggerSuggest', {});
            },
            async triggerQuickFix() {
                if (!activeCodeEditor) {
                    return false;
                }
                if (typeof activeCodeEditor.trigger === "function") {
                    activeCodeEditor.trigger("keyboard", "editor.action.quickFix", {});
                    return true;
                }
                if (typeof activeCodeEditor.getAction === "function") {
                    const action = activeCodeEditor.getAction("editor.action.quickFix");
                    if (action?.run) {
                        await action.run();
                        return true;
                    }
                }
                return false;
            },
            applyFirstMetadataIconQuickFixForPath(filePath = "/index.ts") {
                const uri = monaco.Uri.file(filePath);
                const model = monaco.editor.getModel(uri);
                if (!model) {
                    return false;
                }
                const source = model.getValue?.() || "";
                const markers = computeCapabilityAndDeprecationMarkers({
                    source,
                    grantedCapabilities,
                    pluginPersisted,
                });
                const invalidMarker = markers.find((marker) => marker.code === "FDO_INVALID_METADATA_ICON");
                if (!invalidMarker) {
                    return false;
                }
                const fixes = buildMetadataIconCodeActions({source, marker: invalidMarker});
                const firstFix = fixes[0];
                if (!firstFix?.edit?.range || typeof firstFix.edit.text !== "string") {
                    return false;
                }
                model.applyEdits([{
                    range: firstFix.edit.range,
                    text: firstFix.edit.text,
                    forceMoveMarkers: true,
                }]);
                return true;
            },
            deleteFile(filePath) {
                virtualFS.deleteFile(filePath);
                return getState();
            },
            openTabs(savedTabs = []) {
                virtualFS.tabs.replaceFromSaved(savedTabs);
                return getState();
            },
            createSnapshot() {
                const currentVersion = virtualFS.fs.version();
                const tabs = virtualFS.tabs.get()
                    .filter((tab) => tab.id !== "Untitled")
                    .map((tab) => ({ id: tab.id, active: !!tab.active }));
                return virtualFS.fs.create(currentVersion.version, tabs, { quiet: true });
            },
            async switchSnapshot(versionId) {
                const data = virtualFS.fs.set(versionId);
                virtualFS.tabs.replaceFromSaved(data?.tabs || []);
                if (data?.nodeModulesPromise?.then) {
                    await data.nodeModulesPromise;
                }
                return getState();
            },
        };

        return () => {
            try {
                delete window.__editorTestApi;
            } catch (_) {}
        };
    }, []);

    useEffect(() => {
        const unsubscribeRestoreLoading = virtualFS.notifications.subscribe("restoreLoading", setRestoreLoading);
        const unsubscribeRestorePhase = virtualFS.notifications.subscribe("restorePhase", setRestorePhase);
        setRestoreLoading(virtualFS.fs.getRestoreLoading());
        return () => {
            unsubscribeRestoreLoading();
            unsubscribeRestorePhase();
        };
    }, []);

    useEffect(() => {
        if (!restoreLoading) return;
        let cancelled = false;
        const sync = () => {
            if (cancelled) return;
            if (!virtualFS.fs.getRestoreLoading()) {
                setRestoreLoading(false);
                setRestorePhase("idle");
                return;
            }
            requestAnimationFrame(sync);
        };
        requestAnimationFrame(sync);
        return () => {
            cancelled = true;
        };
    }, [restoreLoading]);

    useEffect(() => {
        if (typeof window === "undefined") return;
        const debugEnabled = window.localStorage?.getItem("editor.restoreDebug") === "true";
        if (!debugEnabled) return;

        const handleRenderDebug = (event) => {
            const component = event?.detail?.component;
            if (!component) return;
            setDebugRenderStats((prev) => ({
                shell: prev.shell,
                tabs: component === "tabs" ? prev.tabs + 1 : prev.tabs,
                tree: component === "tree" ? prev.tree + 1 : prev.tree,
                lastComponent: component,
                lastTs: Date.now()
            }));
        };

        window.addEventListener("editor-render-debug", handleRenderDebug);
        return () => {
            window.removeEventListener("editor-render-debug", handleRenderDebug);
        };
    }, []);

    useEffect(() => {
        if (!restoreLoading) return;
        const debugEnabled = typeof window !== "undefined" && window.localStorage?.getItem("editor.restoreDebug") === "true";
        if (!debugEnabled) return;
        setDebugRenderStats((prev) => ({
            shell: prev.shell + 1,
            tabs: prev.tabs,
            tree: prev.tree,
            lastComponent: "shell",
            lastTs: Date.now()
        }));
    });

    useEffect(() => {
        if (!workspaceReady || workspaceError || initialSnapshotCreatedRef.current) {
            return;
        }

        if (virtualFS.fs.list().length > 0) {
            initialSnapshotCreatedRef.current = true;
            return;
        }

        const initialTabs = virtualFS.tabs.get()
            .filter((tab) => tab.id !== "Untitled")
            .map((tab) => ({
                id: tab.id,
                active: tab.active
            }));

        virtualFS.fs.create("", initialTabs, { quiet: true });
        initialSnapshotCreatedRef.current = true;
    }, [workspaceReady, workspaceError]);

    useEffect(() => {
        if (editorModelPath) applyFdoCapabilityDiagnostics(editorModelPath);
    }, [editorModelPath, grantedCapabilities, pluginPersisted]);

    useEffect(() => {
        // Refresh background tabs too: their badges and Problems entries must
        // not retain grants from when the editor first opened.
        for (const modelPath of Object.keys(virtualFS.files || {})) {
            if (!modelPath.startsWith('/node_modules/') && /\.[cm]?[jt]sx?$/i.test(modelPath)) {
                applyFdoCapabilityDiagnostics(modelPath);
            }
        }
    }, [grantedCapabilities, pluginPersisted, workspaceReady]);

    useEffect(() => {
        if (!codeEditor || !editorModelPath) {
            return;
        }

        diagnosticsListenerDisposeRef.current?.dispose?.();
        const model = virtualFS.getModel(editorModelPath);
        if (!model?.onDidChangeContent) {
            return;
        }
        diagnosticsListenerDisposeRef.current = model.onDidChangeContent(() => {
            applyFdoCapabilityDiagnostics(editorModelPath);
        });

        return () => {
            diagnosticsListenerDisposeRef.current?.dispose?.();
            diagnosticsListenerDisposeRef.current = null;
        };
    }, [codeEditor, editorModelPath, grantedCapabilities, pluginPersisted]);

    useEffect(() => {
        if (!codeEditor || !workspaceReady || !editorModelPath) return;
        const model = virtualFS.getModel(editorModelPath);
        if (!model) return;
        try {
            codeEditor.setModel(model);
            const state = virtualFS.getModelState(editorModelPath);
            if (state) {
                codeEditor.restoreViewState(state);
            }
        } catch (error) {
            console.error("[EditorPage] Failed to bind Monaco model to editor", error);
            setCodeEditor(null);
        }
    }, [codeEditor, editorModelPath, workspaceReady]);

    useEffect(() => {
        if (!hasOpenTabs) {
            setCodeEditor(null);
        }
    }, [hasOpenTabs]);

    useEffect(() => {
        if (jumpTo) {
            if (jumpTo.id && codeEditor) {
                if (!virtualFS.getModel(jumpTo.id)) return
                virtualFS.setTreeObjectItemBool(jumpTo.id, "isSelected")
                const timer = setTimeout(() => {
                    if (codeEditor.getModel() !== virtualFS.getModel(jumpTo.id)) return;
                    codeEditor.setSelection(jumpTo.options.selection);
                    codeEditor.revealLine(jumpTo.options.selection.startLineNumber)
                }, 200)
                return () => clearTimeout(timer);
            }
        }
    }, [codeEditor, jumpTo]);

    const openCodePaletteShow = () => {
        if (!codeEditor) return;
        codeEditor.focus();
        codeEditor.trigger("", "editor.action.quickCommand", "")
        requestAnimationFrame(() => {
            const input = document.querySelector(".quick-input-box .input");
            if (!input) return;
            input.value = "";
            input.dispatchEvent(new Event("input", {bubbles: true}))
        });
    }

    const getReopenTargetFile = () => {
        const workspaceFileIds = (() => {
            try {
                return Object.keys(virtualFS.getLatestContent?.() || {}).filter((path) => (
                    typeof path === "string"
                    && path.startsWith("/")
                    && !path.startsWith("/node_modules/")
                    && !path.startsWith("/dist/")
                ));
            } catch (_) {
                return [];
            }
        })();
        const firstWorkspaceFile = workspaceFileIds
            .map((path) => virtualFS.getTreeObjectItemById(path))
            .find((item) => item?.type === "file");

        return (
            virtualFS.getTreeObjectItemById(virtualFS.DEFAULT_FILE_MAIN)
            || virtualFS.getTreeObjectItemById(virtualFS.DEFAULT_FILE_RENDER)
            || firstWorkspaceFile
            || null
        );
    };

    const reopenPreferredFile = () => {
        const preferredFile = getReopenTargetFile();

        if (!preferredFile?.id) return;

        virtualFS.setTreeObjectItemSelectedSilent(preferredFile.id);
        virtualFS.tabs.add(preferredFile);
        setHasOpenTabs(true);
        setEditorModelPath(preferredFile.id);
    };

    const reopenTargetFile = getReopenTargetFile();
    const reopenButtonText = reopenTargetFile?.id === virtualFS.DEFAULT_FILE_MAIN
        ? "Open Main File"
        : "Open Available File";

    useEffect(() => {
        const unsubscribe = virtualFS.notifications.subscribe("fileSelected", (file) => {
            if (file) {
                virtualFS.tabs.add(file);
                setHasOpenTabs(true);
                setEditorModelPath(file.id)
                codeEditor?.setModel(virtualFS.getModel(file.id))
                codeEditor?.restoreViewState(virtualFS.getModelState(file.id))
            }
            codeEditor?.focus()
        });
        const unsubscribeRevealLocation = virtualFS.notifications.subscribe("revealLocation", setJumpTo);
        const unsubscribeFileRemoved = virtualFS.notifications.subscribe("fileRemoved", (fileID) => {
            virtualFS.tabs.removeById(fileID)
            virtualFS.tabs.switchToLast()
            codeEditor?.focus()
        });
        const unsubscribeFileTabs = virtualFS.notifications.subscribe("fileTabs", (tabs = []) => {
            const nextHasOpenTabs = (tabs || []).length > 0;
            setHasOpenTabs(nextHasOpenTabs);
            if (!nextHasOpenTabs) {
                setEditorModelPath(null);
            }
        });
        const unsubscribeFileCreated = virtualFS.notifications.subscribe("fileCreated", (file) => {
            const fileId = typeof file === "string" ? file : file?.id;
            if (!fileId) {
                return;
            }
            applyFdoCapabilityDiagnostics(fileId);
        });
        const unsubscribeTabSwitched = virtualFS.notifications.subscribe("tabSwitched", (tabID) => {
            if (pendingTabSwitchFrameRef.current) {
                cancelAnimationFrame(pendingTabSwitchFrameRef.current);
            }
            pendingTabSwitchFrameRef.current = requestAnimationFrame(() => {
                pendingTabSwitchFrameRef.current = null;
                if (!tabID) {
                    setEditorModelPath(null);
                    return;
                }
                setEditorModelPath(tabID)
                virtualFS.setTreeObjectItemSelectedSilent(tabID)
                // Ensure the editor model is switched and its view state (cursor/scroll/selection) is restored
                const model = virtualFS.getModel(tabID);
                if (model) {
                    codeEditor?.setModel(model);
                    const state = virtualFS.getModelState(tabID);
                    if (state) codeEditor?.restoreViewState(state);
                }
                codeEditor?.focus()
            })
        });

        const isTestEnv = (typeof process !== 'undefined' && process.env && process.env.NODE_ENV === 'test') || (typeof window !== 'undefined' && window.__TEST__);
        let unsubscribeEditorClose;
        let unsubscribeEditorReload;

        const handleBeforeUnload = (event) => {
            if (suppressBeforeUnloadPromptRef.current || !virtualFS.hasUnsavedChanges()) {
                return;
            }
            event.preventDefault()
            event.returnValue = ''
        };

        const handleElectronClose = () => {
            // Prevent duplicate close requests
            if (closeInProgressRef.current) {
                console.log('[Editor Close] Close already in progress, ignoring duplicate request');
                return;
            }
            closeInProgressRef.current = true;
            const userConfirmed = !virtualFS.hasUnsavedChanges() ||
                window.confirm('Changes will be discarded unless a snapshot is created!');
            
            if (userConfirmed) {
                suppressBeforeUnloadPromptRef.current = true;
                window.electron.system.confirmEditorCloseApproved?.();
                // Component will unmount after close, no need to reset flag
            } else {
                // User cancelled, allow retry
                closeInProgressRef.current = false;
            }
        }
        const handleElectronReload = () => {
            // Prevent duplicate reload requests
            if (reloadInProgressRef.current) {
                console.log('[Editor Reload] Reload already in progress, ignoring duplicate request');
                return;
            }
            reloadInProgressRef.current = true;
            const userConfirmed = !virtualFS.hasUnsavedChanges() ||
                window.confirm('Changes will be discarded unless a snapshot is created!');
            
            if (userConfirmed) {
                suppressBeforeUnloadPromptRef.current = true;
                window.electron.system.confirmEditorReloadApproved?.();
                // Window will reload, no need to reset flag
            } else {
                // User cancelled, allow retry
                reloadInProgressRef.current = false;
            }
        };

        // Skip blocking handlers in tests/E2E to avoid hangs
        if (!isTestEnv) {
            window.addEventListener('beforeunload', handleBeforeUnload)
            unsubscribeEditorClose = window.electron?.system?.on?.confirmEditorClose?.(handleElectronClose);
            unsubscribeEditorReload = window.electron?.system?.on?.confirmEditorReload?.(handleElectronReload);
        }

        return () => {
            if (!isTestEnv) {
                window.removeEventListener('beforeunload', handleBeforeUnload);
                if (typeof unsubscribeEditorClose === 'function') unsubscribeEditorClose();
                else window.electron?.system?.off?.confirmEditorClose?.(handleElectronClose);
                if (typeof unsubscribeEditorReload === 'function') unsubscribeEditorReload();
                else window.electron?.system?.off?.confirmEditorReload?.(handleElectronReload);
            }
            unsubscribe()
            unsubscribeFileRemoved()
            unsubscribeRevealLocation()
            unsubscribeFileTabs()
            unsubscribeFileCreated()
            unsubscribeTabSwitched()
            if (pendingTabSwitchFrameRef.current) {
                cancelAnimationFrame(pendingTabSwitchFrameRef.current);
                pendingTabSwitchFrameRef.current = null;
            }
        }
    }, [codeEditor]);

    // Compact mode state & handlers
    const [compact] = useState(() => {
        try {
            return localStorage.getItem('ui.compact.enabled') === 'true';
        } catch (_) {
            return true;
        }
    });
    /*const toggleCompact = () => {
        const next = !compact;
        setCompact(next);
        try { localStorage.setItem('ui.compact.enabled', next ? 'true' : 'false'); } catch (_) {}
        try { window.dispatchEvent(new Event('ui:compact-changed')); } catch (_) {}
    };*/

    const selectedRenderOnLoadTemplate = renderOnLoadTemplates.find((template) => template.id === renderOnLoadTemplateId) || null;
    const showStrictToggle = !!selectedRenderOnLoadTemplate
        && String(selectedRenderOnLoadTemplate.source || "").includes("defineRenderOnLoadActions(");
    const isActionBindingRecommended = !!selectedRenderOnLoadTemplate
        && selectedRenderOnLoadTemplate.context === "plugin-method"
        && String(selectedRenderOnLoadTemplate.source || "").includes("defineRenderOnLoadActions(");

    return (
        <div className={`${styles["editor-page-component"]} ${compact ? styles["compact"] : ""} ${pluginData.purpose === 'deployment-tools' ? styles.deploymentToolsWorkspace : ""}`}>
            <div className={toolbar.bar} role="group" aria-label="Editor controls">
                {workspaceReady && pluginData.purpose !== 'deployment-tools' && <RegistrySourceStatus key={virtualFS.sandboxName}/>}
                <div className={toolbar.center}>
                    <div className={toolbar.navigation} role="group" aria-label="Tab navigation">
                        <button type="button" className={toolbar.control} title="Previous tab" aria-label="Previous tab"
                            disabled={virtualFS.tabs.get().length <= 1} onClick={() => virtualFS.tabs.setActiveTabLeft()}>
                            <Icon icon="chevron-left"/>
                        </button>
                        <button type="button" className={toolbar.control} title="Next tab" aria-label="Next tab"
                            disabled={virtualFS.tabs.get().length <= 1} onClick={() => virtualFS.tabs.setActiveTabRight()}>
                            <Icon icon="chevron-right"/>
                        </button>
                    </div>
                    <button type="button" className={`${toolbar.control} ${toolbar.palette}`}
                        title="Open command palette (F1)" aria-label="Open command palette"
                        disabled={!codeEditor} onClick={openCodePaletteShow}>
                        <Icon icon="search" size={14}/>
                        <span className={toolbar.filename}>{virtualFS.getTreeObjectItemSelected()?.label || "Command palette"}</span>
                        <kbd>F1</kbd>
                    </button>
                    <div ref={setMarkdownToolbarTarget} className={toolbar.markdown}/>
                </div>
                <SnapshotToolbarMount />
            </div>
            {workspaceReady && pluginData.purpose === 'deployment-tools' && <ContainerToolSetup/>}
            {!workspaceReady && !workspaceError && (
                <div className={styles["editorLoadingState"]}>
                    <div className={styles["editorLoadingCard"]}>
                        <div className={styles["editorLoadingTitle"]}>Preparing editor workspace…</div>
                        <div className={styles["editorLoadingSubtitle"]}>Loading project files, types, and editor services.</div>
                    </div>
                </div>
            )}
            {workspaceError && (
                <div className={styles["editorLoadingState"]}>
                    <div className={styles["editorLoadingCard"]}>
                        <div className={styles["editorLoadingTitle"]}>Editor failed to initialize</div>
                        <div className={styles["editorLoadingSubtitle"]}>{workspaceError}</div>
                    </div>
                </div>
            )}
            {workspaceReady && (
            <div className={styles["editorWorkspaceShell"]}>
            <Split
                columnMinSizes={{0: 200, 2: 280}}
                gridTemplateColumns={sourceDocked ? dockedColumns : sidebarColumns}
                onDrag={(_direction, _track, columns) => {
                    (sourceDocked ? setDockedColumns : setSidebarColumns)(columns);
                    codeEditor?.layout();
                }}
                render={({
                             getGridProps,
                             getGutterProps,
                         }) => (
                    <div className={`bp6-dark ${styles["grid-container"]}`} {...getGridProps()}>
                        <Split
                            rowMinSize={50}
                            gridTemplateRows={sourceDocked ? dockedRows : sidebarRows}
                            onDrag={(_direction, _track, rows) => {
                                (sourceDocked ? setDockedRows : setSidebarRows)(rows);
                            }}
                            direction="column"
                            render={({
                                         getGridProps: getInnerGridProps,
                                         getGutterProps: getInnerGutterProps,
                                     }) => (
                                <div {...getInnerGridProps()} className={styles["inner-files-deploy-grid"]}>
                                    <div className={styles["file-browser-tree"]}>
                                        <div className={styles["project-tree-scroll"]}>
                                            <SourceControl wide={sourceDocked} setWide={setSourceDocked} editor={codeEditor} activePath={editorModelPath}>
                                                <FileBrowserComponent/>
                                            </SourceControl>

                                        </div>
                                        <AiPendingFiles/>
                                    </div>
                                    <div className={styles["gutter-row"]} {...getInnerGutterProps('row', 1)}></div>
                            <div className={styles["deploy-actions-cell"]}>
                                <div className={styles["code-deploy-actions"]}>
                                            <CodeDeployActions
                                                setSelectedTabId={setBuildOutputSelectedTabId}
                                                currentSelectedTabId={buildOutputSelectedTabId}
                                                pluginDirectory={pluginDirectory}
                                                renderOnLoadTemplates={renderOnLoadTemplates}
                                                renderOnLoadTemplateId={renderOnLoadTemplateId}
                                                onRenderOnLoadTemplateIdChange={(nextId) => {
                                                    setRenderOnLoadTemplateId(nextId);
                                                    setRenderOnLoadTemplateError("");
                                                }}
                                                renderOnLoadStrictMode={renderOnLoadStrictMode}
                                                onRenderOnLoadStrictModeChange={setRenderOnLoadStrictMode}
                                                showRenderOnLoadStrictToggle={showStrictToggle}
                                                renderOnLoadTemplateApplying={renderOnLoadTemplateApplying}
                                                onApplyRenderOnLoadTemplate={applyRenderOnLoadTemplate}
                                                renderOnLoadTemplateError={renderOnLoadTemplateError}
                                                highlightRenderOnLoadRecommendation={isActionBindingRecommended}
                                            />
                                        </div>
                                    </div>
                                </div>
                            )}
                        />
                        <div className={styles["gutter-col"]} {...getGutterProps('column', 1)}></div>
                        <Split
                            rowMinSize={100}
                            onDrag={() => {
                                codeEditor?.layout();
                            }}
                            direction="column"
                            render={({
                                         getGridProps: getInnerCodeGridProps,
                                         getGutterProps: getInnerCodeGutterProps,
                                     }) => (
                                <div {...getInnerCodeGridProps()} id={"code-editor"}
                                     className={styles["inner-editor-terminal-grid"]}>
                                    <div style={{minWidth: "0", minHeight: "0", overflow: "hidden", width: "100%", display: 'flex', flexDirection: 'column'}}>
                                            <FileTabs closeTab={closeTab}/>
                                        {hasOpenTabs && editorModelPath ? (
                                            <MarkdownEditorSurface filePath={editorModelPath} model={virtualFS.getModel(editorModelPath)} editor={codeEditor} toolbarTarget={markdownToolbarTarget}>
                                            <Editor defaultLanguage="plaintext"
                                                    theme="editor-dark"
                                                    height="100%"
                                                    onValidate={(e) => {
                                                        if (!editorModelPath) return;
                                                        applyFdoCapabilityDiagnostics(editorModelPath, e);
                                                    }}
                                                    defaultValue={virtualFS.getFileContent(editorModelPath) ?? packageDefaultContent(pluginName)}
                                                    path={monaco.Uri.file(editorModelPath).toString()}
                                                    keepCurrentModel={true}
                                                    className={styles["editor-container"]}
                                                    onMount={(editor) => {
                                                        setCodeEditor(editor)
                                                        activeCodeEditor = editor
                                                        EditorStyle()
                                                    }}

                                                    options={{
                                                        minimap: {
                                                            enabled: true,
                                                            autohide: 'mouseover',
                                                            size: "fill",
                                                            scale: 1.5
                                                        },
                                                        linkedEditing: true,
                                                        lightbulb: {
                                                            enabled: monaco.editor.ShowLightbulbIconMode.On
                                                        },
                                                        scrollbar: {vertical: "auto", horizontal: "auto"},
                                                        stickyScroll: {
                                                            enabled: true,
                                                            maxLineCount: 5,
                                                        },
                                                        fontSize: 13,
                                                        quickSuggestions: editorModelPath === '/package.json' ? {strings: 'on'} : undefined,
                                                        mouseWheelZoom: true,
                                                        smoothScrolling: true,
                                                        dragAndDrop: false,
                                                        automaticLayout: true,
                                                        fixedOverflowWidgets: true,
                                                        scrollBeyondLastLine: false,
                                                        contextmenu: false,
                                                    }}
                                            />
                                            </MarkdownEditorSurface>
                                        ) : (
                                            <div className={styles["editorEmptyState"]} role="status" aria-live="polite">
                                                <div className={styles["editorEmptyCard"]}>
                                                    <div className={styles["editorEmptyTitle"]}>No file open</div>
                                                    <div className={styles["editorEmptySubtitle"]}>
                                                        Select a file from Project Explorer or reopen the main plugin file.
                                                    </div>
                                                    <Button
                                                        size="small"
                                                        icon="document-open"
                                                        text={reopenButtonText}
                                                        onClick={reopenPreferredFile}
                                                        disabled={!reopenTargetFile}
                                                    />
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                    <div
                                        className={styles["gutter-row-editor-terminal"]} {...getInnerCodeGutterProps('row', 1)}></div>
                                    <div className={styles["terminal-output-console"]}>
                                        <div className={styles["build-output-terminal"]}>
                                            <BuildOutputTerminalComponent 
                                                selectedTabId={buildOutputSelectedTabId}
                                                setSelectedTabId={setBuildOutputSelectedTabId}
                                                codeEditor={codeEditor}
                                                editorModelPath={editorModelPath}
                                            />
                                        </div>
                                    </div>
                                </div>
                            )}
                        />
                    </div>
                )}
            />
            {restoreLoading && (
                <div className={styles["editorRestoreOverlay"]} role="alertdialog" aria-live="assertive" aria-busy="true" aria-label="Restoring snapshot">
                    <div className={styles["editorRestoreCard"]}>
                        <Spinner size={22} />
                        <div className={styles["editorRestoreTitle"]}>Restoring snapshot…</div>
                        <div className={styles["editorRestoreSubtitle"]}>Updating files, tabs, and editor state. Interaction is temporarily paused.</div>
                    </div>
                </div>
            )}
            {typeof window !== "undefined" && window.localStorage?.getItem("editor.restoreDebug") === "true" && (
                <div className={styles["editorRestoreDebugHud"]} role="status" aria-live="polite">
                    <div className={styles["editorRestoreDebugTitle"]}>Restore Debug</div>
                    <div>phase: <strong>{restorePhase}</strong></div>
                    <div>shell renders: {debugRenderStats.shell}</div>
                    <div>tabs renders: {debugRenderStats.tabs}</div>
                    <div>tree renders: {debugRenderStats.tree}</div>
                    <div>last render: {debugRenderStats.lastComponent || "n/a"}</div>
                </div>
            )}
            </div>
            )}
            <MonacoEditorContextMenu editor={codeEditor}/>
            <FileDialogComponent/>
        </div>
    );
}
