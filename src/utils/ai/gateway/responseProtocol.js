import {createHash} from 'node:crypto';
import {z} from 'zod';
import {createAnchoredWorkspaceRepair} from '../../plugins/validation/workspaceExactRepair';
import {CodingDecisionError, MAX_CHOICES, readCodingDecisions, splitDecisionProgress} from '../generation/codingDecision';
import {fileActions, rejectDuplicateKeys, renderFiles} from './fileActions';

const text = z.string().min(1);
const question = z.strictObject({
    question: text, options: z.array(text).max(MAX_CHOICES),
    repairPathsByOption: z.array(z.array(text)).max(MAX_CHOICES).optional(),
});
const identity = {
    version: z.literal(1), taskId: text, stepId: text, attempt: z.int().positive(),
    sequence: z.int().nonnegative(), revision: z.string().length(64),
};
/**
 * @template {string} Kind
 * @template {Record<string, import('zod').ZodType>} Payload
 * @param {Kind} type
 * @param {Payload} fields
 */
const event = (type, fields) => z.strictObject({...identity, type: z.literal(type), ...fields});

// This is a host event contract. Never deserialize provider-supplied events
// as trusted completions, permissions or tool invocations.
export const GatewayEvent = z.discriminatedUnion('type', [
    event('MESSAGE', {text}),
    event('PROGRESS', {text}),
    event('DECISION', {questions: z.array(question).min(1).max(20)}),
    event('PLAN', {text}),
    event('FILE_CREATE', {path: text, content: text}),
    event('FILE_EDIT', {path: text, content: text}),
    event('DIAGNOSTIC', {text}),
    event('SCOPE_EXPANSION', {paths: z.array(text).min(1)}),
    event('TOOL_REQUEST', {tool: text, input: z.record(text, z.unknown())}),
    event('COMPLETED', {}),
    event('BLOCKED', {reason: text}),
]);
/** @typedef {import('zod').infer<typeof GatewayEvent>} CodingGatewayEvent */

// Keep the existing schema-specific errors and repair budgets. A native
// lines envelope must pass its line limits before conversion to content.
function stagedReply(reply, {target, sources, compact, singleRange, recovery, validateWorkspaceFile, compactDiagnostic}) {
    const trimmed = reply.trim();
    const json = trimmed.replace(/^\x60{3}(?:json)?[ \t]*\r?\n([\s\S]*)\r?\n\x60{3}$/i, '$1');
    let value;
    try { value = JSON.parse(json); } catch { /* Source or incomplete envelope. */ }
    const revisit = value?.lines?.[0];
    if (trimmed.startsWith('FDO_REVISIT:') || (typeof revisit === 'string' && revisit.trimStart().startsWith('FDO_REVISIT:'))) {
        if (value && (value.path !== target || value.lines.length !== 1 || Object.keys(value).length !== 2)) {
            throw new Error('A repair revisit must occupy the entire response');
        }
        // The host checks eligibility against the approved repair order.
        return null;
    }
    if (recovery && value?.path === target && Object.keys(value).length === 3 && Array.isArray(value.lines)) {
        rejectDuplicateKeys(json);
        if (value.outcome === 'missing-sdk-api' && !value.lines.length) return null;
        if (value.outcome === 'source') {
            const envelope = JSON.stringify({path: target, lines: value.lines});
            validateWorkspaceFile(envelope, target);
            return envelope;
        }
    }
    if (singleRange && (!value || Object.keys(value).length !== 1 || !Array.isArray(value.edits)
        || value.edits.length !== 1 || !Number.isInteger(value.edits[0]?.start))) {
        throw new Error('Expected one anchored replacement. No changes were applied. Retry with a smaller task.');
    }
    const explicitFiles = /^(?:--- |diff --git |###\s+(?:File:|\/)|\x60{3}(?:diff|patch)\b)/.test(trimmed);
    if (explicitFiles) return reply;
    if (compact) {
        if (!sources.has(target)) throw new Error('Missing immutable repair source');
        if (value) rejectDuplicateKeys(json);
        return createAnchoredWorkspaceRepair(sources.get(target)).fileResponse(reply, target, true, compactDiagnostic);
    }
    if (value?.edits || Array.isArray(value) || value?.files) return reply;
    if (value?.path || value?.lines || value?.content) {
        validateWorkspaceFile(json, target);
        return json;
    }
    // Providers may explain a single source block. Leave fence counting and
    // path validation to the file decoder, but never discard another action.
    if (target !== '/SKILL.md' && /^[ \t]*\x60{3}/m.test(trimmed)) {
        const surrounding = trimmed.replace(/^[ \t]*\x60{3}\w*[ \t]*\r?\n[\s\S]*?\r?\n[ \t]*\x60{3}[ \t]*(?=\r?$)/gm, '');
        if (/[\x60{}[\]<>;]|(?:^|\s)\/\S+|\b(?:delete|remove|rename|replace|create|write|run|execute|install|modify|change|edit|update|apply|FDO_\w+)\b/i.test(surrounding)) {
            throw Object.assign(new Error('Unexpected instructions outside the source block'), {
                code: 'INVALID_WORKSPACE_FILE', reason: 'Mixed source and instructions',
            });
        }
    }
    return validateWorkspaceFile(reply, target, {allowSourceFence: true});
}

// Accept only a complete, self-contained envelope after a short status
// sentence. Never complete a missing quote, brace, range or closing fence.
function splitEditProgress(reply) {
    const start = /(?:\x60{3}json\s*)?\{\s*"(?:edits|path|files)"\s*:/.exec(reply);
    if (!start?.index || start.index > 500) return null;
    const progress = reply.slice(0, start.index).trim();
    if (!/^(?:Checking|Inspecting|Reviewing|Reading|Preparing|I(?:'|’)ll (?:check|inspect|review|read|prepare))\b[^{}\[\]\x60\n?!;]*\.$/i.test(progress)) return null;
    const body = reply.slice(start.index).trim();
    try { JSON.parse(body.replace(/^\x60{3}json\s*([\s\S]*?)\s*\x60{3}$/i, '$1')); }
    catch { return null; }
    return {progress, body};
}

function interpret(reply, context) {
    const {mode, requireDecision} = context;
    const questions = readCodingDecisions(reply, {requireDecision});
    if (questions) {
        const {progress, json} = splitDecisionProgress(reply.trim());
        if (json.startsWith('{') && /"developerDecisions?"\s*:/.test(json)) {
            const value = JSON.parse(json);
            try { rejectDuplicateKeys(json); }
            catch { throw new CodingDecisionError('Conflicting question fields.'); }
            if (Object.keys(value).length !== 1) throw new CodingDecisionError('Mixed question and action response');
        }
        // Only a standalone question correction can yield an empty list.
        // It is a control response, never a dialog event or a file proposal.
        if (!questions.length) return [];
        const actions = progress ? [{type: 'PROGRESS', text: progress}] : [];
        const paths = new Set(questions.flatMap(item => item.repairPathsByOption?.flat() || []));
        if (paths.size) actions.push({type: 'SCOPE_EXPANSION', paths: [...paths]});
        return [...actions, {type: 'DECISION', questions}];
    }
    if (mode === 'investigation') {
        let report;
        try { report = JSON.parse(reply); } catch { /* The investigation controller owns schema recovery. */ }
        const actions = [{type: 'DIAGNOSTIC', text: reply}];
        if (report?.status === 'continue' && Array.isArray(report.actions)) {
            for (const input of report.actions) {
                if (typeof input?.tool === 'string' && input.tool) actions.push({type: 'TOOL_REQUEST', tool: input.tool, input});
            }
        }
        return actions;
    }
    if (mode === 'plan' || mode === 'guide') return [{type: 'PLAN', text: reply}];
    if (mode !== 'message') {
        const split = splitEditProgress(reply);
        const body = split?.body || reply;
        // Keep completed response data local to the current file's recovery
        // loop, even when the gateway rejects it before request() returns.
        if (mode === 'file') context.onFileReply?.(body);
        const candidate = mode === 'file' ? stagedReply(body, context) : body;
        if (candidate === null) return [{type: 'DIAGNOSTIC', text: reply}];
        const actions = fileActions(candidate, context);
        if (actions) return split ? [{type: 'PROGRESS', text: split.progress}, ...actions] : actions;
    }
    return [{type: 'MESSAGE', text: reply}];
}

/**
 * Capture source strings without retaining mutable file objects. The revision
 * is stable across adapters and independent of workspace enumeration order.
 * @param {{taskId: string, mode?: string, target?: string,
 *     files?: Array<{path: string, content: string}>, onEvent?: (event: CodingGatewayEvent) => void}} options
 */
export function createCodingGateway({taskId, files = [], mode = 'message', target, onEvent = () => {}}) {
    const sources = new Map();
    for (const file of files || []) {
        if (typeof file?.path !== 'string' || typeof file.content !== 'string') continue;
        if (sources.has(file.path)) throw new Error('Duplicate workspace source path');
        sources.set(file.path, file.content);
    }
    const hash = createHash('sha256');
    for (const path of [...sources.keys()].sort()) hash.update(JSON.stringify([path, sources.get(path)]));
    const revision = hash.digest('hex');
    const attempts = new Map();

    function begin(options = {}) {
        const stepId = options.stepId || mode;
        const attempt = (attempts.get(stepId) || 0) + 1;
        attempts.set(stepId, attempt);
        const context = {mode, target, ...options, sources};
        let sequence = 0;
        let closed = false;
        const frames = new Map();
        const envelope = action => GatewayEvent.parse({
            version: 1, taskId, stepId, attempt, sequence: sequence++, revision, ...action,
        });
        function block(reason) {
            if (closed || attempts.get(stepId) !== attempt) return;
            closed = true;
            onEvent(envelope({type: 'BLOCKED', reason: String(reason)}));
        }

        // Sequence numbers, when available, refer to answer chunks only.
        // Equal unnumbered tokens are legal. A repeated terminal or a late
        // frame can never produce a second batch of actions.
        function accept(piece, index) {
            if (closed || attempts.get(stepId) !== attempt) return false;
            if (index === undefined) return true;
            if (frames.has(index) && frames.get(index) === piece) return false;
            if (index !== frames.size) {
                block('Invalid stream order');
                throw new Error('Conflicting or out-of-order response chunk');
            }
            frames.set(index, piece);
            return true;
        }
        function progress(message) {
            if (!closed && attempts.get(stepId) === attempt && typeof message === 'string' && message) onEvent(envelope({type: 'PROGRESS', text: message}));
        }
        function finish(reply) {
            if (closed || attempts.get(stepId) !== attempt) return null;
            try {
                if (typeof reply !== 'string' || !reply.trim()) throw new Error('Missing complete provider reply');
                const actions = interpret(reply, context).map(envelope);
                const decision = actions.find(action => action.type === 'DECISION');
                const cleared = context.requireDecision && actions.length === 0;
                const changes = actions.filter(action => action.type === 'FILE_EDIT' || action.type === 'FILE_CREATE');
                // Older editor consumers receive one canonical proposal via
                // invoke. Stream notifications have no authority to apply it.
                let content = reply;
                if (decision || cleared) content = '';
                else if (changes.length) content = renderFiles(changes, context);
                const final = envelope({type: 'COMPLETED'});
                closed = true;
                for (const action of actions) onEvent(action);
                onEvent(final);
                const result = {content, questions: cleared ? [] : decision?.questions || null};
                if (context.includeDirectEdit && target && changes.length === 1 && changes[0].type === 'FILE_EDIT') {
                    return {...result, directEdit: changes[0]};
                }
                return result;
            } catch (error) {
                block(error.code || 'Invalid response');
                throw error;
            }
        }
        return {accept, progress, finish, block};
    }
    return {begin, revision};
}
