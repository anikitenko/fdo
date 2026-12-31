import React, {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {FdoButton, FdoStatusBadge} from '../common/FdoControls';
import {FdoApprovalFooter, FdoSectionGroup} from '../common/FdoSections';
import {FdoDisclosure} from '../common/FdoDisclosure';
import {FdoField} from '../common/FdoField';
import {AssistantInput} from './AssistantInput';
import * as s from './ImprovementPublication.module.css';

const actions = {
    lookup: ['Search for similar issues', 'Search GitHub', 'Send the search query to GitHub. Search can miss existing issues.'],
    link: ['Link an existing issue', 'Link existing issue', 'Review the issue yourself first. FDO will read it and save a local link. Nothing will be posted.'],
    submit: ['Create a public issue', 'Create GitHub issue', 'Check for duplicates first. GitHub will receive these exact public fields. Forgetting local evidence cannot remove the issue.'],
    reconcile: ['Check a pending publication', 'Reconcile issue', 'Read this issue and compare its title, body and labels with the pending publication. Nothing will be posted.'],
};
const states = {
    pending: ['Publication pending', 'warning', 'time',
        'GitHub may have created the issue. Do not resubmit. Search this repository, then choose “Check a pending publication” with the issue number.'],
    'legacy-pending': ['Unresolved history', 'warning', 'time',
        'The original approved fields are unavailable. Check the repository and the original report before taking further action.'],
    'related-pending': ['Related publication pending', 'warning', 'time',
        'Inspect the original report to check its pending publication. This report cannot resolve it or create a duplicate.'],
    related: ['Related history', 'neutral', 'history',
        'A related report has an issue. This observation has no verified association of its own.'],
    associated: ['Linked issue', 'active', 'link',
        'Verified association. Original creation and authorship remain unconfirmed.'],
    submitted: ['Created', 'success', 'tick-circle',
        'GitHub issue creation confirmed. The title, body and labels matched the approved preview at creation.'],
    legacy: ['Historical link', 'neutral', 'history',
        'The original issue content is unverified. Review the recorded issue before taking further action.'],
};

function History({issue,focus}) {
    const [label,tone,icon,detail] = states[issue.state];
    return <div className={s.stack} role="group" aria-label={label+' · '+issue.repo} tabIndex={-1} ref={focus}>
        <div className={s.row}>
            <FdoStatusBadge tone={tone} icon={icon}>{label}</FdoStatusBadge>
            <strong>{issue.repo}</strong>
        </div>
        <p>{detail}</p>
        {issue.url && <code>{issue.url}</code>}
        {issue.associatedUrl && <>
            <p>A separate issue was linked while sending. Check both issues.</p>
            <code>{issue.associatedUrl}</code>
        </>}
    </div>;
}

function LocalReview({record,focus}) {
    const {report,status,revision,eligible,reason} = record;
    const label = status[0].toUpperCase()+status.slice(1).replaceAll('-',' ');
    const restricted = report.sensitivity === 'private' || ['security','isolation'].includes(report.category);
    return <>
        <div className={s.row} role="group" aria-label={label+' · local review revision '+revision} tabIndex={-1} ref={focus}>
            <FdoStatusBadge tone={eligible ? 'review' : 'neutral'}>{label}</FdoStatusBadge>
            <small>Local review · revision {revision}</small>
        </div>
        {report.title && <strong>{report.title}</strong>}
        {status === 'accepted' && <p>A maintainer accepted this request. Defect confirmation is a separate decision.</p>}
        <FdoDisclosure variant="compact" summary="Inspect saved report">
            <pre tabIndex={0}>{JSON.stringify(report,null,2)}</pre>
        </FdoDisclosure>
        {!eligible && <>
            <strong>{reason}</strong>
            {status === 'reported' && !restricted && <>
                <p>Leave this observation reported until an authorized maintainer completes an independent check.
                    Record the decision in the same local profile, then inspect again.</p>
                <code>feedback review {report.id} confirmed --evidence CHECK_REFERENCE</code>
                <small>Replace CHECK_REFERENCE with a non-sensitive reference. Use accepted for an approved feature request.</small>
            </>}
        </>}
    </>;
}

function Preview({request,connected,execute,cancel}) {
    const [approved,approve] = useState(false);
    const [notice,announce] = useState('');
    const [inspectJSON,expand] = useState(false);
    const [expired,expire] = useState(()=>Date.now() >= request.expires);
    const heading = useRef(null);
    useEffect(()=>heading.current?.focus(),[]);
    useEffect(()=>{
        if (expired || !request.expires) return;
        const timer = setTimeout(()=>expire(true),request.expires-Date.now());
        return ()=>clearTimeout(timer);
    },[expired,request.expires]);
    const {purpose,method,endpoint,destination,payload,query} = request;
    const json = JSON.stringify(payload);
    async function copy(event) {
        try {
            await event.currentTarget.ownerDocument.defaultView.navigator.clipboard.writeText(json);
            announce('Issue JSON copied.');
        } catch {
            expand(true);
            announce('Select the issue JSON and copy it manually.');
        }
    }
    return <div className={s.preview} onKeyDown={event=>{
        if (event.key === 'Escape') {
            event.stopPropagation();
            cancel();
        }
    }}>
        <h4 tabIndex={-1} ref={heading}>Prepared locally · {actions[purpose][0]}</h4>
        <dl className={s.fields}>
            <dt>Destination</dt><dd><code>{destination}</code></dd>
            {query && <><dt>Search query</dt><dd><code>{query}</code></dd></>}
            {(purpose === 'submit' || purpose === 'reconcile') && <>
                <dt>Title</dt><dd aria-label="Issue title">{payload.title}</dd>
                <dt>Labels</dt><dd aria-label="Issue labels">{payload.labels?.join(', ') || 'None'}</dd>
            </>}
        </dl>
        {(purpose === 'submit' || purpose === 'reconcile') && <>
            <strong>{purpose === 'submit' ? 'Public issue body' : 'Local issue body for comparison'}</strong>
            <small>Scroll to review all {payload.body.length} characters of Markdown.</small>
            <pre aria-label="Issue body" tabIndex={0}>{payload.body}</pre>
            <FdoDisclosure variant="compact" summary="Inspect exact JSON" expanded={inspectJSON} onExpandedChange={expand}>
                <pre aria-label="GitHub issue JSON" tabIndex={0}>{json}</pre>
            </FdoDisclosure>
            <div className={s.row}>
                <FdoButton onClick={copy}>Copy issue JSON</FdoButton>
                <span role="status">{notice}</span>
            </div>
        </>}
        <small>GitHub API · <code>{method} {endpoint}</code></small>
        <p>{actions[purpose][2]}</p>
        {expired && <p role="alert">Preview expired. Prepare a fresh preview and review the current evidence.</p>}
        <label><AssistantInput type="checkbox" disabled={!connected || expired} checked={!expired && approved}
            onChange={e=>approve(e.target.checked)}/> I approve this GitHub action for{' '}
            <strong>{request.repo}{request.number && ' #' + request.number}</strong></label>
        <FdoApprovalFooter className={s.footer} label="GitHub action approval" primary={
            <FdoButton primary disabled={!approved || !connected || expired} onClick={()=>{
                if (Date.now() >= request.expires) expire(true);
                else execute();
            }}>{actions[purpose][1]}</FdoButton>}>
            <FdoButton onClick={cancel}>Cancel preview</FdoButton>
        </FdoApprovalFooter>
    </div>;
}

function Outcome({result}) {
    const heading = useRef(null);
    useEffect(()=>heading.current?.focus(),[result]);
    if (!result) return null;
    if (result.state !== 'lookup') return result.message && <p tabIndex={-1} ref={heading}>{result.message}</p>;
    return <div className={s.stack}>
        <strong tabIndex={-1} ref={heading}>Suggested matches · {result.candidates.length} shown{Number.isInteger(result.total) && ' of '+result.total}
            {result.incomplete && ' · incomplete'}{result.truncated && ' · truncated'}</strong>
        {result.candidates.map(url=><code key={url}>{url}</code>)}
        <p>Search can miss existing issues. Review each match before linking or reconciling by number.</p>
    </div>;
}

function PublicationReview({id,savedId,run}) {
    const [reportId,setId] = useState(savedId);
    const [record,setRecord] = useState(null);
    const [repo,setRepo] = useState('');
    const [purpose,setPurpose] = useState('');
    const [number,setNumber] = useState('');
    const [preview,show] = useState(null);
    const [outcome,announce] = useState(null);
    const [progress,wait] = useState('');
    const [refresh,requireInspection] = useState(false);
    const prepareButton = useRef(null);
    const summary = useRef(null);
    const receipt = useRef(null);
    const release = useRef(null);
    const retiring = useRef(null);
    const mounted = useRef(true);
    useLayoutEffect(()=>{
        mounted.current = true;
        return ()=>{
            mounted.current = false;
            release.current?.();
        };
    },[]);
    useEffect(()=>{
        if (record && !preview) (receipt.current || summary.current)?.focus();
    },[record]);
    const command = {op:'improvementPublication',id,reportId};
    const issue = record?.issues.find(item=>item.repo === repo);
    const available = {
        submit: !issue, link: !issue, lookup: true, reconcile: issue?.state === 'pending',
    };
    const numbered = purpose === 'link' || purpose === 'reconcile';
    const validNumber = /^[1-9]\d{0,9}$/.test(number);
    const valid = repo && available[purpose] && (!numbered || validNumber);

    function discard() {
        if (release.current) retiring.current = release.current();
        release.current = null;
        show(null);
    }
    function selectRepository(next) {
        discard();
        setRepo(next);
        setPurpose('');
        setNumber('');
        announce(null);
    }
    function invalidate() {
        setRecord(null);
        requireInspection(true);
    }
    async function request(data) {
        // The host retires the old approval before accepting a replacement.
        if (retiring.current) await retiring.current;
        retiring.current = null;
        if (mounted.current) return run(data);
    }
    async function inspect() {
        selectRepository('');
        setRecord(null);
        requireInspection(false);
        wait('Reading local feedback…');
        const response = await request({...command,action:'inspect'});
        if (!mounted.current) return;
        wait('');
        if (response?.report) setRecord(response);
        else invalidate();
    }
    function remember(publication) {
        setRecord(previous=>({...previous,issues:[...previous.issues.filter(item=>item.repo !== repo),
            {repo,state:publication.state,url:publication.url,associatedUrl:publication.associatedUrl}]}));
    }
    async function prepare() {
        if (!valid) return;
        discard();
        announce(null);
        const selection = {...command,repo,purpose,...(numbered && {number})};
        wait('Checking the reviewed report locally…');
        const response = await request({...selection,action:'prepare'});
        const approval = response?.approval;
        const cancel = ()=>run({...command,action:'cancel',approval});
        if (!mounted.current) {
            if (approval) void cancel();
            return;
        }
        wait('');
        if (response?.publication) {
            remember(response.publication);
            if (purpose === 'submit' || purpose === 'link' || !approval) {
                if (approval) retiring.current = cancel();
                setPurpose('');
                setNumber('');
                return;
            }
        }
        if (!approval) return invalidate();
        release.current = cancel;
        show({request:response,execution:{...selection,action:'execute',approval,approved:true}});
    }
    async function execute() {
        if (!release.current || !valid || !record.connected) return;
        release.current = null;
        show(null);
        announce(null);
        wait('Waiting for GitHub…');
        const result = await run(preview.execution);
        if (!mounted.current) return;
        wait('');
        if (!result?.state) return invalidate();
        if (states[result.state]) {
            remember(result);
            setPurpose('');
            setNumber('');
        } else announce(result);
    }
    return <FdoSectionGroup title="GitHub publication" icon="git-repo" className={s.publication}>
        {!record && <p>{refresh ? 'Inspect the local report again to check the latest review and issue history.' :
            savedId ? 'This report was saved locally. Inspection and preview stay on this device.' :
                'Enter the ID of a report saved here for this evidence. Imported files alone need separate review in the CLI.'}</p>}
        <div className={s.controls}>
            <FdoField label="Report ID">
                <AssistantInput type="text" size={36} maxLength={36} value={reportId} disabled={!!progress}
                    spellCheck={false} autoComplete="off" onChange={e=>{
                        selectRepository('');
                        setRecord(null);
                        requireInspection(false);
                        setId(e.target.value);
                    }}/>
            </FdoField>
            <FdoButton disabled={!reportId.trim() || !!progress} onClick={inspect}>Inspect local report</FdoButton>
        </div>
        {progress && <p role="status">{progress}</p>}
        {record && <>
            <div className={s.section}>
                <LocalReview record={record} focus={summary}/>
                {record.issues.map(item=><History key={item.repo} issue={item} focus={item.repo === repo ? receipt : null}/>)}
                {!record.issues.length && <small>No issue recorded here for FDO or FDO SDK.</small>}
            </div>
            {record.eligible && <div className={s.section}>
                {!record.connected ? <p>Local preview only. Enable GitHub access in the FDO host and inspect this report again.</p> :
                    <p>Preview locally. Each search, link, check or public issue needs separate approval.</p>}
                <div className={s.controls}>
                    <FdoField label="GitHub repository">
                        <AssistantInput as="select" value={repo} disabled={!!progress} onChange={e=>selectRepository(e.target.value)}>
                            <option value="">Choose a destination</option>
                            <option>anikitenko/fdo</option>
                            <option>anikitenko/fdo-sdk</option>
                        </AssistantInput>
                    </FdoField>
                    <FdoField label="GitHub action">
                        <AssistantInput as="select" disabled={!repo || !!progress} value={purpose}
                            onChange={e=>{discard(); setPurpose(e.target.value); setNumber('');}}>
                            <option value="">Choose an action</option>
                            {Object.entries(actions).map(([key,[label]])=>
                                <option key={key} value={key} disabled={!available[key]}>{label}</option>)}
                        </AssistantInput>
                    </FdoField>
                    {numbered && <FdoField label="Issue number" className={s.number}
                        error={number && !validNumber ? 'Enter a positive issue number without #.' : undefined}>
                        <AssistantInput type="text" inputMode="numeric" disabled={!!progress}
                            maxLength={10} size={10} value={number} onChange={e=>{discard(); setNumber(e.target.value);}}/>
                    </FdoField>}
                    <FdoButton ref={prepareButton} disabled={!valid || !!progress} onClick={prepare}>Prepare preview</FdoButton>
                </div>
                <Outcome result={outcome}/>
                {preview && <Preview key={preview.request.approval} request={preview.request} connected={record.connected} execute={execute}
                    cancel={()=>{discard(); prepareButton.current?.focus();}}/>}
            </div>}
        </>}
    </FdoSectionGroup>;
}

export default function ImprovementPublication(props) {
    // A different evidence selection must never inherit a pending reply or a checked preview.
    return <PublicationReview key={props.id+'/'+props.savedId} {...props}/>;
}
