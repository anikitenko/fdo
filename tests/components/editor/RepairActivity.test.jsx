import React from 'react';
import {fireEvent,render,screen,within} from '@testing-library/react';
import {RepairActivity,RepairExecution} from '../../../src/components/editor/RepairActivity';
import {RecoveryPermissions} from '../../../src/components/editor/AssistantSettings';
import {IssueEvidence} from '../../../src/components/editor/PluginIssueLearning';
import {measuredRecoveries} from '../../../src/components/editor/RecoveryAnalytics';

const run={status:'running',issueNumber:5,dispatchStartedAt:Date.now(),progress:'Preparing a repair'};
const title='Restore the correct decimal result';
const decision=(round,action,passed)=>({round,action,remaining:4-passed,broken:0,checkpoint:1,
    cause:action==='review'?'passed':'progress',observation:{passed,total:4,model:'local-coder',omitted:2}});
const report={phase:'ready',baseline:'failing',round:2,gates:[['tests','passed']],
    decisions:[decision(1,'correct',2),decision(2,'review',4)]};
const one={id:'a',number:5,status:'completed',startedAt:12345,report};
const two={...one,id:'b',number:6,report:{...report,phase:'blocked',decisions:[
    decision(1,'change',3),{...decision(2,'stop',1),broken:2}]}};

test('one live region evolves in place, while time and controls stay outside announcements',()=>{
    const onPause=jest.fn(), onStop=jest.fn(),onExecution=jest.fn();
    const props={title,run,running:true,onPause,onStop,onExecution};
    const {rerender}=render(<RepairActivity {...props}/>);
    const status=screen.getByRole('status');
    expect(status).toHaveTextContent('Workspace unchanged');
    expect(status).not.toHaveTextContent(/%|passing|elapsed/);
    expect(status.querySelector('time')).toBeNull();
    rerender(<RepairActivity {...props} report={{...report,phase:'recover',decisions:[decision(1,'change',2)]}}/>);
    expect(screen.getByRole('status')).toBe(status);
    expect(status).toHaveTextContent('Trying a different approach');
    expect(status).toHaveTextContent('2 of 4 tests passing');
    for (const [name,callback] of [['Pause',onPause],['Stop',onStop],['View execution',onExecution]]) {
        fireEvent.click(screen.getByRole('button',{name}));
        expect(callback).toHaveBeenCalledTimes(1);
    }
    rerender(<RepairActivity {...props} report={report} running={false} applied/>);
    expect(status).toHaveTextContent('Applied · verification pending');
    expect(status).not.toHaveTextContent('ready for review');
    rerender(<RepairActivity {...props} report={report} running={false} closed/>);
    expect(status).toHaveTextContent('Repair complete');
    expect(status).toHaveTextContent('Verified and closed');
    expect(screen.queryByRole('button',{name:'Pause'})).toBeNull();
    rerender(<RepairActivity {...props} report={report} running={false} applied historical/>);
    expect(status).toHaveTextContent('previous verification is historical');
});

test('execution explains recovery constraints and retains the measured draft on rollback',()=>{
    const rejected={...two.report,reason:'checks',rolledBack:true};
    rejected.decisions[1].observation.discarded=true;
    render(<RepairExecution title={title} report={rejected} run={{...run,status:'needs_review',repairPolicy:[{retry:false}]}}/>);
    expect(screen.getByText(/Retry permission was not granted/)).toBeVisible();
    const history=within(screen.getByRole('list',{name:'Repair decisions'}));
    expect(history.getByText(/Discarded draft/)).toBeVisible();
    expect(history.getAllByText(/Responding model · local-coder/)).toHaveLength(2);
    expect(history.getAllByText(/Context items kept out · 2/)).toHaveLength(2);
    expect(screen.getByText('Best saved draft · Attempt 1')).toBeVisible();
    expect(screen.queryByRole('button',{name:/Apply/})).toBeNull();
});

test('effective permissions distinguish inherited sources, required gates and spending authority',()=>{
    const rows=[{retry:true,checks:true},{mode:'reviewer',localOnly:true},{retry:false}];
    const open=jest.fn();
    render(<RecoveryPermissions rows={rows} scope={1} openCollaboration={open}/>);
    const policies=screen.getByRole('region',{name:'Repair & recovery'});
    expect(policies).toHaveTextContent(/Task override · overrides this level/);
    expect(policies).toHaveTextContent('Global default');
    expect(policies).toHaveTextContent(/Local models onlyWorkspace override/);
    expect(policies).toHaveTextContent(/spending needs a new approval/);
    fireEvent.click(screen.getByRole('button',{name:'Review collaboration'}));
    expect(open).toHaveBeenCalledTimes(1);
});

test('analytics counts a retry once and ignores unavailable, stopped and incomparable attempts',()=>{
    const go=jest.fn();
    const read=()=>[one,two,one,{...one,id:'c',status:'stopped'},{...one,id:'e',report:{phase:'ready'}},
        {...one,id:'d',report:{...report,decisions:[decision(1,'change',3),{...decision(2,'review',4),observation:{passed:8,total:8}}]}}];
    const view={counts:{issues:6,attempts:6,failed:1,stopped:1,verified:1,recurring:0,reopened:0},
        lessons:[{attempt:'a',entryId:'entry',engineering:{}}],attempts:[one,two]};
    expect(measuredRecoveries(view.attempts,read)).toHaveLength(2);
    const {rerender}=render(<IssueEvidence view={view} read={read} analytics go={go}/>);
    const analytics=screen.getByRole('region',{name:'Recovery outcomes'});
    expect(analytics).toHaveTextContent('50%');
    expect(analytics).toHaveTextContent('1 of 2 repairs');
    expect(analytics).toHaveTextContent('Savings unavailable');
    fireEvent.click(screen.getByRole('button',{name:'Strategy outcomes and definitions'}));
    expect(screen.getByText(/0 of 1 reached review · 1 regressed/)).toBeVisible();
    fireEvent.click(screen.getByRole('button',{name:'Recovery evidence · 2'}));
    fireEvent.click(screen.getByRole('button',{name:'Inspect or withdraw lesson'}));
    expect(go).toHaveBeenCalledWith('inbox','entry');
    rerender(<IssueEvidence go={go} target="entry"/>);
    rerender(<IssueEvidence go={go} target="entry" view={{...view,lessons:[{entryId:'entry',attempt:'a',number:5,checks:{}}]}}/>);
    const trigger=screen.getByRole('button',{name:/Issue #5/});
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAttribute('aria-expanded','true');
    rerender(<IssueEvidence view={{reason:'Repair learning is off'}} analytics go={go}/>);
    expect(screen.queryByText('50%')).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'Open workspace memory'}));
    expect(go).toHaveBeenCalledWith('memory');
});

test('a paused staged response is distinct from an earlier discarded draft',()=>{
    const progress='Repair paused. Draft saved for validation on Resume.';
    const onResume=jest.fn();
    const staged={...report,phase:'paused',reason:'intentional',stagedRevision:'draft-2',rolledBack:true,
        rejected:{candidate:'old'},decisions:[{...decision(1,'correct',3),observation:{passed:3,total:4,discarded:true}}]};
    render(<RepairActivity run={{...run,status:'paused',pauseRequested:true,progress}} report={staged} onResume={onResume}/>);
    const status=screen.getByRole('status');
    expect(status).toHaveTextContent(progress);
    expect(status).toHaveTextContent('Attempt 1 · 3 of 4 tests passing · discarded draft');
    expect(status).not.toHaveTextContent('no safe draft');
    fireEvent.click(screen.getByRole('button',{name:'Resume'}));
    expect(onResume).toHaveBeenCalledTimes(1);
});

test('measured Pause exposes only an eligible Resume and announces the stop when focus leaves it',()=>{
    const measured={phase:'paused',reason:'intentional',pendingCorrection:'revision',
        decisions:[{round:1,action:'correct',observation:{passed:13,total:16}}]};
    const paused={...run,status:'paused',progress:'Repair paused',pauseRequested:true};
    const props={title,report:measured,onReview:jest.fn(),onExecution:jest.fn()};
    const {rerender}=render(<RepairActivity {...props} run={paused}/>);
    expect(screen.queryByRole('button',{name:/Review changes|Apply/})).toBeNull();
    rerender(<RepairActivity {...props} run={paused} onResume={jest.fn()}/>);
    const status=screen.getByRole('status');
    expect(status).toHaveAccessibleName(/13 of 16 tests passing.*Workspace unchanged/);
    screen.getByRole('button',{name:'Resume'}).focus();
    rerender(<RepairActivity {...props} running run={run} onPause={jest.fn()} onStop={jest.fn()}/>);
    expect(status).toHaveFocus();
    rerender(<RepairActivity {...props} run={{...paused,status:'failed',noProposal:true,progress:'Correction stopped',
        error:{explanation:'Retry permission is no longer available.',nextStep:'Start a fresh brief to continue.'}}}/>);
    expect(status).toHaveFocus();
    expect(status).toHaveTextContent('Correction stopped');
    expect(screen.getByText(/Start a fresh brief/)).toBeVisible();
    expect(screen.queryByRole('button',{name:/Resume|Review changes|Apply/})).toBeNull();
});
