import React from 'react';
import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import PluginIssueReview from '../../../src/components/editor/PluginIssueReview';
import PluginIssuesWorkspace from '../../../src/components/editor/PluginIssuesWorkspace';
import {
    DECIMAL_AMENDED_PROPOSAL,
    DECIMAL_REVIEW_CHECKS,
    DECIMAL_REVIEW_CRITERIA,
    DECIMAL_REVIEW_FILES,
    DECIMAL_REVIEW_PROPOSAL,
    ROSE_CALCULATOR_ISSUES,
    createPluginIssueWorkspaceClients,
    decimalReviewIssue,
} from '../../fixtures/plugin-issues/workspace-fixture';
import {
    createMemoryIssueWorkspace,
    createMemoryVerificationStore,
    createPluginIssueVerificationController,
} from '../../../src/components/editor/utils/pluginIssueVerification';

beforeEach(() => localStorage.clear());

function reviewSetup(issue = decimalReviewIssue()) {
    const clients = createPluginIssueWorkspaceClients([issue, {
        ...ROSE_CALCULATOR_ISSUES[2],
        status: 'needs_review',
    }]);
    const controller = createPluginIssueVerificationController({
        workspace: createMemoryIssueWorkspace(DECIMAL_REVIEW_FILES),
        client: clients.client,
        store: createMemoryVerificationStore(),
        files: DECIMAL_REVIEW_FILES,
    });
    const session = controller.open({
        issue,
        proposal: DECIMAL_REVIEW_PROPOSAL,
        checks: DECIMAL_REVIEW_CHECKS,
        criteria: DECIMAL_REVIEW_CRITERIA,
        attemptId: issue.attempts[0].id,
    });
    return {clients, controller, issue, session};
}

test('a linked attempt without a draft does not claim a workspace write', () => {
    const {controller, issue, session} = reviewSetup();
    const empty = {...session, proposal: [], proposalState: 'corrected', appliedFingerprint: null};
    const view = current => <PluginIssueReview issue={issue} session={current} controller={controller}/>;
    const {rerender} = render(view(empty));
    expect(screen.getByText('Proposal state: No change recorded')).toBeVisible();
    expect(screen.queryByText('Workspace updated · verification pending')).toBeNull();
    expect(screen.queryByRole('button', {name:'Confirm expected behavior'})).toBeNull();
    rerender(view({...empty, attemptId:null}));
    expect(screen.getByRole('button', {name:'Confirm expected behavior'})).toBeVisible();
    expect(screen.queryByText('Workspace updated · verification pending')).toBeNull();
    rerender(view({...empty, appliedFingerprint:'recorded'}));
    expect(screen.getByText('Proposal state: Independently corrected')).toBeVisible();
    expect(screen.getByText('Workspace updated · verification pending')).toBeVisible();
});

test('shows reproduction, expected outcome, attempt, mapped checks and inspectable diffs together', () => {
    const {controller, issue, session} = reviewSetup();
    render(<PluginIssueReview issue={issue} session={session} controller={controller} attempt={issue.attempts[0]}
        onBackToIssue={() => {}}/>);
    expect(screen.getByRole('heading', {name: 'Original reproduction'})).toBeVisible();
    expect(screen.getByText('Adding 0.1 and 0.2 displays 0.30000000000000004.')).toBeVisible();
    expect(screen.getByRole('heading', {name: 'Expected outcome'})).toBeVisible();
    expect(screen.getByText('The display shows 0.3 and whole-number sums stay unchanged.')).toBeVisible();
    expect(screen.getByRole('heading', {name: 'Current attempt'})).toBeVisible();
    const results = screen.getByRole('region', {name: 'Current checks'}).querySelectorAll('li');
    expect(results).toHaveLength(4);
    expect(Array.from(results, row => row.textContent)).toEqual(expect.arrayContaining([
        'Decimal regression: failed', 'Whole-number sums: never run', 'Build: passed', 'Optional lint: skipped',
    ]));
    expect(screen.queryByText('AWS FinOps totals')).toBeNull();
    expect(screen.getByRole('button', {name: /Changed files/})).toBeVisible();
    expect(screen.getByLabelText('Diff /src/calculator.js')).toBeVisible();
    expect(screen.getByText('Proposal state: Proposed')).toBeVisible();
    expect(screen.getByRole('button', {name: 'Apply proposed changes'})).toBeVisible();
    expect(screen.getByRole('button', {name: 'Verify and close'})).toBeDisabled();
    expect(screen.getByText(/proposed diff cannot close/i)).toBeVisible();
    expect(screen.getByRole('button', {name: 'Back to issue #1'})).toBeVisible();
});

test('failed evidence keeps Verify and close disabled after apply until checks and confirmation pass', async () => {
    const {controller, issue, session} = reviewSetup();
    function Host() {
        const [current, setCurrent] = React.useState(session);
        const [record, setRecord] = React.useState(issue);
        return <PluginIssueReview issue={record} session={current} controller={controller} attempt={issue.attempts[0]}
            onChanged={async () => {
                setCurrent(controller.snapshot());
                const latest = await controller.verifyAndClose ? (await reviewSetupClientGet(record)) : record;
                setRecord(latest || record);
            }}/>;
    }
    async function reviewSetupClientGet(record) { return record; }
    render(<Host/>);
    fireEvent.click(screen.getByRole('button', {name: 'Apply proposed changes'}));
    await waitFor(() => expect(screen.getByText('Proposal state: Applied')).toBeVisible());
    expect(screen.getByRole('button', {name: 'Verify and close'})).toBeDisabled();
    expect(screen.getByText('Decimal regression:').closest('li')).toHaveTextContent(/Decimal regression: stale/i);
    fireEvent.change(screen.getByLabelText('Request changes feedback'), {target: {value: 'no'}});
    expect(screen.getByRole('button', {name: 'Request changes'})).toBeDisabled();
    expect(screen.getAllByText('Request changes requires actionable feedback.').length).toBeGreaterThan(0);
});

test('Review proposal on the issue opens the review surface and Back to issue restores the issue', async () => {
    const issue = decimalReviewIssue();
    const clients = createPluginIssueWorkspaceClients([issue]);
    const controller = createPluginIssueVerificationController({
        workspace: createMemoryIssueWorkspace(DECIMAL_REVIEW_FILES),
        client: clients.client,
        store: createMemoryVerificationStore(),
        files: DECIMAL_REVIEW_FILES,
    });
    render(<PluginIssuesWorkspace workspace="sandbox_rose" pluginName="Rose Calculator"
        client={clients.client} persist={false} layout="wide" files={DECIMAL_REVIEW_FILES}
        verificationController={controller}/>);
    await waitFor(() => expect(screen.queryByText('Loading issues')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', {name: /0\.1 \+ 0\.2/}));
    expect(await screen.findByRole('button', {name: 'Review proposal'})).toBeVisible();
    expect(screen.getByText(/Active proposal stays available from this issue/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', {name: 'Review proposal'}));
    expect(await screen.findByRole('region', {name: 'Review issue 1'})).toBeVisible();
    fireEvent.click(screen.getByRole('button', {name: 'Back to issue #1'}));
    expect(await screen.findByRole('heading', {name: '0.1 + 0.2 shows 0.30000000000000004'})).toBeVisible();
});

test('does not mark a proposal applied when the host write is cancelled or rejected', async () => {
    const {controller, issue, session} = reviewSetup();
    function Host() {
        const [current, setCurrent] = React.useState(session);
        return <PluginIssueReview issue={issue} session={current} controller={controller} attempt={issue.attempts[0]}
            onApply={async () => ({ok: false, error: 'Approval was cancelled. The proposal was not applied.'})}
            onChanged={() => setCurrent(controller.snapshot())}/>;
    }
    render(<Host/>);
    fireEvent.click(screen.getByRole('button', {name: 'Apply proposed changes'}));
    expect(await screen.findByText('Approval was cancelled. The proposal was not applied.')).toBeVisible();
    expect(screen.getByText('Proposal state: Proposed')).toBeVisible();
    expect(controller.snapshot().proposalState).toBe('proposed');
});

test('discard keeps the issue unresolved and Review next is offered when another issue needs review', async () => {
    const issue = decimalReviewIssue();
    const next = {...ROSE_CALCULATOR_ISSUES[2], status: 'needs_review'};
    const {controller, session} = reviewSetup(issue);
    const onReviewNext = jest.fn();
    function Host() {
        const [current, setCurrent] = React.useState(session);
        return <PluginIssueReview issue={issue} session={current} controller={controller} attempt={issue.attempts[0]}
            nextIssue={next} onReviewNext={onReviewNext} onBackToIssue={() => {}}
            onChanged={() => setCurrent(controller.snapshot())}/>;
    }
    render(<Host/>);
    fireEvent.click(screen.getByRole('button', {name: 'Discard proposal'}));
    await waitFor(() => expect(screen.getByText('Proposal state: Discarded')).toBeVisible());
    expect(screen.getByRole('button', {name: 'Restore discarded proposal'})).toBeVisible();
    fireEvent.click(screen.getByRole('button', {name: 'Review next · #3'}));
    expect(onReviewNext).toHaveBeenCalled();
    expect(DECIMAL_AMENDED_PROPOSAL[0].content).toMatch(/toFixed\(10\)/);
});

test('a repeated failure can be included again without duplicating feedback or retrying', async () => {
    const {controller, issue, session} = reviewSetup();
    const failedChecks = 'Failed checks from the staged proposal (test data only)\n- precision — expected 0.3, received 0.30000000000000004';
    const onApply = jest.fn(async () => ({ok:false, failedChecks, error:'Tests failed'}));
    const request = jest.spyOn(controller, 'requestChanges');
    render(<PluginIssueReview issue={issue} session={{...session, requestFeedback:failedChecks}}
        controller={controller} attempt={issue.attempts[0]} onApply={onApply}/>);
    const feedback = screen.getByLabelText('Request changes feedback');
    expect(feedback).toHaveValue('');
    fireEvent.click(screen.getByRole('button', {name:'Apply proposed changes'}));
    const include = await screen.findByRole('button', {name:'Add failed checks to feedback'});
    expect(include).toBeEnabled();
    fireEvent.click(include);
    expect(feedback.value.split('precision —')).toHaveLength(2);
    expect(include).toBeDisabled();
    expect(request).not.toHaveBeenCalled();
    expect(onApply).toHaveBeenCalledTimes(1);
});

test('pre-apply failures block writes and can be added to feedback without sending', () => {
    const {controller, issue, session} = reviewSetup();
    const apply = jest.fn();
    render(<PluginIssueReview issue={issue} session={session} controller={controller}
        attempt={issue.attempts[0]} onApply={apply} repairReport={{phase:'blocked', reason:'checks', round:1,
            gates:[['types','failed'],['build','blocked']],baseline:'failing'}}/>);
    expect(screen.getByRole('button',{name:'Apply proposed changes'})).toBeDisabled();
    fireEvent.click(screen.getByRole('button',{name:'Add check results to feedback'}));
    expect(screen.getByDisplayValue(/Fix TypeScript/)).toBeVisible();
    expect(apply).not.toHaveBeenCalled();
    expect(screen.getByRole('button',{name:'Request changes'})).toBeEnabled();
});
