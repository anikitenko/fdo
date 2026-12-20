import React from 'react';
import {FdoDisclosure} from '../common/FdoDisclosure';
import {FdoSectionHeader, FdoApprovalFooter} from '../common/FdoSections';
import {FdoMetric} from '../common/FdoMetric';
import {FdoField} from '../common/FdoField';
import {FdoButton} from '../common/FdoControls';
import {summarySource} from './utils/aiCodingAgentErrorGuidance';
import {AssistantInput} from './AssistantInput';
import * as s from './AssistantSettings.module.css';

const number = value => value.toLocaleString('en-US');

function LastAttempt({draft: {budget, step, previousDestination}}) {
    if (!budget) return <p className={s.hint}>No measured input size is available for this step. Try one file or one finding at a time.</p>;
    const excess = budget.requiredBytes - budget.maxInputBytes;
    return <>
        <div className={s.budget}>
            <FdoMetric label="Last input" value={number(budget.requiredBytes) + ' bytes'}/>
            <FdoMetric label="Estimated allowance" value={number(budget.maxInputBytes) + ' bytes'}/>
            {excess > 0 && <FdoMetric label="Over by" tone="warning" value={number(excess) + ' bytes'}/>}
        </div>
        <p className={s.hint} title={previousDestination}>{step && <strong>{step} · </strong>}FDO estimates a {number(budget.contextTokens)}-token window
            and reserves {number(budget.responseTokens)} tokens for the reply.</p>
    </>;
}

function HistorySummary({draft, change, summarize, stop, disabled, name}) {
    const source = summarySource(draft);
    if (!source) return null;
    if (draft.summary || draft.summarySourceCharacters) return <>
        <FdoField label="Summary preview" description="Review or edit before use. FDO treats this as untrusted history. Your saved conversation stays intact.">
            <AssistantInput as="textarea" rows={5} value={draft.summary}
                onChange={event => change({summary: event.target.value, summaryApplied: false})}/>
        </FdoField>
        {draft.summaryOmittedCharacters > 0 && <small>The oldest {number(draft.summaryOmittedCharacters)} characters were omitted from the summary request.</small>}
        {draft.summaryApplied
            ? <FdoButton onClick={() => change({summaryApplied: false})}>Remove summary from request</FdoButton>
            : <FdoButton disabled={!draft.summary.trim() || disabled}
                onClick={() => change({summaryApplied: true, includeConversation: false})}>Use this summary</FdoButton>}
    </>;
    if (draft.compressing) return <div className={s.summaryProgress}>
        <span role="status">{draft.evidence ? 'Summarizing saved findings…' : 'Summarizing saved conversation…'}</span>
        <FdoButton onClick={stop}>Stop summary</FdoButton>
    </div>;
    if (draft.compressionUsed) return <p className={s.warning} role="alert">{draft.summaryError || 'Summary unavailable. Narrow the request manually.'}</p>;
    return <>
        <FdoButton disabled={disabled} onClick={summarize}>{draft.evidence ? 'Summarize findings' : 'Summarize earlier conversation'} · 1 request to {name}</FdoButton>
        <p className={s.hint}>Older text may be omitted to fit. Review the summary before using it.</p>
        <FdoDisclosure variant="compact" summary={draft.evidence ? 'Preview saved findings and history' : 'Preview earlier conversation'}>
            <pre>{source}</pre>
        </FdoDisclosure>
    </>;
}

export default function ContextRecovery({draft, assistant, matches, running, change, send, edit, summarize, stop, chooseAssistant}) {
    const name = assistant?.name || 'this assistant';
    const unchanged = draft.originalPrompt.trim() === draft.prompt.trim();
    const resume = unchanged && draft.review;
    const saved = unchanged && draft.savedPaths;
    const paths = resume ? [...new Set(resume.report.findings.map(item => item.file))] : saved || draft.paths;
    const repair = !!resume || !!paths?.length;
    const disabled = running || !matches || draft.compressing;
    return <section className={s.settings} aria-label="Context recovery">
        <div data-recovery-title="" tabIndex={-1}>
            <FdoSectionHeader title={resume || saved ? 'Resume repair' : 'Review context'} meta={[name, assistant?.model].filter(Boolean).join(' · ')}/>
        </div>
        {saved && !draft.budget && !draft.repeated
            ? <p className={s.hint}>Review what to send before resuming. Completed files stay saved.</p>
            : <LastAttempt draft={draft}/>}
        {draft.repeated && <p role="status" className={s.warning}>This request still exceeds the limit. Remove optional sources or focus on one smaller task. Nothing will retry automatically.</p>}
        {!!summarySource(draft) && <div className={s.summary}>
            <HistorySummary draft={draft} change={change} summarize={summarize} stop={stop} disabled={disabled} name={name}/>
        </div>}
        <div className={s.recovery}>
            <FdoField label="Revised request" source={number(draft.prompt.length) + ' characters'}>
                <AssistantInput as="textarea" rows={4} value={draft.prompt} onChange={event => change({prompt: event.target.value})}/>
            </FdoField>
            <FdoDisclosure variant="compact" summary="Original request (kept in conversation history)">
                <pre>{draft.originalPrompt}</pre>
            </FdoDisclosure>
            {resume && <FdoDisclosure variant="compact" summary={resume.report.findings.length + ' saved findings · skip investigation'}>
                {resume.report.findings.map((finding, i) => <p key={i}><strong>{finding.file}</strong> · {finding.issue}</p>)}
            </FdoDisclosure>}
            {(draft.review || draft.savedPaths) && !unchanged && <p className={s.hint}>A revised task starts a fresh request. Restore the original wording to resume the saved repair.</p>}
        </div>
        <div className={s.recovery}>
            {repair ? <FdoField label="Repair sources" description={'Full target files and tests stay available for validation. Scope · ' + paths.join(', ')}>
                <select value={draft.compactRepairContext ? 'compact' : 'full'}
                    onChange={event => change({compactRepairContext: event.target.value === 'compact'})}>
                    <option value="compact">Target files and dependency excerpts</option>
                    <option value="full">Target files and full dependencies</option>
                </select>
            </FdoField> : <FdoField label="Project file context" description="Required source, selections, @file references and host instructions stay in scope.">
                <select value={draft.projectScope} onChange={event => change({projectScope: event.target.value})}>
                    <option value="none">No extra project files</option>
                    <option value="targeted">Current file and up to 2 related files</option>
                    <option value="focused">Current file and up to 4 related files</option>
                </select>
            </FdoField>}
            {(!saved || draft.summaryApplied || draft.historyContext) && <fieldset>
                <legend>Optional sources</legend>
                {!saved && <label><AssistantInput type="checkbox" checked={draft.includeDiagnostics}
                    onChange={event => change({includeDiagnostics: event.target.checked})}/>
                    Diagnostics, SDK lookup and external references</label>}
                {(draft.summaryApplied || draft.historyContext !== '') && <label><AssistantInput type="checkbox"
                    checked={draft.summaryApplied || draft.includeConversation} disabled={draft.summaryApplied}
                    onChange={event => change({includeConversation: event.target.checked, summaryApplied: false})}/>
                    {draft.summaryApplied ? 'Use the reviewed summary instead of earlier conversation' : 'Include earlier conversation and replies'}</label>}
            </fieldset>}
        </div>
        {!matches && <p role="alert" className={s.warning}>The assistant or its settings changed. Return to the original assistant or reopen recovery from Conversation.</p>}
        <FdoApprovalFooter sticky label="Recovery actions"
            scope={<span role="status">{draft.summaryApplied ? 'Reviewed summary' : draft.includeConversation ? 'Recent history' : saved ? 'Saved findings' : 'No history'} · {unchanged && draft.autoApply ? 'Automatic apply enabled' : 'Automatic apply off'}</span>}
            primary={<FdoButton primary aria-label={'Review and send to ' + name} disabled={disabled || !draft.prompt.trim()} onClick={send}>Review and send</FdoButton>}>
            <FdoButton onClick={edit}>Edit in conversation</FdoButton>
            {chooseAssistant && <FdoButton onClick={chooseAssistant}>Change assistant</FdoButton>}
        </FdoApprovalFooter>
    </section>;
}
