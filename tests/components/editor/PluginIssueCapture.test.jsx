import React from 'react';
import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import PluginIssueCaptureHost from '../../../src/components/editor/PluginIssueCaptureHost';
import PluginIssueCaptureForm from '../../../src/components/editor/PluginIssueCaptureForm';
import {clearPluginIssueCapture, openPluginIssueCapture} from '../../../src/components/editor/utils/pluginIssueCapture';
import {createPluginIssueEvidenceFixtureClient, createPluginIssueFixtureClient} from '../../fixtures/plugin-issues/workspace-fixture';

beforeEach(() => {
    localStorage.clear();
    clearPluginIssueCapture();
});

function clients() {
    const client = createPluginIssueFixtureClient([]);
    return {client, evidenceClient: createPluginIssueEvidenceFixtureClient(client, [])};
}

async function openCapture(seed, extras = {}) {
    const pair = extras.clients || clients();
    const view = render(<PluginIssueCaptureHost workspace={extras.workspace || 'sandbox_rose'}
        pluginName={extras.pluginName || 'Rose Calculator'} client={pair.client} evidenceClient={pair.evidenceClient}
        currentWorkspace={extras.currentWorkspace || extras.workspace || 'sandbox_rose'}
        onOpenIssue={extras.onOpenIssue}/>);
    openPluginIssueCapture(seed);
    await screen.findByRole('form', {name: 'Capture issue'});
    return {...view, ...pair};
}

test('each source opens the shared form with plugin, source and a title-only save', async () => {
    const sources = [
        {source: 'preview', originId: 'preview:keypad', title: 'History covers equals', excerpt: 'History drawer covers equals'},
        {source: 'build', originId: 'build:1', title: 'Build failed', excerpt: 'Compiler error'},
        {source: 'test', originId: 'test:1', title: 'Test failed', excerpt: 'Expected 0.3'},
        {source: 'conversation', originId: 'msg:1', title: 'The sum drifted', excerpt: 'The sum drifted'},
        {source: 'review', originId: 'review:1', title: 'Decimal drift', excerpt: 'Finding evidence'},
    ];
    for (const seed of sources) {
        const pair = clients();
        const view = await openCapture({...seed, pluginName: 'Rose Calculator'}, {clients: pair});
        expect(screen.getByText('Plugin · Rose Calculator')).toBeVisible();
        expect(screen.getByLabelText('Title')).toHaveValue(seed.title);
        fireEvent.click(screen.getByRole('button', {name: 'Save issue'}));
        expect(await screen.findByRole('heading', {name: 'Issue saved'})).toBeVisible();
        expect((await pair.client.command({op: 'list'})).issues).toHaveLength(1);
        view.unmount();
        clearPluginIssueCapture();
    }
});

test('selecting one finding leaves the others unused and redacts proposed evidence', async () => {
    const pair = clients();
    await openCapture({
        source: 'review',
        originId: 'review:decimal',
        title: 'Decimal drift',
        excerpt: 'token=abc123 observed 0.30000000000000004',
        evidence: [{kind: 'review_excerpt', excerpt: 'token=abc123 observed 0.30000000000000004', source: 'review:decimal'}],
    }, {clients: pair});
    expect(screen.getByText(/\[redacted\]/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', {name: 'Show original'}));
    expect(screen.getByRole('region', {name: 'Evidence picker'}).querySelector('pre')).toHaveTextContent('token=abc123');
    fireEvent.click(screen.getByRole('button', {name: 'Redact'}));
    fireEvent.click(screen.getByRole('button', {name: 'Save issue'}));
    expect(await screen.findByRole('heading', {name: 'Issue saved'})).toBeVisible();
    const issues = (await pair.client.command({op: 'list'})).issues;
    expect(issues).toHaveLength(1);
    expect(issues[0].title).toBe('Decimal drift');
});

test('screenshot capture requires a deliberate selection and preview', async () => {
    await openCapture({source: 'manual', originId: 'manual:note', title: 'Manual note'});
    const file = new File(['png'], 'calc.png', {type: 'image/png'});
    fireEvent.change(screen.getByLabelText('Select screenshot'), {target: {files: [file]}});
    expect(await screen.findByRole('group', {name: 'Screenshot preview'})).toBeVisible();
    expect(screen.queryByAltText('calc.png')).toBeVisible();
    fireEvent.click(screen.getByRole('button', {name: 'Use screenshot'}));
    expect(screen.getByAltText('calc.png')).toBeVisible();
});

test('repeat capture offers add evidence or a distinct report and cancel creates nothing', async () => {
    const pair = clients();
    const first = await openCapture({
        source: 'conversation', originId: 'msg:sum', title: 'The sum drifted', excerpt: 'The sum drifted',
    }, {clients: pair});
    fireEvent.click(screen.getByRole('button', {name: 'Save issue'}));
    expect(await screen.findByRole('heading', {name: 'Issue saved'})).toBeVisible();
    fireEvent.click(screen.getByRole('button', {name: 'Return'}));
    first.unmount();
    clearPluginIssueCapture();

    const linked = await openCapture({
        source: 'conversation', originId: 'msg:sum', title: 'The sum drifted', excerpt: 'The sum drifted',
    }, {clients: pair});
    expect(await screen.findByText(/already linked to #1/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', {name: 'Add evidence'}));
    fireEvent.click(screen.getByRole('button', {name: 'Add evidence'}));
    expect(await screen.findByRole('heading', {name: 'Issue saved'})).toBeVisible();
    expect((await pair.client.command({op: 'list'})).issues).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', {name: 'Return'}));
    linked.unmount();
    clearPluginIssueCapture();
    await openCapture({
        source: 'conversation', originId: 'msg:sum', title: 'The sum drifted', excerpt: 'The sum drifted',
    }, {clients: pair});
    expect(await screen.findByText(/already linked to #1/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', {name: 'Create distinct report'}));
    fireEvent.change(screen.getByLabelText('Title'), {target: {value: 'Distinct sum report'}});
    fireEvent.click(screen.getByRole('button', {name: 'Save issue'}));
    expect(await screen.findByRole('heading', {name: 'Issue saved'})).toBeVisible();
    expect((await pair.client.command({op: 'list'})).issues).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', {name: 'Return'}));
    clearPluginIssueCapture();
    openPluginIssueCapture({source: 'manual', originId: 'cancel', title: 'Do not save'});
    expect(await screen.findByLabelText('Title')).toHaveValue('Do not save');
    fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));
    await waitFor(() => expect(screen.queryByRole('form', {name: 'Capture issue'})).toBeNull());
    expect((await pair.client.command({op: 'list'})).issues).toHaveLength(2);
});

test('plugin switch mid-form keeps the origin draft and a save failure stays retryable', async () => {
    const pair = clients();
    const view = await openCapture({
        source: 'preview', originId: 'preview:switch', title: 'Preview problem', workspace: 'sandbox_rose',
    }, {clients: pair, workspace: 'sandbox_rose', currentWorkspace: 'sandbox_rose'});
    view.rerender(<PluginIssueCaptureHost workspace="sandbox_rose" pluginName="Rose Calculator"
        client={pair.client} evidenceClient={pair.evidenceClient} currentWorkspace="sandbox_finops"/>);
    expect(await screen.findByText(/plugin changed during capture/i)).toBeVisible();
    fireEvent.click(screen.getByRole('button', {name: 'Save issue'}));
    expect((await pair.client.command({op: 'list'})).issues).toHaveLength(0);

    view.rerender(<PluginIssueCaptureHost workspace="sandbox_rose" pluginName="Rose Calculator"
        client={pair.client} evidenceClient={pair.evidenceClient} currentWorkspace="sandbox_rose"/>);
    pair.client.failNext({ok: false, code: 'io_failed', error: 'The issue could not be saved.'});
    fireEvent.click(screen.getByRole('button', {name: 'Save issue'}));
    expect(await screen.findByRole('alert')).toHaveTextContent('The issue could not be saved.');
    expect(screen.getByLabelText('Title')).toHaveValue('Preview problem');
    fireEvent.click(screen.getByRole('button', {name: 'Save issue'}));
    expect(await screen.findByRole('heading', {name: 'Issue saved'})).toBeVisible();
});

test('retry after a later evidence failure finishes without duplicating the issue', async () => {
    const pair = clients();
    let captures = 0;
    const evidenceClient = {
        command: async payload => {
            if (payload.op === 'capture') {
                captures += 1;
                if (captures === 2) return {ok: false, error: 'Evidence could not be saved. The draft is still here.'};
            }
            return pair.evidenceClient.command(payload);
        },
        subscribe: pair.evidenceClient.subscribe.bind(pair.evidenceClient),
    };
    await openCapture({
        source: 'preview', originId: 'preview:partial', title: 'Partial preview',
        evidence: [
            {id: '11111111-1111-4111-8111-111111111111', kind: 'diagnostic', excerpt: 'first excerpt'},
            {id: '22222222-2222-4222-8222-222222222222', kind: 'diagnostic', excerpt: 'second excerpt'},
        ],
    }, {clients: {client: pair.client, evidenceClient}});
    fireEvent.click(screen.getByRole('button', {name: 'Save issue'}));
    expect(await screen.findByRole('alert')).toHaveTextContent('Evidence could not be saved.');
    fireEvent.click(screen.getByRole('button', {name: 'Save issue'}));
    expect(await screen.findByRole('heading', {name: 'Issue saved'})).toBeVisible();
    const issues = (await pair.client.command({op: 'list'})).issues;
    expect(issues).toHaveLength(1);
    expect((await pair.evidenceClient.command({op: 'list', issueId: issues[0].id})).evidence).toHaveLength(2);
});

test('double activation saves one issue and capture never calls a provider', async () => {
    const pair = clients();
    const smartMode = jest.fn();
    window.electron = window.electron || {};
    window.electron.aiCodingAgent = {...window.electron.aiCodingAgent, smartMode};
    await openCapture({source: 'test', originId: 'test:double', title: 'Expected 0.3'}, {clients: pair});
    const save = screen.getByRole('button', {name: 'Save issue'});
    fireEvent.click(save);
    fireEvent.click(save);
    expect(await screen.findByRole('heading', {name: 'Issue saved'})).toBeVisible();
    expect((await pair.client.command({op: 'list'})).issues).toHaveLength(1);
    expect(smartMode).not.toHaveBeenCalled();
});

test('cancel restores the unsent prompt and expired evidence stays reviewable', async () => {
    const prompt = document.createElement('textarea');
    prompt.id = 'prompt-input';
    prompt.value = 'Keep this unsent prompt';
    document.body.appendChild(prompt);
    prompt.focus();
    prompt.setSelectionRange(5, 9);
    const pair = clients();
    await openCapture({
        source: 'preview', originId: 'preview:expired', title: 'Expired preview',
        excerpt: 'History covers equals', expired: true,
        evidence: [{kind: 'diagnostic', excerpt: 'History covers equals', expired: true}],
    }, {clients: pair});
    expect(screen.getByText('Evidence from this source expired. Review the draft before saving.')).toBeVisible();
    fireEvent.click(screen.getByRole('button', {name: 'Save issue'}));
    expect((await pair.client.command({op: 'list'})).issues).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', {name: 'Remove'}));
    fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));
    await waitFor(() => expect(screen.queryByRole('form', {name: 'Capture issue'})).toBeNull());
    expect(prompt.value).toBe('Keep this unsent prompt');
    expect(prompt.selectionStart).toBe(5);
    expect(document.activeElement).toBe(prompt);
    prompt.remove();
});

test('shared form stays keyboard accessible', () => {
    render(<PluginIssueCaptureForm pluginName="Rose Calculator" sourceLabel="Manual"
        draft={{title: '', observed: '', expected: '', priority: 'normal', paths: '', source: 'manual'}}
        evidence={[]} onChange={() => {}} onSubmit={() => {}} onCancel={() => {}}/>);
    const title = screen.getByLabelText('Title');
    title.focus();
    expect(title).toHaveFocus();
    expect(screen.getByRole('button', {name: 'Save issue'})).toBeEnabled();
    expect(screen.getByRole('button', {name: 'Cancel'})).toBeEnabled();
});

test('file completion edits only the active line, skips selected and non-project paths, and preserves manual input', () => {
    const submit = jest.fn();
    function Form() {
        const [paths, setPaths] = React.useState('');
        return <PluginIssueCaptureForm draft={{title:'Test', observed:'', expected:'', priority:'normal', paths}}
            files={['/src/key.ts', '/tests/key.ts', '/src/key.ts', '/dist/key.ts', '/node_modules/key.ts',
                '/nested/node_modules/key.ts', '/.git/key', '/../key', {path:'/keypad.ts', content:'Private draft'}]}
            onChange={fields => setPaths(fields.paths)} onSubmit={submit}/>;
    }
    render(<Form/>);
    const input = screen.getByLabelText('File paths');
    const value = 'src/key.ts\nKEY\nother.ts';
    fireEvent.change(input, {target:{value, selectionStart:14, selectionEnd:14}});
    const options = screen.getAllByRole('option').filter(option => option.tagName === 'BUTTON');
    expect(options.map(node => node.textContent)).toEqual(['keypad.ts', 'tests/key.ts']);
    expect(screen.queryByText('Private draft')).toBeNull();
    fireEvent.keyDown(input, {key:'ArrowUp'});
    expect(input).toHaveAttribute('aria-activedescendant', options[1].id);
    fireEvent.keyDown(input, {key:'Enter'});
    expect(input).toHaveValue('src/key.ts\ntests/key.ts\nother.ts');
    expect(input.selectionStart).toBe('src/key.ts\ntests/key.ts'.length);
    expect(screen.queryByRole('listbox')).toBeNull();
    fireEvent.change(input, {target:{value:'new/file.ts'}});
    expect(input).toHaveValue('new/file.ts');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(submit).not.toHaveBeenCalled();
});
