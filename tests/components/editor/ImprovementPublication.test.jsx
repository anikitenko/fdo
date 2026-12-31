import React from 'react';
import {act, fireEvent, render, screen} from '@testing-library/react';
import ImprovementPublication from '../../../src/components/editor/ImprovementPublication';

const savedId = '54ae3db4-90ef-4645-ab6d-dfab9d09932b';
const repo = 'anikitenko/fdo';
const destination = 'https://github.com/' + repo + '/issues';
const url = destination + '/28';
const payload = {title:'Synthetic result',body:'First line\n\n    Literal <tag> & value',labels:['dev-feedback','bug']};
const local = {
    status:'confirmed',revision:3,eligible:true,connected:true,issues:[],
    report:{id:savedId,title:payload.title,schemaVersion:1}
};
const preview = {repo,destination,payload,purpose:'submit',approval:'one-use',method:'POST',
    endpoint:'https://api.github.com/repos/' + repo + '/issues',expires:Date.now()+300000};
const button = name => screen.getByRole('button',{name});
const click = name => fireEvent.click(button(name));
const field = name => screen.getByLabelText(name);
const change = (name,value) => fireEvent.change(field(name),{target:{value}});
const consent = () => field(/I approve this GitHub action/);

async function inspect(record=local) {
    const run = jest.fn().mockResolvedValueOnce(record);
    const panel = id => <ImprovementPublication id={id} savedId={savedId} run={run}/>;
    const view = render(panel('one'));
    expect(run).not.toHaveBeenCalled();
    click('Inspect local report');
    await screen.findByText('Local review · revision 3');
    expect(run.mock.calls).toEqual([[{op:'improvementPublication',action:'inspect',id:'one',reportId:savedId}]]);
    return {run,replace:()=>view.rerender(panel('two'))};
}

function select(purpose='submit') {
    change('GitHub repository',repo);
    change('GitHub action',purpose);
    if (purpose === 'reconcile' || purpose === 'link') change('Issue number','28');
}

test('the review instruction uses the selected local report and never implies a portable file grants approval',async()=>{
    await inspect({...local,eligible:false,status:'reported',reason:'Maintainer review required'});
    expect(screen.getByText('feedback review '+savedId+' confirmed --evidence CHECK_REFERENCE')).toBeVisible();
    expect(screen.getByText(/independent check/i)).toBeVisible();
    expect(screen.queryByLabelText('GitHub repository')).toBeNull();
});

test('a private report has no public review shortcut',async()=>{
    await inspect({...local,eligible:false,status:'reported',report:{...local.report,sensitivity:'private'},
        reason:'Use the private process in SECURITY.md'});
    expect(screen.getByText(/SECURITY.md/)).toBeVisible();
    expect(screen.queryByText(/feedback review/)).toBeNull();
    expect(screen.queryByLabelText('GitHub repository')).toBeNull();
});

test.each(['submit','reconcile'])('the %s decision shows the literal fields alongside the exact local JSON',async purpose=>{
    const compare = purpose==='reconcile';
    const {run} = await inspect({...local,issues:compare ? [{repo,state:'pending'}] : []});
    select(purpose);
    run.mockResolvedValueOnce({...preview,purpose,...(compare && {number:'28',method:'GET',endpoint:preview.endpoint+'/28'})});
    click('Prepare preview');
    const body = await screen.findByLabelText('Issue body');
    expect(body).toBeVisible();
    expect(body.textContent).toBe(payload.body);
    expect(screen.getByText(/Prepared locally/)).toHaveFocus();
    expect(field('Issue title').textContent).toBe(payload.title);
    expect(field('Issue labels').textContent).toBe(payload.labels.join(', '));
    expect(screen.getByText(destination)).toBeVisible();
    click('Inspect exact JSON');
    expect(field('GitHub issue JSON')).toBeVisible();
    expect(field('GitHub issue JSON').textContent).toBe(JSON.stringify(payload));
    expect(consent()).not.toBeChecked();
    expect(run.mock.calls.map(([cmd])=>cmd.action)).toEqual(['inspect','prepare']);
});

test('local-only mode permits reviewing the exact issue without granting an action',async()=>{
    const {run} = await inspect({...local,connected:false});
    expect(screen.getByText(/Local preview only/)).toBeVisible();
    select();
    run.mockResolvedValueOnce({...preview,payload:{title:'Feature',body:payload.body}});
    click('Prepare preview');
    expect(await screen.findByLabelText('Issue labels')).toHaveTextContent('None');
    expect(consent()).toBeDisabled();
    expect(button('Create GitHub issue')).toBeDisabled();
    expect(run).toHaveBeenCalledTimes(2);
});

test('a pending receipt learned during search disables creation and keeps only the approved read',async()=>{
    const {run} = await inspect();
    select('lookup');
    run.mockResolvedValueOnce({...preview,purpose:'lookup',method:'GET',query:'public search',
        publication:{repo,state:'pending'}});
    click('Prepare preview');
    await screen.findByLabelText(/I approve this GitHub action/);
    expect(screen.getByText(/Publication pending/)).toBeVisible();
    expect(screen.getByRole('option',{name:'Create a public issue'})).toBeDisabled();
    fireEvent.click(consent());
    run.mockResolvedValueOnce({state:'lookup',candidates:[],total:0,incomplete:true,truncated:false});
    click('Search GitHub');
    expect(await screen.findByText(/Suggested matches/)).toHaveFocus();
    expect(screen.getByText(/Publication pending/)).toBeVisible();
    expect(run.mock.calls.at(-1)[0]).toMatchObject({action:'execute',purpose:'lookup',approval:preview.approval});
});

test.each(['prepare','execute'])('%s denial withdraws prior eligibility until a new inspection',async phase=>{
    const {run} = await inspect();
    select('link');
    if (phase==='execute') {
        run.mockResolvedValueOnce({...preview,purpose:'link',number:'28',method:'GET'});
        click('Prepare preview');
        fireEvent.click(await screen.findByLabelText(/I approve this GitHub action/));
    }
    run.mockResolvedValueOnce({error:'Maintainer review required'});
    click(phase==='execute'?'Link existing issue':'Prepare preview');
    expect(await screen.findByText(/Inspect the local report again/)).toBeVisible();
    expect(screen.queryByText('Confirmed')).toBeNull();
    expect(screen.queryByLabelText('GitHub repository')).toBeNull();
    expect(field('Report ID')).toHaveValue(savedId);
});

test('a replacement inspection cannot adopt a late preview even if the same report ID is shown',async()=>{
    const {run,replace} = await inspect();
    select();
    const pending = Promise.withResolvers();
    run.mockReturnValueOnce(pending.promise);
    click('Prepare preview');
    expect(button('Prepare preview')).toBeDisabled();
    expect(field('GitHub repository')).toBeDisabled();
    replace();
    await act(async()=>pending.resolve(preview));
    expect(run.mock.calls.at(-1)[0]).toEqual({op:'improvementPublication',id:'one',reportId:savedId,
        action:'cancel',approval:preview.approval});
    expect(screen.queryByLabelText(/I approve this GitHub action/)).toBeNull();
    expect(screen.queryByText('Confirmed')).toBeNull();
});

test('expiry while the window timer is delayed blocks execution at the point of approval',async()=>{
    const {run} = await inspect();
    select();
    run.mockResolvedValueOnce(preview);
    click('Prepare preview');
    fireEvent.click(await screen.findByLabelText(/I approve this GitHub action/));
    const now = jest.spyOn(Date,'now').mockReturnValue(preview.expires);
    try {
        click('Create GitHub issue');
        expect(screen.getByRole('alert')).toHaveTextContent('Preview expired');
        expect(consent()).toBeDisabled();
        expect(run.mock.calls.some(([command])=>command.action==='execute')).toBe(false);
    } finally {
        now.mockRestore();
    }
});

test('a late receipt stays with the original report after a context change',async()=>{
    const {run,replace} = await inspect();
    select();
    run.mockResolvedValueOnce(preview);
    click('Prepare preview');
    fireEvent.click(await screen.findByLabelText(/I approve this GitHub action/));
    const pending = Promise.withResolvers();
    run.mockReturnValueOnce(pending.promise);
    click('Create GitHub issue');
    expect(field('Report ID')).toBeDisabled();
    replace();
    await act(async()=>pending.resolve({state:'submitted',url}));
    expect(screen.queryByText(url)).toBeNull();
    expect(run.mock.calls.map(([cmd])=>cmd.action)).toEqual(['inspect','prepare','execute']);
});

test('a second preview waits for retirement and never transfers consent to the new request',async()=>{
    const {run} = await inspect();
    select();
    run.mockResolvedValueOnce(preview);
    click('Prepare preview');
    fireEvent.click(await screen.findByLabelText(/I approve this GitHub action/));
    const retiring = Promise.withResolvers();
    run.mockReturnValueOnce(retiring.promise).mockResolvedValueOnce({...preview,approval:'new'});
    click('Prepare preview');
    expect(run.mock.calls.at(-1)[0]).toMatchObject({action:'cancel',approval:preview.approval});
    expect(button('Prepare preview')).toBeDisabled();
    expect(screen.queryByLabelText(/I approve this GitHub action/)).toBeNull();
    await act(async()=>retiring.resolve({cancelled:true}));
    expect(run.mock.calls.map(([command])=>command.action)).toEqual(['inspect','prepare','cancel','prepare']);
    expect(consent()).not.toBeChecked();
});

test.each([
    ['legacy-pending','Unresolved history',/original approved fields are unavailable/],
    ['related-pending','Related publication pending',/Inspect the original report/],
    ['legacy','Historical link',/original issue content is unverified/],
    ['related','Related history',/no verified association of its own/],
])('a %s record explains why this report cannot settle an older publication',async(state,label,explanation)=>{
    const {run} = await inspect({...local,issues:[{repo,state,...(!state.endsWith('pending') && {url})}]});
    expect(screen.getByRole('group',{name:label+' · '+repo})).toHaveTextContent(explanation);
    change('GitHub repository',repo);
    expect(screen.getByRole('option',{name:'Check a pending publication'})).toBeDisabled();
    expect(screen.getByRole('option',{name:'Create a public issue'})).toBeDisabled();
    expect(screen.getByRole('option',{name:'Search for similar issues'})).toBeEnabled();
    expect(run).toHaveBeenCalledTimes(1);
});

test('a verified creation focuses its own destination and preserves the creation-time qualification',async()=>{
    const {run} = await inspect({...local,status:'accepted'});
    expect(screen.getByText(/Defect confirmation is a separate decision/)).toBeVisible();
    select();
    run.mockResolvedValueOnce(preview);
    click('Prepare preview');
    fireEvent.click(await screen.findByLabelText(/I approve this GitHub action/));
    run.mockResolvedValueOnce({state:'submitted',url});
    click('Create GitHub issue');
    const receipt = await screen.findByRole('group',{name:'Created · '+repo});
    expect(receipt).toHaveFocus();
    expect(receipt).toHaveTextContent(/matched the approved preview at creation/);
    expect(receipt).toHaveTextContent(url);
    expect(screen.getByRole('option',{name:'Create a public issue'})).toBeDisabled();
});

test('when clipboard access fails, the complete literal issue JSON becomes available to copy manually',async()=>{
    const {run} = await inspect();
    select();
    run.mockResolvedValueOnce(preview);
    click('Prepare preview');
    await screen.findByLabelText(/I approve this GitHub action/);
    expect(field('GitHub issue JSON')).not.toBeVisible();
    const original = Object.getOwnPropertyDescriptor(navigator,'clipboard');
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:undefined});
    try {
        click('Copy issue JSON');
        expect(await screen.findByText(/copy it manually/)).toBeVisible();
        expect(field('GitHub issue JSON')).toBeVisible();
        expect(field('GitHub issue JSON').textContent).toBe(JSON.stringify(payload));
        expect(run.mock.calls).toHaveLength(2);
    } finally {
        if (original) Object.defineProperty(navigator,'clipboard',original);
        else delete navigator.clipboard;
    }
});
