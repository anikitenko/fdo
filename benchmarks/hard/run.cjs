'use strict';
const assert = require('node:assert/strict');
const { loadHost, digest } = require('../../tests/longitudinal/host.cjs');
const { withMemory } = require('./memory.cjs');
const { tasks, noise } = require('./fixtures.cjs');
const { grade, patch, publicBehavior, probe } = require('./grade.cjs');
const { arms, summary, cap } = require('./metrics.cjs');
const { bindingChoices, validateBindings } = require('../../src/utils/ai/gateway/structuredRepair.cjs');
const {
    analyzeBindings,
    instruction,
    uncertaintyInstruction,
} = require('../../src/utils/ai/gateway/bindingEvidence.cjs');
const { assessApplication } = require('../../src/utils/ai/gateway/knowledgeApplication.cjs');
const { searchCandidates } = require('../../src/utils/ai/gateway/candidateSearch.cjs');
const { classifyProposal } = require('../../src/utils/ai/gateway/proposalFailure.cjs');
const { offline, openrouter, codex } = require('./solvers.cjs');

function fingerprint(api) {
    const files = [
        './run.cjs',
        './memory.cjs',
        './metrics.cjs',
        './fixtures.cjs',
        './grade.cjs',
        './private/cases.cjs',
        './solvers.cjs',
        './stream.cjs',
        '../../src/utils/ai/gateway/completionPolicy.cjs',
        'openai',
        '../../src/utils/ai/gateway/proposalFailure.cjs',
        '../../src/utils/ai/gateway/transportDeadline.cjs',
        '../../src/utils/ai/gateway/structuredRepair.cjs',
        '../../src/utils/ai/gateway/bindingEvidence.cjs',
        '../../src/utils/ai/gateway/contractInference.cjs',
        '../../src/utils/ai/gateway/knowledgeApplication.cjs',
        '../../src/utils/ai/gateway/fieldRole.cjs',
        '../../src/utils/ai/gateway/semanticRepair.cjs',
        '../../src/utils/ai/gateway/candidateSearch.cjs',
        '../../src/utils/plugins/security/pluginAssistantIsolation.js',
        '../../src/utils/ai/codex/codexCli.js',
        '../../tests/longitudinal/host.cjs',
        '../../tests/longitudinal/adaptive/protocol.json',
        '../../tests/evaluation/openRouter.js',
        '../../src/utils/ai/providers/openRouterProvider.cjs',
        '../../src/utils/persistence/codingMemoryDatabase.cjs',
    ];
    const hashes = files.map((file) => digest(require('node:fs').readFileSync(require.resolve(file))));
    return digest(JSON.stringify([api.fingerprint, require('registry-typescript').version, ...hashes]));
}

const contract =
    'Repair dispatch by binding read(event) to one model field and replacing the deprecated call with a client operation on that value and log. The metadata encoder serializes the returned Meta object. Use strict TypeScript with exactOptionalPropertyTypes and noUncheckedIndexedAccess. Return one JSON object with exactly two string keys, operation and field. Choose one exact value per key from allowed, preserving case. Do not return arrays, source, or explanations.';
// Greedy separating set over public outputs and state only. Identical
// behavior leaves a tie. Neither input order nor a probe can pick a winner.
function separatingExamples(examples, names) {
    if (!examples) return [];
    const { inputs, operations, distinctions, before } = examples;
    const indices = operations.flatMap(({ name }, i) => (names.includes(name) ? [i] : []));
    let pairs = indices.flatMap((i, k) => indices.slice(k + 1).map((j) => [i, j]));
    const probes = [
        ...inputs.map((key, k) => ({ key, samples: operations.map((row) => row.samples[k]) })),
        ...distinctions,
    ];
    const targets = [];
    while (pairs.length) {
        let best,
            remaining = pairs;
        for (const probe of probes) {
            const ties = pairs.filter(
                ([i, j]) => JSON.stringify(probe.samples[i]) === JSON.stringify(probe.samples[j]),
            );
            if (ties.length < remaining.length) {
                best = probe;
                remaining = ties;
            }
        }
        if (!best) break;
        targets.push({
            key: best.key,
            before,
            observations: indices.map((i) => ({ operation: operations[i].name, ...best.samples[i] })),
        });
        pairs = remaining;
    }
    return targets;
}
function baseline(task) {
    const allowed = bindingChoices(task.files['client.ts'], task.files['model.ts'], 'Event');
    // Only the fixed public synthetic client can be executed here. The editor
    // models a closed set of projections without loading workspace code.
    let observe;
    const examples = publicBehavior(task, (sample) => {
        observe = sample;
    });
    const evidence = analyzeBindings(
        [task.files['model.ts'], task.files['client.ts']],
        task.issue,
        allowed,
        observe,
    );
    const guidance = evidence.hypotheses ? ' ' + uncertaintyInstruction : '';
    if (evidence.hypotheses?.operation) {
        evidence.observations = separatingExamples(examples, evidence.hypotheses.operation.choices);
    }
    return {
        issue: task.issue,
        files: { ...task.files },
        contract: contract + ' ' + instruction + guidance,
        allowed,
        ...evidence,
    };
}

async function trial(api, task, solver, maxRequestsPerTask, { arm = 'recovery', advice = [], application } = {}) {
    const limit = cap(maxRequestsPerTask);
    if (arm !== 'learning' || advice.length !== 1) application = undefined;
    const solve = solver.forTask?.(limit) ?? solver;
    const base = baseline(task),
        attempts = [],
        seen = new Set(),
        outcomes = [],
        submissions = [],
        attribution = [];
    let localEvaluations = 0,
        synthesized = 0,
        contrast,
        semanticRetries = 0;
    let incomplete = 0,
        calls = 0,
        feedback = '';
    const result = (status, edit) => ({
        first: status === 'pass' && calls === 1,
        success: status === 'pass',
        status,
        calls,
        edit,
        semanticRetries,
        ...(application && {
            application: assessApplication({
                expected: application.technique,
                observed: edit?.operation ?? submissions.at(-1)?.operation,
                passed: status === 'pass',
                failed: submissions.length > 0 && status !== 'pass',
            }),
        }),
        localEvaluations,
        synthesized,
        failures: attempts.map((a) => a.failure),
        submissions,
        attribution,
        incomplete,
        linked: base.links.length,
        uncertainAxes: Object.keys(base.hypotheses || {}),
        contrasted: base.counterfactual?.observations.length ?? 0,
        targeted: (base.observations?.length ?? 0) + (contrast?.targets.length ?? 0),
        digest: digest(JSON.stringify(base)),
    });
    const rejections = new Set();
    const available = task.ports.length * task.slots.length;
    while (calls < limit && seen.size < available) {
        if (solve.available?.() === false) return result('transport');
        calls++;
        let edit;
        const input = structuredClone({
            ...base,
            advice,
            ...(application && { application }),
            attempts,
            feedback,
            ...(contrast && { contrast }),
        });
        try {
            edit = await solve(input);
        } catch (error) {
            if (solver === offline) throw error;
            // A missing completion carries no behavioral evidence. Preserve the
            // exact pending turn. Charge the retry and stop on recurrence.
            attribution.push({
                call: calls,
                stage: 'transport',
                kind: error?.code === 'INCOMPLETE_COMPLETION' ? 'incomplete' : 'unavailable',
            });
            if (error?.code === 'INCOMPLETE_COMPLETION') {
                incomplete++;
                if (incomplete === 1 && arm !== 'context' && calls < limit) continue;
            }
            return result('transport');
        }
        const issue = edit == null ? { kind: 'format', keys: [] } : validateBindings(edit, base.allowed);
        if (issue) {
            const { kind: failure, key, hint, stop } = classifyProposal(issue, rejections, 'bindings');
            attribution.push({ call: calls, stage: 'proposal', kind: failure, keys: issue.keys });
            attempts.push({ failure, keys: issue.keys });
            if (arm === 'context' || calls === limit) return result(failure);
            if (stop) return result('stalled');
            rejections.add(key);
            // Preserve earlier behavioral evidence when the next reply cannot be graded.
            feedback = [feedback, hint].filter(Boolean).join('\n');
            continue;
        }
        assert.ok(patch(task, edit), 'Declared binding does not match the editable workspace');
        const key = edit.operation + '/' + edit.field;
        if (seen.has(key)) {
            attribution.push({ call: calls, stage: 'proposal', kind: 'repeated' });
            submissions.push({ call: calls, ...edit, status: 'repeated' });
            return result('repeated');
        }
        seen.add(key);
        const failure = grade(task, edit);
        // Log validated public names and coarse outcomes, including the
        // terminal failure. Never feed this record back to the solver.
        submissions.push({ call: calls, ...edit, status: failure });
        if (failure === 'pass') return result('pass', edit);
        attribution.push({
            call: calls,
            stage: failure.startsWith('TS') ? 'compiler' : 'verification',
            kind: failure,
        });
        if (arm === 'context' || calls === limit) return result(failure);
        // Reduced evidence only. Hidden values, names and assertions stay local.
        attempts.push({ ...edit, failure });
        const compiler = failure.startsWith('TS');
        // Grading returns only the first failed behavioral check. Switching
        // from a state failure to an output failure (or vice versa) does not
        // establish that a previously failing requirement now passes.
        if (!compiler && outcomes.some((outcome) => !outcome.startsWith('types-'))) return result('stalled');
        outcomes.push(compiler ? 'types-' + failure.slice(2) : failure);
        feedback = api.repairRetry({ outcomes, maxAttempts: limit, remainingCalls: limit - calls });
        if (!feedback) return result('stalled');
        if (!compiler) {
            // Project the remaining combinations from public declarations and
            // previous attempts only. A failed pair excludes neither axis alone.
            const remaining = base.allowed.operation
                .map((operation) => ({
                    operation,
                    fields: base.allowed.field.filter((field) => !seen.has(operation + '/' + field)),
                }))
                .filter((row) => row.fields.length);
            semanticRetries++;
            const event = Object.fromEntries(base.allowed.field.map((key, i) => [key, ['17', '-9', '31'][i]]));
            const before = ['31', 'held'];
            // The public grammar has two stages. Recompose both stages as
            // well as varying each in isolation. No comparison to private cases.
            const alternatives = remaining.flatMap(({ operation, fields }) =>
                fields.map((field) => ({ id: operation + '/' + field, operation, field })),
            );
            const search = await searchCandidates({
                alternatives,
                limit: available - seen.size,
                evaluate: ({ operation, field }) => probe(task, { operation, field }, event, before),
            });
            const neighbors = [],
                pipelines = [];
            for (const row of search.observations) {
                const single = row.operation === edit.operation || row.field === edit.field;
                (single ? neighbors : pipelines).push(row);
            }
            localEvaluations += neighbors.length;
            synthesized += pipelines.length;
            contrast = {
                remaining,
                examples: publicBehavior(task),
                dispatch: { event, before, alternatives: neighbors, pipelines },
            };
            if (base.counterfactual) {
                const observed = base.counterfactual.observations.find((row) => row.operation === edit.operation);
                if (observed) {
                    contrast.rejectedOperation = observed;
                    feedback +=
                        ' Reconsider the measured operation against the inferred relation. A field change cannot fix an incompatible output representation. Inference is tentative and must yield to explicit requirements.';
                }
            }
            const examples = contrast.examples;
            contrast.targets = separatingExamples(
                examples,
                remaining.map((row) => row.operation),
            );
            if (contrast.targets.length)
                feedback +=
                    ' Compare the separating observations in targets first. Hold the operation fixed when comparing field choices.';
            if (examples?.distinctions.length)
                feedback +=
                    ' Additional inputs separate previously indistinguishable operations. Read each sample in the same order as examples.operations.';
            feedback +=
                ' The examples show actual behavior on synthetic keys and fresh state, not expected answers. Dispatch traces repeat the same event twice per alternative with a fresh log per pair. The alternatives replace one stage. The pipelines replace both the reader and the operation. Trace each from its field description through its operation description and compare with the issue and any recalled requirements. Choose a different remaining pair.';
        }
    }
    return result('exhausted');
}

async function run({
    budgets = [1, 2, 3, 'unlimited'],
    gaps = [0, 3, 10],
    pairs = tasks.map((_, i) => i),
    solver = offline,
    observe = () => {},
} = {}) {
    for (const list of [budgets, gaps, pairs])
        assert.ok(list.length && new Set(list).size === list.length, 'Empty or duplicate configuration');
    budgets.forEach(cap);
    assert.ok(
        gaps.every((x) => Number.isInteger(x) && x >= 0 && x <= noise.length),
        'Invalid gap',
    );
    assert.ok(
        pairs.every((i) => Number.isInteger(i) && tasks[i]),
        'Invalid pair',
    );
    const api = await loadHost(),
        rows = [],
        setup = { tasks: 0, requests: 0, verified: 0 },
        stops = {},
        setupAttribution = [];
    let order = 0,
        setupEvaluations = 0,
        setupSynthesized = 0;
    for (const budget of budgets)
        for (const gap of gaps)
            for (const i of pairs) {
                const [train, probe] = tasks[i];
                const group = [budget, gap, i].join('/');
                const schedule = [train, ...Array.from({ length: gap }, (_, j) => noise[(i + j) % noise.length])];
                // Shared setup, once per group. A failed A remains in the denominator.
                // No B response enters the store. Clear it before any B is dispatched.
                const advice = await withMemory(api, async (memory) => {
                    assert.deepEqual(await memory.recall(probe), []);
                    for (const task of schedule) {
                        const r = await trial(api, task, solver, budget);
                        setup.tasks++;
                        if (r.attribution.length)
                            setupAttribution.push({ group, index: setup.tasks, events: r.attribution });
                        setupEvaluations += r.localEvaluations;
                        setupSynthesized += r.synthesized;
                        setup.requests += r.calls;
                        setup.verified += Number(r.success);
                        if (!r.success) stops[r.status] = (stops[r.status] || 0) + 1;
                        await memory.learn(task, r);
                    }
                    const learning = await memory.recall(probe);
                    await memory.clear();
                    const forgotten = await memory.recall(probe);
                    assert.deepEqual(forgotten, []);
                    return { learning, forgotten };
                });
                const rotation = order++ % arms.length;
                for (const arm of [...arms.slice(rotation), ...arms.slice(0, rotation)]) {
                    const notes = advice[arm] || [];
                    const { edit, ...r } = await trial(api, probe, solver, budget, { arm, advice: notes });
                    const row = {
                        ...r,
                        arm,
                        group,
                        gap,
                        budget,
                        category: probe.category,
                        advised: notes.length > 0,
                    };
                    observe(row);
                    rows.push(row);
                }
            }
    const totalRequests = setup.requests + rows.reduce((total, r) => total + r.calls, 0);
    return {
        version: 11,
        setupSynthesized,
        synthesized: setupSynthesized + rows.reduce((n, r) => n + r.synthesized, 0),
        setupEvaluations,
        localEvaluations: setupEvaluations + rows.reduce((n, r) => n + r.localEvaluations, 0),
        fingerprint: fingerprint(api),
        config: { budgets, gaps, pairs },
        route: solver === offline ? 'offline' : solver.route || 'custom',
        dispatches: solver.dispatches,
        setup,
        setupStops: stops,
        setupAttribution,
        totalRequests,
        metrics: summary(rows),
        rows,
    };
}

function parse(args) {
    const opts = {};
    for (const arg of args) {
        const [key, list, ...rest] = arg.split('=');
        if (rest.length || !list || !['--gaps', '--pairs', '--maxRequestsPerTask'].includes(key))
            throw Error('Unexpected option');
        opts[key === '--maxRequestsPerTask' ? 'budgets' : key.slice(2)] = list
            .split(',')
            .map((s) => (s === 'unlimited' ? s : /^\d+$/.test(s) ? Number(s) : NaN));
    }
    return opts;
}
async function main(args) {
    const live = ['--openrouter', '--codex'].includes(args[0]) && args[0];
    if (live) args.shift();
    const options = parse(args);
    if (live) {
        // Live use is deliberately explicit. No accidental full factorial run.
        if (!options.budgets || !options.gaps || !options.pairs)
            throw Error('Provide explicit caps, gaps and pairs');
        options.solver = live === '--codex' ? await codex() : await openrouter();
    }
    const report = await run(options);
    console.log(JSON.stringify(report, null, 2));
    if (
        report.route !== 'offline' &&
        (report.setup.verified !== report.setup.tasks ||
            !report.rows.some((r) => r.arm === 'learning' && r.success && r.advised))
    )
        process.exitCode = 1;
}
module.exports = { fingerprint, separatingExamples, trial, run, parse, baseline };
if (require.main === module)
    main(process.argv.slice(2)).catch((error) => {
        console.error(
            process.argv.some((arg) => ['--openrouter', '--codex'].includes(arg))
                ? 'Live setup failed. Check explicit options and benchmark access.'
                : error,
        );
        process.exitCode = 1;
    });
