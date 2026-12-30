import React, {useEffect, useRef, useState} from 'react';
import {FdoButton, FdoStatusBadge} from '../common/FdoControls';
import {FdoApprovalFooter, FdoSectionGroup} from '../common/FdoSections';
import {FdoDisclosure} from '../common/FdoDisclosure';
import {AssistantInput} from './AssistantInput';
import * as s from './KnowledgeWorkspace.module.css';

const actions = {
    lookup: ['Search for similar issues', 'Search GitHub', 'Send the repository and public fingerprint to GitHub. Search cannot rule out duplicates.'],
    link: ['Link an existing issue', 'Link existing issue', 'Read this issue from GitHub and associate it locally. Review the issue yourself first. Nothing will be posted.'],
    submit: ['Create a public issue', 'Create GitHub issue', 'Publish this exact issue publicly. Check for duplicates first. Forgetting local evidence cannot remove a GitHub issue.'],
    reconcile: ['Check a pending publication', 'Reconcile issue', 'Read this issue from GitHub and compare it to the pending publication. Nothing will be posted.'],
};
const states = {
    pending: 'Publication pending. Search for the issue and reconcile by number before considering another submission.',
    'legacy-pending': 'A historical submission is unresolved. The original approved payload is unavailable.',
    'related-pending': 'Another report has a pending submission. Inspect its original report before taking further action.',
    related: 'A related report has an issue. This observation has no verified association of its own.',
    associated: 'Verified association. Original creation and authorship remain unconfirmed.',
    submitted: 'GitHub issue creation confirmed.',
    legacy: 'Previously recorded issue. Original payload unverified.',
};

function Preview({request,connected,execute,cancel}) {
    const [approved,approve] = useState(false);
    const [notice,announce] = useState('');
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
            announce('Select the issue JSON and copy it manually.');
        }
    }
    return <div className={s.lessonEvidence} onKeyDown={event=>{
        if (event.key === 'Escape') {
            event.stopPropagation();
            cancel();
        }
    }}>
        <h4 tabIndex={-1} ref={heading}>Prepared locally · {actions[purpose][0]}</h4>
        <code>{destination}</code>
        <p>GitHub API · <code>{method} {endpoint}</code></p>
        {query && <p>Search query · <code>{query}</code></p>}
        {(purpose === 'submit' || purpose === 'reconcile') && <>
            <strong>{purpose === 'submit' ? 'Exact public issue' : 'Local issue JSON for comparison'}</strong>
            <pre aria-label="GitHub issue JSON" tabIndex={0}>{json}</pre>
            <div className={s.row}>
                <FdoButton onClick={copy}>Copy issue JSON</FdoButton>
                <span role="status">{notice}</span>
            </div>
        </>}
        <p>{actions[purpose][2]}</p>
        {!connected && <p>GitHub access is unavailable. Configure the host integration and inspect the report again.</p>}
        {expired && <p role="alert">Preview expired. Prepare a fresh preview and review the current evidence.</p>}
        <label><AssistantInput type="checkbox" disabled={!connected || expired} checked={!expired && approved}
            onChange={e=>approve(e.target.checked)}/> I approve this GitHub action for{' '}
            <strong>{request.repo}{request.number && ' #' + request.number}</strong></label>
        <FdoApprovalFooter label="GitHub action approval" primary={
            <FdoButton primary disabled={!approved || !connected || expired} onClick={execute}>{actions[purpose][1]}</FdoButton>}>
            <FdoButton onClick={cancel}>Cancel preview</FdoButton>
        </FdoApprovalFooter>
    </div>;
}

function Outcome({result}) {
    if (!result) return null;
    if (result.state !== 'lookup') return result.message && <p role="status">{result.message}</p>;
    return <div role="status">
        <strong>Suggested matches · {result.candidates.length} shown{Number.isInteger(result.total) && ' of '+result.total}
            {result.incomplete && ' · incomplete'}{result.truncated && ' · truncated'}</strong>
        {result.candidates.map(url=><p key={url}><code>{url}</code></p>)}
        <p>Search can miss existing issues. Review each match before linking or reconciling by number.</p>
    </div>;
}

export default function ImprovementPublication({id,savedId,run}) {
    const [reportId,setId] = useState(savedId);
    const [record,setRecord] = useState(null);
    const [repo,setRepo] = useState('');
    const [purpose,setPurpose] = useState('');
    const [number,setNumber] = useState('');
    const [preview,show] = useState(null);
    const [outcome,announce] = useState(null);
    const [progress,wait] = useState('');
    const prepareButton = useRef(null);
    const release = useRef(null);
    const mounted = useRef(true);
    useEffect(()=>{
        mounted.current = true;
        return ()=>{
            mounted.current = false;
            release.current?.();
        };
    },[]);
    const command = {op:'improvementPublication',id,reportId};
    const issue = record?.issues.find(item=>item.repo === repo);
    const available = {
        submit: !issue, link: !issue, lookup: true, reconcile: issue?.state === 'pending',
    };
    const numbered = purpose === 'link' || purpose === 'reconcile';
    const valid = repo && available[purpose] && (!numbered || /^[1-9]\d{0,9}$/.test(number));

    function discard() {
        release.current?.();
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
    async function inspect() {
        selectRepository('');
        setRecord(null);
        wait('Reading local feedback…');
        const response = await run({...command,action:'inspect'});
        wait('');
        if (response?.report) setRecord(response);
    }
    function remember(publication) {
        setRecord(previous=>({...previous,issues:[...previous.issues.filter(item=>item.repo !== repo),
            {repo,state:publication.state,url:publication.url,associatedUrl:publication.associatedUrl}]}));
        setPurpose('');
        setNumber('');
    }
    async function prepare() {
        if (!valid) return;
        discard();
        const selection = {...command,repo,purpose,...(numbered && {number})};
        wait('Checking the reviewed report locally…');
        const response = await run({...selection,action:'prepare'});
        wait('');
        if (!mounted.current || (response?.publication && (purpose === 'submit' || purpose === 'link' || !response.approval))) {
            if (mounted.current) remember(response.publication);
            if (response?.approval) void run({...command,action:'cancel',approval:response.approval});
            return;
        }
        if (!response?.approval) return;
        const approval = response.approval;
        release.current = ()=>{ void run({...command,action:'cancel',approval}); };
        show({request:response,execution:{...selection,action:'execute',approval,approved:true}});
    }
    async function execute() {
        if (!release.current || !valid || !record.connected) return;
        release.current = null;
        show(null);
        announce(null);
        wait('Waiting for GitHub…');
        const result = await run(preview.execution);
        wait('');
        if (!result?.state) {
            if (purpose === 'submit') setRecord(null);
            return;
        }
        if (states[result.state]) remember(result);
        announce(result);
    }
    return <FdoSectionGroup title="GitHub publication" icon="git-repo">
        <p>Inspect a saved report for this evidence. Inspection and preview stay on this device.</p>
        <div className={s.row}>
            <label>Report ID <AssistantInput type="text" size={36} maxLength={36} value={reportId}
                spellCheck={false} autoComplete="off" onChange={e=>{
                    selectRepository('');
                    setRecord(null);
                    setId(e.target.value);
                }}/></label>
            <FdoButton disabled={!reportId.trim()} onClick={inspect}>Inspect local report</FdoButton>
        </div>
        {progress && <p role="status">{progress}</p>}
        {record && <>
            <div className={s.row} role="status">
                <FdoStatusBadge>{record.status[0].toUpperCase()+record.status.slice(1)}</FdoStatusBadge>
                <small>Local review · revision {record.revision}</small>
            </div>
            <FdoDisclosure summary="Inspect saved report">
                <pre tabIndex={0}>{JSON.stringify(record.report,null,2)}</pre>
            </FdoDisclosure>
            {record.issues.map(item=><div role="status" key={item.repo}>
                <strong>{item.repo}</strong>
                <p>{states[item.state]}</p>
                {item.url && <code>{item.url}</code>}
                {item.associatedUrl && <p>A separate issue was linked while sending. Check both issues.
                    <code>{item.associatedUrl}</code></p>}
            </div>)}
            {!record.eligible ? <>
                <p>{record.reason}</p>
                {record.status === 'reported' && <>
                    <p>Leave unverified observations reported. After an independent check, an authorized maintainer
                        can record evidence in this profile with the CLI. Inspect again to see the decision.</p>
                    <code>feedback review ID confirmed --evidence REFERENCE</code>
                </>}
            </> : <>
                <div className={s.row}>
                    <label>GitHub repository <AssistantInput as="select" value={repo} onChange={e=>selectRepository(e.target.value)}>
                        <option value="">Choose a destination</option>
                        <option>anikitenko/fdo</option>
                        <option>anikitenko/fdo-sdk</option>
                    </AssistantInput></label>
                    <label>GitHub action <AssistantInput as="select" disabled={!repo} value={purpose}
                        onChange={e=>{discard(); setPurpose(e.target.value); setNumber('');}}>
                        <option value="">Choose an action</option>
                        {Object.entries(actions).map(([key,[label]])=>
                            <option key={key} value={key} disabled={!available[key]}>{label}</option>)}
                    </AssistantInput></label>
                    {numbered && <label>Issue number <AssistantInput type="text" inputMode="numeric"
                        maxLength={10} size={10} value={number} onChange={e=>{discard(); setNumber(e.target.value);}}/></label>}
                    <FdoButton ref={prepareButton} disabled={!valid} onClick={prepare}>Prepare preview</FdoButton>
                </div>
                <Outcome result={outcome}/>
                {preview && <Preview key={preview.request.approval} request={preview.request} connected={record.connected} execute={execute}
                    cancel={()=>{discard(); prepareButton.current?.focus();}}/>}
            </>}
        </>}
    </FdoSectionGroup>;
}
