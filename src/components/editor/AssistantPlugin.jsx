import {FdoField} from '../common/FdoField';
import {FdoCodeBlock} from '../common/FdoCodeBlock';
import {GuideReview} from './GuideReview';
import AiCodingActivity from './AiCodingActivity';
import {FdoDisclosure} from '../common/FdoDisclosure';
import {FdoNotification} from '../common/FdoFeedback';
import {FdoSectionHeader, FdoApprovalFooter} from '../common/FdoSections';
import {FdoButton} from '../common/FdoControls';
import React, {useEffect, useRef, useState} from 'react';
import {Icon} from '@blueprintjs/core';
import {AssistantSettings, RunApproval, SettingsTabs} from './AssistantSettings';
import useAssistantPolicy from './useAssistantPolicy';
import ContextInspector from './ContextInspector';
import CandidateReport from './CandidateReport';
import {buildValidationRepairPlanPrompt, getValidationRepairPaths, mergeValidationRepairResponse} from './utils/aiCodingAgentPlanRepair';
import {previewContext, modes, profileName} from './utils/assistantPolicy';
import AiCodingDecisionDialog from './AiCodingDecisionDialog';
import {FdoMessageBubble} from '../common/FdoMessageBubble';
import {Checks, Execution, ModelPicker} from './AssistantFlow';
import {candidateFiles, checkPlugin, destinationFor, plannedPaths, pluginRequest, savePluginDraft} from './utils/assistantPlugin';
import {validateNewPluginName} from '../../utils/plugins/authoring/pluginNameValidation';
import * as s from './AssistantFlow.module.css';

// This task targets a new sandbox. Never route its proposal through the active
// editor's apply handlers or supply the current editor's code or memory.
export default function AssistantPlugin({workspace, taskSection, taskActive, taskVisible = true, onNavigate: go, onActivityChange, eventDocument, settingsTarget}) {
    const [form, setForm] = useState({name: '', brief: '', criteria: ''});
    const [assistants, setAssistants] = useState([]);
    const policy = useAssistantPolicy(workspace, assistants, true, settingsTarget);
    const assistant = policy.team.primary || assistants[0];
    const choose = policy.choose;
    const [comparison, setComparison] = useState(null);
    const editPolicy = page => {policy.setPage(page); go('Agent settings');};
    const [candidate, setCandidate] = useState(null);
    const [guide, setGuide] = useState(null);
    const [decision, setDecision] = useState(null);
    const [checkpoint, setCheckpoint] = useState(null);
    const [run, setRun] = useState({phase: 'draft', entries: []});
    const [report, setReport] = useState(null);
    const [progress, setProgress] = useState(null);
    const [file, setFile] = useState(0);
    const [error, setError] = useState('');
    const [working, setWorking] = useState(false);
    const [elapsed, setElapsed] = useState(0);
    const active = useRef(null);
    const mounted = useRef(false);
    const reviewing = useRef(false);
    const agent = window.electron.aiCodingAgent;
    const plugin = window.electron.plugin;
    const name = validateNewPluginName(form.name);
    const running = run.phase === 'running';
    const saved = run.phase === 'created';
    const ready = run.phase === 'review';
    const pending = !!(guide || decision || policy.pending);
    const unusedDraft = run.phase === 'draft' && !form.name && !form.brief && !form.criteria &&
        !working && !checkpoint && !error && !pending && !Object.keys(policy.rows[2]).length;
    const phase = pending ? 'Approval needed' : run.stage || 'Plugin brief';
    const log = (message, phase) => setRun(previous => ({...previous, stage: message,
        entries: [...previous.entries, {id: previous.entries.length + 1, message, metadata: {phase}}]}));
    useEffect(() => {
        mounted.current = true;
        let disposed = false;
        const settings = window.electron.settings.ai;
        let updated = false;
        const refresh = (_, items) => {
            updated = true;
            if (!disposed) setAssistants(items.filter(item => item.purpose === 'coding'));
        };
        settings.on?.updated?.(refresh);
        settings.getAssistants().then(items => {
            if (!updated) refresh(null, items);
        }).catch(() => {if (!disposed) setError('Could not load coding assistants.');});
        const unsubscribe = agent.on.streamDelta(data => {
            if (!active.current || data.requestId !== active.current) return;
            if (data.type === 'context-receipt') policy.inspect({...data.receipt, kind:
                policy.active.current?.retries && data.receipt.kind === 'Initial request' ? 'Retry' : data.receipt.kind});
            else if (data.type === 'candidate-report') setComparison(data.report);
            else if (data.type === 'skill-review') {
                setGuide({...data, note: Object.values(data.errors || {}).join('\n')});
                log(data.proposal ? 'Correct the guide proposal' : 'Review SKILL.md', 'guide');
                go('Agent execution');
            } else if (data.type === 'developer-decision') {
                setDecision(data);
                go('Agent execution');
            } else if (data.type === 'generation-checkpoint') {
                const saved = data.checkpoint;
                if (!saved) return;
                setCheckpoint(saved);
                setProgress({completed: saved.completedFileCount, total: saved.completedFileCount + saved.pendingFileCount});
            } else if (data.type === 'stage') {
                const {index, total, path} = data.estimate || {};
                if (path && Number.isInteger(index) && index > 0 && index <= total) setProgress({completed: index - 1, total});
                log(data.label || (path ? 'Generating ' + path : 'Generating plugin files'), 'generation');
            } else if (data.type === 'status' && data.message) log(data.message, data.metadata?.phase || 'request');
        });
        return () => {
            disposed = true;
            settings.off?.updated?.(refresh);
            mounted.current = false;
            unsubscribe?.();
            if (active.current) void agent.cancelRequest({requestId: active.current});
            active.current = null;
        };
    }, [agent, go]);
    useEffect(() => {
        if (!running) return;
        const timer = setInterval(() => setElapsed(Date.now() - run.started), 1000);
        return () => clearInterval(timer);
    }, [running, run.started]);
    useEffect(() => {
        onActivityChange({unusedDraft, runId: run.id, taskTitle: form.name.trim() || 'New plugin', isLoading: running, stage: phase, latestStatus: phase,
            elapsedMs: elapsed, stageElapsedMs: elapsed, guideReviewPending: pending, hasDraft: !candidate,
            needsReview: ready, requestStopped: run.phase === 'stopped', hasResponse: saved,
            error, entries: run.entries, detached: eventDocument !== document});
    }, [onActivityChange, unusedDraft, form.name, running, phase, elapsed, pending, candidate, ready, saved, run, error, eventDocument]);

    function edit(key, value) {
        setForm({...form, [key]: value});
        setError('');
        setCheckpoint(null);
    }
    const checkName = () => destinationFor(form.name, plugin, localStorage, workspace);
    async function preview() {
        setError('');
        setWorking(true);
        try {
            const target = await checkName();
            const saved = await agent.getGenerationCheckpoint({workspaceId: target.workspaceId, workspaceFiles: []});
            if (!saved?.success) throw new Error(saved?.error || 'Cannot check saved progress.');
            setCheckpoint(saved.checkpoint);
            setRun({phase: 'preview', entries: [], target, request: pluginRequest(form, target.id)});
        } catch (failure) {setError(failure.message);}
        finally {setWorking(false);}
    }
    function launch(resume) {
        policy.request({title: resume ? 'Resume generation' : 'Create plugin', onError: setError,
            describe: () => ({text: resume ? checkpoint.requirements : run.request, id: run.target.id, checkpoint: checkpoint?.id}),
            start: approved => generate(resume, approved)});
    }
    async function generate(resume, approved) {
        if (active.current || !assistant || run.phase !== 'preview') return;
        let requestId = crypto.randomUUID();
        active.current = requestId;
        const assertActive = () => {
            if (!mounted.current || active.current !== requestId) throw new Error('Request stopped.');
        };
        const request = resume ? checkpoint.requirements : run.request;
        setRun({phase: 'running', id: requestId, started: Date.now(), entries: [], request, target: run.target});
        setComparison(null);
        setError(''); setElapsed(0); setReport(null); setProgress(null); setCandidate(null); setFile(0);
        go('Agent execution');
        try {
            const target = await checkName();
            assertActive();
            log('Preparing the plugin guide', 'guide');
            const result = await agent.planCode({
                requestId, assistantId: assistant.id, pluginId: target.id, workspaceId: target.workspaceId,
                prompt: request, userRequirements: request, workspaceFiles: [], newPlugin: true, context: '',
                routing: approved.routing, reviewWorkspace: [],
                ...(resume && {checkpointId: checkpoint.id, recoveryMode: 'resume'}),
            });
            assertActive();
            if (!result?.success) throw new Error(result?.error || 'Plugin generation stopped.');
            let files = candidateFiles(result.content, target.id);
            log('Checking the isolated candidate', 'validation');
            setProgress(prev => prev && {...prev, completed: prev.total});
            const verify = () => checkPlugin(files, plugin, assertActive, next => {
                if (active.current === requestId) setReport(next);
            });
            try {await verify();}
            catch (failure) {
                assertActive();
                const repairPaths = getValidationRepairPaths(failure.diagnostics || [], files, true);
                // A changed draft needs new sharing consent. Never forward it
                // to an additional model under the initial brief's grant.
                if (!repairPaths.length || approved.routing.enabled || !policy.allowRetry()) throw failure;
                log('One scoped repair · ' + repairPaths.join(', '), 'validation-retry');
                const repair = buildValidationRepairPlanPrompt({originalPrompt: request, validationErrors: failure.diagnostics,
                    repairPaths, protectTests: true});
                requestId = crypto.randomUUID();
                active.current = requestId;
                const corrected = await agent.planCode({requestId, assistantId: assistant.id, pluginId: target.id,
                    prompt: repair, userRequirements: request, workspaceFiles: files, repairPaths, newPlugin: true,
                    routing: approved.routing, context: ''});
                assertActive();
                if (!corrected?.success) throw new Error(corrected?.error || 'Scoped repair did not complete.');
                files = candidateFiles(mergeValidationRepairResponse(files, corrected.content, repairPaths), target.id);
                await verify();
            }
            assertActive();
            const saved = await agent.getGenerationCheckpoint({workspaceId: target.workspaceId, workspaceFiles: []});
            assertActive();
            if (!saved.success) throw new Error('Could not verify the generation checkpoint.');
            setCheckpoint(saved.checkpoint);
            setCandidate({files, target});
            log('Ready for review', 'review');
            setRun(prev => ({...prev, phase: 'review'}));
            go('Review');
        } catch (failure) {
            if (active.current === requestId) {
                setError(failure.message);
                log('Generation did not complete', 'failed');
                setRun(prev => ({...prev, phase: 'failed'}));
            }
        } finally {
            if (active.current === requestId) {
                active.current = null;
                setGuide(null); setDecision(null);
            }
        }
    }
    function stop() {
        const requestId = active.current;
        active.current = null;
        setGuide(null); setDecision(null);
        setRun(prev => ({...prev, phase: 'stopped', stage: 'Stopped'}));
        if (requestId) void agent.cancelRequest({requestId});
    }
    async function review(action) {
        if (!guide || reviewing.current || active.current !== guide.requestId) return;
        reviewing.current = true; setWorking(true);
        try {
            const result = await agent.reviewSkill({requestId: guide.requestId, ...(action === 'retry' ? {action} :
                {content: guide.content, checkOnly: action === 'check'})});
            if (!result?.success) throw new Error(result?.error || 'Could not validate the guide.');
            setGuide(current => current !== guide ? current : action === 'check' ?
                {...guide, report: result.report, note: 'Compatibility check passed. Approval is still required.'} : null);
        } catch (failure) {
            setGuide(current => current === guide ? {...current, note: failure.message} : current);
        } finally {reviewing.current = false; setWorking(false);}
    }
    async function create() {
        if (!ready || working || !candidate) return;
        setWorking(true); setError('');
        try {
            await savePluginDraft(candidate, plugin, localStorage, workspace, () => {
                if (!mounted.current) throw new Error('Task closed.');
            });
            setRun(prev => ({...prev, phase: 'created', stage: 'Workspace created'}));
            if (checkpoint?.id) {
                const result = await agent.discardGenerationCheckpoint({workspaceId: candidate.target.workspaceId, id: checkpoint.id});
                if (!result?.success) setError('Workspace saved. Its generation checkpoint could not be cleared.');
            }
        } catch (failure) {setError(failure.message);}
        finally {setWorking(false);}
    }
    const revise = () => {
        setCandidate(null); setGuide(null); setCheckpoint(null); setProgress(null); setReport(null); setError('');
        setComparison(null); policy.clearReceipts();
        setRun({phase: 'draft', entries: []}); go('Create plugin');
    };
    const field = (key, label, hint, rows) => <FdoField label={label}
        error={key === 'name' && form.name && !name.valid ? name.message : undefined}>
        {rows ? <textarea value={form[key]} rows={rows} placeholder={hint} onChange={e => edit(key, e.target.value)}/> :
            <input value={form[key]} maxLength={80} placeholder={hint} onChange={e => edit(key, e.target.value)}/>}
    </FdoField>;
    const paths = <div className={s.chips}>{plannedPaths.map(path => <code key={path}>{path}</code>)}</div>;
    const brief = <><FdoSectionHeader title="Create plugin" meta={<><Icon icon="cube" size={13}/>New workspace</>}/>
        <fieldset disabled={working}>
            {field('name', 'Plugin name', 'Choose a name')}
            {field('brief', 'What should it do?', 'Describe the plugin, its users and constraints…', 3)}
            {field('criteria', 'How will you verify it? (optional)', 'Describe a result you can check…', 2)}
            <div className={s.row}><Icon icon="folder-close"/><code>{name.id || 'choose-a-name'}/</code><span>{plannedPaths.length} planned files</span></div>
            <ModelPicker {...{assistant, assistants, choose}}/>
            <button type="button" className={s.row} onClick={() => editPolicy('Autonomy')}>
                <Icon icon="shield"/><strong>Autonomy</strong><span>{profileName(policy.value)}</span><Icon icon="chevron-right" size={12}/></button>
            <button type="button" className={s.row} onClick={() => editPolicy('Collaboration')}>
                <Icon icon="people"/><strong>Collaboration</strong><span>{modes[policy.value.mode]}</span><Icon icon="chevron-right" size={12}/></button>
        </fieldset>
        <p className={s.hint}>This creates a separate local workspace. Your current plugin stays unchanged. Review the generated SKILL.md before approving implementation.</p>
        {!assistant && <p>Select a coding assistant in FDO settings to continue.</p>}
        <footer><FdoButton primary disabled={working || !name.valid || !form.brief.trim() || !assistant} onClick={preview}>Preview guide <Icon icon="arrow-right" size={13}/></FdoButton></footer></>;
    const previewView = run.phase === 'preview' && <><FdoSectionHeader title={checkpoint ? 'Saved generation found' : 'Review the plugin brief'}/>
        <p>{run.target.id}/ · {assistant.name} · {assistant.model}</p>
        <pre>{checkpoint ? checkpoint.requirements : run.request}</pre>
        <h3>Planned files</h3>{paths}
        <p className={s.hint}>The gateway will prepare an editable SKILL.md for approval. Review the final file list before saving.</p>
        {checkpoint && <p>{checkpoint.reason || 'Resume with the saved requirements, or discard this checkpoint to start over.'}</p>}
        <footer><button disabled={working} onClick={revise}>Edit brief</button>
            {checkpoint && <button disabled={working} onClick={async () => {
                setWorking(true);
                try {
                    const result = await agent.discardGenerationCheckpoint({workspaceId: run.target.workspaceId, id: checkpoint.id});
                    if (!result.success) throw new Error(result.error);
                    setCheckpoint(null);
                } catch (failure) {setError(failure.message);}
                finally {setWorking(false);}
            }}>Discard saved progress</button>}
            <FdoButton primary disabled={working || !!checkpoint && (!checkpoint.canResume || checkpoint.requiresImage)}
                onClick={() => launch(!!checkpoint)}>{checkpoint ? 'Resume generation' : 'Generate SKILL.md'}</FdoButton></footer></>;
    const approval = guide && <section className={s.approval}>
        <FdoSectionHeader title={guide.proposal ? 'Correct guide proposal' : 'Review the plugin guide'}/>
        <GuideReview guide={guide} busy={working} onEdit={content => setGuide({...guide, content, note: '', report: null})}/>
        {guide.note && <p role="status">{guide.note}</p>}
        <FdoDisclosure summary={<><Icon icon="folder-close"/><strong>{run.target.id}/</strong> Planned files</>}>
            {paths}
        </FdoDisclosure>
        <FdoApprovalFooter sticky label="Plugin guide approval" scope="Only the new workspace is in scope. Confirm the final files after checks finish."
            primary={<FdoButton primary disabled={working} onClick={() => review('approve')}>
                {guide.proposal ? 'Validate proposal' : 'Approve guide & run'}
            </FdoButton>}>
            <FdoButton onClick={stop}>Stop</FdoButton>
            <FdoButton disabled={working} onClick={() => review('check')}>Check compatibility</FdoButton>
            {guide.proposal && <FdoButton disabled={working} onClick={() => review('retry')}>Retry draft</FdoButton>}
        </FdoApprovalFooter>
    </section>;
    const reviewView = candidate && <><FdoSectionHeader title={saved ? 'Workspace created' : 'Review plugin files'}/>
        <p>{candidate.target.id}/ · {candidate.files.length} files · {saved ? 'Local draft' : 'Checked candidate'}</p>
        <div className={s.chips}>{candidate.files.map(({path}, index) =>
            <button aria-pressed={index === file} key={path} onClick={() => setFile(index)}>{path}</button>)}</div>
        <FdoCodeBlock code={candidate.files[file].content} language={candidate.files[file].path.split('.').pop()}/>
        <FdoApprovalFooter sticky label="Workspace actions" primary={saved ?
            <FdoButton primary onClick={() => window.electron.system.openEditorWindow({name: candidate.target.name})}>Open workspace</FdoButton> :
            <FdoButton primary disabled={working} onClick={create}>Create workspace</FdoButton>}>
            <FdoButton onClick={() => go('Checks')}>Checks</FdoButton>
            {!saved && <FdoButton disabled={working} onClick={revise}>Revise brief</FdoButton>}
        </FdoApprovalFooter></>;
    const next = candidate ? 'Review' : running ? 'Agent execution' : 'Create plugin';
    const view = taskSection === 'Agent settings' ? <><SettingsTabs policy={policy}/>
        {policy.page === 'General' ? <><FdoSectionHeader title="Plugin generation"/>
            <ModelPicker {...{assistant, assistants, choose}} disabled={running || !!candidate}/>
            <p>Guide approval and final confirmation required.</p></> :
            <AssistantSettings policy={policy} workspace={workspace?.replace(/^sandbox_/, '')} task={form.name || 'New plugin'} plugin busy={running}/>}</> :
        taskSection === 'Checks' ? <Checks reports={report ? [report] : []}/> :
        taskSection === 'Context' ? <ContextInspector policy={policy} running={running} go={go}
            draft={previewContext({prompt: run.request || (name.valid ? pluginRequest(form, name.id) : form.brief),
                plugin: true, assistants, assistant})} backLabel="Back to plugin" back={() => go('Create plugin')}>
            {paths}{comparison && <CandidateReport report={comparison}/>}</ContextInspector> :
        taskSection === 'Conversation' ? <><FdoMessageBubble speaker="user">{form.brief || 'New plugin'}</FdoMessageBubble>
            <FdoMessageBubble speaker="assistant" label="FDO Assistant">
                {saved ? 'Workspace created' : ready ? 'Ready for review' : phase}
            </FdoMessageBubble>
            <button onClick={() => go(next)}>{next} <Icon icon="arrow-right" size={12}/></button></> :
        taskSection === 'Activity' ? <>
            <FdoSectionHeader title="Activity"/>
            {run.entries.length ? <AiCodingActivity entries={run.entries} running={running} awaitingUser={pending}
                requestStopped={run.phase === 'stopped'}/> : <p>Events appear here after generation starts.</p>}
            {pending && <FdoButton onClick={() => go('Agent execution')}>View pending request</FdoButton>}
        </> : taskSection === 'Agent execution' ? approval || <Execution entries={run.entries} running={running}
            generation={progress} pending={pending} stopped={run.phase === 'stopped'} stage={phase} elapsed={elapsed} error={error}
            canReview={ready} applied={saved} appliedLabel="View files" summary={saved ? {title: 'Workspace created'} : undefined} assistant={assistant} stop={stop} go={go} checks={report} setup="Create plugin"
            retry={!running && !candidate && run.phase !== 'draft' && run.phase !== 'preview' ? revise : null}>
            {comparison && <CandidateReport report={comparison}/>}</Execution> :
        taskSection === 'Review' ? reviewView || <button onClick={() => go(next)}>{next}</button> :
        run.phase === 'draft' ? brief : run.phase === 'preview' ? previewView : reviewView ||
            <><p>{phase}</p><button onClick={() => running ? go('Agent execution') : revise()}>{running ? 'View run' : 'Revise brief'}</button></>;
    return <div className={s.plugin}>
        <div className={s.flow}>{error && !['Agent execution', 'Activity'].includes(taskSection) && <FdoNotification intent="danger">{error}</FdoNotification>}{view}</div>
        <RunApproval policy={policy} active={taskActive && taskVisible} onEdit={() => editPolicy(policy.value.mode === 'solo' ? 'Autonomy' : 'Collaboration')}/>
        {decision && <AiCodingDecisionDialog visible={taskVisible && taskActive} key={decision.decisionId} eventDocument={eventDocument} decision={decision}
            onAnswer={async answers => {
                const result = await agent.answerDecision({requestId: decision.requestId, decisionId: decision.decisionId, answers});
                if (!result?.success) throw new Error(result?.error || 'Answer could not be submitted.');
                setDecision(current => current === decision ? null : current);
            }} onStop={stop}/>}
    </div>;
}
