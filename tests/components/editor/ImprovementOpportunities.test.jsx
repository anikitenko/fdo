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

describe('GitHub issue review',()=>{
    const reportId = '189e03e7-2f42-47da-a713-81dfb09377b7';
    const op = {op:'improvementPublication',id:'family',reportId,files,...guidance,token:'token',inspection:'ticket'};
    const local = {report:{...report,id:reportId},status:'confirmed',revision:3,eligible:true,connected:true,issues:[]};
    const repo = 'anikitenko/fdo', sdk = 'anikitenko/fdo-sdk';
    const payload = {title:'Synthetic timer',body:'A synthetic case.\n\nRepeat once.',labels:['bug']};
    const url = 'https://github.com/'+repo+'/issues/14';
    const change = (name,value)=>fireEvent.change(screen.getByLabelText(name),{target:{value}});
    const check = ()=>screen.getByLabelText(/I approve this GitHub action/);
    const inspect = async (result=local)=>{
        invoke.mockResolvedValueOnce(result);
        click('Inspect local report');
        await screen.findByText(result.status[0].toUpperCase()+result.status.slice(1));
        expect(last()).toEqual({...op,action:'inspect'});
    };
    const start = async result=>{
        await open();
        expect(button('Inspect local report')).toBeDisabled();
        change('Report ID',reportId);
        await inspect(result);
    };
    const prepare = async (purpose='submit',number='',query='')=>{
        change('GitHub repository',repo);
        change('GitHub action',purpose);
        if (number) {
            expect(button('Prepare preview')).toBeDisabled();
            change('Issue number',number);
        }
        const selection = {repo,purpose,...(number && {number})};
        const destination = 'https://github.com/'+repo+'/issues';
        const endpoint = query ? 'https://api.github.com/search/issues?q='+query :
            'https://api.github.com/repos/'+repo+'/issues'+(number ? '/'+number : '');
        invoke.mockResolvedValueOnce({...selection,destination,endpoint,payload,method:purpose==='submit'?'POST':'GET',
            approval:'one-use',query});
        click('Prepare preview');
        await screen.findByLabelText(/I approve this GitHub action/);
        expect(last()).toEqual({...op,...selection,action:'prepare'});
        expect(screen.getByText(endpoint,{exact:false})).toBeVisible();
        expect(check()).toHaveAccessibleName('I approve this GitHub action for '+repo+(number ? ' #'+number : ''));
        expect(check()).not.toBeChecked();
        return {...op,...selection,action:'execute',approved:true,approval:'one-use'};
    };

    test('export only prefills the UUID. Reported needs an independent maintainer review and reinspection',async()=>{
        await open();
        invoke.mockResolvedValueOnce({report:local.report,draft:'opaque'});
        click('Prepare report');
        fireEvent.click(await screen.findByLabelText(/I reviewed the exact JSON/));
        invoke.mockResolvedValueOnce({exported:true,id:reportId});
        click('Export report');
        expect(await screen.findByLabelText('Report ID')).toHaveValue(reportId);
        expect(invoke.mock.calls.map(([c])=>c.op)).toEqual(['read','memoryEvolution','improvementDraft','improvementExport']);
        await inspect({...local,eligible:false,status:'reported',reason:'Independent review required.'});
        expect(screen.getByText('Independent review required.')).toBeVisible();
        expect(screen.getByText(/feedback review/)).toBeVisible();
        expect(screen.queryByLabelText('GitHub repository')).toBeNull();
        await inspect({...local,status:'accepted'});
        expect(screen.getByLabelText('GitHub repository')).toHaveValue('');
        expect(button('Prepare preview')).toBeDisabled();
    });

    test('exact preview keeps one explicit approval, one host command and a text-only confirmed URL',async()=>{
        await start();
        const command = await prepare();
        expect(JSON.parse(screen.getByLabelText('GitHub issue JSON').textContent)).toEqual(payload);
        expect(button('Create GitHub issue')).toBeDisabled();
        fireEvent.click(check());
        const response = Promise.withResolvers();
        invoke.mockReturnValueOnce(response.promise);
        const send = button('Create GitHub issue');
        fireEvent.click(send);
        fireEvent.click(send);
        expect(last()).toEqual(command);
        expect(screen.queryByLabelText(/I approve this GitHub action/)).toBeNull();
        await act(async()=>response.resolve({state:'submitted',url}));
        expect(screen.getByText(url)).toBeVisible();
        expect(screen.queryByRole('link')).toBeNull();
        expect(screen.getByLabelText('GitHub action').querySelector('[value="submit"]')).toBeDisabled();
        expect(invoke.mock.calls.filter(([c])=>c.action==='execute')).toHaveLength(1);
    });

    test('copy uses the exact local JSON. Reinspection retires approval and can revoke eligibility',async()=>{
        await start();
        await prepare();
        const clipboard = Object.getOwnPropertyDescriptor(navigator,'clipboard');
        const writeText = jest.fn().mockResolvedValue(undefined);
        Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText}});
        try {
            click('Copy issue JSON');
            expect(await screen.findByText('Issue JSON copied.')).toBeVisible();
            expect(writeText).toHaveBeenCalledWith(JSON.stringify(payload));
        } finally {
            if (clipboard) Object.defineProperty(navigator,'clipboard',clipboard);
            else delete navigator.clipboard;
        }
        expect(last().action).toBe('prepare');
        fireEvent.click(check());
        invoke.mockResolvedValueOnce({cancelled:true});
        await inspect({...local,eligible:false,status:'reported',revision:4,reason:'Independent review required.'});
        expect(invoke.mock.calls.slice(-2).map(([cmd])=>cmd.action)).toEqual(['cancel','inspect']);
        expect(screen.queryByLabelText(/I approve this GitHub action/)).toBeNull();
        expect(screen.queryByLabelText('GitHub repository')).toBeNull();
    });

    test('a concurrent reservation surfaced by preview withholds creation only for that destination',async()=>{
        await start();
        change('GitHub repository',repo);
        change('GitHub action','submit');
        invoke.mockResolvedValueOnce({publication:{repo,state:'pending'}});
        click('Prepare preview');
        expect(await screen.findByText(/Publication pending/)).toBeVisible();
        expect(screen.queryByLabelText(/I approve this GitHub action/)).toBeNull();
        const submit = screen.getByLabelText('GitHub action').querySelector('[value="submit"]');
        expect(submit).toBeDisabled();
        change('GitHub repository',sdk);
        expect(submit).toBeEnabled();
        expect(button('Prepare preview')).toBeDisabled();
        expect(last().action).toBe('prepare');
    });

    test('linking an existing issue sends only the approved read command and records no creation claim',async()=>{
        await start();
        const command = await prepare('link','14');
        expect(screen.queryByLabelText('GitHub issue JSON')).toBeNull();
        fireEvent.click(check());
        invoke.mockResolvedValueOnce({state:'associated',url});
        click('Link existing issue');
        expect(await screen.findByText(url)).toBeVisible();
        expect(screen.getByText(/Verified association/)).toBeVisible();
        expect(last()).toEqual(command);
        expect(screen.queryByText(/creation confirmed/i)).toBeNull();
    });

    test.each([['GitHub action','lookup'],['GitHub repository',sdk],['Report ID',''],['Issue number','12']])(
        'editing %s retires the host approval even if the previous value is restored',async(label,value)=>{
            await start();
            await (label==='Issue number'?prepare('link','14'):prepare());
            fireEvent.click(check());
            const previous = screen.getByLabelText(label).value;
            invoke.mockResolvedValueOnce({cancelled:true});
            change(label,value);
            change(label,previous);
            expect(screen.queryByLabelText(/I approve this GitHub action/)).toBeNull();
            expect(last()).toEqual({...op,action:'cancel',approval:'one-use'});
        });

    test('Escape retires the preview and restores focus. A peer retirement removes every action',async()=>{
        await start();
        await prepare();
        invoke.mockResolvedValueOnce({cancelled:true});
        fireEvent.keyDown(check(),{key:'Escape'});
        expect(last().action).toBe('cancel');
        expect(button('Prepare preview')).toHaveFocus();
        await prepare();
        fireEvent.click(check());
        act(()=>peer());
        expect(screen.queryByRole('button',{name:'Create GitHub issue'})).toBeNull();
        expect(invoke.mock.calls.some(([c])=>c.action==='execute')).toBe(false);
    });

    test('closing the evidence review retires its checked preview without a send',async()=>{
        await start();
        await prepare();
        fireEvent.click(check());
        invoke.mockResolvedValueOnce({cancelled:true});
        click('Close review');
        expect(last()).toEqual({...op,action:'cancel',approval:'one-use'});
        click('Review evidence');
        expect(screen.queryByLabelText(/I approve this GitHub action/)).toBeNull();
    });

    test('a late preview arriving after evidence retirement cannot survive the old inspector',async()=>{
        await start();
        change('GitHub repository',repo);
        change('GitHub action','submit');
        const pending = Promise.withResolvers();
        invoke.mockReturnValueOnce(pending.promise).mockResolvedValueOnce({cancelled:true});
        click('Prepare preview');
        act(()=>peer());
        await act(async()=>pending.resolve({approval:'old'}));
        expect(last()).toEqual({...op,action:'cancel',approval:'old'});
        expect(screen.queryByLabelText(/I approve this GitHub action/)).toBeNull();
    });

    test('an expired preview is inert and a new preview starts unchecked',async()=>{
        await start();
        change('GitHub repository',repo);
        change('GitHub action','submit');
        invoke.mockResolvedValueOnce({approval:'expired',repo,purpose:'submit',payload,expires:Date.now()-1});
        click('Prepare preview');
        expect(await screen.findByRole('alert')).toHaveTextContent('Preview expired');
        expect(check()).toBeDisabled();
        expect(button('Create GitHub issue')).toBeDisabled();
        invoke.mockResolvedValueOnce({cancelled:true});
        click('Cancel preview');
        await prepare();
        expect(check()).toBeEnabled();
        expect(check()).not.toBeChecked();
    });

    test('no host connection permits local preview only',async()=>{
        await start({...local,connected:false});
        await prepare();
        expect(check()).toBeDisabled();
        expect(button('Create GitHub issue')).toBeDisabled();
        expect(last().action).toBe('prepare');
    });

    test('related history blocks submission without claiming a verified link and preserves distinct issue URLs',async()=>{
        await start({...local,issues:[{repo,state:'related',url}]});
        expect(screen.getByText(/no verified association of its own/)).toBeVisible();
        change('GitHub repository',repo);
        expect(screen.getByRole('option',{name:'Create a public issue'})).toBeDisabled();
        const associatedUrl=url+'1';
        await inspect({...local,issues:[{repo,state:'submitted',url,associatedUrl}]});
        expect(screen.getByText(url)).toBeVisible();
        expect(screen.getByText(associatedUrl)).toBeVisible();
    });

    test('pending and empty lookup remain inconclusive. Reconciliation records only a verified association',async()=>{
        await start({ ...local,issues:[{repo,state:'pending'}]});
        expect(screen.getByText(/Publication pending/)).toBeVisible();
        change('GitHub repository',repo);
        for (const purpose of ['submit','link']) {
            expect(screen.getByLabelText('GitHub action').querySelector('[value="'+purpose+'"]')).toBeDisabled();
        }
        const search = await prepare('lookup','','example');
        fireEvent.click(check());
        invoke.mockResolvedValueOnce({state:'lookup',total:0,incomplete:true,truncated:false,candidates:[]});
        click('Search GitHub');
        expect(await screen.findByText(/incomplete/i)).toBeVisible();
        expect(last()).toEqual(search);
        expect(screen.getByText(/Publication pending/)).toBeVisible();
        const reconcile = await prepare('reconcile','14');
        expect(JSON.parse(screen.getByLabelText('GitHub issue JSON').textContent)).toEqual(payload);
        fireEvent.click(check());
        invoke.mockResolvedValueOnce({state:'associated',url});
        click('Reconcile issue');
        expect(await screen.findByText(url)).toBeVisible();
        expect(screen.getByText(/Verified association/)).toBeVisible();
        expect(last()).toEqual(reconcile);
        expect(screen.queryByText(/Publication pending/)).toBeNull();
    });
});

describe('Local release checks',()=>{
    const lesson = {
        id:'alpha',revision:2,operation:'pluginDoctorReport',phase:'eligible',action:'check',
        synthetic:true,issue:'Synthetic issue 31',installed:'1.0.8',release:'1.0.8',
        artifact:'1'.repeat(64),oracle:'2'.repeat(64),reason:'Linked fix matches this build.',
        criteria:[{name:'Guarded use',count:1,baseline:'failed',workaround:'passed'},
            {name:'Required use',count:1,baseline:'passed',workaround:'passed'}],
    };
    const command = {op:'improvementRelease',id:lesson.id,files,...guidance,token:'token',inspection:'ticket'};
    const start = async (row=lesson) => {
        projection = {...projection,candidates:[],releaseChecks:[row]};
        const rendered = render(<CodingMemory expanded getFiles={()=>files} guidance={guidance} workspace="Synthetic" startPage="opportunities"/>);
        await screen.findByRole('region',{name:'Release checks'});
        return rendered;
    };
    const confirm = async () => {
        click('Review recheck');
        const dialog = await screen.findByRole('alertdialog');
        expect(dialog).toHaveTextContent('without the workaround');
        expect(dialog).toHaveTextContent('Synthetic');
        click('Run local recheck');
        await screen.findByRole('button',{name:'Cancel check'});
        return last();
    };

    test('review and dismissal are read only. A separate one-time link approval refreshes the host snapshot',async()=>{
        const suggested = {...lesson,phase:'suggested',action:'link',installed:'1.0.7',reason:'Review this release.'};
        await start(suggested);
        expect(screen.getByText('Synthetic release control')).toBeVisible();
        expect(screen.getByText(/Synthetic issue 31/)).toBeVisible();
        click('Check details');
        expect(screen.getByText(lesson.artifact)).toBeVisible();
        expect(screen.getByText(lesson.oracle)).toBeVisible();
        click('Review release link');
        expect(await screen.findByRole('alertdialog')).toHaveTextContent(/pauses reuse/);
        click('Cancel');
        expect(invoke.mock.calls.map(([cmd])=>cmd.op)).toEqual(['read','memoryEvolution']);
        click('Review release link');
        projection.releaseChecks = [{...suggested,phase:'linked',action:undefined,reason:'Waiting for the fixed build.'}];
        click('Link release and check baseline');
        await screen.findByText('Waiting for the fixed build.');
        expect(invoke).toHaveBeenCalledWith({...command,action:'link',request:expect.any(String),approved:true});
        expect(last().op).toBe('memoryEvolution');
        expect(invoke.mock.calls.filter(([cmd])=>cmd.op==='improvementRelease')).toHaveLength(1);
    });

    test('the running check stays cancellable while other commands are disabled. Cancellation needs a fresh inspection',async()=>{
        await start();
        const held=Promise.withResolvers();
        invoke.mockReturnValueOnce(held.promise).mockResolvedValueOnce({cancelled:true});
        const sent=await confirm();
        expect(sent).toEqual({...command,action:'check',request:expect.any(String),approved:true});
        expect(button('Cancel check')).toBeEnabled();
        expect(screen.getByLabelText('Allow local report export')).toBeDisabled();
        click('Cancel check');
        expect(last()).toEqual({...command,action:'cancel',request:sent.request});
        await act(async()=>held.resolve({cancelled:true}));
        expect(screen.getByRole('alert')).toHaveTextContent(/cancelled.*Reload memory/);
        expect(screen.queryByRole('button',{name:'Review recheck'})).toBeNull();
        expect(invoke.mock.calls.filter(([cmd])=>cmd.action==='cancel')).toHaveLength(1);
    });

    test('only a refreshed projection displays retirement with the exact historical and current measurements',async()=>{
        view.entries=[{id:lesson.id, history:[{revision:lesson.revision}]}];
        await start();
        const response=Promise.withResolvers();
        invoke.mockReturnValueOnce(response.promise);
        await confirm();
        expect(screen.queryByText('Workaround retired')).toBeNull();
        projection.releaseChecks=[{...lesson,phase:'retired',action:undefined,reason:'Original criteria passed.',
            criteria:lesson.criteria.map(c=>({...c,status:'passed'}))}];
        const refreshed=Promise.withResolvers();
        invoke.mockResolvedValueOnce(view).mockReturnValueOnce(refreshed.promise);
        await act(async()=>response.resolve({changed:true}));
        const success=/Release evidence updated\. Review the current result below/;
        expect(screen.queryByText(success)).toBeNull();
        await act(async()=>refreshed.resolve(projection));
        expect(await screen.findByText('Workaround retired')).toBeVisible();
        expect(screen.getByText(success).closest('[role="status"]')).toBeVisible();
        expect(screen.getByText('Original criteria passed.')).toBeVisible();
        click('Check details');
        expect(screen.getByText(/Guarded use/)).toHaveTextContent(/baseline failed.*workaround passed.*release passed/);
        expect(screen.queryByRole('button',{name:'Review recheck'})).toBeNull();
        expect(last().op).toBe('memoryEvolution');
        const calls=invoke.mock.calls.length;
        act(()=>peer());
        expect(screen.getByRole('alert')).toHaveTextContent(/Evidence changed/);
        expect(screen.queryByRole('region',{name:'Release checks'})).toBeNull();
        expect(screen.queryByText(success)).toBeNull();
        expect(invoke).toHaveBeenCalledTimes(calls);
        click('Reload memory');
        expect(await screen.findByText('Workaround retired')).toBeVisible();
        expect(screen.queryByText(success)).toBeNull();
    });

    test.each([{id:'different'}, {revision:3}, {phase:'unresolved'}])(
        'a replacement projection cannot announce success for a previous result %j',async replacement=>{
            view.entries=[{id:lesson.id, history:[{revision:lesson.revision}]}];
            await start();
            const response=Promise.withResolvers();
            invoke.mockReturnValueOnce(response.promise);
            await confirm();
            projection.releaseChecks=[{...lesson,phase:'retired',action:undefined,reason:'Replacement evidence',...replacement}];
            await act(async()=>response.resolve({changed:true}));
            expect(await screen.findByText('Replacement evidence')).toBeVisible();
            expect(screen.queryByText(/Release evidence updated/)).toBeNull();
        });

    test.each(['unsupported','unresolved'])('%s evidence explains disabled actions',async phase=>{
        await start({...lesson,phase,action:undefined,reason:'Protected criteria unavailable.'});
        expect(screen.getByText('Protected criteria unavailable.')).toBeVisible();
        expect(button('Review recheck')).toBeDisabled();
        expect(invoke.mock.calls.map(([cmd])=>cmd.op)).toEqual(['read','memoryEvolution']);
    });

    test('an installation without a trusted release control exposes the host reason only',async()=>{
        projection.releaseReason = 'No matching release has been qualified.';
        await open();
        expect(screen.getByText(projection.releaseReason)).toBeVisible();
        expect(screen.queryByRole('button',{name:/Review release link|Review recheck/})).toBeNull();
        expect(invoke.mock.calls.map(([cmd])=>cmd.op)).toEqual(['read','memoryEvolution']);
    });

    test('a rejected request drops the old offer and displays the host reason',async()=>{
        await start();
        const held=Promise.withResolvers();
        invoke.mockReturnValueOnce(held.promise);
        await confirm();
        await act(async()=>held.resolve({error:'The installed build is no longer available.'}));
        expect(screen.getByRole('alert')).toHaveTextContent(/build is no longer available/);
        expect(screen.queryByRole('button',{name:'Review recheck'})).toBeNull();
        expect(last().action).toBe('check');
    });

    test('peer invalidation removes an open confirmation and starts no check',async()=>{
        await start();
        click('Review recheck');
        await screen.findByRole('alertdialog');
        act(()=>peer());
        expect(screen.queryByRole('alertdialog')).toBeNull();
        expect(invoke.mock.calls.map(([cmd])=>cmd.op)).toEqual(['read','memoryEvolution']);
    });

    test('leaving during a held check cancels the exact request and ignores late responses',async()=>{
        const {unmount}=await start();
        const held=Promise.withResolvers();
        invoke.mockReturnValueOnce(held.promise).mockResolvedValueOnce({cancelled:true});
        const sent=await confirm();
        unmount();
        expect(last()).toEqual({...command,action:'cancel',request:sent.request});
        await act(async()=>held.resolve({cancelled:true}));
        expect(last().action).toBe('cancel');
    });
});
