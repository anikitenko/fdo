import {answerPaths, decisionPayload} from '../../../utils/ai/generation/repairDecision';
import {guardedRepair} from './repairGuard';
import {workspaceTestBaseline} from './regressionSignals';
import {fingerprintWorkspaceFiles} from './workspaceFingerprint';
export {fingerprintWorkspaceFiles};
// Linked plugin-issue repair tasks for #124. Runs one confirmed attempt through
// the existing Gateway, persists checkpoints, and restores interrupted work
// without replaying a provider request. A report, queue, saved answer, proposal
// or passed build never grants write authority and never closes an issue.

import {effectiveRepairSettings, fileStateForScope, fingerprintText, repairBriefTaskPrompt, workspaceFilePath} from './pluginIssueRepairBrief';
import {parseAiWorkspacePlanResponse} from './aiCodingAgentPlanResponse';
import {routeFor} from './assistantPolicy';
import {formatPlanFiles} from './aiCodingAgentPlanRepair';

export const PLUGIN_ISSUE_REPAIR_STORE_PREFIX = 'fdo.pluginIssueRepair.v1.';
export const ACTIVE_REPAIR_ATTEMPT = new Set(['pending', 'running', 'paused']);
export const INSPECTABLE_REPAIR_ATTEMPT = new Set(['pending', 'running', 'paused', 'stopped', 'failed', 'completed']);
export const TERMINAL_REPAIR_ATTEMPT = new Set(['stopped', 'failed', 'completed']);


export function pluginIssueRepairStoreKey(workspace) {
    return PLUGIN_ISSUE_REPAIR_STORE_PREFIX + String(workspace || '');
}

function fingerprintCriteria(issue) {
    return fingerprintText(JSON.stringify([issue.title, issue.observed, issue.expected, issue.priority]));
}

export function fingerprintIssueEvidence(issue) {
    return fingerprintText(JSON.stringify(issue?.evidenceRefs || []));
}

export function fingerprintRepairScope({pluginKey, issueId, issueRevision, paths, destination} = {}) {
    return fingerprintText(JSON.stringify({
        pluginKey: pluginKey || '',
        issueId: issueId || '',
        issueRevision: issueRevision || 0,
        paths: [...(paths || [])].sort(),
        destination: destination || '',
    }));
}

export function inspectablePluginIssueAttempt(issue) {
    const linked = (issue?.attempts || []).filter(attempt =>
        attempt.taskLink === 'linked' && INSPECTABLE_REPAIR_ATTEMPT.has(attempt.status) && attempt.taskId);
    return linked.find(attempt => ACTIVE_REPAIR_ATTEMPT.has(attempt.status)) || linked.at(-1) || null;
}

export function pluginIssueNeedsFreshBrief(issue) {
    if (!issue || !['in_progress', 'open'].includes(issue.status)) return false;
    const attempt = inspectablePluginIssueAttempt(issue);
    return !!attempt && attempt.status === 'completed';
}

export function activePluginIssueAttempt(issue) {
    return (issue?.attempts || []).find(attempt =>
        attempt.taskLink === 'linked' && ACTIVE_REPAIR_ATTEMPT.has(attempt.status) && attempt.taskId) || null;
}

export function activePluginRepair(issues = []) {
    for (const issue of issues) {
        const attempt = activePluginIssueAttempt(issue);
        if (attempt) return {issue, attempt};
    }
    return null;
}

export function classifyRepairFailure(value) {
    const message = String(value?.error || value?.message || value || '').trim();
    const code = String(value?.code || '').toLowerCase();
    if (value?.uncertain || value?.reconciliation) return {
        kind: 'uncertain', title: 'Provider outcome unknown', requestSent:value.requestSent === true,
        explanation: value.reconciliation ? message : 'The interrupted provider request may have been charged.',
        nextStep: value.reconciliation ? 'Review the saved work before continuing.' : 'Resume to check the remaining allowance before any retry.',
    };
    if (value?.guideRecovery || value?.requestSent === false && !value.preflight && code !== 'preflight_overflow') {
        const sent = value.requestSent === true;
        return {
            kind: value.guideRecovery ? 'guide' : 'blocked',
            title: value.guideRecovery ? 'The plugin guide needs an SDK update' : 'Repair could not start',
            requestSent: sent,
            explanation: sent ? 'The request was sent. Completed steps stay saved.' : 'No provider request was sent.',
            nextStep: value.guideRecovery ? 'Review the SDK update before resuming this repair.' : message,
        };
    }
    if (value?.preflight === true || code === 'preflight_overflow' ||
        /required coding context and response allowance exceed|needs a smaller context|preflight overflow/i.test(message)) {
        return {
            kind: 'preflight_overflow',
            requestSent: false,
            title: 'This request needs a smaller context',
            explanation: 'FDO stopped this step before dispatch. No provider request was sent.',
            nextStep: 'Review context, narrow the brief, then resume. The same oversized request will not be sent again.',
        };
    }
    if (code === 'rate_limit' || /\b(?:429|rate[- ]limit(?:ed)?|too many requests)\b/i.test(message)) {
        return {
            kind: 'rate_limit',
            requestSent: true,
            title: 'The provider asked FDO to wait',
            explanation: 'The request was sent and may count toward usage. Completed steps stay saved.',
            nextStep: 'Resume after the wait. Retries stay inside the remaining budget.',
        };
    }
    if (code === 'truncated' || /\b(?:truncat(?:ed|ion)|output limit|maximum output|finish_reason.?length)\b/i.test(message)) {
        return {
            kind: 'output_truncation',
            requestSent: true,
            title: 'The provider reply was cut off',
            explanation: 'The request was sent. The incomplete reply was not applied. Completed files stay saved.',
            nextStep: 'Resume the pending file or review context. A truncated reply never marks the issue fixed.',
        };
    }
    return {
        kind: 'provider_error',
        requestSent: value?.requestSent !== false,
        title: 'The provider request failed',
        explanation: (value?.requestSent === false
            ? 'No provider request was sent.'
            : 'The request was sent and may count toward usage.') + ' Completed steps stay saved.',
        nextStep: 'Inspect the saved repair, then resume or review context. The issue stays unresolved.',
    };
}

function clone(value) {
    return value == null ? value : JSON.parse(JSON.stringify(value));
}

function uuid() {
    return typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : '00000000-0000-4000-8000-' + Math.random().toString(16).slice(2, 14).padEnd(12, '0');
}

export function createMemoryRepairStore(initial = {}) {
    const data = clone(initial) || {};
    const listeners = new Set();
    const notify = () => listeners.forEach(callback => callback());
    return {
        load(key) { return data[key] ? clone(data[key]) : null; },
        save(key, value) { data[key] = clone(value); notify(); },
        remove(key) { delete data[key]; notify(); },
        list() { return Object.entries(data).filter(([id]) => !id.startsWith('__lock:')).map(([, value]) => clone(value)); },
        subscribe(callback) { listeners.add(callback); return () => listeners.delete(callback); },
        snapshot() { return clone(data); },
        claim(plugin, attemptId) {
            const lockKey = '__lock:' + plugin;
            const current = data[lockKey];
            if (current && current !== attemptId) return false;
            data[lockKey] = attemptId;
            notify();
            return true;
        },
        release(plugin, attemptId) {
            const lockKey = '__lock:' + plugin;
            if (data[lockKey] === attemptId) {
                delete data[lockKey];
                notify();
            }
        },
        claimed(plugin) { return data['__lock:' + plugin] || null; },
    };
}

export function createLocalRepairStore(workspace, storage = globalThis.localStorage) {
    const key = pluginIssueRepairStoreKey(workspace);
    const read = () => {
        try {
            const value = JSON.parse(storage?.getItem?.(key) || '{}');
            return value && typeof value === 'object' ? value : {};
        } catch {
            return {};
        }
    };
    const write = data => {
        const encoded = JSON.stringify(data);
        storage.setItem(key, encoded);
        if (storage.getItem(key) !== encoded) throw new Error('Repair checkpoint could not be verified.');
    };
    return {
        load(id) { return read()[id] ? clone(read()[id]) : null; },
        save(id, value) {
            const data = read();
            data[id] = clone(value);
            write(data);
        },
        remove(id) {
            const data = read();
            delete data[id];
            write(data);
        },
        list() { return Object.entries(read()).filter(([id]) => !id.startsWith('__lock:')).map(([, value]) => clone(value)); },
        subscribe() { return () => {}; },
        snapshot() { return clone(read()); },
        claim(plugin, attemptId) {
            const data = read();
            const lockKey = '__lock:' + plugin;
            if (data[lockKey] && data[lockKey] !== attemptId) return false;
            data[lockKey] = attemptId;
            try { write(data); return true; } catch { return false; }
        },
        release(plugin, attemptId) {
            const data = read();
            const lockKey = '__lock:' + plugin;
            if (data[lockKey] === attemptId) {
                delete data[lockKey];
                write(data);
            }
        },
        claimed(plugin) { return read()['__lock:' + plugin] || null; },
    };
}

export function createDeterministicRepairGateway(script = {}) {
    const sends = [];
    const writes = [];
    let cancelled = new Set();
    const files = script.files || {};
    return {
        sends,
        writes,
        async send(request) {
            sends.push(clone(request));
            if (typeof script.onSend === 'function') {
                const custom = await script.onSend(request, sends.length);
                if (custom) return custom;
            }
            if (script.delayMs) await new Promise(resolve => setTimeout(resolve, script.delayMs));
            if (cancelled.has(request.requestId) || script.cancelIds?.has?.(request.requestId)) {
                return {ok: false, cancelled: true, requestSent: true, requestId: request.requestId, sequence: request.sequence};
            }
            if (script.failAt === sends.length) {
                return {
                    ok: false,
                    requestId: request.requestId,
                    sequence: request.sequence,
                    attemptId: request.attemptId,
                    requestSent: script.failRequestSent !== false,
                    code: script.failCode,
                    error: script.failError || 'Provider failed',
                    preflight: script.failPreflight === true,
                };
            }
            if (script.questionAt === sends.length) {
                return {
                    ok: true,
                    type: 'question',
                    requestId: request.requestId,
                    sequence: request.sequence,
                    attemptId: request.attemptId,
                    question: script.question || 'Keep whole-number sums unchanged?',
                    options: script.options || ['Yes', 'No'],
                };
            }
            const path = request.path;
            const content = files[path] || ('// repaired ' + path);
            return {
                ok: true,
                type: 'file',
                requestId: request.requestId,
                sequence: request.sequence,
                attemptId: request.attemptId,
                path,
                content,
            };
        },
        cancel(requestId) {
            cancelled.add(requestId);
            script.onCancel?.(requestId);
        },
        resetCancel() { cancelled = new Set(); },
    };
}

export function parseRepairGatewayFile(result, path) {
    if (!path) return null;
    if (Array.isArray(result?.files)) {
        const listed = result.files.find(file => file?.path === path && typeof file.content === 'string');
        if (listed) return {path: listed.path, content: listed.content};
    }
    const parsed = parseAiWorkspacePlanResponse(typeof result?.content === 'string' ? result.content : '');
    const found = parsed.files.find(file => file.path === path);
    return found ? {path: found.path, content: found.content} : null;
}

export function formatRepairProposal(files = []) {
    return formatPlanFiles((files || []).filter(file => file?.path && typeof file.content === 'string'));
}

function repairGatewayUnavailable(request) {
    return {
        ok: false,
        requestSent: false,
        code: 'unavailable',
        error: 'Open this plugin in its desktop editor to run a repair.',
        requestId: request.requestId,
        sequence: request.sequence,
        attemptId: request.attemptId,
    };
}

export function defaultPluginIssueRepairGateway() {
    const agent = typeof window !== 'undefined' ? window.electron?.aiCodingAgent : null;
    return {
        async retire(workspaceId, issueAttempt, token) {
            const result = await agent.gatewayTask({op:'retire', workspaceId, issueAttempt, token});
            if (!result?.success) throw new Error(result?.error || 'Could not retire the saved repair.');
        },
        async validateRouting(workspace, routing, policy) {
            const assistants = await window.electron.settings.ai.getAssistants();
            const {value, team} = effectiveRepairSettings(workspace, assistants.filter(a => !a.purpose || a.purpose === 'coding'));
            if (policy && JSON.stringify([value]) !== JSON.stringify(policy))
                throw new Error('Repair permissions changed. Review a fresh brief.');
            if (!team.primary || JSON.stringify(routeFor(value, team)) !== JSON.stringify(routing))
                throw new Error('The assistant destination changed. Review a fresh brief.');
        },
        async send(request) {
            if (typeof agent?.planCode !== 'function') return repairGatewayUnavailable(request);
            const scope = (request.paths || []).filter(Boolean);
            const repairPaths = scope.length ? scope : (request.path ? [request.path] : []);
            if (!request.workspace || !repairPaths.length) {
                return {
                    ok: false,
                    requestSent: false,
                    code: 'invalid_scope',
                    error: 'The repair scope or workspace is missing. Start a fresh brief.',
                    requestId: request.requestId,
                    sequence: request.sequence,
                    attemptId: request.attemptId,
                };
            }
            const resume = !!(request.resume && request.checkpointToken);
            const onDelta = data => {
                if (!data || data.requestId !== request.requestId) return;
                // The consent dialog shows the exact destination and excerpt.
                // A free-form repair answer cannot stand in for that decision.
                if (data.type === 'developer-decision' && !data.memoryConsent && !data.comparison) request.onDecision?.(data);
                if (data.type === 'repair-progress') request.onProgress?.(data.report);
                if (data.type === 'skill-review') request.onSkillReview?.(data);
            };
            const unsubscribe = agent.on?.streamDelta?.(onDelta);
            try {
                const result = await guardedRepair(agent, {
                    repairPolicy:request.repairPolicy, repairGoal:request.expected,
                    requestId: request.requestId,
                    prompt: request.prompt,
                    assistantId: request.assistantId,
                    routing: request.routing,
                    image: request.image,
                    messageContext: request.messageContext,
                    regressionSelection: request.regressionSelection,
                    refreshGuideFingerprint: request.refreshGuideFingerprint === true,
                    workspaceFiles: request.files,
                    baselineTests: workspaceTestBaseline(request.workspace, request.files),
                    issueAttempt: request.attemptId,
                    repairPaths,
                    userRequirements: request.prompt,
                    workspaceId: request.workspace,
                    snapshot: request.snapshot ?? '',
                    repairTask: resume
                        ? {resume: request.checkpointToken}
                        : {request: request.prompt, findings: request.findings || []},
                }, request.current, data => agent.planCode(data));
                if (!result || result.success === false) {
                    return {
                        ok: false,
                        requestSent: result?.requestSent ?? !(result?.preflight || result?.guideRecovery),
                        repairRequests: result?.repairRequests,
                        paused: result?.paused,
                        uncertain: result?.uncertain,
                        reconciliation: result?.reconciliation,
                        guideRecovery: result?.guideRecovery,
                        repairReport: result?.repairReport,
                        requestId: request.requestId,
                        sequence: request.sequence,
                        attemptId: request.attemptId,
                        error: result?.error || 'The provider request failed.',
                        code: result?.code,
                        preflight: result?.preflight === true,
                        cancelled: result?.cancelled === true,
                        checkpointToken: result?.repairToken,
                    };
                }
                if (result.question || result.decision) {
                    return {
                        ok: true,
                        type: 'question',
                        requestId: request.requestId,
                        sequence: request.sequence,
                        attemptId: request.attemptId,
                        question: result.question || result.decision?.question,
                        options: result.options || result.decision?.options || [],
                        checkpointToken: result.repairToken,
                    };
                }
                const proposed = parseRepairGatewayFile(result, request.path);
                if (!proposed) {
                    return {
                        ok: false,
                        requestSent: result.requestSent,
                        repairRequests: result.repairRequests,
                        requestId: request.requestId,
                        sequence: request.sequence,
                        attemptId: request.attemptId,
                        error: 'The Gateway response did not include the requested file. The repair did not advance.',
                        code: 'missing_file',
                        checkpointToken: result.repairToken,
                    };
                }
                return {
                    ok: true,
                    type: 'file',
                    requestId: request.requestId,
                    sequence: request.sequence,
                    attemptId: request.attemptId,
                    path: proposed.path,
                    content: proposed.content,
                    repairReport:result.repairReport,
                    requestSent:result.requestSent,
                    repairRequests:result.repairRequests,
                    added: result.addedRepairPaths,
                    answers: result.repairAnswers,
                    batch: [...new Set([...repairPaths, ...(result.addedRepairPaths || [])])]
                        .map(path => parseRepairGatewayFile(result, path)).filter(Boolean),
                    checkpointToken: result.repairToken,
                };
            } catch (error) {
                return {
                    ok: false,
                    requestSent: true,
                    requestId: request.requestId,
                    sequence: request.sequence,
                    attemptId: request.attemptId,
                    error: error.message || 'The provider request failed.',
                };
            } finally {
                if (typeof unsubscribe === 'function') unsubscribe();
                else agent.off?.streamDelta?.(onDelta);
            }
        },
        pauseDecision({requestId,decisionId}) {
            return agent.answerDecision({requestId,decisionId,pause:true});
        },
        cancel(requestId) {
            return agent?.cancelRequest?.({requestId});
        },
    };
}

function emptyRun(seed) {
    const paths = (seed.paths || []).map(path => path.startsWith('/') ? path : workspaceFilePath(path)).filter(Boolean);
    return {
        version: 1,
        pluginKey: seed.pluginKey,
        pluginName: seed.pluginName,
        workspace: seed.workspace,
        issueId: seed.issueId,
        issueNumber: seed.issueNumber,
        attemptId: seed.attemptId,
        taskId: seed.taskId,
        issueRevision: seed.issueRevision,
        evidenceRevision: seed.evidenceRevision,
        scope: paths,
        destination: seed.destination || '',
        workspaceRevision: seed.workspaceRevision,
        scopeFingerprint: seed.scopeFingerprint,
        status: 'pending',
        completed: [],
        pending: [...paths],
        pendingQuestion: null,
        waitingDecision: null,
        proposal: null,
        checkpointToken: null,
        sends: 0,
        writes: 0,
        retries: 0,
        requestSent: false,
        lastRequestFingerprint: '',
        overflowFingerprint: '',
        // Gateway accounts tokens and cost. The local guard permits one
        // request per pending file plus explicit progress-based recovery.
        budget: { ...(seed.budget || {}), requests: 0},
        elapsedMs: 0,
        startedAt: seed.startedAt || 0,
        sequence: 0,
        lastEventSequence: 0,
        seenEvents: [],
        terminalRecorded: false,
        cancelled: false,
        pluginSwitched: false,
        interrupted: false,
        stale: null,
        error: null,
        progress: 'Linked repair ready',
        writeAuthority: false,
        providerRequest: false,
        closedIssue: false,
        history: [],
        readingOffset: 0,
    };
}

export function createPluginIssueRepairController({
    pluginKey,
    pluginName = 'Untitled plugin',
    workspace,
    client,
    store,
    gateway,
    files = [],
    now = () => Date.now(),
    budget,
    getSnapshot = () => '',
    getFiles,
    validateContext,
} = {}) {
    let currentFiles = files;
    let currentPluginKey = pluginKey;
    let currentPluginName = pluginName;
    let active = null;
    const listeners = new Set();
    // Task overrides live in the mounted session and can change independently
    // of workspace and global settings, including during a window handoff.
    const policies = new Map();
    const samePolicy = run => {
        const read = policies.get(run.taskId);
        return !read || !run.repairPolicy || JSON.stringify([read()]) === JSON.stringify(run.repairPolicy);
    };

    const emit = () => listeners.forEach(callback => callback(snapshot()));
    const persist = run => {
        if (run?.attemptId) {
            const {liveReport, ...checkpoint}=run;
            store.save(run.attemptId, checkpoint);
        }
        active = run;
        emit();
        return snapshot();
    };
    const snapshot = () => active ? clone(active) : null;

    const commandId = () => uuid().replace(/-/g, '').slice(0, 32);

    async function loadIssue(id) {
        const result = await client.command({op: 'get', id});
        return result?.ok ? result.issue : null;
    }

    async function transitionIssue(issue, to) {
        if (!issue || issue.status === to) return issue;
        const result = await client.command({
            op: 'transition',
            commandId: commandId(),
            id: issue.id,
            expectedRevision: issue.revision,
            to,
        });
        if (!result?.ok || !result.issue) throw new Error(result?.error || 'The host rejected the repair update. Review the current issue.');
        return result.issue;
    }

    async function updateAttempt(issue, attemptId, status) {
        if (!issue) return issue;
        const result = await client.command({
            op: 'updateAttempt',
            commandId: commandId(),
            id: issue.id,
            expectedRevision: issue.revision,
            attemptId,
            status,
        });
        if (!result?.ok || !result.issue) throw new Error(result?.error || 'The host rejected the repair update. Review the current issue.');
        return result.issue;
    }

    function staleReason(run, {issue, files: nextFiles, pluginKey: nextPlugin} = {}) {
        if (nextPlugin && run.pluginKey && nextPlugin !== run.pluginKey) {
            return 'The plugin changed. Start a fresh brief for the current plugin.';
        }
        if (issue && issue.id !== run.issueId) {
            return 'This checkpoint belongs to another issue. Start a fresh brief.';
        }
        if (!issue || issue.status === 'closed' || issue.attempts?.at(-1)?.id !== run.attemptId ||
            issue.attempts.at(-1).taskLink !== 'linked' || fingerprintCriteria(issue) !== run.criteriaRevision) {
            return 'The issue or acceptance criteria changed. Start a fresh brief.';
        }
        if (issue && fingerprintIssueEvidence(issue) !== run.evidenceRevision) {
            return 'The issue evidence changed. Start a fresh brief.';
        }
        const paths = (issue?.relativePaths || []).map(path => path.startsWith('/') ? path : workspaceFilePath(path));
        if (run.refreshGuideFingerprint && !paths.includes('/SKILL.md')) paths.push('/SKILL.md');
        for (const path of run.decisionPaths || []) if (!paths.includes(path)) paths.push(path);
        if (issue && JSON.stringify([...paths].sort()) !== JSON.stringify([...run.scope].sort())) {
            return 'The approved file scope changed. Start a fresh brief.';
        }
        if (fingerprintWorkspaceFiles(nextFiles || currentFiles) !== run.workspaceRevision) {
            return 'The workspace changed since this checkpoint. Start a fresh brief to preserve newer edits.';
        }
        return '';
    }

    function requestFingerprint(run, path) {
        return fingerprintText(JSON.stringify({
            attemptId: run.attemptId,
            path,
            promptLength: (run.prompt || '').length,
            workspaceRevision: run.workspaceRevision,
            destination: run.destination,
        }));
    }

    async function recordTerminal(run, attemptStatus, issueStatus) {
        if (run.terminalRecorded && TERMINAL_REPAIR_ATTEMPT.has(attemptStatus)) return run;
        let issue = await loadIssue(run.issueId);
        if (!issue || (attemptStatus === 'completed' && staleReason(run, {issue, files: getFiles?.() || currentFiles}))) {
            throw new Error('The issue or workspace changed. Start a fresh brief.');
        }
        {
            issue = await updateAttempt(issue, run.attemptId, attemptStatus);
            if (issueStatus) issue = await transitionIssue(issue, issueStatus);
        }
        run.terminalRecorded = TERMINAL_REPAIR_ATTEMPT.has(attemptStatus);
        if (run.terminalRecorded) {
            run.activeRequestId = null;
            run.waitingDecision = null;
            store.release?.(run.pluginKey, run.attemptId);
        }
        return run;
    }

    function ignoreEvent(run, event) {
        if (!run || !event) return true;
        if (run !== active || run.cancelled || run.pluginSwitched || run.terminalRecorded) return true;
        if (event.requestId && run.activeRequestId !== event.requestId) return true;
        if (event.attemptId && event.attemptId !== run.attemptId) return true;
        if (event.pluginKey && event.pluginKey !== run.pluginKey) return true;
        const token = [event.requestId, event.sequence, event.type || event.path || event.question || ''].join(':');
        if (run.seenEvents.includes(token)) return true;
        if (Number.isFinite(event.sequence) && event.sequence < run.lastEventSequence) return true;
        return false;
    }

    function extendScope(run, paths = []) {
        const extra = paths.filter(path => !run.scope.includes(path));
        if (!extra.length) return;
        run.decisionPaths = [...(run.decisionPaths || []), ...extra];
        run.scope.push(...extra);
        run.pending.push(...extra);
    }

    function interruptDecision(run) {
        if (run.waitingDecision) {
            // A new request will re-present the durable questions. Neither a
            // stale decision ID nor a saved draft can submit answers on boot.
            run.pendingQuestion = null;
            run.waitingDecision = null;
        }
        run.activeRequestId = null;
        run.checkpointToken = null;
    }

    async function dispatchNext(run, {resume = false} = {}) {
        if (!run || run.cancelled || run.pluginSwitched) return persist(run);
        if (run.pendingQuestion) {
            run.status = 'paused';
            run.progress = 'Waiting for your answer';
            return persist(run);
        }
        if (!run.pending.length) {
            if (!run.completed.length || run.completed.length !== run.scope.length) throw new Error('Review the required files before repairing.');
            if (resume) run.pauseRequested = false;
            run.proposal = clone(run.completed);
            run.status = 'needs_review';
            run.progress = 'Proposal ready for review';
            run.interrupted = false;
            run.writeAuthority = false;
            run.closedIssue = false;
            await recordTerminal(run, 'completed', 'needs_review');
            return persist(run);
        }
        const latest = await loadIssue(run.issueId);
        currentFiles = getFiles?.() || currentFiles;
        const stale = staleReason(run, {issue: latest, files: currentFiles, pluginKey: currentPluginKey});
        if (stale || latest.status !== 'in_progress' || latest.attempts.at(-1).status !== 'running') {
            throw new Error(stale || 'The host no longer owns this repair.');
        }
        if (run.routing) await gateway.validateRouting?.(workspace, run.routing, run.repairPolicy);
        await validateContext?.(run, latest);
        const confirmed = await loadIssue(run.issueId);
        if (confirmed?.revision !== latest.revision || staleReason(run, {issue: confirmed, files: getFiles?.() || currentFiles})) {
            throw new Error('The issue or workspace changed during preflight. Review a fresh brief.');
        }
        if (run.cancelled || run.pluginSwitched || active !== run) return snapshot();
        const path = run.pending[0];
        const fingerprint = requestFingerprint(run, path);
        if (run.overflowFingerprint && run.overflowFingerprint === fingerprint) {
            run.status = 'failed';
            run.error = classifyRepairFailure({preflight: true, error: 'preflight overflow'});
            run.progress = run.error.title;
            await recordTerminal(run, 'failed', 'paused');
            return persist(run);
        }
        if (Number.isFinite(run.budget.maxRequests) && run.budget.requests >= run.budget.maxRequests) {
            if (run.repairReport?.pendingCorrection)
                return stopCorrection(run,run.repairReport,'The remaining request budget cannot cover another correction.');
            run.status = 'failed';
            run.error = {
                kind: 'budget',
                requestSent: false,
                title: 'Repair budget reached',
                explanation: 'No further provider request was sent. Completed steps stay saved.',
                nextStep: 'Review the saved work before starting a smaller repair.',
            };
            run.progress = run.error.title;
            await recordTerminal(run, 'failed', 'paused');
            return persist(run);
        }
        const resumingPause = resume && run.pauseRequested;
        if (resume) run.pauseRequested = false;
        run.sequence += 1;
        run.status = 'running';
        run.interrupted = false;
        run.progress = run.refreshGuideFingerprint && path === '/SKILL.md' && run.pending.length > 1
            ? 'Updating the guide and repairing ' + run.pending.slice(1).join(', ')
            : 'Repairing ' + path;
        run.requestSent = false;
        const requestId = uuid();
        run.activeRequestId = requestId;
        delete run.liveReport;
        const started = now();
        run.dispatchStartedAt = started;
        persist(run);
        if (!run.startedAt) run.startedAt = started;
        const snapshotVersion = getSnapshot();
        run.snapshotVersion = snapshotVersion;
        const result = await gateway.send({
            requestId,
            sequence: run.sequence,
            attemptId: run.attemptId,
            taskId: run.taskId,
            issueId: run.issueId,
            path,
            paths: run.pending,
            routing: run.routing,
            repairPolicy:run.repairPolicy,
            current: async action => {
                if (!samePolicy(run) || getSnapshot() !== snapshotVersion || active !== run || run.cancelled || run.pluginSwitched ||
                    run.activeRequestId !== requestId || (action === 'retry' && !run.repairPolicy?.[0]?.retry)) return false;
                if (run.routing) await gateway.validateRouting?.(workspace, run.routing, run.repairPolicy);
                const issue = await loadIssue(run.issueId);
                if (!issue || issue.revision !== confirmed.revision || staleReason(run, {issue, files:getFiles?.() || currentFiles})) return false;
                await validateContext?.(run, issue);
                if (active !== run || run.activeRequestId !== requestId || run.cancelled || run.pluginSwitched ||
                    !samePolicy(run) || getSnapshot() !== snapshotVersion) return false;
                // Finish reading and checkpointing an already paid response.
                // A pause grants no further validation, retry or dispatch.
                return run.pauseRequested && action !== 'read' ? 'pause' : true;
            },
            image: run.image,
            messageContext: run.messageContext,
            regressionSelection: run.regressionSelection,
            refreshGuideFingerprint: run.refreshGuideFingerprint,
            files: currentFiles,
            prompt: run.prompt, expected:run.focusGoal,
            findings: run.findings || [],
            assistantId: run.assistantId,
            workspace,
            resume,
            checkpointToken: run.checkpointToken,
            pluginKey: run.pluginKey,
            snapshot: snapshotVersion,
            onProgress: report => {
                if (active!==run || run.activeRequestId!==requestId || run.cancelled || run.pluginSwitched ||
                    run.pauseRequested || run.status!=='running' || !report?.transition) return;
                // Progress is display only. Only a completed Gateway result may authorize Review.
                run.liveReport=report;
                emit();
            },
            onDecision: data => {
                if (active !== run || run.cancelled || run.pluginSwitched || run.activeRequestId !== requestId ||
                    data.requestId !== requestId || !data.questions?.length || run.waitingDecision?.decisionId === data.decisionId) return;
                if (run.pauseRequested) return gateway.pauseDecision?.(data);
                const {questions, questionIds, decisionId} = data;
                const batch = JSON.stringify(questionIds || questions);
                const draft = run.decisionDraft;
                // Product answers can be reviewed after reload. File approvals
                // must be collected again in the new live decision.
                const collected = draft?.batch === batch && draft.answers.length < questions.length &&
                    draft.answers.every((answer,i) => !answerPaths(questions[i], answer).length) ? draft.answers : [];
                run.decisionDraft = {batch, answers:collected};
                run.waitingDecision = {requestId, decisionId, questions, questionIds};
                run.pendingQuestion = questions[collected.length];
                run.progress = 'Waiting for your answer';
                persist(run);
            },
        });
        if (store.load(run.attemptId)?.status === 'interrupted') return snapshot();
        if (active !== run || run.cancelled || run.pluginSwitched || run.activeRequestId !== requestId) return snapshot();
        run.pendingQuestion = null;
        run.waitingDecision = null;
        if (run.progress === 'Waiting for your answer') run.progress = 'Repairing ' + path;
        run.elapsedMs += Math.max(0, now() - started);
        run.dispatchStartedAt = null;

        run.requestSent = result?.requestSent !== false && result?.preflight !== true && result?.code !== 'unavailable';
        if (Number.isSafeInteger(result?.repairRequests)) {
            // A restored proposal may take zero sends, a correction may take
            // several. Mirror the cumulative host ledger across handoffs.
            run.sends = run.budget.requests = result.repairRequests;
        } else if (run.requestSent) {
            run.sends += 1;
            run.budget.requests += 1;
        }
        run.providerRequest = run.requestSent;
        run.lastRequestFingerprint = fingerprint;
        if (result?.checkpointToken) run.checkpointToken = result.checkpointToken;
        return applyEvent(run, {requestId, sequence: run.sequence, attemptId: run.attemptId, ...result}, resumingPause);
    }

    const measuredPause = report => report?.reason==='intentional' && report.measured &&
        report.remaining && !report.stagedRevision;

    // Older pauses and interrupted handoffs can lack the exact host token.
    // Keep the evidence inspectable without offering a speculative Resume.
    function checkCorrection(run) {
        const report=run.repairReport;
        if (!run.noProposal && measuredPause(report) && (!report.pendingCorrection ||
            report.pendingCorrection!==report.presented?.revision || !run.checkpointToken || !run.pending.length)) {
            run.stale='The saved correction is incomplete. Start a fresh brief.';
            run.progress='Checkpoint is stale';
        }
        return run;
    }

    // Measured partial progress belongs to execution history. It is never a
    // proposal and cannot confer a Review token, even on an older host reply.
    async function stopCorrection(run, report, detail) {
        delete run.liveReport;
        if (report) run.repairReport=report;
        Object.assign(run,{status:'failed',noProposal:true,pauseRequested:false,writeAuthority:false,activeRequestId:null,
            completed:[],pending:[],proposal:null,reviewToken:null,progress:'Correction stopped',
            error:{kind:'blocked',title:'Correction stopped',explanation:detail,nextStep:'Start a fresh brief to continue.'}});
        await recordTerminal(run,'failed','paused');
        return persist(run);
    }

    async function settlePause(run, event) {
        run.status = 'paused';
        run.activeRequestId = null;
        run.writeAuthority = false;
        run.progress = event.repairReport?.pendingCorrection
            ? 'Repair paused. Resume to recheck the draft and request a correction.'
            : event.repairReport?.stagedRevision ? 'Repair paused. Draft saved for validation on Resume.' : 'Repair paused';
        delete run.liveReport;
        if (event.repairReport) run.repairReport = event.repairReport;
        // Preserve an actual transport error or required guide approval.
        // The pause itself is neither a rejection nor a failed attempt.
        if (!event.paused && !event.cancelled && event.ok === false) {
            run.error = classifyRepairFailure(event);
            run.history.at(-1).label = run.error.title;
        }
        checkCorrection(run);
        await recordTerminal(run, 'paused', 'paused');
        return persist(run);
    }

    async function applyEvent(run, event, resumingPause = false) {
        if (ignoreEvent(run, event)) return persist(run);
        const token = [event.requestId, event.sequence, event.type || event.path || event.question || ''].join(':');
        run.seenEvents = [...run.seenEvents, token].slice(-64);
        if (Number.isFinite(event.sequence)) run.lastEventSequence = Math.max(run.lastEventSequence, event.sequence);
        run.history = [...run.history, {
            at: now(),
            type: event.paused ? 'paused' : event.cancelled ? 'cancelled' : event.ok === false ? 'error' : event.type || 'event',
            path: event.path,
            question: event.question,
        }];
        const report=event.repairReport;
        const correcting=run.repairReport?.pendingCorrection;
        const incomplete = report?.remaining && report.presented && ['paused','blocked'].includes(report.phase);
        if (!event.cancelled && !event.reconciliation && !event.paused &&
            ((correcting && (report?.phase!=='ready' || !event.ok)) || incomplete)) {
            const reason={budget:'The remaining request budget cannot cover another correction.',
                permission:'Retry permission is no longer available.',stale:'The measured checks changed.'}[report?.reason];
            return stopCorrection(run,report,reason || event.error || 'The saved measurement cannot be continued.');
        }
        if (event.paused || event.reconciliation || (run.pauseRequested && event.cancelled))
            return settlePause(run,event);
        if (event.cancelled || run.cancelled) {
            run.status = 'stopped';
            run.progress = 'Repair stopped';
            run.activeRequestId = null;
            await recordTerminal(run, 'stopped', 'paused');
            return persist(run);
        }
        if (event.ok === false) {
            const report = event.repairReport;
            const held = run.pauseRequested || (resumingPause && event.requestSent === false);
            if (report?.rolledBack && !report.presented && ['paused', 'blocked'].includes(report.phase)) {
                // The gateway retained only the baseline. Keep the final evidence
                // for inspection, never a resumable file or a Review token.
                delete run.liveReport;
                run.repairReport = report;
                run.noProposal = true;
                run.pending = [];
                run.completed = [];
                run.proposal = null;
                run.checkpointToken = null;
                run.status = held ? 'paused' : 'failed';
                run.progress = 'No safe draft retained';
                run.history.at(-1).label = run.progress;
                await recordTerminal(run, run.status, 'paused');
                return persist(run);
            }
            if (held) return settlePause(run,event);
            const failure = classifyRepairFailure(event);
            run.history.at(-1).label = failure.kind === 'guide' ? 'SDK review requested' : failure.title;
            run.error = failure;
            run.requestSent = failure.requestSent;
            run.progress = failure.title;
            if (failure.kind === 'preflight_overflow') run.overflowFingerprint = run.lastRequestFingerprint;
            // The Gateway already accounts for transport retries. A new
            // dispatch must be deliberate, including after a rate limit.
            run.status = 'failed';
            await recordTerminal(run, 'failed', 'paused');
            return persist(run);
        }
        if (event.type === 'question') {
            run.pendingQuestion = {question: event.question, options: event.options || []};
            run.status = 'paused';
            run.progress = 'Waiting for your answer';
            let issue = await loadIssue(run.issueId);
            if (issue) {
                issue = await updateAttempt(issue, run.attemptId, 'paused');
                await transitionIssue(issue, 'paused');
            }
            return persist(run);
        }
        if (event.type === 'file' && event.path === run.pending[0]) {
            extendScope(run, event.added);
            if (event.answers) run.answers = event.answers;
            delete run.liveReport;
            if (event.repairReport) run.repairReport = event.repairReport;
            const batch = event.batch || [event];
            for (const file of batch) {
                if (!run.pending.includes(file.path) || typeof file.content !== 'string') throw new Error('Unexpected proposal scope.');
                run.completed.push({path: file.path, content: file.content});
                run.pending = run.pending.filter(path => path !== file.path);
            }
            run.proposal = clone(run.completed);
            run.progress = run.pending.length ? 'Saved ' + event.path : 'Proposal ready for review';
            persist(run);
            // A successful batch consumed its Gateway checkpoint. A partial
            // response starts a new scoped request for only the remaining files.
            if (!run.pending.length) run.reviewToken = run.checkpointToken;
            run.checkpointToken = null;
            if (run.pauseRequested) return settlePause(run,event);
            return dispatchNext(run);
        }
        return persist(run);
    }

    async function rejectSecond(issues, issueId) {
        const current = activePluginRepair(issues);
        if (current && current.issue.id !== issueId) {
            return {
                ok: false,
                code: 'active_repair',
                error: 'A repair is already running for this plugin.',
                currentIssueId: current.issue.id,
                currentIssueNumber: current.issue.number,
                currentTaskId: current.attempt.taskId,
                currentAttemptId: current.attempt.id,
            };
        }
        return null;
    }

    async function guarded(operation) {
        try {
            return await operation();
        } catch (failure) {
            const error = failure.message || 'Could not save this repair.';
            if (active) {
                active.status = 'failed';
                active.stale = error;
                active.progress = 'Review the saved repair';
                active.error = {kind: 'checkpoint', title: active.progress, explanation: error,
                    nextStep: 'Check local storage and reopen the issue. No further requests will be sent.'};
                // Never overwrite a newer host or checkpoint state on conflict.
                emit();
            }
            return {ok: false, code: 'checkpoint', error, run: snapshot()};
        }
    }

    const controller = {
        snapshot,
        lookup: id => store.load(id),
        recoveryReports(attempts) {
            const retained=new Map(attempts.map(a=>[a.id,a]));
            return store.list().flatMap(run=>{
                const ref=retained.get(run.attemptId);
                if (!ref || ref.issueId!==run.issueId || run.workspace!==workspace ||
                    run.pluginKey!==currentPluginKey || !run.repairReport) return [];
                return [{...ref,startedAt:run.startedAt,report:run.repairReport}];
            });
        },
        watchPolicy(taskId, read) {
            policies.set(taskId, read);
            return () => { if (policies.get(taskId) === read) policies.delete(taskId); };
        },
        async validateForReview(run, checkSnapshot = true, issue) {
            if (!run?.repairReport) return;
            if (issue) {
                const stale = staleReason(run, {issue,files:getFiles?.() || currentFiles,pluginKey:currentPluginKey});
                if (stale) throw new Error(stale);
            }
            if (!samePolicy(run)) throw new Error('Task permissions changed. Review a fresh brief.');
            if (run.repairReport.phase !== 'ready') throw new Error('Resolve the repair checks before applying.');
            if (checkSnapshot && run.snapshotVersion !== getSnapshot()) throw new Error('Snapshot changed. Request a fresh proposal.');
            if (run.routing) await gateway.validateRouting?.(workspace, run.routing, run.repairPolicy);
        },
        reviewed(id, issue) {
            const run = active?.attemptId === id ? active : store.load(id);
            if (!run || run.issueId !== issue.id) return;
            run.closedIssue = issue.status === 'closed';
            run.status = run.closedIssue ? 'closed' : issue.status === 'needs_review' ? 'needs_review' : 'revised';
            run.progress = run.closedIssue ? 'Verified and closed' : run.status === 'revised' ? 'New repair needed' : 'Review changes';
            run.error = null;
            if (active === run) persist(run);
            else store.save(id, run);
        },
        subscribe(callback) { listeners.add(callback); return () => listeners.delete(callback); },
        setFiles(next) { currentFiles = next || []; },
        setPlugin({pluginKey: nextKey, pluginName: nextName} = {}) {
            if (nextKey && currentPluginKey && nextKey !== currentPluginKey && active) {
                active.pluginSwitched = true;
                persist(active);
            }
            if (nextKey) currentPluginKey = nextKey;
            if (nextName) currentPluginName = nextName;
        },
        restore(attemptId) {
            const saved = store.load(attemptId);
            if (!saved) return null;
            if (active?.status === 'running') return active.attemptId === attemptId ? snapshot() : null;
            if (saved.status === 'running') {
                saved.status = 'interrupted';
                saved.interrupted = true;
                saved.progress = 'Repair interrupted';
                saved.providerRequest = false;
                saved.writeAuthority = false;
                // Inspecting a repair must not rewrite another window's checkpoint.
                interruptDecision(saved);
            }
            active = checkCorrection(saved);
            emit();
            return snapshot();
        },
        restoreInterrupted({boot = false, issues} = {}) {
            // A new draft can reuse a display name. Only restore attempts
            // still linked to this editor's host-owned plugin identity.
            const runs = store.list().filter(run => !issues || issues.some(issue => {
                const attempt = issue.attempts?.at(-1);
                return run.issueId === issue.id && issue.status !== 'closed' && attempt?.taskLink === 'linked' &&
                    attempt.id === run.attemptId && attempt.taskId === run.taskId;
            })).map(run => {
                if (boot && run.status === 'running') {
                    run.status = 'interrupted';
                    run.interrupted = true;
                    run.progress = 'Repair interrupted';
                    run.providerRequest = false;
                    run.writeAuthority = false;
                    interruptDecision(run);
                }
                return checkCorrection(run);
            });
            const current = !active && (runs.find(run => run.interrupted || run.status === 'paused') ||
                runs.find(run => ['failed', 'stopped', 'needs_review'].includes(run.status)));
            if (current) active = current;
            emit();
            return runs.filter(run => run.interrupted || ['paused', 'failed', 'stopped', 'needs_review'].includes(run.status));
        },
        async start({issue, attempt, brief, files: nextFiles, destination, assistantId, prompt} = {}) {
            currentFiles = nextFiles || currentFiles;
            const listed = await client.command({op: 'list'});
            if (!listed?.ok) throw new Error(listed?.error || 'Cannot confirm repair ownership.');
            if (!issue.relativePaths?.length) return {ok: false, code: 'scope', error: 'Choose a file in the issue before starting a repair.'};
            const blocked = await rejectSecond(listed?.issues || [], issue.id);
            if (blocked) return blocked;
            const claimed = store.claimed?.(currentPluginKey);
            if (claimed && claimed !== attempt.id) {
                const other = (listed?.issues || []).flatMap(item => (item.attempts || []).map(entry => ({issue: item, attempt: entry})))
                    .find(entry => entry.attempt.id === claimed);
                if (!other || other.attempt.taskLink !== 'linked' || !ACTIVE_REPAIR_ATTEMPT.has(other.attempt.status)) {
                    store.release?.(currentPluginKey, claimed);
                } else return {
                    ok: false,
                    code: 'active_repair',
                    error: 'A repair is already running for this plugin.',
                    currentIssueId: other.issue.id,
                    currentIssueNumber: other?.issue.number,
                    currentTaskId: other?.attempt.taskId,
                    currentAttemptId: claimed,
                };
            }
            const existing = store.load(attempt.id);
            if (existing && !existing.interrupted) {
                active = existing;
                return {ok: true, run: snapshot(), reused: true};
            }
            if (existing && existing.interrupted) {
                active = existing;
                return {ok: true, run: snapshot(), reused: true, interrupted: true};
            }
            const paths = (issue.relativePaths || []).map(path => path.startsWith('/') ? path : workspaceFilePath(path));
            const run = emptyRun({
                pluginKey: currentPluginKey,
                pluginName: currentPluginName,
                workspace,
                issueId: issue.id,
                issueNumber: issue.number,
                attemptId: attempt.id,
                taskId: attempt.taskId,
                issueRevision: attempt.issueRevisionAtStart || issue.revision,
                evidenceRevision: fingerprintIssueEvidence(issue),
                paths,
                destination,
                workspaceRevision: fingerprintWorkspaceFiles(currentFiles),
                scopeFingerprint: fingerprintRepairScope({
                    pluginKey: currentPluginKey, issueId: issue.id, issueRevision: issue.revision, paths, destination,
                }),
                budget,
                startedAt: now(),
            });
            run.title = issue.title;
            run.prompt = prompt || repairBriefTaskPrompt(brief || {title: 'Repair #' + issue.number, brief: ''}, issue);
            run.criteriaRevision = fingerprintCriteria(issue);
            run.expected = brief?.expected || issue.expected;
            // Never drop an edited brief, extra evidence, a prior decision or
            // review feedback just to fit a narrower initial request.
            if (brief?.expected && brief.assembled && brief.assembled === brief.brief &&
                !brief.observed?.trim() && !brief.includedEvidence?.length && !brief.optionalSummary?.trim() &&
                !issue.activity?.some(row=>row.feedback) && !brief.attachments?.length) {
                run.focusGoal = [brief.title,brief.expected].filter(Boolean).join('\n');
            }
            run.assistantId = assistantId;
            run.routing = brief?.routing;
            run.repairPolicy = brief?.repairPolicy;
            run.messageContext = brief?.messageContext;
            run.regressionSelection = brief?.regressionSelection;
            run.image = brief?.image;
            run.reviewedEvidence = brief?.reviewedEvidence;
            active = run;
            if (brief?.regressionRevision && brief.regressionRevision !== run.workspaceRevision) {
                throw new Error('The workspace or tests changed. Review a fresh brief.');
            }
            if (brief?.reviewedFiles && fileStateForScope(issue, currentFiles).key !== brief.reviewedFiles) {
                throw new Error('The approved files changed. Review a fresh brief.');
            }
            if (store.claim && !store.claim(currentPluginKey, attempt.id)) {
                throw new Error('Could not save the repair checkpoint. Check available storage and the current repair.');
            }
            persist(run);
            run.findings = [];
            let latest = await loadIssue(issue.id);
            if (!latest || latest.revision !== issue.revision || staleReason(run, {issue: latest}) ||
                latest.attempts.at(-1).status !== 'pending') throw new Error('The linked attempt changed. Reopen the issue.');
            if (latest.status !== 'in_progress') {
                latest = await transitionIssue(latest, 'in_progress');
            }
            await updateAttempt(latest, attempt.id, 'running');
            persist(run);
            await dispatchNext(run);
            return {ok: true, run: snapshot()};
        },
        async retire(issue) {
            const latest = await loadIssue(issue.id);
            const attempt = latest?.attempts?.at(-1);
            if (!attempt || latest.revision !== issue.revision || latest.status === 'closed' ||
                attempt.taskLink !== 'linked' || attempt.status === 'completed' ||
                (active?.attemptId === attempt.id && active.status === 'running')) {
                return {ok: false, error: 'The active repair changed. Reopen the issue before starting again.'};
            }
            // The Web Lock excludes a live dispatch, even if a failed first
            // save left the host attempt without a local checkpoint.
            const previous = store.load(attempt.id);
            await gateway.retire?.(workspace, attempt.id, previous?.checkpointToken || previous?.reviewToken);
            const updated = await updateAttempt(latest, attempt.id, 'stopped');
            store.release?.(currentPluginKey, attempt.id);
            if (previous) {
                Object.assign(previous, {status: 'revised', noProposal:false, progress: 'Attempt retired',
                    completed: [], pending: [], proposal: null, checkpointToken: null, reviewToken: null,
                    decisionDraft: null, writeAuthority: false, interrupted: false,
                    waitingDecision: null, pendingQuestion: null, error: null});
                store.save(attempt.id, previous);
                if (active?.attemptId === attempt.id) active = previous;
                emit();
            }
            return {ok: true, issue: updated};
        },
        async pause() {
            if (!active) return {ok: false, error: 'No repair is active.'};
            if (active.status === 'running') {
                active.pauseRequested = true;
                active.progress = 'Pausing after the current step';
                persist(active);
                if (active.waitingDecision) await gateway.pauseDecision?.(active.waitingDecision);
                return {ok: true, run: snapshot()};
            }
            active.status = 'paused';
            active.progress = 'Repair paused';
            let issue = await loadIssue(active.issueId);
            if (issue) {
                issue = await updateAttempt(issue, active.attemptId, 'paused');
                await transitionIssue(issue, issue.status === 'in_progress' ? 'paused' : issue.status);
            }
            persist(active);
            return {ok: true, run: snapshot()};
        },
        async stop() {
            if (!active) return {ok: false, error: 'No repair is active.'};
            active.cancelled = true;
            active.pendingQuestion = null;
            active.decisionDraft = null;
            active.checkpointToken = null;
            if (active.activeRequestId) gateway.cancel?.(active.activeRequestId);
            active.status = 'stopped';
            active.progress = 'Repair stopped';
            active.writeAuthority = false;
            await recordTerminal(active, 'stopped', 'paused');
            persist(active);
            return {ok: true, run: snapshot()};
        },
        async resume({issue, files: nextFiles, pluginKey: nextPlugin, reviewGuide = false} = {}) {
            currentFiles = nextFiles || currentFiles;
            if (!active) return {ok: false, error: 'No saved repair to resume.'};
            if (active.noProposal || !['paused', 'interrupted', 'stopped', 'failed'].includes(active.status)) return {ok: false, error: 'This repair cannot be resumed.'};
            const latest = await loadIssue(active.issueId);
            if (latest?.attempts?.at(-1)?.status === 'completed') {
                return {ok: false, code: 'completed', error: 'The repair already finished. Open Review for the current proposal.'};
            }
            checkCorrection(active);
            const correction=active.repairReport?.pendingCorrection;
            const reason = (measuredPause(active.repairReport) && active.stale) ||
                (issue && staleReason(active, {issue})) ||
                staleReason(active, {issue:latest, files:getFiles?.() || currentFiles, pluginKey:nextPlugin || currentPluginKey}) ||
                (correction && (active.snapshotVersion!==getSnapshot() ||
                    !samePolicy(active) || !active.repairPolicy?.[0]?.retry) && 'The saved correction or its permissions changed. Start a fresh brief.');
            if (reason) {
                active.stale = reason;
                active.progress = 'Checkpoint is stale';
                persist(active);
                return {ok: false, code: 'stale', error: reason, next: 'Start a fresh brief.', run: snapshot()};
            }
            if (active.error?.kind === 'guide') {
                if (!reviewGuide) return {ok: false, error: 'Review the guide update first.'};
                active.refreshGuideFingerprint = true;
                active.checkpointToken = null;
                if (!active.scope.includes('/SKILL.md')) {
                    active.scope = ['/SKILL.md', ...active.scope];
                    active.pending = ['/SKILL.md', ...active.pending];
                }
            }
            if (store.claim && !store.claim(currentPluginKey, active.attemptId)) throw new Error('Repair checkpoint is unavailable.');
            active.stale = null;
            active.cancelled = false;
            active.interrupted = false;
            active.terminalRecorded = false;
            active.error = null;
            gateway.resetCancel?.();
            let current = latest;
            if (current && (current.status === 'paused' || current.status === 'open' || current.status === 'queued')) {
                current = await transitionIssue(current, 'in_progress');
            }
            if (current) await updateAttempt(current, active.attemptId, 'running');
            persist(active);
            await dispatchNext(active, {resume: true});
            return {ok: true, run: snapshot()};
        },
        reviewContext() {
            if (!active) return {ok: false, error: 'No saved repair to review.'};
            active.progress = 'Review context before the next request';
            persist(active);
            return {
                ok: true,
                run: snapshot(),
                providerRequest: false,
                writeAuthority: false,
                completed: clone(active.completed),
                pending: clone(active.pending),
                pendingQuestion: clone(active.pendingQuestion),
            };
        },
        async answer(text, identity) {
            const run = active;
            const question = run?.pendingQuestion;
            const pending = run?.waitingDecision;
            const answer = String(text || '').trim();
            const index = run?.decisionDraft?.answers.length || 0;
            const paths = question ? answerPaths(question, answer) : [];
            if (!question || run.cancelled || run.stale || !answer || answer.length > 4000 ||
                (pending?.questionIds && (identity?.decisionId !== pending.decisionId ||
                    identity?.id !== pending.questionIds[index] || JSON.stringify(identity.paths) !== JSON.stringify(paths)))) {
                return {ok:false, error:'Review the current question and its file scope.'};
            }
            const pendingIssue = await loadIssue(run.issueId);
            const changed = staleReason(run, {issue: pendingIssue, files: getFiles?.() || currentFiles, pluginKey: currentPluginKey});
            if (changed) throw new Error(changed);
            await validateContext?.(run, pendingIssue);
            if (run.routing) await gateway.validateRouting?.(workspace, run.routing, run.repairPolicy);
            const current = () => active === run && !run.pauseRequested && !run.cancelled && !run.pluginSwitched &&
                run.waitingDecision === pending && run.pendingQuestion === question;
            if (!current() || !samePolicy(run) || (pending && run.snapshotVersion !== getSnapshot())) return {ok:false,error:'This question is no longer active.'};
            if (pending) {
                const answers = [...run.decisionDraft.answers, answer];
                if (answers.length < pending.questions.length) {
                    run.decisionDraft.answers = answers;
                    run.pendingQuestion = pending.questions[answers.length];
                    persist(run);
                    return {ok:true, run:snapshot()};
                }
                const agent = window.electron?.aiCodingAgent;
                const result = await agent?.answerDecision?.(decisionPayload(pending, answers));
                if (!result?.success) return {ok:false,error:result?.error || 'The answers could not be submitted.'};
                if (!current()) return {ok:true,run:snapshot()};
                run.answers = result.answers || [...(run.answers || []),
                    ...pending.questions.map(({question}, i) => ({question,answer:answers[i]}))];
                extendScope(run, result.added);
                run.decisionDraft = null;
                run.pendingQuestion = null;
                run.waitingDecision = null;
                run.progress = run.pending?.[0] ? 'Repairing ' + run.pending[0] : 'Repairing';
                persist(run);
                return {ok:true, run:snapshot()};
            }
            active.answers = [...(active.answers || []), {question:question.question, answer}];
            active.pendingQuestion = null;
            persist(active);
            const latest = await loadIssue(active.issueId);
            const reason = staleReason(active, {issue: latest, files: currentFiles, pluginKey: currentPluginKey});
            if (reason) {
                active.stale = reason;
                persist(active);
                return {ok: false, code: 'stale', error: reason, run: snapshot()};
            }
            active.cancelled = false;
            active.interrupted = false;
            active.terminalRecorded = false;
            const resumed = await transitionIssue(latest, 'in_progress');
            await updateAttempt(resumed, active.attemptId, 'running');
            await dispatchNext(active, {resume: true});
            return {ok: true, run: snapshot()};
        },
        async discardProposal() {
            if (!active) return {ok: false, error: 'No proposal to discard.'};
            const issue = await loadIssue(active.issueId);
            active.proposal = null;
            active.status = 'stopped';
            active.progress = 'Proposal discarded';
            active.writeAuthority = false;
            persist(active);
            return {
                ok: true,
                run: snapshot(),
                issue,
                evidenceRefs: issue?.evidenceRefs || [],
                writeAuthority: false,
            };
        },
        applyLateEvent(event) {
            if (!active) return snapshot();
            return applyEvent(active, event);
        },
        needsYou() {
            const run = active;
            if (!run) return [];
            if (run.interrupted || ['paused', 'failed', 'stopped', 'interrupted'].includes(run.status) || run.pendingQuestion) {
                return [{
                    attemptId: run.attemptId,
                    taskId: run.taskId,
                    issueId: run.issueId,
                    issueNumber: run.issueNumber,
                    action: run.noProposal ? 'View execution' : run.stale ? 'Review context' : 'Resume',
                    progress: run.progress,
                }];
            }
            return [];
        },
        inspectHistory(offset) {
            if (!active) return [];
            if (Number.isFinite(offset)) active.readingOffset = offset;
            persist(active);
            return clone(active.history);
        },
        jumpToLatest() {
            if (!active) return 0;
            active.readingOffset = active.history.length;
            persist(active);
            return active.readingOffset;
        },
    };
    // Revision checks protect host records. Web Locks also prevent another
    // renderer resuming the same running attempt until its owner exits.
    const runExclusive = operation => {
        if (!globalThis.navigator?.locks) return guarded(operation);
        return navigator.locks.request(pluginIssueRepairStoreKey(workspace), {ifAvailable: true}, lock =>
            lock ? guarded(operation) : {ok: false, code: 'active_repair', error: 'Open the active repair in its original window.'});
    };
    return {
        ...controller,
        retire: issue => runExclusive(() => controller.retire(issue)),
        start: args => runExclusive(() => controller.start(args)),
        resume: args => runExclusive(() => controller.resume(args)),
        answer: (text, identity) => active?.waitingDecision ? guarded(() => controller.answer(text, identity)) : runExclusive(() => controller.answer(text)),
        stop: () => guarded(() => controller.stop()),
        pause: () => guarded(() => controller.pause()),
    };
}
