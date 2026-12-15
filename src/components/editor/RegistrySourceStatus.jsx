import React, {useEffect, useState} from 'react';
import * as toolbar from './EditorToolbar.module.css';
import {Button, Classes, Dialog, DialogBody, DialogFooter, Icon} from '@blueprintjs/core';
import virtualFS from './utils/VirtualFS';
import {readPublishingReport} from './utils/publishingValidation';

const events = ['fileContentChanged', 'fileCreated', 'fileRemoved', 'workspacePathsChanged',
    'snapshotSwitched', 'snapshotSaved', 'restoreLoading'];

export default function RegistrySourceStatus() {
    const [report, setReport] = useState(null);
    const [open, setOpen] = useState(false);
    const [copy, setCopy] = useState('');
    const [revision, setRevision] = useState(0);
    useEffect(() => {
        let generation = 0, timer;
        const refresh = () => {
            const current = ++generation;
            clearTimeout(timer);
            setReport(null);
            setCopy('');
            timer = setTimeout(async () => {
                try {
                    const files = Object.entries(virtualFS.getLatestContent())
                        .filter(([path]) => !path.startsWith('/node_modules/') && !path.startsWith('/dist/'))
                        .map(([path, content]) => ({path, content}));
                    const result = await readPublishingReport(files, window.electron.plugin?.checkPublishing);
                    if (current === generation) setReport(result);
                } catch {
                    if (current === generation) setReport({unavailable: true});
                }
            }, 600);
        };
        const dispose = events.map(name => virtualFS.notifications.subscribe(name, refresh));
        refresh();
        return () => {
            ++generation;
            clearTimeout(timer);
            dispose.forEach(fn => fn?.());
        };
    }, [revision]);
    const label = !report ? 'Checking registry source…' : report.unavailable ? 'Registry check unavailable'
        : report.valid ? 'Registry source check passed' : 'Registry publishing check failed';
    const errors = report?.errors || [];
    const copyReport = async () => {
        try {
            await navigator.clipboard.writeText([label, ...errors, ...(report.notes || [])].join('\n'));
            setCopy('Copied');
        } catch { setCopy('Copy failed'); }
    };
    function finding(message, index) {
        const location = message.match(/^(?:[A-Z_]+: )?(.+?):(\d+):(\d+):/);
        const path = location ? '/' + location[1] : /package\.json|fdo\.compatibility/i.test(message) ? '/package.json' : '';
        const line = Number(location?.[2] || 1), column = Number(location?.[3] || 1);
        const reveal = () => {
            setOpen(false);
            virtualFS.revealPath(path);
            virtualFS.setTreeObjectItemBool(path, 'isSelected');
            virtualFS.notifications.addToQueue('revealLocation', {id: path, options: {selection: {
                startLineNumber: line, endLineNumber: line, startColumn: column, endColumn: column + 1,
            }}});
        };
        return <li key={index} style={{marginBottom: 8, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'}}>
            {path && virtualFS.getTreeObjectItemById(path) &&
                <Button size="small" variant="minimal" icon="locate" onClick={reveal} aria-label={'Go to ' + path + ' line ' + line}/>}
            {message}
        </li>;
    }
    return <>
        <button type="button" className={`${toolbar.control} ${toolbar.registry}`}
            data-state={!report ? 'checking' : report.valid ? 'passed' : 'warning'}
            title={label} aria-label={label} aria-haspopup="dialog"
            aria-description={errors.length ? errors.length + (errors.length === 1 ? ' issue' : ' issues') : undefined}
            onClick={() => setOpen(true)}>
            <Icon icon={!report ? 'time' : report.valid ? 'tick-circle' : 'warning-sign'} size={14}/>
            <span className={toolbar.label}>Registry</span>
            {errors.length > 0 && <span className={toolbar.count}>{errors.length}</span>}
        </button>
        <Dialog isOpen={open} title="Registry source check" className={Classes.DARK} onClose={() => setOpen(false)}
            style={{width: 640, maxWidth: '95vw'}}>
            <DialogBody>
                <strong>{label}</strong>
                <p>Checks the current editor files, including unsaved changes. Export checks the installed files again. Signing and server checks are separate.</p>
                {report?.unavailable && <p>Retry or run <code>fdo validate . --publishing --json</code> in the plugin directory.</p>}
                {errors.length > 0 && <ol style={{maxHeight: '42vh', overflow: 'auto'}}>{errors.map(finding)}</ol>}
                {report?.notes?.map(note => <p className={Classes.TEXT_MUTED} key={note}>{note}</p>)}
            </DialogBody>
            <DialogFooter actions={<>
                <Button onClick={() => setRevision(value => value + 1)}>Recheck</Button>
                <Button disabled={!report || report.unavailable} icon="clipboard" onClick={copyReport}>{copy || 'Copy report'}</Button>
            </>}/>
        </Dialog>
    </>;
}
