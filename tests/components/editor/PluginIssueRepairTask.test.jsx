import React from 'react';
import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import PluginIssuesWorkspace from '../../../src/components/editor/PluginIssuesWorkspace';
import PluginIssueRepairTask from '../../../src/components/editor/PluginIssueRepairTask';
import {
    ROSE_CALCULATOR_ISSUES,
    createPluginIssueWorkspaceClients,
    fixtureIssue,
} from '../../fixtures/plugin-issues/workspace-fixture';
import {
    createDeterministicRepairGateway,
    createMemoryRepairStore,
    createPluginIssueRepairController,
} from '../../../src/components/editor/utils/pluginIssueRepairTask';

const assistant = {
    id: 'coder', name: 'Local coder', provider: 'ollama', model: 'fixture-coder',
    baseUrl: 'http://127.0.0.1:11434', purpose: 'coding', default: true, contextLength: 32768,
    inputCapabilities: {provider: 'ollama', model: 'fixture-coder', imageSupport: 'supported'},
};
const files = [
    {path: '/src/calculator.js', content: 'export function add(a, b) { return a + b; }'},
    {path: '/src/format.js', content: 'export function show(value) { return String(value); }'},
];

beforeEach(() => {
    localStorage.clear();
    global.fetch = jest.fn();
});

function repairSetup(script = {}, issues) {
    const clients = createPluginIssueWorkspaceClients(issues || [{
        ...ROSE_CALCULATOR_ISSUES[0],
        relativePaths: ['src/calculator.js', 'src/format.js'],
    }, ROSE_CALCULATOR_ISSUES[1]]);
    const store = createMemoryRepairStore();
    const gateway = createDeterministicRepairGateway({
        files: {
            '/src/calculator.js': 'export function add(a, b) { return Number((a + b).toFixed(12)); }',
            '/src/format.js': 'export function show(value) { return String(value); }',
        },
        ...script,
    });
    const controller = createPluginIssueRepairController({
        pluginKey: 'sandbox_rose',
        pluginName: 'Rose Calculator',
        workspace: 'sandbox_rose',
        client: clients.client,
        store,
        gateway,
        files,
    });
    return {clients, store, gateway, controller};
}

async function openIssue(props) {
    const view = render(<PluginIssuesWorkspace workspace="sandbox_rose" pluginName="Rose Calculator"
        client={props.clients.client} evidenceClient={props.clients.evidenceClient} persist={false} layout="wide"
        files={files} assistants={[assistant]} repairController={props.controller}
        onOpenLinkedTask={props.onOpenLinkedTask} onLinkedRepair={props.onLinkedRepair}/>);
    await waitFor(() => expect(screen.queryByText('Loading issues')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', {name: /0\.1 \+ 0\.2/}));
    await waitFor(() => expect(screen.queryByText('Loading evidence')).not.toBeInTheDocument());
    return view;
}

test('confirming a brief runs one Gateway repair and routes the proposal to Needs review', async () => {
    const setup = repairSetup();
    await openIssue(setup);
    fireEvent.click(screen.getByRole('button', {name: 'Ask AI to fix'}));
    fireEvent.click(await screen.findByRole('button', {name: 'Review brief'}));
    const confirm = screen.getByRole('button', {name: 'Confirm linked task'});
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    expect(await screen.findByRole('region', {name: 'Linked repair'})).toBeVisible();
    await waitFor(() => expect(screen.getAllByText('Proposal ready for review').length).toBeGreaterThan(0));
    expect(setup.gateway.sends.length).toBeGreaterThan(0);
    expect(setup.gateway.writes).toHaveLength(0);
    expect(global.fetch).not.toHaveBeenCalled();
    const issue = setup.clients.client.snapshot().find(item => item.number === 1);
    expect(issue.status).toBe('needs_review');
    expect(issue.status).not.toBe('verified');
    expect(issue.status).not.toBe('closed');
    expect(screen.getByRole('region', {name: 'Staged proposal'})).toBeVisible();
    const staged = screen.getByRole('button', {name: '/src/calculator.js'});
    expect(staged).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(staged);
    expect(screen.getByText(/toFixed\(12\)/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', {name: /Back to issue #1/}));
    expect(await screen.findByRole('button', {name: 'Review proposal'})).toBeVisible();
});

test('opening the linked task keeps repair progress and Pause or Stop available', async () => {
    let release;
    const held = new Promise(resolve => { release = resolve; });
    const setup = repairSetup({
        onSend: async () => {
            await held;
            return null;
        },
    });
    function Host() {
        const [issuesOpen, setIssuesOpen] = React.useState(true);
        const [run, setRun] = React.useState(() => setup.controller.snapshot());
        React.useEffect(() => setup.controller.subscribe(setRun), []);
        return <>
            {issuesOpen ? <PluginIssuesWorkspace workspace="sandbox_rose" pluginName="Rose Calculator"
                client={setup.clients.client} evidenceClient={setup.clients.evidenceClient} persist={false} layout="wide"
                files={files} assistants={[assistant]} repairController={setup.controller}
                onLinkedRepair={() => setIssuesOpen(false)}/> : null}
            {!issuesOpen && run ? <PluginIssueRepairTask run={run}
                onPause={() => setup.controller.pause()}
                onStop={() => setup.controller.stop()}
                onResume={() => setup.controller.resume({files})}
                onReviewProposal={() => {}}/> : null}
        </>;
    }
    render(<Host/>);
    await waitFor(() => expect(screen.queryByText('Loading issues')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', {name: /0\.1 \+ 0\.2/}));
    await waitFor(() => expect(screen.queryByText('Loading evidence')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', {name: 'Ask AI to fix'}));
    fireEvent.click(await screen.findByRole('button', {name: 'Review brief'}));
    fireEvent.click(screen.getByRole('button', {name: 'Confirm linked task'}));
    expect(await screen.findByRole('region', {name: 'Linked repair'})).toBeVisible();
    expect(await screen.findByRole('button', {name: 'Pause'})).toBeVisible();
    expect(screen.getByRole('button', {name: 'Stop'})).toBeVisible();
    expect(screen.getByRole('status')).toHaveTextContent(/Repairing/);
    release();
    await waitFor(() => expect(screen.getAllByText('Proposal ready for review').length).toBeGreaterThan(0));
    expect(screen.getByRole('region', {name: 'Staged proposal'})).toBeVisible();
    expect(setup.gateway.writes).toHaveLength(0);
});

test('interrupted repair shows Needs you with Resume and does not resend on reload', async () => {
    const issue = fixtureIssue({
        ...ROSE_CALCULATOR_ISSUES[0],
        relativePaths: ['src/calculator.js', 'src/format.js'],
        status: 'in_progress',
        attempts: [{
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa9',
            taskId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb9',
            taskLink: 'linked', status: 'running', issueRevisionAtStart: 1, createdAt: 1, updatedAt: 1,
        }],
    });
    const setup = repairSetup({}, [issue]);
    setup.store.save(issue.attempts[0].id, {
        version: 1,
        pluginKey: 'sandbox_rose',
        pluginName: 'Rose Calculator',
        workspace: 'sandbox_rose',
        issueId: issue.id,
        issueNumber: 1,
        attemptId: issue.attempts[0].id,
        taskId: issue.attempts[0].taskId,
        issueRevision: 1,
        evidenceRevision: 'x',
        scope: ['/src/calculator.js', '/src/format.js'],
        destination: 'Local coder',
        workspaceRevision: 'y',
        status: 'running',
        completed: [{path: '/src/calculator.js', content: 'saved'}],
        pending: ['/src/format.js'],
        pendingQuestion: null,
        proposal: [{path: '/src/calculator.js', content: 'saved'}],
        checkpointId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1',
        sends: 1,
        writes: 0,
        retries: 0,
        requestSent: true,
        lastRequestFingerprint: '',
        overflowFingerprint: '',
        budget: {maxRequests: 12, maxRetries: 2, requests: 1},
        elapsedMs: 1200,
        startedAt: 1,
        sequence: 1,
        lastEventSequence: 1,
        seenEvents: [],
        terminalRecorded: false,
        cancelled: false,
        pluginSwitched: false,
        interrupted: false,
        stale: null,
        error: null,
        progress: 'Repairing /src/format.js',
        writeAuthority: false,
        providerRequest: true,
        closedIssue: false,
        history: [{type: 'file', path: '/src/calculator.js'}],
        readingOffset: 0,
    });
    setup.controller.restoreInterrupted({boot: true});
    await openIssue(setup);
    expect(await screen.findByRole('button', {name: 'Open linked repair'})).toBeVisible();
    fireEvent.click(screen.getByRole('button', {name: 'Open linked repair'}));
    expect(await screen.findByText('Repair interrupted')).toBeVisible();
    expect(screen.getByText(/Needs you · This repair was interrupted/)).toBeVisible();
    const history = screen.getByRole('button', {name: /Repair history/});
    expect(history).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(history);
    expect(screen.getByRole('list', {name: /Repair history/})).toHaveTextContent('/src/calculator.js');
    fireEvent.click(history);
    expect(screen.getByRole('button', {name: 'Resume'})).toBeVisible();
    expect(screen.getByRole('button', {name: 'Review context'})).toBeVisible();
    expect(screen.getByRole('button', {name: /Back to issue #1/})).toBeVisible();
    expect(setup.gateway.sends).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', {name: 'Review context'}));
    expect(setup.gateway.sends).toHaveLength(0);
});

test('pending questions remain visible beside the return action', async () => {
    const setup = repairSetup({questionAt: 1});
    await openIssue(setup);
    fireEvent.click(screen.getByRole('button', {name: 'Ask AI to fix'}));
    fireEvent.click(await screen.findByRole('button', {name: 'Review brief'}));
    fireEvent.click(screen.getByRole('button', {name: 'Confirm linked task'}));
    expect(await screen.findByRole('region', {name: 'Linked repair'})).toBeVisible();
    expect(await screen.findByText('Waiting for your answer')).toBeVisible();
    expect(screen.getByText('Keep whole-number sums unchanged?')).toBeVisible();
    expect(screen.getByRole('status')).toHaveTextContent('Waiting for your answer');
    expect(screen.getByRole('button', {name: /Back to issue #1/})).toBeVisible();
});

test('request changes offers a fresh brief instead of restoring the old proposal', async () => {
    const setup = repairSetup();
    await openIssue(setup);
    fireEvent.click(screen.getByRole('button', {name: 'Ask AI to fix'}));
    fireEvent.click(await screen.findByRole('button', {name: 'Review brief'}));
    fireEvent.click(screen.getByRole('button', {name: 'Confirm linked task'}));
    await waitFor(() => expect(screen.getAllByText('Proposal ready for review').length).toBeGreaterThan(0));
    fireEvent.click(screen.getByRole('button', {name: /Back to issue #1/}));
    fireEvent.click(await screen.findByRole('button', {name: 'Review proposal'}));
    expect(await screen.findByRole('region', {name: 'Review issue 1'})).toBeVisible();
    fireEvent.change(screen.getByLabelText('Request changes feedback'), {
        target: {value: 'Keep 0.1 + 0.2 at 0.3 and leave whole-number sums unchanged.'},
    });
    fireEvent.click(screen.getByRole('button', {name: 'Request changes'}));
    await waitFor(() => expect(setup.clients.client.snapshot().find(item => item.number === 1).status).toBe('in_progress'));
    fireEvent.click(screen.getByRole('button', {name: 'Back to issue #1'}));
    expect(await screen.findByRole('button', {name: 'Ask AI to fix'})).toBeVisible();
    expect(screen.queryByRole('button', {name: 'Open linked repair'})).toBeNull();
    fireEvent.click(screen.getByRole('button', {name: 'Ask AI to fix'}));
    expect(await screen.findByRole('button', {name: 'Review brief'})).toBeVisible();
    expect(setup.gateway.sends).toHaveLength(2);
});
