import React from 'react';
import {act,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import CodingMemory from '../../../src/components/editor/CodingMemory';
import {IssueLearningStatus} from '../../../src/components/editor/PluginIssueLearning';

const original = window.electron;
const repair = id => ({id,history:[{revision:2,updated:100,status:'curated',text:'Declare a feature',outcome:{
    before:'source',candidate:'workaround',checked:true,applied:true,initial:1,remaining:0,claim:'local source pass',
    checks:{publishing:'passed',tests:'not-run'},sdk:'sdk-digest',host:'1.0.7',policy:'policy-digest',
    evolution:{sdkVersion:'1.17.0'},dependencies:{version:2,complete:true,skills:['skill-digest']},
    symptoms:['MISSING_FEATURE'],resolved:[],alternatives:[],
}}]});
const first = repair('repair-a');
const props = {expanded:true, workspace:'Private',getFiles:()=>[{path:'/index.ts',content:'a'}],
    guidance:{assistantId:'a',repairPolicy:['initial'],getFiles:()=>[]}};
const button = name=>screen.getByRole('button',{name});
const click = name=>fireEvent.click(button(name));
let view, projection, memory, invalidate, changed;
beforeEach(()=>{
    view = {enabled:true,capture:'on',token:'current',entries:[first],count:3,limits:{entries:32,sources:64}};
    projection = {inspection:'stamp',token:'current',threshold:3,sharing:false,candidates:[],
        evaluations:[{id:first.id,revision:2,revalidation:'historical',reason:'retained observation only'}]};
    memory = jest.fn(async cmd=>cmd.op==='read'?view:cmd.op==='memoryEvolution'?projection:{error:'Unexpected command'});
    window.electron = {aiCodingAgent:{memory,onMemoryInspectionInvalidated:fn=>{invalidate=fn;},onMemoryChanged:fn=>{changed=fn;}}};
});
afterEach(()=>{window.electron=original;});

test('the workspace overview counts exact retained revisions separately from capacity, decisions and snoozed families',async()=>{
    view.entries.push(repair('repair-b'),{id:'note',history:[{revision:1,text:'note'}]});
    projection.evaluations.push({id:'repair-b',revision:1,revalidation:'confirmed'});
    projection.candidates=[{included:true},{included:false},{included:true,dismissed:true},{included:true,snoozeUntil:Date.now()+60000}];
    render(<CodingMemory {...props}/>);
    expect(await screen.findByText('3 retained entries')).toBeVisible();
    expect(screen.getByText(/3 of 32 slots/)).toBeVisible();
    expect(screen.getByText(/Matching conditions · 1 of 2 repairs/)).toBeVisible();
    expect(screen.getByText(/Needs review · 1 of 2/)).toBeVisible();
    expect(screen.getByText(/1 of 2 active families/)).toBeVisible();
    expect(screen.getByRole('button',{name:'Overview'})).toHaveAttribute('aria-current','page');
    button('Inspect repairs').focus();
    click('Inspect repairs');
    expect(screen.getByRole('main')).toHaveFocus();
    const menu = await screen.findByLabelText('Show');
    fireEvent.change(menu,{target:{value:'attention'}});
    expect(screen.getByRole('status')).toHaveTextContent('1 of 2 retained repairs');
    expect(screen.getByText(/repair-b v2/)).toBeVisible();
    expect(screen.queryByText(/repair-a v2/)).toBeNull();
    expect(screen.queryByText('Current check')).toBeNull();
    expect(memory.mock.calls.map(([c])=>c.op)).toEqual(['read','memoryEvolution','memoryEvolution']);
});

test.each([
    ['historical','Matching history'],['confirmed','Current check'],['required','Needs revalidation'],
    ['contradicted','Contradicted'],['superseded','Superseded'],['withdrawn','Withheld'],
    ['expired','Expired'],['unresolved','Unresolved'],['future','Unavailable'],
])('repair evidence presents %s separately from its recorded checks', async (revalidation,label)=>{
    Object.assign(projection.evaluations[0],{revalidation,reason:'Synthetic explanation'});
    render(<CodingMemory {...props} startPage="evidence"/>);
    await screen.findByText('Synthetic explanation');
    expect(screen.getByText(label,{selector:'span'})).toBeVisible();
    click('Inspect evidence');
    const detail = within(screen.getByRole('region',{name:'Repair evidence'}));
    expect(detail.getByText(/Synthetic explanation/)).toBeVisible();
    expect(detail.getByText(/1.0.7 · SDK 1.17.0/)).toBeVisible();
    expect(detail.getByText('skill-digest')).not.toBeVisible();
    click('Check history');
    for (const value of ['policy-digest','sdk-digest','skill-digest','publishing passed · tests not-run'])
        expect(detail.getByText(value)).toBeVisible();
    expect(memory.mock.calls.map(([c])=>c.op)).toEqual(['read','memoryEvolution']);
    click('Inspect source');
    expect(screen.getByRole('button',{name:'Forget'})).toBeVisible();
    expect(button('Disable entry')).toBeVisible();
    expect(memory).toHaveBeenCalledTimes(2);
});

test('an older retirement stays historical until the host identifies the exact measured revision',async()=>{
    view.entries=[{...first,release:{status:'retired',targetVersion:'affected',repository:'synthetic',issue:1}}];
    const release={id:first.id,phase:'retired',revision:1};
    projection.releaseChecks=[release];
    render(<CodingMemory {...props} startPage="evidence"/>);
    await screen.findByText('Withheld',{selector:'span'});
    click('Inspect evidence');
    expect(screen.getByText('Release history · retired')).toBeVisible();
    expect(screen.queryByText('Workaround retired')).toBeNull();
    expect(screen.queryByText('View release check')).toBeNull();
    projection.releaseChecks=[{...release,revision:2}];
    click('Reload memory');
    expect(await screen.findByText('Workaround retired',{selector:'span'})).toBeVisible();
    expect(memory.mock.calls.map(([c])=>c.op)).toEqual(['read','memoryEvolution','read','memoryEvolution']);
});

test.each(['assistant','policy','file'])('a transient %s change retires a displayed inspection even after restoration', async kind=>{
    const next = {...props,guidance:{...props.guidance}};
    if (kind==='assistant') next.guidance.assistantId='b';
    if (kind==='policy') next.guidance.repairPolicy=['new'];
    if (kind==='file') next.getFiles=()=>[{path:'/index.ts',content:'b'}];
    const ui = render(<CodingMemory {...props}/>);
    await screen.findByText('Local inspection');
    ui.rerender(<CodingMemory {...next}/>);
    ui.rerender(<CodingMemory {...props}/>);
    expect(screen.getByRole('alert')).toHaveTextContent('Evidence changed');
    expect(screen.queryByText('Local inspection')).toBeNull();
    expect(memory).toHaveBeenCalledTimes(2);
    click('Reload memory');
    expect(await screen.findByText('Local inspection')).toBeVisible();
});

test('a held peer response never replaces a retirement or a newer memory snapshot',async()=>{
    const held=Promise.withResolvers();
    memory.mockResolvedValueOnce(view).mockReturnValueOnce(held.promise);
    render(<CodingMemory {...props}/>);
    await screen.findByText(/Inspecting local evidence/);
    act(()=>invalidate());
    expect(screen.getByRole('alert')).toHaveTextContent('Evidence changed');
    click('Reload memory');
    await screen.findByText('Local inspection');
    act(()=>changed());
    await act(async()=>held.resolve(projection));
    expect(screen.queryByText('Local inspection')).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent('Memory changed');
    expect(memory.mock.calls.map(([c])=>c.op)).toEqual(['read','memoryEvolution','read','memoryEvolution']);
});

test('a reload immediately removes previous success and a failed read leaves no stale inspection',async()=>{
    render(<CodingMemory {...props}/>);
    await screen.findByText('Local inspection');
    const held=Promise.withResolvers();
    memory.mockReturnValueOnce(held.promise);
    click('Reload memory');
    expect(screen.queryByText('Local inspection')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('Opening workspace memory');
    await act(async()=>held.reject(new Error('offline')));
    expect(screen.getByRole('alert')).toHaveTextContent('Reload memory');
    expect(screen.queryByText('Local inspection')).toBeNull();
});

test.each([false,true])('disabled memory or capture offers local controls without inspection or opt-in (enabled %s)',async enabled=>{
    Object.assign(view,{enabled,capture:null,entries:[],count:0});
    render(<CodingMemory {...props}/>);
    await screen.findByText(enabled?'Repair learning is off':'Workspace memory is off');
    click('Open workspace memory');
    expect(screen.getByLabelText('Enable memory for this workspace').checked).toBe(enabled);
    expect(memory.mock.calls.map(([c])=>c.op)).toEqual(['read']);
});

test('an assignment policy change hides a previous issue receipt throughout the replacement read',async()=>{
    const issue={id:'issue',attempts:[{id:'attempt'}]};
    const agent=window.electron.aiCodingAgent;
    const held=Promise.withResolvers();
    agent.pluginIssues=jest.fn();
    memory.mockResolvedValueOnce({capture:true}).mockResolvedValueOnce({lessons:[
        {issueId:issue.id,attempt:'attempt',verified:true}
    ]}).mockResolvedValueOnce({capture:true}).mockReturnValueOnce(held.promise);
    const panel=policy=><IssueLearningStatus issue={issue} getFiles={props.getFiles} repairPolicy={[policy]}/>;
    const ui=render(panel('initial'));
    await screen.findByText(/Verified repair/);
    ui.rerender(panel('updated'));
    await waitFor(()=>expect(memory).toHaveBeenCalledTimes(4));
    expect(screen.queryByText(/Verified repair/)).toBeNull();
    await act(async()=>held.resolve({reason:'Review unavailable'}));
    expect(screen.getByRole('status')).toHaveTextContent('Review unavailable');
});

test('presentation never promotes an old strategy or context match over a release hold',async()=>{
    const {mapNodes}=require('../../../src/components/editor/utils/assistantKnowledge');
    const lesson={...first,release:{status:'retired'},strategy:{technique:'feature',status:'reviewed',revision:1}};
    const nodes=mapNodes(lesson,null,{library:{outgoing:[{id:first.id,audience:'team',text:'old approval'}]}},
        {checks:[{id:first.id,revision:2,status:'verified',reason:'old approval'}]});
    expect(nodes[3].title).toBe('Reuse paused');
    expect(nodes[4]).toMatchObject({page:'evidence',kind:'Release review'});
    expect(JSON.stringify(nodes)).not.toContain('old approval');
});

test('a changed file without a parent render blocks an already enabled decision at click time',async()=>{
    const files=props.getFiles();
    render(<CodingMemory {...props} getFiles={()=>files} startPage="opportunities"/>);
    fireEvent.click(await screen.findByLabelText('Allow local report export'));
    expect(button('Save settings')).toBeEnabled();
    files[0].content='b';
    click('Save settings');
    expect(screen.getByRole('alert')).toHaveTextContent('Evidence changed');
    expect(memory.mock.calls.map(([c])=>c.op)).toEqual(['read','memoryEvolution']);
});

test('an overview never reuses a previous success for a different host token',async()=>{
    projection.token='other';
    render(<CodingMemory {...props}/>);
    expect(await screen.findByRole('alert')).toHaveTextContent('Evidence changed');
    expect(screen.queryByText('Local inspection')).toBeNull();
    expect(memory).toHaveBeenCalledTimes(2);
});

test.each(['overview','opportunities'])('local source events retire %s without a render or peer IPC and unsubscribe on reload',async startPage=>{
    const listeners=new Set();
    const onSourceInvalidated=fn=>{listeners.add(fn); return ()=>listeners.delete(fn);};
    const ui=render(<CodingMemory {...props} startPage={startPage} guidance={{...props.guidance,onSourceInvalidated}}/>);
    const ready=startPage==='overview'?'Local inspection':'No opportunities yet';
    await screen.findByText(ready);
    expect(listeners.size).toBe(1);
    // Two local edits can restore the same text before React renders.
    act(()=>{for (const fn of listeners) { fn(); fn(); }});
    expect(screen.getByRole('alert')).toHaveTextContent('Evidence changed');
    expect(screen.queryByText(ready)).toBeNull();
    expect(listeners.size).toBe(0);
    expect(memory.mock.calls.map(([cmd])=>cmd.op)).toEqual(['read','memoryEvolution']);
    click('Reload memory');
    await screen.findByText(ready);
    expect(listeners.size).toBe(1);
    ui.unmount();
    expect(listeners.size).toBe(0);
});
