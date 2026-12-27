'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { digest, loadHost } = require('../../tests/longitudinal/host.cjs');
const { fingerprint, trial } = require('./run.cjs');
const { withMemory } = require('./memory.cjs');
const { summary, arms } = require('./metrics.cjs');
const { pairs, distractions } = require('./conventions.cjs');
const { publicBehavior, fieldInfluence } = require('./grade.cjs');
const { signature, transferPlan } = require('../../src/utils/ai/gateway/knowledgeApplication.cjs');
const { offline, openrouter, codex } = require('./solvers.cjs');
const plan = require('./retention.json');

function identity(api) {
    const files = [
        './retention.cjs',
        './conventions.cjs',
        './private/retention.cjs',
        './retention.json',
        '../../src/utils/persistence/codingMemoryLimits.cjs',
    ];
    return digest(
        JSON.stringify([fingerprint(api), ...files.map((f) => digest(fs.readFileSync(require.resolve(f))))]),
    );
}

async function prepare(api, max) {
    const replay = [];
    for (const task of distractions.slice(0, max)) {
        const result = await trial(api, task, offline, 1);
        assert.ok(result.success, 'Unverified distraction ' + task.name);
        replay.push({ task, result });
    }
    return replay;
}

// Never train on B. Restore exactly the same A history at each distance,
// reopen SQLite, snapshot recall, then check deletion across a second reopen.
async function snapshot(api, [train, probe], result, replay, [gap, days]) {
    assert.equal(replay.slice(0, gap).length, gap);
    return withMemory(api, async (memory) => {
        assert.deepEqual(await memory.recall(probe), []);
        // Persist only a digest of the public operation, alongside the approved
        // decision. No reference patch, field position or private trace is used.
        let stamp;
        if (result.success)
            publicBehavior(train, (sample) => {
                stamp = signature(sample, result.edit.operation, digest);
            });
        const text = await memory.learn(train, result, false, stamp);
        let stored = 0;
        for (const entry of replay.slice(0, gap)) {
            if (await memory.learn(entry.task, entry.result, true)) stored++;
        }
        const count = await memory.reopen(days);
        const reviewed = await memory.recall(probe, true);
        const learning = reviewed.map((d) => d.text);
        // Fail closed on unrelated recall. A missing lesson stays in the denominator.
        assert.ok(!learning.length || (text && learning.length === 1 && learning[0] === text));
        let application;
        if (reviewed.length === 1) {
            const [technique, role, ...extra] = reviewed[0].text.split(' using ');
            if (technique && role && !extra.length)
                publicBehavior(probe, (sample) => {
                    application = transferPlan({
                        expected: reviewed[0].evidence,
                        sample,
                        digest,
                        operations: probe.ports.map((p) => p.name),
                        fields: probe.slots,
                        role,
                    });
                });
        }
        await memory.clear();
        assert.equal(await memory.reopen(), 0);
        assert.deepEqual(await memory.recall(probe), []);
        return {
            learning,
            application,
            record: { gap, days, stored, full: gap - stored, count, recalled: learning.length === 1 },
        };
    });
}

function score(rows) {
    const metrics = summary(rows);
    const both = Object.fromEntries(
        arms.map((arm) => {
            const list = rows.filter((r) => r.arm === arm);
            const twins = Map.groupBy(list, (r) => r.family);
            let passed = 0;
            for (const pair of twins.values()) {
                assert.deepEqual(pair.map((r) => r.variant).sort(), [0, 1]);
                assert.equal(pair[0].digest, pair[1].digest);
                if (pair.every((r) => r.success)) passed++;
            }
            return [arm, passed];
        }),
    );
    return { metrics: metrics[plan.probeCap], both };
}

async function study(api, solver, families, checkpoints) {
    assert.ok(families.length && new Set(families).size === families.length);
    const id = identity(api);
    const replay = await prepare(api, Math.max(...checkpoints.map(([gap]) => gap)));
    const training = [],
        history = [],
        rows = [];
    let calls = 0;
    for (const family of families) {
        for (const variant of [0, 1]) {
            const pair = pairs[2 * family + variant];
            const result = await trial(api, pair[0], solver, plan.trainingCap);
            calls += result.calls;
            const { edit, ...details } = result;
            training.push({ family, variant, ...details });
            // Reverse checkpoint order for the second history. Rotate arm order.
            const schedule = variant ? [...checkpoints].reverse() : checkpoints;
            for (const point of schedule) {
                const { learning, application, record } = await snapshot(api, pair, result, replay, point);
                const { gap, days } = record;
                history.push({ family, variant, ...record });
                const start = (family + 2 * variant + checkpoints.indexOf(point)) % arms.length;
                for (const arm of [...arms.slice(start), ...arms.slice(0, start)]) {
                    const advice = arm === 'learning' ? learning : [];
                    const { edit: submitted, ...r } = await trial(api, pair[1], solver, plan.probeCap, {
                        arm,
                        advice,
                        application: advice.length ? application : undefined,
                    });
                    // This post-dispatch audit has no path back to the solver.
                    if (r.application) {
                        const last = r.submissions.at(-1);
                        const observed =
                            last && fieldInfluence(pair[1], { operation: last.operation, field: last.field });
                        const inferred = application.roleEvidence;
                        r.application.role = inferred?.status ?? 'unknown';
                        r.application.flow = !observed
                            ? 'unknown'
                            : observed === last.field
                              ? 'confirmed'
                              : 'different';
                        r.application.alignment =
                            !observed || !inferred?.field
                                ? 'unknown'
                                : observed === inferred.field
                                  ? 'matched'
                                  : 'different';
                    }
                    calls += r.calls;
                    rows.push({
                        ...r,
                        family,
                        variant,
                        arm,
                        group: [family, variant, gap, days].join('/'),
                        category: pair[1].category,
                        budget: plan.probeCap,
                        gap,
                        days,
                        advised: advice.length > 0,
                    });
                }
            }
        }
    }
    if (solver.dispatches) assert.equal(solver.dispatches.length, calls);
    assert.equal(identity(api), id, 'Implementation changed during study');
    const results = checkpoints.map(([gap, days]) => ({
        gap,
        days,
        ...score(rows.filter((r) => r.gap === gap && r.days === days)),
    }));
    return {
        version: plan.version,
        fingerprint: id,
        route: solver === offline ? 'offline' : solver.route,
        families,
        calls,
        localDistractorCalls: replay.length,
        dispatches: solver.dispatches,
        training,
        history,
        rows,
        results,
    };
}
async function main(args) {
    const api = await loadHost();
    if (args.length === 1 && args[0] === '--fingerprint') return console.log(identity(api));
    let report;
    if (!args.length)
        report = await study(
            api,
            offline,
            pairs.flatMap(([a]) => (a.variant ? [] : [a.family])),
            plan.offlineCheckpoints,
        );
    else {
        const [route, family, id] = args;
        assert.ok(args.length === 3 && ['--openrouter', '--codex'].includes(route));
        assert.ok(plan.liveFamilies.some((n) => String(n) === family));
        assert.equal(id, identity(api), 'Freeze the current study before dispatch');
        const solver = route === '--openrouter' ? await openrouter() : await codex();
        report = await study(api, solver, [Number(family)], plan.liveCheckpoints);
    }
    console.log(JSON.stringify(report, null, 2));
}
module.exports = { study, identity, snapshot, score };
if (require.main === module)
    main(process.argv.slice(2)).catch((error) => {
        console.error(
            process.argv.length > 2
                ? 'Retention study failed. Verify the route, family, frozen fingerprint and access.'
                : error,
        );
        process.exitCode = 1;
    });
