import React, {useEffect, useRef, useState} from 'react';
import {Icon} from '@blueprintjs/core';
import {FdoSectionHeader,FdoSectionGroup,FdoEmptyState} from '../common/FdoSections';
import {FdoButton,FdoStatusBadge} from '../common/FdoControls';
import {FdoNotification} from '../common/FdoFeedback';
import {FdoActionBar} from '../common/FdoActionBar';
import {FdoConfirmation} from '../common/FdoConfirmation';
import {FdoMetric} from '../common/FdoMetric';
import {FdoDisclosure} from '../common/FdoDisclosure';
import {ProjectFileIcon} from './ProjectFileIcon';
import EvaluationForm from './EvaluationForm';
import {compileDraft,editExamples,newSuite} from './utils/evaluationDraft';
import * as s from './ContractDesigner.module.css';

function SuiteSummary({suite,results,active}) {
    const count=suite.criteria.reduce((n,row)=>n+row.count,0);
    const passed=results?.filter(result=>result==='passed').length;
    return <>
        <FdoSectionGroup title={suite.source} icon="code">
            <div className={s.target}>
                <ProjectFileIcon path={suite.path}/><span>{suite.path.slice(1)}</span>
                <Icon icon="chevron-right" size={12}/><strong>{suite.symbol}()</strong>
            </div>
            <div className={s.metrics}>
                <FdoMetric label="Criteria" value={suite.criteria.length}/>
                <FdoMetric label="Private cases" value={count} tone="knowledge"/>
                <FdoMetric label="Seed" value={suite.seed}/>
            </div>
        </FdoSectionGroup>
        <FdoSectionGroup title="Coverage" icon="tick-circle">
            <div>
                {suite.criteria.map(({name,kind,count},index)=><div key={name} className={s.row}>
                    <div><strong>{name}</strong><small>{kind} · {count} {count===1 ? 'case' : 'cases'}</small></div>
                    {results && <FdoStatusBadge tone={results[index]==='passed' ? 'success' : 'warning'}>
                        {results[index]==='passed' ? 'Passed' : 'Failed'}
                    </FdoStatusBadge>}
                </div>)}
            </div>
            {results && <div className={s.outcome} role="status">
                <strong>{passed} of {results.length} criteria passed</strong>
                <small>Current workspace only. Repairs must pass fresh checks before Apply.</small>
            </div>}
        </FdoSectionGroup>
        {!active && <div className={s.note}><Icon icon="lock" size={14}/>
            <span>Only activate suites from a trusted source. Private cases stay on this device.</span></div>}
    </>;
}

export default function ContractDesigner({getFiles,workspace,busy}) {
    const [state,setState]=useState(null);
    const [draft,setDraft]=useState(null);
    const [pending,setPending]=useState(null);
    const [tested,setTested]=useState(null);
    const [error,setError]=useState('');
    const [message,setMessage]=useState('');
    const [confirm,setConfirm]=useState('');
    const [working,setWorking]=useState('');
    const running=useRef(false);
    const root=useRef(null);
    const target=pending?.suite || state?.active;
    const editing=draft && !pending;
    const files=()=>getFiles().filter(f=>/\.[cm]?[jt]s$/.test(f.path) && !/\.d\.ts$/.test(f.path));
    const current=suite=>files().find(file=>file.path===suite?.path)?.content;
    const results=tested && current(target)===tested.source ? tested.results : null;
    const disabled=!!working || busy;
    const showTop=()=>{
        root.current?.scrollIntoView?.({block:'start'});
        root.current?.focus({preventScroll:true});
    };
    const reset=()=>{
        setPending(null);
        setDraft(null);
        setTested(null);
        setError('');
        setMessage('');
        showTop();
    };
    async function run(op) {
        if (running.current) return;
        running.current=true;
        setWorking(op);
        setMessage('');
        setError('');
        try {
            const request={op};
            if (op!=='read') request.revision=state.revision;
            if (op==='draft') request.suite=compileDraft(draft,files());
            if (op==='preview' || op==='activate') {
                if (pending) request.token=pending.token;
                const source=current(target);
                if (!source) throw Error('The target module is missing or empty. Check the workspace and suite.');
                if (op==='preview') {
                    request.source=source;
                    setTested(null);
                } else if (source!==tested?.source) throw Error('The module changed. Run the preview again.');
            }
            const result=await window.electron.aiCodingAgent.evaluations(request)
                .catch(()=>({error:'The local verifier is unavailable. Reopen this workspace and try again.'}));
            if (result.cancelled) return;
            if (result.error) throw Error(result.error);
            if (op==='read' || op==='activate') {
                setState(result);
                if (op==='read') {
                    setPending(null);
                    setTested(null);
                } else {
                    reset();
                    setMessage('Suite activated. New repairs will use this revision.');
                }
            } else if (op==='preview') {
                if (current(target)!==request.source) throw Error('The module changed. Run the preview again.');
                setTested({results:result.results,source:request.source});
            } else {
                setPending({...result,custom:op==='draft'});
                if (result.examples) setDraft(editExamples(result.examples));
                setTested(null);
                showTop();
            }
        } catch (failure) {
            setError(failure.message);
        } finally {
            setWorking('');
            running.current=false;
        }
    }
    useEffect(()=>{void run('read');},[]);
    const create=()=>{reset(); setDraft(newSuite());};
    const activate=pending?.custom ? 'Save and activate' : 'Activate suite';
    const choosing=state && !draft && !pending;
    const importButton=<FdoButton disabled={disabled} loading={working==='open'} onClick={()=>run('open')}>
        <Icon icon="import" size={14}/>Import suite</FdoButton>;
    const createButton=<FdoButton primary disabled={disabled} onClick={create}>
        <Icon icon="plus" size={14}/>New suite</FdoButton>;
    return <section ref={root} className={s.designer} aria-label="Contract designer" tabIndex={-1}>
        <FdoSectionHeader title="Contract designer" meta={<FdoStatusBadge tone="review" icon="lock">Workspace only</FdoStatusBadge>}/>
        <div className={s.line}>
            <span className={s.workspace}>{workspace}</span>
            {target && !editing && <FdoStatusBadge tone={pending ? 'review' : 'active'}>{pending ? 'Preview' : 'Active'}</FdoStatusBadge>}
        </div>
        {message && <FdoNotification intent="success">{message}</FdoNotification>}
        {state?.invalid && <FdoNotification intent="warning">The installed contract is invalid. Replace it with a trusted suite.</FdoNotification>}
        {working==='read' && <span role="status">Loading local checks…</span>}
        {choosing && !target && <FdoEmptyState icon="lab-test" title="Define what a repair must pass"
            description="Check one exported function against private examples. Build a suite here or import a compiled TypeScript suite."
            action={<div className={s.line}>{importButton}{createButton}</div>}/>}
        {choosing && target && <div className={s.line}>
            <small>Revision {state.revision.slice(0,10)}</small>
            <div className={s.tools}>{importButton}{createButton}</div>
        </div>}
        {editing && <EvaluationForm draft={draft} files={files()} change={setDraft}/>}
        {target && !editing && <SuiteSummary suite={target} results={results} active={!pending}/>}
        {tested && !results && <FdoNotification intent="warning">The module changed. Run the preview again.</FdoNotification>}
        {busy && <FdoNotification>Finish the current repair before changing verification.</FdoNotification>}
        {error && <FdoNotification intent="danger">{error}</FdoNotification>}
        {error && <div><FdoButton disabled={!!working} onClick={()=>run('read')}>Reload designer</FdoButton></div>}
        {(target || editing) && <FdoActionBar label="Suite actions" className={s.actions}
            primary={editing ? <FdoButton primary disabled={disabled} onClick={()=>run('draft')}>Review suite</FdoButton>
                : pending && results ? <FdoButton primary disabled={disabled} loading={working==='activate'} onClick={()=>setConfirm('activate')}>{activate}</FdoButton>
                : <FdoButton primary disabled={disabled} loading={working==='preview'} onClick={()=>run('preview')}>Run preview</FdoButton>}>
            {draft && pending && <FdoButton disabled={disabled} onClick={()=>{setPending(null);setTested(null);setError('');showTop();}}>Edit suite</FdoButton>}
            {(draft || pending) && <FdoButton disabled={!!working} onClick={()=>draft && !pending?.examples ? setConfirm('discard') : reset()}>Cancel</FdoButton>}
        </FdoActionBar>}
        {choosing && <FdoDisclosure summary="How private checks work" variant="compact">
            <p>Use a standalone module with a synchronous named export. Previews run locally and do not approve edits.</p>
            <p>Compile trusted TypeScript suites outside the plugin and import the resulting .fdo-eval file. Keep it outside your project. Reimport a hand-built suite to edit its examples.</p>
        </FdoDisclosure>}
        {confirm && <FdoConfirmation isOpen title={confirm==='discard' ? 'Discard this draft?' : state.active ? 'Replace active suite?' : 'Activate this suite?'}
            destructive={confirm==='discard'} confirm={confirm==='discard' ? 'Discard draft' : activate}
            onCancel={()=>setConfirm('')} onConfirm={()=>{
                setConfirm('');
                if (confirm==='discard') reset();
                else void run('activate');
            }}>
            {confirm==='discard' ? 'Unsaved cases will be lost. Active checks will stay unchanged.' :
                <>{target.source} will check {target.symbol} in {target.path} for {workspace}.
                    {' '}Earlier verification will become stale. {pending?.custom && 'Save the private suite outside your plugin.'}</>}
        </FdoConfirmation>}
    </section>;
}
