import React from 'react';
import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import CodingMemory from '../../../src/components/editor/CodingMemory';

const previous = window.electron;
const files = [{path:'/synthetic.ts', content:'let example = 1;'}];
const guidance = {assistantId:'test', repairPolicy:['policy']};
const roots = ['alpha','bravo','charlie'].map(id => ({id,revision:2}));
const opportunity = {
    id:'family', seed:'seed', operation:'window.clearTimeout', diagnostic:'DANGEROUS_RUNTIME_API',
    versions:[{key:'first',host:'1.0.7',sdkVersion:'1.17.0',model:null}],
    threshold:3, occurrences:5, roots, cases:[...roots,{id:'older',revision:1}], validations:['check'], recoveries:[],
    contrary:[{id:'success',revision:3,changed:true}], unresolved:[{id:'older',revision:1,reason:'SDK changed'}],
    severity:'unknown',cause:'unknown',included:true,
};
const report = {id:'separate-portable-id',schemaVersion:1,description:'Synthetic explanation', evidence:{reproduction:'Try a synthetic timer.'}};
let view, projection, invoke, peer, changed;
const button = name => screen.getByRole('button',{name});
const click = name => fireEvent.click(button(name));
const last = () => invoke.mock.calls.at(-1)[0];

beforeEach(() => {
    view = {enabled:true,capture:'learning',token:'token',limits:{entries:32,sources:64},entries:[]};
    projection = {inspection:'ticket',threshold:3,sharing:true,token:view.token,candidates:[opportunity],
        evaluations:roots.map(r=>({...r,revalidation:'historical'}))};
    invoke = jest.fn(async cmd=>{
        if (cmd.op === 'read') return view;
        if (cmd.op === 'memoryEvolution') return projection;
        if (cmd.op === 'improvementDraft') return {report,draft:'opaque'};
        if (cmd.op === 'improvementExport') return {cancelled:true};
        projection = {...projection,inspection:'updated'};
        changed();
        return {changed:true};
    });
    window.electron = {aiCodingAgent:{memory:invoke,onMemoryInspectionInvalidated:fn=>{peer=fn;},
        onMemoryChanged:fn=>{changed=fn;}}};
});
afterEach(()=>{window.electron=previous;});

const open = async () => {
    render(<CodingMemory expanded getFiles={()=>files} guidance={guidance} workspace="Synthetic" startPage="opportunities"/>);
    await screen.findByRole('button',{name:'Review evidence'});
    click('Review evidence');
};

test('opening the section inspects only retained records, with separate counts and evidence limits',async()=>{
    await open();
    expect(invoke.mock.calls.map(([c])=>c.op)).toEqual(['read','memoryEvolution']);
    expect(last()).toEqual({op:'memoryEvolution',files,...guidance});
    expect(screen.getByRole('group',{name:'Independent roots'})).toHaveTextContent('3');
    expect(screen.getByRole('group',{name:'Distinct checks'})).toHaveTextContent('1');
    expect(screen.getByText(/SDK changed/)).toBeVisible();
    expect(screen.getByText(/Model unknown/)).toBeVisible();
    expect(screen.getByText(/success v3/)).toBeVisible();
    expect(screen.getByText(/older v1/)).toBeVisible();
    expect(screen.queryByRole('button',{name:'Export report'})).toBeNull();
});

test('workspace settings stay explicit and bind the exact inspection even during a local notification',async()=>{
    projection.sharing = false;
    await open();
    expect(button('Prepare report')).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Minimum independent roots'),{target:{value:'65'}});
    expect(button('Save settings')).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Minimum independent roots'),{target:{value:'4'}});
    fireEvent.click(screen.getByLabelText('Allow local report export'));
    click('Save settings');
    await waitFor(()=>expect(invoke).toHaveBeenCalledWith({op:'improvementSettings',files,...guidance,
        token:view.token,inspection:'ticket',threshold:4,sharing:true}));
    await screen.findByRole('button',{name:'Review evidence'});
    expect(last().op).toEqual('memoryEvolution');
});

test('only a reviewed structural relative can be linked, never an unrelated spelling match',async()=>{
    projection.candidates.push({...opportunity,id:'related',versions:[{key:'second',host:'1.0.6'}]},
        {...opportunity,id:'unrelated',seed:'different'});
    render(<CodingMemory expanded getFiles={()=>files} guidance={guidance} startPage="opportunities"/>);
    fireEvent.click((await screen.findAllByRole('button',{name:'Review evidence'}))[0]);
    click('Compare versions');
    const other=screen.getByLabelText('Matching variant');
    expect(screen.getByText(/Family related/)).toBeVisible();
    expect(Array.from(other.options,o=>o.value)).toEqual(['','related']);
    fireEvent.change(other,{target:{value:'related'}});
    click('Review as equivalent');
    await waitFor(()=>expect(invoke).toHaveBeenCalledWith({op:'improvementReview',id:'family',action:'equivalent',
        other:'related',files,...guidance,token:view.token,inspection:'ticket'}));
});

test('an eligible single case can be selected manually, edits retire approval and export cancellation retains the draft',async()=>{
    projection.candidates = [{...opportunity,roots:roots.slice(0,1),included:false}];
    await open();
    expect(screen.queryByRole('button',{name:'Prepare report'})).toBeNull();
    const single=screen.getByLabelText('Single case');
    expect(Array.from(single.options,o=>o.value)).toEqual(['','alpha']);
    fireEvent.change(single,{target:{value:'alpha'}});
    click('Prepare single-case report');
    const approval=await screen.findByLabelText(/I reviewed the exact JSON/);
    expect(last()).toEqual({op:'improvementDraft',id:'family',manual:'alpha',files,...guidance,
        token:view.token,inspection:'ticket'});
    expect(screen.getByLabelText('Portable report JSON')).toHaveTextContent(report.id);
    expect(button('Export report')).toBeDisabled();
    fireEvent.click(approval);
    click('Export report');
    await screen.findByText(/Export cancelled/);
    expect(last()).toEqual({op:'improvementExport',id:'family',draft:'opaque',approved:true,
        files,...guidance,token:view.token,inspection:'ticket'});
    expect(approval).not.toBeChecked();
    fireEvent.click(approval);
    fireEvent.change(screen.getByLabelText('Synthetic reproduction'),{target:{value:'Try a new timer.'}});
    expect(button('Export report')).toBeDisabled();
    expect(approval).not.toBeChecked();
    invoke.mockResolvedValueOnce({error:'Invalid synthetic steps.'});
    click('Validate edits');
    expect(await screen.findByText('Invalid synthetic steps.')).toBeVisible();
    expect(screen.getByLabelText('Synthetic reproduction')).toHaveValue('Try a new timer.');
});

test('a peer invalidation clears approvals and prevents a late draft from reappearing',async()=>{
    await open();
    const late=Promise.withResolvers();
    invoke.mockReturnValueOnce(late.promise);
    click('Prepare report');
    act(()=>peer());
    await act(async()=>late.resolve({report,draft:'opaque'}));
    expect(screen.queryByLabelText('Portable report JSON')).toBeNull();
    expect(screen.queryByRole('button',{name:'Export report'})).toBeNull();
    expect(button('Reload memory')).toBeEnabled();
});

test('turning off capture leaves the workspace control accessible, without inspecting evidence',async()=>{
    view.capture=null;
    render(<CodingMemory expanded getFiles={()=>files} guidance={guidance} startPage="opportunities"/>);
    expect(await screen.findByText('Repair learning is off')).toBeVisible();
    expect(invoke.mock.calls.map(([c])=>c.op)).toEqual(['read']);
});

test('compact and full navigation share a read-only empty state and keep picker focus', async()=>{
    projection.candidates = [];
    render(<CodingMemory expanded getFiles={()=>files} guidance={guidance} startPage="history"/>);
    await screen.findByText('No recorded changes yet.');
    expect(last().op).toBe('read');
    const picker=screen.getByRole('combobox',{name:'Knowledge section'});
    picker.focus();
    fireEvent.change(picker,{target:{value:'opportunities'}});
    expect(await screen.findByText('No opportunities yet')).toBeVisible();
    expect(picker).toHaveFocus();
    expect(button('Improvement opportunities')).toHaveAttribute('aria-current','page');
    expect(invoke.mock.calls.map(([c])=>c.op)).toEqual(['read','memoryEvolution']);
});

test('a failed inspection is recoverable without automatically retrying or showing an empty opportunity list',async()=>{
    projection={error:'Current evidence is unavailable.'};
    render(<CodingMemory expanded getFiles={()=>files} guidance={guidance} startPage="opportunities"/>);
    expect(await screen.findByText('Current evidence is unavailable.')).toBeVisible();
    expect(screen.queryByText('No opportunities yet')).toBeNull();
    expect(invoke.mock.calls.map(([c])=>c.op)).toEqual(['read','memoryEvolution']);
    expect(button('Reload memory')).toBeEnabled();
});

test('changing the diagnosis retires draft approval and requires an explicit local assessment',async()=>{
    await open();
    click('Prepare report');
    fireEvent.click(await screen.findByLabelText(/I reviewed the exact JSON/));
    expect(button('Export report')).toBeEnabled();
    fireEvent.change(screen.getByLabelText('Likely cause'),{target:{value:'fdo'}});
    fireEvent.change(screen.getByLabelText('Severity'),{target:{value:'high'}});
    expect(screen.queryByRole('button',{name:'Export report'})).toBeNull();
    expect(last().op).toBe('improvementDraft');
    click('Save assessment');
    await waitFor(()=>expect(invoke).toHaveBeenCalledWith({op:'improvementReview',id:'family',action:'review',
        cause:'fdo',severity:'high',files,...guidance,token:view.token,inspection:'ticket'}));
});

test.each([['Snooze for 24 hours','snooze'],['Dismiss','dismiss'],['Withdraw review','withdraw']])(
    '%s affects only the selected family and does not submit a report',async(label,action)=>{
        projection.candidates=[{...opportunity,reviewed:true}];
        await open();
        click(label);
        await waitFor(()=>expect(invoke).toHaveBeenCalledWith({op:'improvementReview',id:'family',action,
            files,...guidance,token:view.token,inspection:'ticket'}));
        expect(invoke.mock.calls.every(([input])=>['read','memoryEvolution','improvementReview'].includes(input.op))).toBe(true);
    });

test('hidden dismissed entries are explicitly restorable, without a live report action',async()=>{
    projection.candidates=[{...opportunity,dismissed:true}];
    render(<CodingMemory expanded getFiles={()=>files} guidance={guidance} startPage="opportunities"/>);
    fireEvent.click(await screen.findByLabelText('Show dismissed and snoozed'));
    click('Review evidence');
    expect(screen.queryByRole('button',{name:'Prepare report'})).toBeNull();
    click('Restore opportunity');
    await waitFor(()=>expect(invoke).toHaveBeenCalledWith({op:'improvementReview',id:'family',action:'restore',
        files,...guidance,token:view.token,inspection:'ticket'}));
});

test('export only sends the current draft reference once, including across a double click',async()=>{
    await open();
    click('Prepare report');
    fireEvent.click(await screen.findByLabelText(/I reviewed the exact JSON/));
    const reply=Promise.withResolvers();
    invoke.mockReturnValueOnce(reply.promise);
    click('Export report');
    click('Export report');
    expect(invoke.mock.calls.filter(([request])=>request.op==='improvementExport')).toEqual([[
        {op:'improvementExport',files,...guidance,token:view.token,inspection:'ticket',id:'family',draft:'opaque',approved:true},
    ]]);
    await act(async()=>reply.resolve({exported:true}));
    expect(screen.getByText(/Report exported locally/)).toBeVisible();
    expect(button('Export report')).toBeDisabled();
});

test('inspection refresh preserves local edits but requires a new selection and fresh approval',async()=>{
    await open();
    click('Prepare report');
    fireEvent.change(await screen.findByLabelText('Explanation'),{target:{value:'Check the result twice.'}});
    act(()=>peer());
    expect(screen.queryByLabelText('Explanation')).toBeNull();
    projection.inspection='refreshed';
    click('Reload memory');
    fireEvent.click(await screen.findByRole('button',{name:'Review evidence'}));
    expect(screen.queryByRole('button',{name:'Export report'})).toBeNull();
    click('Previous unsaved edits');
    expect(screen.getByText(/Check the result twice/)).toBeVisible();
    click('Prepare report');
    expect(await screen.findByLabelText(/I reviewed the exact JSON/)).not.toBeChecked();
    expect(last()).toEqual({op:'improvementDraft',id:'family',files,...guidance,token:view.token,inspection:'refreshed'});
});

test('a partial export preserves exact JSON and requires a separate feedback-only approval', async()=>{
    await open();
    click('Prepare report');
    fireEvent.click(await screen.findByLabelText(/I reviewed the exact JSON/));
    invoke.mockResolvedValueOnce({partial:true,error:'The JSON file was written. Feedback save unconfirmed.',recovery:'second'});
    click('Export report');
    expect(await screen.findByRole('alert')).toHaveTextContent('JSON file was written');
    expect(screen.getByLabelText('Portable report JSON')).toHaveTextContent(report.id);
    expect(screen.queryByRole('button',{name:'Export report'})).toBeNull();
    expect(button('Save to local feedback only')).toBeDisabled();
    const consent = screen.getByLabelText(/I approve saving this exact report/);
    expect(consent).not.toBeChecked();
    fireEvent.click(consent);
    invoke.mockResolvedValueOnce({id:report.id,reconciled:true});
    click('Save to local feedback only');
    expect(await screen.findByText(/Local feedback record confirmed/)).toBeVisible();
    expect(last()).toMatchObject({op:'improvementExport',draft:'opaque',recovery:'second',approved:true});
    expect(screen.queryByRole('alert')).toBeNull();
});
