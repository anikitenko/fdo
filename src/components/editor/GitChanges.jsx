import React, { useState } from 'react';
import { Icon, PopoverNext } from '@blueprintjs/core';
import { FdoMenuSurface } from '../common/FdoContextMenu';
import { ProjectFileIcon } from './ProjectFileIcon';
import * as styles from './SourceControl.module.css';
import { getIconForFile } from './utils/fileIcons';

const meanings = {
    M: 'Modified',
    A: 'Added',
    D: 'Deleted',
    R: 'Renamed',
    C: 'Copied',
    T: 'Type changed',
    U: 'Conflict',
    '?': 'Untracked',
};

export default function GitChanges({ staged, conflicts, files, busy, onDiff, onAction, onOpen }) {
    const [expanded, setExpanded] = useState(!staged);
    const [selected, setSelected] = useState(new Set());
    const [context, setContext] = useState(null);
    const op = staged ? 'unstage' : 'stage';
    const label = staged ? 'Unstage' : 'Stage';
    const title = conflicts ? 'Merge conflicts' : staged ? 'Staged changes' : 'Changes';
    const eligible = files.filter((f) => !f.conflict);
    const chosen = eligible.filter((f) => selected.has(f.name));
    const batch = chosen.length ? chosen : eligible;
    function toggle(name) {
        setSelected((previous) => {
            const next = new Set(previous);
            if (next.has(name)) next.delete(name);
            else next.add(name);
            return next;
        });
    }
    return (
        <section className={styles.group} aria-label={title}>
            <div className={styles.groupHeader}>
                <button
                    className={styles.sectionToggle}
                    aria-expanded={expanded}
                    aria-description={files.length + (files.length === 1 ? ' file' : ' files')}
                    onClick={() => setExpanded(!expanded)}
                >
                    <Icon icon={expanded ? 'chevron-down' : 'chevron-right'} size={13} />
                    {title}
                    <span aria-hidden="true" className={styles.count}>
                        {files.length}
                    </span>
                </button>
                {batch.length > 0 && (
                    <button
                        className={styles.batch}
                        disabled={busy || batch.length > 256}
                        title={label + (chosen.length ? ' selected' : ' all')}
                        aria-label={label + (chosen.length ? ' selected' : ' all')}
                        onClick={() => onAction(op, { files: batch.map((f) => f.name) })}
                    >
                        <Icon icon={staged ? 'minus' : 'plus'} size={12} />
                    </button>
                )}
            </div>
            {expanded &&
                files.map((file) => {
                    const { name, conflict } = file;
                    const split = name.lastIndexOf('/');
                    const mark = conflict ? 'U' : staged ? file.index : file.worktree;
                    return (
                        <div
                            key={name}
                            className={styles.fileRow}
                            data-selected={selected.has(name)}
                            onContextMenu={(e) => {
                                e.preventDefault();
                                setContext(name);
                            }}
                            onKeyDown={(e) => {
                                if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
                                    e.preventDefault();
                                    setContext(name);
                                }
                            }}
                        >
                            <button
                                className={styles.fileIcon}
                                aria-label={'Select ' + name}
                                aria-pressed={selected.has(name)}
                                disabled={conflict}
                                onClick={() => toggle(name)}
                            >
                                {selected.has(name) ? (
                                    <Icon icon="tick" size={14} />
                                ) : (
                                    <img
                                        src={'static://assets/icons/files/' + getIconForFile(name)}
                                        width="16"
                                        height="16"
                                        alt=""
                                    />
                                )}
                            </button>
                            <PopoverNext
                                enforceFocus={false}
                                shouldReturnFocusOnClose
                                arrow={false}
                                isOpen={context === name}
                                onClose={() => setContext(null)}
                                placement="bottom-start"
                                targetTagName="div"
                                className={styles.pathTarget}
                                content={
                                    <FdoMenuSurface
                                        label={'Actions for ' + name}
                                        title={name.slice(split + 1)}
                                        detail={split >= 0 ? name.slice(0, split) : ''}
                                        icon={<ProjectFileIcon path={name} size={20}/>}
                                        scheme="dark"
                                        onClose={() => setContext(null)}
                                        groups={[
                                            {name: 'Review', items: [
                                                {text: 'Open in editor', icon: 'openFile', disabled: !onOpen(file), run: () => onOpen(file)?.()},
                                                {text: 'View diff', icon: 'diff', disabled: busy || conflict, run: () => onDiff(file, staged)},
                                            ]},
                                            {name: 'Discard', items: staged ? [] : [
                                                {text: 'Discard disk changes…', icon: 'undo', danger: true,
                                                    disabled: busy || conflict || !['M', 'D'].includes(mark),
                                                    run: () => onAction('discard', {files: [name]})},
                                            ]},
                                        ]}
                                    />
                                }
                            >
                                <button
                                    aria-disabled={busy && !conflict}
                                    className={styles.filePath}
                                    title={name}
                                    aria-label={(conflict ? 'Actions for ' : 'Diff ') + name}
                                    onClick={() => {
                                        if (conflict) setContext(name);
                                        else if (!busy) onDiff(file, staged);
                                    }}
                                >
                                    <span>{name.slice(split + 1)}</span>
                                    {split >= 0 && <small>{name.slice(0, split)}</small>}
                                </button>
                            </PopoverNext>
                            <span
                                className={styles.mark}
                                data-status={mark}
                                title={meanings[mark]}
                                aria-label={meanings[mark]}
                            >
                                {mark === '?' ? 'U' : conflict ? '!' : mark}
                            </span>
                            <button
                                className={styles.iconButton}
                                aria-label={label + ' ' + name}
                                title={label + ' ' + name}
                                disabled={busy || conflict}
                                onClick={() => onAction(op, { files: [name] })}
                            >
                                <Icon icon={staged ? 'minus' : 'plus'} size={12} />
                            </button>
                        </div>
                    );
                })}
        </section>
    );
}
