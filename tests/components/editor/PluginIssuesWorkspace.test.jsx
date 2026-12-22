import React from 'react';
import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import PluginIssuesWorkspace from '../../../src/components/editor/PluginIssuesWorkspace';
import AiTaskWorkspace from '../../../src/components/editor/AiTaskWorkspace';
import {
    AWS_FINOPS_ISSUES,
    ROSE_CALCULATOR_ISSUES,
    createPluginIssueFixtureClient,
    createPluginIssueWorkspaceClients,
} from '../../fixtures/plugin-issues/workspace-fixture';
import {writePluginIssuesUi} from '../../../src/components/editor/utils/pluginIssuesWorkspace';

jest.mock('../../../src/components/editor/utils/VirtualFS', () => ({aiCodingBusy: false, pluginName: 'Rose Calculator'}));
jest.mock('../../../src/components/editor/AiCodingAgentPanel.jsx', () => function MockPanel() {
    const React = require('react');
    const [draft, setDraft] = React.useState('Keep composer draft');
    return <input aria-label="Draft" value={draft} onChange={event => setDraft(event.target.value)}/>;
});

beforeEach(() => localStorage.clear());

async function ready(client, props = {}) {
    const view = render(<PluginIssuesWorkspace workspace={props.workspace || 'sandbox_rose'}
        pluginName={props.pluginName || 'Rose Calculator'} client={client} evidenceClient={props.evidenceClient}
        persist={props.persist !== false} layout={props.layout || 'wide'} onBackToTasks={props.onBackToTasks}/>);
    await waitFor(() => expect(screen.queryByText('Loading issues')).not.toBeInTheDocument());
    return view;
}

test('shows counted filters, compact rows and hides empty optional detail sections', async () => {
    const {client, evidenceClient} = createPluginIssueWorkspaceClients();
    await ready(client, {evidenceClient});
    const filters = screen.getByRole('group', {name: 'Issue filters'});
    expect(within(filters).getByRole('button', {name: /Active/})).toHaveTextContent('5');
    expect(within(filters).getByRole('button', {name: /Queue/})).toHaveTextContent('2');
    expect(within(filters).getByRole('button', {name: /Review/})).toHaveTextContent('1');
    expect(within(filters).getByRole('button', {name: /Closed/})).toHaveTextContent('1');
    fireEvent.click(screen.getByRole('button', {name: /Second decimal point/}));
    expect(screen.getByRole('heading', {name: 'Second decimal point is accepted'})).toBeVisible();
    expect(screen.queryByRole('heading', {name: 'What happened'})).toBeNull();
    expect(screen.queryByRole('heading', {name: 'Acceptance criteria'})).toBeNull();
    expect(screen.getByRole('heading', {name: 'Reproduction'})).toBeVisible();
    expect(screen.getAllByText('Queued').length).toBeGreaterThan(0);
});

test('keyboard create, edit, search, details and back keep the selected issue', async () => {
    const client = createPluginIssueFixtureClient([]);
    await ready(client, {persist: false});
    expect(screen.getByRole('heading', {name: 'No issues yet'})).toBeVisible();
    expect(screen.queryByText('Select an issue')).toBeNull();
    const create = screen.getByRole('button', {name: 'New issue'});
    create.focus();
    fireEvent.keyDown(create, {key: 'Enter'});
    fireEvent.click(create);
    const title = screen.getByLabelText('Title');
    title.focus();
    fireEvent.change(title, {target: {value: 'Title only capture'}});
    const save = screen.getByRole('button', {name: 'Save issue'});
    save.focus();
    fireEvent.click(save);
    expect(await screen.findByRole('heading', {name: 'Issue saved'})).toBeVisible();
    fireEvent.click(screen.getByRole('button', {name: 'Open issue'}));
    expect(await screen.findByRole('heading', {name: 'Title only capture'})).toBeVisible();
    const edit = screen.getByRole('button', {name: 'Edit issue'});
    edit.focus();
    fireEvent.click(edit);
    fireEvent.change(screen.getByLabelText('Title'), {target: {value: 'Title only capture edited'}});
    fireEvent.change(screen.getByLabelText('What happened'), {target: {value: 'The sum drifted.'}});
    const saveEdit = screen.getByRole('button', {name: 'Save changes'});
    saveEdit.focus();
    fireEvent.click(saveEdit);
    expect(await screen.findByRole('heading', {name: 'Title only capture edited'})).toBeVisible();
    expect(screen.getByText('The sum drifted.')).toBeVisible();
    const search = screen.getByLabelText('Search issues');
    search.focus();
    fireEvent.change(search, {target: {value: 'missing'}});
    expect(screen.getByRole('heading', {name: 'No matching issues'})).toBeVisible();
    const clear = screen.getByRole('button', {name: 'Clear search'});
    clear.focus();
    fireEvent.click(clear);
    expect(search).toHaveValue('');
    expect(search).toHaveFocus();
    fireEvent.change(search, {target: {value: 'edited'}});
    const row = screen.getByRole('button', {name: /Title only capture edited/});
    row.focus();
    fireEvent.click(row);
    expect(screen.getByRole('heading', {name: 'Title only capture edited'})).toBeVisible();
});

test('narrow layout uses Back to issues and restores search, selection and focus', async () => {
    const {client, evidenceClient} = createPluginIssueWorkspaceClients();
    await ready(client, {layout: 'narrow', persist: false, evidenceClient});
    fireEvent.change(screen.getByLabelText('Search issues'), {target: {value: '0.1'}});
    const row = screen.getByRole('button', {name: /0\.1 \+ 0\.2/});
    row.focus();
    fireEvent.click(row);
    expect(screen.getByRole('button', {name: 'Back to issues'})).toBeVisible();
    expect(screen.queryByLabelText('Search issues')).toBeNull();
    fireEvent.click(screen.getByRole('button', {name: 'Back to issues'}));
    expect(screen.getByLabelText('Search issues')).toHaveValue('0.1');
    expect(screen.getByRole('button', {name: /0\.1 \+ 0\.2/})).toHaveAttribute('aria-current', 'true');
    await waitFor(() => expect(screen.getByRole('button', {name: /0\.1 \+ 0\.2/})).toHaveFocus());
});

test('a long path, a stale edit conflict and a recoverable load error stay inspectable', async () => {
    const {client, evidenceClient} = createPluginIssueWorkspaceClients();
    await ready(client, {persist: false, evidenceClient});
    fireEvent.click(screen.getByRole('button', {name: /Long path stays readable/}));
    expect(screen.getAllByText('src/features/calculator/history/panels/overflow/really-long-file-name-for-wrapping.js').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', {name: 'Edit issue'}));
    fireEvent.change(screen.getByLabelText('Title'), {target: {value: 'Unsaved long path'}});
    const current = client.snapshot().find(issue => issue.number === 6);
    current.revision += 1;
    current.title = 'Saved elsewhere';
    client.replace(client.snapshot().map(issue => issue.number === 6 ? current : issue));
    fireEvent.click(screen.getByRole('button', {name: 'Save changes'}));
    expect(await screen.findByText(/draft is still here/i)).toBeVisible();
    expect(screen.getByLabelText('Title')).toHaveValue('Unsaved long path');
    client.failNext({ok: false, code: 'io_failed', error: 'Plugin issues could not be loaded.'});
    fireEvent.click(screen.getByRole('button', {name: 'Keep draft on latest revision'}));
});

test('saving a new issue keeps unsaved edits on another issue', async () => {
    const {client, evidenceClient} = createPluginIssueWorkspaceClients();
    await ready(client, {persist: false, evidenceClient});
    fireEvent.click(screen.getByRole('button', {name: /Second decimal point/}));
    fireEvent.click(screen.getByRole('button', {name: 'Edit issue'}));
    fireEvent.change(screen.getByLabelText('Title'), {target: {value: 'Unsaved decimal draft'}});
    fireEvent.click(screen.getByRole('button', {name: 'New issue'}));
    fireEvent.change(screen.getByLabelText('Title'), {target: {value: 'Fresh title only'}});
    fireEvent.click(screen.getByRole('button', {name: 'Save issue'}));
    expect(await screen.findByRole('heading', {name: 'Issue saved'})).toBeVisible();
    fireEvent.click(screen.getByRole('button', {name: 'Open issue'}));
    expect(await screen.findByRole('heading', {name: 'Fresh title only'})).toBeVisible();
    fireEvent.click(screen.getByRole('button', {name: /Second decimal point/}));
    fireEvent.click(screen.getByRole('button', {name: 'Edit issue'}));
    expect(screen.getByLabelText('Title')).toHaveValue('Unsaved decimal draft');
});

test('Rose Calculator and AWS FinOps keep separate issue lists and drafts', async () => {
    const rose = createPluginIssueFixtureClient(ROSE_CALCULATOR_ISSUES);
    const finops = createPluginIssueFixtureClient(AWS_FINOPS_ISSUES);
    const {rerender} = await ready(rose, {workspace: 'sandbox_rose', pluginName: 'Rose Calculator'});
    fireEvent.click(screen.getByRole('button', {name: 'New issue'}));
    fireEvent.change(screen.getByLabelText('Title'), {target: {value: 'Rose draft'}});
    rerender(<PluginIssuesWorkspace key="sandbox_finops" workspace="sandbox_finops" pluginName="AWS FinOps" client={finops} layout="wide"/>);
    expect(await screen.findByText('AWS FinOps')).toBeVisible();
    expect(await screen.findByRole('button', {name: /Zero-cost AWS services/})).toBeVisible();
    expect(screen.queryByRole('button', {name: /0\.1 \+ 0\.2/})).toBeNull();
    rerender(<PluginIssuesWorkspace key="sandbox_rose" workspace="sandbox_rose" pluginName="Rose Calculator" client={rose} layout="wide"/>);
    expect(await screen.findByText('Rose Calculator')).toBeVisible();
    expect(screen.getByLabelText('Title')).toHaveValue('Rose draft');
});

test('two windows reflect a committed edit from the shared fixture store', async () => {
    const {client, evidenceClient} = createPluginIssueWorkspaceClients();
    render(<>
        <PluginIssuesWorkspace workspace="editor" pluginName="Rose Calculator" client={client}
            evidenceClient={evidenceClient} persist={false} layout="wide"/>
        <PluginIssuesWorkspace workspace="companion" pluginName="Rose Calculator" client={client}
            evidenceClient={evidenceClient} persist={false} layout="wide"/>
    </>);
    await waitFor(() => expect(screen.getAllByRole('button', {name: /0\.1 \+ 0\.2/})).toHaveLength(2));
    const editor = screen.getAllByRole('region', {name: 'Issues'})[0];
    fireEvent.click(within(editor).getByRole('button', {name: /0\.1 \+ 0\.2/}));
    fireEvent.click(within(editor).getByRole('button', {name: 'Edit issue'}));
    fireEvent.change(within(editor).getByLabelText('Title'), {target: {value: 'Committed from the editor'}});
    fireEvent.click(within(editor).getByRole('button', {name: 'Save changes'}));
    await waitFor(() => expect(screen.getAllByRole('button', {name: /Committed from the editor/})).toHaveLength(2));
});

test('loading and retryable errors are distinct from an empty plugin', async () => {
    const client = createPluginIssueFixtureClient([]);
    client.delayList(30);
    render(<PluginIssuesWorkspace workspace="loading" pluginName="Rose Calculator" client={client} persist={false} layout="wide"/>);
    expect(screen.getByText('Loading issues')).toBeVisible();
    expect(await screen.findByRole('heading', {name: 'No issues yet'})).toBeVisible();
    client.failNext({ok: false, code: 'io_failed', error: 'Plugin issues could not be loaded.'});
    const failing = createPluginIssueFixtureClient([]);
    failing.failNext({ok: false, code: 'io_failed', error: 'Plugin issues could not be loaded.'});
    render(<PluginIssuesWorkspace workspace="error" pluginName="Rose Calculator" client={failing} persist={false} layout="wide"/>);
    expect(await screen.findByText('Plugin issues could not be loaded.')).toBeVisible();
    fireEvent.click(screen.getByRole('button', {name: 'Retry'}));
    expect(await screen.findByRole('heading', {name: 'No issues yet'})).toBeVisible();
});

test('opening Issues keeps the compact monitor path and the composer draft', async () => {
    const {client, evidenceClient} = createPluginIssueWorkspaceClients();
    window.electron = window.electron || {};
    window.electron.aiCodingAgent = {
        pluginIssues: command => client.command(command),
        onPluginIssuesChanged: callback => client.subscribe(callback),
        pluginIssueEvidence: command => evidenceClient.command(command),
        onPluginIssueEvidenceChanged: callback => evidenceClient.subscribe(callback),
        setActivity: jest.fn(),
    };
    const monitor = document.createElement('div');
    document.body.appendChild(monitor);
    const showAssistant = jest.fn();
    render(<AiTaskWorkspace workspace="sandbox_rose" visible monitor={monitor} showAssistant={showAssistant}/>);
    fireEvent.change(screen.getByLabelText('Draft'), {target: {value: 'Unsent composer'}});
    fireEvent.click(within(screen.getByLabelText('Assistant tasks')).getByRole('button', {name: 'Issues'}));
    expect(showAssistant).toHaveBeenCalled();
    expect(await screen.findByRole('heading', {name: 'Issues'})).toBeVisible();
    expect(within(monitor).queryByLabelText('Search issues')).toBeNull();
    fireEvent.click(screen.getByRole('button', {name: 'Back to tasks'}));
    expect(screen.getByLabelText('Draft')).toHaveValue('Unsent composer');
    writePluginIssuesUi('sandbox_rose', {surface: 'tasks'});
    monitor.remove();
});

test('issue detail inspects private evidence and can remove, replace, relink or omit it', async () => {
    const {client, evidenceClient} = createPluginIssueWorkspaceClients();
    await ready(client, {persist: false, evidenceClient});
    fireEvent.click(screen.getByRole('button', {name: /0\.1 \+ 0\.2/}));
    expect(await screen.findByRole('heading', {name: 'Evidence'})).toBeVisible();
    expect(await screen.findByAltText('Calculator showing 0.30000000000000004')).toBeVisible();
    expect(screen.getByText('Excluded. Evidence stays local.')).toBeVisible();
    expect(screen.getByText('Local preview does not send a provider request.')).toBeVisible();
    expect(screen.queryByRole('button', {name: /capture/i})).toBeNull();
    fireEvent.click(screen.getByRole('button', {name: 'Replace'}));
    fireEvent.change(screen.getByLabelText('Replace from workspace path'), {target: {value: 'src/calculator.js'}});
    fireEvent.click(screen.getByRole('button', {name: 'Replace evidence'}));
    expect(await screen.findByText(/replaced from src\/calculator\.js/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', {name: 'Remove'}));
    await waitFor(() => expect(screen.queryByRole('heading', {name: 'Evidence'})).toBeNull());
    expect(screen.getByRole('heading', {name: '0.1 + 0.2 shows 0.30000000000000004'})).toBeVisible();

    fireEvent.click(screen.getByRole('button', {name: /Long path stays readable/}));
    expect(await screen.findByText(/source moved/i)).toBeVisible();
    fireEvent.change(screen.getByLabelText('Relink path'), {target: {value: 'src/calculator.js'}});
    fireEvent.click(screen.getByRole('button', {name: 'Relink'}));
    await waitFor(() => expect(screen.queryByText(/source moved/i)).toBeNull());
    expect(screen.getByRole('heading', {name: 'Long path stays readable in the detail pane'})).toBeVisible();

    fireEvent.click(screen.getByRole('button', {name: /History panel overlaps the keypad/}));
    expect(await screen.findByText(/live source changed/i)).toBeVisible();
    fireEvent.click(screen.getByRole('button', {name: 'Use newer content'}));
    await waitFor(() => expect(screen.queryByText(/live source changed/i)).toBeNull());
    expect(screen.getByText('history drawer stays beside keypad')).toBeInTheDocument();
});

test('omitting moved evidence keeps the issue and its editable report', async () => {
    const {client, evidenceClient} = createPluginIssueWorkspaceClients();
    await ready(client, {persist: false, evidenceClient});
    fireEvent.click(screen.getByRole('button', {name: /Long path stays readable/}));
    expect(await screen.findByText(/source moved/i)).toBeVisible();
    fireEvent.click(screen.getByRole('button', {name: 'Omit'}));
    await waitFor(() => expect(screen.queryByRole('heading', {name: 'Evidence'})).toBeNull());
    expect(screen.getByRole('heading', {name: 'Long path stays readable in the detail pane'})).toBeVisible();
    fireEvent.click(screen.getByRole('button', {name: 'Edit issue'}));
    expect(screen.getByLabelText('Title')).toHaveValue('Long path stays readable in the detail pane');
});
