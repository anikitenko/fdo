import React, {useEffect, useMemo, useState} from "react";
import {Button, Icon, Menu, MenuDivider, MenuItem, PopoverNext as Popover, InputGroup, Tag} from "@blueprintjs/core";
import {useSnapshots} from "./SnapshotContext.jsx";
import * as toolbar from "../EditorToolbar.module.css";
import * as styles from "./snapshots.module.css";

const RecentMenu = ({versions, onSwitch, onRename, onDelete, openPanel}) => {
  const [renameId, setRenameId] = useState(null);
  const [renameValue, setRenameValue] = useState("");

  const handleRenameConfirm = (versionId) => {
    onRename(versionId, renameValue.trim());
    setRenameId(null);
  };

  return (
    <Menu className={styles["timeline-menu"]} data-testid="recent-menu">
      {versions.sort((a, b) => new Date(b.date) - new Date(a.date)).slice(0, 8).map(v => (
        <MenuItem
          key={v.version}
          text={
            <div className={styles["menu-item-row"]}>
              <span>{v.version}</span>
              {v.current ? <Tag intent="primary" minimal round>current</Tag> : null}
            </div>
          }
          labelElement={<span style={{opacity:0.7}}>{new Date(v.date).toLocaleTimeString()}</span>}
          onClick={() => onSwitch(v.version)}
        >
          {/* Inline actions for better testability and UX */}
          {renameId === v.version ? (
            <div className={styles["rename-inline"]} onClick={(e)=>e.stopPropagation()}>
              <InputGroup autoFocus value={renameValue} onChange={(e)=>setRenameValue(e.target.value)} rightElement={
                <Button variant={"minimal"} intent="success" icon="tick" onClick={() => handleRenameConfirm(v.version)}/>
              }/>
            </div>
          ) : (
            <Button variant={"minimal"} icon="edit" text="Rename" onClick={(e)=>{ e.stopPropagation(); setRenameId(v.version); setRenameValue(v.version); }} />
          )}
          <Button data-testid={`snapshot-delete-${v.version}`} variant={"minimal"} icon="trash" intent="danger" text="Delete" onClick={(e)=>{ e.stopPropagation(); onDelete(v.version); }} />
        </MenuItem>
      ))}
      <MenuDivider />
      <MenuItem icon="history" text="Open timeline…" onClick={openPanel} />
    </Menu>
  );
};

export const SnapshotToolbarActions = () => {
  const {
    versions, creating, loading, restoreLoading, switching, createSnapshot, requestSwitch, renameSnapshot, deleteSnapshot, openPanel,
    hasUnsavedChanges,
  } = useSnapshots();

  const recent = useMemo(() => versions, [versions]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (open && (switching || restoreLoading || creating)) {
      setOpen(false);
    }
  }, [open, switching, restoreLoading, creating]);

  const status = creating ? "Saving snapshot…" : loading && versions.length === 0 ? "Loading snapshots…" : "";
  const warning = hasUnsavedChanges ? "Unsaved changes" : undefined;

  return (
    <div className={toolbar.actions} role="group" aria-label="Snapshots">
      <Button className={`${toolbar.control} ${toolbar.snapshot}`} variant="minimal"
        icon={<Icon icon="camera" size={14}/>} intent={hasUnsavedChanges ? "warning" : "success"}
        title={status || (warning ? "Create snapshot with unsaved changes" : "Create snapshot")}
        aria-label="Snapshot" aria-description={warning} loading={creating} disabled={switching}
        onClick={() => createSnapshot()}>
        Snapshot
      </Button>
      <div className={toolbar.history}>
        <Popover content={<RecentMenu versions={recent} onSwitch={requestSwitch} onRename={renameSnapshot} onDelete={deleteSnapshot} openPanel={openPanel} />}
          placement="bottom-end" usePortal={true} isOpen={open} onInteraction={setOpen}>
          <Button className={toolbar.control} variant="minimal" intent={hasUnsavedChanges ? "warning" : "primary"}
            icon={<Icon icon={hasUnsavedChanges ? "warning-sign" : "time"} size={14}/>}
            endIcon={<Icon icon="chevron-down" size={12}/>} disabled={switching}
            title={warning ? "Recent snapshots (unsaved changes)" : "Recent snapshots"}
            aria-label="Recent" aria-description={warning} aria-haspopup="menu" aria-expanded={open}>
            Recent
          </Button>
        </Popover>
        <Button className={toolbar.control} variant="minimal" icon={<Icon icon="timeline-events" size={14}/>}
          title="Snapshot timeline" aria-label="Timeline" onClick={openPanel} disabled={switching}>
          Timeline
        </Button>
      </div>
      <span className={toolbar.status} role="status">{status}</span>
    </div>
  );
};

export default SnapshotToolbarActions;
