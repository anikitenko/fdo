import React from 'react';
import {act, fireEvent, render, screen} from '@testing-library/react';
import {IssueLearning, IssueLearningStatus} from '../../../src/components/editor/PluginIssueLearning';

const previous = window.electron;
const issue = {id:'rose', revision:6, attempts:[{id:'attempt'}]};
const lesson = {entryId:'entry', issueId:issue.id, attempt:'attempt', number:1, closed:true, verifiedRevision:5,
    criteria:'Preserve decimal input.', host:'1.0.0', sdk:'1234', checks:{tests:'passed'}, paths:['logic.ts'], tests:1, verified:true};
const counts = {issues:2, attempts:4, verified:1, stopped:1, recurring:1, reopened:1, failed:2};
const getFiles = () => [{path:'/logic.ts',content:'source'}];
let invalidate, response;
beforeEach(() => {
    response = {lessons:[lesson],counts};
    window.electron = {aiCodingAgent:{pluginIssues:jest.fn(),
        memory:jest.fn(async data => data.op === 'captureState' ? {capture:'enabled'} : response),
        onPluginIssuesChanged:refresh => {invalidate = refresh;}}};
});
afterEach(() => {window.electron = previous;});

test('links verified evidence to a source and memory and removes the suggestion on reopen', async () => {
    const open = jest.fn(), go = jest.fn(), submit = jest.fn();
    render(<IssueLearning onOpenPluginIssue={open} token="token" {...{go,submit,getFiles}}/>);
    fireEvent.click(await screen.findByRole('button',{name:/Issue #1 · Verified repair/}));
    expect(screen.getByText('Preserve decimal input.')).toBeVisible();
    expect(screen.getByText(/tests passed/)).toBeVisible();
    fireEvent.click(screen.getByRole('button',{name:'Open issue #1'}));
    expect(open).toHaveBeenCalledWith('rose',true);
    fireEvent.click(screen.getByRole('button',{name:'Inspect memory'}));
    expect(go).toHaveBeenCalledWith('memory','entry');
    fireEvent.click(screen.getByRole('button',{name:'Disable lesson'}));
    expect(submit).toHaveBeenCalledWith({op:'status',id:'entry',disabled:true});
    response = {...response,lessons:[{...lesson,verified:false,reason:'Reopened'}]};
    await act(async () => invalidate());
    expect(await screen.findByRole('button',{name:/Issue #1 · Reopened/})).toBeVisible();
    expect(screen.queryByRole('button',{name:'Disable lesson'})).toBeNull();
});

test('analytics give denominators for attempt and issue counts, with an explicit no-data state', async () => {
    render(<IssueLearning token="token" getFiles={getFiles} analytics/>);
    expect(await screen.findByText(/Repeated failures · 1 of 2 issues/)).toBeVisible();
    expect(screen.getByText('Repair attempts')).toBeVisible();
    expect(screen.getByText('4')).toBeVisible();
    response = {counts:{issues:0,attempts:0}};
    await act(async () => invalidate());
    expect(await screen.findByText('No plugin repair attempts yet.')).toBeVisible();
    expect(screen.queryByText('4')).toBeNull();
});

test('closure explains unavailable capacity without touching issue or provider state', async () => {
    response = {lessons:[],skipped:'Workspace memory is full'};
    render(<IssueLearningStatus issue={issue} getFiles={getFiles}/>);
    expect(await screen.findByText(/Learning skipped · Workspace memory is full/)).toBeVisible();
    expect(window.electron.aiCodingAgent.pluginIssues).not.toHaveBeenCalled();
});

test('disabled learning sends no file content to memory', async () => {
    window.electron.aiCodingAgent.memory.mockResolvedValue({capture:null});
    render(<IssueLearningStatus issue={issue} getFiles={getFiles}/>);
    expect(await screen.findByText(/Learning skipped · Repair learning is off/)).toBeVisible();
    expect(window.electron.aiCodingAgent.memory.mock.calls).toEqual([[{op:'captureState'}]]);
});
