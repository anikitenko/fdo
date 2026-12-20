// Linked plugin-issue repair tasks for #124. Runs one confirmed attempt through
// the existing Gateway, persists checkpoints, and restores interrupted work
// without replaying a provider request. A report, queue, saved answer, proposal
// or passed build never grants write authority and never closes an issue.

import {fingerprintText, repairBriefTaskPrompt, workspaceFilePath} from './pluginIssueRepairBrief';
import {parseAiWorkspacePlanResponse} from './aiCodingAgentPlanResponse';
import {formatPlanFiles} from './aiCodingAgentPlanRepair';

export const PLUGIN_ISSUE_REPAIR_STORE_PREFIX = 'fdo.pluginIssueRepair.v1.';
export const ACTIVE_REPAIR_ATTEMPT = new Set(['pending', 'running', 'paused']);
export const INSPECTABLE_REPAIR_ATTEMPT = new Set(['pending', 'running', 'paused', 'stopped', 'failed', 'completed']);
export const TERMINAL_REPAIR_ATTEMPT = new Set(['stopped', 'failed', 'completed']);

const DEFAULT_BUDGET = Object.freeze({maxRequests: 12, maxRetries: 2});

export function pluginIssueRepairStoreKey(workspace) {
    return PLUGIN_ISSUE_REPAIR_STORE_PREFIX + String(workspace || '');
}

export function fingerprintWorkspaceFiles(files = []) {
    return fingerprintText((files || [])
        .map(file => [file.path, file.content])
        .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
        .map(([path, content]) => path + ':' + String(content ?? ''))
        .join('\n'));
}

export function fingerprintIssueEvidence(issue) {
    return fingerprintText(JSON.stringify((issue?.evidenceRefs || []).map(item => [item.id, item.kind, item.capturedAt, item.snapshot])));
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
    if (!issue || issue.status !== 'in_progress') return false;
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
        try { storage?.setItem?.(key, JSON.stringify(data)); } catch { /* Tests can omit storage. */ }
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
            write(data);
            return true;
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
                if (data.type === 'developer-decision') request.onDecision?.(data);
                if (data.type === 'skill-review') request.onSkillReview?.(data);
            };
            const unsubscribe = agent.on?.streamDelta?.(onDelta);
            try {
                const result = await agent.planCode({
                    requestId: request.requestId,
                    prompt: request.prompt,
                    assistantId: request.assistantId,
                    workspaceFiles: request.files,
                    repairPaths,
                    userRequirements: request.prompt,
                    workspaceId: request.workspace,
                    snapshot: request.snapshot ?? '',
                    repairTask: resume
                        ? {resume: request.checkpointToken}
                        : {request: request.prompt, findings: request.findings || []},
                });
                if (!result || result.success === false) {
                    return {
                        ok: false,
                        requestSent: result?.preflight === true ? false : true,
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
                        requestSent: true,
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
        pending: paths,
        pendingQuestion: null,
        waitingDecision: null,
        proposal: null,
        checkpointId: seed.checkpointId || uuid(),
        checkpointToken: null,
        sends: 0,
        writes: 0,
        retries: 0,
        requestSent: false,
        lastRequestFingerprint: '',
        overflowFingerprint: '',
        budget: {...DEFAULT_BUDGET, ...(seed.budget || {}), requests: 0},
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
} = {}) {
    let currentFiles = files;
    let currentPluginKey = pluginKey;
    let currentPluginName = pluginName;
    let active = null;
    const listeners = new Set();

    const emit = () => listeners.forEach(callback => callback(snapshot()));
    const persist = run => {
        if (run?.attemptId) store.save(run.attemptId, run);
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
        return result?.ok ? result.issue : issue;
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
        return result?.ok ? result.issue : issue;
    }

    function staleReason(run, {issue, files: nextFiles, pluginKey: nextPlugin} = {}) {
        if (nextPlugin && run.pluginKey && nextPlugin !== run.pluginKey) {
            return 'The plugin changed. Start a fresh brief for the current plugin.';
        }
        if (issue && issue.id !== run.issueId) {
            return 'This checkpoint belongs to another issue. Start a fresh brief.';
        }
        if (issue && issue.revision !== run.issueRevision && issue.status !== 'in_progress' && issue.status !== 'paused') {
            // Issue revision bumps on attempt updates. Compare evidence and start revision separately.
        }
        if (issue && fingerprintIssueEvidence(issue) !== run.evidenceRevision) {
            return 'The issue evidence changed. Start a fresh brief.';
        }
        const paths = (issue?.relativePaths || []).map(path => path.startsWith('/') ? path : workspaceFilePath(path));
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
        if (issue) {
            issue = await updateAttempt(issue, run.attemptId, attemptStatus);
            if (issueStatus) issue = await transitionIssue(issue, issueStatus);
        }
            run.terminalRecorded = TERMINAL_REPAIR_ATTEMPT.has(attemptStatus);
        if (run.terminalRecorded) store.release?.(run.pluginKey, run.attemptId);
        return run;
    }

    function ignoreEvent(run, event) {
        if (!run || !event) return true;
        if (run.cancelled || run.pluginSwitched) return true;
        if (event.attemptId && event.attemptId !== run.attemptId) return true;
        if (event.pluginKey && event.pluginKey !== run.pluginKey) return true;
        const token = [event.requestId, event.sequence, event.type || event.path || event.question || ''].join(':');
        if (run.seenEvents.includes(token)) return true;
        if (Number.isFinite(event.sequence) && event.sequence < run.lastEventSequence) return true;
        return false;
    }

    async function dispatchNext(run, {resume = false} = {}) {
        if (!run || run.cancelled || run.pluginSwitched) return persist(run);
        if (run.pendingQuestion) {
            run.status = 'paused';
            run.progress = 'Waiting for your answer';
            return persist(run);
        }
        if (!run.pending.length) {
            run.proposal = clone(run.completed);
            run.status = 'needs_review';
            run.progress = 'Proposal ready for review';
            run.interrupted = false;
            run.writeAuthority = false;
            run.closedIssue = false;
            await recordTerminal(run, 'completed', 'needs_review');
            return persist(run);
        }
        const path = run.pending[0];
        const fingerprint = requestFingerprint(run, path);
        if (run.overflowFingerprint && run.overflowFingerprint === fingerprint) {
            run.status = 'failed';
            run.error = classifyRepairFailure({preflight: true, error: 'preflight overflow'});
            run.progress = run.error.title;
            await recordTerminal(run, 'failed', 'paused');
            return persist(run);
        }
        if (run.budget.requests >= run.budget.maxRequests) {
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
        run.sequence += 1;
        run.status = 'running';
        run.interrupted = false;
        run.progress = 'Repairing ' + path;
        run.requestSent = false;
        const requestId = uuid();
        run.activeRequestId = requestId;
        persist(run);
        const started = now();
        if (!run.startedAt) run.startedAt = started;
        const result = await gateway.send({
            requestId,
            sequence: run.sequence,
            attemptId: run.attemptId,
            taskId: run.taskId,
            issueId: run.issueId,
            path,
            paths: run.scope,
            files: currentFiles,
            prompt: run.prompt,
            findings: run.findings || [],
            assistantId: run.assistantId,
            workspace,
            resume,
            checkpointToken: run.checkpointToken,
            pluginKey: run.pluginKey,
            snapshot: typeof getSnapshot === 'function' ? getSnapshot() : '',
            onDecision: data => {
                if (!active || active.attemptId !== run.attemptId || active.activeRequestId !== requestId) return;
                const question = data.questions?.[0];
                if (!question?.question) return;
                active.pendingQuestion = {question: question.question, options: question.options || []};
                active.waitingDecision = {
                    requestId: data.requestId,
                    decisionId: data.decisionId,
                    questions: data.questions,
                };
                active.progress = 'Waiting for your answer';
                persist(active);
            },
        });
        run.pendingQuestion = null;
        run.waitingDecision = null;
        if (run.progress === 'Waiting for your answer') run.progress = 'Repairing ' + path;
        run.elapsedMs += Math.max(0, now() - started);
        run.sends += 1;
        run.budget.requests += 1;
        run.requestSent = result?.requestSent !== false && result?.preflight !== true && result?.code !== 'unavailable';
        run.providerRequest = run.requestSent;
        run.lastRequestFingerprint = fingerprint;
        if (result?.checkpointToken) run.checkpointToken = result.checkpointToken;
        return applyEvent(run, {...result, requestId, sequence: result?.sequence ?? run.sequence, attemptId: run.attemptId, type: result?.type});
    }

    async function applyEvent(run, event) {
        if (ignoreEvent(run, event)) return persist(run);
        const token = [event.requestId, event.sequence, event.type || event.path || event.question || ''].join(':');
        run.seenEvents = [...run.seenEvents, token].slice(-64);
        if (Number.isFinite(event.sequence)) run.lastEventSequence = Math.max(run.lastEventSequence, event.sequence);
        run.history = [...run.history, {
            at: now(),
            type: event.cancelled ? 'cancelled' : event.ok === false ? 'error' : event.type || 'event',
            path: event.path,
            question: event.question,
        }];
        if (event.cancelled || run.cancelled) {
            run.status = 'stopped';
            run.progress = 'Repair stopped';
            run.activeRequestId = null;
            await recordTerminal(run, 'stopped', 'paused');
            return persist(run);
        }
        if (event.ok === false) {
            const failure = classifyRepairFailure(event);
            run.error = failure;
            run.requestSent = failure.requestSent;
            run.progress = failure.title;
            if (failure.kind === 'preflight_overflow') run.overflowFingerprint = run.lastRequestFingerprint;
            const canRetry = failure.kind !== 'preflight_overflow'
                && run.retries < run.budget.maxRetries
                && run.budget.requests < run.budget.maxRequests
                && failure.kind !== 'output_truncation';
            if (canRetry && failure.kind === 'rate_limit') {
                run.retries += 1;
                persist(run);
                return dispatchNext(run);
            }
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
            run.completed = [...run.completed.filter(file => file.path !== event.path), {path: event.path, content: event.content}];
            run.pending = run.pending.slice(1);
            run.proposal = clone(run.completed);
            run.progress = run.pending.length ? 'Saved ' + event.path : 'Proposal ready for review';
            persist(run);
            if (run.pauseRequested) {
                run.pauseRequested = false;
                run.status = 'paused';
                run.progress = 'Repair paused';
                let issue = await loadIssue(run.issueId);
                if (issue) {
                    issue = await updateAttempt(issue, run.attemptId, 'paused');
                    await transitionIssue(issue, 'paused');
                }
                return persist(run);
            }
            return dispatchNext(run, {resume: !!run.checkpointToken});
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

    return {
        snapshot,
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
            if (saved.status === 'running') {
                saved.status = 'interrupted';
                saved.interrupted = true;
                saved.progress = 'Repair interrupted';
                saved.providerRequest = false;
                saved.writeAuthority = false;
                store.save(saved.attemptId, saved);
            }
            active = saved;
            emit();
            return snapshot();
        },
        restoreInterrupted({boot = false} = {}) {
            const runs = store.list().map(run => {
                if (boot && run.status === 'running') {
                    run.status = 'interrupted';
                    run.interrupted = true;
                    run.progress = 'Repair interrupted';
                    run.providerRequest = false;
                    run.writeAuthority = false;
                    store.save(run.attemptId, run);
                }
                return run;
            });
            const current = runs.find(run => run.interrupted || run.status === 'paused' || run.status === 'failed' || run.status === 'stopped');
            if (current) active = current;
            emit();
            return runs.filter(run => run.interrupted || ['paused', 'failed', 'stopped', 'needs_review'].includes(run.status));
        },
        async start({issue, attempt, brief, files: nextFiles, destination, assistantId, prompt} = {}) {
            currentFiles = nextFiles || currentFiles;
            const listed = await client.command({op: 'list'});
            const blocked = await rejectSecond(listed?.issues || [], issue.id);
            if (blocked) return blocked;
            const claimed = store.claimed?.(currentPluginKey);
            if (claimed && claimed !== attempt.id) {
                const other = (listed?.issues || []).flatMap(item => (item.attempts || []).map(entry => ({issue: item, attempt: entry})))
                    .find(entry => entry.attempt.id === claimed);
                return {
                    ok: false,
                    code: 'active_repair',
                    error: 'A repair is already running for this plugin.',
                    currentIssueId: other?.issue.id,
                    currentIssueNumber: other?.issue.number,
                    currentTaskId: other?.attempt.taskId,
                    currentAttemptId: claimed,
                };
            }
            if (store.claim && !store.claim(currentPluginKey, attempt.id)) {
                return {
                    ok: false,
                    code: 'active_repair',
                    error: 'A repair is already running for this plugin.',
                    currentAttemptId: store.claimed?.(currentPluginKey),
                };
            }
            const existing = store.load(attempt.id);
            if (existing && (existing.status === 'running' || existing.status === 'pending')) {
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
            run.prompt = prompt || repairBriefTaskPrompt(brief || {title: 'Repair #' + issue.number, brief: ''}, issue);
            run.assistantId = assistantId;
            run.findings = [];
            let latest = await loadIssue(issue.id);
            if (latest && (latest.status === 'open' || latest.status === 'queued' || latest.status === 'paused')) {
                latest = await transitionIssue(latest, 'in_progress');
            }
            if (latest) latest = await updateAttempt(latest, attempt.id, 'running');
            persist(run);
            await dispatchNext(run);
            return {ok: true, run: snapshot()};
        },
        async pause() {
            if (!active) return {ok: false, error: 'No repair is active.'};
            if (active.status === 'running') {
                active.pauseRequested = true;
                active.progress = 'Pausing after the current step';
                persist(active);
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
            if (active.activeRequestId) gateway.cancel?.(active.activeRequestId);
            active.status = 'stopped';
            active.progress = 'Repair stopped';
            active.writeAuthority = false;
            await recordTerminal(active, 'stopped', 'paused');
            persist(active);
            return {ok: true, run: snapshot()};
        },
        async resume({issue, files: nextFiles, pluginKey: nextPlugin} = {}) {
            currentFiles = nextFiles || currentFiles;
            if (!active) return {ok: false, error: 'No saved repair to resume.'};
            const latest = issue || await loadIssue(active.issueId);
            const reason = staleReason(active, {issue: latest, files: currentFiles, pluginKey: nextPlugin || currentPluginKey});
            if (reason) {
                active.stale = reason;
                active.progress = 'Checkpoint is stale';
                persist(active);
                return {ok: false, code: 'stale', error: reason, next: 'Start a fresh brief.', run: snapshot()};
            }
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
        async answer(text) {
            if (!active?.pendingQuestion) return {ok: false, error: 'No pending question.'};
            const answerText = String(text || '');
            active.answers = [...(active.answers || []), {question: active.pendingQuestion.question, answer: answerText}];
            if (active.waitingDecision) {
                const pending = active.waitingDecision;
                const answers = (pending.questions || []).map((_, index) => index === 0 ? answerText : answerText);
                const agent = typeof window !== 'undefined' ? window.electron?.aiCodingAgent : null;
                const result = await agent?.answerDecision?.({
                    requestId: pending.requestId,
                    decisionId: pending.decisionId,
                    answers,
                });
                if (result && result.success === false) {
                    return {ok: false, error: result.error || 'The answer could not be submitted.', run: snapshot()};
                }
                active.pendingQuestion = null;
                active.waitingDecision = null;
                active.progress = active.pending?.[0] ? 'Repairing ' + active.pending[0] : 'Repairing';
                persist(active);
                return {ok: true, run: snapshot()};
            }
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
            if (latest && latest.status === 'paused') await transitionIssue(latest, 'in_progress');
            if (latest) await updateAttempt(await loadIssue(active.issueId), active.attemptId, 'running');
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
                    action: run.stale ? 'Review context' : 'Resume',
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
}
