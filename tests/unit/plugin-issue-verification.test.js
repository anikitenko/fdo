import {
    canVerifyAndClose,
    checkStatusLabel,
    closureBlockers,
    createMemoryIssueWorkspace,
    createMemoryVerificationStore,
    createPluginIssueVerificationController,
    mapCriteriaToChecks,
    parseAcceptanceCriteria,
    relatedIssueChecks,
} from '../../src/components/editor/utils/pluginIssueVerification';
import {
    DECIMAL_AMENDED_PROPOSAL,
    DECIMAL_REVIEW_CHECKS,
    DECIMAL_REVIEW_CRITERIA,
    DECIMAL_REVIEW_FILES,
    DECIMAL_REVIEW_PROPOSAL,
    ROSE_CALCULATOR_ISSUES,
    createPluginIssueWorkspaceClients,
    decimalReviewIssue,
} from '../fixtures/plugin-issues/workspace-fixture';

function setup(issue = decimalReviewIssue(), checks = DECIMAL_REVIEW_CHECKS) {
    const clients = createPluginIssueWorkspaceClients([issue, ROSE_CALCULATOR_ISSUES[1], ROSE_CALCULATOR_ISSUES[2]]);
    const workspace = createMemoryIssueWorkspace(DECIMAL_REVIEW_FILES);
    const store = createMemoryVerificationStore();
    const controller = createPluginIssueVerificationController({
        workspace, client: clients.client, store, files: DECIMAL_REVIEW_FILES, actor: 'developer',
        clock: () => 1_700_000_100_000,
    });
    controller.open({
        issue,
        proposal: DECIMAL_REVIEW_PROPOSAL,
        checks,
        criteria: DECIMAL_REVIEW_CRITERIA,
        attemptId: issue.attempts[0].id,
        taskCompleted: true,
        buildPassed: true,
        assistantClaim: 'The repair is complete.',
    });
    return {clients, workspace, store, controller, issue};
}

async function currentIssue(clients, issue) {
    return (await clients.client.command({op: 'get', id: issue.id})).issue;
}

test('maps decimal criteria and distinguishes check states without unrelated reports', () => {
    const issue = decimalReviewIssue();
    const related = relatedIssueChecks(DECIMAL_REVIEW_CHECKS, issue);
    expect(related.map(check => check.id)).toEqual(['build', 'regression', 'required-test', 'skipped-lint']);
    expect(related.some(check => check.id === 'unrelated-finops')).toBe(false);
    expect(checkStatusLabel('passed')).toBe('Passed');
    expect(checkStatusLabel('failed')).toBe('Failed');
    expect(checkStatusLabel('skipped')).toBe('Skipped');
    expect(checkStatusLabel('stale')).toBe('Stale');
    expect(checkStatusLabel('never-run')).toBe('Never run');
    const mapped = mapCriteriaToChecks(DECIMAL_REVIEW_CRITERIA, related, {});
    expect(mapped[0]).toMatchObject({checkId: 'regression', status: 'failed'});
    expect(mapped[1]).toMatchObject({checkId: 'required-test', status: 'never-run'});
    expect(mapped[2]).toMatchObject({kind: 'manual', status: 'never-run'});
    expect(parseAcceptanceCriteria(issue, DECIMAL_REVIEW_CRITERIA)).toHaveLength(3);
});

test('failed, unrun, proposed and claimed evidence never enable closure', async () => {
    const {controller, issue} = setup();
    const session = controller.snapshot();
    expect(session.proposalState).toBe('proposed');
    expect(session.writeAuthority).toBe(false);
    expect(canVerifyAndClose(session, {issue})).toBe(false);
    const missing = closureBlockers(session, {issue}).join(' ');
    expect(missing).toMatch(/proposed diff/i);
    expect(missing).toMatch(/Decimal regression is Failed/);
    expect(missing).toMatch(/Whole-number sums is Never run/);
    expect(missing).toMatch(/Confirm the expected behavior/);
    const closed = await controller.verifyAndClose({issue, confirmed: true});
    expect(closed.ok).toBe(false);
    expect(closed.writeAuthority).toBe(false);
});

test('stale apply and undo never overwrite intervening edits', () => {
    const {controller, workspace, issue} = setup();
    workspace.replace([{path: '/src/calculator.js', content: 'intervening developer edit'}]);
    const stale = controller.applyProposal({issue});
    expect(stale.ok).toBe(false);
    expect(stale.code).toBe('stale');
    expect(workspace.files()[0].content).toBe('intervening developer edit');
    expect(controller.snapshot().writeAuthority).toBe(false);
});

test('decimal fixture: amend, manual confirmation, close, duplicate close, reopen and undo', async () => {
    const {controller, workspace, clients, issue} = setup();
    expect(controller.applyProposal({issue}).ok).toBe(true);
    expect(controller.snapshot().proposalState).toBe('applied');
    expect(workspace.files()[0].content).toContain('toFixed(12)');
    let latest = await currentIssue(clients, issue);
    expect((await controller.verifyAndClose({issue: latest, confirmed: true})).ok).toBe(false);

    const requested = await controller.requestChanges({
        issue: latest,
        feedback: 'Keep 0.1 + 0.2 at 0.3 and leave whole-number sums unchanged.',
    });
    expect(requested.ok).toBe(true);
    expect(requested.issue.status).toBe('in_progress');
    expect(requested.evidenceKept).toBe(true);
    expect(requested.verificationCleared).toBe(true);
    expect(requested.pendingRevision.confirmationRequired).toBe(true);
    expect(requested.providerRequest).toBe(false);
    expect(controller.inspectEarlierEvidence(requested.issue).evidenceRefs.length).toBeGreaterThan(0);
    expect(controller.snapshot().checks.every(check => check.status === 'stale' || check.status === 'never-run')).toBe(true);

    latest = await currentIssue(clients, issue);
    await clients.client.command({
        op: 'transition', commandId: 'review-again', id: latest.id, expectedRevision: latest.revision, to: 'needs_review',
    });
    latest = await currentIssue(clients, issue);
    controller.amendProposal({proposal: DECIMAL_AMENDED_PROPOSAL, issue: latest, checks: [
        {id: 'build', label: 'Build', status: 'passed', required: true},
        {id: 'regression', label: 'Decimal regression', status: 'passed', required: true, criterionId: 'display'},
        {id: 'required-test', label: 'Whole-number sums', status: 'passed', required: true, criterionId: 'whole'},
        {id: 'skipped-lint', label: 'Optional lint', status: 'skipped', required: false},
        {id: 'unrelated-finops', label: 'AWS FinOps totals', status: 'passed', unrelated: true},
    ]});
    expect(controller.snapshot().relatedChecks.some(check => check.id === 'unrelated-finops')).toBe(false);
    expect(controller.applyProposal({issue: latest}).ok).toBe(true);
    controller.recordChecks([
        {id: 'build', label: 'Build', status: 'passed', required: true},
        {id: 'regression', label: 'Decimal regression', status: 'passed', required: true, criterionId: 'display'},
        {id: 'required-test', label: 'Whole-number sums', status: 'passed', required: true, criterionId: 'whole'},
        {id: 'skipped-lint', label: 'Optional lint', status: 'skipped', required: false},
    ], {issue: latest});
    expect((await controller.verifyAndClose({issue: latest, confirmed: true})).ok).toBe(false);
    expect(controller.recordManualCheck({
        criterionId: 'manual',
        note: 'Entered 0.1 + 0.2 and 2 + 2 on the current calculator.',
    }).ok).toBe(true);
    controller.confirmExpectedBehavior({confirmed: true, note: 'Display shows 0.3 and whole-number sums stay unchanged.'});
    latest = await currentIssue(clients, issue);
    const closed = await controller.verifyAndClose({
        issue: latest, confirmed: true, commandId: 'close-decimal-1', how: 'manual confirmation',
    });
    expect(closed).toMatchObject({ok: true});
    expect(closed.issue.status).toBe('closed');
    expect(controller.snapshot().confirmation).toMatchObject({
        actor: 'developer', how: 'manual confirmation', attemptId: issue.attempts[0].id,
    });
    const duplicate = await controller.verifyAndClose({
        issue: closed.issue, confirmed: true, commandId: 'close-decimal-1',
    });
    expect(duplicate.duplicate).toBe(true);
    expect((await currentIssue(clients, issue)).status).toBe('closed');
    expect((await currentIssue(clients, issue)).activity.filter(entry => entry.toStatus === 'closed')).toHaveLength(1);

    const reopened = await controller.reopen({issue: closed.issue, commandId: 'reopen-decimal-1'});
    expect(reopened.ok).toBe(true);
    expect(reopened.issue.status).toBe('open');
    expect(reopened.issue.status).not.toBe('closed');
    expect(reopened.historical).toBe(true);
    expect(reopened.issue.activity.length).toBeGreaterThan(closed.issue.activity.length - 1);
    expect(controller.snapshot().verificationHistorical).toBe(true);
    expect((await controller.verifyAndClose({issue: reopened.issue, confirmed: true})).ok).toBe(false);

    controller.recordChecks([
        {id: 'build', label: 'Build', status: 'passed', required: true},
        {id: 'regression', label: 'Decimal regression', status: 'passed', required: true},
        {id: 'required-test', label: 'Whole-number sums', status: 'passed', required: true},
    ], {issue: reopened.issue});
    const undone = controller.undo({issue: reopened.issue});
    expect(undone.ok).toBe(true);
    expect(controller.snapshot().proposalState).toBe('restored');
    expect(controller.applyProposal({issue:reopened.issue})).toMatchObject({ok:false,writeAuthority:false});
    expect(controller.snapshot().checks.some(check => check.status === 'stale')).toBe(true);
    expect(workspace.files()[0].content).toContain('return a + b');
});

test('host apply records the verification workspace fingerprint and still blocks a later edit', async () => {
    const {controller, workspace, clients, issue} = setup();
    const appliedFiles = DECIMAL_REVIEW_FILES.map(file => file.path === DECIMAL_REVIEW_PROPOSAL[0].path
        ? {...file, content: DECIMAL_REVIEW_PROPOSAL[0].content}
        : file);
    workspace.replace(appliedFiles);
    const recorded = controller.recordApplied({
        issue,
        files: appliedFiles,
        fingerprint: JSON.stringify(appliedFiles),
    });
    expect(recorded.ok).toBe(true);
    expect(controller.snapshot().proposalState).toBe('applied');
    expect(controller.snapshot().appliedFingerprint).toBe(workspace.fingerprint());
    expect(controller.snapshot().blockers.join(' ')).not.toMatch(/workspace revision changed/i);

    controller.recordChecks([
        {id: 'build', label: 'Build', status: 'passed', required: true},
        {id: 'regression', label: 'Decimal regression', status: 'passed', required: true, criterionId: 'display'},
        {id: 'required-test', label: 'Whole-number sums', status: 'passed', required: true, criterionId: 'whole'},
        {id: 'skipped-lint', label: 'Optional lint', status: 'skipped', required: false},
    ], {issue});
    controller.recordManualCheck({
        criterionId: 'manual',
        note: 'Entered 0.1 + 0.2 and 2 + 2 on the current calculator.',
        issue,
    });
    controller.confirmExpectedBehavior({confirmed: true, note: 'Display shows 0.3.', issue});
    let latest = await currentIssue(clients, issue);
    expect(controller.snapshot().canClose).toBe(true);
    expect((await controller.verifyAndClose({
        issue: latest, confirmed: true, commandId: 'close-host-apply',
    })).ok).toBe(true);

    latest = await currentIssue(clients, issue);
    const reopened = await controller.reopen({issue: latest, commandId: 'reopen-host-apply'});
    expect(reopened.ok).toBe(true);
    expect(reopened.issue.status).toBe('open');

    const {controller: staleController, workspace: staleWorkspace, issue: staleIssue} = setup();
    const staleApplied = DECIMAL_REVIEW_FILES.map(file => file.path === DECIMAL_REVIEW_PROPOSAL[0].path
        ? {...file, content: DECIMAL_REVIEW_PROPOSAL[0].content}
        : file);
    staleWorkspace.replace(staleApplied);
    staleController.recordApplied({issue: staleIssue, files: staleApplied});
    staleWorkspace.replace(staleApplied.map(file => file.path === staleApplied[0].path
        ? {...file, content: file.content + '\n// later edit'}
        : file));
    staleController.setFiles(staleWorkspace.files());
    const blocked = await staleController.verifyAndClose({issue: staleIssue, confirmed: true});
    expect(blocked.ok).toBe(false);
    expect(blocked.error).toMatch(/workspace revision changed/);
});

test('request changes without actionable feedback is rejected and discard stays recoverable', async () => {
    const {controller, clients, issue} = setup();
    const denied = await controller.requestChanges({issue, feedback: 'no'});
    expect(denied.ok).toBe(false);
    expect((await currentIssue(clients, issue)).status).toBe('needs_review');
    const discarded = controller.discard({issue});
    expect(discarded.unresolved).toBe(true);
    expect(discarded.recoverable).toBe(true);
    expect((await currentIssue(clients, issue)).status).toBe('needs_review');
    expect(controller.restoreDiscarded({issue}).ok).toBe(true);
    expect(controller.snapshot().proposalState).toBe('proposed');
    const stopped = controller.stop({issue});
    expect(stopped.unresolved).toBe(true);
    expect((await currentIssue(clients, issue)).status).not.toBe('closed');
});

test('production review keeps derived criteria when recording a manual check or confirming behavior', async () => {
    const issue = decimalReviewIssue();
    const clients = createPluginIssueWorkspaceClients([issue]);
    const workspace = createMemoryIssueWorkspace(DECIMAL_REVIEW_FILES);
    const controller = createPluginIssueVerificationController({
        workspace, client: clients.client, store: createMemoryVerificationStore(), files: DECIMAL_REVIEW_FILES,
    });
    controller.open({issue, proposal: DECIMAL_REVIEW_PROPOSAL, attemptId: issue.attempts[0].id});
    expect(controller.snapshot().criteria.length).toBeGreaterThan(0);
    expect(controller.applyProposal({issue}).ok).toBe(true);
    const criterionId = controller.snapshot().criteria[0].id;
    expect(controller.recordManualCheck({
        criterionId,
        note: 'Entered 0.1 + 0.2 on the current calculator and saw 0.3.',
        issue,
    }).ok).toBe(true);
    expect(controller.snapshot().criteria.length).toBeGreaterThan(0);
    expect(controller.snapshot().mappedCriteria[0]).toMatchObject({kind: 'manual', status: 'passed'});
    controller.confirmExpectedBehavior({confirmed: true, note: 'Display shows 0.3.', issue});
    expect(controller.snapshot().criteria.length).toBeGreaterThan(0);
    expect(controller.snapshot().blockers.join(' ')).not.toMatch(/No required check or documented manual step/);
});

test('inferred manual criteria honor recorded evidence and can satisfy closure', async () => {
    const issue = decimalReviewIssue();
    const clients = createPluginIssueWorkspaceClients([issue, ROSE_CALCULATOR_ISSUES[1], ROSE_CALCULATOR_ISSUES[2]]);
    const controller = createPluginIssueVerificationController({
        workspace: createMemoryIssueWorkspace(DECIMAL_REVIEW_FILES),
        client: clients.client,
        store: createMemoryVerificationStore(),
        files: DECIMAL_REVIEW_FILES,
    });
    controller.open({issue, proposal: DECIMAL_REVIEW_PROPOSAL, attemptId: issue.attempts[0].id});
    const mapped = controller.snapshot().mappedCriteria;
    expect(mapped.every(item => item.kind === 'manual')).toBe(true);
    expect(mapped.every(item => item.status === 'never-run')).toBe(true);
    expect(controller.applyProposal({issue}).ok).toBe(true);
    for (const criterion of mapped) {
        expect(controller.recordManualCheck({
            criterionId: criterion.id,
            note: 'Checked “' + criterion.text + '” against the original reproduction.',
            issue,
        }).ok).toBe(true);
    }
    expect(controller.snapshot().mappedCriteria.every(item => item.status === 'passed')).toBe(true);
    controller.confirmExpectedBehavior({confirmed: true, note: 'Original reproduction now meets the expected outcome.', issue});
    const latest = await currentIssue(clients, issue);
    const closed = await controller.verifyAndClose({issue: latest, confirmed: true, how: 'manual confirmation'});
    expect(closed.ok).toBe(true);
    expect(closed.issue.status).toBe('closed');
});

test('fresh evidence after reopen retires historical verification and a new attempt replaces the earlier proposal', async () => {
    const {controller, clients, issue} = setup();
    expect(controller.applyProposal({issue}).ok).toBe(true);
    controller.recordChecks([
        {id: 'build', label: 'Build', status: 'passed', required: true},
        {id: 'regression', label: 'Decimal regression', status: 'passed', required: true, criterionId: 'display'},
        {id: 'required-test', label: 'Whole-number sums', status: 'passed', required: true, criterionId: 'whole'},
    ], {issue});
    expect(controller.recordManualCheck({
        criterionId: 'manual',
        note: 'Entered 0.1 + 0.2 and 2 + 2 on the current calculator.',
        issue,
    }).ok).toBe(true);
    controller.confirmExpectedBehavior({confirmed: true, note: 'Display shows 0.3.', issue});
    let latest = await currentIssue(clients, issue);
    const closed = await controller.verifyAndClose({issue: latest, confirmed: true, commandId: 'close-reopen-fresh'});
    expect(closed.ok).toBe(true);
    const reopened = await controller.reopen({issue: closed.issue, commandId: 'reopen-fresh'});
    expect(reopened.ok).toBe(true);
    expect(controller.snapshot().verificationHistorical).toBe(true);
    expect((await controller.verifyAndClose({issue: reopened.issue, confirmed: true})).ok).toBe(false);

    controller.recordChecks([
        {id: 'build', label: 'Build', status: 'passed', required: true},
        {id: 'regression', label: 'Decimal regression', status: 'passed', required: true, criterionId: 'display'},
        {id: 'required-test', label: 'Whole-number sums', status: 'passed', required: true, criterionId: 'whole'},
    ], {issue: reopened.issue});
    expect(controller.snapshot().verificationHistorical).toBe(false);
    expect(controller.recordManualCheck({
        criterionId: 'manual',
        note: 'Rechecked 0.1 + 0.2 after reopen.',
        issue: reopened.issue,
    }).ok).toBe(true);
    controller.confirmExpectedBehavior({confirmed: true, note: 'Still shows 0.3 after reopen.', issue: reopened.issue});
    latest = await currentIssue(clients, reopened.issue);
    await clients.client.command({
        op: 'transition', commandId: 'progress-after-reopen', id: latest.id, expectedRevision: latest.revision, to: 'in_progress',
    });
    latest = await currentIssue(clients, issue);
    await clients.client.command({
        op: 'transition', commandId: 'review-after-reopen', id: latest.id, expectedRevision: latest.revision, to: 'needs_review',
    });
    latest = await currentIssue(clients, issue);
    controller.recordChecks([
        {id: 'build', label: 'Build', status: 'passed', required: true},
        {id: 'regression', label: 'Decimal regression', status: 'passed', required: true, criterionId: 'display'},
        {id: 'required-test', label: 'Whole-number sums', status: 'passed', required: true, criterionId: 'whole'},
    ], {issue: latest});
    controller.confirmExpectedBehavior({confirmed: true, note: 'Still shows 0.3 after reopen.', issue: latest});
    const reclosed = await controller.verifyAndClose({issue: latest, confirmed: true, commandId: 'close-after-reopen'});
    expect(reclosed.ok).toBe(true);

    const nextAttempt = {
        ...latest,
        status: 'needs_review',
        attempts: [...(latest.attempts || []), {
            id: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc9',
            taskId: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd9',
            taskLink: 'linked',
            status: 'completed',
        }],
    };
    controller.open({
        issue: nextAttempt,
        proposal: DECIMAL_AMENDED_PROPOSAL,
        attemptId: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc9',
        checks: DECIMAL_REVIEW_CHECKS,
        criteria: DECIMAL_REVIEW_CRITERIA,
    });
    expect(controller.snapshot().attemptId).toBe('cccccccc-cccc-4ccc-8ccc-ccccccccccc9');
    expect(controller.snapshot().proposalState).toBe('proposed');
    expect(controller.snapshot().proposal[0].content).toBe(DECIMAL_AMENDED_PROPOSAL[0].content);
    expect(controller.snapshot().history.some(entry => entry.kind === 'attempt_changed')).toBe(true);
});

test('new evidence, changed criteria and a passed build alone cannot close a reopened issue', async () => {
    const {controller, issue} = setup();
    controller.invalidate({issue, reason: 'New screenshot evidence arrived.', evidenceRefs: [{id: 'new'}]});
    expect(controller.snapshot().checks.some(check => check.status === 'stale')).toBe(true);
    controller.invalidate({issue, reason: 'Acceptance criteria changed.', expected: 'Show 0.30'});
    expect(canVerifyAndClose(controller.snapshot(), {issue})).toBe(false);
    expect(controller.snapshot().buildPassed).toBe(true);
    expect(controller.snapshot().taskCompleted).toBe(true);
    expect(controller.snapshot().assistantClaim).toMatch(/complete/);
    expect((await controller.verifyAndClose({issue, confirmed: false})).ok).toBe(false);
});

function manualSetup() {
    const issue = decimalReviewIssue({ expected: 'Show 0.3\nKeep integer sums' });
    const clients = createPluginIssueWorkspaceClients([issue]);
    const workspace = createMemoryIssueWorkspace(DECIMAL_REVIEW_FILES);
    const controller = createPluginIssueVerificationController({
        workspace,
        client: clients.client,
        store: createMemoryVerificationStore(),
        files: DECIMAL_REVIEW_FILES,
    });
    const initial = controller.open({ issue, proposal: DECIMAL_REVIEW_PROPOSAL, attemptId: issue.attempts[0].id });
    const record = (c) => controller.recordManualCheck({ criterionId: c.id, note: 'Checked ' + c.id, issue });
    return { issue, clients, controller, workspace, initial, record };
}
test('checks recorded before apply must not prove the new revision', async () => {
    const { issue, controller, initial, record } = manualSetup();
    initial.mappedCriteria.forEach(record);
    controller.recordApplied({ issue, files: DECIMAL_REVIEW_PROPOSAL });
    const result = await controller.verifyAndClose({ issue, confirmed: true });
    expect(result.closed).not.toBe(true);
});
test('reopened issue with two criteria requires two new checks', async () => {
    const { issue, controller, initial, record } = manualSetup();
    controller.recordApplied({ issue, files: DECIMAL_REVIEW_PROPOSAL });
    initial.mappedCriteria.forEach(record);
    const closed = await controller.verifyAndClose({ issue, confirmed: true });
    expect(closed.closed).toBe(true);
    const reopened = await controller.reopen({ issue: closed.issue });
    expect(reopened.ok).toBe(true);
    controller.recordManualCheck({
        criterionId: initial.mappedCriteria[0].id,
        note: 'Rechecked just one',
        issue: reopened.issue,
    });
    const result = await controller.verifyAndClose({ issue: reopened.issue, confirmed: true });
    expect(initial.mappedCriteria.length).toBeGreaterThan(1);
    expect(result.closed).not.toBe(true);
});

test('review feedback limits the excerpt to redacted failed names and numeric assertion pairs', () => {
    const {failedTestFeedback} = require('../../src/components/editor/utils/pluginIssueVerification');
    const feedback = failedTestFeedback([
        {name:'decimal token=PRIVATE /Users/fixture/file', passed:false, comparison:{actual:'-1.4e-10', expected:'0.3'}, message:'stack secret\n+ -1.4e-10\n- 0.3\n'},
        {name:'passing', passed:true}, {name:'ignored', passed:false, skipped:true},
        {name:'pending', passed:false, todo:true},
        {name:'other', passed:false, comparison:{actual:'secret', expected:'0'}, message:'+ secret text\n- expected text'},
    ]);
    expect(feedback).toContain('expected 0.3, received -1.4e-10');
    expect(feedback).not.toMatch(/PRIVATE|fixture|passing|ignored|pending|secret|stack/);
    expect(failedTestFeedback([])).toBe('');
});

test('review suggests checks from numeric differences only, with space for editable feedback', () => {
    const {failedTestFeedback} = require('../../src/components/editor/utils/pluginIssueVerification');
    const failed = (actual, expected) => ({name:'calculation', passed:false, comparison:{actual, expected}});
    const draft = failedTestFeedback([failed('-0', '0'), failed('1', '-1'), failed('NaN', '2'),
        failed('5e-324', '0'), ...Array(100).fill(failed('0.30000000000000004', '0.3'))]);
    expect(draft.length).toBeLessThanOrEqual(1650);
    expect(draft).toContain('signed zero');
    expect(draft).toContain('second negation');
    expect(draft).toContain('nonfinite');
    expect(draft.match(/Check scale/g)).toHaveLength(1);
    expect(failedTestFeedback([{name:'0.3', passed:false, message:'expected 0.3'}])).not.toContain('Suggested checks');
    expect(failedTestFeedback([failed('2','3')])).not.toContain('Suggested checks');
});

test('restart preserves a developer rejection and refuses a different applied revision',()=>{
    const {controller,issue,workspace,clients,store}=setup();
    controller.discard({issue});
    const reopened=createPluginIssueVerificationController({workspace,client:clients.client,store,files:workspace.files()});
    reopened.open({issue,proposal:DECIMAL_REVIEW_PROPOSAL,attemptId:issue.attempts[0].id});
    expect(reopened.snapshot()).toMatchObject({proposalState:'discarded',writeAuthority:false});
    expect(reopened.applyProposal({issue}).ok).toBe(false);
    expect(reopened.restoreDiscarded({issue}).ok).toBe(true);
    expect(reopened.recordApplied({issue,files:DECIMAL_AMENDED_PROPOSAL})).toMatchObject({ok:false,writeAuthority:false});
    expect(reopened.snapshot().proposalState).toBe('proposed');
    expect(workspace.files()).toEqual(DECIMAL_REVIEW_FILES);
});
