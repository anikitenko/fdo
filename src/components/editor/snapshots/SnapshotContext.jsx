import {operationError} from '../../../utils/desktop/notificationContent';
import React, {createContext, useCallback, useContext, useEffect, useMemo, useRef, useState} from "react";
import {Button, Callout, Dialog, DialogBody, DialogFooter, InputGroup, HotkeysTarget, useHotkeys} from "@blueprintjs/core";
import virtualFS from "../utils/VirtualFS";
import {AppToaster} from "../../AppToaster.jsx";
import * as styles from "./snapshots.module.css";

const SnapshotContext = createContext(null);
const MIN_OPERATION_INDICATOR_MS = 180;

async function ensureMinimumIndicator(startedAt, minDurationMs = MIN_OPERATION_INDICATOR_MS) {
  const elapsed = Date.now() - startedAt;
  if (elapsed < minDurationMs) {
    await new Promise((resolve) => setTimeout(resolve, minDurationMs - elapsed));
  }
}

async function waitForNextPaint() {
  await new Promise((resolve) => {
    if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(resolve);
      });
      return;
    }
    setTimeout(resolve, 16);
  });
}

export const useSnapshots = () => useContext(SnapshotContext);

export const SnapshotSwitchConfirmDialog = ({ isOpen, switching, onCancel, onSwitchAnyway, onCreateAndSwitch }) => (
  <Dialog
    isOpen={isOpen}
    onClose={onCancel}
    title="Unsaved Snapshot Changes"
    canEscapeKeyClose
    canOutsideClickClose={!switching}
  >
    <DialogBody>
      <Callout intent="warning" icon="warning-sign">
        <div className={styles["switchConfirmTitle"]}>You have changes since your last snapshot.</div>
        <div className={styles["switchConfirmCopy"]}>
          Create a new snapshot before switching if you want to keep your current file changes and open tabs.
        </div>
      </Callout>
    </DialogBody>
    <DialogFooter
      actions={
        <>
          <Button onClick={onCancel} disabled={switching}>Cancel</Button>
          <Button intent="warning" onClick={onSwitchAnyway} disabled={switching} icon="swap-vertical">
            Switch Anyway
          </Button>
          <Button intent="success" onClick={onCreateAndSwitch} disabled={switching} icon="camera">
            Create Snapshot & Switch
          </Button>
        </>
      }
    />
  </Dialog>
);

export const SnapshotProvider = ({children}) => {
  const [versions, setVersions] = useState(virtualFS.fs.list());
  const [current, setCurrent] = useState(virtualFS.fs.version());
  const [loading, setLoading] = useState(virtualFS.fs.getLoading());
  const [restoreLoading, setRestoreLoading] = useState(virtualFS.fs.getRestoreLoading());
  const [creating, setCreating] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  
  // Rename dialog state
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameFrom, setRenameFrom] = useState("");
  const [renameValue, setRenameValue] = useState("");
  const renameInputRef = useRef(null);

  // Inline confirmation banner state
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [confirmSwitchTarget, setConfirmSwitchTarget] = useState(null);

  const pendingVersionRef = useRef(null);
  const contentDisposersRef = useRef([]);

  const refreshUnsavedChanges = useCallback(() => {
    setHasUnsavedChanges(virtualFS.hasUnsavedChanges());
  }, []);
  const disposeModelChangeListeners = useCallback(() => {
    contentDisposersRef.current.forEach(disposable => disposable?.dispose?.());
    contentDisposersRef.current = [];
  }, []);
  const bindModelChangeListeners = useCallback(() => {
    disposeModelChangeListeners();
    virtualFS.listModels().forEach(model => {
      if (model?.onDidChangeContent) {
        contentDisposersRef.current.push(model.onDidChangeContent(refreshUnsavedChanges));
      }
    });
    refreshUnsavedChanges();
  }, [disposeModelChangeListeners, refreshUnsavedChanges]);

  useEffect(() => { bindModelChangeListeners(); }, [bindModelChangeListeners]);

  const resetUnsaved = refreshUnsavedChanges;

  useEffect(() => {
    const unsubA = virtualFS.notifications.subscribe("treeVersionsUpdate", setVersions);
    const unsubB = virtualFS.notifications.subscribe("treeLoading", setLoading);
    const unsubRestore = virtualFS.notifications.subscribe("restoreLoading", setRestoreLoading);
    const unsubSnapshotSaved = virtualFS.notifications.subscribe("snapshotSaved", () => {
      resetUnsaved();
      setCurrent(virtualFS.fs.version());
    });
    const unsubC = virtualFS.notifications.subscribe("snapshotError", async payload => {
      (await AppToaster).show({message: operationError("The workspace snapshot operation failed", payload?.message, "Keep the editor open and retry the snapshot operation."), intent: "danger"});
      console.error("snapshotError", payload);
      setCreating(false);
      setSwitching(false);
      pendingVersionRef.current = null;
    });
    const unsubD = virtualFS.notifications.subscribe("fileSelected", () => setCurrent(virtualFS.fs.version()));
    const unsubE = virtualFS.notifications.subscribe("treeUpdate", bindModelChangeListeners);
    return () => {
      unsubA();
      unsubB();
      unsubRestore();
      unsubSnapshotSaved();
      unsubC();
      unsubD();
      unsubE();
      disposeModelChangeListeners();
    };
  }, [bindModelChangeListeners, disposeModelChangeListeners, resetUnsaved]);

  const openRenameDialog = useCallback((fromId) => {
    if (!fromId) return;
    setRenameFrom(fromId);
    setRenameValue(fromId);
    setRenameOpen(true);
  }, []);
  const closeRenameDialog = useCallback(() => {
    setRenameOpen(false);
    setRenameFrom("");
    setRenameValue("");
  }, []);
  const renameSnapshot = useCallback(async (oldId, newId) => {
    if (!newId || newId === oldId) return false;
    const ok = virtualFS.fs.renameVersion(oldId, newId);
    if (ok) {
      (await AppToaster).show({message: `Workspace snapshot “${oldId}” renamed to “${newId}”.`, intent: "success"});
    }
    return ok;
  }, []);

  const confirmRenameDialog = useCallback(async () => {
    const proposed = (renameValue || "").trim();
    const fromId = renameFrom;
    if (!proposed || proposed === fromId) {
      closeRenameDialog();
      return;
    }
    try {
      await renameSnapshot(fromId, proposed);
    } finally {
      closeRenameDialog();
    }
  }, [renameValue, renameFrom, renameSnapshot, closeRenameDialog]);

  const createSnapshot = useCallback(async () => {
    if (creating) return null;
    const startedAt = Date.now();
    try {
      setCreating(true);
      await Promise.resolve();
      const currentVersion = virtualFS.fs.version();
      const tabs = virtualFS.tabs.get().filter((t) => t.id !== "Untitled").map((t) => ({id: t.id, active: t.active}));
      const created = virtualFS.fs.create(currentVersion.version, tabs, { quiet: true });
      // The snapshotError subscriber reports persistence failures.
      if (created.error) {
        setCreating(false);
        return null;
      }
      pendingVersionRef.current = created.version;
      resetUnsaved();
      // Enhanced toast with the Rename quick action
      const message = (
        <div className={styles["toast-row"]}>
          <span>Workspace snapshot “{created.version}” saved. Your current editor view is unchanged.</span>
          <div className={styles.toastActions}>
            <button type="button" onClick={() => switchTo(created.version)}>Switch</button>
            <button type="button" onClick={() => openRenameDialog(created.version)}>Rename</button>
          </div>
        </div>
      );
      (await AppToaster).show({ message, intent: "success" });
      await ensureMinimumIndicator(startedAt);
      setCreating(false);
      return created;
    } catch (e) {
      await ensureMinimumIndicator(startedAt);
      setCreating(false);
      (await AppToaster).show({message: operationError("Could not create the workspace snapshot", e, "Your editor remains open. Check disk access and try again."), intent: "danger"});
      return null;
    }
  }, [creating]);

  const pendingSwitch = useRef(null);
  const switchTo = useCallback(async (versionId, guard) => {
    if (!versionId) return;
    if (switching) return;
    const startedAt = Date.now();
    try {
      setSwitching(true);
      virtualFS.fs.setRestoreLoading();
      virtualFS.fs.setRestorePhase("overlay-mounted");
      await waitForNextPaint();
      virtualFS.fs.setRestorePhase("restore-start");
      if (guard && !guard()) throw new Error('The workspace changed before restore.');
      const data = virtualFS.fs.set(versionId);
      // Restore tabs atomically, filtering missing files and setting the correct active tab
      virtualFS.tabs.replaceFromSaved(data?.tabs || []);
      virtualFS.fs.setRestorePhase("tabs-restored");
      if (data?.nodeModulesPromise?.then) {
        await data.nodeModulesPromise;
      }
      resetUnsaved();
      (await AppToaster).show({message: `Workspace snapshot “${versionId}” restored in the editor.`, intent: "primary"});
      return true;
    } catch (e) {
      (await AppToaster).show({message: operationError(`Could not restore snapshot “${versionId}”`, e, "Review the editor before making further changes."), intent: "danger"});
    } finally {
      await ensureMinimumIndicator(startedAt);
      setSwitching(false);
      pendingVersionRef.current = null;
    }
  }, [switching]);

  // Request switch will gate via inline banner if there are unsaved edits
  const requestSwitch = useCallback((versionId, guard) => {
    if (!versionId || pendingSwitch.current || switching) return Promise.resolve(false);
    if (!hasUnsavedChanges) return switchTo(versionId, guard);
    return new Promise(resolve => {
      pendingSwitch.current = {resolve, guard};
      setConfirmSwitchTarget(versionId);
    });
  }, [hasUnsavedChanges, switchTo, switching]);

  const confirmSwitchCancel = useCallback(() => {
    pendingSwitch.current?.resolve(false);
    pendingSwitch.current = null;
    setConfirmSwitchTarget(null);
  }, []);
  const confirmSwitchProceed = useCallback(async () => {
    const pending = pendingSwitch.current;
    setConfirmSwitchTarget(null);
    const restored = confirmSwitchTarget && await switchTo(confirmSwitchTarget, pending?.guard);
    pending?.resolve(!!restored);
    pendingSwitch.current = null;
  }, [confirmSwitchTarget, switchTo]);
  const confirmSwitchCreateAndSwitch = useCallback(async () => {
    const created = await createSnapshot();
    if (!created) return null;
    await confirmSwitchProceed();
    return created;
  }, [createSnapshot, confirmSwitchProceed]);

  const deleteSnapshot = useCallback(async (id) => {
    const ok = virtualFS.fs.deleteVersion(id);
    if (ok) {
      (await AppToaster).show({message: `Workspace snapshot “${id}” deleted.`, intent: "success"});
      // If deleted current, switch to latest
      const latest = virtualFS.fs.version();
      setCurrent(latest);
    }
    return ok;
  }, []);

  const openPanel = useCallback(() => setPanelOpen(true), []);
  const closePanel = useCallback(() => setPanelOpen(false), []);

  // Expose safe legacy entry points. Consumers outside this provider can open
  // the timeline or request a switch without bypassing the unsaved-change gate.
  useEffect(() => {
    try {
      window.__openSnapshotsPanel = () => setPanelOpen(true);
      window.__requestSnapshotSwitch = requestSwitch;
    } catch (_) {}
    return () => {
      try {
        if (window.__openSnapshotsPanel) delete window.__openSnapshotsPanel;
        if (window.__requestSnapshotSwitch) delete window.__requestSnapshotSwitch;
      } catch (_) {}
    };
  }, [requestSwitch]);

  // Hotkeys
  const hotkeys = useMemo(() => [{
    combo: "mod+shift+s",
    group: "Snapshots",
    label: "Create snapshot",
    onKeyDown: () => { void createSnapshot(); },
    preventDefault: true,
    global: true,
  }], [createSnapshot]);
  const {handleKeyDown, handleKeyUp} = useHotkeys(hotkeys);

  const value = useMemo(() => ({
    versions, current, loading, restoreLoading, creating, switching, panelOpen,
    createSnapshot, switchTo, requestSwitch, renameSnapshot, deleteSnapshot,
    openPanel, closePanel,
    hasUnsavedChanges, confirmSwitchTarget,
    confirmSwitchCancel, confirmSwitchProceed, confirmSwitchCreateAndSwitch
  }), [versions, current, loading, restoreLoading, creating, switching, panelOpen, createSnapshot, switchTo, requestSwitch, renameSnapshot, deleteSnapshot, openPanel, closePanel, hasUnsavedChanges, confirmSwitchTarget, confirmSwitchCancel, confirmSwitchProceed, confirmSwitchCreateAndSwitch]);

  return (
    <HotkeysTarget hotkeys={hotkeys}>
      {({ handleKeyDown: hkDown, handleKeyUp: hkUp }) => (
        <div
          className={styles["snapshot-provider-root"]}
          onKeyDown={(e) => { hkDown(e); handleKeyDown(e); }}
          onKeyUp={(e) => { hkUp(e); handleKeyUp(e); }}
        >
          <SnapshotContext.Provider value={value}>
            {children}
            <Dialog
              isOpen={renameOpen}
              onClose={closeRenameDialog}
              title="Rename snapshot"
              canEscapeKeyClose
              canOutsideClickClose
            >
              <DialogBody>
                <div style={{ marginBottom: 8 }}>Enter a new name for snapshot <strong>{renameFrom}</strong>:</div>
                <InputGroup
                  value={renameValue}
                  onChange={(e) => setRenameValue(e.target.value)}
                  inputRef={renameInputRef}
                  placeholder="New snapshot name"
                  autoFocus
                  onKeyDown={(e) => {
                    if (e.key === "Enter") { e.preventDefault(); void confirmRenameDialog(); }
                    if (e.key === "Escape") { e.preventDefault(); closeRenameDialog(); }
                  }}
                />
              </DialogBody>
              <DialogFooter
                actions={
                  <>
                    <Button onClick={closeRenameDialog}>Cancel</Button>
                    <Button intent="primary" onClick={confirmRenameDialog} disabled={!renameValue || renameValue.trim() === renameFrom}>
                      Save
                    </Button>
                  </>
                }
              />
            </Dialog>
            <SnapshotSwitchConfirmDialog
              isOpen={!!confirmSwitchTarget}
              switching={switching}
              onCancel={confirmSwitchCancel}
              onSwitchAnyway={confirmSwitchProceed}
              onCreateAndSwitch={confirmSwitchCreateAndSwitch}
            />
          </SnapshotContext.Provider>
        </div>
      )}
    </HotkeysTarget>
  );
};
