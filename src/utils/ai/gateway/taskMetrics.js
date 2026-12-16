import {maskPromptSecrets} from './promptSecrets';
import {handoffReason} from './providerRoute';

export const GATEWAY_TRACE = 'AI Gateway task';
const providers = new Set(['openai', 'anthropic', 'gemini', 'cloudflare', 'ollama', 'opencode', 'openrouter', 'codex-cli', 'gemini-cli']);
const checkIds = ['source', 'contracts', 'publishing', 'deployment', 'build', 'types', 'tests', 'acceptance', 'security', 'plan', 'file'];
const modes = ['plan', 'file', 'workspace', 'selection', 'generate', 'message', 'investigation', 'reviewer', 'consensus'];
const reasons = ['Provider timeout', 'Rate limited', 'Provider temporarily unavailable', 'Continuing approved fallback'];

function modelId({model, apiKey}) {
    if (typeof model !== 'string' || model.length > 120 || !/^[@\w][\w.:@+-]*(?:\/[\w.@:+-]+)*$/.test(model) ||
        model.includes('..') || model.includes(':/') || (apiKey && model.includes(apiKey)) ||
        maskPromptSecrets(model) !== model) return 'Unknown';
    return model;
}

function responseFormat(content) {
    const text = typeof content === 'string' ? content.trim() : '';
    if (!text) return 'No response';
    if (/<<<<<<< SEARCH/.test(text)) return 'Search / replace';
    if (/^### File:/m.test(text)) return 'File sections';
    if (/^--- .+\n\+\+\+ /m.test(text)) return 'Unified diff';
    if (/^\x60{3}json/i.test(text)) return 'Fenced JSON';
    if (/^\x60{3}/.test(text)) return 'Code fence';
    return /^[{[]/.test(text) ? 'JSON' : 'Text';
}

function stopReason(error) {
    if (error?.code === 'AI_RECOVERY_LIMIT') {
        const limit = ['request', 'time', 'token', 'estimated cost'].includes(error.limit) ? ' ' + error.limit : '';
        return 'Recovery' + limit + ' limit reached';
    }
    if (/local.only/i.test(error?.message)) return 'Local provider required';
    if (/no proposal selected/i.test(error?.message)) return 'No proposal selected';
    if (/approval|permission|unauthorized|forbidden/i.test(error?.message)) return 'Access or approval required';
    if (/output limit|maximum output|length limit/i.test(error?.message)) return 'Output limit reached';
    return null;
}

function failureKind(error, fallback) {
    if (error?.cancelled || /cancelled|stopped by user/i.test(error?.message)) return 'cancelled';
    if (error?.code === 'AI_RECOVERY_LIMIT' || /approval|permission|policy|local.only|protected path|outside .+scope|no proposal selected|undeclared tool|routing permissions|safety classification/i.test(error?.message)) return 'policy';
    if (error?.invalidJson || /invalid_workspace_(file|repair_edits)|invalid report|malformed decision|unreadable question|readable question|repeated an answered question/i.test([error?.code, error?.message].join(' '))) return 'parsing';
    return fallback;
}

// Project verification reports onto a closed vocabulary. Labels, paths, errors,
// diffs and check details may all contain private workspace data.
function safeChecks(checks) {
    return checkIds.flatMap(id => {
        const status = checks?.find(check => check?.id === id)?.status;
        return status ? [{id, status: ['passed', 'failed'].includes(status) ? status : 'not-run'}] : [];
    });
}

function applyChecks(attempt, checks, failed) {
    if (!attempt) return;
    attempt.checks = safeChecks(checks);
    // Existing plugins may have unchanged registry findings. The host gate
    // decides whether a finding actually blocked the proposal.
    if (failed) {
        attempt.outcome = 'workspace';
        attempt.validation = 'failed';
    } else if (attempt.checks.some(check => check.status !== 'not-run')) attempt.validation = 'passed';
}

export function verifyGatewayTask(task, {checks, failed, cancelled}) {
    const result = {};
    const report = Array.isArray(checks) ? checks.slice(0, 16) : [];
    applyChecks(result, report, failed === true);
    task.checks = result.checks;
    // A composite workspace check belongs to the whole task. Only attribute
    // it to a model if one step supplied the complete proposal.
    const proposals = task.attempts.filter(a => a.outcome === 'accepted' && !['plan', 'reviewer'].includes(a.mode));
    if (cancelled === true) task.status = 'cancelled';
    else if (result.outcome) task.status = 'workspace';
    if (proposals.length === 1) {
        if (cancelled === true) proposals[0].outcome = 'cancelled';
        else {
            const item = proposals[0];
            const retained = (item.checks || []).filter(check => !task.checks.some(other => other.id === check.id));
            applyChecks(item, [...retained, ...task.checks], failed === true);
        }
    }
    return task;
}

function usageFields({provider}, usage, cost) {
    const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
    const input = count(usage?.input_tokens), output = count(usage?.output_tokens);
    const reasoning = provider === 'gemini' ? count(usage?.reasoning_tokens ?? 0) : 0;
    const total = count(usage?.total_tokens) ?? (input == null || output == null || reasoning == null ? null : count(input + output + reasoning));
    const amount = cost ? cost.totalCost : usage?.total_cost;
    return {input, output, tokens: total, usd: Number.isFinite(amount) && amount >= 0 ? amount : null};
}

// One recorder per gateway invocation. Keys (which can be file paths or
// assistant names) live only in this closure. Never serialize caller objects.
export function createTaskMetrics({id, now = Date.now}) {
    const task = {id, name: GATEWAY_TRACE, schemaVersion: 1, createdAt: now(), sessionId: null,
        captureContent: false, attempts: []};
    const steps = new Map();
    let current, stepNumber = 0;
    const get = key => steps.get(key)?.last;
    const stop = () => {
        if (current && current.elapsedMs == null) current.elapsedMs = Math.max(0, now() - current.startedAt);
    };
    const fail = kind => {
        stop();
        if (!current) return;
        current.outcome = kind;
        if (kind === 'parsing') current.normalization = 'rejected';
    };
    return {
        dispatch(key, mode, assistant, fallback, retry) {
            if (!steps.has(key) || (mode === 'plan' && get(key)?.validation === 'passed')) {
                steps.set(key, {step: ++stepNumber, corrections: 0});
            }
            const entry = steps.get(key);
            const last = entry.last;
            if (retry) fail('provider');
            if (last?.outcome === 'accepted') {
                last.outcome = 'workspace';
                last.validation = 'failed';
            }
            if (['workspace', 'parsing'].includes(last?.outcome)) entry.corrections++;
            current = {step: entry.step, mode: modes.includes(mode) ? mode : 'message',
                provider: providers.has(assistant.provider) ? assistant.provider : 'Unknown', model: modelId(assistant),
                startedAt: now(), elapsedMs: null, corrections: entry.corrections, format: 'No response',
                fallback: reasons.includes(fallback) ? fallback : null,
                retry: retry ? 'Provider routing' : last?.outcome === 'provider' && !fallback ? 'Provider retry' : null,
                normalization: 'not run', validation: 'not run', outcome: 'pending'};
            task.attempts.push(current);
            entry.last = current;
        },
        // Bind to this dispatch so a late accounting event after a timeout
        // cannot charge the next provider. Use the ledger's exact tier/rates.
        accounting() {
            const item = current;
            return ({usage, cost}) => {
                if (item) Object.assign(item, usageFields(item, usage, cost));
            };
        },
        received(result) {
            if (!current) return;
            stop();
            current.format = responseFormat(result.content);
            if (current.tokens === undefined) Object.assign(current, usageFields(current, result.usage));
            if (!result.success) fail(result.cancelled ? 'cancelled' : 'provider');
        },
        normalized(result) {
            if (!current) return;
            current.normalization = 'accepted';
            current.outcome = result.questions?.length ? 'question' : 'accepted';
        },
        rejected(error) {
            if (current?.outcome !== 'pending') return;
            fail(failureKind(error, current.elapsedMs == null ? 'provider' : 'parsing'));
            if (current.outcome === 'provider') current.reason = stopReason(error) || handoffReason(error) || null;
        },
        validation(key, status, formatError = false) {
            const item = get(key);
            if (!item || !['accepted', 'parsing'].includes(item.outcome)) return;
            applyChecks(item, [{id: item.mode === 'plan' ? 'plan' : 'file', status}], status === 'failed');
            if (formatError) {
                item.normalization = 'rejected';
                item.outcome = 'parsing';
            }
        },
        review(report) {
            const primary = task.attempts.findLast(a => !['consensus', 'reviewer'].includes(a.mode));
            report.candidates.forEach((candidate, index) => {
                const item = index === 0 ? primary : get(candidate.name);
                if (!item) return;
                if (index && !candidate.paths.length && candidate.errors.length) {
                    item.outcome = 'parsing';
                    item.normalization = 'rejected';
                } else {
                    item.normalization = 'accepted';
                    item.outcome = 'accepted';
                    applyChecks(item, candidate.checks, candidate.errors.length > 0);
                }
            });
            if (report.reviewer && current?.mode === 'reviewer') {
                const valid = report.reviewerAccepted === true;
                current.outcome = valid ? 'accepted' : 'parsing';
                current.normalization = valid ? 'accepted' : 'rejected';
            }
            if (report.final) {
                task.checks = safeChecks(report.final.checks);
                if (report.final.errors.length) task.status = 'workspace';
            }
        },
        finish(result, error) {
            stop();
            const failed = !result?.success;
            const prior = current?.outcome;
            const kind = result?.cancelled ? 'cancelled' : failureKind(error,
                prior === 'pending' && current.format === 'No response' ? 'provider' :
                    ['provider', 'parsing', 'workspace', 'cancelled', 'policy'].includes(prior) ? prior : 'workspace');
            if (failed) task.reason = stopReason(error);
            if (prior === 'pending' || (failed && prior === 'accepted' && !task.checks && current.mode !== 'reviewer')) {
                fail(kind);
                if (kind === 'workspace') current.validation = 'failed';
            }
            task.status = failed ? task.status || kind : 'completed';
            task.finishedAt = now();
            return task;
        },
    };
}
