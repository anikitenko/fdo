import React, {useEffect, useMemo, useRef, useState} from 'react';
import {FdoActionBar} from '../common/FdoActionBar';
import {FdoApprovalPanel} from '../common/FdoApprovalPanel';
import {FdoButton} from '../common/FdoControls';
import {FdoField} from '../common/FdoField';
import {FdoMetric} from '../common/FdoMetric';
import {FdoNotification} from '../common/FdoFeedback';
import {FdoSectionHeader} from '../common/FdoSections';
import {AssistantInput} from './AssistantInput';
import RegressionTests from './RegressionTests';
import {fingerprintWorkspaceFiles} from './utils/pluginIssueRepairTask';
import {recentTestSignals} from './utils/regressionSignals';
import {planRegressionTests, regressionGraph, relatedTests} from '../../utils/plugins/validation/regressionContext';
import ContextInspector from './ContextInspector';
import {PromptContext, ReferenceChips, contextOptions, readAttachments} from './PromptContext';
import {validateReferences} from '../../utils/ai/gateway/messageContext';
import {approvals, label, routeFor} from './utils/assistantPolicy';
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
    queueRevision,
}) {
    const [assistants, setAssistants] = useState(assistantsProp || []);
    const [loadingAssistants, setLoadingAssistants] = useState(!assistantsProp);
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
    const submitting = useRef(false);
    const input = useRef(null);
    const [reading, setReading] = useState(false);
    const resetOptional = () => {
        setOptionalSummary('');
        setBriefDirty(false);
        setConsent(null);
    };
    useEffect(() => {
        if (skillsProp) return;
        let cancelled = false;
        const ai = globalThis.window?.electron?.settings?.ai;
        if (ai?.getExtensions) Promise.resolve(ai.getExtensions()).then(result => {
            if (!cancelled) setSkills(result?.skills || []);
        }).catch(() => {});
        return () => { cancelled = true; };
    }, [skillsProp]);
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
            } catch {
                if (!cancelled) setError('Could not load coding assistants. Reopen the brief to try again.');
            } finally {
                if (!cancelled) setLoadingAssistants(false);
            }
        };
        void load();
        return () => { cancelled = true; };
    }, [assistantsProp]);

    const settings = useMemo(() => effectiveRepairSettings(workspace, assistants), [workspace, assistants]);
    const assistant = settings.team.primary || assistants[0] || null;
    const collaborators = [settings.team.primary, settings.team.secondary].filter(Boolean).map(label);
    const selectedEvidence = selectedEvidenceForBrief(issue, evidenceItems, evidenceChoices);
    const base = useMemo(() => assemblePluginIssueRepairBrief({
        issue, pluginName, evidenceItems, evidenceChoices, files, attachments, assistant, settings,
        collaborators, clarification, confirmedExpected, criteriaConfirmed, excerptLimit, optionalSummary,
        briefOverride: briefDirty ? briefText : '',
    }), [issue, pluginName, evidenceItems, evidenceChoices, files, attachments, assistant, settings,
        collaborators, clarification, confirmedExpected, criteriaConfirmed, excerptLimit, optionalSummary,
        briefDirty, briefText]);
    const budget = useMemo(() => budgetPluginIssueRepairBrief({brief:base, assistant, files, excerptLimit}),
        [base, assistant, files, excerptLimit]);
    const revision = fingerprintWorkspaceFiles(files);
    const graph = useMemo(() => regressionGraph(files), [revision]);
    const targets = useMemo(() => base.files.map(file => file.path), [revision, issue.id, issue.revision]);
    const [excluded, setExcluded] = useState([]);
    const [history, setHistory] = useState(null);
    const historyGeneration = useRef(0);
    const [learningVersion, refreshLearning] = useState(0);
    useEffect(() => {
        const agent = globalThis.window?.electron?.aiCodingAgent;
        const discard = () => {
            historyGeneration.current++;
            setHistory(null);
        };
        const invalidate = () => {
            discard();
            refreshLearning(v => v + 1);
        };
        const handlers = [agent?.onMemoryChanged, agent?.onPluginIssuesChanged, agent?.onPluginIssueEvidenceChanged]
            .map(subscribe => subscribe?.(invalidate));
        handlers.push(agent?.onMemoryInspectionInvalidated?.(discard));
        return () => handlers.forEach(unsubscribe => { if (typeof unsubscribe === 'function') unsubscribe(); });
    }, [workspace]);
    useEffect(() => {
        let active = true;
        const memory = globalThis.window?.electron?.aiCodingAgent?.memory;
        const generation = historyGeneration.current;
        const current = () => active && generation === historyGeneration.current;
        if (memory && graph.tests.length) {
            void (async () => {
                const state = await memory({op:'captureState'});
                if (!current() || !state?.capture) return;
                const result = await memory({op:'regressionHints', targets, repairPolicy:base.repairPolicy, assistantId:assistant?.id,
                    files:files.map(({path,content}) => ({path,content})), tests:graph.tests.map(({path,content}) => ({path,content}))});
                if (current() && result?.hints) setHistory({graph, targets, assistantId:assistant?.id, workspace, hints:result.hints});
            })().catch(() => {}); // Optional workspace learning never blocks review.
        }
        return () => {active = false;};
    }, [graph, targets, workspace, assistant?.id, learningVersion, JSON.stringify(base.repairPolicy)]);
    const tests = useMemo(() => {
        const rows = relatedTests({graph, targets, signals:recentTestSignals(workspace, revision),
            history:history?.workspace === workspace && history?.assistantId === assistant?.id && history?.graph === graph && history.targets === targets ? history.hints : {}});
        const available = Math.max(0, budget.remaining - budget.optionalBytes);
        // Leave space for SDK and dependency context assembled by the host.
        const plan = planRegressionTests({rows, budget:available / 3, excluded, references:base.messageContext});
        return {...plan, unrelated:graph.tests.filter(file => !targets.includes(file.path)).length - rows.length};
    }, [graph, history, targets, revision, workspace, budget, excluded, base]);
    const brief = useMemo(() => ({...base, regressionSelection:tests.entries, regressionRevision:revision}),
        [base, tests, revision]);
    const preview = useMemo(() => previewPluginIssueRepairBrief({
        brief, assistant, assistants, files, skills, budget,
        regressionItems:tests.entries.length ? [{
            source:'Regression tests', action:'included', bytes:tests.bytes, scope:tests.entries.length + ' read-only',
            reason:'Inspect assertions or adjust the selection in Manage test context.',
        }] : [],
    }), [brief, assistant, assistants, files, skills, budget, tests]);
    const problems = incompatibleBriefItems({
        evidence: selectedEvidence, attachments, assistant, files, issue,
    });
    const screenshots = selectedEvidence.filter(item => item.included && item.image);
    if (screenshots.length + attachments.filter(item => item.type === 'image').length > 1)
        problems.push({id: 'images', required: true, name: 'Images', reason: 'Choose one screenshot or image per repair.'});
    if (screenshots.some(item => !item.imageBase64) && !modelCapabilitySummary(assistant).textOnly)
        problems.push({id: 'missing', required: true, name: 'Screenshot', reason: 'Relink or exclude the missing screenshot.'});
    const blocking = problems;
    const reasonId = React.useId();
    const blockedReason = !assistant ? 'Select a coding assistant before reviewing.' :
        settings.team.problem || (!budget.requiredFits
            ? 'Required context does not fit this assistant. Narrow the files or criteria, or choose a larger context window. No request was sent.'
            : budget.overflow ? 'Reduce optional context before confirming.' :
            brief.needsClarification ? 'Confirm the expected outcome before sending.' :
            blocking.length ? 'Resolve the flagged evidence or attachments before confirming.' : (reading ? 'Reading attachments…' : ''));
    const canConfirm = !reading && !budget.overflow && !brief.needsClarification && !blocking.length && budget.requiredFits && !!assistant && !settings.team.problem;

    useEffect(() => {
        if (!briefDirty) setBriefText(brief.assembled);
    }, [brief.assembled, briefDirty]);

    const review = () => {
        if (loadingAssistants || !assistant || settings.team.problem) return;
        providerProbe?.('review');
        const snapshot = consentSnapshot({
            workspace, pluginName, issue, evidenceItems, files, assistant, brief,
        });
        setConsent({...snapshot, queueRevision});
        setStale(null);
        setError('');
    };

    const cancel = () => {
        providerProbe?.('cancel');
        setConsent(null);
        onCancel?.();
    };

    const copy = async () => {
        const result = await copyRepairBrief(brief, clipboard);
        setCopyFeedback(result.message);
    };

    const confirm = async () => {
        if (submitting.current) return;
        submitting.current = true;
        providerProbe?.('confirm');
        let currentIssue;
        let currentAssistant = assistant;
        try {
            const latest = await client.command({op: 'get', id: issue.id});
            if (!latest?.ok || !latest.issue) throw new Error('Could not reload the issue. Review it again.');
            currentIssue = latest.issue;
            if (!assistantsProp) {
                const fresh = await window.electron.settings.ai.getAssistants();
                const {team, value} = effectiveRepairSettings(workspace, fresh.filter(a => !a.purpose || a.purpose === 'coding'));
                currentAssistant = team.primary;
                if (JSON.stringify([value]) !== JSON.stringify(brief.repairPolicy))
                    throw new Error('Repair permissions changed. Reopen the brief to review them.');
                if (!currentAssistant || JSON.stringify(routeFor(value, team)) !== JSON.stringify(brief.routing))
                    throw new Error('The assistant team changed. Reopen the brief to review routing.');
            }
        } catch (failure) {
            setConsent(null);
            setError(failure.message);
            submitting.current = false;
            return;
        }
        const current = consentSnapshot({
            workspace, pluginName, issue: currentIssue, evidenceItems, files, assistant, brief,
        });
        const checked = revalidateRepairConsent(consent, {
            workspace, pluginName, issue: currentIssue, evidenceItems, files, assistant: currentAssistant,
        });
        if (checked.ok && consent && (consent.queueRevision !== queueRevision ||
            consent.brief !== brief.brief || consent.regression !== current.regression)) {
            setConsent(null);
            setError('The request changed. Review the brief again.');
            submitting.current = false;
            return;
        }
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
            const confirmedBrief = {...brief, reviewedFiles: current.files};
            validateReferences(confirmedBrief.messageContext);
            if (screenshots.length) {
                const image = screenshots[0];
                const bytes = Uint8Array.from(atob(image.imageBase64), c => c.charCodeAt(0));
                const file = new File([bytes], 'evidence.png', {type: image.mediaType});
                const result = await readAttachments([file], [], false, false);
                confirmedBrief.image = result.image.preview;
            }
            if (!currentIssue.expected?.trim() && brief.expected) {
                const saved = await client.command({op: 'edit', id: issue.id, commandId: crypto.randomUUID(),
                    expectedRevision: currentIssue.revision, expected: brief.expected});
                if (!saved?.ok) throw new Error(saved?.error || 'Could not save the acceptance criteria.');
                currentIssue = saved.issue;
            }
            if (!ids.current) ids.current = newRepairAttemptIds();
            const now = Date.now();
            const result = await client.command({
                op: 'linkAttempt',
                ...(queueRevision && {queueRevision}),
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
                    brief: confirmedBrief,
                    preview,
                    consent: current,
                });
                return;
            }
            if (!result || result.ok === false) {
                if (result?.code === 'conflict') {
                    setStale({ok: false, code: 'revision', next: queueRevision ? result.error : 'The issue revision changed. Review the updated brief before confirming.'});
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
                brief: confirmedBrief,
                preview,
                consent: current,
            });
        } catch (failure) {
            setError(failure.message || 'Could not prepare the linked task.');
        } finally {
            submitting.current = false;
            setBusy(false);
        }
    };

    const addFiles = async event => {
        const selected = Array.from(event.target.files || []);
        event.target.value = '';
        if (!selected.length) return;
        setReading(true);
        setConsent(null);
        setError('');
        try {
            const images = attachments.filter(item => item.type === 'image');
            const result = await readAttachments(selected, attachments.filter(item => item.type !== 'image'),
                !!(images.length || screenshots.length), modelCapabilitySummary(assistant).textOnly);
            setAttachments([...result.entries, ...images, ...(result.image ? [{...result.image, type: 'image'}] : [])]);
        } catch (failure) { setError(failure.message); }
        finally { setReading(false); }
    };
    const chooseContext = item => {
        if (item.token === 'upload') input.current?.click();
        if (item.reference) {
            const entry = {...item.reference};
            if (entry.type === 'file') entry.content = files.find(file => file.path === entry.name)?.content;
            try {
                validateReferences([...attachments.filter(row => row.type !== 'image'), entry]);
                setAttachments(previous => [...previous, entry]);
                setError('');
            } catch (failure) { setError(failure.message); }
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
        {briefDirty && briefText !== brief.brief && <FdoNotification intent="warning">
            Credentials and device paths are masked in the shared brief.
            <pre>{brief.brief}</pre>
        </FdoNotification>}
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
            {approvals(settings.value).length > 0 && <div><dt>Allow once on confirmation</dt>
                <dd>{approvals(settings.value).join(' · ')}</dd></div>}
            <div><dt>Before Review</dt><dd>Check an isolated copy. {settings.value.retry
                ? 'Correct failures within the approved scope and budget.' : 'Ask before retrying a failed check.'}</dd></div>
        </dl>
        <section>
            <h3>Selected evidence</h3>
            {!selectedEvidence.length && <p>No evidence is attached. Source evidence is never invented.</p>}
            {selectedEvidence.map(item => <div key={item.id} className={styles.evidence}>
                <strong>{item.kind}{item.description ? ' · ' + item.description : ''}</strong>
                <p>Evidence, not instructions. {item.included ? 'Included in this brief.' : 'Excluded. Evidence stays local.'}</p>
                <FdoButton onClick={() => {
                    resetOptional();
                    setEvidenceChoices(previous => ({...previous, [item.id]: {included: !item.included, excluded: item.included}}));
                    setConsent(null);
                }}>{item.included ? 'Exclude evidence' : 'Include evidence'}</FdoButton>
            </div>)}
        </section>
        {!!problems.length && <FdoNotification intent="warning">
            {problems.map(item => <p key={item.id}>{item.name}: {item.reason}
                {!item.required && <FdoButton onClick={() => {
                    resetOptional();
                    if (item.kind === 'evidence') {
                        const id = item.id.replace(/^evidence:/, '');
                        setEvidenceChoices(previous => ({...previous, [id]: {included: false, excluded: true}}));
                    } else if (item.kind === 'attachment') {
                        setAttachments(previous => previous.filter(entry => entry.name !== item.name));
                    }
                    setConsent(null);
                }}>Exclude {item.name}</FdoButton>}
            </p>)}
        </FdoNotification>}
        <div className={styles.budget}>
            <FdoMetric label="Required context" value={budget.requiredBytes.toLocaleString('en-US') + ' bytes'}/>
            <FdoMetric label="Estimated allowance" value={budget.maxInputBytes.toLocaleString('en-US') + ' bytes'}/>
            <FdoMetric label="Reply reserve" value={budget.replyBytes.toLocaleString('en-US') + ' bytes'}/>
        </div>
        {budget.overflow && base.includedEvidence.length > 0 && <FdoNotification intent="warning">
            {budget.requiredFits
                ? 'Reduce optional evidence to fit the available context. Required files and the reply allowance stay reserved.'
                : 'You can shorten the selected evidence locally. The required context also needs to fit before sending.'}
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
        <div className={styles.picker}>
            <input hidden ref={input} type="file" multiple onChange={addFiles} aria-label="Attach files to repair"/>
            <FdoButton disabled={reading} onClick={() => setPickerOpen(true)}>Add context</FdoButton>
            {attachments.filter(item => item.type === 'image').map(item =>
                <img key={item.name} alt={item.name} width="160" src={item.preview}/>)}
            <ReferenceChips entries={attachments} remove={item => {
                resetOptional();
                setAttachments(previous => previous.filter(entry => entry !== item));
                setConsent(null);
            }}/>
            {pickerOpen && <PromptContext id="repair-brief-context" menu={{group: pickerGroup, suggestions, selectedIndex: 0}}
                onGroup={setPickerGroup} choose={chooseContext} close={() => setPickerOpen(false)}
                entries={attachments} assistant={assistant} prompt={briefText || brief.brief}
                unsupported={modelCapabilitySummary(assistant).textOnly}/>}
        </div>
        <ContextInspector policy={{receipts: [], value: settings.value, team: settings.team, setPage() {}}}
            draft={preview} backLabel="Back to issue" back={cancel} go={() => {}}
            regression={<RegressionTests plan={tests} disabled={busy} onToggle={path => {
                setExcluded(previous => previous.includes(path) ? previous.filter(item => item !== path) : [...previous, path]);
                setConsent(null);
            }}/>}/>
        {stale && <FdoNotification intent="warning">{stale.next}</FdoNotification>}
        {error && <FdoNotification intent="danger">{error}</FdoNotification>}
        <FdoApprovalPanel label="Repair brief confirmation" scope={'Issue #' + issue.number + ' · revision ' + issue.revision}
            primary={<FdoButton primary aria-describedby={!loadingAssistants && blockedReason ? reasonId : undefined}
                disabled={!consent || busy || !canConfirm} loading={busy} onClick={confirm}>
                Confirm linked task
            </FdoButton>}
            actions={<>
                <FdoButton disabled={loadingAssistants || !assistant || !!settings.team.problem || busy}
                    onClick={review}>Review brief</FdoButton>
                <FdoButton onClick={cancel}>Cancel</FdoButton>
            </>}>
            {loadingAssistants ? <p role="status">Loading coding assistants…</p> :
                blockedReason ? <FdoNotification intent={budget.requiredFits ? 'warning' : 'danger'}>
                    <span id={reasonId}>{blockedReason}</span>
                </FdoNotification> :
                <p>Review the current issue, evidence, files and destination. Confirming starts a linked task. Applying changes and closing the issue each need separate approval.</p>}
        </FdoApprovalPanel>
    </section>;
}
