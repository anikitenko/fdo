import {FdoActionBar} from '../common/FdoActionBar';
import {FdoButton, FdoStatusBadge} from '../common/FdoControls';
import {FdoEmptyState} from '../common/FdoSections';
import {FdoField} from '../common/FdoField';
import {FdoNotification, FdoProgress} from '../common/FdoFeedback';
import {FdoEvidenceViewer} from '../common/FdoEvidenceViewer';
import PluginIssueCaptureForm from './PluginIssueCaptureForm';
import {AssistantInput} from './AssistantInput';
import PluginIssueQueue from './PluginIssueQueue';
import {queueProgress} from './utils/pluginIssueQueue';
import PluginIssueRepairBrief from './PluginIssueRepairBrief';
import PluginIssueRepairTask from './PluginIssueRepairTask';
import PluginIssueReview from './PluginIssueReview';
import {pendingPluginIssueAttempt, pluginIssueRepairEligible} from './utils/pluginIssueRepairBrief';
import {
    activePluginRepair,
    inspectablePluginIssueAttempt,
    pluginIssueNeedsFreshBrief,
} from './utils/pluginIssueRepairTask';
import {
    createLocalVerificationStore,
    createMemoryIssueWorkspace,
    createPluginIssueVerificationController,
} from './utils/pluginIssueVerification';
import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {Icon} from '@blueprintjs/core';
import {
    PLUGIN_ISSUE_FILTERS,
    defaultPluginIssueEvidenceClient,
    defaultPluginIssuesClient,
    draftFromPluginIssue,
    emptyPluginIssueDraft,
    emptyPluginIssuesUi,
    filterPluginIssues,
    pluginIssueMatchesQuery,
    isPluginIssueRelativePath,
    newPluginIssueCommandId,
    pluginIssueActivityLabel,
    pluginIssueCreatePayload,
    pluginIssueEditPayload,
    pluginIssueFilterCounts,
    pluginIssuePriorityLabel,
    pluginIssueSourceLabel,
    pluginIssueStatusLabel,
    pluginIssueStatusTone,
    readPluginIssuesUi,
    validatePluginIssueDraft,
    writePluginIssuesUi,
} from './utils/pluginIssuesWorkspace';
import {
    emptyCaptureEvidence,
    PLUGIN_ISSUE_OPEN_EVENT,
    savePluginIssueCapture,
} from './utils/pluginIssueCapture';
import * as styles from './PluginIssuesWorkspace.module.css';

function IssueStatus({status}) {
    return <FdoStatusBadge tone={pluginIssueStatusTone(status)}>{pluginIssueStatusLabel(status)}</FdoStatusBadge>;
}

function IssueForm({draft, errors, disabled, onChange, onSubmit, onCancel, submitLabel}) {
    return <form className={styles.form} onSubmit={event => {event.preventDefault(); onSubmit();}}>
        <FdoField label="Title" error={errors.title}>
            <AssistantInput value={draft.title} disabled={disabled} autoComplete="off"
                onChange={event => onChange({title: event.target.value})}/>
        </FdoField>
        <FdoField label="Priority">
            <AssistantInput as="select" value={draft.priority} disabled={disabled}
                onChange={event => onChange({priority: event.target.value})}>
                <option value="low">Low</option>
                <option value="normal">Normal</option>
                <option value="high">High</option>
            </AssistantInput>
        </FdoField>
        <FdoField label="What happened" description="Optional. Leave blank to keep this observation missing.">
            <AssistantInput as="textarea" rows={3} value={draft.observed} disabled={disabled}
                onChange={event => onChange({observed: event.target.value})}/>
        </FdoField>
        <FdoField label="Acceptance criteria" description="Optional expected behavior.">
            <AssistantInput as="textarea" rows={3} value={draft.expected} disabled={disabled}
                onChange={event => onChange({expected: event.target.value})}/>
        </FdoField>
        <FdoField label="File paths" error={errors.paths} description="Optional workspace-relative paths, one per line.">
            <AssistantInput as="textarea" rows={2} value={draft.paths} disabled={disabled}
                onChange={event => onChange({paths: event.target.value})}/>
        </FdoField>
        <FdoActionBar label="Issue form actions" primary={
            <FdoButton primary type="submit" disabled={disabled} loading={disabled}>{submitLabel}</FdoButton>
        }>
            <FdoButton type="button" onClick={onCancel} disabled={disabled}>Cancel</FdoButton>
        </FdoActionBar>
    </form>;
}

export default function PluginIssuesWorkspace({
    workspace, pluginName = 'Untitled plugin', eventDocument = document, visible = true,
    client, evidenceClient, layout = 'auto', onBackToTasks, persist = true,
    files = [], assistants, skills, clipboard, providerProbe, onLinkedRepair, onOpenLinkedTask,
    repairController, onRepairChange, verificationController, onApplyProposal, queueRequest, onQueueRequestHandled,
}) {
    const api = useMemo(() => client || defaultPluginIssuesClient(), [client]);
    const evidenceApi = useMemo(() => evidenceClient || defaultPluginIssueEvidenceClient(), [evidenceClient]);
    const root = useRef(null);
    const listBox = useRef(null);
    const detailBox = useRef(null);
    const restored = useRef(false);
    const saving = useRef(false);
    const [ui, setUi] = useState(() => persist ? readPluginIssuesUi(workspace) : emptyPluginIssuesUi());
    const [issues, setIssues] = useState([]);
    const [queue, setQueue] = useState(null);
    const [previewRows, setPreviewRows] = useState(null);
    const [queueView, setQueueView] = useState(null);
    const [evidenceOwner, setEvidenceOwner] = useState(null);
    const listRead = useRef(0);
    const progress = queueProgress(queue, issues);
    const [status, setStatus] = useState('loading');
    const [error, setError] = useState('');
    const [conflict, setConflict] = useState(null);
    const [formErrors, setFormErrors] = useState({});
    const [busy, setBusy] = useState(false);
    const [narrow, setNarrow] = useState(layout === 'narrow');
    const [evidenceItems, setEvidenceItems] = useState([]);
    const [evidenceShare, setEvidenceShare] = useState(null);
    const [evidenceError, setEvidenceError] = useState('');
    const [replaceTarget, setReplaceTarget] = useState(null);
    const [replacePath, setReplacePath] = useState('');
    const [replaceError, setReplaceError] = useState('');
    const [evidenceStatus, setEvidenceStatus] = useState('idle');
    const [briefing, setBriefing] = useState(false);
    const [repairRun, setRepairRun] = useState(() => repairController?.snapshot?.() || null);
    const [repairBlock, setRepairBlock] = useState(null);
    const [repairOpen, setRepairOpen] = useState(false);
    const [reviewOpen, setReviewOpen] = useState(false);
    const [reviewSession, setReviewSession] = useState(null);
    const issueHeading = useRef(null);
    const localVerification = useMemo(() => verificationController || createPluginIssueVerificationController({
        workspace: createMemoryIssueWorkspace(files),
        client: api,
        store: persist ? createLocalVerificationStore(workspace) : undefined,
        files,
    }), [verificationController, api, persist, workspace]);
    useEffect(() => { localVerification.setFiles?.(files); }, [files, localVerification]);
    const workspaceRef = useRef(workspace);
    const uiRef = useRef(ui);
    const evidenceLoad = useRef(0);
    uiRef.current = ui;
    const selected = issues.find(issue => issue.id === ui.selectedId) || null;
    const latestAttempt = selected?.attempts?.at(-1);
    const recoverable = selected?.status !== 'closed' && latestAttempt?.taskLink === 'linked' &&
        latestAttempt.status !== 'completed' && repairController?.retire &&
        !(repairRun?.attemptId === latestAttempt.id && repairRun.status === 'running');
    const startFresh = async () => {
        setBusy(true);
        try {
            const result = await repairController.retire(selected);
            if (!result.ok) {
                setError(result.error);
                return;
            }
            setIssues(current => current.map(item => item.id === result.issue.id ? result.issue : item));
            setRepairOpen(false);
            setRepairBlock(null);
            setBriefing(true);
        } finally {
            setBusy(false);
        }
    };
    // Keep the filter count and list in the same order as the host snapshot,
    // including the current item when it moves into Review.
    const queueItems = useMemo(() => {
        const preview = !progress?.active && previewRows;
        if (!preview && (!queue || !['running', 'paused', 'draft'].includes(queue.status))) return null;
        const byId = new Map(issues.map(issue => [issue.id, issue]));
        const rows = preview || queue.entries.filter(row => row.result === 'pending');
        return rows.map(row => byId.get(row.id)).filter(Boolean);
    }, [issues, queue, previewRows, progress?.active]);
    const visibleIssues = useMemo(() => ui.filter === 'Queue' && queueItems
        ? queueItems.filter(issue => pluginIssueMatchesQuery(issue, ui.query))
        : filterPluginIssues(issues, ui.filter, ui.query), [issues, ui.filter, ui.query, queueItems]);
    const counts = useMemo(() => pluginIssueFilterCounts(issues), [issues]);
    const createDraft = ui.createDraft || emptyPluginIssueDraft();
    const [createEvidence, setCreateEvidence] = useState([]);
    const [screenshotDraft, setScreenshotDraft] = useState(null);
    const [savedCapture, setSavedCapture] = useState(null);
    const [partialCapture, setPartialCapture] = useState(null);
    const editDraft = selected ? (ui.drafts[selected.id] || draftFromPluginIssue(selected)) : null;

    const patch = useCallback(update => {
        setUi(previous => {
            const next = typeof update === 'function' ? update(previous) : {...previous, ...update};
            if (persist) writePluginIssuesUi(workspace, next);
            return next;
        });
    }, [persist, workspace]);

    const readList = useCallback(async ({quiet} = {}) => {
        const request = ++listRead.current;
        if (!quiet) setStatus(current => current === 'ready' ? current : 'loading');
        try {
            const result = await api.command({op: 'list'});
            if (request !== listRead.current || workspaceRef.current !== workspace) return;
            if (!result || result.ok === false) {
                setError(result?.error || 'Plugin issues could not be loaded.');
                setStatus('error');
                return;
            }
            const next = result.issues || [];
            setIssues(next);
            setQueue(result.queue || null);
            setError('');
            setStatus('ready');
            setUi(previous => {
                if (!previous.selectedId) return previous;
                const current = next.find(issue => issue.id === previous.selectedId);
                if (!current) return previous;
                const draft = previous.drafts[current.id];
                if (draft?.dirty && draft.expectedRevision != null && draft.expectedRevision !== current.revision) {
                    setConflict({issue: current, draft});
                    return previous;
                }
                if (draft?.dirty) return previous;
                if (!draft) return previous;
                const drafts = {...previous.drafts, [current.id]: draftFromPluginIssue(current)};
                const updated = {...previous, drafts};
                if (persist) writePluginIssuesUi(workspace, updated);
                return updated;
            });
            return result;
        } catch (failure) {
            if (request !== listRead.current || workspaceRef.current !== workspace) return;
            setError(failure.message || 'Plugin issues could not be loaded.');
            setStatus('error');
        }
    }, [api, persist, workspace]);

    // IPC can broadcast the same save while its explicit refresh is in flight.
    // A superseded read must follow the latest result so the queue can open
    // the reviewed brief. The caller still checks the saved queue revision.
    const latestList = useRef(null);
    const load = useCallback(options => {
        const pending = readList(options);
        latestList.current = pending;
        return pending;
    }, [readList]);
    const reloadQueue = async options => {
        let pending = load(options);
        while (workspaceRef.current === workspace) {
            const result = await pending;
            if (workspaceRef.current !== workspace || !root.current) return;
            if (pending === latestList.current) return result;
            pending = latestList.current;
        }
    };

    useEffect(() => {
        if (workspaceRef.current === workspace) return;
        if (persist) writePluginIssuesUi(workspaceRef.current, uiRef.current);
        workspaceRef.current = workspace;
        restored.current = false;
        setConflict(null);
        setFormErrors({});
        setEvidenceItems([]);
        setEvidenceShare(null);
        setEvidenceError('');
        setReplaceTarget(null);
        setReplacePath('');
        setReplaceError('');
        setEvidenceStatus('idle');
        setBriefing(false);
        setRepairOpen(false);
        setReviewOpen(false);
        setRepairBlock(null);
        setUi(persist ? readPluginIssuesUi(workspace) : emptyPluginIssuesUi());
        setIssues([]);
        setQueue(null);
        setQueueView(null);
        setStatus('loading');
        setCreateEvidence([]);
        setScreenshotDraft(null);
        setSavedCapture(null);
        setPartialCapture(null);
    }, [persist, workspace]);
    const loadEvidence = useCallback(async issue => {
        const token = ++evidenceLoad.current;
        setEvidenceOwner(previous => previous === issue?.id && issue?.evidenceRefs?.length ? previous : null);
        if (!issue?.id || !issue.evidenceRefs?.length) {
            if (token !== evidenceLoad.current) return;
            setEvidenceItems([]);
            setEvidenceShare(null);
            setEvidenceError('');
            setReplaceTarget(null);
            setReplacePath('');
            setReplaceError('');
            setEvidenceStatus('idle');
            return;
        }
        setEvidenceStatus(current => current === 'ready' ? current : 'loading');
        try {
            const listed = await evidenceApi.command({op: 'list', issueId: issue.id});
            if (token !== evidenceLoad.current) return;
            if (!listed || listed.ok === false) {
                setEvidenceItems([]);
                setEvidenceShare(null);
                setEvidenceError(listed?.error || 'Evidence could not be inspected. The issue stays saved.');
                setEvidenceStatus('error');
                return;
            }
            const items = [];
            for (const record of listed.evidence || []) {
                const inspected = await evidenceApi.command({op: 'inspect', id: record.id});
                if (token !== evidenceLoad.current) return;
                items.push(inspected?.ok ? inspected : {evidence: record, preview: null});
            }
            const share = await evidenceApi.command({op: 'sharePreview', issueId: issue.id});
            if (token !== evidenceLoad.current) return;
            setEvidenceItems(items.map(item => ({...item, share: share?.preview?.find(row => row.id === item.evidence?.id)})));
            setEvidenceShare(share?.ok ? share : {
                preview: (listed.evidence || []).map(item => ({id: item.id, included: false})),
                providerRequest: false,
            });
            setEvidenceError('');
            setEvidenceOwner(issue.id);
            setEvidenceStatus('ready');
        } catch (failure) {
            if (token !== evidenceLoad.current) return;
            setEvidenceItems([]);
            setEvidenceShare(null);
            setEvidenceError(failure.message || 'Evidence could not be inspected. The issue stays saved.');
            setEvidenceStatus('error');
        }
    }, [evidenceApi]);

    useEffect(() => { void load(); }, [load]);
    useEffect(() => {
        if (!repairController) return undefined;
        setRepairRun(repairController.snapshot?.() || null);
        return repairController.subscribe?.(run => {
            setRepairRun(run);
            onRepairChange?.(run);
        });
    }, [onRepairChange, repairController]);
    useEffect(() => {
        repairController?.setFiles?.(files);
    }, [files, repairController]);
    useEffect(() => {
        const onOpenIssue = event => {
            if (event.detail?.workspace && event.detail.workspace !== workspace) return;
            const issueId = event.detail?.issueId;
            if (!issueId) return;
            setBriefing(false);
            setQueueView(null);
            patch({selectedId: issueId, pane: 'detail', composing: false, editing: false});
            void load({quiet: true});
        };
        window.addEventListener(PLUGIN_ISSUE_OPEN_EVENT, onOpenIssue);
        return () => window.removeEventListener(PLUGIN_ISSUE_OPEN_EVENT, onOpenIssue);
    }, [load, patch, workspace]);
    useEffect(() => api.subscribe(() => { void load({quiet: true}); }), [api, load]);
    useEffect(() => evidenceApi.subscribe(() => { void load({quiet: true}); }), [evidenceApi, load]);
    useEffect(() => { void loadEvidence(selected); }, [loadEvidence, selected]);
    useEffect(() => {
        if (!persist) return undefined;
        const onHide = () => writePluginIssuesUi(workspace, ui);
        eventDocument.defaultView?.addEventListener('pagehide', onHide);
        return () => eventDocument.defaultView?.removeEventListener('pagehide', onHide);
    }, [eventDocument, persist, ui, workspace]);

    useLayoutEffect(() => {
        if (layout === 'narrow' || layout === 'wide') {
            setNarrow(layout === 'narrow');
            return undefined;
        }
        const node = root.current;
        if (!node) return undefined;
        const measure = () => setNarrow(node.clientWidth > 0 && node.clientWidth <= 720);
        measure();
        const view = eventDocument.defaultView;
        if (!view?.ResizeObserver) return undefined;
        const observer = new view.ResizeObserver(measure);
        observer.observe(node);
        return () => observer.disconnect();
    }, [eventDocument, layout]);

    useLayoutEffect(() => {
        if (!visible || restored.current || status !== 'ready') return;
        restored.current = true;
        if (listBox.current) listBox.current.scrollTop = ui.listScroll || 0;
        if (detailBox.current) detailBox.current.scrollTop = ui.detailScroll || 0;
        const focus = ui.focus;
        if (focus === 'search') root.current?.querySelector('[aria-label="Search issues"]')?.focus({preventScroll: true});
        else if (focus === 'detail') detailBox.current?.focus({preventScroll: true});
        else if (ui.selectedId) {
            root.current?.querySelector(`[data-issue-id="${ui.selectedId}"]`)?.focus({preventScroll: true});
        }
    }, [status, ui.detailScroll, ui.focus, ui.listScroll, ui.selectedId, visible]);

    const rememberScroll = () => {
        patch({
            listScroll: listBox.current?.scrollTop || 0,
            detailScroll: detailBox.current?.scrollTop || 0,
        });
    };

    const openIssue = (issue, {edit} = {}) => {
        rememberScroll();
        setQueueView(null);
        setBriefing(false);
        setRepairOpen(false);
        setReviewOpen(false);
        patch(previous => ({
            ...previous,
            selectedId: issue.id,
            pane: 'detail',
            composing: false,
            editing: !!edit,
            focus: 'detail',
            drafts: previous.drafts[issue.id]?.dirty ? previous.drafts :
                {...previous.drafts, [issue.id]: draftFromPluginIssue(issue)},
        }));
        setFormErrors({});
        queueMicrotask(() => detailBox.current?.focus({preventScroll: true}));
    };

    const backToIssues = () => {
        rememberScroll();
        patch({pane: 'list', composing: false, focus: 'list'});
        queueMicrotask(() => {
            if (listBox.current) listBox.current.scrollTop = ui.listScroll || 0;
            const row = ui.selectedId && root.current?.querySelector(`[data-issue-id="${ui.selectedId}"]`);
            (row || root.current?.querySelector('[aria-label="Search issues"]'))?.focus({preventScroll: true});
        });
    };

    const viewQueue = useCallback((request = {}) => {
        setQueueView(request);
        setBriefing(false);
        setRepairOpen(false);
        setReviewOpen(false);
        patch({filter:'Queue', composing:false, editing:false, pane:'detail', focus:'detail'});
        queueMicrotask(() => {
            if (detailBox.current) detailBox.current.scrollTop = 0;
            detailBox.current?.focus({preventScroll:true});
        });
    }, [patch]);
    useEffect(() => {
        if (!queueRequest || status !== 'ready') return;
        viewQueue(queueRequest);
        onQueueRequestHandled?.();
    }, [queueRequest, status, onQueueRequestHandled, viewQueue]);

    const proceed = issue => {
        const ready = issue.status === 'queued' || issue.status === 'open';
        const needsFiles = ready && !issue.relativePaths?.length;
        openIssue(issue, {edit:needsFiles});
        if (ready && !needsFiles) setBriefing(true);
        if (detailBox.current) detailBox.current.scrollTop = 0;
    };

    const startCreate = () => {
        setQueueView(null);
        patch({composing: true, editing: false, pane: 'detail', focus: 'detail'});
        setFormErrors({});
        setCreateEvidence([]);
        setScreenshotDraft(null);
        setSavedCapture(null);
        setPartialCapture(null);
        queueMicrotask(() => detailBox.current?.querySelector('input')?.focus({preventScroll: true}));
    };

    const cancelCreate = () => {
        patch({composing: false, createDraft: emptyPluginIssueDraft(), pane: selected ? 'detail' : 'list'});
        setFormErrors({});
        setCreateEvidence([]);
        setScreenshotDraft(null);
        setSavedCapture(null);
        setPartialCapture(null);
    };

    const changeCreate = fields => {
        patch(previous => ({
            ...previous,
            createDraft: {...(previous.createDraft || emptyPluginIssueDraft()), ...fields, dirty: true},
        }));
    };

    const changeEdit = fields => {
        if (!selected) return;
        patch(previous => ({
            ...previous,
            drafts: {
                ...previous.drafts,
                [selected.id]: {...(previous.drafts[selected.id] || draftFromPluginIssue(selected)), ...fields, dirty: true},
            },
        }));
    };

    const saveCreate = async () => {
        if (saving.current) return;
        const valid = validatePluginIssueDraft(createDraft);
        if (!valid.ok) {
            setFormErrors({[valid.field]: valid.error});
            return;
        }
        const commandId = createDraft.commandId || newPluginIssueCommandId();
        const payload = pluginIssueCreatePayload({...createDraft, commandId}, commandId);
        if (!payload.ok) {
            setFormErrors({[payload.field]: payload.error});
            return;
        }
        saving.current = true;
        setBusy(true);
        patch(previous => ({...previous, createDraft: {...previous.createDraft, commandId}}));
        try {
            const kept = createEvidence.filter(item => !item.removed);
            const result = kept.length
                ? await savePluginIssueCapture({
                    draft: {...createDraft, commandId, source: createDraft.source || (kept.some(item => item.kind === 'screenshot') ? 'screenshot' : 'manual')},
                    evidence: kept,
                    commandId,
                    issueClient: api,
                    evidenceClient: evidenceApi,
                    existingIssue: partialCapture,
                    addEvidenceOnly: !!partialCapture,
                })
                : await api.command(payload.payload);
            if (!result || result.ok === false) {
                if (result?.issue) setPartialCapture(result.issue);
                setError(result?.error || 'The issue could not be saved.');
                setStatus('ready');
                return;
            }
            setPartialCapture(null);
            await load({quiet: true});
            setSavedCapture(result.issue);
            patch(previous => ({
                ...previous,
                composing: true,
                createDraft: emptyPluginIssueDraft(),
                selectedId: result.issue.id,
                pane: 'detail',
                filter: 'Active',
                drafts: {...previous.drafts, [result.issue.id]: draftFromPluginIssue(result.issue)},
            }));
            setFormErrors({});
            setConflict(null);
            setCreateEvidence([]);
        } finally {
            saving.current = false;
            setBusy(false);
        }
    };

    const saveEdit = async () => {
        if (!selected || saving.current) return;
        const draft = editDraft;
        const valid = validatePluginIssueDraft(draft);
        if (!valid.ok) {
            setFormErrors({[valid.field]: valid.error});
            return;
        }
        const commandId = draft.commandId || newPluginIssueCommandId();
        const payload = pluginIssueEditPayload(selected, {...draft, commandId}, commandId);
        if (!payload.ok) {
            setFormErrors({[payload.field]: payload.error});
            return;
        }
        saving.current = true;
        setBusy(true);
        patch(previous => ({
            ...previous,
            drafts: {...previous.drafts, [selected.id]: {...draft, commandId}},
        }));
        try {
            const result = await api.command(payload.payload);
            if (result?.code === 'conflict') {
                setConflict({issue: result.current, draft});
                setError(result.error || 'The plugin issue changed. Your draft is still here.');
                return;
            }
            if (!result || result.ok === false) {
                setError(result?.error || 'The issue could not be saved.');
                return;
            }
            await load({quiet: true});
            patch(previous => ({
                ...previous,
                editing: false,
                drafts: {...previous.drafts, [result.issue.id]: draftFromPluginIssue(result.issue)},
            }));
            setConflict(null);
            setError('');
            setFormErrors({});
        } finally {
            saving.current = false;
            setBusy(false);
        }
    };

    const cancelEdit = () => {
        if (!selected) return;
        patch(previous => ({
            ...previous,
            editing: false,
            drafts: {...previous.drafts, [selected.id]: draftFromPluginIssue(selected)},
        }));
        setFormErrors({});
        setConflict(null);
    };

    const queueIssue = async to => {
        if (!selected || saving.current) return;
        saving.current = true;
        setBusy(true);
        try {
            const result = await api.command({
                op: 'transition',
                commandId: newPluginIssueCommandId(),
                id: selected.id,
                expectedRevision: selected.revision,
                to,
            });
            if (result?.code === 'conflict') {
                setConflict({issue: result.current, draft: editDraft});
                setError(result.error || 'The plugin issue changed. Your draft is still here.');
                return;
            }
            if (!result || result.ok === false) {
                setError(result?.error || 'The issue could not be updated.');
                return;
            }
            await load({quiet: true});
        } finally {
            saving.current = false;
            setBusy(false);
        }
    };

    const refreshSelectedEvidence = async () => {
        await load({quiet: true});
        if (!selected) return;
        const latest = await api.command({op: 'get', id: selected.id});
        await loadEvidence(latest?.ok ? latest.issue : selected);
    };

    const mutateEvidence = async (payload, failMessage) => {
        if (!selected || saving.current) return;
        saving.current = true;
        setBusy(true);
        try {
            const result = await evidenceApi.command(payload);
            if (!result || result.ok === false) {
                setEvidenceError(result?.error || failMessage);
                return;
            }
            setReplaceTarget(null);
            setReplacePath('');
            setReplaceError('');
            await refreshSelectedEvidence();
        } finally {
            saving.current = false;
            setBusy(false);
        }
    };

    const removeEvidence = evidence => mutateEvidence({
        op: 'remove',
        commandId: newPluginIssueCommandId(),
        id: evidence.id,
        issueId: selected.id,
        expectedRevision: selected.revision,
    }, 'The evidence could not be removed. The editable report is unchanged.');

    const omitEvidence = evidence => mutateEvidence({
        op: 'omit',
        commandId: newPluginIssueCommandId(),
        id: evidence.id,
        issueId: selected.id,
        expectedRevision: selected.revision,
    }, 'The evidence could not be omitted. The issue stays saved.');

    const relinkEvidence = (evidence, relativePath) => {
        const path = String(relativePath || '').trim();
        if (!isPluginIssueRelativePath(path)) {
            setEvidenceError('Use a workspace-relative path without .. or a drive letter.');
            return;
        }
        return mutateEvidence({
            op: 'relink',
            commandId: newPluginIssueCommandId(),
            id: evidence.id,
            expectedRevision: evidence.revision,
            relativePath: path,
        }, 'The evidence could not be relinked. The issue stays saved.');
    };

    const acceptNewerEvidence = evidence => mutateEvidence({
        op: 'replace',
        commandId: newPluginIssueCommandId(),
        id: evidence.id,
        expectedRevision: evidence.revision,
        acceptNewer: true,
        issueId: selected.id,
        issueExpectedRevision: selected.revision,
    }, 'The newer content was not applied. The stored snapshot is unchanged.');

    const startReplace = evidence => {
        setReplaceTarget(evidence);
        setReplacePath(evidence.relativePath || '');
        setReplaceError('');
    };

    const submitReplace = () => {
        if (!replaceTarget) return;
        const path = String(replacePath || '').trim();
        if (!isPluginIssueRelativePath(path)) {
            setReplaceError('Use a workspace-relative path without .. or a drive letter.');
            return;
        }
        return mutateEvidence({
            op: 'replace',
            commandId: newPluginIssueCommandId(),
            id: replaceTarget.id,
            expectedRevision: replaceTarget.revision,
            relativePath: path,
            issueId: selected.id,
            issueExpectedRevision: selected.revision,
        }, 'The evidence could not be replaced. Previous data was kept and the editable report is unchanged.');
    };

    const changeShare = (evidence, choice) => mutateEvidence({
        op: 'setShare',
        commandId: newPluginIssueCommandId(),
        id: evidence.id,
        expectedRevision: evidence.revision,
        included: choice.included === true,
        redact: choice.redact !== false,
    }, 'The share preview could not be updated. Evidence stays local.');

    const showDetail = !narrow || ui.pane === 'detail' || ui.composing;
    const showList = !narrow || (!showDetail);
    const empty = status === 'ready' && !issues.length;
    const noMatch = status === 'ready' && issues.length > 0 && !visibleIssues.length;

    return <section ref={root} className={styles.workspace} aria-label="Issues"
        data-narrow={narrow} data-pane={ui.composing || ui.pane === 'detail' ? 'detail' : 'list'}>
        {showList && <div ref={listBox} className={styles.list} onScroll={rememberScroll}>
            <div className={styles.header}>
                <div>
                    <h1>Issues</h1>
                    <p className={styles.plugin}>{pluginName}</p>
                </div>
                {onBackToTasks && <FdoButton variant="quiet" onClick={onBackToTasks}>Back to tasks</FdoButton>}
            </div>
            <FdoButton primary onClick={startCreate}><Icon icon="plus" size={14}/>New issue</FdoButton>
            <FdoField label="Search issues">
                <AssistantInput type="search" aria-label="Search issues" value={ui.query}
                    onChange={event => patch({query: event.target.value, focus: 'search'})}/>
            </FdoField>
            <div className={styles.filters} role="group" aria-label="Issue filters">
                {PLUGIN_ISSUE_FILTERS.map(filter => <button key={filter} type="button"
                    aria-pressed={ui.filter === filter} onClick={() => {
                        if (filter === 'Queue') return viewQueue();
                        setQueueView(null);
                        patch({filter, pane:'list'});
                    }}>
                    {filter}<b>{filter === 'Queue' && queueItems ? queueItems.length : counts[filter]}</b>
                </button>)}
            </div>
            {progress?.active && !queueView && <FdoButton onClick={() => viewQueue()}>{progress.label}</FdoButton>}
            {status === 'loading' && <div role="status"><FdoProgress label="Loading issues"/>Loading issues</div>}
            {status === 'error' && <FdoNotification intent="danger">
                {error} <FdoButton onClick={() => load()}>Retry</FdoButton>
            </FdoNotification>}
            {empty && <FdoEmptyState icon="issue" title="No issues yet"
                description="Record a problem for this plugin. A title is enough to save it offline."
                action={<FdoButton primary onClick={startCreate}>New issue</FdoButton>}/>}
            {noMatch && <FdoEmptyState icon="search" title="No matching issues"
                description="No issue in this filter matches the current search."/>}
            {status === 'ready' && !!visibleIssues.length && <div className={styles.rows} role="group" aria-label="Issue list">
                {visibleIssues.map(issue => <button key={issue.id} type="button"
                    className={styles.row} data-issue-id={issue.id}
                    aria-current={issue.id === ui.selectedId ? 'true' : undefined}
                    onClick={() => openIssue(issue)}>
                    <span className={styles.number}>#{issue.number}</span>
                    <span className={styles.rowBody}>
                        <span className={styles.rowTitle}>{issue.title}</span>
                        <small>
                            <span>{pluginIssuePriorityLabel(issue.priority)}</span>
                            <span>{pluginIssueSourceLabel(issue.source)}</span>
                            <IssueStatus status={issue.status}/>
                        </small>
                    </span>
                </button>)}
            </div>}
        </div>}
        {showDetail && <div ref={detailBox} className={styles.detail} tabIndex={-1} onScroll={rememberScroll}
            aria-label={queueView ? 'Queue details' : ui.composing ? 'New issue' : briefing && selected ?
                'Repair brief for issue ' + selected.number + (!selected.expected ? '. Confirm the expected outcome before sending.' : '') :
                selected ? 'Issue ' + selected.number : 'Issue detail'}>
            <div className={styles.backRow}>
                <button type="button" className={styles.back} onClick={() => {
                    setQueueView(null);
                    backToIssues();
                }}>Back to issues</button>
                {queue && !queueView && <FdoButton variant="quiet" onClick={() => viewQueue()}>View queue</FdoButton>}
            </div>
            {conflict && <FdoNotification intent="warning">
                This issue changed while you were editing. Your draft is still here.
                <FdoButton onClick={() => {
                    if (!selected) return;
                    patch(previous => ({
                        ...previous,
                        drafts: {...previous.drafts, [conflict.issue.id]: {
                            ...draftFromPluginIssue(conflict.issue),
                            ...conflict.draft,
                            dirty: true,
                            expectedRevision: conflict.issue.revision,
                        }},
                    }));
                    setConflict(null);
                    setError('');
                }}>Keep draft on latest revision</FdoButton>
            </FdoNotification>}
            {error && status === 'ready' && !conflict && <FdoNotification intent="warning">{error}</FdoNotification>}
            {queueView ? <PluginIssueQueue key={queueView.nonce || 'queue'} pluginName={pluginName} issues={issues}
                queue={queue} priority={queueView.priority} command={payload => api.command(payload)}
                reload={reloadQueue} open={openIssue} proceed={proceed} onPreview={setPreviewRows}/> :
            ui.composing ? <>
                <p className={styles.plugin}>Saved locally for {pluginName}. A title is enough. Add a screenshot or a manual note.</p>
                <PluginIssueCaptureForm pluginName={pluginName} sourceLabel={createDraft.source === 'screenshot' ? 'Screenshot' : 'Manual'}
                    draft={{...createDraft, source: createDraft.source || 'manual'}} errors={formErrors} disabled={busy}
                    evidence={createEvidence} screenshotDraft={screenshotDraft} savedIssue={savedCapture}
                    onChange={changeCreate} onSubmit={saveCreate} onCancel={cancelCreate}
                    onInspect={() => {}}
                    onRedact={(item, redact) => setCreateEvidence(previous => previous.map(entry =>
                        entry.id === item.id ? {...entry, redact} : entry))}
                    onRemove={item => setCreateEvidence(previous => previous.map(entry =>
                        entry.id === item.id ? {...entry, removed: true} : entry))}
                    onSelectScreenshot={file => {
                        if (!file || !/^image\/(png|jpeg|gif|webp)$/.test(file.type)) {
                            setError('Choose a PNG, JPEG, GIF or WebP screenshot.');
                            return;
                        }
                        const reader = new FileReader();
                        reader.onload = () => {
                            const result = String(reader.result || '');
                            const comma = result.indexOf(',');
                            setScreenshotDraft({
                                previewUrl: result,
                                bytesBase64: comma >= 0 ? result.slice(comma + 1) : '',
                                mediaType: file.type,
                                description: file.name || 'Selected screenshot',
                            });
                        };
                        reader.readAsDataURL(file);
                    }}
                    onConfirmScreenshot={() => {
                        if (!screenshotDraft) return;
                        setCreateEvidence(previous => [...previous, emptyCaptureEvidence({
                            kind: 'screenshot', source: 'screenshot', description: screenshotDraft.description,
                            previewUrl: screenshotDraft.previewUrl, bytesBase64: screenshotDraft.bytesBase64,
                            mediaType: screenshotDraft.mediaType,
                        })]);
                        setScreenshotDraft(null);
                        changeCreate({source: 'screenshot'});
                    }}
                    onCancelScreenshot={() => setScreenshotDraft(null)}
                    onOpenIssue={issue => {
                        setSavedCapture(null);
                        patch({composing: false, selectedId: issue.id, pane: 'detail'});
                    }}
                    onReturn={cancelCreate}/>
            </> : !selected ? <FdoEmptyState icon="issue" title="Select an issue"
                description="Choose a row to inspect its status, notes and activity."/> :
            reviewOpen && selected ? <PluginIssueReview
                issue={selected}
                session={reviewSession || localVerification.snapshot()}
                controller={localVerification}
                attempt={inspectablePluginIssueAttempt(selected)}
                nextIssue={localVerification.nextReviewIssue(issues, selected.id)}
                onBackToIssue={() => {
                    setReviewOpen(false);
                    setTimeout(() => issueHeading.current?.focus?.({preventScroll: true}), 0);
                }}
                onReviewNext={next => {
                    openIssue(next);
                    const proposal = repairController?.snapshot?.()?.proposal || [];
                    localVerification.setFiles(files);
                    setReviewSession(localVerification.open({
                        issue: next,
                        proposal,
                        attemptId: inspectablePluginIssueAttempt(next)?.id,
                    }));
                    setReviewOpen(true);
                }}
                onChanged={() => {
                    setReviewSession(localVerification.snapshot());
                    void load({quiet: true});
                }}
                onApply={async () => {
                    const session = reviewSession || localVerification.snapshot();
                    const proposal = session?.proposal || [];
                    if (!proposal.length) return {ok: false, error: 'No staged proposal is available to apply.'};
                    const check = localVerification.revalidate?.(session?.baselineFingerprint);
                    if (check && check.ok === false) return check;
                    if (!onApplyProposal) return {ok: false, error: 'Open the linked task to validate and apply changes.'};
                    const written = await onApplyProposal(proposal);
                    if (!written?.ok) return written || {ok: false, error: 'The proposal could not be written.'};
                    if (!written.files || !written.checks) return {ok: false, error: 'Verify the applied files in the linked task.'};
                    return written;
                }}/> :
            briefing && selected && progress?.active && (progress.current?.id !== selected.id || queue.status === 'paused') ?
                <FdoNotification intent="warning">{progress.reason} Open the queue before starting this repair.
                    <FdoButton onClick={() => viewQueue()}>Review queue</FdoButton>
                </FdoNotification> :
            briefing && selected?.evidenceRefs?.length && (evidenceOwner !== selected.id || evidenceStatus === 'error') ?
                <FdoNotification intent="warning">{evidenceError || 'Loading the current issue evidence…'}
                    {evidenceError && <FdoButton onClick={() => loadEvidence(selected)}>Retry</FdoButton>}
                    <FdoButton onClick={() => setBriefing(false)}>Back to issue</FdoButton>
                </FdoNotification> :
            briefing && selected ? <PluginIssueRepairBrief key={selected.id}
                queueRevision={progress?.active ? queue.revision : undefined}
                issue={selected} pluginName={pluginName} workspace={workspace}
                evidenceItems={evidenceOwner === selected.id ? evidenceItems : []} files={files} assistants={assistants} skills={skills}
                client={api} clipboard={clipboard} providerProbe={providerProbe}
                onCancel={() => setBriefing(false)}
                onConfirmed={async result => {
                    setBriefing(false);
                    void load({quiet: true});
                    if (!repairController) {
                        onLinkedRepair?.(result);
                        return;
                    }
                    const started = repairController.start({
                        issue: result.issue,
                        attempt: (result.issue.attempts || []).find(item => item.id === result.attemptId) || {
                            id: result.attemptId, taskId: result.taskId, issueRevisionAtStart: result.issue.revision,
                        },
                        brief: result.brief,
                        files,
                        destination: result.consent?.destination,
                        assistantId: result.consent?.assistantId,
                    });
                    onLinkedRepair?.({...result, run: repairController.snapshot()});
                    const finished = await started;
                    if (finished?.ok === false && finished.code === 'active_repair') {
                        setRepairBlock(finished);
                        setRepairOpen(true);
                        return;
                    }
                    setRepairRun(finished?.run || repairController.snapshot());
                    setRepairOpen(true);
                }}/> : repairOpen && (repairRun || repairBlock) ? <PluginIssueRepairTask
                run={repairRun} issue={selected} blocked={repairBlock}
                onPause={() => repairController?.pause?.()}
                onStop={() => repairController?.stop?.()}
                onResume={options => repairController?.resume?.({issue: selected, files, ...options})}
                onReviewContext={() => repairController?.reviewContext?.()}
                onAnswer={text => repairController?.answer?.(text)}
                onDiscard={() => repairController?.discardProposal?.()}
                onReviewProposal={run => {
                    const attempt = inspectablePluginIssueAttempt(selected);
                    if (attempt) onOpenLinkedTask?.({
                        ...attempt, issue: selected, issueId: selected.id, issueNumber: selected.number,
                        proposal: run?.proposal || repairRun?.proposal, review: true,
                    });
                }}
                onFreshBrief={startFresh}
                onBackToIssue={() => {setRepairOpen(false); setRepairBlock(null);}}
                onOpenCurrent={blocked => {
                    const issue = issues.find(item => item.id === blocked.currentIssueId);
                    if (issue) openIssue(issue);
                    const attempt = inspectablePluginIssueAttempt(issue);
                    if (attempt) onOpenLinkedTask?.({...attempt, issue, issueId: issue.id, issueNumber: issue.number});
                    setRepairBlock(null);
                }}/> : ui.editing ? <>
                <div className={styles.toolbar}>
                    <span className={styles.number}>#{selected.number}</span>
                    <IssueStatus status={selected.status}/>
                </div>
                <h2>Edit issue</h2>
                <IssueForm draft={editDraft} errors={formErrors} disabled={busy}
                    submitLabel="Save changes" onChange={changeEdit} onSubmit={saveEdit} onCancel={cancelEdit}/>
            </> : <>
                <div className={styles.toolbar}>
                    <span className={styles.number}>#{selected.number}</span>
                    <IssueStatus status={selected.status}/>
                    <FdoButton onClick={() => openIssue(selected, {edit: true})}>Edit issue</FdoButton>
                </div>
                <h2 ref={issueHeading} tabIndex={-1}>{selected.title}</h2>
                <div className={styles.meta}>
                    <span>{pluginIssuePriorityLabel(selected.priority)} priority</span>
                    <span>{pluginIssueSourceLabel(selected.source)}</span>
                    {!!selected.relativePaths?.length && <span className={styles.path}>{selected.relativePaths.join(', ')}</span>}
                </div>
                {selected.observed ? <section className={styles.section}>
                    <h3>What happened</h3>
                    <p>{selected.observed}</p>
                </section> : null}
                {selected.expected ? <section className={styles.section}>
                    <h3>Acceptance criteria</h3>
                    <p>{selected.expected}</p>
                </section> : null}
                {(selected.relativePaths?.length || selected.evidenceRefs?.length) ? <section className={styles.section}>
                    <h3>Reproduction</h3>
                    {selected.relativePaths?.map(path => <p key={path} className={styles.path}>{path}</p>)}
                    {selected.evidenceRefs?.length ? <>
                        {evidenceStatus === 'loading' && <div role="status"><FdoProgress label="Loading evidence"/>Loading evidence</div>}
                        {(evidenceStatus === 'ready' || evidenceStatus === 'error') && <FdoEvidenceViewer
                            items={evidenceItems} sharePreview={evidenceShare} error={evidenceError}
                            comparison={selected.observed || selected.expected
                                ? {observed: selected.observed, expected: selected.expected} : undefined}
                            onRemove={removeEvidence} onReplace={startReplace} onRelink={relinkEvidence}
                            onOmit={omitEvidence} onShareChange={changeShare} onAcceptNewer={acceptNewerEvidence}/>}
                        {replaceTarget && <form className={styles.replaceForm} onSubmit={event => {event.preventDefault(); submitReplace();}}>
                            <FdoField label="Replace from workspace path" error={replaceError}
                                description="Replace uses a workspace file. Evidence stays on this device.">
                                <AssistantInput value={replacePath} disabled={busy} autoComplete="off"
                                    onChange={event => setReplacePath(event.target.value)}/>
                            </FdoField>
                            <FdoActionBar label="Replace evidence" primary={
                                <FdoButton primary type="submit" disabled={busy}>Replace evidence</FdoButton>
                            }>
                                <FdoButton type="button" disabled={busy} onClick={() => {
                                    setReplaceTarget(null);
                                    setReplacePath('');
                                    setReplaceError('');
                                }}>Cancel replace</FdoButton>
                            </FdoActionBar>
                        </form>}
                    </> : null}
                </section> : null}
                {repairRun && (repairRun.interrupted || ['paused', 'failed', 'stopped', 'needs_review'].includes(repairRun.status)) &&
                    repairRun.issueId === selected.id && <FdoNotification intent="warning">
                    {repairRun.progress}. {repairRun.status === 'needs_review'
                        ? 'Review the proposed changes before applying.'
                        : 'FDO will not resend this repair automatically.'}
                </FdoNotification>}
                {(selected.status === 'needs_review' || selected.status === 'verified' || selected.status === 'closed') &&
                    <p className={styles.section}>Active proposal stays available from this issue. Review keeps the original reproduction, expected outcome and current attempt together.</p>}
                {recoverable && <FdoNotification intent="warning">
                    Starting a fresh brief stops this attempt. Saved files stay unchanged.
                    <FdoButton disabled={busy} onClick={startFresh}>Start fresh brief</FdoButton>
                </FdoNotification>}
                <FdoActionBar label="Issue actions" primary={
                    selected.status === 'needs_review' ?
                        <FdoButton primary disabled={busy} onClick={() => {
                            const attempt = inspectablePluginIssueAttempt(selected);
                            if (attempt && repairController) {
                                repairController.restore?.(attempt.id);
                                setRepairRun(repairController.snapshot());
                            }
                            const saved = repairController?.lookup?.(attempt?.id) || repairController?.snapshot?.();
                            const proposal = saved?.attemptId === attempt?.id ? saved?.proposal || [] : [];
                            if (attempt && onOpenLinkedTask) {
                                onOpenLinkedTask({...attempt, issue: selected, issueId: selected.id, issueNumber: selected.number,
                                    proposal, review: true});
                                return;
                            }
                            localVerification.setFiles(files);
                            setReviewSession(localVerification.open({
                                issue: selected,
                                proposal,
                                attemptId: attempt?.id,
                                taskCompleted: attempt?.status === 'completed',
                            }));
                            setReviewOpen(true);
                        }}>Review proposal</FdoButton> :
                    selected.status === 'closed' ?
                        <FdoButton primary disabled={busy} onClick={async () => {
                            localVerification.open({issue: selected});
                            const result = await localVerification.reopen({issue: selected});
                            if (result?.ok) {
                                repairController?.reviewed?.(selected.attempts.at(-1)?.id, result.issue);
                                void load({quiet: true});
                            }
                            else setError(result?.error || 'The issue could not be reopened.');
                        }}>Reopen issue</FdoButton> :
                    pluginIssueRepairEligible(selected) ?
                        <FdoButton primary disabled={busy} onClick={() => {
                            const current = activePluginRepair(issues);
                            if (current && current.issue.id !== selected.id) {
                                setRepairBlock({
                                    currentIssueId: current.issue.id,
                                    currentIssueNumber: current.issue.number,
                                    currentTaskId: current.attempt.taskId,
                                    currentAttemptId: current.attempt.id,
                                });
                                setRepairOpen(true);
                                return;
                            }
                            if (pluginIssueNeedsFreshBrief(selected)) {
                                setBriefing(true);
                                return;
                            }
                            const pending = inspectablePluginIssueAttempt(selected) || pendingPluginIssueAttempt(selected);
                            if (pending) {
                                onOpenLinkedTask?.({...pending, issue: selected, issueId: selected.id, issueNumber: selected.number});
                                if (repairController) {
                                    repairController.restore?.(pending.id);
                                    setRepairRun(repairController.snapshot());
                                    setRepairOpen(true);
                                }
                                return;
                            }
                            setBriefing(true);
                        }}>{pluginIssueNeedsFreshBrief(selected) ? 'Ask AI to fix' : (inspectablePluginIssueAttempt(selected) || pendingPluginIssueAttempt(selected)) ? 'Open linked repair' : 'Ask AI to fix'}</FdoButton> :
                    selected.status === 'open' ?
                        <FdoButton primary disabled={busy} onClick={() => queueIssue('queued')}>Add to queue</FdoButton> :
                    selected.status === 'queued' ?
                        <FdoButton primary disabled={busy} onClick={() => queueIssue('open')}>Remove from queue</FdoButton> :
                        <FdoButton primary disabled={busy} onClick={() => openIssue(selected, {edit: true})}>Edit issue</FdoButton>
                }>
                    {selected.status === 'open' && pluginIssueRepairEligible(selected) &&
                        <FdoButton disabled={busy} onClick={() => queueIssue('queued')}>Add to queue</FdoButton>}
                    {selected.status === 'queued' &&
                        <FdoButton disabled={busy} onClick={() => queueIssue('open')}>Remove from queue</FdoButton>}
                </FdoActionBar>
                <section className={styles.section}>
                    <h3>Activity</h3>
                    <ol className={styles.activity}>
                        {(selected.activity || []).map(entry => <li key={entry.sequence}>
                            <strong>{pluginIssueActivityLabel(entry)}</strong>
                            <div><small>{entry.actor} · revision {entry.revision}</small></div>
                        </li>)}
                    </ol>
                </section>
            </>}
        </div>}
    </section>;
}
