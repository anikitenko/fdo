import {testExecutionFingerprint} from '../../../components/editor/utils/aiTestRepairProgress';
import {proposalRevision} from './coreTasks';
import {appendRepairAttempt, approvedMigration, measuredTests, revisionOf} from './repairHistory';
import {isGeneratedTestFile} from '../../plugins/validation/generatedWorkspaceTestDiagnostics';

// Only the host owns the checkpoint. Neither the renderer nor the provider
// supplies a verdict. This module has no dependency on Apply or issue writes.
const cleanFiles = files => files.map(({path, content}) => ({path, content}));
const unavailable = observation => ['unavailable','cancelled','stale','skipped'].includes(observation.outcome)
    || observation.reason === 'missing-evidence';
const zero = {retained:0, fixed:0, broken:0, remaining:0};
const summary = ({staged, destination, dispatch, ...publicState}) => publicState;

function difference(baseline, current) {
    const before = new Map(baseline);
    const counts = {...zero};
    for (const [key, passed] of current || []) {
        if (!passed) counts.remaining++;
        if (!before.has(key)) continue;
        if (before.get(key)) counts[passed ? 'retained' : 'broken']++;
        else if (passed) counts.fixed++;
    }
    return counts;
}

// Use only host-enumerated stages, compiler locations and measured numbers.
// Do not include arbitrary diagnostics, stack traces, test names or model prose.
export function recoveryFacts(flow, observations) {
    const failure = observations.filter(row => row.outcome === 'failed').flatMap(row => {
        if (row.diagnostic) {
            const {code, line, column} = row.diagnostic;
            return ['TS' + code + (line ? ' at ' + line + ':' + (column || 1) : '')];
        }
        const pair = row.comparison;
        if (pair?.actual.type === 'number' && pair.expected.type === 'number') {
            return ['Expected ' + pair.expected.value + ', observed ' + pair.actual.value];
        }
        return [row.stage + ' failed'];
    });
    return [
        'Local verification data for attempt ' + flow.round + '. Preserve the approved scope, tests and passing behavior.',
        flow.fixed + ' fixed, ' + flow.broken + ' newly failing, ' + flow.remaining + ' still failing.',
        ...new Set(failure),
    ].join('\n').slice(0, 2048);
}

export async function runRepairFlow({task, workspace, destination, assertActive, authorize,
    reproduce, propose, validate, canRecover, publish = () => {}, receipt = () => undefined}) {
    const saved = task.record.repair;
    let flow = saved.flow || {round:0, destination, baseline:'pending', gates:[], ...zero};
    const transition = (phase, patch = {}, repair = {}) => {
        const transition = revisionOf([task.record.id, task.record.sequence + 1, phase]);
        flow = {...flow, phase, transition, reason:undefined, ...patch};
        task.save({...repair, flow});
        publish(summary(flow));
    };
    const guard = async action => {
        assertActive();
        if (!await authorize(action)) throw Object.assign(new Error('Repair inputs or permissions changed. Review the task again.'), {pause:true});
        assertActive();
    };
    const finish = () => ({files:task.record.repair.completed, report:summary(flow)});
    const hasTests = workspace.some(file => isGeneratedTestFile(file.path));
    if (flow.destination !== destination) throw new Error('The approved destination changed. Review a fresh repair.');
    if (saved.flow && !flow.staged && !saved.pending.length && saved.completed.length) {
        await guard('read');
        // Recovery may have been interrupted after recording the earlier
        // candidate. Never turn reopening Review into a new provider request.
        if (flow.phase === 'recover') transition('paused', {reason:'interrupted'});
        return finish();
    }
    try {
        if (flow.baseline === 'pending') {
            transition('reproduce');
            await guard('read');
            let baselineChecks = saved.baselineChecks;
            if (hasTests && !baselineChecks) {
                await guard('checks');
                let result;
                try { result = await reproduce(cleanFiles(workspace)); }
                catch { /* No reliable baseline. Leave the pending scope intact. */ }
                assertActive();
                if (result?.results && !result.runnerUnavailable && !result.skipped) {
                    baselineChecks = measuredTests(workspace, result.results);
                }
                if (!baselineChecks) {
                    throw Object.assign(new Error('Baseline tests unavailable. Restore the test environment and resume.'), {unavailable:true});
                }
            }
            const baseline = !baselineChecks ? 'unavailable' : baselineChecks.some(([,pass]) => !pass) ? 'failing' : 'passing';
            flow = {...flow, baseline};
            task.save({baselineChecks:baselineChecks || undefined, flow});
        }
        let feedback;
        while (true) {
            let files = flow.staged;
            if (!files) {
                await guard(feedback ? 'retry' : 'draftFiles');
                const round = flow.round + 1;
                const dispatch = revisionOf([task.record.id, round, task.record.sequence]);
                if (feedback) {
                    flow = {...flow, dispatch, round};
                    task.save({flow});
                } else transition('propose', {dispatch, round});
                const base = new Map(workspace.map(file => [file.path, file]));
                for (const file of task.record.repair.history?.best?.files || []) base.set(file.path, file);
                files = cleanFiles(await propose({workspace:cleanFiles([...base.values()]), feedback, dispatch, guard}));
                assertActive();
                await guard('read');
                const scope = task.record.repair.paths;
                if (files.length !== scope.length || new Set(files.map(file => file.path)).size !== scope.length ||
                    files.some(file => !scope.includes(file.path))) {
                    transition('blocked', {reason:'scope'});
                    throw new Error('The proposed scope changed. Review the approved files.');
                }
                // A crash here resumes validation of these exact bytes.
                transition('validate', {staged:files}, {pending:[], receipt:receipt()});
            } else transition('validate');
            await guard('checks');
            const result = await validate(cleanFiles(files), guard, flow.dispatch);
            await guard('read');
            const state = task.record.repair;
            const requirements = {requiredInteractionPaths:state.interactionPaths, requiredTestRuns:[]};
            const candidate = proposalRevision(files, requirements);
            const history = appendRepairAttempt(task.record, workspace, {
                proposal:files, requirements, dispatchId:flow.dispatch, results:result.results,
                observations:result.observations, receipt:state.receipt,
            }, candidate, state.baselineChecks);
            const attempt = history.attempts.at(-1);
            const gates = result.checks.map(({id, status}) => [id, status]);
            const measurements = {
                ...difference(state.baselineChecks, attempt.executed), gates, rolledBack:false,
                measured:Boolean(attempt.executed), suite:testExecutionFingerprint(result.results) || undefined,
            };
            const missing = !result.observations.length || result.observations.some(unavailable) || (hasTests && !attempt.executed && !result.errors.length);
            const changedTest = files.some(file => isGeneratedTestFile(file.path) &&
                file.content !== workspace.find(before => before.path === file.path)?.content);
            const guide = files.find(file => file.path === '/SKILL.md');
            const migrated = guide && approvedMigration(state, workspace, files);
            const changedGuide = guide && !migrated && guide.content !== workspace.find(file => file.path === guide.path)?.content;
            const comparable = !hasTests || ['unchanged','improved'].includes(attempt.verdict);
            const ready = !missing && !changedGuide && !changedTest && !result.errors.length && comparable &&
                !gates.some(([,status]) => status === 'failed') &&
                ['source','contracts','publishing','types','build', ...(hasTests ? ['tests'] : [])]
                    .every(id => gates.some(([name,status]) => name === id && status === 'passed'));
            const retained = history.best?.files || (history.reference && state.completed.length ? state.completed : files);
            measurements.rolledBack = !ready && proposalRevision(retained, requirements) !== candidate;
            const repair = {history, completed:ready ? files : retained, pending:[]};
            if (ready) {
                transition('ready', {...measurements, staged:undefined}, repair);
                return finish();
            }
            const restricted = state.questions.length || changedTest || state.paths.some(path =>
                isGeneratedTestFile(path) || path === '/package.json' || (path === '/SKILL.md' && !migrated));
            // A new failure after a compiler fix is useful evidence, even if
            // the first executable draft regressed. Repeated failures or
            // losing a verified improvement must never spend another retry.
            const previous = state.history?.attempts || [];
            const stalled = attempt.recurrence > 1 || (previous.length > 0 && attempt.verdict !== 'improved' &&
                (state.history.best || !attempt.failures.some(key => !previous.some(row => row.failures.includes(key)))));
            let reason;
            if (missing) reason = 'unavailable';
            else if (restricted) reason = 'scope';
            else if (stalled) reason = 'repeat';
            else reason = saved.flow?.staged ? 'checks' : canRecover();
            if (reason) {
                transition(reason === 'checks' || reason === 'repeat' ? 'blocked' : 'paused',
                    {...measurements, staged:undefined, reason}, repair);
                return finish();
            }
            // Save the measured result before asking for the next step. A
            // transport retry stays inside propose() and cannot count as progress.
            transition('recover', {...measurements, staged:undefined}, repair);
            feedback = recoveryFacts(flow, result.observations);
        }
    } catch (error) {
        let stopped = false;
        try { assertActive(); } catch { stopped = true; }
        if (stopped) transition('stopped', {reason:'cancelled'});
        else if (error.code === 'AI_RECOVERY_LIMIT') transition('paused', {reason:'budget'});
        else if (error.unavailable) transition('paused', {reason:'unavailable'});
        else if (task.record.repair.questions.length) transition('paused', {reason:'question'});
        else if (error.pause) transition('paused', {reason:'stale'});
        else if (flow.phase !== 'blocked') transition('failed', {reason:'interrupted'});
        throw error;
    }
}
