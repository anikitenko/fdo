import React, {useEffect, useRef, useState} from 'react';
import {FdoButton, FdoStatusBadge} from '../common/FdoControls';
import {FdoEmptyState, FdoSectionGroup} from '../common/FdoSections';
import {FdoDisclosure} from '../common/FdoDisclosure';
import {FdoMetric} from '../common/FdoMetric';
import {AssistantDetached, AssistantInput} from './AssistantInput';
import ImprovementPublication from './ImprovementPublication';
import {Overview, MemoryEvidence} from './MemoryEvidence';
import ReleaseChecks from './ReleaseChecks';
import {fingerprintWorkspaceFiles} from './utils/workspaceFingerprint';
import * as s from './KnowledgeWorkspace.module.css';

const causes = {
    unknown:'Unknown', fdo:'FDO or Gateway defect', sdk:'SDK or API gap', documentation:'Documentation gap',
    model:'Model limitation', project:'Project mistake', preference:'Preference',
};
const ref = row => row.id.slice(0,8) + ' v' + row.revision;
const observations = c => c.cases.length + (c.cases.length === 1 ? ' observation' : ' observations');
const versions = candidate => candidate.versions.map(v => 'FDO ' + (v.host || 'unknown') +
    ' · SDK ' + (v.sdkVersion || 'unknown') + ' · Model ' + (v.model || 'unknown')).join(' / ');
const paused = c => c.dismissed || c.snoozeUntil > Date.now();
const retired = 'Evidence changed. Reload memory and review the current observations before continuing.';

function Options({snapshot, run, limit, reset}) {
    const [minimum,setMinimum] = useState(String(snapshot.threshold));
    const [sharing,setSharing] = useState(snapshot.sharing);
    const threshold = Number(minimum);
    return <FdoSectionGroup title="Workspace settings" icon="settings">
        <div className={s.row}>
            <label>Minimum independent roots <AssistantInput type="number" min={1} max={limit} step={1}
                value={minimum} onChange={e=>{reset(); setMinimum(e.target.value);}}/></label>
            <label><AssistantInput type="checkbox" checked={sharing} onChange={e=>{reset(); setSharing(e.target.checked);}}/> Allow local report export</label>
            <FdoButton disabled={!Number.isInteger(threshold) || threshold < 1 || threshold > limit ||
                (threshold === snapshot.threshold && sharing === snapshot.sharing)}
                onClick={()=>run({op:'improvementSettings',threshold,sharing})}>Save settings</FdoButton>
        </div>
        <small>Choose 1–{limit} roots for a suggestion. Each report needs a separate review before you save it on this device.</small>
    </FdoSectionGroup>;
}

function Attribution({candidate, relatives, review, children}) {
    const [cause,setCause] = useState(candidate.cause);
    const [severity,setSeverity] = useState(candidate.severity);
    const [other,setOther] = useState('');
    return <><FdoSectionGroup title="Local assessment" icon="annotation">
        <p>This is your hypothesis. A repeated repair alone cannot establish the cause.</p>
        <div className={s.row}>
            <label>Likely cause <AssistantInput as="select" value={cause} onChange={e=>setCause(e.target.value)}>
                {Object.entries(causes).map(([key,name])=><option key={key} value={key}>{name}</option>)}
            </AssistantInput></label>
            <label>Severity <AssistantInput as="select" value={severity} onChange={e=>setSeverity(e.target.value)}>
                {['unknown','low','medium','high','critical'].map(value=><option key={value}>{value}</option>)}
            </AssistantInput></label>
            <FdoButton onClick={()=>review('review',{cause,severity})}>Save assessment</FdoButton>
        </div>
        {!!relatives.length && <FdoDisclosure summary="Compare versions">
            <p>Join variants only if you reviewed both and found the same underlying problem. Each case keeps its own eligibility.</p>
            <label>Matching variant <AssistantInput as="select" value={other} onChange={e=>setOther(e.target.value)}>
                <option value="">Choose a variant</option>
                {relatives.map(c=><option value={c.id} key={c.id}>{versions(c)} · {c.id.slice(0,8)}</option>)}
            </AssistantInput></label>
            <FdoButton disabled={!other} onClick={()=>review('equivalent',{other})}>Review as equivalent</FdoButton>
        </FdoDisclosure>}
        {(candidate.reviewed || candidate.versions.length > 1) && <div className={s.row}>
            <small>Withdrawal clears this assessment, equivalence and dismissal. Source history stays local.</small>
            <FdoButton onClick={()=>review('withdraw')}>Withdraw review</FdoButton>
        </div>}
    </FdoSectionGroup>
        {cause !== candidate.cause || severity !== candidate.severity || other ?
            <div className={s.row}>
                <small>Save or reset your assessment before preparing a report.</small>
                <FdoButton onClick={()=>{setCause(candidate.cause); setSeverity(candidate.severity); setOther('');}}>
                    Reset assessment
                </FdoButton>
            </div> : children}
    </>;
}

function Draft({candidate,run,reportEdits}) {
    const detached = React.useContext(AssistantDetached);
    const [manual,setManual] = useState('');
    const [preview,setPreview] = useState(null);
    const [approved,approve] = useState(false);
    const [edits,edit] = useState({});
    const [status,announce] = useState('');
    const [saved,setSaved] = useState(false);
    const [partial,setPartial] = useState(null);
    const heading = useRef(null);
    const report = preview?.report;
    useEffect(()=>{ if (report) heading.current?.focus(); },[report]);
    const dirty = Object.keys(edits).length > 0;
    async function prepare() {
        approve(false);
        announce('');
        const response = await run({op:'improvementDraft',id:candidate.id,...(manual && {manual}),
            ...(preview && {draft:preview.draft,edits})});
        if (response?.report) {
            setPreview(response);
            if (response.partial) setPartial(response);
            edit({});
            if (dirty) reportEdits.current = edits;
        }
    }
    function change(field,value) {
        const next = {description:report.description,reproduction:report.evidence.reproduction,...edits,[field]:value};
        reportEdits.current = next;
        edit(next);
        approve(false);
        announce('');
    }
    async function save() {
        if (!approved || dirty || saved) return;
        approve(false);
        announce('');
        const result = await run({op:'improvementExport',id:candidate.id,draft:preview.draft,approved:true,
            ...(partial && {recovery:partial.recovery})});
        if (result?.partial) setPartial(result);
        else if (result?.exported || result?.reconciled) {
            reportEdits.current = null;
            setSaved(true);
            announce(result.reconciled ? 'Local feedback record confirmed. The selected file was left untouched.' :
                'Report exported locally. A receiving maintainer must verify it independently.');
        } else if (result?.cancelled) announce('Export cancelled. Your draft is still here.');
    }
    return <><FdoSectionGroup title={manual ? 'Manual single-case report' : 'Local report'} icon="document">
        <p>Start with a local draft. Use synthetic details only. For security findings, follow the private reporting process in SECURITY.md.</p>
        {!report ? <>
            {candidate.included && !manual && <FdoButton primary onClick={prepare}>Prepare report</FdoButton>}
            <label>Single case <AssistantInput as="select" value={manual} onChange={e=>setManual(e.target.value)}>
                <option value="">Select a severe case</option>
                {candidate.roots.map(root=><option key={root.id} value={root.id}>{ref(root)}</option>)}
            </AssistantInput></label>
            {manual && <FdoButton primary onClick={prepare}>Prepare single-case report</FdoButton>}
            {reportEdits.current && <FdoDisclosure summary="Previous unsaved edits">
                <p>Check these against the new evidence before reusing them. They stay separate from the new report.</p>
                <pre tabIndex={0}>{JSON.stringify(reportEdits.current,null,2)}</pre>
            </FdoDisclosure>}
        </> : <>
            <h4 tabIndex={-1} ref={heading}>Review portable report</h4>
            <fieldset disabled={saved}>
                {!partial && <>
                    <small>Use simple synthetic English, up to 512 characters per field. Try “Repeat with an empty input.” or “Check the result twice.” Omit names, code, links and private details.</small>
                    <label>Explanation <AssistantInput as="textarea" rows={3} value={edits.description ?? report.description}
                        maxLength={512} onChange={e=>change('description',e.target.value)}/></label>
                    <label>Synthetic reproduction <AssistantInput as="textarea" rows={4}
                        value={edits.reproduction ?? report.evidence.reproduction} maxLength={512}
                        onChange={e=>change('reproduction',e.target.value)}/></label>
                    {dirty && <FdoButton onClick={prepare}>Validate edits</FdoButton>}
                </>}
                <strong>{dirty ? 'Last validated JSON · edits pending' : 'Exact portable JSON'}</strong>
                <small>Scroll through the complete report before approving export.</small>
                <pre aria-label="Portable report JSON" tabIndex={0}>{JSON.stringify(report,null,2)}</pre>
                {partial ? !saved && <>
                    <p role="alert">{partial.error}</p>
                    <p>Retry only the local plaintext feedback save using the same report ID. This leaves the file untouched.</p>
                </> : <p>Export saves this observation as reported in your local plaintext feedback store and writes a new JSON file you choose. Nothing is published.</p>}
                <label><AssistantInput type="checkbox" disabled={dirty} checked={approved} onChange={e=>approve(e.target.checked)}/>
                    {' '}{partial ? 'I approve saving this exact report to local feedback only' :
                        'I reviewed the exact JSON and approve local export'}</label>
                <FdoButton primary disabled={!approved || dirty || saved} onClick={save}>
                    {partial ? 'Save to local feedback only' : 'Export report'}</FdoButton>
            </fieldset>
            {status && <p role="status">{status}</p>}
        </>}
    </FdoSectionGroup>
        {(!report || saved) && <ImprovementPublication key={manual + '/' + detached} id={candidate.id} run={run}
            savedId={saved ? report.id : ''}/>}
    </>;
}

function Inspector({candidate:c, snapshot, run, go, reportEdits}) {
    const review = (action,fields) => run({op:'improvementReview',id:c.id,action,...fields});
    const relatives = snapshot.candidates.filter(row=>row.id !== c.id && row.seed === c.seed);
    return <section className={s.lesson} aria-label="Opportunity evidence">
        <div className={s.recoveryMetrics}>
            <FdoMetric label="Independent roots" value={c.roots.length} detail={'Minimum ' + snapshot.threshold}/>
            <FdoMetric label="Task occurrences" value={c.occurrences}/>
            <FdoMetric label="Distinct checks" value={c.validations.length}/>
            <FdoMetric label="Recoveries" value={c.recoveries.length}/>
            <FdoMetric label="Competing successes" value={c.contrary.length}/>
            <FdoMetric label="Unresolved" value={c.unresolved.length}/>
        </div>
        <FdoDisclosure summary="How these counts work" variant="compact">
            <p>One independent origin counts once, even across retries, resumes and copied guidance. Task occurrences can share that origin.</p>
            <p>Distinct checks count validations. Recoveries group eligible successes by origin. Competing successes may reflect different versions. Unresolved observations add no votes.</p>
        </FdoDisclosure>
        <div className={s.lessonEvidence}>
            <strong>{c.diagnostic || c.operation} · {observations(c)}</strong>
            <p>{c.reviewed ? 'Reviewed hypothesis' : 'Cause'} · {causes[c.cause]} · Severity {c.severity}</p>
            {c.workaround && <p>Workaround · {c.workaround}</p>}
            {c.cases.map(row=>{
                const evaluation = snapshot.evaluations.find(e=>e.id === row.id && e.revision === row.revision);
                const reason = c.unresolved.find(e=>e.id === row.id)?.reason;
                const root = c.roots.some(r=>r.id === row.id);
                return <div className={s.row} key={row.id}>
                    <span>{ref(row)} · {reason || (root ? 'Independent root' : 'Related observation')}
                        {!reason && (evaluation?.revalidation === 'confirmed' ? ' · Current check passed' : ' · Historical')}</span>
                    <FdoButton variant="quiet" onClick={()=>go('memory',row.id)}>Inspect source</FdoButton>
                </div>;
            })}
            {c.contrary.map(row=><div className={s.row} key={row.id}>
                <span>{ref(row)} · Competing success{row.changed && ' under different conditions'}
                    {row.revalidation && ' · ' + row.revalidation}</span>
                <FdoButton variant="quiet" onClick={()=>go('memory',row.id)}>Inspect success</FdoButton>
            </div>)}
            <small>Use Inspect source to view the repair history or forget an observation.</small>
        </div>
        <div className={s.row}>
            {paused(c) ? <FdoButton onClick={()=>review('restore')}>Restore opportunity</FdoButton> : <>
                <FdoButton onClick={()=>review('snooze')}>Snooze for 24 hours</FdoButton>
                <FdoButton onClick={()=>review('dismiss')}>Dismiss</FdoButton>
            </>}
            <small>Dismissal keeps the evidence. Snoozing ends at expiry or after 24 hours.</small>
        </div>
        {!paused(c) && <Attribution {...{candidate:c,relatives,review}}>
            {!c.roots.length ? <p>No independent root currently qualifies for a report.</p> :
                !snapshot.sharing ? <div className={s.row}>
                    <small>Enable local report export in workspace settings to prepare a draft.</small>
                    <FdoButton disabled>Prepare report</FdoButton>
                </div> : <Draft {...{candidate:c,run,reportEdits}}/>}
        </Attribution>}
    </section>;
}

export default function ImprovementOpportunities({page, target, view, workspace, getFiles, guidance, go, invoke, save, busy, reportEdits}) {
    const detached = React.useContext(AssistantDetached);
    const [snapshot,show] = useState(null);
    const [selected,choose] = useState(null);
    const [includePaused,toggle] = useState(false);
    const [pending,wait] = useState(false);
    const [error,fail] = useState('');
    const alert = useRef(null);
    useEffect(()=>{ if (error) alert.current?.focus(); },[error]);
    const active = useRef(false);
    const writing = useRef(false);
    const source = () => JSON.stringify([fingerprintWorkspaceFiles(getFiles?.() || []), guidance?.assistantId, guidance?.repairPolicy]);
    const currentSource = source();
    const original = useRef(currentSource);
    const [invalid, invalidate] = useState(false);
    const stale = invalid || original.current !== currentSource;
    const context = () => ({files:(getFiles?.() || []).map(({path,content})=>({path,content})),
        assistantId:guidance?.assistantId,repairPolicy:guidance?.repairPolicy});
    // Even a return to identical source must wait for a new host inspection.
    function retire() {
        active.current = false;
        invalidate(true);
        show(null);
        fail(retired);
    }
    React.useLayoutEffect(()=>{
        if (!view.capture) return;
        if (stale) {
            retire();
            return;
        }
        let current = true;
        active.current = true;
        const agent = window.electron.aiCodingAgent;
        const off = [guidance?.onSourceInvalidated,agent.onPluginIssuesChanged,agent.onPluginIssueEvidenceChanged,
            agent.onMemoryInspectionInvalidated].map(subscribe=>subscribe?.(retire));
        (async()=>{
            const result = await invoke({op:'memoryEvolution',...context()});
            if (!current || !active.current) return;
            if (original.current !== source()) return retire();
            if (result?.error || !result?.inspection || result.token !== view.token ||
                !Array.isArray(result.candidates) || !Array.isArray(result.evaluations)) fail(result?.error || retired);
            else show(result);
        })().catch(()=>{if (current) fail('Cannot inspect local evidence. Reload memory to retry.');});
        return ()=>{
            current = active.current = false;
            off.forEach(stop=>stop?.());
        };
    },[stale]);
    async function run(command) {
        // Cancellation targets just one outstanding request and must bypass
        // the busy gate while the host is checking the release.
        const release = command.op === 'improvementRelease';
        if ((release || command.op === 'improvementPublication') && command.action === 'cancel') {
            try { await (release ? save : invoke)({...command,...context(),token:snapshot.token,inspection:snapshot.inspection}); }
            catch { /* The host also retires the nonce on expiry and teardown. */ }
            return;
        }
        if (!active.current || stale || busy || writing.current) return;
        if (original.current !== source()) return retire();
        writing.current = true;
        wait(true);
        fail('');
        try {
            const write = release || ['improvementReview','improvementSettings'].includes(command.op);
            const result = await (write ? save : invoke)({...command,...context(),token:snapshot.token,inspection:snapshot.inspection});
            if (active.current && original.current !== source()) retire();
            if (!active.current) {
                if (command.op === 'improvementPublication' && command.action === 'prepare' && result?.approval) {
                    void run({op:command.op,id:command.id,reportId:command.reportId,action:'cancel',approval:result.approval});
                }
                return;
            }
            if (release && result?.cancelled) {
                fail('Release check cancelled. Reload memory to review the evidence again.');
                show(null);
            } else if (result?.error && !result.partial) {
                fail(result.error);
                if (release || /changed|expired|stale/i.test(result.error)) show(null);
            }
            return result;
        } catch {
            if (active.current) {
                fail('Local review is unavailable. Reload memory to retry.');
                if (release) show(null);
            }
        } finally {
            writing.current = false;
            if (active.current) wait(false);
        }
    }
    if (!view.capture) return <FdoEmptyState title="Repair learning is off" icon="lock"
        description={view.entries.length + ' retained ' + (view.entries.length === 1 ? 'entry' : 'entries') +
            ' in this workspace. Turn on Record checked AI repairs in Workspace memory to inspect current repair evidence and recurring problems.'}
        action={<FdoButton onClick={()=>go('memory')}>Open workspace memory</FdoButton>}/>;
    if (stale || !snapshot) return stale || error ? <p role="alert" tabIndex={-1} ref={alert}>{stale ? retired : error}</p> :
        <p role="status">Inspecting local evidence…</p>;
    if (page === 'overview') return <Overview {...{view, snapshot, go}}/>;
    if (page === 'evidence') return <MemoryEvidence {...{view, snapshot, target, go}}/>;
    const opportunities = <fieldset className={s.opportunities} aria-label="Local opportunities" disabled={busy || pending}>
        {busy && <small role="status">Finish the current task or review to change these decisions.</small>}
        <p>Independent discoveries count toward the threshold. Retries add no votes. A recurring problem is a reason to investigate. A defect needs separate evidence.</p>
        {error && <p role="alert" ref={alert} tabIndex={-1}>{error}</p>}
        {!snapshot.candidates.length && <FdoEmptyState title="No opportunities yet" icon="lightbulb"
            description="Checked repairs with a recognized operation appear here, including single cases you can review manually."/>}
        {snapshot.candidates.some(paused) && <label><AssistantInput type="checkbox" checked={includePaused}
            onChange={e=>{choose(null); toggle(e.target.checked);}}/> Show dismissed and snoozed</label>}
        {snapshot.candidates.filter(c=>includePaused || !paused(c)).sort((a,b)=>Number(paused(a))-Number(paused(b)) || Number(b.included)-Number(a.included)).map(c=>
            <div key={c.id} className={s.opportunity}>
                <div className={s.row}>
                    <strong>{c.operation}</strong>
                    <FdoStatusBadge tone={c.included && !paused(c) ? 'knowledge' : 'neutral'}>
                        {c.dismissed ? 'Dismissed' : paused(c) ? 'Snoozed' : c.included ? 'Threshold met' : 'Below threshold'}
                    </FdoStatusBadge>
                    <small>{c.roots.length} of {snapshot.threshold} {snapshot.threshold === 1 ? 'root' : 'roots'} · {observations(c)}</small>
                    <FdoButton aria-expanded={selected===c.id} onClick={()=>choose(selected===c.id ? null : c.id)}>
                        {selected===c.id ? 'Close review' : 'Review evidence'}
                    </FdoButton>
                </div>
                <small>{versions(c)}{snapshot.candidates.some(other=>other !== c && other.seed === c.seed) &&
                    ' · Family ' + c.id.slice(0,8)}</small>
                {!paused(c) && selected!==c.id && <p>{!c.roots.length ? 'No qualifying origin. Inspect the unresolved evidence.' :
                    c.included ? 'Review the observations before deciding whether to prepare a local report.' :
                        'Below the suggestion threshold. A severe case can be reviewed individually.'}</p>}
                {selected===c.id && <Inspector {...{candidate:c,snapshot,run,go,reportEdits}}/>}
            </div>)}
        <Options {...{snapshot,run}} limit={view.limits.sources} reset={()=>choose(null)}/>
    </fieldset>;
    return <>
        <ReleaseChecks key={snapshot.inspection + '/' + detached} {...{snapshot,workspace,run,view,target}} disabled={busy || pending}/>
        {opportunities}
    </>;
}
