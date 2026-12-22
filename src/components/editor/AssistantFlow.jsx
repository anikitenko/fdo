import {AssistantInput} from './AssistantInput';
import {FdoDisclosure} from '../common/FdoDisclosure';
import {FdoNotification} from '../common/FdoFeedback';
import {FdoActionBar} from '../common/FdoActionBar';
import {FdoField} from '../common/FdoField';
import AiCodingVerification, {displayableVerificationChecks} from '../ai/AiCodingVerification';
import {FdoCodeBlock} from '../common/FdoCodeBlock';
import {FdoMarkdown} from '../common/FdoMarkdown';
import {parseAiWorkspacePlanResponse} from './utils/aiCodingAgentPlanResponse';
import {FileProgress} from '../ai/AiCodingProgress';
import {FdoApprovalFooter, FdoSectionHeader, FdoEmptyState} from '../common/FdoSections';
import {FdoButton} from '../common/FdoControls';
import React, {useState} from 'react';
import {Icon} from '@blueprintjs/core';
import {formatElapsedDuration} from '../../utils/presentation/formatElapsedDuration';
import {getCodexSkillMentionItems} from './utils/aiCodingSkillMentions';
import {getWorkspaceMentionItems} from './utils/aiCodingAgentMentions';
import * as s from './AssistantFlow.module.css';
import {changedRegion} from './utils/assistantReview';

export function Handoff({running, stage, changes, ready, applied, appliedLabel = 'Changes applied', report, memory, go, hasActivity, stale}) {
    const count = changes.length;
    const next = running ? 'View progress' : applied ? 'View changes' : count ? 'Review ' + count + (count === 1 ? ' file' : ' files') : 'Review changes';
    return <div>
        <div className={s.trail}>
            {memory > 0 && <button className={s.memory} onClick={() => go('Context')}><Icon icon="learning" size={13}/>{memory} context {memory === 1 ? 'source' : 'sources'}</button>}
            {!stale && <AiCodingVerification report={report} onOpen={() => go('Checks')}/>}
            {hasActivity && <button onClick={() => go('Activity')}><Icon icon="timeline-events" size={13}/>Activity</button>}
        </div>
        {(running || ready || applied) && <div className={s.handoff} data-stale={!!stale}>
            <Icon icon={running ? 'refresh' : stale ? 'warning-sign' : applied ? 'tick-circle' : 'git-pull'}/>
            <div><strong>{running ? stage : stale ? 'Workspace changed' : applied ? appliedLabel : 'Ready for review'}</strong>
                {!running && count > 0 && <small>{changes.slice(0, 3).map(item => item.path).join(' · ')}{count > 3 && ' + ' + (count - 3) + ' more'}</small>}</div>
            <FdoButton primary onClick={() => go(running ? 'Agent execution' : 'Review')}>
                {next} <Icon icon="arrow-right" size={12}/>
            </FdoButton>
        </div>}
    </div>;
}

export function ChangeReview({changes, stale, ready, onRevise, onDiscard, onRestore, applied, onCheck, checkStatus,
    onApply, onCopy, children}) {
    const [path, setPath] = useState('');
    const [confirming, confirm] = useState(false);
    const selected = changes.find(file => file.path === path) || changes[0];
    return <section className={s.flow}>
        <FdoSectionHeader title={applied ? 'Changes applied' : 'Review proposal'}
            meta={changes.length ? changes.length + (changes.length === 1 ? ' file' : ' files') : null}/>
        {stale && !applied && <FdoNotification intent="danger">Workspace files changed. Request a fresh proposal before applying.</FdoNotification>}
        <div className={s.chips}>{changes.map(file => <button key={file.path} aria-pressed={file === selected} onClick={() => setPath(file.path)}>{file.path}</button>)}</div>
        {selected && <div className={s.diff} role="region" aria-label={applied ? 'Applied line changes' : 'Proposed line changes'}>
            {changedRegion(selected.before, selected.content).map(([type, line], i) => <div key={i} data-line={type}>{line}</div>)}
        </div>}
        {checkStatus && <p role="status">{checkStatus}</p>}
        {children}
        {!applied && <FdoActionBar sticky label="Proposal actions" primary={
            <FdoButton primary disabled={!ready || stale} onClick={onApply}>
                <Icon icon="tick" size={13}/>Apply proposed changes
            </FdoButton>}>
            {onCopy && <FdoButton onClick={onCopy}>Copy Plan</FdoButton>}
            <FdoButton disabled={!ready} onClick={onRevise}>Request changes</FdoButton>
            <FdoButton disabled={!ready} onClick={onDiscard}>Discard proposal</FdoButton>
            {onCheck && <FdoButton disabled={!ready || stale} onClick={onCheck}><Icon icon="tick-circle" size={12}/>Check proposal</FdoButton>}
        </FdoActionBar>}
        {onRestore && !confirming && <FdoButton onClick={() => confirm(true)}><Icon icon="undo" size={12}/>Undo</FdoButton>}
        {onRestore && confirming && <div className={s.intervention}>
            <strong>Undo this change?</strong>
            <FdoApprovalFooter label="Undo approval"
                scope="Restore the workspace snapshot taken before this change. The applied snapshot remains in history."
                primary={<FdoButton primary onClick={() => {confirm(false); onRestore();}}>Confirm undo</FdoButton>}>
                <FdoButton onClick={() => confirm(false)}>Cancel</FdoButton>
            </FdoApprovalFooter>
        </div>}
    </section>;
}

const starters = [
    ['Bug fix', 'bug', 'Fix the following problem and add a regression test.\n\nObserved behavior: \nExpected behavior: '],
    ['Feature', 'lightbulb', 'Implement this feature while preserving existing behavior.\n\nGoal: \nAcceptance criteria: '],
    ['Review', 'search', 'Review this plugin for correctness and missing tests. Cite the relevant files and suggest fixes without making changes.'],
];

export function ModelPicker({assistants, assistant, choose, disabled}) {
    if (!assistants.length) return <FdoEmptyState variant="select" icon="people" title="No coding assistants"
        description="Add a coding assistant in Settings → AI Assistants to continue."/>;
    return <label className={s.row}><Icon icon="people"/><strong>Assistant</strong>
        <select aria-label="Task assistant" disabled={disabled} value={assistant?.id || ''}
            onChange={e => choose(assistants.find(item => item.id === e.target.value))}>
            {assistants.map(item => <option value={item.id} key={item.id}>{item.name} · {item.model}</option>)}
        </select>
    </label>;
}

function References({icon, name, items, goal, setGoal, empty}) {
    const tokens = goal.split(/\s+/);
    const count = items.filter(item => tokens.includes(item.insertText)).length;
    return <FdoDisclosure summary={<>
            <Icon icon={icon}/><strong>{name}</strong>
            <span>{count ? count + ' selected' : 'None selected'}</span>
        </>}>
        <div className={s.references}>
            {!items.length && <FdoEmptyState variant="list" icon={icon} title={empty}/>}
            {items.map(({title, insertText, subtitle}) => <label key={insertText} title={subtitle}>
                <AssistantInput type="checkbox" checked={tokens.includes(insertText)} onChange={event => {
                    if (event.target.checked) setGoal((goal.trimEnd() + ' ' + insertText).trimStart());
                    else setGoal(goal.split(/(\s+)/).filter(part => part !== insertText).join('').trimEnd());
                }}/>{title}
            </label>)}
        </div>
    </FdoDisclosure>;
}

export function NewTask({queuePreview, goal, setGoal, action, setAction, autoApply, setAutoApply, files, path, skills, model,
    start, inspect, busy, error, workspace, routing, autonomy, editPolicy, selection, attachSelection}) {
    const [starter, setStarter] = useState(null);
    const [example, setExample] = useState('');
    const readOnly = action === 'explain';
    const mode = queuePreview ? 'Preview issue queue' : readOnly ? 'Start review' : action === 'plan' ? 'Generate plan' : 'Start task';
    const fileItems = getWorkspaceMentionItems(files, '', path, files.length + 2)
        .filter(item => item.type === 'file').map(item => ({...item, title: item.path}));
    return <section className={s.stage} aria-label="New task setup"><div className={s.flow}>
        <FdoSectionHeader title="What should we work on?" meta={<><Icon icon="cube" size={13}/>{workspace}</>}/>
        <div className={s.starters} role="group" aria-label="Task starters">
            {starters.map(([label, icon, text], index) => <FdoButton key={label} aria-pressed={starter === index}
                onClick={() => {
                    setStarter(index);
                    setAction(index === 2 ? 'explain' : 'smart');
                    setAutoApply(false);
                    if (!goal.trim() || goal === example) setGoal(text);
                    setExample(text);
                }}><Icon icon={icon} size={17}/>{label}</FdoButton>)}
        </div>
        <FdoField label="Task description" className={s.prompt} source={example && !goal.includes(example) &&
            <FdoButton variant="quiet" onClick={() => setGoal([goal, example].filter(Boolean).join('\n\n'))}>Append example</FdoButton>}>
            <AssistantInput as="textarea" aria-label="Task description" id="prompt-input" rows={3} value={goal} placeholder="Describe your goal, constraints and expected result…"
                onChange={e => setGoal(e.target.value)}/>
        </FdoField>
        <div className={s.rows}>
            <label className={s.row}><Icon icon="code"/><strong>Scope</strong><select aria-label="Task scope" value={action} onChange={e => {
                setAction(e.target.value);
                if (['plan', 'explain'].includes(e.target.value)) setAutoApply(false);
            }}>
                <option value="smart">Plugin workspace · Agent</option>
                <option value="plan">Workspace plan</option>
                <option value="explain">Read-only review</option>
                <option value="edit" disabled={!path}>Edit {path || 'current file'}</option>
                <option value="fix" disabled={!path}>Fix {path || 'current file'}</option>
                <option value="generate">Generate code</option>
            </select></label>
            <label className={s.row}><Icon icon="shield"/><strong>Changes</strong>
                <select aria-label="Task permissions" disabled={readOnly} value={readOnly ? 'read' : autoApply ? 'apply' : 'review'}
                    onChange={e => setAutoApply(e.target.value === 'apply')}>
                    {readOnly && <option value="read">Read only</option>}
                    <option value="review">Review edits first</option><option value="apply">Apply checked edits</option>
                </select>
            </label>
            <ModelPicker {...model}/>
            {editPolicy && [['Autonomy', 'shield', autonomy], ['Collaboration', 'people', routing]].map(([page, icon, value]) =>
                <button type="button" className={s.row} key={page} onClick={() => editPolicy(page)}>
                    <Icon icon={icon}/><strong>{page}</strong><span>{value}</span><Icon icon="chevron-right" size={12}/>
                </button>)}
            <References name="Skills" icon="learning" goal={goal} setGoal={setGoal}
                items={getCodexSkillMentionItems(skills, model.assistant, '', skills.length)}
                empty="No assigned Codex skills are available for this assistant."/>
            <References name="Context" icon="document-code" goal={goal} setGoal={setGoal} items={fileItems} empty="No workspace files available."/>
            {selection && <button className={s.row} onClick={attachSelection}><Icon icon="selection"/><strong>Attach selection</strong><span>{path} · {selection.length} characters</span></button>}
        </div>
        <p className={s.hint}><Icon icon="lock" size={12}/> {queuePreview ?
            'Preview locally. Review the order before starting. Each issue has its own brief.' : <>{routing} · {readOnly ? 'No workspace writes.' : autoApply ?
            'Checked changes may be saved with a restore point.' : 'Review the proposal before files change.'} The gateway may include other project context.</>}</p>
        {error && <FdoNotification intent="danger">{error}</FdoNotification>}
    </div>
        <FdoActionBar sticky label="New task actions" primary={
            <FdoButton primary disabled={busy || !goal.trim() || (!queuePreview && !model.assistant)} onClick={start}><Icon icon="play" size={12}/>{mode}</FdoButton>}>
            <FdoButton onClick={inspect}><Icon icon="eye-open" size={13}/>Inspect context</FdoButton>
        </FdoActionBar>
    </section>;
}

export const SavedFileReply = React.memo(function SavedFileReply({content}) {
    const {files} = parseAiWorkspacePlanResponse(content);
    if (!files.length) return <FdoMarkdown content={content}/>;
    return <div className={s.files}>
        {files.map(({path, content, language}, index) => <section key={index}>
            <h3>{path}</h3>
            <FdoCodeBlock code={content} language={language || path.split('.').pop()}/>
        </section>)}
        <FdoDisclosure variant="compact" summary="Original assistant text">
            <FdoCodeBlock code={content}/>
        </FdoDisclosure>
    </div>;
});

export function VerificationAttempts({reports = [], current = reports.at(-1)}) {
    const earlier = reports.filter(report => report !== current && displayableVerificationChecks(report).length).reverse();
    return <>
        {current && <AiCodingVerification report={current}
            attemptLabel={current.attempt != null ? 'Verification attempt ' + current.attempt : undefined}/>}
        {earlier.length > 0 && <FdoDisclosure variant="compact" summary={`Earlier attempts (${earlier.length})`}>
            {earlier.map(report => <FdoDisclosure key={report.attempt} variant="compact"
                summary={`${report.run ? 'Run ' + report.run + ' · ' : ''}Attempt ${report.attempt} · Historical`}>
                {report.changedPaths?.length > 0 && <p>{report.changedPaths.join(' · ')}</p>}
                <AiCodingVerification report={report} attemptLabel={'Verification attempt ' + report.attempt}/>
            </FdoDisclosure>)}
        </FdoDisclosure>}
    </>;
}

export function Checks({reports = [], current = reports.at(-1)}) {
    const attempts = reports.filter(report => displayableVerificationChecks(report).length);
    return <section className={s.flow} aria-label="Verification checks">
        <FdoSectionHeader title="Checks" meta={attempts.length + (attempts.length === 1 ? ' attempt' : ' attempts')}/>
        {!displayableVerificationChecks(current).length && <FdoEmptyState variant="list" icon="tick-circle" title="No checks yet"
            description="Verification results will appear when FDO checks this request."/>}
        <VerificationAttempts reports={attempts} current={current}/>
        <p className={s.hint}>Build and type checks cover compatibility. Only executed tests provide evidence for the behaviors they exercise.</p>
    </section>;
}

export function Execution({entries = [], running, stopped, pending, stage, elapsed, error, summary, generation, assistant, approval,
    stop, go, canReview, applied, appliedLabel = 'View changes', completed, checks, feedback, retry, attempt, setup, status, children}) {
    const [expanded, setExpanded] = useState(null);
    const steps = [];
    for (const item of entries) {
        const phase = item.metadata?.operation?.label || item.metadata?.phase || 'request';
        if (steps.at(-1)?.phase !== phase) steps.push({phase, items: []});
        steps.at(-1).items.push(item);
    }
    const title = approval ? 'Retry needs approval' : pending ? 'Waiting for you' : running ? status || stage || 'Working on your request' : stopped ? 'Request stopped' :
        error ? 'Needs attention' : applied ? summary?.title || 'Changes applied' : canReview ? 'Ready for review' :
            summary?.title || (steps.length || completed ? 'Run complete' : 'Ready to start');
    const empty = !running && !stopped && !pending && !approval && !steps.length && !summary && !error && !applied && !completed && !canReview;
    return <section className={s.stage} aria-label="Agent execution"><div className={s.flow}>
        <FdoSectionHeader live title={title} meta={(running || elapsed > 0) && formatElapsedDuration(elapsed || 0, {compact: true})}/>
        <div className={s.meta}>{assistant && <span>{[assistant.name, assistant.model].filter(Boolean).join(' · ')}</span>}
            {attempt > 0 && <span>Attempt {attempt}</span>}</div>
        {generation?.total > 0 && <FileProgress generation={generation} active={running}/>}
        <div className={s.steps}>{steps.map(({phase, items}, index) => {
            const last = index === steps.length - 1;
            const open = expanded === index || (expanded === null && last);
            const states = items.map(({metadata}) => metadata?.operation?.state || metadata?.state || metadata?.status);
            const failed = states.includes('failed') || items.some(item => item.metadata?.error);
            const state = failed || last && error ? 'Failed' : states.some(value => ['cancelled', 'canceled'].includes(value)) ||
                last && stopped ? 'Stopped' : last && pending ? 'Needs you' : last && running ? 'Running' : 'Recorded';
            const detail = items.filter(item => item.message !== title || item.metadata?.paths?.length || !last);
            const icon = {Running: 'refresh', Failed: 'error', 'Needs you': 'help', Recorded: 'tick', Stopped: 'stop'}[state];
            const heading = <span className={s.step}><span><Icon icon={icon} size={12}/></span>
                <strong>{items[0].metadata?.operation ? phase : phase.replace(/[-_]/g, ' ')}</strong>{' '}<small>{state}</small></span>;
            return <div key={index} data-status={state.toLowerCase()}>
                {detail.length ? <FdoDisclosure variant="compact" summary={heading} expanded={open}
                    onExpandedChange={value => setExpanded(value ? index : -1)}>
                    <div className={s.log}>{detail.map((item, i) => <div key={i}>
                    {item.metadata?.paths?.length > 0 && <code>{item.metadata.paths.join(' · ')}</code>}
                    <p>{item.message}</p></div>)}</div>
                </FdoDisclosure> : heading}
            </div>;
        })}</div>
        {error && <FdoNotification intent="danger">{error}</FdoNotification>}
        {!running && !error && summary?.message && <p>{summary.message}</p>}
        {children}
        {approval && <div className={s.intervention}>
            <strong>Retry within the original scope?</strong>
            <FdoApprovalFooter label="Retry approval"
                scope={<>Ask the selected assistant to repair {approval.paths.join(', ')}. FDO will rerun the checks and apply the retained proposal if they pass.</>}
                primary={<FdoButton primary onClick={approval.run}><Icon icon="refresh" size={13}/>Approve retry</FdoButton>}/>
        </div>}
        {completed && !running && !steps.length && !summary && !applied && !canReview &&
            <p className={s.hint}>Conversation restored. Execution details are unavailable for this saved task.</p>}
        {running && <p className={s.hint}><Icon icon="info-sign" size={12}/> This request can be stopped. Pause and step controls are unavailable.</p>}
    </div>
        <FdoActionBar sticky label="Execution actions" primary={running ?
            <FdoButton onClick={stop}><Icon icon="stop" size={12}/>Stop</FdoButton> :
            <FdoButton primary={!approval} onClick={() => go(empty ? setup : applied || canReview ? 'Review' : 'Conversation')}>
                {empty ? 'Set up this task' : applied ? appliedLabel : canReview ? 'Review changes' : 'Conversation'}
            </FdoButton>}>
            <FdoButton onClick={() => go('Context')}>Context</FdoButton>
            {!!checks && <FdoButton onClick={() => go('Checks')}>Checks</FdoButton>}
            {!running && feedback && <FdoButton onClick={feedback}>Request changes</FdoButton>}
            {!running && retry && !approval && <FdoButton onClick={retry}>Review retry</FdoButton>}
        </FdoActionBar>
    </section>;
}
