import {FdoDialog} from '../common/FdoFeedback';
import PluginIssueCaptureForm from './PluginIssueCaptureForm';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
    captureReturnSnapshot,
    clearPluginIssueCapture,
    draftFromCaptureSeed,
    emptyCaptureEvidence,
    linkedCaptureIssue,
    pluginIssueCaptureSourceKey,
    pluginIssueCaptureSourceLabel,
    proposedCaptureEvidence,
    rememberCaptureLink,
    requestOpenPluginIssue,
    restoreCaptureReturn,
    savePluginIssueCapture,
    subscribePluginIssueCapture,
} from './utils/pluginIssueCapture';
import {
    defaultPluginIssueEvidenceClient,
    defaultPluginIssuesClient,
    newPluginIssueCommandId,
    validatePluginIssueDraft,
} from './utils/pluginIssuesWorkspace';
import * as styles from './PluginIssueCaptureForm.module.css';

function readScreenshot(file) {
    return new Promise((resolve, reject) => {
        if (!file || !/^image\/(png|jpeg|gif|webp)$/.test(file.type)) {
            reject(new Error('Choose a PNG, JPEG, GIF or WebP screenshot.'));
            return;
        }
        const reader = new FileReader();
        reader.onload = () => {
            const result = String(reader.result || '');
            const comma = result.indexOf(',');
            resolve({
                previewUrl: result,
                bytesBase64: comma >= 0 ? result.slice(comma + 1) : '',
                mediaType: file.type,
                description: file.name || 'Selected screenshot',
            });
        };
        reader.onerror = () => reject(new Error('The screenshot could not be read.'));
        reader.readAsDataURL(file);
    });
}

export default function PluginIssueCaptureHost({
    workspace, pluginName = 'Untitled plugin', eventDocument = document,
    client, evidenceClient, onOpenIssue, currentWorkspace, getPaths,
}) {
    const api = useMemo(() => client || defaultPluginIssuesClient(), [client]);
    const evidenceApi = useMemo(() => evidenceClient || defaultPluginIssueEvidenceClient(), [evidenceClient]);
    const saving = useRef(false);
    const originWorkspace = useRef(workspace);
    const restore = useRef(null);
    const dialogDocument = useRef(eventDocument);
    const [seed, setSeed] = useState(null);
    const [draft, setDraft] = useState(null);
    const [evidence, setEvidence] = useState([]);
    const [errors, setErrors] = useState({});
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [reviewNotice, setReviewNotice] = useState('');
    const [linkedIssue, setLinkedIssue] = useState(null);
    const [savedIssue, setSavedIssue] = useState(null);
    const [screenshotDraft, setScreenshotDraft] = useState(null);
    const [inspected, setInspected] = useState(null);
    const [distinct, setDistinct] = useState(false);
    const [addOnly, setAddOnly] = useState(false);
    const [partialIssue, setPartialIssue] = useState(null);

    const close = useCallback((restoreFocus = true) => {
        setSeed(null);
        setDraft(null);
        setEvidence([]);
        setErrors({});
        setBusy(false);
        setError('');
        setReviewNotice('');
        setLinkedIssue(null);
        setSavedIssue(null);
        setScreenshotDraft(null);
        setInspected(null);
        setDistinct(false);
        setAddOnly(false);
        setPartialIssue(null);
        saving.current = false;
        clearPluginIssueCapture();
        if (restoreFocus) restoreCaptureReturn(restore.current, dialogDocument.current);
        restore.current = null;
    }, []);

    const openSeed = useCallback(async next => {
        dialogDocument.current = next.eventDocument || eventDocument;
        restore.current = captureReturnSnapshot(dialogDocument.current);
        originWorkspace.current = next.workspace || workspace;
        const sourceKey = pluginIssueCaptureSourceKey(next);
        setSeed({...next, sourceKey, paths: originWorkspace.current === workspace ? getPaths?.() : []});
        setDraft(draftFromCaptureSeed(next));
        setEvidence(proposedCaptureEvidence(next));
        setErrors({});
        setError('');
        setSavedIssue(null);
        setScreenshotDraft(null);
        setInspected(null);
        setDistinct(false);
        setAddOnly(false);
        setPartialIssue(null);
        setReviewNotice(next.expired ? 'Evidence from this source expired. Review the draft before saving.' : '');
        try {
            const listed = await api.command({op: 'list'});
            const issues = listed?.ok ? listed.issues || [] : [];
            setLinkedIssue(linkedCaptureIssue(originWorkspace.current, sourceKey, issues));
        } catch {
            setLinkedIssue(null);
        }
        queueMicrotask(() => dialogDocument.current.querySelector('[aria-label="Capture issue"] input')?.focus({preventScroll: true}));
    }, [api, eventDocument, workspace, getPaths]);

    useEffect(() => subscribePluginIssueCapture(next => { void openSeed(next); }), [openSeed]);

    useEffect(() => {
        if (!seed) return;
        const active = currentWorkspace || workspace;
        if (active && originWorkspace.current && active !== originWorkspace.current) {
            setReviewNotice('The plugin changed during capture. This draft stays with its original plugin. Review it before saving.');
        }
    }, [currentWorkspace, seed, workspace]);

    const change = fields => setDraft(previous => ({...previous, ...fields, dirty: true}));

    const save = async ({addEvidenceOnly} = {}) => {
        if (!draft || saving.current) return;
        if ((currentWorkspace || workspace) !== originWorkspace.current) {
            setReviewNotice('The plugin changed during capture. This draft stays with its original plugin. Review it before saving.');
            return;
        }
        if (evidence.some(item => item.expired && !item.removed)) {
            setReviewNotice('Some proposed evidence expired. Remove or replace it before saving.');
            return;
        }
        if (!addEvidenceOnly) {
            const valid = validatePluginIssueDraft(draft);
            if (!valid.ok) {
                setErrors({[valid.field]: valid.error});
                return;
            }
        }
        const commandId = draft.commandId || newPluginIssueCommandId();
        saving.current = true;
        setBusy(true);
        setDraft(previous => ({...previous, commandId}));
        try {
            const result = await savePluginIssueCapture({
                draft: {...draft, commandId},
                evidence,
                commandId,
                issueClient: api,
                evidenceClient: evidenceApi,
                existingIssue: addEvidenceOnly ? linkedIssue : partialIssue,
                addEvidenceOnly: addEvidenceOnly || !!partialIssue,
            });
            if (!result?.ok) {
                if (result?.issue) setPartialIssue(result.issue);
                setError(result?.error || 'The issue could not be saved. The draft is still here.');
                return;
            }
            setPartialIssue(null);
            rememberCaptureLink(originWorkspace.current, seed.sourceKey, result.issue);
            setSavedIssue(result.issue);
            setError('');
        } finally {
            saving.current = false;
            setBusy(false);
        }
    };

    if (!seed || !draft) return null;
    const hostDocument = dialogDocument.current || eventDocument;
    return <FdoDialog className={styles.dialog} isOpen title="Capture issue" onClose={() => close(true)} canEscapeKeyClose={!busy}
        canOutsideClickClose={false} portalContainer={hostDocument.body}>
        <div className={styles.body}>
            {error && <p role="alert">{error}</p>}
            <PluginIssueCaptureForm inDialog files={seed.paths}
                pluginName={seed.pluginName || pluginName}
                sourceLabel={pluginIssueCaptureSourceLabel(draft.source)}
                draft={draft} errors={errors} disabled={busy} evidence={evidence}
                screenshotDraft={screenshotDraft} reviewNotice={reviewNotice}
                linkedIssue={!distinct && !savedIssue && !addOnly ? linkedIssue : null}
                savedIssue={savedIssue} inspected={inspected}
                submitLabel={addOnly ? 'Add evidence' : 'Save issue'}
                onChange={change}
                onInspect={setInspected}
                onRedact={(item, redact) => setEvidence(previous => previous.map(entry =>
                    entry.id === item.id ? {...entry, redact} : entry))}
                onRemove={item => setEvidence(previous => previous.map(entry =>
                    entry.id === item.id ? {...entry, removed: true} : entry))}
                onSelectScreenshot={async file => {
                    try { setScreenshotDraft(await readScreenshot(file)); }
                    catch (failure) { setError(failure.message); }
                }}
                onConfirmScreenshot={() => {
                    if (!screenshotDraft) return;
                    setEvidence(previous => [...previous, emptyCaptureEvidence({
                        kind: 'screenshot',
                        source: seed.sourceKey,
                        description: screenshotDraft.description,
                        previewUrl: screenshotDraft.previewUrl,
                        bytesBase64: screenshotDraft.bytesBase64,
                        mediaType: screenshotDraft.mediaType,
                    })]);
                    setScreenshotDraft(null);
                    if (draft.source === 'manual') change({source: 'screenshot'});
                }}
                onCancelScreenshot={() => setScreenshotDraft(null)}
                onSubmit={() => save({addEvidenceOnly: addOnly})}
                onCancel={() => close(true)}
                onOpenIssue={issue => {
                    requestOpenPluginIssue(originWorkspace.current, issue);
                    onOpenIssue?.(issue);
                    close(false);
                }}
                onReturn={() => close(true)}
                onAddEvidence={() => { setAddOnly(true); setDistinct(false); }}
                onCreateDistinct={() => { setDistinct(true); setAddOnly(false); setLinkedIssue(null); }}
            />
        </div>
    </FdoDialog>;
}
