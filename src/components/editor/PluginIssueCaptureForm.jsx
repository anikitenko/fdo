import {FdoActionBar} from '../common/FdoActionBar';
import {FdoSectionGroup} from '../common/FdoSections';
import WorkspacePathInput from './WorkspacePathInput';
import {FdoButton, FdoStatusBadge} from '../common/FdoControls';
import {FdoField} from '../common/FdoField';
import {FdoNotification} from '../common/FdoFeedback';
import {AssistantInput} from './AssistantInput';
import React, {useRef} from 'react';
import {captureEvidencePreview} from './utils/pluginIssueCapture';
import * as styles from './PluginIssueCaptureForm.module.css';

export function IssueFields({files, draft, errors, disabled, onChange}) {
    return <>
        <FdoSectionGroup title="Issue details" icon="edit">
            <FdoField label="Title" error={errors.title}>
                <AssistantInput value={draft.title} disabled={disabled} autoComplete="off"
                    onChange={event => onChange?.({title: event.target.value})}/>
            </FdoField>
            <FdoField label="Priority">
                <AssistantInput as="select" value={draft.priority} disabled={disabled}
                    onChange={event => onChange?.({priority: event.target.value})}>
                    <option value="low">Low</option>
                    <option value="normal">Normal</option>
                    <option value="high">High</option>
                </AssistantInput>
            </FdoField>
            <FdoField label="What happened" description="Optional. Describe how to reproduce the issue.">
                <AssistantInput as="textarea" rows={3} value={draft.observed} disabled={disabled}
                    onChange={event => onChange?.({observed: event.target.value})}/>
            </FdoField>
            <FdoField label="Acceptance criteria" description="Optional expected behavior.">
                <AssistantInput as="textarea" rows={3} value={draft.expected} disabled={disabled}
                    onChange={event => onChange?.({expected: event.target.value})}/>
            </FdoField>
        </FdoSectionGroup>
        <FdoSectionGroup title="Related files" icon="folder-open">
            <FdoField label="File paths" error={errors.paths} description="Type to find a workspace file or enter a relative path. One per line.">
                <WorkspacePathInput files={files} multiline value={draft.paths} disabled={disabled}
                    onChange={paths => onChange?.({paths})}/>
            </FdoField>
        </FdoSectionGroup>
    </>;
}

export function PluginIssueEvidencePicker({
    items = [], disabled, screenshotDraft, onInspect, onRedact, onRemove, onSelectScreenshot, onConfirmScreenshot, onCancelScreenshot,
}) {
    const fileRef = useRef(null);
    const visible = items.filter(item => !item.removed);
    return <FdoSectionGroup title="Evidence" icon="paperclip" aria-label="Evidence picker">
        <p className={styles.hint}>Inspect, redact or remove proposed evidence. Evidence stays on this device.</p>
        {!visible.length && <p className={styles.hint}>No evidence is proposed. A title is enough to save.</p>}
        {visible.map(item => <article key={item.id} className={styles.item}>
            <div className={styles.meta}>
                <strong>{String(item.kind || 'manual').replaceAll('_', ' ')}</strong>
                <FdoStatusBadge>{item.snapshot === false ? 'Live reference' : 'Snapshot'}</FdoStatusBadge>
                {item.expired && <span>Expired</span>}
            </div>
            {item.kind === 'screenshot' && item.previewUrl ?
                <figure className={styles.preview}>
                    <figcaption>{item.description || 'Screenshot preview'}</figcaption>
                    <img alt={item.description || 'Screenshot preview'} src={item.previewUrl}/>
                </figure> :
                <pre>{captureEvidencePreview(item) || 'No preview is available.'}</pre>}
            <div className={styles.evidenceActions}>
                <FdoButton type="button" disabled={disabled} onClick={() => onInspect?.(item)}>Inspect</FdoButton>
                <FdoButton type="button" disabled={disabled} onClick={() => onRedact?.(item, !item.redact)}>
                    {item.redact ? 'Show original' : 'Redact'}
                </FdoButton>
                <FdoButton type="button" disabled={disabled} onClick={() => onRemove?.(item)}>Remove</FdoButton>
            </div>
        </article>)}
        <div className={styles.evidenceActions}>
            <FdoButton type="button" disabled={disabled} onClick={() => fileRef.current?.click()}>Capture screenshot</FdoButton>
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden
                aria-label="Select screenshot" onChange={event => {
                    const file = event.target.files?.[0];
                    event.target.value = '';
                    if (file) onSelectScreenshot?.(file);
                }}/>
        </div>
        {screenshotDraft && <div className={styles.item} role="group" aria-label="Screenshot preview">
            <p className={styles.hint}>Review this screenshot before attaching it. Capturing requires this deliberate selection.</p>
            <figure className={styles.preview}>
                <figcaption>{screenshotDraft.description || 'Selected screenshot'}</figcaption>
                <img alt={screenshotDraft.description || 'Selected screenshot'} src={screenshotDraft.previewUrl}/>
            </figure>
            <div className={styles.evidenceActions}>
                <FdoButton primary type="button" disabled={disabled} onClick={onConfirmScreenshot}>Use screenshot</FdoButton>
                <FdoButton type="button" disabled={disabled} onClick={onCancelScreenshot}>Discard screenshot</FdoButton>
            </div>
        </div>}
    </FdoSectionGroup>;
}

export default function PluginIssueCaptureForm({
    pluginName = 'Untitled plugin', sourceLabel = 'Manual', draft, errors = {}, disabled,
    files, inDialog = false, evidence = [], screenshotDraft, reviewNotice, linkedIssue, savedIssue, inspected,
    onChange, onInspect, onRedact, onRemove, onSelectScreenshot, onConfirmScreenshot, onCancelScreenshot,
    onSubmit, onCancel, onOpenIssue, onReturn, onAddEvidence, onCreateDistinct, submitLabel = 'Save issue',
}) {
    if (savedIssue) {
        return <div className={styles.form} role="status">
            <h2>Issue saved</h2>
            <p className={styles.plugin}>#{savedIssue.number} · {savedIssue.title}</p>
            <p className={styles.hint}>Saved locally for {pluginName}. No request was sent.</p>
            <FdoActionBar label="Saved issue actions" primary={
                <FdoButton primary type="button" onClick={() => onOpenIssue?.(savedIssue)}>Open issue</FdoButton>
            }>
                <FdoButton type="button" onClick={onReturn}>Return</FdoButton>
            </FdoActionBar>
        </div>;
    }
    return <form className={styles.form} aria-label="Capture issue" onSubmit={event => {event.preventDefault(); onSubmit?.();}}>
        {!inDialog && <h2>Capture issue</h2>}
        <div className={styles.meta}>
            <span className={styles.plugin}>Plugin · {pluginName}</span>
            <span className={styles.source}>Source · {sourceLabel}</span>
        </div>
        {reviewNotice && <FdoNotification intent="warning">{reviewNotice}</FdoNotification>}
        {linkedIssue && <FdoNotification intent="primary">
            This source is already linked to #{linkedIssue.number} · {linkedIssue.title}.
            Add evidence to that issue or create a distinct report. Similar defects are never merged automatically.
            <div className={styles.actions}>
                <FdoButton type="button" disabled={disabled} onClick={onAddEvidence}>Add evidence</FdoButton>
                <FdoButton type="button" disabled={disabled} onClick={onCreateDistinct}>Create distinct report</FdoButton>
                <FdoButton type="button" onClick={() => onOpenIssue?.(linkedIssue)}>Open issue</FdoButton>
            </div>
        </FdoNotification>}
        <IssueFields {...{files, draft, errors, disabled, onChange}}/>
        <PluginIssueEvidencePicker items={evidence} disabled={disabled} screenshotDraft={screenshotDraft}
            onInspect={onInspect} onRedact={onRedact} onRemove={onRemove}
            onSelectScreenshot={onSelectScreenshot} onConfirmScreenshot={onConfirmScreenshot}
            onCancelScreenshot={onCancelScreenshot}/>
        {inspected && <FdoNotification intent="none">
            {inspected.kind === 'screenshot' ? (inspected.description || 'Screenshot evidence') : captureEvidencePreview(inspected)}
        </FdoNotification>}
        <FdoActionBar className={styles.footer} label="Capture actions" primary={
            <FdoButton primary type="submit" disabled={disabled} loading={disabled}>{submitLabel}</FdoButton>
        }>
            <FdoButton type="button" onClick={onCancel} disabled={disabled}>Cancel</FdoButton>
        </FdoActionBar>
    </form>;
}
