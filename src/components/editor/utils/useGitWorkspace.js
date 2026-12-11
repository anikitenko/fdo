import { useEffect, useRef, useState } from 'react';
import { editable } from '../../../utils/git/workspace/editable.cjs';
import virtualFS from './VirtualFS';
import { createVirtualFile } from './createVirtualFile';
import { reconcileSource } from './gitWorkspaceSync';
import * as styles from '../SourceControl.module.css';

export const models = {
    read: (name) => virtualFS.getFileContent('/' + name),
    remove: (name) => virtualFS.deleteFile('/' + name, { exact: true }),
    write(name, value) {
        if (virtualFS.files['/' + name]) virtualFS.setFileContent('/' + name, value);
        else
            createVirtualFile('/' + name, value, undefined, false, false, undefined, {
                suppressDefaultSelection: true,
            });
    },
};
export function openFile(name) {
    const id = '/' + name;
    const file = virtualFS.getTreeObjectItemById(id);
    if (file) {
        virtualFS.selectProjectPath(id);
        virtualFS.tabs.add(file);
        virtualFS.notifications.addToQueue('fileSelected', file);
    }
}
export async function call(action, fields = {}) {
    const result = await window.electron.workspaceGit.request({ action, ...fields });
    if (!result.ok) throw new Error(result.error);
    return result.cancelled ? null : result.value;
}

export function useGitWorkspace(editor, activePath) {
    const [folder, setFolder] = useState(''),
        [status, setStatus] = useState(null);
    const [activity, setActivity] = useState(''),
        [error, setError] = useState('');
    const [history, setHistory] = useState(null),
        [historyError, setHistoryError] = useState(''),
        [branches, setBranches] = useState([]);
    const [view, setView] = useState({ disk: new Map(), conflicts: new Set() });
    const baseline = useRef(view),
        locked = useRef(false),
        cancelRequested = useRef(false),
        pending = useRef(new Set());
    const refresh = useRef(null),
        mounted = useRef(true);
    const [, setTreeRevision] = useState(0);
    const [lines, setLines] = useState([]);
    const active = activePath?.replace(/^\//, '');
    function update(next) {
        baseline.current = next;
        setView(next);
    }
    function sync(data) {
        update(reconcileSource(baseline.current.disk, data.files, models, baseline.current.conflicts));
    }
    async function load(scan, names = []) {
        if (names.length && !scan) {
            const changes = await call('changedFiles', { names });
            const disk = new Map(baseline.current.disk);
            for (const { name, content } of changes) {
                if (content === null) disk.delete(name);
                else disk.set(name, content);
            }
            sync({ files: Array.from(disk, ([name, content]) => ({ name, content })) });
        }
        if (scan) sync(await call('snapshot'));
        let state;
        try {
            state = await call('status');
        } catch (error) {
            setStatus(null);
            setLines([]);
            throw error;
        }
        setStatus(state);
        setBranches(state.repository ? await call('branches') : []);
        setHistoryError('');
        try {
            setHistory(state.repository ? await call('history') : []);
        } catch (error) {
            setHistory(null);
            setHistoryError(error.message);
        }
        const name = [state.prefix, active].filter(Boolean).join('/');
        const changed = active && state.files.some((f) => f.name === name);
        const ranges = changed ? await call('lines', { name }) : [];
        setLines(ranges.map((range) => ({ ...range, path: activePath })));
    }
    async function run(fn, label = 'Refreshing repository') {
        if (locked.current) return;
        locked.current = true;
        cancelRequested.current = false;
        setActivity(label);
        setError('');
        try {
            await fn();
        } catch (e) {
            setError(e.message);
        } finally {
            locked.current = false;
            setActivity('');
            if (mounted.current && pending.current.size) queueMicrotask(() => refresh.current());
        }
    }
    refresh.current = () => {
        if (locked.current || !folder) return;
        const names = [...pending.current].filter((k) => k.startsWith('file:')).map((k) => k.slice(5));
        const scan =
            names.length > 16 ||
            names.some((name) => !baseline.current.disk.has(name)) ||
            pending.current.has('source') ||
            pending.current.has('reconnect');
        pending.current.clear();
        run(() => load(scan, names));
    };
    useEffect(() => {
        mounted.current = true;
        const unsubscribe = window.electron?.workspaceGit?.onChanged((kinds) => {
            kinds.forEach((k) => pending.current.add(k));
            refresh.current();
        });
        return () => {
            mounted.current = false;
            unsubscribe?.();
        };
    }, []);
    useEffect(() => {
        if (folder) {
            pending.current.add('git');
            refresh.current();
        }
    }, [activePath, folder]);
    useEffect(() => {
        if (!editor?.createDecorationsCollection || editor.getModel()?.uri.path !== activePath) return;
        const collection = editor.createDecorationsCollection(
            lines
                .filter((l) => l.path === activePath)
                .map((l) => ({
                    range: {
                        startLineNumber: l.line,
                        startColumn: 1,
                        endLineNumber: l.line + l.count - 1,
                        endColumn: 1,
                    },
                    options: { isWholeLine: true, linesDecorationsClassName: styles[l.kind] },
                })),
        );
        return () => collection.clear();
    }, [editor, lines, activePath]);
    useEffect(() => {
        if (!folder) return;
        let timer;
        const redraw = () => {
            clearTimeout(timer);
            timer = setTimeout(() => setTreeRevision((revision) => revision + 1), 120);
        };
        const offTree = virtualFS.notifications.subscribe('treeUpdate', redraw);
        const offContent = virtualFS.notifications.subscribe('fileContentChanged', redraw);
        return () => {
            clearTimeout(timer);
            offTree?.();
            offContent?.();
        };
    }, [folder]);
    const dirty = folder
        ? Object.entries(virtualFS.files)
              .filter(([key, file]) => {
                  const name = key.slice(1);
                  return (
                      editable(name) &&
                      typeof file.content === 'string' &&
                      file.content !== view.disk.get(name)
                  );
              })
              .map(([key]) => key.slice(1))
        : [];
    async function saveFile(name, deletion = false) {
        if (baseline.current.conflicts.has(name)) throw new Error('Review the disk conflict before saving.');
        const content = models.read(name) ?? null;
        if (deletion !== (content === null))
            throw new Error('The editor file changed. Review its current state before saving.');
        const previous = baseline.current.disk;
        const result = await call('save', { name, content, expected: previous.get(name) ?? null });
        if (result === null) return false;
        if (content === null) previous.delete(name);
        else previous.set(name, content);
        return true;
    }
    return {
        dirty,
        folder,
        status,
        history,
        historyError,
        branches,
        busy: Boolean(activity),
        activity,
        error,
        run,
        async cancel() {
            cancelRequested.current = true;
            try {
                await call('cancel');
            } catch (error) {
                setError(error.message);
            }
        },
        load,
        view,
        active,
        connect: () =>
            run(async () => {
                const data = await call('connect');
                if (!data) return;
                sync(data);
                setFolder(data.name);
            }, 'Connecting folder'),
        disconnect: () =>
            run(async () => {
                await call('disconnect');
                pending.current.clear();
                update({ disk: new Map(), conflicts: new Set() });
                setHistory(null);
                setHistoryError('');
                setFolder('');
                setStatus(null);
                setLines([]);
            }),
        save: (name = active, deletion = false) =>
            run(async () => {
                await saveFile(name, deletion);
                await load(true);
            }, 'Saving file'),
        saveAll: () =>
            run(async () => {
                let saved = 0;
                const failures = [];
                let attempted = 0;
                for (const name of dirty) {
                    if (cancelRequested.current) break;
                    attempted++;
                    try {
                        if (await saveFile(name)) saved++;
                        else failures.push(name + ' (cancelled)');
                    } catch (error) {
                        failures.push(name + ' — ' + error.message);
                    }
                }
                await load(true);
                if (attempted < dirty.length)
                    failures.push(dirty.length - attempted + ' skipped after cancellation.');
                if (failures.length) {
                    throw new Error('Saved ' + saved + ' of ' + dirty.length + '. ' + failures.join('; '));
                }
            }, 'Saving files'),
        resolve(name, useDisk) {
            if (useDisk) {
                if (view.disk.has(name)) models.write(name, view.disk.get(name));
                else models.remove(name);
            } else openFile(name);
            const conflicts = new Set(view.conflicts);
            conflicts.delete(name);
            update({ ...view, conflicts });
        },
    };
}
