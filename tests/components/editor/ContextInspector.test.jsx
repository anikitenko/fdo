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

test('context recovery edits a retained request and requires an unchanged destination before sending', () => {
    const recovery = {originalPrompt: 'Original request', prompt: 'Original request', projectScope: 'targeted',
        budget: {requiredBytes: 12000, contextTokens: 8192, responseTokens: 2048, maxInputBytes: 18000},
        includeConversation: false, includeDiagnostics: false};
    const onRecoveryChange = jest.fn();
    const onRecoverySend = jest.fn();
    const renderRecovery = matches => <ContextInspector policy={{receipts: [], value: {mode: 'solo'}}} draft={draft}
        report={report}
        contextRecovery={recovery} assistant={{name: 'Compact', model: 'small-context'}}
        recoveryDestinationMatches={matches} onRecoveryChange={onRecoveryChange} onRecoverySend={onRecoverySend}
        onRecoveryCancel={jest.fn()} backLabel="Back to task"/>;
    const {rerender} = render(renderRecovery(true));
    expect(screen.getByText(/reserves 2,048 tokens/)).toBeVisible();
    expect(screen.getByText('Original request (kept in conversation history)')).toBeVisible();
    fireEvent.change(screen.getByLabelText('Revised request'), {target: {value: 'Fix one issue in /view.ts'}});
    expect(onRecoveryChange).toHaveBeenCalledWith({prompt: 'Fix one issue in /view.ts'});
    fireEvent.change(screen.getByLabelText('Project file context'), {target: {value: 'none'}});
    expect(onRecoveryChange).toHaveBeenCalledWith({projectScope: 'none'});
    fireEvent.click(screen.getByLabelText('Include earlier conversation and replies'));
    expect(onRecoveryChange).toHaveBeenCalledWith({includeConversation: true, summaryApplied: false});
    fireEvent.click(screen.getByRole('button', {name: 'Review and send to Compact'}));
    expect(onRecoverySend).toHaveBeenCalledTimes(1);

    rerender(renderRecovery(false));
    expect(screen.getByRole('alert')).toHaveTextContent(/settings changed/);
    expect(screen.getByRole('button', {name: 'Review and send to Compact'})).toBeDisabled();
});

test('conversation summary is a single explicit action, must be reviewed, and replaces raw history only after acceptance', () => {
    const recovery = {originalPrompt: 'Repair one issue', prompt: 'Repair one issue', projectScope: 'targeted',
        historyContext: 'Earlier saved review and findings', includeConversation: false, includeDiagnostics: false,
        summary: '', summaryApplied: false, compressionUsed: false};
    const onRecoveryChange = jest.fn();
    const onRecoveryCompress = jest.fn();
    const renderRecovery = (value = recovery) => <ContextInspector policy={{receipts: [], value: {mode: 'solo'}}}
        draft={draft} report={report} contextRecovery={value} assistant={{name: 'Compact'}} recoveryDestinationMatches
        onRecoveryChange={onRecoveryChange} onRecoveryCompress={onRecoveryCompress} onRecoverySend={jest.fn()}
        onRecoveryCancel={jest.fn()} backLabel="Back to task"/>;
    const {rerender} = render(renderRecovery());

    fireEvent.click(screen.getByRole('button', {name: /Summarize earlier conversation · 1 request to Compact/}));
    expect(onRecoveryCompress).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', {name: /Review and send to Compact/})).toBeEnabled();

    rerender(renderRecovery({...recovery, summary: 'The saved review confirmed one wiring issue.', summaryOmittedCharacters: 120,
        compressionUsed: true}));
    expect(screen.getByLabelText(/Summary preview/)).toHaveValue('The saved review confirmed one wiring issue.');
    expect(screen.getByText(/oldest 120 characters were omitted/)).toBeVisible();
    fireEvent.change(screen.getByLabelText(/Summary preview/), {target: {value: 'Reviewed summary, edited by developer.'}});
    expect(onRecoveryChange).toHaveBeenCalledWith({summary: 'Reviewed summary, edited by developer.', summaryApplied: false});
    fireEvent.click(screen.getByRole('button', {name: 'Use this summary'}));
    expect(onRecoveryChange).toHaveBeenCalledWith({summaryApplied: true, includeConversation: false});

    rerender(renderRecovery({...recovery, summary: 'The saved review confirmed one wiring issue.', summaryApplied: true,
        compressionUsed: true}));
    expect(screen.getByLabelText(/Use the reviewed summary/)).toBeChecked();
    expect(screen.getByLabelText(/Use the reviewed summary/)).toBeDisabled();
    expect(screen.queryByRole('button', {name: /Summarize earlier conversation/})).not.toBeInTheDocument();
});
