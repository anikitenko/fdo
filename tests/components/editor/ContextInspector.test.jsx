import React from 'react';
import {fireEvent, render, screen} from '@testing-library/react';
import ContextInspector from '../../../src/components/editor/ContextInspector';

const receipt = (id, revision, destination = 'Primary') => ({
    id, destination, kind: id === 'first' ? 'Initial request' : 'Retry',
    text: id + ' prompt', bytes: 52,
    items: [{source: 'request', action: 'included', revision, reason: id + ' source'}],
});
const first = receipt('first', 'one');
const retry = receipt('retry', 'two');
const draft = {...receipt('draft', 'draft'), draft: true};
const report = {
    destination: 'Primary · https://provider.test',
    items: [{source: 'request', action: 'included', revision: 'two', reason: 'retry evidence', bytes: 52}],
};
const inspector = (receipts, current = report) => <ContextInspector policy={{receipts, value: {mode: 'solo'}}}
    draft={draft} report={current} backLabel="Back to task">
    <p>Latest failure</p><p>Latest check</p><p>Latest citation</p>
</ContextInspector>;

test('only the matching latest receipt mounts the coding report and its evidence', () => {
    render(inspector([first, retry]));
    const picker = screen.getByLabelText('Inspect request');
    fireEvent.click(screen.getByRole('button', {name: /Latest request · Coding context/}));
    expect(screen.getByText(/retry evidence/)).toBeVisible();
    expect(screen.getAllByText(/^Latest (failure|check|citation)$/)).toHaveLength(3);
    fireEvent.click(screen.getByText('Request text'));
    for (const value of ['first', 'draft']) {
        fireEvent.change(picker, {target: {value}});
        expect(screen.getByText(value + ' prompt')).toBeVisible();
        expect(screen.queryByText(/Coding context|retry evidence|Latest failure|Latest check|Latest citation/)).toBeNull();
    }
    fireEvent.change(picker, {target: {value: 'retry'}});
    expect(screen.getByRole('button', {name: /Latest request · Coding context/})).toHaveAttribute('aria-expanded', 'false');
});

test('switching the included files unmounts both the previous list and its report', () => {
    const withFile = (request, source) => ({...request, items: [...request.items, {source, action:'included'}]});
    render(inspector([withFile(first, 'costs.ts'), withFile(retry, 'report.ts')]));
    expect(screen.getByText('report.ts')).toBeVisible();
    const picker = screen.getByLabelText('Inspect request');
    fireEvent.change(picker, {target: {value: 'first'}});
    expect(screen.getByText('costs.ts')).toBeVisible();
    expect(screen.queryByText('report.ts')).toBeNull();
    fireEvent.change(picker, {target: {value: 'draft'}});
    expect(screen.queryByText(/costs\.ts|report\.ts|retry evidence/)).toBeNull();
});

test('a different destination, an in-flight revision mismatch or an evicted selection cannot expose the current report', () => {
    const {rerender} = render(inspector([first]));
    expect(screen.queryByText(/retry evidence/)).toBeNull();
    rerender(inspector([receipt('retry', 'two', 'Backup')]));
    expect(screen.queryByText(/retry evidence/)).toBeNull();
    rerender(inspector([first, retry]));
    fireEvent.change(screen.getByLabelText('Inspect request'), {target: {value: 'first'}});
    rerender(inspector([retry]));
    expect(screen.getByLabelText('Inspect request')).toHaveValue('draft');
    expect(screen.queryByText(/retry evidence|Latest citation/)).toBeNull();
    rerender(inspector([]));
    expect(screen.getByText('Before dispatch')).toBeVisible();
    expect(screen.queryByText(/retry evidence/)).toBeNull();
});

test('plugin draft content remains available without a coding report', () => {
    render(<ContextInspector policy={{receipts: [], value: {mode: 'solo'}}} draft={draft} backLabel="Back to plugin">
        <span>Planned files</span>
    </ContextInspector>);
    expect(screen.getByText('Planned files')).toBeVisible();
});
