import React from 'react';
import {fireEvent, render, screen, within} from '@testing-library/react';
import CodingMemory from '../../../src/components/editor/CodingMemory';
import {mapNodes, proposals, weeklyOutcomes} from '../../../src/components/editor/utils/assistantKnowledge';
import {learningReport} from '../../../src/components/editor/utils/learningReports';
import {StudyChart} from '../../../src/components/editor/LearningCharts';

const now = Date.now();
const pass = {task: 'one', initial: 3, remaining: 0, symptoms: ['registry finding'], checked: true,
    applied: true, claim: 'local source pass', checks: {publishing: 'passed'}, sdk: 'sdk', policy: 'policy'};
const record = (id, override = {}, created = now) => ({id, created, history: [{text: 'Repair ' + id,
    revision: 2, updated: now, status: 'curated', outcome: {...pass, ...override}}]});

test('weekly aggregates use attempt dates, count retries once and isolate unknowns and stale evidence', () => {
    const disabled = record('disabled', {task: 'other'});
    disabled.history[0].status = 'disabled';
    const entries = [record('retry'), record('original', {rejected: true}, now - 1000),
        record('incomplete', {task: 'two', checked: false}), record('failed', {task: 'three', rejected: true}),
        record('stale', {task: 'four', claim: 'stale', reversal: 'reverted'}),
        disabled, record('old', {task: 'five'}, now - 40 * 86400000)];
    const rows = weeklyOutcomes(entries, [{occurrences: 2, cases: [{id: 'original'}, {id: 'failed'}]}], now, 4);
    expect(rows).toHaveLength(4);
    expect(rows.at(-1)).toMatchObject({total: 2, passes: 1, example: 'retry', excluded: 2, reversals: 1, recurring: 2});
    expect(rows.slice(0, -1).every(r => !r.total)).toBe(true);
});

test('only current local evidence generates proposals and private decisions are revision specific', () => {
    const entry = record('source');
    entry.reviews = [{revision: 1, action: 'private'}];
    const list = [entry, record('external', {lineage: {external: true}}), record('unverified', {checked: false}),
        record('failed', {checks: {publishing: 'passed', tests: 'failed'}}), record('stale', {claim: 'stale'})];
    expect(proposals(list).map(p => p.state)).toEqual(['Pending']);
    entry.reviews.push({revision: 2, action: 'private'});
    expect(proposals(list).map(p => p.state)).toEqual(['Private']);
    expect(mapNodes(entry, proposals(list)[0], {})[3]).toMatchObject({kind: 'Private', page: 'inbox'});
    entry.links = [{relation: 'contradicts'}];
    expect(proposals(list)).toEqual([]);
});

test('map nodes expose evidence and switching inbox targets drops approval before a new diff', async () => {
    const entries = [record('a'), record('b')];
    const view = {enabled: true, limits: {}, entries, token: 'v1'};
    const invoke = jest.fn(async input => input.op === 'read' ? view : {proposal: {path: '/AGENTS.md', delta: input.id + '\n'}});
    const previous = window.electron;
    window.electron = {aiCodingAgent: {memory: invoke}};
    try {
        const guidance = {scope: () => 'same', baseline: () => 'same', getFiles: () => []};
        render(<CodingMemory expanded workspace="Local" guidance={guidance} getFiles={guidance.getFiles}/>);
        const nodes = await screen.findByRole('group', {name: 'Evidence and outcomes'});
        fireEvent.click(within(nodes).getByRole('button', {name: /Checks/}));
        expect(screen.getByText(/publishing passed/)).toBeTruthy();
        fireEvent.click(screen.getByRole('button', {name: 'Review proposal'}));
        fireEvent.click(await screen.findByLabelText(/I approve only/));
        expect(screen.getByRole('button', {name: 'Validate and apply rule'}).disabled).toBe(false);
        fireEvent.click(within(screen.getByRole('group', {name: 'Knowledge proposals'})).getAllByRole('button')[1]);
        expect((await screen.findByLabelText(/I approve only/)).checked).toBe(false);
        expect(screen.getByLabelText('Proposed diff').textContent).toContain('+ b');
        expect(screen.getByRole('button', {name: 'Validate and apply rule'}).disabled).toBe(true);
    } finally { window.electron = previous; }
});

test('a missing dispatch revision does not silently select an unrelated source', async () => {
    const previous = window.electron;
    window.electron = {aiCodingAgent: {memory: async () => ({enabled: true, limits: {}, entries: [record('a')], token: '1'})}};
    try {
        render(<CodingMemory expanded revision="a/1" workspace="Local"/>);
        expect(await screen.findByText(/exact source revision/)).toBeTruthy();
        expect(screen.queryByRole('group', {name: 'Evidence and outcomes'})).toBeNull();
    } finally { window.electron = previous; }
});

test('paired study filters preserve true denominators and reject impossible paired counts', () => {
    const data = require('../../longitudinal/report.cjs').report({}, []);
    const cell = data.pairs.AA.checkpoints.drift;
    data.completeQuartets = 3;
    data.missing -= 12;
    for (const arm of Object.values(cell.arms)) arm.n = 3;
    for (const effect of Object.values(cell.effects)) effect.n = 3;
    cell.arms['11'].successes = 2;
    cell.arms['01'].successes = 1;
    cell.effects.memoryAdaptive.regressions = 1;
    render(<StudyChart checkpoints={learningReport(data).sections[0].checkpoints}/>);
    fireEvent.change(screen.getByLabelText('Retry policy'), {target: {value: '1'}});
    fireEvent.click(screen.getByRole('button', {name: /SDK drift/}));
    expect(screen.getByText(/2 passed only with memory, 1 only without/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Memory comparison'), {target: {value: 'off'}});
    expect(screen.queryByText('on 2/3')).toBeNull();
    cell.effects.memoryAdaptive.regressions = 2;
    expect(() => learningReport(data)).toThrow();
});

test('consecutive compact section switches keep keyboard focus and reset only the reading pane', async () => {
    const previous = window.electron;
    const view = {enabled: true, limits: {entries: 32}, entries: [], token: 'v1', count: 0};
    window.electron = {aiCodingAgent: {memory: async () => view}};
    try {
        render(<CodingMemory expanded workspace="cost" startPage="memory" back={() => {}}/>);
        await screen.findByRole('button', {name: 'Add note'});
        const picker = screen.getByRole('combobox', {name: 'Knowledge section'});
        const reader = screen.getByRole('main');
        picker.focus();
        for (const page of ['analytics', 'history', 'map']) {
            reader.scrollTop = 220;
            reader.scrollLeft = 40;
            fireEvent.change(picker, {target: {value: page}});
            expect(picker).toHaveFocus();
            expect(picker).toHaveValue(page);
            expect(reader.scrollTop).toBe(0);
            expect(reader.scrollLeft).toBe(0);
        }
        const analytics = screen.getByRole('button', {name: 'Learning analytics'});
        analytics.focus();
        fireEvent.click(analytics);
        expect(analytics).toHaveFocus();
        expect(picker).toHaveValue('analytics');
    } finally {window.electron = previous;}
});

test('unsaved notes survive navigation, remount and a refresh without crossing workspace boundaries', async () => {
    const previous = window.electron;
    const draftStore = {current:null};
    const view = {enabled:true, limits:{entries:32,text:500,evidence:100}, entries:[], token:'first',count:0};
    const memory = jest.fn(async () => view);
    window.electron = {aiCodingAgent:{memory}};
    const workspace = store => <CodingMemory draftStore={store} expanded workspace="cost" startPage="memory" back={()=>{}}/>;
    try {
        const {unmount} = render(workspace(draftStore));
        fireEvent.click(await screen.findByRole('button',{name:'Add note'}));
        fireEvent.change(screen.getByLabelText('Note'), {target:{value:'Include free services'}});
        fireEvent.change(screen.getByLabelText('Evidence (optional)'), {target:{value:'costs.test.ts'}});
        fireEvent.click(screen.getByRole('button',{name:'Workspace memory'}));
        expect(screen.getByLabelText('Note')).toHaveValue('Include free services');
        fireEvent.click(screen.getByRole('button',{name:'Learning analytics'}));
        fireEvent.click(screen.getByRole('button',{name:'Workspace memory'}));
        expect(screen.getByLabelText('Evidence (optional)')).toHaveValue('costs.test.ts');
        unmount();
        const second = render(workspace({current:null}));
        await screen.findByRole('button',{name:'Add note'});
        expect(screen.queryByLabelText('Note')).toBeNull();
        second.unmount();
        view.token = 'second';
        render(workspace(draftStore));
        expect(await screen.findByLabelText('Note')).toHaveValue('Include free services');
        fireEvent.click(screen.getByRole('button',{name:'Save note'}));
        await screen.findByRole('button',{name:'Add note'});
        expect(memory).toHaveBeenLastCalledWith(expect.objectContaining({op:'create',token:'second',evidence:'costs.test.ts'}));
        expect(draftStore.current).toBeNull();
    } finally {window.electron = previous;}
});

test('a saved draft cannot overwrite a newer note until the developer compares both revisions', async () => {
    const previous = window.electron;
    const form = {op:'edit', id:'service', text:'Include zero costs', kind:'fact', evidence:''};
    const draftStore = {current:{form, revision:1}};
    const view = {enabled:true, limits:{entries:32,text:500,evidence:100}, entries:[record('service')], token:'second',count:1};
    const memory = jest.fn(async () => view);
    window.electron = {aiCodingAgent:{memory}};
    try {
        render(<CodingMemory draftStore={draftStore} expanded workspace="cost" startPage="memory" back={()=>{}}/>);
        expect(await screen.findByText(/Current revision · Repair service/)).toBeVisible();
        expect(screen.getByText(/Your draft · Include zero costs/)).toBeVisible();
        expect(screen.queryByRole('button', {name:'Save note'})).toBeNull();
        fireEvent.click(screen.getByRole('button',{name:'Continue editing my draft'}));
        expect(screen.getByLabelText('Note')).toHaveValue(form.text);
        expect(draftStore.current.revision).toBe(2);
        expect(memory.mock.calls.every(([request]) => request.op === 'read')).toBe(true);
    } finally {window.electron = previous;}
});

test('a missing inbox target cannot silently redirect an approval to another proposal', async () => {
    const previous = window.electron;
    const view = {enabled: true, limits: {}, entries: [record('one'), record('two')], token: 'v1'};
    const invoke = jest.fn(async input => input.op === 'read' ? view : {proposal: {path: '/AGENTS.md', delta: input.id + '\n'}});
    window.electron = {aiCodingAgent: {memory: invoke}};
    try {
        const guidance = {scope: () => 'same', baseline: () => 'same', getFiles: () => []};
        render(<CodingMemory expanded workspace="Local" startPage="inbox" guidance={guidance} getFiles={guidance.getFiles}/>);
        fireEvent.click(await screen.findByLabelText(/I approve only/));
        view.entries = [record('two')];
        view.token = 'v2';
        fireEvent.click(screen.getByRole('button', {name: 'Reload memory'}));
        expect(await screen.findByText(/Choose another proposal/)).toBeVisible();
        expect(screen.queryByLabelText(/I approve only/)).toBeNull();
        expect(invoke.mock.calls.filter(([input]) => input.op === 'guidance')).toHaveLength(1);
        fireEvent.click(within(screen.getByRole('group', {name: 'Knowledge proposals'})).getByRole('button'));
        expect(await screen.findByLabelText(/I approve only/)).not.toBeChecked();
        expect(screen.getByLabelText('Proposed diff')).toHaveTextContent('+ two');
    } finally {window.electron = previous;}
});

test.each(['linked','unresolved','retired'])('release %s keeps the historical source out of review proposals',status=>{
    const source = record('released');
    const current = record('unaffected');
    expect(proposals([source,current])).toHaveLength(2);
    source.release = {status};
    expect(proposals([source,current]).map(item=>item.id)).toEqual(['unaffected']);
});
