import React from 'react';
import {fireEvent, render, screen} from '@testing-library/react';
import {ChangeReview, Checks, Execution, Handoff, SavedFileReply} from '../../../src/components/editor/AssistantFlow';

const changes = [{path: '/costs.ts', before: 'const cost = 1;', content: 'const cost = 0;'}];
const report = {attempt: 8, checks: [
    {id: 'build', label: 'Build', status: 'passed'},
    {id: 'tests', label: 'Tests', status: 'failed', detail: 'Expected 2 rows'},
    {id: 'types', label: 'Types', status: 'blocked'},
    {id: 'security', label: 'Dedicated security audit', status: 'not-run'},
]};

test('handoff and checks report the same evidence, preserve attempts and do not infer a security audit', () => {
    const go = jest.fn();
    const {rerender} = render(<Handoff changes={changes} go={go} ready report={report}/>);
    fireEvent.click(screen.getByRole('button', {name: '1 check failed · 1 blocked · 1 passed'}));
    expect(go).toHaveBeenCalledWith('Checks');
    expect(screen.queryByText('Apply proposed changes')).toBeNull();
    fireEvent.click(screen.getByRole('button', {name: 'Review 1 file'}));
    expect(go).toHaveBeenCalledWith('Review');
    rerender(<Checks reports={[report]}/>);
    expect(screen.getByLabelText('Verification attempt 8')).toHaveTextContent('Types: blocked');
    expect(screen.getByText('Expected 2 rows')).toBeVisible();
    expect(screen.getByText(/Dedicated security audit was not run/)).toBeVisible();
    rerender(<Handoff report={report} changes={changes} stale ready/>);
    expect(screen.queryByText(/check failed/)).toBeNull();
    expect(screen.getByText('Workspace changed')).toBeVisible();
});

test('saved file replies preserve boundaries and copy controls without flattening a bundle into prose', () => {
    render(<SavedFileReply content={'// FILE: /a.ts\nconst a = 1;\n// FILE: /b.ts\nconst b = 2;'}/>);
    expect(screen.getByRole('heading', {name: '/a.ts'})).toBeVisible();
    expect(screen.getByRole('heading', {name: '/b.ts'})).toBeVisible();
    expect(screen.getAllByRole('button', {name: 'Copy code'})).toHaveLength(2);
    expect(screen.getByRole('button', {name: 'Original assistant text'})).toHaveAttribute('aria-expanded', 'false');
});

test('review presents the diff and keeps checking independent from explicit application', () => {
    const onApply = jest.fn(), onCheck = jest.fn();
    const props = {ready: true, changes, onApply, onCheck};
    const {rerender} = render(<ChangeReview {...props}/>);
    expect(screen.getByLabelText('Proposed line changes')).toHaveTextContent('+ const cost = 0;');
    fireEvent.click(screen.getByText('Check proposal'));
    expect(onCheck).toHaveBeenCalledTimes(1);
    expect(onApply).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Apply proposed changes'));
    expect(onApply).toHaveBeenCalledTimes(1);
    rerender(<ChangeReview {...props} stale/>);
    expect(screen.getByRole('button', {name: 'Apply proposed changes'})).toBeDisabled();
});

test('execution distinguishes recorded failures, generated file counts, saved history and applied work', () => {
    const go = jest.fn();
    const entries = [{message: 'tsc failed', metadata: {operation: {label: 'Typecheck', state: 'failed'}}}];
    const {rerender} = render(<Execution go={go} entries={entries} running generation={{index: 2, total: 3}}/>);
    expect(screen.getByText('1 of 3 files complete')).toBeVisible();
    const failed = screen.getByRole('button', {name: /Typecheck Failed/});
    expect(failed).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(failed);
    expect(screen.getByText('tsc failed')).not.toBeVisible();
    rerender(<Execution completed go={go}/>);
    expect(screen.getByRole('heading', {name: 'Run complete'})).toBeVisible();
    expect(screen.queryByText('Set up this task')).toBeNull();
    rerender(<Execution canReview applied go={go}/>);
    expect(screen.getByRole('heading', {name: 'Changes applied'})).toBeVisible();
    fireEvent.click(screen.getByText('View changes'));
    expect(go).toHaveBeenCalledWith('Review');
    rerender(<Execution applied appliedLabel="View files" summary={{title: 'Workspace created'}} go={go}/>);
    expect(screen.getByRole('heading', {name: 'Workspace created'})).toBeVisible();
    expect(screen.getByRole('button', {name: 'View files'})).toBeVisible();
});
