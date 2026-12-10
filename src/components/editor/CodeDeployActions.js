import {operationError, publishNotification, failureNotification} from '../../utils/desktop/notificationContent';
import {signingCertificateValue} from '../../utils/system/certificateDisplay';
import {workspaceNotificationName} from './utils/workspaceNotificationName';
import {Alert, Button, ButtonGroup, Dialog, Divider, HTMLSelect, Switch, ProgressBar} from "@blueprintjs/core";
import React, {useEffect, useRef, useState} from "react";
import SidebarSection from "../common/SidebarSection.jsx";

import {formatDistanceToNow} from 'date-fns';
import virtualFS from "./utils/VirtualFS";
import {IconNames} from "@blueprintjs/icons";
import * as styles from "./EditorPage.module.css";

import build from "./utils/build";
import runTests from "./utils/runTests";
import PropTypes from "prop-types";

import {AppToaster} from "../AppToaster.jsx";
import {RootCertificateSelectionComponent, selectRootCert} from "./utils/RootCertificateSelectionComponent";
import {useLiveUiConnection} from '../live-ui/utils/useLiveUiConnection';

const CodeDeployActions = ({
    setSelectedTabId,
    currentSelectedTabId,
    pluginDirectory,
    renderOnLoadTemplates = [],
    renderOnLoadTemplateId = "",
    onRenderOnLoadTemplateIdChange,
    renderOnLoadStrictMode = true,
    onRenderOnLoadStrictModeChange,
    showRenderOnLoadStrictToggle = false,
    renderOnLoadTemplateApplying = false,
    onApplyRenderOnLoadTemplate = async () => {},
    renderOnLoadTemplateError = "",
    highlightRenderOnLoadRecommendation = false,
}) => {
    const liveUi = useLiveUiConnection();
    const [, setVersion] = useState(virtualFS.fs.version())
    const [newVersion] = useState(virtualFS.fs.version())
    const [versions, setVersions] = useState(virtualFS.fs.list())
    const [isOpenSwitch, setIsOpenSwitch] = useState(false)
    const [isLoadingSwitch, setIsLoadingSwitch] = useState(false)
    const [versionsDate, setVersionsDate] = useState(Date.now())
    const [, setPrettyVersionDate] = useState("")
    const [buildInProgress, setBuildInProgress] = useState(false)
    const [deployInProgress, setDeployInProgress] = useState(false)
    const [testsInProgress, setTestsInProgress] = useState(false)
    const [saveAndCloseInProgress, setSaveAndCloseInProgress] = useState(false)
    const [treeLoading, setTreeLoading] = useState(virtualFS.fs.getLoading())
    const [rootCertificates, setRootCertificates] = useState([])
    const [onRootCertificateSelected, setOnRootCertificateSelected] = useState(null)
    const [showRootCertificateDialog, setShowRootCertificateDialog] = useState(false)
    const [rememberedRootCertificate, setRememberedRootCertificate] = useState(null);
    const [showRenderOnLoadGuide, setShowRenderOnLoadGuide] = useState(false);

    const [deployStatus, setDeployStatus] = useState(null);
    const deployRequestRef = useRef(null);
    useEffect(() => {
        const onProgress = (status) => {
            if (deployRequestRef.current && status.requestId === deployRequestRef.current) {
                setDeployStatus({...status, intent: "primary"});
            }
        };
        window.electron.plugin.on?.deployProgress?.(onProgress);
        return () => window.electron.plugin.off?.deployProgress?.(onProgress);
    }, []);

    // Keep deployment feedback visible even when the action sidebar is clipped or collapsed.
    useEffect(() => {
        if (!deployStatus) return;
        let cancelled = false;
        Promise.resolve(AppToaster).then(toaster => {
            if (cancelled) return;
            toaster.show({
                icon: deployStatus.intent === "danger" ? "error" : "upload",
                intent: deployStatus.intent,
                message: <div style={{minWidth: "240px"}}>
                    <div role="status" aria-live="polite" style={{marginBottom: "8px"}}>{deployStatus.message}</div>
                    <ProgressBar value={deployStatus.progress / 100} intent={deployStatus.intent}
                                 animate={deployInProgress} stripes={deployInProgress}/>
                </div>,
                timeout: deployInProgress ? 0 : 5000,
            }, "plugin-deployment");
        });
        return () => { cancelled = true; };
    }, [deployStatus, deployInProgress]);
    useEffect(() => () => {
        Promise.resolve(AppToaster).then(toaster => toaster.dismiss?.("plugin-deployment"));
    }, []);

    const rememberChoiceRef = useRef(false);


    useEffect(() => {
        const interval = setInterval(() => {
            setPrettyVersionDate(formatDistanceToNow(new Date(versionsDate), {addSuffix: true}))
        }, 20000);

        return () => {
            clearInterval(interval); // Clean up the interval when the component unmounts
        };
    }, [versionsDate]);



    const handleRootCertificateSelection = async () => {
        const rootCerts = await window.electron.settings.certificates.getSigning()
        setRootCertificates(rootCerts)
        if (rootCerts.length === 0) {
            (AppToaster).show({message: "No signing certificate is available. Create or import one in Settings → Certificates before deploying this plugin.", intent: "danger"});
            return null
        }

        const remembered = rootCerts.some(cert => signingCertificateValue(cert) === rememberedRootCertificate)
            ? rememberedRootCertificate : null;
        const selectedLabel = await selectRootCert(setShowRootCertificateDialog, remembered, rememberChoiceRef, setRememberedRootCertificate, setOnRootCertificateSelected);

        if (!selectedLabel) {
            setDeployInProgress(false)
            return null
        }

        return selectedLabel
    }



    const handleConfirmSwitch = () => {
        setIsLoadingSwitch(true)
        handleSwitchFsVersion(newVersion)
        setIsLoadingSwitch(false)
        setIsOpenSwitch(false)
    }

    const handleSwitchFsVersion = (ver) => {
        const data = virtualFS.fs.set(ver.version)
        if (data.tabs.length > 0) {
            virtualFS.tabs.addMultiple(data.tabs)
        }
        setVersion(ver)
        setVersionsDate(ver.date)
        setPrettyVersionDate(formatDistanceToNow(new Date(ver.date), {addSuffix: true}))
    }

    const triggerBuild = async ({showOutput = false} = {}) => {
        setBuildInProgress(true)
        if (showOutput || currentSelectedTabId !== "ai-agent") {
            setSelectedTabId("output")
        }
        try {
            return await build();
        } finally {
            setBuildInProgress(false);
        }
    }

    const triggerRunTests = async ({showOutput = false} = {}) => {
        setTestsInProgress(true)
        if (showOutput || currentSelectedTabId !== "ai-agent") {
            setSelectedTabId("tests")
        }
        try {
            return await runTests();
        } finally {
            setTestsInProgress(false);
        }
    }

    const triggerDeploy = async () => {
        if (deployRequestRef.current) return;
        const requestId = `deploy-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        deployRequestRef.current = requestId;
        setDeployInProgress(true);
        setDeployStatus({progress: 5, message: "Running plugin tests…", intent: "primary"});
        // Validation failures intentionally share this boundary with operation failures.
        try {
            const tested = await triggerRunTests();
            if (!tested?.success) {
                //noinspection ExceptionCaughtLocallyJS
                throw new Error(tested?.error || "Plugin tests failed");
            }
            setDeployStatus({progress: 25, message: tested.skipped
                ? "No tests found. Compiling plugin…" : "Tests passed. Compiling plugin…", intent: "primary"});
            const compiled = await triggerBuild();
            if (compiled?.success === false) {
                //noinspection ExceptionCaughtLocallyJS
                throw new Error(compiled.error || "Compilation failed");
            }
            setDeployStatus({progress: 45, message: "Selecting signing certificate…", intent: "primary"});
            const selectedLabel = await handleRootCertificateSelection();
            if (!selectedLabel) {
                setDeployStatus({progress: 45, message: "Deployment cancelled", intent: "warning"});
                return;
            }
            const isMac = navigator.platform?.toLowerCase?.().includes("mac");
            setDeployStatus({progress: 50, message: isMac
                ? "Signing plugin. macOS may ask FDO to unlock its protected signing key in Keychain; choose Allow. The plugin does not get Keychain access."
                : "Signing plugin with the selected certificate…", intent: "primary"});
            const metadata = await virtualFS.build.getMetadata();
            if (!metadata) {
                //noinspection ExceptionCaughtLocallyJS
                throw new Error("No metadata found.");
            }
            const result = await window.electron.plugin.deployToMainFromEditor({
                requestId,
                name: virtualFS.treeObject[0].label,
                sandbox: virtualFS.sandboxName,
                installationHome: pluginDirectory !== "sandbox" ? pluginDirectory : undefined,
                entrypoint: virtualFS.build.getEntrypoint(),
                metadata,
                content: virtualFS.build.getContent(),
                packageJson: virtualFS.getLatestContent()['/package.json'],
                rootCert: selectedLabel,
            });
            if (!result.success) {
                //noinspection ExceptionCaughtLocallyJS
                throw new Error(result.error || "Deployment failed");
            }
            setDeployStatus({progress: 100, message: "Deployment complete", intent: "success"});
        } catch (error) {
            setDeployStatus((previous) => ({...previous, message: `Deployment failed: ${error.message}`, intent: "danger"}));
            publishNotification(failureNotification({source: 'builds', title: `${await workspaceNotificationName(virtualFS)}: deployment failed`, message: 'The deployment did not complete. Review the deployment output and signer, then try again.', error}));
        } finally {
            deployRequestRef.current = null;
            setDeployInProgress(false);
        }
    }

    const triggerSaveAndClose = async () => {
        setSaveAndCloseInProgress(true)
        // Validation failures intentionally share this boundary with operation failures.
        try {
            const name = virtualFS.treeObject[0].label

            const compiled = await triggerBuild();
            if (compiled?.success === false) {
                return;
            }
            let selectedLabel = await handleRootCertificateSelection()

            if (!selectedLabel) {
                return
            }

            const content = []
            virtualFS.listModels().forEach((model) => {
                const modelUri = model.uri.toString(true).replace("file://", "")
                if (modelUri.includes("/node_modules/")) {
                    return
                }
                content.push({
                    path: modelUri,
                    content: model.getValue(),
                })
            })

            const entrypoint = virtualFS.build.getEntrypoint();
            const artifactPath = `/${entrypoint}`;
            const runtimeBundle = virtualFS.build.getContent();
            if (typeof runtimeBundle !== "string" || !runtimeBundle.trim()) {
                //noinspection ExceptionCaughtLocallyJS
                throw new Error("Compilation returned no runtime bundle.");
            }
            const artifactIndex = content.findIndex(file => file.path === artifactPath);
            if (artifactIndex >= 0) content[artifactIndex] = {path: artifactPath, content: runtimeBundle};
            else content.push({path: artifactPath, content: runtimeBundle});

            const metadata = await virtualFS.build.getMetadata()
            if (!metadata) {
                (await AppToaster).show({message: "The plugin metadata is missing. Define a name, version, and author before saving.", intent: "danger"});
                return
            }

            const result = await window.electron.plugin.saveAndCloseFromEditor({
                name,
                sandbox: virtualFS.sandboxName,
                entrypoint,
                metadata,
                dir: pluginDirectory,
                installationHome: pluginDirectory !== "sandbox" ? pluginDirectory : undefined,
                rootCert: selectedLabel,
                content,
                directories: virtualFS.getDirectories(),
            })
            if (!result.success) {
                (await AppToaster).show({message: operationError(`Could not save ${await workspaceNotificationName(virtualFS)}`, result.error, "Review the plugin metadata and signer, then try again."), intent: "danger"});
                return;
            }
            localStorage.removeItem("sandbox_" + name)
        } catch (error) {
            publishNotification(failureNotification({source: "builds", title: `${await workspaceNotificationName(virtualFS)}: save failed`, message: "The plugin changes were not fully saved. Keep the editor open, check the output and disk access, then try again.", error}));
        } finally {
            setSaveAndCloseInProgress(false);
        }
    }

    useEffect(() => {
        if (versions) {
            for (const ver of versions) {
                if (ver.current) {
                    setVersion(ver)
                    setVersionsDate(ver.date)
                    setPrettyVersionDate(formatDistanceToNow(new Date(ver.date), {addSuffix: true}))
                    break
                }
            }
        }
    }, [versions]);

    useEffect(() => {
        const unsubscribe = virtualFS.notifications.subscribe("treeVersionsUpdate", setVersions)
        const unsubscribeLoading = virtualFS.notifications.subscribe("treeLoading", setTreeLoading);

        return () => {
            unsubscribe()
            unsubscribeLoading()
        }
    }, []);
    return (
        <>
            {renderOnLoadTemplates.length > 0 && (
                <SidebarSection
                    id="render-on-load"
                    title={(
                        <div className={styles["renderOnLoadSectionTitle"]}>
                            <span>Render On Load (Optional)</span>
                            <Button
                                variant="minimal"
                                size="small"
                                icon="help"
                                aria-label="Render On Load guide"
                                onClick={(event) => {
                                    event.preventDefault();
                                    event.stopPropagation();
                                    setShowRenderOnLoadGuide(true);
                                }}
                            />
                        </div>
                    )}
                    defaultCollapsed={true}
                >
                    <div className={styles["renderOnLoadSidebarSection"]}>
                        <div className="bp6-text-muted bp6-text-small">
                            Optional: inject startup UI behavior for your plugin after render.
                        </div>
                        <div className="bp6-text-small">
                            Pick a template, adjust strict mode, then apply.
                        </div>
                        <HTMLSelect
                            fill={true}
                            value={renderOnLoadTemplateId}
                            onChange={(event) => onRenderOnLoadTemplateIdChange?.(event.target.value)}
                            className={styles["renderOnLoadSidebarSelect"]}
                            aria-label="renderOnLoad template picker"
                        >
                            {renderOnLoadTemplates.map((template) => {
                                const optionLabel = `${template.label} (${template.context})`;
                                const isActionsTemplate = String(template?.source || "").includes("defineRenderOnLoadActions(");
                                return (
                                    <option key={template.id} value={template.id}>
                                        {isActionsTemplate ? `${optionLabel} • recommended for multi-binding` : optionLabel}
                                    </option>
                                );
                            })}
                        </HTMLSelect>
                        <div className={styles["renderOnLoadSidebarActions"]}>
                            {showRenderOnLoadStrictToggle && (
                                <Switch
                                    checked={renderOnLoadStrictMode}
                                    label="Strict mode"
                                    onChange={(event) => onRenderOnLoadStrictModeChange?.(event.target.checked)}
                                    className={styles["renderOnLoadSidebarStrict"]}
                                />
                            )}
                            <Button
                                fill={true}
                                icon="insert"
                                text="Apply Template"
                                onClick={onApplyRenderOnLoadTemplate}
                                loading={renderOnLoadTemplateApplying}
                                disabled={!renderOnLoadTemplateId}
                                intent={highlightRenderOnLoadRecommendation ? "primary" : "none"}
                            />
                        </div>
                        {highlightRenderOnLoadRecommendation && (
                            <div className="bp6-text-muted bp6-text-small">
                                Recommended when you bind multiple selectors/events.
                            </div>
                        )}
                        {renderOnLoadTemplateError && (
                            <div className={styles["renderOnLoadSidebarError"]} role="alert">
                                {renderOnLoadTemplateError}
                            </div>
                        )}
                    </div>
                </SidebarSection>
            )}
            <Dialog
                title="Render On Load Guide"
                isOpen={showRenderOnLoadGuide}
                onClose={() => setShowRenderOnLoadGuide(false)}
                canEscapeKeyClose={true}
                canOutsideClickClose={true}
            >
                <div className="bp6-dialog-body">
                    <p>
                        Render On Load is the post-render behavior layer for your plugin UI.
                    </p>
                    <p>
                        Use it when markup alone is not enough and you need runtime behavior such as click handlers,
                        startup initialization, or UI-to-backend messaging.
                    </p>
                    <ol>
                        <li>Choose a template that matches where code should live.</li>
                        <li>Set Strict mode based on development safety needs.</li>
                        <li>Click Apply Template to insert scaffold code into the correct file.</li>
                        <li>Implement your business logic in generated handlers.</li>
                    </ol>
                    <p>
                        <b>Template contexts:</b>
                    </p>
                    <ul>
                        <li><b>plugin-method</b>: updates your plugin class `renderOnLoad()` method in `/index.*`.</li>
                        <li><b>runtime-source</b>: creates or updates `/render.onload.ts` or `/render.onload.js`.</li>
                    </ul>
                    <p>
                        <b>Strict mode:</b> when enabled, selector mismatches and binding issues fail fast so bugs are visible
                        during development instead of silently failing at runtime.
                    </p>
                    <p>
                        <b>Recommendation:</b> for multiple UI actions, prefer `defineRenderOnLoadActions(...)` templates.
                        They keep handlers typed, reduce fragile manual listener code, and improve diagnostics.
                    </p>
                    <p>
                        If your plugin is static content only, you can ignore this section safely.
                    </p>
                </div>
                <div className="bp6-dialog-footer">
                    <div className="bp6-dialog-footer-actions">
                        <Button intent="primary" onClick={() => setShowRenderOnLoadGuide(false)}>
                            Got it
                        </Button>
                    </div>
                </div>
            </Dialog>

            <SidebarSection
              id="snapshots"
              title="Snapshots"
              defaultCollapsed={false}
            >
              <Button
                fill={true}
                intent="primary"
                icon="history"
                text="Open Snapshot Timeline…"
                onClick={() => {
                  try { window.__openSnapshotsPanel && window.__openSnapshotsPanel(); } catch (_) {}
                }}
              />
              <Divider />
              <div className="bp6-text-muted bp6-text-small" style={{ textAlign: 'center' }}>
                Use the Snapshot toolbar to create, rename, or delete snapshots.
              </div>
            </SidebarSection>

            <SidebarSection
              id="actions"
              title="Actions"
              defaultCollapsed={false}
              sticky={(
                <div>
                <ButtonGroup fill={true} vertical={true}>
                  <Button text="Run Tests" intent="warning" icon="endorsed" loading={testsInProgress} disabled={deployInProgress || buildInProgress || saveAndCloseInProgress}
                          onClick={async () => await triggerRunTests({showOutput: true})} />
                  <Button text="Compile" intent="primary" icon="build" loading={buildInProgress} disabled={deployInProgress || testsInProgress || saveAndCloseInProgress}
                          onClick={async () => await triggerBuild({showOutput: true})} />
                  <Button text="Deploy" intent="success" icon="share" loading={deployInProgress} disabled={buildInProgress || testsInProgress || saveAndCloseInProgress}
                          onClick={async () => await triggerDeploy()} />
                  <Button text="Save & Close" icon="cross" loading={saveAndCloseInProgress} disabled={deployInProgress || buildInProgress || testsInProgress}
                          onClick={async () => await triggerSaveAndClose()} />
                </ButtonGroup>
                {deployStatus && <div role="status" aria-live="polite" style={{padding: "10px 0"}}>
                    <div style={{fontSize: "12px", marginBottom: "6px"}}>{deployStatus.message}</div>
                    <ProgressBar value={deployStatus.progress / 100} intent={deployStatus.intent}
                                 animate={deployInProgress} stripes={deployInProgress}/>
                </div>}
                </div>
              )}
            >
            </SidebarSection>
            <Button fill={true} text="Live UI editor" intent="warning" icon="style" endIcon="share"
                    loading={liveUi.opening} disabled={treeLoading || isLoadingSwitch}
                    onClick={liveUi.open}/>
            {liveUi.error && <p role="alert">{liveUi.error}</p>}
            <Alert
                cancelButtonText="Cancel"
                canEscapeKeyCancel={true}
                canOutsideClickCancel={true}
                confirmButtonText="Switch"
                icon={IconNames.SWITCH}
                intent={"warning"}
                isOpen={isOpenSwitch}
                loading={isLoadingSwitch}
                onCancel={() => setIsOpenSwitch(false)}
                onConfirm={handleConfirmSwitch}
                className="bp6-dark"
            >
                <p style={{color: "white"}}>
                    Make sure to <b>create snapshot</b> before switching between versions. Unsaved changes will be
                    discarded. Proceed?
                </p>
            </Alert>
            <RootCertificateSelectionComponent
                show={showRootCertificateDialog}
                setShow={setShowRootCertificateDialog}
                rootCertificates={rootCertificates}
                rememberRef={rememberChoiceRef}
                setRememberRootCert={setRememberedRootCertificate}
                onRootSelectedCert={onRootCertificateSelected}
                setOnRootSelectedCert={setOnRootCertificateSelected}
            />
        </>
    )
}
CodeDeployActions.propTypes = {
    setSelectedTabId: PropTypes.func.isRequired,
    currentSelectedTabId: PropTypes.string,
    pluginDirectory: PropTypes.string.isRequired,
    renderOnLoadTemplates: PropTypes.array,
    renderOnLoadTemplateId: PropTypes.string,
    onRenderOnLoadTemplateIdChange: PropTypes.func,
    renderOnLoadStrictMode: PropTypes.bool,
    onRenderOnLoadStrictModeChange: PropTypes.func,
    showRenderOnLoadStrictToggle: PropTypes.bool,
    renderOnLoadTemplateApplying: PropTypes.bool,
    onApplyRenderOnLoadTemplate: PropTypes.func,
    renderOnLoadTemplateError: PropTypes.string,
    highlightRenderOnLoadRecommendation: PropTypes.bool,
}

export default CodeDeployActions;
