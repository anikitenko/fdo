import React from 'react';
import {render, screen, fireEvent, within} from '@testing-library/react';
import MemoryHealth, {health, ReportView} from '../../../src/components/editor/MemoryHealth';
import {learningReport} from '../../../src/components/editor/utils/learningReports';

const source = (id, status = 'curated') => ({id, history: [{revision: 1, status, outcome: {task: 't'}}]});
const view = entries => ({enabled: true, count: entries.length, limits: {entries: 32}, entries,
    capacity: {records: entries.map(e => ({id: e.id, disabled: e.history[0].status === 'disabled',
        kind: 'verified', soon: e.id === 'one'}))}});

test('count only authorized current evidence and clear rows after deletion or scope changes', () => {
    const first = source('one');
    first.strategy = {status: 'draft'};
    first.links = [{relation: 'contradicts'}];
    first.evidenceSummary = {roots: [{id: 'one'}], uses: 2};
    const second = source('two');
    second.history[0].outcome.claim = 'stale';
    const state = view([first,second,source('three','disabled')]);
    expect(health(state)).toMatchObject({disabled: 1, expiring: 1, tasks: 1, roots: 1, pending: 1, conflicts: 1, stale: 1});
    expect(health({...state, error: 'locked'})).toBeUndefined();
    expect(health({...state, enabled: false})).toBeUndefined();
    const display = v => <MemoryHealth view={v} refreshed={1} context={{checks: [{id: 'one', revision: 1,
        status: 'unresolved', reason: 'source changed'}]}}/>;
    const {rerender} = render(display(state));
    expect(screen.getByText(/source changed/)).toBeTruthy();
    rerender(display(view([second])));
    expect(screen.queryByText(/Inspect one/)).toBeNull();
    rerender(display(view([])));
    expect(screen.getByText(/0 sources/)).toBeTruthy();
    rerender(display(view(Array.from({length: 32}, (_,i) => source(String(i))))));
    expect(screen.getByText(/32\/32 slots/)).toBeTruthy();
    rerender(display({...state, enabled: false}));
    expect(screen.queryByText(/Inspect two/)).toBeNull();
});

const rate = count => ({count, total: 4});
const arm = count => ({eventual: rate(count), technicalEventual: rate(3), conventionAgreement: rate(count),
    latencyMs: {perSuccess: 0}, costUSD: {perSuccess: null}});
const summary = {pairs: 4, excluded: 0, on: arm(3), off: arm(1), regressions: rate(1), complete: false,
    interruptions: {pairs: 1}, safetyReview: 'failed', meetsQualityThreshold: false};
test('distinguish technical outcomes, preference, regressions, interruption and unknown costs', () => {
    const data = {version: 2, suite: 'hard', mode: 'live', provider: 'codex-cli', model: 'fixture', summary};
    const report = learningReport({...data, rows: ['private marker']});
    expect(JSON.stringify(report)).not.toContain('private marker');
    render(<ReportView report={report}/>);
    expect(screen.getByRole('status').textContent).toMatch(/Regressions.*Safety review failed.*Quality rule failed.*Inconclusive/);
    expect(screen.getByText(/1 interruptions/)).toBeTruthy();
    const table = within(screen.getByRole('table'));
    expect(table.getAllByText('3/4')).toHaveLength(3);
    expect(table.getAllByText('Unavailable')).toHaveLength(2);
    expect(table.getAllByText('0')).toHaveLength(2);
    expect(() => learningReport({...data, version: 9})).toThrow();
    expect(() => learningReport({...data, summary: {...summary, pairs: 0}})).toThrow();
});

test('the four arms, checkpoints and table remain aligned with the versioned study', () => {
    const {report} = require('../../longitudinal/report.cjs');
    const data = report({}, []);
    const parsed = learningReport(data);
    render(<ReportView report={parsed}/>);
    expect(screen.getByRole('alert').textContent).toMatch(/1600 missing/);
    expect(screen.getAllByRole('row')).toHaveLength(21);
    expect(screen.getByRole('region').tabIndex).toBe(0);
    fireEvent.change(screen.getByRole('combobox'), {target: {value: '1'}});
    expect(screen.getByRole('table').textContent).toContain('local-json-1');
    data.pairs.AB.checkpoints[10].arms['11'].n = 3;
    expect(() => learningReport(data)).toThrow();
    expect(() => learningReport({...data, study: 'unrelated'})).toThrow();
});
