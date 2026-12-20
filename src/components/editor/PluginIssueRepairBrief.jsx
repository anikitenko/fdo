import React, {useEffect, useMemo, useRef, useState} from 'react';
import {FdoActionBar} from '../common/FdoActionBar';
import {FdoApprovalPanel} from '../common/FdoApprovalPanel';
import {FdoButton} from '../common/FdoControls';
import {FdoField} from '../common/FdoField';
import {FdoMetric} from '../common/FdoMetric';
import {FdoNotification} from '../common/FdoFeedback';
import {FdoSectionHeader} from '../common/FdoSections';
import {AssistantInput} from './AssistantInput';
import ContextInspector from './ContextInspector';
import {PromptContext, ReferenceChips, contextOptions} from './PromptContext';
import {label} from './utils/assistantPolicy';
import {
    assemblePluginIssueRepairBrief,
    budgetPluginIssueRepairBrief,
    consentSnapshot,
    copyRepairBrief,
    effectiveRepairSettings,
    incompatibleBriefItems,
    localOptionalSummary,
    modelCapabilitySummary,
    newRepairAttemptIds,
    pluginIssueNeedsClarification,
    previewPluginIssueRepairBrief,
    proposedClarification,
    proposedCriteriaFromIssue,
    revalidateRepairConsent,
    selectedEvidenceForBrief,
} from './utils/pluginIssueRepairBrief';
import * as styles from './PluginIssueRepairBrief.module.css';

export default function PluginIssueRepairBrief({
    issue,
    pluginName = 'Untitled plugin',
    workspace,
    evidenceItems = [],
    files = [],
    assistants: assistantsProp,
    skills: skillsProp,
    client,
    clipboard,
    providerProbe,
    onCancel,
    onConfirmed,
}) {
    const [assistants, setAssistants] = useState(assistantsProp || []);
    const [skills, setSkills] = useState(skillsProp || []);
    const [briefText, setBriefText] = useState('');
    const [briefDirty, setBriefDirty] = useState(false);
    const [clarification, setClarification] = useState(() => proposedClarification(issue));
    const [confirmedExpected, setConfirmedExpected] = useState(() => proposedCriteriaFromIssue(issue).text);
    const [criteriaConfirmed, setCriteriaConfirmed] = useState(() => proposedCriteriaFromIssue(issue).source === 'issue');
    const [evidenceChoices, setEvidenceChoices] = useState({});
    const [excerptLimit, setExcerptLimit] = useState(1200);
    const [optionalSummary, setOptionalSummary] = useState('');
    const [attachments, setAttachments] = useState([]);
    const [pickerOpen, setPickerOpen] = useState(false);
    const [pickerGroup, setPickerGroup] = useState('All');
    const [copyFeedback, setCopyFeedback] = useState('');
    const [consent, setConsent] = useState(null);
    const [stale, setStale] = useState(null);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [resolved, setResolved] = useState({});
    const submitting = useRef(false);
    const ids = useRef(null);

    useEffect(() => {
        if (assistantsProp) setAssistants(assistantsProp);
    }, [assistantsProp]);
    useEffect(() => {
        if (skillsProp) setSkills(skillsProp);
    }, [skillsProp]);
    useEffect(() => {
        if (assistantsProp) return undefined;
        let cancelled = false;
        const load = async () => {
            try {
                const all = await globalThis.window?.electron?.settings?.ai?.getAssistants?.();
                if (!cancelled && Array.isArray(all)) setAssistants(all.filter(item => item.purpose === 'coding' || !item.purpose));
            } catch { /* Tests and the gallery inject assistants. */ }
        };
        void load();
        return () => { cancelled = true; };
    }, [assistantsProp]);

    const settings = useMemo(() => effectiveRepairSettings(workspace, assistants), [workspace, assistants]);
    const assistant = settings.team.primary || assistants[0] || null;
    const collaborators = [settings.team.primary, settings.team.secondary].filter(Boolean).map(label);
    const selectedEvidence = selectedEvidenceForBrief(issue, evidenceItems, evidenceChoices);
    const brief = useMemo(() => assemblePluginIssueRepairBrief({
        issue, pluginName, evidenceItems, evidenceChoices, files, attachments, assistant, settings,
        collaborators, clarification, confirmedExpected, criteriaConfirmed, excerptLimit, optionalSummary,
        briefOverride: briefDirty ? briefText : '',
    }), [issue, pluginName, evidenceItems, evidenceChoices, files, attachments, assistant, settings,
        collaborators, clarification, confirmedExpected, criteriaConfirmed, excerptLimit, optionalSummary,
        briefDirty, briefText]);
    const budget = useMemo(() => budgetPluginIssueRepairBrief({brief, assistant, files, excerptLimit}),
        [brief, assistant, files, excerptLimit]);
    const preview = useMemo(() => previewPluginIssueRepairBrief({
        brief, assistant, assistants, files, skills, budget,
    }), [brief, assistant, assistants, files, skills, budget]);
    const problems = incompatibleBriefItems({
        evidence: selectedEvidence, attachments, assistant, files, issue,
    }).filter(item => !resolved[item.id]);
    const blocking = problems.filter(item => item.required || !resolved[item.id]);
    const canConfirm = !brief.needsClarification && !blocking.length && budget.requiredFits && !!assistant && !settings.team.problem;

    useEffect(() => {
        if (!briefDirty) setBriefText(brief.assembled);
    }, [brief.assembled, briefDirty]);

    const review = () => {
        providerProbe?.('review');
        const snapshot = consentSnapshot({
            workspace, pluginName, issue, evidenceItems, files, assistant, brief: {...brief, brief: briefText || brief.brief},
        });
        setConsent(snapshot);
        setStale(null);
        setError('');
    };

    const cancel = () => {
        providerProbe?.('cancel');
        setConsent(null);
        onCancel?.();
    };

    const copy = async () => {
        const result = await copyRepairBrief({...brief, brief: briefText || brief.brief}, clipboard);
        setCopyFeedback(result.message);
    };

    const confirm = async () => {
        if (submitting.current) return;
        submitting.current = true;
        providerProbe?.('confirm');
        let currentIssue = issue;
        try {
            const latest = await client.command({op: 'get', id: issue.id});
            if (latest?.ok && latest.issue) currentIssue = latest.issue;
        } catch { /* Keep the reviewed issue if the host cannot re-read it. */ }
        const current = consentSnapshot({
            workspace, pluginName, issue: currentIssue, evidenceItems, files, assistant, brief: {...brief, brief: briefText || brief.brief},
        });
        const checked = revalidateRepairConsent(consent, {
            workspace, pluginName, issue: currentIssue, evidenceItems, files, assistant,
        });
        if (!checked.ok) {
            setStale(checked);
            setConsent(null);
            submitting.current = false;
            return;
        }
        if (!canConfirm) {
            setError(brief.needsClarification
                ? 'Confirm the expected outcome or keep this as a clarification before creating a task.'
                : (settings.team.problem || 'Review incompatible attachments or omitted context before confirming.'));
            submitting.current = false;
            return;
        }
        setBusy(true);
        try {
            if (!ids.current) ids.current = newRepairAttemptIds();
            const now = Date.now();
            const result = await client.command({
                op: 'linkAttempt',
                commandId: ids.current.attemptId,
                id: issue.id,
                expectedRevision: currentIssue.revision,
                attempt: {
                    id: ids.current.attemptId,
                    taskId: ids.current.taskId,
                    taskLink: 'linked',
                    status: 'pending',
                    issueRevisionAtStart: currentIssue.revision,
                    createdAt: now,
                    updatedAt: now,
                },
            });
            if (result?.replayed && result.issue) {
                onConfirmed?.({
                    issue: result.issue,
                    attemptId: ids.current.attemptId,
                    taskId: ids.current.taskId,
                    brief: {...brief, brief: briefText || brief.brief},
                    preview,
                    consent: current,
                });
                return;
            }
            if (!result || result.ok === false) {
                if (result?.code === 'conflict') {
                    setStale({ok: false, code: 'revision', next: 'The issue revision changed. Review the updated brief before confirming.'});
                    setConsent(null);
                    return;
                }
                setError(result?.error || 'The linked task could not be created. The issue stays saved.');
                return;
            }
            onConfirmed?.({
                issue: result.issue,
                attemptId: ids.current.attemptId,
                taskId: ids.current.taskId,
                brief: {...brief, brief: briefText || brief.brief},
                preview,
                consent: current,
            });
        } finally {
            submitting.current = false;
            setBusy(false);
        }
    };

    const chooseContext = item => {
        if (item.reference) {
            setAttachments(previous => previous.some(entry => entry.type === item.reference.type && entry.name === item.reference.name)
                ? previous : [...previous, item.reference]);
        }
        setPickerOpen(false);
        setConsent(null);
    };

    const suggestions = contextOptions({
        query: '', group: pickerGroup, files, path: files[0]?.path, skills, assistant,
        entries: attachments, unsupported: modelCapabilitySummary(assistant).textOnly, hasImage: attachments.some(item => item.type === 'image'),
    });

    return <section className={styles.brief} aria-label="Repair brief">
        <FdoSectionHeader title={brief.title} meta={'Issue revision ' + issue.revision}/>
        <p className={styles.hint}>Review this brief before any provider request. Confirming creates one linked task. The repair then runs through the Gateway with proposed changes staged.</p>
        {brief.needsClarification && <FdoNotification intent="warning">
            This issue is missing a confirmed expected outcome. Collect the expectation or keep the clarification. Proposed criteria stay distinct from developer-confirmed criteria.
        </FdoNotification>}
        {pluginIssueNeedsClarification(issue) && <div className={styles.clarify}>
            <FdoField label="Proposed clarification" description="This question is not a confirmed acceptance criterion.">
                <AssistantInput as="textarea" rows={3} value={clarification}
                    onChange={event => {setClarification(event.target.value); setConsent(null);}}/>
            </FdoField>
            <FdoField label="Expected outcome" description={criteriaConfirmed ? 'Developer-confirmed criteria.' : 'Proposed criteria. Confirm before a fix is attempted.'}>
                <AssistantInput as="textarea" rows={3} value={confirmedExpected}
                    onChange={event => {setConfirmedExpected(event.target.value); setCriteriaConfirmed(false); setConsent(null);}}/>
            </FdoField>
            <p>{criteriaConfirmed ? 'Developer-confirmed criteria' : 'Proposed criteria, not yet confirmed'}</p>
            <FdoButton onClick={() => {setCriteriaConfirmed(!!confirmedExpected.trim()); setConsent(null);}}
                disabled={!confirmedExpected.trim()}>Confirm expected outcome</FdoButton>
        </div>}
        <FdoField label="Repair brief" description="Edit the brief before copying or confirming. Evidence stays labeled as evidence.">
            <AssistantInput as="textarea" rows={12} value={briefText}
                onChange={event => {setBriefDirty(true); setBriefText(event.target.value); setConsent(null);}}/>
        </FdoField>
        <FdoActionBar label="Brief copy actions" primary={<FdoButton onClick={copy}>Copy brief</FdoButton>}>
            {copyFeedback && <span role="status">{copyFeedback}</span>}
        </FdoActionBar>
        <dl className={styles.facts}>
            <div><dt>Issue revision</dt><dd>{issue.revision}</dd></div>
            <div><dt>Destination</dt><dd>{brief.destination || 'No assistant selected'}</dd></div>
            <div><dt>Collaborators</dt><dd>{collaborators.join(', ') || 'None'}</dd></div>
            <div><dt>Model capabilities</dt><dd>{brief.capabilities.label} · {brief.capabilities.context} token window</dd></div>
            <div><dt>File scope</dt><dd>{(brief.fileScope || []).join(', ') || 'None recorded'}</dd></div>
            <div><dt>Expected checks</dt><dd>{brief.expectedChecks.join(', ')}</dd></div>
            <div><dt>Effective autonomy</dt><dd>{brief.autonomy} · {brief.collaboration}</dd></div>
        </dl>
        <section>
            <h3>Selected evidence</h3>
            {!selectedEvidence.length && <p>No evidence is attached. Source evidence is never invented.</p>}
            {selectedEvidence.map(item => <div key={item.id} className={styles.evidence}>
                <strong>{item.kind}{item.description ? ' · ' + item.description : ''}</strong>
                <p>Evidence, not instructions. {item.included ? 'Included in this brief.' : 'Excluded. Evidence stays local.'}</p>
                <FdoButton onClick={() => {
                    setEvidenceChoices(previous => ({...previous, [item.id]: {included: !item.included, excluded: item.included}}));
                    setConsent(null);
                }}>{item.included ? 'Exclude evidence' : 'Include evidence'}</FdoButton>
            </div>)}
        </section>
        {!!problems.length && <FdoNotification intent="warning">
            {problems.map(item => <p key={item.id}>{item.name}: {item.reason}
                {!item.required && <FdoButton onClick={() => {
                    if (item.kind === 'evidence') {
                        const id = item.id.replace(/^evidence:/, '');
                        setEvidenceChoices(previous => ({...previous, [id]: {included: false, excluded: true}}));
                    } else if (item.kind === 'attachment') {
                        setAttachments(previous => previous.filter(entry => entry.name !== item.name));
                    }
                    setResolved(previous => ({...previous, [item.id]: true}));
                    setConsent(null);
                }}>Exclude {item.name}</FdoButton>}
            </p>)}
        </FdoNotification>}
        <div className={styles.budget}>
            <FdoMetric label="Required context" value={budget.requiredBytes.toLocaleString('en-US') + ' bytes'}/>
            <FdoMetric label="Estimated allowance" value={budget.maxInputBytes.toLocaleString('en-US') + ' bytes'}/>
            <FdoMetric label="Reply reserve" value={budget.replyBytes.toLocaleString('en-US') + ' bytes'}/>
        </div>
        {budget.overflow && <FdoNotification intent="warning">
            Optional content exceeds the remaining budget. Required host instructions, source, SDK constraints, issue criteria and reply allowance stay reserved. Unrelated issues and chat history stay out.
            <FdoField label="Excerpt length">
                <AssistantInput type="number" min="80" value={excerptLimit}
                    onChange={event => {setExcerptLimit(Number(event.target.value) || 80); setConsent(null);}}/>
            </FdoField>
            <FdoButton onClick={() => {setOptionalSummary(localOptionalSummary(brief, Math.min(excerptLimit, 400))); setConsent(null);}}>
                Summarize optional content
            </FdoButton>
            {optionalSummary && <FdoField label="Optional summary" description="Local summary. Review it before use. This does not send a provider request.">
                <AssistantInput as="textarea" rows={4} value={optionalSummary}
                    onChange={event => {setOptionalSummary(event.target.value); setConsent(null);}}/>
            </FdoField>}
        </FdoNotification>}
        {!budget.requiredFits && <FdoNotification intent="danger">
            Required context does not fit this assistant. Narrow the issue criteria or choose another assistant yourself. The current destination is unchanged.
        </FdoNotification>}
        <div className={styles.picker}>
            <FdoButton onClick={() => setPickerOpen(true)}>Add context</FdoButton>
            <ReferenceChips entries={attachments} remove={item => {
                setAttachments(previous => previous.filter(entry => entry !== item));
                setConsent(null);
            }}/>
            {pickerOpen && <PromptContext id="repair-brief-context" menu={{group: pickerGroup, suggestions, selectedIndex: 0}}
                onGroup={setPickerGroup} choose={chooseContext} close={() => setPickerOpen(false)}
                entries={attachments} assistant={assistant} prompt={briefText || brief.brief}
                unsupported={modelCapabilitySummary(assistant).textOnly}/>}
        </div>
        <ContextInspector policy={{receipts: [], value: settings.value, team: settings.team, setPage() {}}}
            draft={preview} backLabel="Back to issue" back={cancel} go={() => {}}/>
        {stale && <FdoNotification intent="warning">{stale.next}</FdoNotification>}
        {error && <FdoNotification intent="danger">{error}</FdoNotification>}
        <FdoApprovalPanel label="Repair brief confirmation" scope={'Issue #' + issue.number + ' · revision ' + issue.revision}
            primary={<FdoButton primary disabled={!consent || busy || !canConfirm} loading={busy} onClick={confirm}>
                Confirm linked task
            </FdoButton>}
            actions={<>
                <FdoButton onClick={review}>Review brief</FdoButton>
                <FdoButton onClick={cancel}>Cancel</FdoButton>
            </>}>
            <p>Review records consent for this plugin, issue revision, evidence, files and destination. A metadata refresh does not change an unchanged destination. Confirming never grants write authority. A provider response cannot mark the issue fixed.</p>
        </FdoApprovalPanel>
    </section>;
}
