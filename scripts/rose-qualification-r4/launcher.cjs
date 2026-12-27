'use strict';
const assert = require('node:assert/strict'),
    fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const { verify } = require('./verify.cjs');
const { base, id, sealed, authorize, liveReady } = require('./authority.cjs');
const { pair, claim, save, read } = require('./pair.cjs');
const { run, cleanup } = require('./supervise.cjs');
const pins = require('./evidence/verify.json');
const registration = require('./registration.json');
const { audit } = require('./audit.cjs');
const plan = ['luna', 'astra'];
const mocks = [
    'cancelled',
    'mock',
    'named',
    'late',
    'interrupt',
    'stalled',
    'modified',
    'badguide',
    'opaque',
    'stale',
    'ambiguous',
    'insufficient',
];
const expected = {
    cancelled: 'cancelled',
    mock: 'verified',
    named: 'verified',
    late: 'interrupted',
    interrupt: 'interrupted',
    stalled: 'budget',
    modified: 'guide-denied',
    badguide: 'interrupted',
    opaque: 'scope',
    stale: 'stale',
    ambiguous: 'protected-scope',
    insufficient: 'budget',
};
function orphan(dir) {
    if (fs.existsSync(dir + '/cleanup.json')) return;
    const pid = read(dir + '/pid.json').pid;
    assert(Number.isSafeInteger(pid) && pid > 1);
    assert.throws(() => process.kill(-pid, 0), { code: 'ESRCH' });
    const work = read(dir + '/lease.json').work;
    if (fs.existsSync(work)) {
        const st = fs.lstatSync(work);
        assert(st.isDirectory() && st.uid === process.getuid() && !(st.mode & 0o077));
    }
    cleanup(work, dir);
}
async function main([op, ...args]) {
    const approval = sealed();
    assert.equal(process.env.CODEX_HOME, process.env.HOME);
    assert.deepEqual(fs.readdirSync(process.env.HOME), []);
    assert.deepEqual(await verify(), pins);
    assert.deepEqual(registration.order, plan);
    const start = Date.now();
    if (op === 'check' && !args.length) {
        console.log(
            JSON.stringify({ approval, sha: pins.commit.sha, build: pins.build.tree, authorized: false }),
        );
        return;
    }
    if (op === 'audit' && args.length === 1) {
        const dir = fs.realpathSync(args[0]);
        const p = read(dir + '/complete.json');
        assert.equal(p.approval, approval);
        const { slots, ...header } = p;
        assert.deepEqual(read(dir + '/claim.json'), header);
        assert.equal(header.id, id);
        assert.deepEqual(
            header.real ? header.order : [...header.order].sort(),
            header.real ? plan : [...plan].sort(),
        );
        assert.deepEqual(
            slots.map((s) => s.arm),
            header.order,
        );
        for (const slot of slots) {
            const { arm, at, ...row } = slot;
            assert.deepEqual(read(dir + '/' + arm + '.json'), slot);
            if (!slot.report) {
                assert(
                    ['unstarted', 'missed'].includes(slot.status),
                    'partial slot requires independent inspection',
                );
                continue;
            }
            const d = dir + '/' + arm,
                claim = read(d + '/claim.json');
            assert(
                claim.arm === arm &&
                    claim.approval === approval &&
                    claim.attempt === read(d + '/entered.json').attempt,
            );
            assert.equal(read(d + '/report.json').mode === 'live', header.real);
            assert(read(d + '/cleanup.json').clean && !fs.existsSync(read(d + '/lease.json').work));
            assert.deepEqual(audit(d, process.cwd()), row);
        }
        console.log('Reread complete');
        return;
    }
    const dry = op === 'dry' || op === 'dry-metadata';
    if (!dry) assert.equal(args.pop(), approval);
    if (op === 'metadata' || op === 'dry-metadata') {
        const [arm] = args;
        assert(args.length === 1 && plan.includes(arm));
        if (!dry) authorize('metadata-' + arm, approval);
        const dir = (dry ? fs.mkdtempSync('/private/tmp/rose-meta.') : base) + '/check-' + arm;
        const slot = { id, approval, start, arm, attempt: randomUUID(), deadline: start + 180000 };
        claim(dir, slot);
        const result = await run({ ...slot, dir }, dry ? 'mock' : 'live', true);
        save(dir + '/result.json', { ...result, at: Date.now() });
        console.log(dir, result.status);
        assert.equal(result.status, 'metadata');
        return;
    }
    assert(['dry', 'live', 'recover'].includes(op));
    if (dry)
        assert(args.length === 3 && plan.includes(args[0]) && args.slice(1).every((x) => mocks.includes(x)));
    else assert(!args.length);
    const dir = (dry ? fs.mkdtempSync('/private/tmp/rose-pair.') : base) + '/pair';
    const order = dry && args[0] === 'astra' ? [...plan].reverse() : plan;
    const anchor = dry ? start : liveReady(approval);
    if (op === 'recover') {
        authorize('recover', approval);
        const pid = read(dir + '/owner.json').pid;
        assert(Number.isSafeInteger(pid) && pid > 1);
        assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
        for (const arm of plan) if (fs.existsSync(dir + '/' + arm)) orphan(dir + '/' + arm);
    } else if (!dry) {
        assert(start - anchor <= 180000);
        // Every separate prerequisite must remain fresh through the second slot.
        liveReady(approval, anchor + 2100000);
    }
    console.log(dir);
    let owner = false;
    const slots = await pair({
        dir,
        id,
        approval,
        order,
        anchor,
        real: !dry,
        recover: op === 'recover',
        run: async (slot) => {
            if (!owner) {
                save(dir + (op === 'recover' ? '/recovery-owner.json' : '/owner.json'), { pid: process.pid });
                owner = true;
            }
            try {
                return await run(slot, dry ? args[slot.index + 1] : 'live');
            } catch (error) {
                if (dry) console.error(error.stack?.slice(0, 450));
                return { status: 'interrupted', shared: 'metering' };
            }
        },
    });
    for (const [i, result] of slots.entries()) {
        console.log(result.arm, result.status, result.calls, result.shared || '');
        if (dry) {
            const mode = args[i + 1];
            assert(!result.shared && result.status === expected[mode]);
            assert.equal(
                result.calls,
                ['mock', 'late'].includes(mode)
                    ? 2
                    : ['badguide', 'ambiguous', 'insufficient', 'cancelled'].includes(mode)
                      ? 0
                      : 1,
            );
            if (mode === 'badguide') assert.equal(result.denied, 'guide');
        }
    }
    if (!dry && slots.some((s) => s.status !== 'verified')) process.exitCode = 2;
}
main(process.argv.slice(2)).catch((e) => {
    if (process.argv[2]?.startsWith('dry') || process.argv[2] === 'check')
        console.error(e.stack?.slice(0, 600));
    console.error('STOP. Check pins, permissions, claims, receipts and clocks.');
    process.exitCode = 1;
});
