import React, { useEffect, useRef } from 'react';
import * as monaco from 'monaco-editor';
import { Button, Dialog, DialogBody, DialogFooter } from '@blueprintjs/core';
import getLanguage from './utils/getLanguage';

function DiffSurface({ diff }) {
    const target = useRef(null);
    useEffect(() => {
        const original = monaco.editor.createModel(diff.before, getLanguage(diff.name));
        const modified = monaco.editor.createModel(diff.after, getLanguage(diff.name));
        const editor = monaco.editor.createDiffEditor(target.current, {
            readOnly: true,
            automaticLayout: true,
            renderSideBySide: false,
        });
        editor.setModel({ original, modified });
        return () => {
            editor.dispose();
            original.dispose();
            modified.dispose();
        };
    }, [diff]);
    return <div ref={target} style={{ height: '65vh' }} />;
}
export default function WorkspaceDiff({ diff, onClose, onApprove }) {
    return (
        <Dialog isOpen={!!diff} title={diff?.title} style={{ width: '80vw' }} onClose={onClose}>
            <DialogBody>{diff && <DiffSurface diff={diff} />}</DialogBody>
            {onApprove && <DialogFooter actions={<><Button text="Back" onClick={onClose}/><Button intent="primary" text="Approve and run validation" onClick={onApprove}/></>}/>}
        </Dialog>
    );
}
