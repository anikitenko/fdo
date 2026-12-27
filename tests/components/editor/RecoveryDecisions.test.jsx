import React from 'react';
import {fireEvent, render, screen, within} from '@testing-library/react';
import {RepairExecution} from '../../../src/components/editor/RepairActivity';
import {RepairChecks} from '../../../src/components/editor/RepairChecks';

test('Review separates the saved draft, recovery choices and the unpriced request allowance',()=>{
    const report={phase:'blocked',round:2,baseline:'failing',gates:[],reason:'repeat',
        balance:{requests:2,remainingRequests:4,tokens:3000,remainingTokens:5000,elapsed:1000,remainingMs:4000,
            unpriced:2,remainingUsd:null},
        decisions:[{round:2,checkpoint:1,action:'stop',cause:'cycle',remaining:2,broken:1}],
        admissions:[{kind:'transport',input:111,output:500,number:2,cost:null,ms:1000,verifyMs:250,needed:1}]};
    render(<RepairChecks report={report}/>);
    const toggle=screen.getByRole('button',{name:'Recovery decisions'});
    expect(toggle).toHaveAttribute('aria-expanded','false');
    fireEvent.click(toggle);
    expect(screen.getByText('Best saved draft · Attempt 1')).toBeVisible();
    expect(screen.getByText('The same checks still fail.')).toBeVisible();
    expect(screen.getByText('Price unknown')).toBeVisible();
    expect(screen.getByText('4 left')).toBeVisible();
    fireEvent.click(screen.getByRole('button',{name:'Request estimates'}));
    expect(screen.getByText('Request 2 · Transport retry')).toBeVisible();
    expect(screen.getByText(/111 input bytes/)).toBeVisible();
});

test.each([
    ['skipped','absent',/Check the expected behavior manually/],
    ['inconclusive','runtime',/could not run in isolation/],
    ['blocked','suite',/protected suite must pass/],
    ['stale','changed',/reference cases changed/],
])('independent evidence gives a specific next step for %s', (status,reason,copy)=>{
    const report={phase:'blocked',round:1,baseline:'failing',gates:[],
        independent:{status,reason,criteria:[]}};
    render(<RepairChecks report={report}/>);
    expect(screen.getByRole('button',{name:'Independent checks · '+status})).toHaveAttribute('aria-expanded','true');
    expect(screen.getByText(copy)).toBeVisible();
});

test('a disagreement expands the read-only receipt, with costs and a way to clarify',()=>{
    const report={phase:'paused',round:2,baseline:'failing',gates:[],reason:'diagnosis',
        diagnosis:{round:2,status:'disagreement',calls:[
            {role:'Primary',provider:'openrouter',model:'openrouter/free',returned:'route-a',request:3,cost:null},
            {role:'Reviewer',provider:'ollama',model:'local',request:4,cost:0}],
        observations:[{key:'E1',id:'11223344:8',stage:'tests',outcome:'failed'}]}};
    render(<RepairExecution report={report} run={{noProposal:true,issueNumber:1}}/>);
    expect(screen.getByRole('button',{name:'Targeted diagnosis'})).toHaveAttribute('aria-expanded','true');
    expect(screen.getByText('Attempt 2 · Read-only')).toBeVisible();
    expect(screen.getByText('The assistants disagreed. Clarify the expected behavior before another attempt.')).toBeVisible();
    expect(screen.getByText(/Return to issue #1 and choose Start fresh brief/)).toBeVisible();
    expect(screen.queryByText(/Request changes/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button',{name:/apply|resume|open review|review changes/i})).not.toBeInTheDocument();
    const receipt=screen.getByRole('list',{name:'Diagnostic requests'});
    const rows=within(receipt).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Primary · openrouter · openrouter/free');
    expect(rows[0]).toHaveTextContent('Responding model · route-a');
    expect(rows[0]).toHaveTextContent('Request 3 · Price unknown');
    expect(rows[1]).toHaveTextContent('Reviewer · ollama · local');
    expect(rows[1]).toHaveTextContent('Request 4 · $0.00');
    fireEvent.click(screen.getByRole('button',{name:'Cited observations'}));
    expect(screen.getByText(/E1 · tests · failed/)).toBeVisible();
});

test('decision history distinguishes checkpoint losses from unconfirmed hypotheses and private gates',()=>{
    const report={phase:'blocked',round:2,baseline:'failing',gates:[],decisions:[
        {round:1,action:'change',cause:'cycle',remaining:3,broken:0,behavior:{technique:'filtering',repeated:true,
            lost:1,unresolved:2,gained:0,probes:2,replayed:true}},
        {round:1,action:'stop',cause:'rejected',remaining:3,broken:0,behavior:{technique:'filtering',repeated:true,
            lost:1,unresolved:2,gained:0,probes:2,replayed:true}},
        {round:2,action:'stop',cause:'stalled',remaining:0,broken:0,behavior:{technique:'unknown',
            lost:0,unresolved:0,gained:3,independentOnly:true}}]};
    render(<RepairChecks report={report}/>);
    fireEvent.click(screen.getByRole('button',{name:'Recovery decisions'}));
    const list=screen.getByRole('list',{name:'Repair decisions'});
    expect(list).toHaveTextContent('1 lost · 2 unresolved');
    expect(list).toHaveTextContent('Observed filtering again with the same failures. Cause unconfirmed.');
    expect(screen.getAllByText(/2 additional diagnostic examples/)).toHaveLength(1);
    expect(list).toHaveTextContent('This draft cannot be applied.');
});

test('a learned correction shows the default, measured uncertainty, price and evidence inside Review',()=>{
    const ranking={version:1,selected:'change',baseline:'correct',alternative:'correct',reason:'verified',
        estimate:null,attribution:'unknown',comparisons:[{action:'change',successes:6,tasks:6,families:6,
            regressions:0,score:0.67,matched:0,lower:0.609,upper:1,requests:1,elapsed:1200,cost:0.01,refs:['0123456789ab']}]};
    render(<RepairChecks report={{phase:'ready',round:2,baseline:'failing',gates:[],decisions:[
        {round:1,action:'change',cause:'stalled',remaining:1,broken:0,ranking}]}}/>);
    fireEvent.click(screen.getByRole('button',{name:'Validated proposal · ready for review'}));
    fireEvent.click(screen.getByRole('button',{name:'Recovery decisions'}));
    fireEvent.click(screen.getByRole('button',{name:'Verified strategy'}));
    expect(screen.getByText('Default · Focused correction')).toBeVisible();
    expect(screen.getByText(/Responding model · unknown/)).toBeVisible();
    expect(screen.getByText(/Change approach · Price unknown/)).toBeVisible();
    expect(screen.getByText(/6 of 6 issues verified/)).toBeVisible();
    expect(screen.getByText(/Completion range 60–100%/)).toBeVisible();
    expect(screen.getByText(/Evidence · 0123456789ab/)).toBeVisible();
});

test.each([
    ['matched','failed',/resembles the reviewed technique/,/Current checks found a failure/],
    ['different','passed',/uses a different technique/,/passed the current tests/],
    ['unknown','unverified',/could not recognize/,/Verification is incomplete/],
])('Review keeps technique %s separate from checks %s',(technique,checks,description,outcome)=>{
    const ready=checks==='passed';
    render(<RepairChecks report={{phase:ready?'ready':'blocked',round:1,baseline:'failing',
        gates:[],application:{technique,checks}}}/>);
    if(ready)fireEvent.click(screen.getByRole('button',{name:'Validated proposal · ready for review'}));
    const toggle=screen.getByRole('button',{name:'Reviewed knowledge'});
    expect(toggle).toHaveAttribute('aria-expanded','false');
    fireEvent.click(toggle);
    expect(screen.getByText(description)).toBeVisible();
    expect(screen.getByText(outcome)).toBeVisible();
});
