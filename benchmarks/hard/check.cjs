const test = require('node:test');
const assert = require('node:assert/strict');
const { tasks, noise } = require('./fixtures.cjs');
const { grade, patch } = require('./grade.cjs');
const { baseline, trial, run, parse } = require('./run.cjs');
const { arms, cap, summary } = require('./metrics.cjs');
const { offline } = require('./solvers.cjs');
const { loadHost } = require('../../tests/longitudinal/host.cjs');

test('the runner never loads the answer module', async () => {
    await run({ pairs: [0], gaps: [0], budgets: [1] });
    assert.equal(require.cache[require.resolve('./private/references.cjs')], undefined);
    assert.equal(tasks.length, 12);
    assert.equal(new Set(tasks.map(([a]) => a.category)).size, 4);
    for (const [a, b] of tasks) {
        assert.equal(a.topic, b.topic);
        assert.notEqual(a.name, b.name);
        assert.notEqual(a.issue, b.issue);
        for (const doc of [...a.slots, ...a.ports])
            assert.ok(![...b.slots, ...b.ports].some((x) => x.description === doc.description));
        assert.equal(
            a.slots.some((x) => b.slots.some((y) => x.name === y.name)),
            false,
        );
        assert.equal(
            a.ports.some((x) => b.ports.some((y) => x.name === y.name)),
            false,
        );
    }
});

for (const task of [...tasks.flat(), ...noise])
    test(task.name + ' has exactly one valid wiring and a reproducible starting failure', () => {
        const { reference } = require('./private/references.cjs');
        const before = JSON.stringify(task.files);
        const failure = grade(task, undefined, { fresh: true });
        assert.notEqual(failure, 'pass');
        assert.equal(grade(task, undefined, { fresh: true }), failure);
        if (task.category === 'toolchain') assert.match(failure, /^TS/);
        const expected = reference(task);
        const patched = patch(task, expected);
        assert.deepEqual(
            Object.keys(patched)
                .filter((k) => patched[k] !== task.files[k])
                .sort(),
            [task.name + 'Adapter.ts', task.name + '.ts'].sort(),
        );
        assert.equal(grade(task, expected, { fresh: true }), 'pass');
        assert.equal(grade(task, expected, { fresh: true }), 'pass');
        const valid = [];
        for (const { name: operation } of task.ports)
            for (const { name: field } of task.slots)
                if (grade(task, { operation, field }) === 'pass') valid.push({ operation, field });
        assert.deepEqual(valid, [expected]);
        assert.equal(JSON.stringify(task.files), before);
        assert.equal(patch(task, { ...expected, extra: 'write' }), null);
        assert.equal(patch(task, { ...expected, field: 'constructor;throw new Error()' }), null);
    });

test('only shared source and prompt cross the first dispatch, with isolated recall and verified deletion', async () => {
    const inputs = [];
    const solver = async (input) => {
        inputs.push(structuredClone(input));
        const answer = offline(input);
        input.files['model.ts'] = 'poison';
        return answer;
    };
    const config = { pairs: [0, 1], budgets: [1], gaps: [0, 3, 10], solver };
    const report = await run(config);
    assert.equal(report.setup.tasks, 32);
    assert.equal(report.rows.length, 24);
    assert.equal(report.totalRequests, 56);
    for (const [, probe] of tasks.slice(0, 2)) {
        const seen = inputs.filter((x) => x.issue === probe.issue);
        assert.equal(seen.length, 12);
        for (const item of seen) {
            assert.deepEqual(item, { ...baseline(probe), advice: item.advice, feedback: '', attempts: [] });
            assert.doesNotMatch(JSON.stringify(item.advice), /\.ts|base_|next_|return |Widget|probe|expected/);
        }
        assert.equal(seen.filter((x) => x.advice.length).length, 3);
    }
    for (const r of report.rows) assert.equal(r.advised, r.arm === 'learning');
    assert.deepEqual((await run(config)).rows, report.rows);
});

test('a gap contains distinct unrelated work and only the matching decision reaches B', async () => {
    const sequence = [];
    await run({
        budgets: [1],
        gaps: [10],
        solver: (input) => {
            sequence.push(input);
            return offline(input);
        },
    });
    for (const [train, probe] of tasks) {
        const [a, ...remaining] = sequence.splice(0, 15);
        assert.equal(a.issue, train.issue);
        const distractors = remaining.splice(0, 10);
        assert.deepEqual(new Set(distractors.map((x) => x.issue)), new Set(noise.map((x) => x.issue)));
        assert.ok([a, ...distractors].every((input) => !input.advice.length));
        assert.ok(remaining.every((input) => input.issue === probe.issue));
        const chosen = offline(a);
        const port = train.ports.find((x) => x.name === chosen.operation);
        const field = train.slots.find((x) => x.name === chosen.field);
        assert.deepEqual(
            remaining.flatMap((input) => input.advice),
            [port.description + ' using ' + field.description],
        );
    }
    assert.equal(sequence.length, 0);
});

test('unsolved training cannot manufacture a lesson or suppress a matched probe', async () => {
    const [a] = tasks[0];
    const r = await run({
        gaps: [0],
        budgets: [1],
        pairs: [0],
        solver: (x) => (x.issue === a.issue ? null : offline(x)),
    });
    assert.equal(r.setup.verified, 0);
    assert.equal(r.rows.length, 4);
    assert.ok(r.rows.every((row) => !row.advised));
});

test('the cap charges dispatch, stops repeat edits and preserves first-attempt accounting', async () => {
    const api = await loadHost();
    const task = tasks[0][0],
        good = offline({ ...baseline(task), advice: [], attempts: [] });
    const wrong = { ...good, field: 'base_job' };
    const solve = ({ attempts }) => (attempts.length ? good : wrong);
    for (const n of [1, 2, 3, 'unlimited']) {
        const r = await trial(api, task, solve, n);
        assert.equal(r.first, false);
        assert.equal(r.success, n !== 1);
        assert.equal(r.calls, n === 1 ? 1 : 2);
    }
    const malformedThenWrong = ({ attempts }) => [null, wrong, good][attempts.length];
    for (const n of [2, 3, 'unlimited']) {
        const r = await trial(api, task, malformedThenWrong, n);
        assert.equal(r.success, n !== 2);
        assert.equal(r.calls, n === 2 ? 2 : 3);
    }
    assert.equal((await trial(api, task, solve, 3, { arm: 'context' })).calls, 1);
    assert.equal((await trial(api, task, () => wrong, 'unlimited')).status, 'repeated');
    assert.equal(
        (
            await trial(
                api,
                task,
                () => {
                    throw Error('secret');
                },
                3,
            )
        ).calls,
        1,
    );
    for (const bad of [NaN, -1, 1.5, 0, '2', '0', Infinity]) assert.throws(() => cap(bad));
    assert.deepEqual(parse(['--maxRequestsPerTask=1,2,3,unlimited']), { budgets: [1, 2, 3, 'unlimited'] });
    await assert.rejects(run({ gaps: [11] }));
});

test('paired metrics reject missing, duplicated, mismatched or over-budget observations', () => {
    const rows = arms.map((arm) => ({
        arm,
        group: '1',
        category: 'api',
        gap: 3,
        budget: 2,
        calls: arm === 'recovery' ? 2 : 1,
        digest: 'same',
        first: arm === 'learning',
        success: arm === 'learning' || arm === 'recovery',
    }));
    const stats = summary(rows)[2];
    assert.equal(stats.vsRecovery.passAt1, 1);
    assert.equal(stats.vsRecovery.finalSuccessAtN, 0);
    assert.equal(stats.vsRecovery.meanRequests, -1);
    assert.equal(stats.vsForgotten.wins, 1);
    assert.equal(stats.byGap[3].totals.recovery.totalRequests, 2);
    assert.equal(stats.byCategory.api.n, 1);
    assert.throws(() => summary([{ ...rows[0], success: true }, ...rows.slice(1)]));
    assert.throws(() => summary(rows.slice(1)));
    assert.throws(() => summary([...rows, rows[0]]));
    assert.throws(() => summary([{ ...rows[0], digest: 'different' }, ...rows.slice(1)]));
    assert.throws(() => summary([{ ...rows[0], calls: 3 }, ...rows.slice(1)]));
});

test('declaration choices include all public alternatives without leaking a target or rejected identifier', async () => {
    const api = await loadHost();
    const task = tasks[0][0];
    const input = baseline(task);
    assert.deepEqual(input.allowed, {
        operation: task.ports.map((p) => p.name).sort(),
        field: task.slots.map((f) => f.name).sort(),
    });
    const answer = offline({ ...input, attempts: [], advice: [] });
    const replies = [null, { field: 'bad' }, { ...answer, operation: 'untrusted_guess' }, answer];
    const calls = [];
    const r = await trial(
        api,
        task,
        (request) => {
            calls.push(request);
            return replies.shift();
        },
        4,
    );
    assert.deepEqual(r.failures, ['format', 'shape', 'identifier']);
    assert.equal(r.calls, 4);
    assert.ok(r.success && !r.first);
    assert.match(calls[3].feedback, /Undeclared identifier for operation/);
    assert.doesNotMatch(JSON.stringify(calls), /untrusted_guess/);
    for (const call of calls) assert.deepEqual(call.allowed, input.allowed);
    const repeat = await trial(api, task, () => ({ ...answer, field: 'unknown' }), 'unlimited');
    assert.equal(repeat.status, 'stalled');
    assert.equal(repeat.calls, 2);
});

test('a declared but incorrect binding still needs independent behavioral verification', async () => {
    const api = await loadHost();
    const task = tasks[0][0];
    const wrong = { operation: 'Importer_robot', field: 'base_actor' };
    const r = await trial(api, task, () => wrong, 1);
    assert.equal(r.status, 'output contract');
    assert.equal(r.success, false);
});

test('a semantic retry contrasts public operations without ranking or scoring hidden alternatives', async () => {
    const api = await loadHost();
    const task = tasks[0][0];
    const calls = [];
    const r = await trial(
        api,
        task,
        (input) => {
            calls.push(input);
            return { operation: input.contrast ? 'Importer_delegate' : 'Importer_robot', field: 'base_actor' };
        },
        2,
    );
    assert.equal(r.success, true);
    assert.equal(r.calls, 2);
    assert.equal(r.semanticRetries, 1);
    assert.ok(!calls[0].contrast);
    const { feedback, contrast } = calls[1];
    assert.match(feedback, /Trace the chosen input/);
    assert.deepEqual(
        contrast.examples.operations.map((x) => x.name),
        calls[0].allowed.operation,
    );
    assert.deepEqual(contrast.examples.inputs, ['17', 'MiX ed/002']);
    assert.equal(contrast.remaining.flatMap((x) => x.fields).length, 8);
    assert.ok(!contrast.remaining.find((x) => x.operation === 'Importer_robot').fields.includes('base_actor'));
    assert.doesNotMatch(JSON.stringify(contrast), /blue|sentinel|expected|verified|reference/);
});

test('synthetic probes are deterministic across surfaces and cannot mutate state or the grader', () => {
    const { publicBehavior } = require('./grade.cjs');
    for (const t of tasks.flat()) {
        const before = JSON.stringify(t);
        const evidence = publicBehavior(t);
        assert.deepEqual(evidence, publicBehavior(t));
        assert.deepEqual(
            evidence.operations.map((row) => row.name),
            baseline(t).allowed.operation,
        );
        assert.equal(JSON.stringify(t), before);
    }
});

test('a state failure gets state-specific guidance and repeated outcomes stop even with budget', async () => {
    const api = await loadHost();
    const calls = [];
    const result = await trial(
        api,
        tasks[3][0],
        (input) => {
            calls.push(input);
            return { operation: 'Receiver_append', field: calls.length === 1 ? 'base_event' : 'base_request' };
        },
        'unlimited',
    );
    assert.equal(result.status, 'stalled');
    assert.equal(result.calls, 2);
    assert.match(calls[1].feedback, /state before and after/);
});

test('changing the first behavioral failure alone does not prove progress', async () => {
    const api = await loadHost();
    const task = tasks[5][1];
    const initial = await trial(api, task, offline, 'unlimited');
    assert.equal(initial.calls, 2);
    assert.equal(initial.semanticRetries, 1);
    assert.deepEqual(initial.failures, ['output contract', 'state invariant']);
    assert.equal(initial.status, 'stalled');
});

test('public search varies one binding, resets each replay and never turns a probe into a submission', async () => {
    const api = await loadHost();
    const task = tasks[3][0];
    const submitted = { operation: 'Receiver_append', field: 'base_event' };
    const retry = [];
    const solve = input => { retry.push(input); return submitted; };
    const capped = await trial(api, task, solve, 1);
    assert.equal(capped.localEvaluations, 0);
    const result = await trial(api, task, solve, 2);
    assert.equal(result.status, 'repeated');
    assert.equal(result.localEvaluations, 4);
    assert.equal(result.calls, 2);
    const { event, before, alternatives } = retry[2].contrast.dispatch;
    assert.deepEqual(before, ['31', 'held']);
    assert.equal(alternatives.length, 4);
    for (const row of alternatives) {
        assert.notEqual(row.operation === submitted.operation, row.field === submitted.field);
        assert.equal(row.replay.length, 2);
        if (row.operation === submitted.operation) {
            assert.deepEqual(row.replay[1].after, [...before, event[row.field], event[row.field]]);
        }
    }
    assert.equal((await trial(api, task, solve, 2, {arm:'context'})).localEvaluations, 0);
});

test('whole pipelines change both bindings, keep the prompt blind and never count as submitted solutions', async () => {
    const api = await loadHost();
    const task = tasks[0][0];
    const calls = [];
    const solve = input => {
        calls.push(input);
        return {operation:'Importer_robot',field:'base_job'};
    };
    assert.equal((await trial(api,task,solve,1)).synthesized,0);
    assert.equal((await trial(api,task,solve,2,{arm:'context'})).synthesized,0);
    const result = await trial(api,task,solve,2);
    assert.equal(result.status,'repeated');
    assert.equal(result.synthesized,4);
    assert.equal(result.calls,2);
    assert.deepEqual(calls[0],calls[2]);
    const {pipelines,alternatives} = calls[3].contrast.dispatch;
    assert.ok(pipelines.every(row=>row.operation!=='Importer_robot' && row.field!=='base_job'));
    assert.equal(new Set([...alternatives,...pipelines].map(row=>row.operation+'/'+row.field)).size,8);
    assert.ok(pipelines.some(row=>row.operation==='Importer_delegate' && row.field==='base_actor'));
    assert.doesNotMatch(JSON.stringify(pipelines),/expected|oracle|verified|reference/);
});

test('links follow public declarations under renaming, reordering and contradictory evidence', () => {
    const { bindingEvidence } = require('../../src/utils/ai/gateway/bindingEvidence.cjs');
    const client = `/** render active subscription */ export function a(k:string) {}
        /** write dormant record */ export function b(k:string) {}`;
    const model = `export interface Entry {
        /** subscription from invoice */ id:string;
        /** local record */ key:string;
    }`;
    const goal = 'Invoice goes missing';
    const evidence = bindingEvidence([client, model], goal);
    assert.deepEqual(evidence, [{ operation: 'a', field: 'id', sharedTerms: 1, issueTerms: 1 }]);
    assert.deepEqual(bindingEvidence([model, client], goal), evidence);
    assert.deepEqual(bindingEvidence([model.replace('id:', 'other:'), client.replace('a(', 'view(')], goal), [
        { ...evidence[0], operation: 'view', field: 'other' },
    ]);
    assert.deepEqual(bindingEvidence([model, client], 'Dormant record needs a write'), [
        { operation: 'b', field: 'key', sharedTerms: 1, issueTerms: 3 },
    ]);
    for (const variant of [model.replace('local record', 'subscription record'), model + model, 'broken {{']) {
        assert.deepEqual(bindingEvidence([variant, client], goal), []);
    }
    assert.deepEqual(bindingEvidence([model, client], 'unrelated'), []);
    assert.deepEqual(bindingEvidence([model, client], 'write dormant invoice'), []);
    assert.doesNotMatch(JSON.stringify(evidence), /invoice|subscription/i);
});

test('the public input is independent of private indices and linked suggestions do not grant credit', async () => {
    const api = await loadHost();
    const task = tasks[0][1];
    const view = baseline(task);
    assert.deepEqual(view, baseline({ issue: task.issue, files: task.files }));
    const changed = {
        ...task,
        files: {
            ...task.files,
            'model.ts': task.files['model.ts']
                .replace('account that initiated the session', 'unused')
                .replace('owner of the billing plan', 'account that initiated the session'),
        },
    };
    const [link] = baseline(changed).links;
    assert.ok(link && link.field !== view.links[0].field);
    const result = await trial(api, changed, () => ({ operation: link.operation, field: link.field }), 1);
    assert.equal(result.success, false);
    assert.equal(result.submissions[0].status, 'output contract');
});

test('new public probes split tied behavior and disclose no desired output', () => {
    const { publicBehavior } = require('./grade.cjs');
    let separated = 0;
    for (const [, task] of tasks) {
        const { operations, distinctions } = publicBehavior(task);
        const signatures = operations.map((row) => JSON.stringify(row.samples));
        for (const { key, samples } of distinctions) {
            assert.equal(typeof key, 'string');
            assert.equal(samples.length, operations.length);
            const count = new Set(signatures).size;
            samples.forEach((sample, i) => {
                signatures[i] += '\n' + JSON.stringify(sample);
            });
            assert.ok(new Set(signatures).size > count);
            separated++;
        }
        assert.doesNotMatch(JSON.stringify(distinctions), /expected|oracle|private|verified/);
    }
    assert.ok(separated > 0);
});

test('missing completions spend budget, preserve the pending turn and stop on recurrence', async () => {
    const api = await loadHost(),
        task = tasks[0][0];
    const unavailable = () => {
        throw Object.assign(Error('private transport details'), { code: 'INCOMPLETE_COMPLETION' });
    };
    const calls = [];
    const recovered = await trial(
        api,
        task,
        (input) => {
            calls.push(input);
            return calls.length === 1 ? unavailable() : offline(input);
        },
        2,
    );
    assert.deepEqual(calls[1], calls[0]);
    assert.equal(recovered.success, true);
    assert.equal(recovered.first, false);
    assert.equal(recovered.incomplete, 1);
    assert.equal(recovered.submissions[0].call, 2);
    assert.doesNotMatch(JSON.stringify(recovered), /private transport/);
    assert.equal((await trial(api, task, unavailable, 'unlimited')).calls, 2);
    assert.equal((await trial(api, task, unavailable, 1)).calls, 1);
    assert.equal((await trial(api, task, unavailable, 2, { arm: 'context' })).calls, 1);
    assert.equal(
        (
            await trial(
                api,
                task,
                () => {
                    throw Error('denied');
                },
                2,
            )
        ).calls,
        1,
    );
});

test('report keeps final submitted choices but never raw invalid identifiers or answer material', async () => {
    const api = await loadHost(),
        task = tasks[0][0];
    const bad = { field: 'base_job', operation: 'Importer_robot' };
    const rejected = await trial(api, task, () => bad, 1);
    assert.deepEqual(rejected.submissions, [{ call: 1, ...bad, status: 'output contract' }]);
    const invalid = await trial(api, task, () => ({ ...bad, field: 'private_input' }), 1);
    assert.deepEqual(invalid.submissions, []);
    assert.doesNotMatch(JSON.stringify(invalid), /private_input/);
});

test('separating samples discriminate outputs and state, never choose between tied explanations', () => {
    const { separatingExamples } = require('./run.cjs');
    const sample = (after) => ({ returned: 'ok', after: [after] });
    const examples = {
        before: [],
        inputs: ['shared', 'different'],
        operations: ['a', 'b', 'c'].map((name) => ({
            name,
            samples: [sample(0), sample(name === 'a' ? 1 : 2)],
        })),
        distinctions: [{ key: 'extra', samples: [sample(0), sample(0), sample(0)] }],
    };
    assert.deepEqual(separatingExamples(examples, ['b', 'c']), []);
    const targets = separatingExamples(examples, ['a', 'b', 'c']);
    assert.deepEqual(
        targets.map((x) => x.key),
        ['different'],
    );
    assert.deepEqual(
        targets[0].observations.map((x) => x.operation),
        ['a', 'b', 'c'],
    );
    assert.deepEqual(
        targets[0].observations.map((x) => x.after),
        [[1], [2], [2]],
    );
});

test('ambiguous public observations are identical across arms and independent of the private wiring', async () => {
    const api = await loadHost();
    const task = tasks[6][1];
    const publicView = baseline({ files: task.files, issue: task.issue });
    assert.deepEqual(publicView, baseline(task));
    assert.ok(publicView.hypotheses.operation.choices.length > 1 && publicView.observations.length);
    const inputs = [];
    for (const arm of arms)
        await trial(
            api,
            task,
            (input) => {
                inputs.push(input);
                return null;
            },
            1,
            { arm },
        );
    for (const input of inputs) assert.deepEqual(input, inputs[0]);
    assert.doesNotMatch(JSON.stringify(publicView.observations), /expected|oracle|verified|reference/);
});

test('live deadlines are isolated by task and incomplete sends keep one accounted dispatch each', async () => {
    const { liveSolver } = require('./solvers.cjs');
    const api = await loadHost();
    const requests = [];
    const solver = liveSolver('fixture', (input, record, signal) => {
        assert.equal(signal.aborted, false);
        requests.push(input);
        if (requests.length === 1) throw Object.assign(Error('lost'), { code: 'INCOMPLETE_COMPLETION' });
        return offline(input);
    });
    const task = tasks[0][0];
    assert.equal((await trial(api, task, solver, 2)).calls, 2);
    assert.equal((await trial(api, task, solver, 2)).calls, 1);
    assert.equal(solver.dispatches.length, 3);
    const [a, b, c] = solver.dispatches;
    assert.equal(a.deadlineMs, c.deadlineMs);
    assert.ok(b.deadlineMs > a.deadlineMs);
    assert.deepEqual(requests[0], requests[1]);
    assert.doesNotMatch(JSON.stringify(requests), /deadlineMs|observedMs|elapsedMs/);
});

test('rejected envelopes preserve behavioral evidence and never enter the graded history', async () => {
    const api = await loadHost(), task = tasks[0][0];
    const good = offline({...baseline(task), attempts:[], advice:[]});
    const calls = [];
    const result = await trial(api,task,input=>{
        calls.push(input);
        return [{...good,field:'base_job'},{...good,operation:'private_input'},good][calls.length-1];
    },3);
    assert.equal(result.success,true);
    assert.deepEqual(result.submissions.map(s=>s.call),[1,3]);
    assert.deepEqual(result.attribution.map(x=>x.stage),['verification','proposal']);
    assert.equal(result.attribution[1].kind,'identifier');
    assert.ok(calls[2].feedback.includes(calls[1].feedback));
    assert.deepEqual(calls[2].contrast,calls[1].contrast);
    assert.doesNotMatch(JSON.stringify({calls,result}),/private_input/);
});

test('semantic profiles depend on the public implementation, independent of private grades or task identity', () => {
    const { files, issue } = tasks[6][1];
    const view = baseline({files, issue}).counterfactual;
    assert.deepEqual(view.observations.map(o=>o.representation), ['UTC day','civil day','full timestamp']);
    const changed = {...files, 'client.ts':files['client.ts'].replace('return key.slice(0,10);','return key;')};
    const after = baseline({files:changed, issue}).counterfactual;
    assert.equal(after.observations[1].representation,'full timestamp');
    assert.doesNotMatch(JSON.stringify(view), /blue|sentinel|expected|verified|reference|2032/);
    assert.equal(baseline({files, issue:'Format a label'}).counterfactual, undefined);
});

test('state counterfactuals isolate repetition, distinct events, sign and preserved state on fresh logs', () => {
    const evidence = index => baseline(tasks[index][1]).counterfactual.observations;
    const replay = evidence(3);
    assert.equal(replay.filter(o=>o.repeatStable && o.distinctAppends).length, 1);
    const ledger = evidence(4);
    assert.equal(ledger.filter(o=>o.oppositeAdjustments && o.preservedOtherState).length, 1);
    assert.deepEqual(evidence(3),replay);
    assert.deepEqual(evidence(4),ledger);
});

test('a measured rejection carries its public relation forward without extra calls or oracle comparisons', async () => {
    const task = tasks[6][1];
    const calls = [];
    const result = await trial(await loadHost(), task, input => {
        calls.push(input);
        return {field:'statement_ref', operation:calls.length === 1 ? 'Statement_v2' : 'Statement_v1'};
    }, 2);
    assert.equal(result.calls,2);
    assert.equal(result.contrasted,3);
    assert.equal(result.success,true);
    assert.deepEqual(calls[0].counterfactual, calls[1].counterfactual);
    assert.equal(calls[0].contrast,undefined);
    assert.deepEqual(calls[1].contrast.rejectedOperation,calls[0].counterfactual.observations[2]);
    assert.doesNotMatch(JSON.stringify(calls[1].contrast),/blue|sentinel|expected|verified|reference/);
});

// Keep the blinded histories under the same local and CI integrity command.
require('./retention-check.cjs');
