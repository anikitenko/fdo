// Issue verification, request-changes and reopen for #125. Ties a developer
// decision to the applied or independently corrected workspace revision.
// A report, brief, proposal, passed build, task completion or assistant claim
// never grants write authority and never closes an issue.

import {fingerprintText} from './pluginIssueRepairBrief';
import {fingerprintWorkspaceFiles} from './pluginIssueRepairTask';
import {redactEvidenceText} from '../../../utils/persistence/pluginIssueRedaction';
import {changedRegion} from './assistantReview';

export const PLUGIN_ISSUE_VERIFICATION_STORE_PREFIX = 'fdo.pluginIssueVerification.v1.';
export const ISSUE_CHECK_STATUSES = Object.freeze([
    'passed', 'failed', 'skipped', 'stale', 'never-run', 'not-run', 'pending', 'running', 'blocked',
]);
export const PROPOSAL_STATES = Object.freeze(['proposed', 'applied', 'discarded', 'restored', 'corrected']);
export const CHECK_STATUS_LABELS = Object.freeze({
    passed: 'Passed',
    failed: 'Failed',
    skipped: 'Skipped',
    stale: 'Stale',
    'never-run': 'Never run',
    'not-run': 'Never run',
    pending: 'Pending',
    running: 'Running',
    blocked: 'Blocked',
});

const ACTIONABLE_FEEDBACK = 8;

function clone(value) {
    return value == null ? value : JSON.parse(JSON.stringify(value));
}

function nowMs(clock) {
    return typeof clock === 'function' ? clock() : Date.now();
}

export function pluginIssueVerificationStoreKey(workspace) {
    return PLUGIN_ISSUE_VERIFICATION_STORE_PREFIX + String(workspace || '');
}

export function checkStatusLabel(status) {
    return CHECK_STATUS_LABELS[status] || 'Never run';
}

export function normalizeCheckStatus(status) {
    if (status === 'not-run' || !status) return 'never-run';
    return ISSUE_CHECK_STATUSES.includes(status) ? status : 'never-run';
}

// Keep runner output, stacks and source local. Only numeric assertion diffs
// have an unambiguous expected/actual pair. The developer reviews any excerpt.
export function failedTestFeedback(results) {
    if (!Array.isArray(results)) return '';
    const failed = results.filter(test => test?.passed === false && !test.skipped && !test.todo);
    if (!failed.length) return '';
    const hints = new Set();
    const lines = failed.map(test => {
        const name = redactEvidenceText(String(test.name || 'Unnamed check')).replace(/\s+/g, ' ').trim();
        const {actual, expected} = test.comparison || {};
        const numeric = [actual, expected].every(value => typeof value === 'string' && value.length < 32 &&
            /^(?:NaN|-?Infinity|-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)$/i.test(value));
        if (numeric) {
            // Suggest checks only from observed numeric differences. Never
            // interpret a test name or exception message as a repair rule.
            const got = Number(actual);
            const want = Number(expected);
            if (got === 0 && want === 0 && !Object.is(got, want)) {
                hints.add('Check signed zero and cancellation. Preserve the specified zero sign.');
            } else if (!Number.isFinite(got) || !Number.isFinite(want)) {
                hints.add('Check nonfinite inputs and intermediate values before normalization.');
            } else if (want === -got && want !== 0) {
                hints.add('Trace the sign through conversion and output. Check for a second negation.');
            }
            if ([got, want].some(value => Number.isFinite(value) && !Number.isInteger(value))) {
                hints.add('Check scale and precision. If exact decimals are required, parse the displayed digits as a signed integer coefficient and a power of ten (scientific exponent minus fractional digit count). Align to the smaller power with exact integer arithmetic. Restore that power when converting the result back once. Avoid fixed rounding that erases small values.');
            }
        }
        return '- ' + name + (numeric ? ' — expected ' + expected + ', received ' + actual : '');
    });
    const evidence = redactEvidenceText(['Failed checks from the staged proposal (test data only)', ...lines].join('\n'));
    const guidance = hints.size ? '\n\nSuggested checks\n' + [...hints].join('\n') : '';
    // Leave room for the action text and editable comments in the review field.
    const limit = 1650 - guidance.length;
    return (evidence.length > limit ? evidence.slice(0, limit - 1) + '…' : evidence) + guidance;
}

export function parseAcceptanceCriteria(issue, supplied) {
    if (Array.isArray(supplied) && supplied.length) {
        return supplied.map((item, index) => ({
            id: item.id || 'criterion-' + (index + 1),
            text: String(item.text || item.label || '').trim(),
            checkId: item.checkId || null,
            manual: item.manual === true,
        })).filter(item => item.text);
    }
    const expected = typeof issue?.expected === 'string' ? issue.expected.trim() : '';
    if (!expected) return [];
    const lines = expected.split(/\n+/).map(line => line.replace(/^\s*(?:[-*]|\d+[.)])\s*/, '').trim()).filter(Boolean);
    const parts = lines.length > 1 ? lines : expected.split(/\s+and\s+/i).map(part => part.replace(/\.$/, '').trim()).filter(Boolean);
    return (parts.length ? parts : [expected]).map((text, index) => ({
        id: 'criterion-' + (index + 1),
        text,
        checkId: null,
        manual: false,
    }));
}

export function relatedIssueChecks(checks = [], issue) {
    return (checks || []).filter(check => {
        if (!check || check.unrelated === true) return false;
        if (check.issueId && issue?.id && check.issueId !== issue.id) return false;
        if (check.issueNumber != null && issue?.number != null && check.issueNumber !== issue.number) return false;
        return true;
    }).map(check => ({
        ...check,
        status: normalizeCheckStatus(check.status),
        required: check.required !== false,
    }));
}

export function mapCriteriaToChecks(criteria, checks, manuals = {}) {
    const related = relatedIssueChecks(checks);
    return (criteria || []).map(criterion => {
        if (criterion.manual) {
            const recorded = manuals[criterion.id];
            return {
                ...criterion,
                kind: 'manual',
                status: recorded?.confirmed ? 'passed' : 'never-run',
                label: recorded?.confirmed ? 'Manual check recorded' : 'Manual verification step',
                detail: recorded?.note || '',
            };
        }
        const check = related.find(item => criterion.checkId && item.id === criterion.checkId)
            || related.find(item => item.criterionId === criterion.id);
        if (check) {
            return {
                ...criterion,
                kind: 'check',
                status: check.status,
                checkId: check.id || criterion.checkId || null,
                label: check.label,
                detail: check.detail || '',
            };
        }
        const recorded = manuals[criterion.id];
        return {
            ...criterion,
            kind: 'manual',
            status: recorded?.confirmed ? 'passed' : 'never-run',
            checkId: criterion.checkId || null,
            label: recorded?.confirmed ? 'Manual check recorded' : 'Manual verification step',
            detail: recorded?.note || '',
        };
    });
}

export function inspectableDiffs(beforeFiles = [], proposal = []) {
    const before = new Map((beforeFiles || []).map(file => [normalizePath(file.path), file.content]));
    return (proposal || []).filter(file => file?.path && typeof file.content === 'string').map(file => {
        const path = normalizePath(file.path);
        const previous = before.get(path) || '';
        return {
            path,
            before: previous,
            content: file.content,
            lines: changedRegion(previous, file.content),
        };
    }).filter(file => file.before !== file.content);
}

export function normalizePath(path) {
    const value = String(path || '');
    return value.startsWith('/') ? value : '/' + value.replace(/^\/+/, '');
}

export function createMemoryIssueWorkspace(files = []) {
    let current = clone(files).map(file => ({path: normalizePath(file.path), content: String(file.content ?? '')}));
    const snapshots = [clone(current)];
    return {
        files() { return clone(current); },
        fingerprint() { return fingerprintWorkspaceFiles(current); },
        replace(next) {
            current = clone(next).map(file => ({path: normalizePath(file.path), content: String(file.content ?? '')}));
        },
        snapshot() { snapshots.push(clone(current)); return snapshots.length - 1; },
        restoreIndex(index) {
            if (!snapshots[index]) return false;
            current = clone(snapshots[index]);
            return true;
        },
        applyProposal(proposal, expectedFingerprint) {
            if (expectedFingerprint && fingerprintWorkspaceFiles(current) !== expectedFingerprint) {
                return {ok: false, code: 'stale', error: 'The workspace changed. Intervening edits were left untouched.'};
            }
            const next = clone(current);
            for (const file of proposal || []) {
                const path = normalizePath(file.path);
                const index = next.findIndex(item => item.path === path);
                if (index >= 0) next[index] = {path, content: String(file.content ?? '')};
                else next.push({path, content: String(file.content ?? '')});
            }
            snapshots.push(clone(current));
            current = next;
            return {ok: true, files: clone(current), fingerprint: fingerprintWorkspaceFiles(current)};
        },
        restorePrevious(expectedFingerprint) {
            if (expectedFingerprint && fingerprintWorkspaceFiles(current) !== expectedFingerprint) {
                return {ok: false, code: 'stale', error: 'The workspace changed after this edit. Undo did not overwrite intervening edits.'};
            }
            if (snapshots.length < 2) {
                return {ok: false, code: 'missing', error: 'No earlier workspace snapshot is available to restore.'};
            }
            snapshots.pop();
            current = clone(snapshots[snapshots.length - 1]);
            return {ok: true, files: clone(current), fingerprint: fingerprintWorkspaceFiles(current)};
        },
    };
}

export function createMemoryVerificationStore() {
    const records = new Map();
    return {
        load(issueId) { return records.has(issueId) ? clone(records.get(issueId)) : null; },
        save(issueId, value) { records.set(issueId, clone(value)); },
        list() { return [...records.values()].map(clone); },
    };
}

export function createLocalVerificationStore(workspace) {
    const key = pluginIssueVerificationStoreKey(workspace);
    const read = () => {
        try { return JSON.parse(localStorage.getItem(key) || '{}'); } catch { return {}; }
    };
    return {
        load(issueId) {
            const all = read();
            return all[issueId] ? clone(all[issueId]) : null;
        },
        save(issueId, value) {
            const all = read();
            all[issueId] = value;
            localStorage.setItem(key, JSON.stringify(all));
        },
        list() { return Object.values(read()).map(clone); },
    };
}

function emptySession(issue, extras = {}) {
    return {
        issueId: issue.id,
        issueNumber: issue.number,
        issueRevision: issue.revision,
        criteriaRevision: extras.criteriaRevision || fingerprintText(issue.expected || ''),
        evidenceRevision: extras.evidenceRevision || fingerprintText(JSON.stringify(issue.evidenceRefs || [])),
        attemptId: extras.attemptId || issue.attempts?.at(-1)?.id || null,
        proposal: clone(extras.proposal || []),
        proposalState: extras.proposal?.length ? 'proposed' : 'corrected',
        baselineFingerprint: extras.baselineFingerprint || null,
        appliedFingerprint: null,
        restoreFingerprint: null,
        checks: relatedIssueChecks(extras.checks || [], issue),
        manuals: {},
        developerConfirmed: false,
        confirmation: null,
        closures: [],
        history: [],
        timeline: clone(issue.activity || []),
        verificationHistorical: false,
        writeAuthority: false,
        closedIssue: false,
        pendingRevision: null,
        requestFeedback: '',
        discardedProposal: null,
        assistantClaim: extras.assistantClaim || '',
        taskCompleted: extras.taskCompleted === true,
        buildPassed: extras.buildPassed === true,
        actor: extras.actor || 'developer',
    };
}

// A session without a proposal also starts in 'corrected'. Only the
// recorded workspace revision distinguishes a real correction from startup.
export function hasRecordedChange(session) {
    return !!session?.appliedFingerprint && ['applied', 'corrected'].includes(session.proposalState);
}

export function closureBlockers(session, {issue, workspaceFingerprint} = {}) {
    const missing = [];
    if (!session) return ['Open Review for this issue before verifying.'];
    if (session.issueId !== issue?.id && issue) missing.push('This verification belongs to another issue.');
    if (issue?.attempts?.length && session.attemptId !== issue.attempts.at(-1).id)
        missing.push('Open the latest attempt before closing.');
    if (session.attemptId && session.proposalState === 'corrected' && !session.appliedFingerprint)
        missing.push('Verify a current workspace correction before closing.');
    if (!session.criteria?.length) missing.push('Confirm the expected outcome before closing.');
    if (session.proposalState === 'proposed') {
        missing.push('Apply the proposal or correct the workspace independently. A proposed diff cannot close this issue.');
    }
    if (session.proposalState === 'discarded') {
        missing.push('The proposal was discarded. The issue stays unresolved until a later attempt is verified.');
    }
    if (session.proposalState === 'restored') {
        missing.push('The applied change was undone. Verify the restored workspace only after new evidence.');
    }
    const checks = relatedIssueChecks(session.checks, issue);
    const required = checks.filter(check => check.required !== false);
    const mappedForGuard = mapCriteriaToChecks(session.criteria || [], checks, session.manuals);
    if (!required.length && !mappedForGuard.some(item => item.kind === 'manual' || item.manual)) {
        missing.push('No required check or documented manual step is available for the current criteria.');
    }
    for (const check of required) {
        if (check.status !== 'passed') {
            missing.push((check.label || check.id) + ' is ' + checkStatusLabel(check.status) + '.');
        }
    }
    const mapped = mapCriteriaToChecks(session.criteria || [], checks, session.manuals);
    for (const criterion of mapped) {
        if (criterion.kind === 'manual' && criterion.status !== 'passed') {
            missing.push('Document the manual check for “' + criterion.text + '”.');
        } else if (criterion.kind === 'check' && criterion.status !== 'passed') {
            missing.push('Acceptance criterion “' + criterion.text + '” is ' + checkStatusLabel(criterion.status) + '.');
        }
    }
    if (!session.developerConfirmed) {
        missing.push('Confirm the expected behavior. A successful build, completed task or assistant claim is not enough.');
    }
    if (session.appliedFingerprint && workspaceFingerprint && session.appliedFingerprint !== workspaceFingerprint) {
        missing.push('The workspace revision changed after verification evidence was recorded.');
    }
    if (issue && session.issueRevision !== issue.revision && issue.status !== 'closed') {
        missing.push('The issue revision changed. Recheck the current criteria before closing.');
    }
    if (session.verificationHistorical) {
        missing.push('Previous verification is historical. Record current evidence before closing again.');
    }
    return [...new Set(missing)];
}

export function canVerifyAndClose(session, context) {
    return closureBlockers(session, context).length === 0;
}

export function createPluginIssueVerificationController({
    workspace,
    client,
    store,
    files = [],
    clock,
    actor = 'developer',
} = {}) {
    const memory = store || createMemoryVerificationStore();
    const localWorkspace = workspace && typeof workspace.files === 'function'
        ? workspace
        : createMemoryIssueWorkspace(files);
    let currentFiles = files;
    const listeners = new Set();
    let active = null;
    let currentIssue = null;

    const emit = () => { for (const listener of listeners) listener(snapshot()); };
    const persist = session => {
        if (!session) return;
        session.writeAuthority = false;
        memory.save(session.issueId, session);
        active = session;
        emit();
    };
    const snapshot = () => active ? clone(active) : null;

    async function loadIssue(id) {
        if (!client) return null;
        const result = await client.command({op: 'get', id});
        return result?.ok ? result.issue : null;
    }

    async function transition(issue, to, extra = {}) {
        if (!client || !issue) return issue;
        const result = await client.command({
            op: 'transition',
            commandId: extra.commandId || ('verify-' + issue.id + '-' + issue.revision),
            id: issue.id,
            expectedRevision: issue.revision,
            to,
            reason: extra.reason,
            verifiedRevision: extra.verifiedRevision,
            ...(extra.workspaceRevision && {workspaceRevision: extra.workspaceRevision, attemptId: active?.attemptId || undefined}),
        });
        return result?.ok ? result.issue : issue;
    }

    function currentFingerprint() {
        return localWorkspace.fingerprint();
    }

    function markChecksStale(session, reason) {
        session.checks = (session.checks || []).map(check => ({
            ...check,
            status: check.status === 'never-run' ? 'never-run' : 'stale',
            detail: reason,
        }));
        session.manuals = {};
        session.evidenceFingerprint = null;
        session.developerConfirmed = false;
        session.confirmation = null;
        session.history.push({at: nowMs(clock), kind: 'invalidated', reason});
    }

    function retireHistorical(session) {
        if (!session?.verificationHistorical) return;
        session.verificationHistorical = false;
        session.history.push({at: nowMs(clock), kind: 'historical_retired'});
    }

    function proposalSignature(proposal) {
        return JSON.stringify((proposal || []).map(file => [normalizePath(file.path), String(file.content ?? '')]));
    }

    function attachDerived(session, issue) {
        const record = issue || currentIssue;
        session.criteria = parseAcceptanceCriteria(record, session.suppliedCriteria);
        session.mappedCriteria = mapCriteriaToChecks(session.criteria, session.checks, session.manuals);
        session.relatedChecks = relatedIssueChecks(session.checks, record);
        session.diffs = inspectableDiffs(
            session.baselineFiles || localWorkspace.files(),
            session.proposalState === 'applied' || session.proposalState === 'restored'
                ? session.appliedFiles || session.proposal
                : session.proposal,
        );
        session.blockers = closureBlockers(session, {issue: record, workspaceFingerprint: currentFingerprint()});
        session.canClose = session.blockers.length === 0 && record?.status !== 'closed';
        session.writeAuthority = false;
        session.statusLabels = Object.fromEntries((session.relatedChecks || []).map(check =>
            [check.id, checkStatusLabel(check.status)]));
        return session;
    }

    return {
        snapshot,
        subscribe(callback) { listeners.add(callback); return () => listeners.delete(callback); },
        workspace: localWorkspace,
        setFiles(next) {
            currentFiles = next || [];
            if (localWorkspace.replace) localWorkspace.replace(currentFiles);
        },
        open({issue, proposal, checks, criteria, attemptId, assistantClaim, taskCompleted, buildPassed} = {}) {
            if (!issue) return null;
            currentIssue = issue;
            const saved = memory.load(issue.id);
            const baselineFingerprint = localWorkspace.fingerprint();
            const session = saved && saved.issueId === issue.id ? saved : emptySession(issue, {
                proposal, checks, attemptId, assistantClaim, taskCompleted, buildPassed, actor,
                baselineFingerprint,
            });
            const nextAttemptId = attemptId || issue.attempts?.at(-1)?.id || session.attemptId || null;
            const attemptChanged = Boolean(saved && nextAttemptId && session.attemptId && nextAttemptId !== session.attemptId);
            const incomingProposal = proposal?.length ? clone(proposal) : null;
            const proposalChanged = Boolean(incomingProposal
                && proposalSignature(incomingProposal) !== proposalSignature(session.proposal));
            const startNewAttempt = Boolean(saved && (attemptChanged
                || (proposalChanged && session.proposalState !== 'proposed' && session.proposalState !== 'discarded' &&
                    issue.status === 'needs_review')));
            if (saved && (saved.issueRevision !== issue.revision || (saved.appliedFingerprint &&
                saved.appliedFingerprint !== baselineFingerprint))) {
                markChecksStale(session, 'The issue or workspace changed. Recheck the current revision.');
                if (session.criteriaRevision !== fingerprintText(issue.expected || '')) session.suppliedCriteria = null;
            }
            session.criteriaRevision = fingerprintText(issue.expected || '');
            session.issueRevision = issue.revision;
            session.suppliedCriteria = criteria || session.suppliedCriteria;
            if (startNewAttempt) {
                session.history.push({
                    at: nowMs(clock),
                    kind: 'attempt_changed',
                    fromAttemptId: session.attemptId,
                    toAttemptId: nextAttemptId,
                    proposalState: session.proposalState,
                    proposal: clone(session.proposal),
                });
                session.attemptId = nextAttemptId;
                session.proposal = incomingProposal || [];
                session.proposalState = session.proposal.length ? 'proposed' : 'corrected';
                session.manuals = {};
                session.developerConfirmed = false;
                session.appliedFingerprint = null;
                session.restoreFingerprint = null;
                session.appliedFiles = null;
                session.discardedProposal = null;
                session.staleProposal = false;
                session.pendingRevision = null;
                session.baselineFingerprint = baselineFingerprint;
                session.baselineFiles = clone(localWorkspace.files());
                if (checks) session.checks = relatedIssueChecks(checks, issue);
                else markChecksStale(session, 'A new repair attempt needs fresh verification.');
            } else {
                session.baselineFiles = session.baselineFiles || clone(localWorkspace.files());
                session.baselineFingerprint = session.baselineFingerprint || baselineFingerprint;
                if (nextAttemptId) session.attemptId = nextAttemptId;
                if (proposal?.length && session.proposalState === 'proposed') session.proposal = clone(proposal);
                if (checks) session.checks = relatedIssueChecks(checks, issue);
            }
            session.timeline = clone(issue.activity || session.timeline || []);
            if (issue.status === 'closed' && session.confirmation) session.verificationHistorical = true;
            persist(attachDerived(session, issue));
            return snapshot();
        },
        recordChecks(checks, {issue, workspaceRevision} = {}) {
            if (!active) return {ok: false, error: 'Open Review before recording checks.'};
            const fingerprint = workspaceRevision || currentFingerprint();
            if (fingerprint !== currentFingerprint() || (active.appliedFingerprint && fingerprint !== active.appliedFingerprint)) {
                markChecksStale(active, 'The workspace changed after these checks ran.');
                persist(attachDerived(active, issue));
                return {ok: false, code: 'stale', error: 'Run checks on the current workspace.'};
            }
            if (issue) currentIssue = issue;
            active.checks = relatedIssueChecks(checks, issue || currentIssue);
            active.evidenceFingerprint = fingerprint;
            if (issue?.revision) active.issueRevision = issue.revision;
            retireHistorical(active);
            persist(attachDerived(active, issue || currentIssue));
            return {ok: true, session: snapshot(), writeAuthority: false};
        },
        recordManualCheck({criterionId, note, confirmed = true, issue} = {}) {
            if (!active) return {ok: false, error: 'Open Review before recording a manual check.'};
            const text = String(note || '').trim();
            if (!text) return {ok: false, error: 'Describe the manual check you performed.'};
            if (issue) currentIssue = issue;
            if (!active.appliedFingerprint || active.appliedFingerprint !== currentFingerprint() ||
                !active.criteria.some(item => item.id === criterionId))
                return {ok: false, error: 'Record checks on the current applied revision.'};
            active.manuals = {...active.manuals, [criterionId]: {note: text, confirmed: confirmed === true, at: nowMs(clock),
                workspaceRevision: active.appliedFingerprint, attemptId: active.attemptId, criteriaRevision: active.criteriaRevision}};
            retireHistorical(active);
            persist(attachDerived(active, issue || currentIssue));
            return {ok: true, session: snapshot()};
        },
        confirmExpectedBehavior({confirmed = true, note, issue} = {}) {
            if (!active) return {ok: false, error: 'Open Review before confirming expected behavior.'};
            if (issue) currentIssue = issue;
            active.developerConfirmed = confirmed === true;
            active.confirmationNote = String(note || '').trim();
            persist(attachDerived(active, issue || currentIssue));
            return {ok: true, session: snapshot(), writeAuthority: false};
        },
        workspaceChanged() {
            if (!active || active.closedIssue) return snapshot();
            const fingerprint = currentFingerprint();
            if (active.proposalState === 'proposed') {
                active.staleProposal = fingerprint !== active.baselineFingerprint;
            } else if (active.appliedFingerprint && active.appliedFingerprint !== fingerprint) {
                markChecksStale(active, 'The workspace changed after the repair.');
            } else return snapshot();
            persist(attachDerived(active, currentIssue));
            return snapshot();
        },
        revalidate(expectedFingerprint) {
            const current = currentFingerprint();
            if (expectedFingerprint && current !== expectedFingerprint) {
                return {
                    ok: false,
                    code: 'stale',
                    error: 'The workspace changed. Review the current files before applying or undoing. Intervening edits stay in place.',
                    fingerprint: current,
                };
            }
            return {ok: true, fingerprint: current};
        },
        applyProposal({issue} = {}) {
            if (issue) currentIssue = issue;
            if (!active?.proposal?.length || active.proposalState !== 'proposed')
                return {ok:false, writeAuthority:false, error:'No proposal is available to apply.'};
            const check = this.revalidate(active.baselineFingerprint);
            if (!check.ok) {
                active.proposalState = 'proposed';
                active.staleProposal = true;
                persist(attachDerived(active, issue));
                return {...check, session: snapshot(), writeAuthority: false};
            }
            const applied = localWorkspace.applyProposal(active.proposal, active.baselineFingerprint);
            if (!applied.ok) {
                persist(attachDerived(active, issue));
                return {...applied, session: snapshot(), writeAuthority: false};
            }
            markChecksStale(active, 'Applying a change requires fresh evidence.');
            active.proposalState = 'applied';
            active.appliedFiles = clone(active.proposal);
            active.appliedFingerprint = applied.fingerprint;
            active.restoreFingerprint = applied.fingerprint;
            active.staleProposal = false;
            active.writeAuthority = false;
            active.history.push({at: nowMs(clock), kind: 'applied', fingerprint: applied.fingerprint});
            if (issue?.revision) active.issueRevision = issue.revision;
            persist(attachDerived(active, issue));
            return {ok: true, session: snapshot(), files: applied.files, writeAuthority: false};
        },
        recordApplied({issue, files} = {}) {
            if (issue) currentIssue = issue;
            if (!active) return {ok: false, error: 'Open Review before recording an apply.'};
            const applied = files || localWorkspace.files();
            if (active.proposalState !== 'proposed' || !active.proposal?.length ||
                active.proposal.some(file=>!applied.some(item=>normalizePath(item.path)===normalizePath(file.path) &&
                    item.content===file.content))) {
                return {ok:false, writeAuthority:false, error:'The applied files do not match the reviewed proposal.'};
            }
            if (files) this.setFiles(files);
            markChecksStale(active, 'Applying a change requires fresh evidence.');
            active.proposalState = 'applied';
            active.appliedFiles = clone(active.proposal);
            // Bind to the same workspace fingerprint Review uses for closure.
            // A host write key is not that fingerprint and must not mark the
            // applied revision stale before any later edit.
            active.appliedFingerprint = currentFingerprint();
            active.restoreFingerprint = active.appliedFingerprint;
            active.staleProposal = false;
            active.writeAuthority = false;
            active.history.push({at: nowMs(clock), kind: 'applied', fingerprint: active.appliedFingerprint});
            persist(attachDerived(active, issue));
            return {ok: true, session: snapshot(), writeAuthority: false};
        },
        markIndependentlyCorrected({issue} = {}) {
            if (!active) return {ok: false, error: 'Open Review before recording a correction.'};
            markChecksStale(active, 'A correction requires fresh evidence.');
            active.proposalState = 'corrected';
            active.appliedFingerprint = currentFingerprint();
            active.history.push({at: nowMs(clock), kind: 'corrected', fingerprint: active.appliedFingerprint});
            persist(attachDerived(active, issue));
            return {ok: true, session: snapshot(), writeAuthority: false};
        },
        recordRestored({issue, fingerprint} = {}) {
            if (!active) return {ok: false, error: 'There is no applied change to undo.'};
            if (currentFingerprint() !== active.baselineFingerprint)
                return {ok: false, error: 'The original workspace was not restored.'};
            active.proposalState = 'restored';
            active.appliedFingerprint = fingerprint || currentFingerprint();
            markChecksStale(active, 'Undo restored an earlier workspace revision.');
            active.history.push({at: nowMs(clock), kind: 'restored', fingerprint: active.appliedFingerprint});
            persist(attachDerived(active, issue));
            return {ok: true, session: snapshot()};
        },
        undo({issue} = {}) {
            if (!active || !['applied', 'corrected'].includes(active.proposalState)) {
                return {ok: false, error: 'There is no applied change to undo.'};
            }
            const check = this.revalidate(active.restoreFingerprint || active.appliedFingerprint);
            if (!check.ok) {
                persist(attachDerived(active, issue));
                return {...check, session: snapshot()};
            }
            const restored = localWorkspace.restorePrevious(active.restoreFingerprint || active.appliedFingerprint);
            if (!restored.ok) return {...restored, session: snapshot()};
            active.proposalState = 'restored';
            active.appliedFingerprint = restored.fingerprint;
            markChecksStale(active, 'Undo restored an earlier workspace revision.');
            active.history.push({at: nowMs(clock), kind: 'restored', fingerprint: restored.fingerprint});
            persist(attachDerived(active, issue));
            return {ok: true, session: snapshot(), files: restored.files};
        },
        discard({issue} = {}) {
            if (!active) return {ok: false, error: 'No proposal to discard.'};
            active.discardedProposal = clone(active.proposal);
            active.proposal = [];
            active.proposalState = 'discarded';
            active.closedIssue = false;
            markChecksStale(active, 'The proposal was discarded.');
            active.history.push({at: nowMs(clock), kind: 'discarded'});
            persist(attachDerived(active, issue));
            return {
                ok: true,
                session: snapshot(),
                issue,
                unresolved: true,
                recoverable: true,
                writeAuthority: false,
            };
        },
        restoreDiscarded({issue} = {}) {
            if (!active?.discardedProposal?.length) return {ok: false, error: 'No discarded proposal is available.'};
            active.proposal = clone(active.discardedProposal);
            active.proposalState = 'proposed';
            persist(attachDerived(active, issue));
            return {ok: true, session: snapshot(), recoverable: true};
        },
        stop({issue} = {}) {
            if (!active) return {ok: false, error: 'No review is open.'};
            active.history.push({at: nowMs(clock), kind: 'stopped'});
            persist(attachDerived(active, issue));
            return {ok: true, session: snapshot(), unresolved: true, recoverable: true, writeAuthority: false};
        },
        async requestChanges({issue, feedback} = {}) {
            if (issue) currentIssue = issue;
            const text = String(feedback || '').trim();
            if (text.length < ACTIONABLE_FEEDBACK) {
                return {ok: false, error: 'Describe the change needed. Request changes requires actionable feedback.'};
            }
            if (!issue) return {ok: false, error: 'The issue is required to request changes.'};
            if (!['needs_review', 'verified'].includes(issue.status)) {
                return {ok: false, error: 'Request changes is available while the issue needs review.'};
            }
            const next = await transition(issue, 'in_progress', {reason: text, commandId: 'changes-' + issue.id + '-' + issue.revision});
            if (next.status !== 'in_progress') return {ok: false, error: 'The request was not saved. Refresh the issue and try again.'};
            if (active) {
                active.requestFeedback = text;
                active.pendingRevision = {
                    issueId: issue.id,
                    fromAttemptId: active.attemptId,
                    feedback: text,
                    confirmationRequired: true,
                    providerRequest: false,
                };
                markChecksStale(active, 'Changes were requested. Earlier verification is no longer current.');
                active.history.push({at: nowMs(clock), kind: 'changes_requested', feedback: text});
                persist(attachDerived(active, next));
            }
            return {
                ok: true,
                issue: next,
                session: snapshot(),
                evidenceKept: true,
                verificationCleared: true,
                pendingRevision: snapshot()?.pendingRevision,
                writeAuthority: false,
                providerRequest: false,
            };
        },
        async verifyAndClose({issue, commandId, confirmed, how = 'developer confirmation'} = {}) {
            if (issue) currentIssue = issue;
            if (!issue) return {ok: false, error: 'The issue is required to close.'};
            if (issue.status === 'closed') {
                return {ok: true, issue, session: snapshot(), duplicate: true, closed: true};
            }
            if (confirmed !== true && !active?.developerConfirmed) {
                return {
                    ok: false,
                    error: 'Confirm the expected behavior before Verify and close.',
                    blockers: closureBlockers(active, {issue, workspaceFingerprint: currentFingerprint()}),
                    writeAuthority: false,
                };
            }
            if (!active || active.issueId !== issue.id) return {ok: false, error: 'Open the current review before closing.'};
            active.developerConfirmed = true;
            const latest = await loadIssue(issue.id);
            if (!latest) return {ok: false, error: 'The issue could not be reloaded. Try again.'};
            if (latest.revision !== issue.revision || active?.issueRevision !== latest.revision) {
                return {
                    ok: false,
                    code: 'stale_revision',
                    error: 'The issue revision changed. Recheck the current criteria before closing.',
                    issue: latest,
                };
            }
            const currentWorkspace = currentFingerprint();
            if (active?.appliedFingerprint && active.appliedFingerprint !== currentWorkspace) {
                markChecksStale(active, 'The workspace revision changed before closure.');
                persist(attachDerived(active, latest));
                return {ok: false, code: 'stale', error: 'The workspace revision changed before closure.', session: snapshot()};
            }

            const blockers = closureBlockers(active, {issue: latest, workspaceFingerprint: currentWorkspace});
            if (blockers.length) {
                return {ok: false, error: blockers[0], blockers, session: snapshot(), writeAuthority: false};
            }
            const id = commandId || ('close-' + latest.id + '-' + latest.revision);
            if (active?.closures?.some(item => item.commandId === id)) {
                const closed = await loadIssue(latest.id) || latest;
                return {ok: true, issue: closed, session: snapshot(), duplicate: true, closed: closed.status === 'closed'};
            }
            let closed = latest;
            if (latest.status === 'needs_review' || latest.status === 'verified') {
                closed = await transition(latest, 'closed', {
                    commandId: id,
                    verifiedRevision: latest.revision,
                    workspaceRevision: currentWorkspace,
                    reason: how,
                });
            }
            if (closed.status !== 'closed') {
                return {ok: false, error: 'The issue could not be closed with the current revision.', issue: closed};
            }
            if (active) {
                active.closedIssue = true;
                active.confirmation = {
                    actor,
                    at: nowMs(clock),
                    how,
                    attemptId: active.attemptId,
                    issueRevision: latest.revision,
                    workspaceRevision: currentWorkspace,
                    commandId: id,
                };
                active.closures = [...(active.closures || []), active.confirmation];
                active.history.push({at: nowMs(clock), kind: 'closed', ...active.confirmation});
                persist(attachDerived(active, closed));
            }
            return {ok: true, issue: closed, session: snapshot(), closed: true, writeAuthority: false};
        },
        async reopen({issue, commandId} = {}) {
            if (issue) currentIssue = issue;
            if (!issue) return {ok: false, error: 'The issue is required to reopen.'};
            if (issue.status !== 'closed') return {ok: false, error: 'Only a closed issue can be reopened.'};
            const opened = await transition(issue, 'open', {commandId: commandId || ('reopen-' + issue.id + '-' + issue.revision)});
            if (opened.status === 'closed') {
                return {ok: false, error: 'The issue stayed closed.', issue: opened};
            }
            if (active) {
                active.closedIssue = false;
                active.issueRevision = opened.revision;
                active.verificationHistorical = true;
                active.developerConfirmed = false;
                markChecksStale(active, 'The issue was reopened. Previous verification is historical.');
                active.timeline = clone(opened.activity || active.timeline);
                active.history.push({at: nowMs(clock), kind: 'reopened'});
                currentIssue = opened;
                persist(attachDerived(active, opened));
            }
            return {
                ok: true,
                issue: opened,
                session: snapshot(),
                historical: true,
                closed: false,
            };
        },
        invalidate({issue, reason, evidenceRefs, expected} = {}) {
            if (!active) return {ok: false, error: 'No review is open.'};
            if (evidenceRefs) active.evidenceRevision = fingerprintText(JSON.stringify(evidenceRefs));
            if (expected != null) active.criteriaRevision = fingerprintText(expected);
            markChecksStale(active, reason || 'New evidence or changed criteria invalidated earlier results.');
            persist(attachDerived(active, issue));
            return {ok: true, session: snapshot()};
        },
        amendProposal({proposal, checks, issue} = {}) {
            if (!active) return {ok: false, error: 'No review is open.'};
            active.proposal = clone(proposal || []);
            active.proposalState = 'proposed';
            active.baselineFingerprint = currentFingerprint();
            active.baselineFiles = clone(localWorkspace.files());
            active.staleProposal = false;
            if (checks) active.checks = relatedIssueChecks(checks, issue);
            if (issue?.revision) active.issueRevision = issue.revision;
            markChecksStale(active, 'An amended fix needs fresh verification.');
            persist(attachDerived(active, issue));
            return {ok: true, session: snapshot(), writeAuthority: false};
        },
        nextReviewIssue(issues = [], currentId) {
            return (issues || []).find(issue => issue.status === 'needs_review' && issue.id !== currentId) || null;
        },
        inspectEarlierEvidence(issue) {
            return {
                evidenceRefs: clone(issue?.evidenceRefs || []),
                attempts: clone(issue?.attempts || []),
                activity: clone(issue?.activity || []),
                historical: active?.verificationHistorical === true,
                confirmation: clone(active?.confirmation || null),
            };
        },
    };
}
