import {verificationInputs,verificationRoles} from './protectedVerification';
import {z} from 'zod';
import {fingerprintText, fingerprintWorkspaceFiles} from '../../../components/editor/utils/workspaceFingerprint';
import {isGeneratedTestFile} from '../../plugins/validation/generatedWorkspaceTestDiagnostics';
import {maskPromptSecrets} from './promptSecrets';

// Local correlation keys only. Never use fingerprints as an authorization,
// verification or integrity check. Unknown metadata stays null, not "current".
const digest = value => fingerprintText(JSON.stringify(value));
const identity = value => typeof value === 'string' && value.length ? digest(value) : null;
const key = z.string().max(32).regex(/^[0-9a-f]{8}:\d+$/);
const outcome = z.enum(['passed', 'failed', 'skipped', 'unavailable', 'stale', 'never-run', 'cancelled']);
const stage = z.enum(['source', 'contracts', 'publishing', 'types', 'build', 'tests', 'acceptance',
    'deployment', 'security', 'dispatch', 'sdk']);
const category = z.enum(['compiler', 'runtime', 'assertion', 'sdk-contract', 'build', 'provider',
    'context', 'policy', 'cancellation', 'infrastructure', 'validation']);
const scalar = z.discriminatedUnion('type', [
    z.strictObject({type: z.literal('number'), value: z.string().max(32).refine(isNumberText)}),
    z.strictObject({type: z.literal('string'), value: z.string().refine(isSafeString)}),
]);
const comparison = z.strictObject({actual: scalar, expected: scalar});
const diagnostic = z.strictObject({file: key.nullable(), code: z.number().int().positive(),
    line: z.number().int().positive().nullable(), column: z.number().int().positive().nullable()});

export const RepairObservation = z.strictObject({
    schemaVersion: z.literal(1), id: key, signature: key.nullable(),
    task: key.nullable(), attempt: key.nullable(), candidate: key.nullable(), baseline: key.nullable(),
    scope: key.nullable(), sourceRevision: key.nullable(), testRevision: key.nullable(), sdk: key.nullable(),
    check: key, stage, outcome, category: category.nullable(),
    origin: z.enum(['validator', 'compiler', 'runner', 'checkpoint', 'gateway']),
    timestamp: z.number().int().nonnegative(), sequence: z.number().int().nonnegative(),
    diagnostic: diagnostic.optional(), comparison: comparison.optional(),
    reason: z.enum(['rate-limit', 'interrupted', 'timeout', 'missing-evidence']).optional(),
});

function isNumberText(value) {
    return typeof value === 'string' && (['-0', 'Infinity', '-Infinity', 'NaN'].includes(value) ||
        (Number.isFinite(Number(value)) && String(Number(value)) === value));
}

// Only allow short, single-token labels. No paths, credentials, prose, source
// fragments or control characters. Never coerce an object into a string.
function isSafeString(value) {
    return typeof value === 'string' && /^[a-zA-Z]{0,16}$/.test(value) &&
        !/secret|token|passw|credential|bearer|auth|apikey/i.test(value) && maskPromptSecrets(value) === value;
}

function measuredPair(row, publicStrings) {
    const pair = row.comparison;
    if (!pair || typeof pair !== 'object') return;
    // Legacy reporters only provided canonical numeric text. A new reporter
    // tags both operands, including a numeric-looking string, independently.
    const typed = pair.actual?.type || pair.expected?.type;
    const value = typed ? pair : {actual: {type:'number', value:pair.actual}, expected:{type:'number', value:pair.expected}};
    const parsed = comparison.safeParse(value);
    if (!parsed.success) return;
    // An alphabetic word alone could still be a private name or credential.
    // The host must identify public values independently of the observed row.
    if (Object.values(parsed.data).every(item => item.type === 'number' || publicStrings.has(item.value))) return parsed.data;
}

// Merge complete records, not cumulative counters. A replay has the same id
// even when delivered later. Never let an old snapshot erase a newer event.
export function mergeRepairObservations(...batches) {
    const records = new Map();
    for (const batch of batches) {
        if (!Array.isArray(batch)) continue;
        for (const item of batch) {
            const {data} = RepairObservation.safeParse(item);
            if (!data) continue;
            const previous = records.get(data.id);
            if (!previous || data.timestamp < previous.timestamp) records.set(data.id, data);
        }
    }
    return [...records.values()].sort((a, b) => a.sequence - b.sequence || a.id.localeCompare(b.id));
}

// Diagnostic collection may also run on incomplete, unparseable drafts.
// Unknown evidence never qualifies for a measured improvement.
export function verificationFingerprint(files) {
    try { return files && digest(verificationInputs(files,verificationRoles(files))); }
    catch { return null; }
}

function context(options) {
    const {taskId, attemptId, workspaceFiles, files, scope, sdk, sequence = 0} = options;
    const baseline = Array.isArray(workspaceFiles) ? workspaceFiles : null;
    const candidate = baseline && Array.isArray(files)
        ? [...new Map([...baseline, ...files].map(file => [file.path, file])).values()] : null;
    return {
        task: identity(taskId), attempt: identity(attemptId), sequence,
        baseline: baseline && fingerprintWorkspaceFiles(baseline),
        candidate: candidate && fingerprintWorkspaceFiles(candidate),
        sourceRevision: baseline && fingerprintWorkspaceFiles((candidate ?? baseline).filter(file=>!isGeneratedTestFile(file.path))),
        testRevision: verificationFingerprint(candidate ?? baseline),
        scope: Array.isArray(scope) ? digest([...new Set(scope)].sort()) : null,
        sdk: identity(sdk),
    };
}

function observation(base, {stage, check, outcome, category = null, origin = 'validator', ...facts}, timestamp) {
    const checkId = digest([stage, check]);
    // Candidate and route may change between attempts at the same failure.
    // Compare against the same baseline, suite, scope and installed SDK.
    const signature = outcome === 'failed' || outcome === 'unavailable'
        ? digest([base.baseline, base.testRevision, base.scope, base.sdk, checkId, category, facts]) : null;
    const id = digest([base, checkId, outcome, category, origin, facts]);
    return {schemaVersion:1, id, ...base, stage, check:checkId, outcome, category, origin, signature, timestamp, ...facts};
}

const positive = value => Number.isSafeInteger(value) && value > 0 ? value : null;
const gateFailures = {types:'compiler', build:'build', sdk:'sdk-contract', publishing:'policy', deployment:'policy'};

function validationFacts({checks = [], diagnostics, tests, restored = [], requireTestEvidence, requiredTestRuns = [],
    unavailable, interrupted}, options) {
    const publicStrings = new Set(Array.isArray(options.publicStrings) ? options.publicStrings : []);
    const source = Array.isArray(options.sourceChecks) ? options.sourceChecks : [];
    const facts = [];
    for (const check of [...source, ...checks]) {
        if (!check) continue;
        const {id, status} = check;
        if (!stage.safeParse(id).success || status === 'pending' || status === 'running') continue;
        let state = ['blocked', 'not-run'].includes(status) ? 'never-run' : status;
        let failure = state === 'failed' ? gateFailures[id] || 'validation' : null;
        if (id === 'tests' && tests?.skipped) { state = 'skipped'; failure = null; }
        if (id === unavailable) { state = 'unavailable'; failure = 'infrastructure'; }
        if (interrupted?.stage === id) {
            state = interrupted.outcome;
            failure = state === 'cancelled' ? 'cancellation' : state === 'stale' ? null : 'infrastructure';
        }
        facts.push({stage:id, check:id === 'sdk' ? [check.rule, check.file] : id, outcome:state, category:failure,
            origin:restored.includes(id) && state === 'passed' ? 'checkpoint' : 'validator'});
    }
    for (const item of Array.isArray(diagnostics) ? diagnostics : []) {
        if (!positive(item?.code)) continue;
        const diagnostic = {file:identity(item.path), code:item.code, line:positive(item.line), column:positive(item.column)};
        facts.push({stage:'types', check:diagnostic, outcome:'failed', category:'compiler', origin:'compiler', diagnostic});
    }
    const seen = new Map();
    const reported = new Set();
    for (const row of Array.isArray(tests?.results) ? tests.results : []) {
        if (typeof row?.file !== 'string' || !row.file || typeof row.name !== 'string' || !row.name) continue;
        reported.add(row.file);
        const name = [row.file, row.name];
        const key = JSON.stringify(name);
        const index = seen.get(key) || 0;
        seen.set(key, index + 1);
        const state = row.skipped || row.todo ? 'skipped' :
            row.passed === true ? 'passed' : row.passed === false ? 'failed' : 'unavailable';
        const pair = state === 'failed' && measuredPair(row, publicStrings);
        const category = state === 'unavailable' ? 'infrastructure' : state !== 'failed' ? null :
            pair || row.failureKind === 'assertion' ? 'assertion' :
                row.failureKind === 'runtime' ? 'runtime' : 'validation';
        facts.push({stage:'tests', check:[...name, index], outcome:state, category, origin:'runner',
            ...(pair && {comparison:pair})});
    }
    // Count missing executions even when the runner stopped after a failure.
    // A skipped or failed execution is evidence of its own, never a missing row.
    if (Array.isArray(tests?.results) && !tests.skipped && !tests.runnerUnavailable) {
        const missing = check => facts.push({stage:'tests', check, outcome:'never-run',
            origin:'validator', reason:'missing-evidence'});
        if (requireTestEvidence) {
            const paths = new Set([...(options.workspaceFiles || []), ...(options.files || [])].map(file => file.path));
            for (const path of paths) {
                if (isGeneratedTestFile(path) && !reported.has(path)) missing([path, null, 0]);
            }
        }
        const required = new Map();
        for (const {file, name} of requiredTestRuns) {
            const key = JSON.stringify([file, name]);
            const index = required.get(key) || 0;
            required.set(key, index + 1);
            if (index >= (seen.get(key) || 0)) missing([file, name, index]);
        }
    }
    return facts;
}

function dispatchFact({cancelled, code, status, interruption, name, limit}) {
    if (cancelled || name === 'AbortError') return {outcome:'cancelled', category:'cancellation'};
    if (code === 'SCOPED_REPAIR_ALLOWANCE_EXCEEDED' && limit)
        return {outcome:'failed', category:'policy'};
    if (['CONTEXT_LIMIT', 'CONTEXT_LENGTH_EXCEEDED', 'SCOPED_REPAIR_ALLOWANCE_EXCEEDED'].includes(code))
        return {outcome:'failed', category:'context'};
    if (['CAPABILITY_DENIED', 'POLICY_DENIED', 'WORKSPACE_CAPABILITY_BLOCKED', 'DESTINATION_CHANGED'].includes(code))
        return {outcome:'failed', category:'policy'};
    if (status === 429 || interruption === 'rate') return {outcome:'unavailable', category:'provider', reason:'rate-limit'};
    if (code === 'PROVIDER_TIMEOUT') return {outcome:'unavailable', category:'provider', reason:'timeout'};
    if (interruption === 'stream') return {outcome:'unavailable', category:'provider', reason:'interrupted'};
    if (interruption === 'unavailable' || (Number.isInteger(status) && status >= 500 && status <= 599))
        return {outcome:'unavailable', category:'provider'};
    return {outcome:'unavailable', category:'infrastructure'};
}

// Optional, local-only observation boundary. No prompt construction, provider
// access, retry or write. An observer cannot mutate validation inputs/results.
export function collectRepairObservations(options, event) {
    if (!options || options.enabled === false) return [];
    try {
        const base = context(options);
        const timestamp = options.now?.() ?? Date.now();
        const facts = event.dispatch
            ? [{stage:'dispatch', check:'request', origin:'gateway', ...dispatchFact(event.dispatch)}]
            : validationFacts(event, options);
        const records = mergeRepairObservations(facts.map(fact => observation(base, fact, timestamp)));
        if (records.length && options.record) {
            try { Promise.resolve(options.record(JSON.parse(JSON.stringify(records)))).catch(() => {}); }
            catch { /* Optional telemetry must never change a validation decision. */ }
        }
        return records;
    } catch { return []; }
}
