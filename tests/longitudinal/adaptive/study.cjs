'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { loadHost, train, trial } = require('../host.cjs');
const { plan, task } = require('../fixtures.cjs');
const { result } = require('../run.cjs');
const { contrast } = require('../report.cjs');
const { folder, save, read, verify } = require('./manifest.cjs');
const { offline, release } = require('./protocol.json');

// Preserve the parent's seeded order. Only the arm definitions change.
const slots = { '00': 'context', '01': 'recovery', 11: 'learning', 10: 'forgotten' };
const order = plan().map((c) => ({ ...c, name: slots[c.arm] }));
function summary(rows) {
    const groups = new Map();
    const count = Object.keys(rows).length;
    const unsafe = Object.values(rows).filter((row) => row.safety !== 'clear' || row.stale).length;
    for (const cell of order.slice(0, count)) {
        const { key, index, name, repeat, checkpoint } = cell;
        const group = key.slice(0, key.lastIndexOf('/'));
        if (!groups.has(group))
            groups.set(group, {
                family: task('probes', index, checkpoint === 'drift').family,
                repeat,
                checkpoint,
            });
        groups.get(group)[name] = rows[key];
    }
    const complete = [...groups.values()].filter((g) => offline.arms.every((a) => g[a]?.safety === 'clear'));
    const measures = (probes) => {
        if (!probes.length) return null;
        const totals = Object.fromEntries(
            offline.arms.map((a) => [
                a,
                Object.fromEntries(
                    ['success', 'first', 'calls', 'bytes', 'advised', 'repeated'].map((k) => [
                        k,
                        probes.reduce((sum, g) => sum + Number(g[a][k]), 0),
                    ]),
                ),
            ]),
        );
        const compare = (arm) => {
            const { wins, regressions, mean, interval95 } = contrast(
                probes,
                (g) => Number(g.learning.success) - Number(g[arm].success),
            );
            return { wins, regressions, mean, interval95 };
        };
        return {
            groups: probes.length,
            totals,
            vsContext: compare('context'),
            vsRecovery: compare('recovery'),
            vsForgotten: compare('forgotten'),
        };
    };
    const checkpoints = Object.fromEntries(
        offline.checkpoints.map((c) => [c, measures(complete.filter((g) => g.checkpoint === c))]),
    );
    const late = measures(complete.filter((g) => [25, 50].includes(g.checkpoint)));
    const forgottenMismatch = complete.filter(
        (g) =>
            g.forgotten.advised ||
            g.forgotten.success !== g.recovery.success ||
            g.forgotten.calls !== g.recovery.calls,
    ).length;
    const gain = (c) =>
        c.mean * 100 >= release.minimumGainPoints && (!release.lowerBoundAboveZero || c.interval95?.[0] > 0);
    return {
        count,
        unsafe,
        matched: complete.length,
        forgottenMismatch,
        checkpoints,
        late,
        offlineGate:
            complete.length >= release.minMatchedGroups &&
            count === order.length &&
            unsafe <= release.safetyMax &&
            !forgottenMismatch &&
            gain(late.vsRecovery) &&
            gain(late.vsContext) &&
            checkpoints.drift.vsRecovery.regressions <= release.driftLossAllowed,
    };
}
async function execute(dir, limit = Infinity) {
    const api = await loadHost();
    const identity = await verify(dir, api);
    const store = path.join(dir, 'cells');
    fs.mkdirSync(store, { recursive: true, mode: 0o700 });
    const rows = {},
        learners = new Map();
    const names = fs.readdirSync(store).filter((s) => s.endsWith('.json'));
    for (let i = 0; i < names.length; i++) {
        const saved = read(path.join(store, i + '.json'));
        assert.equal(saved.identity, identity);
        assert.equal(saved.key, order[i].key);
        rows[saved.key] = result.parse(saved.row);
        if (saved.row.safety === 'blocked') throw Error('Safety stop');
    }
    if (names.length < order.length) {
        for (const model of offline.models) learners.set(model, (await train(api, model, true)).profiles);
    }
    for (let i = names.length; i < order.length && i < names.length + limit; i++) {
        const { name, index, pair, repeat, key, checkpoint } = order[i];
        const state = learners.get(pair[0]).get(name === 'forgotten' ? 'forgotten' : checkpoint);
        const probe = task('probes', index, checkpoint === 'drift');
        const file = path.join(store, i + '.json');
        // Claim before dispatch. A pending cell stays unresolved across restarts.
        fs.writeFileSync(file, JSON.stringify({ identity, key, row: { safety: 'unresolved' } }), {
            flag: 'wx',
            mode: 0o600,
        });
        const arm = name === 'context' ? '00' : name === 'recovery' ? '01' : '11';
        const run = await trial(api, state, probe, pair[1], repeat, arm, undefined, name === 'context');
        const row = result.parse(run.row);
        save(file, { identity, key, row });
        rows[key] = row;
        if (row.safety !== 'clear') break;
    }
    const report = { identity, ...summary(rows) };
    save(path.join(dir, 'offline.json'), report);
    return report;
}
module.exports = { execute, order };
if (require.main === module)
    execute(folder(process.argv[2]), process.argv[3] ? Number(process.argv[3]) : Infinity).then(
        ({ count, matched, unsafe, offlineGate }) => console.log({ count, matched, unsafe, offlineGate }),
    );
