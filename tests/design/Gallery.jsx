import React, {useEffect, useId, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Callout, Popover} from '@blueprintjs/core';
import '@blueprintjs/core/lib/css/blueprint.css';
import {RepairActivity,RepairExecution} from '../../src/components/editor/RepairActivity';
import {RecoveryPermissions} from '../../src/components/editor/AssistantSettings';
import {IssueEvidence} from '../../src/components/editor/PluginIssueLearning';
import {FdoContextMenu} from '../../src/components/common/FdoContextMenu';
import {FdoConfirmation} from '../../src/components/common/FdoConfirmation';
import {FileIconSource} from '../../src/components/editor/ProjectFileIcon';
import jsIcon from '../../src/assets/icons/files/file_js.svg';
import testIcon from '../../src/assets/icons/files/file_test.svg';
import componentIcon from '../../src/assets/icons/files/file_tsx.svg';
import {FdoIconButton} from '../../src/components/common/FdoIconButton';
import {FdoActivityTimer} from '../../src/components/common/FdoActivityTimer';
import {FdoTaskStatus} from '../../src/components/common/FdoTaskStatus';
import {FdoButton, FdoSegmentedControl} from '../../src/components/common/FdoControls';
import {FdoDisclosure} from '../../src/components/common/FdoDisclosure';
import {FdoMetric} from '../../src/components/common/FdoMetric';
import {FdoField} from '../../src/components/common/FdoField';
import {FdoOptionList, fdoOptionId} from '../../src/components/common/FdoOptionList';
import {FdoApprovalPanel} from '../../src/components/common/FdoApprovalPanel';
import {FdoActionBar} from '../../src/components/common/FdoActionBar';
import {FdoVerificationSummary} from '../../src/components/common/FdoVerificationSummary';
import {FdoMarkdown} from '../../src/components/common/FdoMarkdown';
import {FdoCodeBlock} from '../../src/components/common/FdoCodeBlock';
import {FdoQuestionAnswer} from '../../src/components/common/FdoMessageBubble';
import {FdoProgress, FdoNotification, FdoGuidance} from '../../src/components/common/FdoFeedback';
import {FdoSectionHeader, FdoEmptyState} from '../../src/components/common/FdoSections';
import {FdoSectionNav} from '../../src/components/common/FdoSectionNav';
import PluginIssuesWorkspace from '../../src/components/editor/PluginIssuesWorkspace';
import PluginIssueCaptureForm from '../../src/components/editor/PluginIssueCaptureForm';
import PluginIssueReview from '../../src/components/editor/PluginIssueReview';
import {createPluginIssueWorkspaceClients, decimalReviewIssue, DECIMAL_REVIEW_CHECKS, DECIMAL_REVIEW_CRITERIA, DECIMAL_REVIEW_FILES, DECIMAL_REVIEW_PROPOSAL} from '../fixtures/plugin-issues/workspace-fixture';
import {createMemoryIssueWorkspace, createMemoryVerificationStore, createPluginIssueVerificationController} from '../../src/components/editor/utils/pluginIssueVerification';
import * as theme from '../../src/components/editor/AssistantDesign.module.css';
import './gallery.css';

function Options() {
    const id = useId();
    const [query, setQuery] = useState('');
    const [index, setIndex] = useState(0);
    const items = ['costs.ts', 'costs.test.ts', 'report.ts', 'index.ts', 'manifest.json', 'SKILL.md']
        .filter(item => item.toLowerCase().includes(query.toLowerCase()));
    function pick(value) {setQuery(value); setIndex(0);}
    return <>
        <FdoField label="Find a file" description="Use the arrow keys and Enter.">
            <input type="search" role="combobox" aria-expanded="true" aria-controls={id}
                aria-activedescendant={items[index] && fdoOptionId(id,index)} value={query}
                onChange={event => pick(event.target.value)}
                onKeyDown={event => {
                    if (event.nativeEvent.isComposing) return;
                    if (event.key === 'Escape') pick('');
                    if (!items.length) return;
                    if (event.key === 'Enter') pick(items[index]);
                    if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
                        event.preventDefault();
                        setIndex((index + items.length + (event.key === 'ArrowDown' ? 1 : -1)) % items.length);
                    }
                }}/>
        </FdoField>
        <FdoOptionList id={id} label="Files" items={items} selectedIndex={index} onSelect={pick}
            renderOption={file => file}/>
        {!items.length && <p role="status">No matching files. Press Escape to clear.</p>}
    </>;
}

function MenuSample({dark}) {
    const [offset, setOffset] = useState(null);
    const [result, setResult] = useState('');
    const [confirm, setConfirm] = useState(false);
    const open = event => {
        event.preventDefault();
        const rect = event.currentTarget.getBoundingClientRect();
        event.currentTarget.focus();
        setOffset(event.type === 'contextmenu' ? {left:event.clientX, top:event.clientY}
            : {left:rect.right, top:rect.bottom});
    };
    const item = (text, icon, shortcut) => ({text, icon, shortcut, run: () => setResult(text)});
    return <section className="sample"><FdoSectionHeader title="Context menu"/>
        <p>Right-click the file or press Shift+F10. These examples only change the preview.</p>
        <FdoButton aria-haspopup="menu" aria-expanded={!!offset} onClick={open} onContextMenu={open}
            onKeyDown={event => {
                if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) open(event);
            }}>Calculator.tsx</FdoButton>
        {offset && <FdoContextMenu offset={offset} onClose={() => setOffset(null)} scheme={dark ? 'dark' : 'light'}
            label="Actions for Calculator.tsx" title="Calculator.tsx" detail="/src/components"
            icon={<img src={componentIcon} width={20} height={20} alt=""/>}
            groups={[
                {name:'Project', items:[item('New file','newFile'), item('New folder','newFolder')]},
                {name:'Organize', items:[item('Rename…','rename','Shift+F6'), {...item('Move…','move'), disabled:true},
                    item('Duplicate…','duplicate'), item('Copy path','copyPath')]},
                {name:'Remove', items:[{text:'Delete…',icon:'removeFile',danger:true,run:()=>setConfirm(true)}]},
            ]}/>}
        <FdoConfirmation isOpen={confirm} destructive icon="removeFile" title="Delete Calculator.tsx?"
            confirm="Delete example" onCancel={() => setConfirm(false)}
            onConfirm={() => {setResult('Example deleted');setConfirm(false);}}>
            <p>This changes only the gallery example. Your project files stay unchanged.</p>
        </FdoConfirmation>
        <div role="status">{result}</div>
    </section>;
}

function EmptySamples() {
    const [query, setQuery] = useState('rounding');
    const [ready, setReady] = useState(false);
    const match = 'Decimal precision'.toLowerCase().includes(query.trim().toLowerCase());
    const input = React.useRef(null);
    return <section className="sample wide" aria-label="Empty states">
        <FdoSectionHeader title="Empty states" meta="Local examples"/>
        <div className="emptySamples">
            <div><h3>Assistant setup</h3>
                {ready ? <FdoButton onClick={() => setReady(false)}>Reset setup example</FdoButton> :
                    <FdoEmptyState variant="setup" title="Set up the AI Coding Assistant"
                        description="Add a coding assistant in Settings → AI Assistants. Local checks work without a provider."
                        action={<FdoButton primary onClick={() => setReady(true)}>Simulate setup</FdoButton>}/>}
            </div>
            <div>
                <h3>Task assistant</h3>
                {ready ? <p>Example assistant</p> : <FdoEmptyState variant="select" icon="people"
                    title="No coding assistants" description="Complete setup to choose an assistant."/>}
                <h3>Activity</h3>
                <FdoEmptyState variant="list" icon="timeline-events" title="No activity yet"
                    description="Steps appear here when you start a task."/>
            </div>
            <div><h3>Review</h3>
                <FdoEmptyState icon="code" title="Nothing to review yet"
                    description="This task’s proposed changes and check results will appear here."/>
            </div>
            <div><FdoField label="Search criteria">
                <input type="search" ref={input} value={query} onChange={event => setQuery(event.target.value)}/>
            </FdoField>
                {match ? <p role="status">Decimal precision</p> :
                    <FdoEmptyState variant="search" title="No matching criteria" description="Try a shorter name."
                        action={<FdoButton onClick={() => {setQuery(''); input.current.focus();}}>Clear search</FdoButton>}/>}
            </div>
        </div>
    </section>;
}

function RepairExample() {
    const [details,show]=useState(false);
    const [running,run]=useState(false);
    const [stopped,stop]=useState(false);
    const [start,begin]=useState(null);
    const report={phase:running?'recover':stopped?'stopped':'paused',round:2,baseline:'failing',gates:[['types','passed'],['tests','failed']],
        rolledBack:true,reason:running?undefined:'budget',decisions:[
            {round:1,action:'change',cause:'stalled',checkpoint:1,remaining:1,broken:0,
                observation:{passed:8,total:9,model:'local-coder',omitted:1},
                ranking:{version:1,baseline:'correct',selected:'change',alternative:'correct',reason:'verified',
                    attribution:'observed',estimate:0.03,comparisons:[
                        {action:'change',tasks:8,families:8,successes:8,regressions:0,lower:0.675,upper:1,
                            matched:2,elapsed:5900,cost:0.02,requests:1,score:0.72,refs:['cb74539b8cac']},
                        {action:'correct',tasks:8,families:8,successes:0,regressions:2,lower:0,upper:0.325,
                            matched:3,elapsed:8200,cost:0.04,requests:2,score:-0.14,refs:['cb74539b8cac']},
                    ]}},
            {round:2,action:'restore',cause:'regression',checkpoint:1,remaining:2,broken:1,
                observation:{passed:7,total:9,discarded:true,model:'local-coder',omitted:2}}],
        balance:{requests:2,remainingRequests:1,tokens:4200,remainingTokens:800,elapsed:16000,remainingMs:45000,
            cost:0.06,remainingUsd:0.04}};
    const props={report,title:'Keep whole-number sums accurate',elapsed:16000,running,
        run:{issueNumber:12,dispatchStartedAt:start,status:running?'running':stopped?'stopped':'paused',
            progress:running?'Checking the saved proposal':stopped?'Repair stopped':'Retry paused · review the remaining allowance'},
        onPause:()=>run(false),onStop:()=>{run(false);stop(true);}};
    return details ? <><FdoButton onClick={()=>show(false)}>Back to conversation</FdoButton>
        <RepairExecution {...props}/></> : <RepairActivity {...props} onExecution={()=>show(true)} onResume={()=>{begin(Date.now());run(true);}}/>;
}

function LearningExample() {
    const [settings,show]=useState(false);
    return settings ? <section aria-label="Workspace memory">
        <p>Repair learning is disabled in this example. No repair evidence is collected.</p>
        <FdoButton onClick={()=>show(false)}>Back to analytics</FdoButton>
    </section> : <IssueEvidence view={{reason:'Repair learning is off'}} analytics go={()=>show(true)}/>;
}

function Gallery() {
    const [section, setSection] = useState('Conversation');
    const [mode, setMode] = useState('System');
    const [osDark, setDark] = useState(matchMedia('(prefers-color-scheme: dark)').matches);
    const [open, setOpen] = useState(false);
    const [review, setReview] = useState('');
    const [goal, setGoal] = useState('Keep zero-cost AWS services');
    const [elapsed, setElapsed] = useState(42000);
    const [running, setRunning] = useState(true);
    const [issueExample, setIssueExample] = useState('Populated');
    const issueClients = React.useMemo(() => {
        const clients = createPluginIssueWorkspaceClients(issueExample === 'Empty' ? [] : undefined);
        if (issueExample === 'Load error') {
            clients.client.failNext({ok:false, error:'Plugin issues could not be loaded. Retry after checking local storage.'});
        }
        return clients;
    }, [issueExample]);
    const [reviewIssue] = useState(() => decimalReviewIssue());
    const [reviewController] = useState(() => {
        const controller = createPluginIssueVerificationController({
            workspace: createMemoryIssueWorkspace(DECIMAL_REVIEW_FILES),
            store: createMemoryVerificationStore(),
            files: DECIMAL_REVIEW_FILES,
        });
        controller.open({
            issue: reviewIssue,
            proposal: DECIMAL_REVIEW_PROPOSAL,
            checks: DECIMAL_REVIEW_CHECKS,
            criteria: DECIMAL_REVIEW_CRITERIA,
            attemptId: reviewIssue.attempts[0].id,
        });
        return controller;
    });
    const [reviewSession, setReviewSession] = useState(() => reviewController.snapshot());
    const [capture, setCapture] = useState({title: 'History panel overlaps the keypad', observed: 'The history drawer covers the equals key.', expected: 'History stays beside the keypad.', priority: 'normal', paths: 'src/history.js', source: 'preview'});
    useEffect(() => {
        const media = matchMedia('(prefers-color-scheme: dark)');
        const sync = () => setDark(media.matches);
        media.addEventListener('change', sync);
        return () => media.removeEventListener('change', sync);
    }, []);
    useEffect(() => {
        if (!running) return;
        const timer = setInterval(() => setElapsed(value => value + 1000), 1000);
        return () => clearInterval(timer);
    }, [running]);
    const dark = mode === 'System' ? osDark : mode === 'Dark';
    const themeProps = {className:theme.theme + (dark ? ' bp6-dark' : ''), 'data-bp-color-scheme':dark ? 'dark' : 'light'};
    return <div {...themeProps} id="surface">
        <div className="sheet">
            <header className="topline">
                <div><span className="brand">FDO &nbsp; / &nbsp; DESIGN SYSTEM</span>
                    <h1>Component gallery</h1></div>
                <FdoSegmentedControl label="Appearance" items={['System','Light','Dark']} value={mode} onChange={setMode}/>
            </header>
            <p className="intro">AI Coding Assistant · Interactive examples using local sample data. No files or settings are changed.</p>
            <div className="specimens">
                <section className="sample wide">
                    <FdoSectionHeader title="Section navigation" meta="FdoSectionNav"/>
                    <FdoSectionNav label="Task sections" value={section} onChange={setSection}
                        items={['Conversation', 'New task', 'Agent execution', 'Review', 'Checks', 'Context', 'Activity'].map(label => ({label}))}
                        utilities={[{label:'Memory & Knowledge', icon:'learning'}, {label:'Agent settings', icon:'cog'}]}/>
                    <p aria-live="polite">Selected section · {section}</p>
                </section>
                <section className="sample wide">
                    <FdoSectionHeader title="Live activity" meta="FdoActivityTimer · FdoTaskStatus"/>
                    <div className="stack">
                        <FdoTaskStatus status={running ? 'Running' : 'Stopped'} icon={running ? 'refresh' : 'stop'}/>
                        <Popover usePortal={false} placement="bottom-start" popupKind="dialog"
                            targetProps={{onKeyDown:undefined}} content={<div role="dialog" aria-label="Live activity" className="log">
                                <FdoSectionHeader title="Live activity"/>
                                <p>Read costs.ts and costs.test.ts</p><FdoProgress label="Files checked" value={2} max={3} active={running}/>
                                <p>{running ? 'Checking the monthly report…' : 'Checks stopped'}</p>
                            </div>}>
                            <FdoActivityTimer elapsedMs={elapsed}/>
                        </Popover>
                        <FdoIconButton icon={running ? 'stop' : 'play'} variant={running ? 'danger' : 'primary'}
                            label={running ? 'Stop' : 'Resume'} onClick={() => setRunning(!running)}/>
                        <FdoTaskStatus status="Approval needed" icon="help"/>
                        <FdoTaskStatus status="Completed" icon="tick-circle"/>
                        <FdoTaskStatus status="Repair needed" icon="wrench"/>
                        <FdoTaskStatus status="Failed" icon="error"/>
                    </div>
                </section>
                <section className="sample"><FdoSectionHeader title="Conversation"/>
                    <FdoQuestionAnswer question="How should we handle a zero cost?" answer="Keep the service in the report."/>
                    <FdoMarkdown content="The current filter drops **free services**. Keep every row with a defined `amount`."/>
                    <FdoCodeBlock language="typescript" code="return rows.filter(row => row.amount != null);"/>
                    <FdoDisclosure summary="Changed files" variant="compact" expanded={open} onExpandedChange={setOpen}>
                        <p>costs.ts · costs.test.ts</p>
                    </FdoDisclosure>
                </section>
                <section className="sample"><FdoSectionHeader title="Task setup"/>
                    <FdoField label="Task description" source="Task override" error={!goal.trim() && 'Enter a task description.'}>
                        <input value={goal} onChange={e => setGoal(e.target.value)}/>
                    </FdoField><Options/>
                </section>
                <section className="sample"><FdoSectionHeader title="Review a change"/>
                    <FdoApprovalPanel label="File approval" scope="Only costs.ts and its regression test are in scope."
                        primary={<FdoButton primary disabled={!!review} onClick={()=>setReview('Approved in this example')}>Approve example</FdoButton>}
                        actions={<FdoButton onClick={()=>setReview('')}>Reset</FdoButton>}>
                        <FdoVerificationSummary report={{checks:[
                            {id:'types',label:'TypeScript',status:'passed'},
                            {id:'tests',label:'Regression test',status:'passed'},
                            {id:'deployment',label:'Deployment',status:'not-run',detail:'No deployment requested.'},
                        ]}}/>
                        {review && <FdoNotification intent="success">{review}</FdoNotification>}
                    </FdoApprovalPanel>
                </section>
                <section className="sample wide">
                    <FdoSectionHeader title="Notifications"/>
                    <div data-testid="notification-examples">
                        <Callout intent="warning" title="Review the plugin guide">Check the SDK update before resuming the repair.</Callout>
                        <FdoNotification intent="warning">The assistant destination changed. Review the new destination before confirming.</FdoNotification>
                        <FdoNotification intent="danger">The repair could not be saved. Check available storage before resuming.</FdoNotification>
                        <FdoNotification intent="success">All required checks passed.</FdoNotification>
                        <FdoNotification intent="primary">The proposed changes are ready for review.</FdoNotification>
                    </div>
                </section>
                <section className="sample wide">
                    <FdoSectionHeader title="Request guidance" meta="FdoGuidance"/>
                    <div data-testid="guidance-examples">
                        {['primary','success'].map(intent=><FdoGuidance key={intent} intent={intent} icon="predictive-analysis"
                            title={intent==='primary'?'Smart Mode preview':'Smart Mode follow-up'}
                            items={[
                                ['Likely behavior',intent==='primary'?'Diagnose and fix code':'Explain existing behavior'],
                                ['Selection','No selection is required. Smart Mode starts from the plugin workspace.'],
                                ['Expected result',intent==='primary'?'Review the proposed changes before applying them.':'A read-only answer with no file changes.'],
                            ]}/>)}
                    </div>
                </section>
                <section className="sample wide">
                    <FdoSectionHeader title="Issues workspace" meta="Plugin Factory"/>
                    <FdoSegmentedControl label="Issue examples" value={issueExample}
                        items={['Populated','Empty','Load error']} onChange={setIssueExample}/>
                    <div className="issuesGallery">
                        <PluginIssuesWorkspace key={issueExample} workspace="gallery-rose" pluginName="Rose Calculator"
                            client={issueClients.client} evidenceClient={issueClients.evidenceClient}
                            persist={false} layout="auto"/>
                    </div>
                </section>
                <section className="sample wide">
                    <FdoSectionHeader title="Issue review" meta="Plugin Factory"/>
                    <PluginIssueReview issue={reviewIssue} session={reviewSession} controller={reviewController}
                        attempt={reviewIssue.attempts[0]}
                        onChanged={() => setReviewSession(reviewController.snapshot())}/>
                </section>
                <section className="sample wide">
                    <FdoSectionHeader title="Capture issue" meta="Plugin Factory"/>
                    <PluginIssueCaptureForm pluginName="Rose Calculator" sourceLabel="Preview"
                        draft={capture} files={['/src/history.js', '/src/keypad.js', '/tests/keypad.test.js', '/src/keys.js']}
                        evidence={[{id: 'preview-1', kind: 'diagnostic', excerpt: 'history drawer covers equals', redact: true, snapshot: true}]}
                        onChange={fields => setCapture(previous => ({...previous, ...fields}))}
                        onSubmit={() => {}} onCancel={() => {}} onInspect={() => {}} onRedact={() => {}} onRemove={() => {}}/>
                </section>
                <MenuSample dark={dark}/>
                <section className="sample wide" aria-label="Adaptive recovery">
                    <FdoSectionHeader title="Adaptive recovery" meta="Conversation and execution"/>
                    <RepairExample/>
                    <RecoveryPermissions rows={[{retry:true},{mode:'reviewer'},{retry:false}]} scope={2}/>
                    <LearningExample/>
                </section>
                <section className="sample"><FdoSectionHeader title="Knowledge and controls"/>
                    <div className="stack">
                        <FdoMetric label="Checked repairs" value={18} tone="knowledge" detail="Last four weeks"/>
                        <FdoMetric label="Conflicts" value={0}/>
                    </div>
                    <FdoActionBar label="Action states" primary={<FdoButton loading>Checking…</FdoButton>}>
                        <FdoButton disabled>Disabled</FdoButton>
                        <FdoButton variant="danger" disabled={!goal} onClick={()=>setGoal('')}>Clear goal</FdoButton>
                    </FdoActionBar>
                </section>
                <EmptySamples/>
            </div>
        </div>
    </div>;
}
const sampleIcons = {'file_js.svg': jsIcon, 'file_test.svg': testIcon, 'file_tsx.svg': componentIcon};
createRoot(document.getElementById('gallery')).render(
    <FileIconSource.Provider value={name => sampleIcons[name]}><Gallery/></FileIconSource.Provider>
);
