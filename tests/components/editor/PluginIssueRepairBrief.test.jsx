import React from 'react';
import {fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import PluginIssuesWorkspace from '../../../src/components/editor/PluginIssuesWorkspace';
import {
    AWS_FINOPS_ISSUES,
    ROSE_CALCULATOR_ISSUES,
    createPluginIssueWorkspaceClients,
    fixtureIssue,
} from '../../fixtures/plugin-issues/workspace-fixture';

const assistant = {
    id: 'coder', name: 'Local coder', provider: 'ollama', model: 'fixture-coder',
    baseUrl: 'http://127.0.0.1:11434', purpose: 'coding', default: true, contextLength: 32768,
    inputCapabilities: {provider: 'ollama', model: 'fixture-coder', imageSupport: 'supported'},
};
const textOnly = {
    ...assistant, id: 'text', name: 'Text coder', model: 'text-only',
    inputCapabilities: {provider: 'ollama', model: 'text-only', imageSupport: 'unsupported'},
};
const files = [
    {path: '/src/calculator.js', content: 'export function add(a, b) { return a + b; }'},
    {path: '/src/keys.js', content: 'export function accept(key) { return key; }'},
];

beforeEach(() => {
    localStorage.clear();
    global.fetch = jest.fn();
});

async function openBrief(props = {}) {
    const clients = props.clients || createPluginIssueWorkspaceClients(props.issues || ROSE_CALCULATOR_ISSUES);
    const view = render(<PluginIssuesWorkspace workspace="sandbox_rose" pluginName="Rose Calculator"
        client={clients.client} evidenceClient={clients.evidenceClient} persist={false} layout="wide"
        files={props.files || files} assistants={props.assistants || [assistant]}
        clipboard={props.clipboard} providerProbe={props.providerProbe}
        onLinkedRepair={props.onLinkedRepair} onOpenLinkedTask={props.onOpenLinkedTask}/>);
    await waitFor(() => expect(screen.queryByText('Loading issues')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', {name: props.issueName || /0\.1 \+ 0\.2/}));
    if (!props.issueName) await waitFor(() => expect(screen.queryByText('Loading evidence')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', {name: 'Ask AI to fix'}));
    expect(await screen.findByRole('region', {name: 'Repair brief'})).toBeVisible();
    return {...view, ...clients};
}

test('Ask AI to fix opens a reviewable brief and review or cancel makes zero provider calls', async () => {
    const probe = jest.fn();
    const linked = jest.fn();
    await openBrief({providerProbe: probe, onLinkedRepair: linked});
    expect(screen.getByRole('textbox', {name: 'Repair brief'}).value).toContain('0.1 and 0.2');
    expect(screen.getAllByText(/Issue revision/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Local coder/).length).toBeGreaterThan(0);
    expect(screen.getByRole('region', {name: 'Context inspector'})).toBeVisible();
    const brief = screen.getByRole('region', {name: 'Repair brief'});
    expect(within(brief).queryByText('Second decimal point is accepted')).toBeNull();
    expect(within(brief).queryByText(AWS_FINOPS_ISSUES[0].title)).toBeNull();
    expect(screen.getByRole('textbox', {name: 'Repair brief'}).value).not.toContain('Second decimal point');
    expect(screen.getByRole('textbox', {name: 'Repair brief'}).value).not.toContain(AWS_FINOPS_ISSUES[0].title);
    fireEvent.click(screen.getByRole('button', {name: 'Review brief'}));
    fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));
    expect(probe.mock.calls.map(call => call[0])).toEqual(['review', 'cancel']);
    expect(linked).not.toHaveBeenCalled();
    expect(global.fetch).not.toHaveBeenCalled();
});

test('title-only issues collect confirmed expectations before a fix', async () => {
    const issue = fixtureIssue({number: 1, title: 'Display looks wrong'});
    await openBrief({issues: [issue], issueName: /Display looks wrong/});
    expect(screen.getByText(/Proposed criteria, not yet confirmed/)).toBeVisible();
    expect(screen.getByRole('textbox', {name: 'Repair brief'}).value).toContain('Do not invent source evidence');
    fireEvent.change(screen.getByLabelText('Expected outcome'), {target: {value: 'Show a rounded sum.'}});
    fireEvent.click(screen.getByRole('button', {name: 'Confirm expected outcome'}));
    expect(screen.getByText('Developer-confirmed criteria')).toBeVisible();
    expect(screen.getByRole('textbox', {name: 'Repair brief'}).value).toContain('Show a rounded sum.');
});

test('copy brief reports success and clipboard failure', async () => {
    const clipboard = {writeText: jest.fn(async () => {})};
    await openBrief({clipboard});
    fireEvent.click(screen.getByRole('button', {name: 'Copy brief'}));
    expect(await screen.findByText('Brief copied.')).toBeVisible();
    clipboard.writeText.mockRejectedValueOnce(new Error('denied'));
    fireEvent.click(screen.getByRole('button', {name: 'Copy brief'}));
    expect(await screen.findByText(/Copy failed/)).toBeVisible();
});

test('text-only models require excluding an included screenshot', async () => {
    await openBrief({assistants: [textOnly]});
    fireEvent.click(await screen.findByRole('button', {name: 'Include evidence'}));
    expect(await screen.findByText(/This assistant accepts text only/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', {name: /Exclude Calculator showing/}));
    await waitFor(() => expect(screen.queryByText(/This assistant accepts text only/)).toBeNull());
});

test('small context windows offer excerpt and local summary controls', async () => {
    await openBrief({assistants: [{...assistant, contextLength: 300}]});
    fireEvent.click(await screen.findByRole('button', {name: 'Include evidence'}));
    expect(await screen.findByLabelText('Excerpt length')).toBeVisible();
    fireEvent.click(screen.getByRole('button', {name: 'Summarize optional content'}));
    expect(screen.getByLabelText('Optional summary')).toBeVisible();
    expect(global.fetch).not.toHaveBeenCalled();
});

test('stale review, changed path and destination refresh revalidate consent', async () => {
    const clients = createPluginIssueWorkspaceClients();
    const {rerender} = await openBrief({clients});
    fireEvent.click(screen.getByRole('button', {name: 'Review brief'}));
    const current = clients.client.snapshot().find(issue => issue.number === 1);
    current.revision += 1;
    clients.client.replace(clients.client.snapshot().map(issue => issue.number === 1 ? current : issue));
    fireEvent.click(screen.getByRole('button', {name: 'Confirm linked task'}));
    expect(await screen.findByText(/issue revision changed/i)).toBeVisible();

    clients.client.replace(ROSE_CALCULATOR_ISSUES);
    fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));
    fireEvent.click(await screen.findByRole('button', {name: 'Ask AI to fix'}));
    rerender(<PluginIssuesWorkspace workspace="sandbox_rose" pluginName="Rose Calculator"
        client={clients.client} evidenceClient={clients.evidenceClient} persist={false} layout="wide"
        files={files} assistants={[{...assistant, contextLength: 32768, modelMetadata: {checkedAt: 2}}]}/>);
    fireEvent.click(await screen.findByRole('button', {name: 'Review brief'}));
    expect(screen.getByRole('button', {name: 'Confirm linked task'})).toBeEnabled();
    rerender(<PluginIssuesWorkspace workspace="sandbox_rose" pluginName="Rose Calculator"
        client={clients.client} evidenceClient={clients.evidenceClient} persist={false} layout="wide"
        files={[{path: '/src/calculator.js', content: 'changed source'}, files[1]]} assistants={[assistant]}/>);
    fireEvent.click(screen.getByRole('button', {name: 'Confirm linked task'}));
    expect(await screen.findByText(/approved file changed/i)).toBeVisible();
});

test('confirmed submission creates one linked pending attempt and double submit stays idempotent', async () => {
    const linked = jest.fn();
    const {client} = await openBrief({onLinkedRepair: linked});
    fireEvent.click(screen.getByRole('button', {name: 'Review brief'}));
    const confirm = screen.getByRole('button', {name: 'Confirm linked task'});
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() => expect(linked).toHaveBeenCalledTimes(1));
    const issue = client.snapshot().find(item => item.number === 1);
    expect(issue.attempts).toHaveLength(1);
    expect(issue.attempts[0].status).toBe('pending');
    expect(issue.attempts[0].taskLink).toBe('linked');
    expect(linked.mock.calls[0][0].taskId).toBe(issue.attempts[0].taskId);
    expect(global.fetch).not.toHaveBeenCalled();
});

test('repeated activation returns to the same pending attempt', async () => {
    const open = jest.fn();
    const issue = fixtureIssue({
        ...ROSE_CALCULATOR_ISSUES[0],
        attempts: [{
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa9',
            taskId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb9',
            taskLink: 'linked', status: 'pending', issueRevisionAtStart: 1, createdAt: 1, updatedAt: 1,
        }],
    });
    const clients = createPluginIssueWorkspaceClients([issue]);
    render(<PluginIssuesWorkspace workspace="sandbox_rose" pluginName="Rose Calculator"
        client={clients.client} evidenceClient={clients.evidenceClient} persist={false} layout="wide"
        files={files} assistants={[assistant]} onOpenLinkedTask={open}/>);
    await waitFor(() => expect(screen.queryByText('Loading issues')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', {name: /0\.1 \+ 0\.2/}));
    fireEvent.click(screen.getByRole('button', {name: 'Open linked repair'}));
    fireEvent.click(screen.getByRole('button', {name: 'Open linked repair'}));
    expect(open).toHaveBeenCalledTimes(2);
    expect(open.mock.calls[0][0].taskId).toBe('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb9');
    expect(open.mock.calls[1][0].taskId).toBe(open.mock.calls[0][0].taskId);
});

test('review waits for an actual assistant before capturing the destination', async () => {
    const clients = createPluginIssueWorkspaceClients();
    const {rerender} = await openBrief({clients, assistants: []});
    expect(screen.getByRole('button', {name: 'Review brief'})).toBeDisabled();
    rerender(<PluginIssuesWorkspace workspace="sandbox_rose" pluginName="Rose Calculator"
        client={clients.client} evidenceClient={clients.evidenceClient} persist={false} layout="wide"
        files={files} assistants={[assistant]}/>);
    const review = screen.getByRole('button', {name: 'Review brief'});
    await waitFor(() => expect(review).toBeEnabled());
    fireEvent.click(review);
    expect(screen.getByRole('button', {name: 'Confirm linked task'})).toBeEnabled();
});

test('can inspect and remove automatically selected assertions before approving a linked task', async () => {
    const linked = jest.fn();
    await openBrief({files:[...files,
        {path:'/math.test.ts',content:"import {add} from './src/calculator';\ntest('sum', () => assert.equal(add(1,2),3));"},
        {path:'/theme.spec.js',content:'test("hidden", untouched);'}],onLinkedRepair:linked});
    const section = within(screen.getByRole('region',{name:'Regression tests'}));
    expect(section.getByText(/1 selected/)).toBeVisible();
    expect(section.getByText(/1 unrelated test file/)).toBeVisible();
    fireEvent.click(section.getByRole('button',{name:'Manage test context'}));
    expect(section.getByText('Direct import')).toBeVisible();
    fireEvent.click(section.getByRole('button',{name:/Inspect assertions/}));
    expect(screen.getByRole('region',{name:'Regression tests'})).toHaveTextContent('assert.equal');
    fireEvent.click(screen.getByRole('button',{name:'Review brief'}));
    fireEvent.click(section.getByRole('button',{name:'Exclude /math.test.ts'}));
    expect(section.getByText(/0 selected/)).toBeVisible();
    expect(screen.getByRole('button',{name:'Confirm linked task'})).toBeDisabled();
    fireEvent.click(section.getByRole('button',{name:'Include /math.test.ts'}));
    expect(section.getByText(/1 selected/)).toBeVisible();
    expect(linked).not.toHaveBeenCalled();
    expect(global.fetch).not.toHaveBeenCalled();
});

test('a changed test invalidates consent even when all editable sources are unchanged', async () => {
    const clients = createPluginIssueWorkspaceClients(ROSE_CALCULATOR_ISSUES);
    const linked = jest.fn();
    const testFile = {path:'/math.test.ts',content:"import './src/calculator'; test('old', run);"};
    const {rerender} = await openBrief({clients,files:[...files,testFile],onLinkedRepair:linked});
    fireEvent.click(screen.getByRole('button',{name:'Review brief'}));
    rerender(<PluginIssuesWorkspace workspace="sandbox_rose" pluginName="Rose Calculator"
        client={clients.client} evidenceClient={clients.evidenceClient} persist={false} layout="wide"
        onLinkedRepair={linked} files={[...files,{...testFile,content:"import './src/calculator'; test('new', run);"}]}
        assistants={[assistant]}/>);
    fireEvent.click(screen.getByRole('button',{name:'Confirm linked task'}));
    expect(await screen.findByText(/request changed/i)).toBeVisible();
    expect(linked).not.toHaveBeenCalled();
});
