'use strict';
const fs = require('node:fs'),
    assert = require('node:assert/strict');
const { id, base, authorize, seal } = require('./authority.cjs');
const { read, save } = require('../rose-qualification-r4/pair.cjs');
const { digest } = require('../rose-qualification-r4/verify.cjs');
assert(process.send && process.argv.length === 2);
process.once('disconnect', () => process.exit(72));
async function run({ dir, nonce }) {
    const slot = read(dir + '/claim.json');
    const { arm, attempt, approval, fault, deadline } = slot;
    const lease = read(dir + '/lease.json');
    assert(
        approval === seal() &&
            slot.id === id &&
            lease.hash === digest(nonce) &&
            ['astra', 'luna'].includes(arm),
    );
    assert(
        /^\/private\/tmp\/rose-q4\.[A-Za-z0-9]+$/.test(lease.work) &&
            process.env.HOME === lease.work + '/home' &&
            process.env.CODEX_HOME === lease.work + '/empty' &&
            process.env.TMPDIR === lease.work + '/tmp',
    );
    assert(
        fault
            ? /^\/private\/tmp\/rose-m1\.[A-Za-z0-9]+\/check-(luna|astra)$/.test(dir)
            : dir === base + '/check-' + arm,
    );
    save(dir + '/entered.json', { attempt, at: Date.now() });
    require('./journal.cjs')(null, { dir, attempt, role: 'node' });
    const { mark } = globalThis.metadataLog;
    let stage = 'worker';
    const check = () =>
        assert(Date.now() < deadline && !fs.existsSync(dir + '/cancel') && !fs.existsSync(dir + '/../stop'));
    const step = (s) => {
        stage = s;
        mark(s);
        check();
    };
    try {
        step('grant');
        if (!fault) authorize(arm, approval);
        let target;
        if (arm === 'astra') {
            target = await require('./astra.cjs').prepare(base + '/subscription.json', fault, step, check);
            if (!target) return 71;
        }
        step('editor-start');
        assert.deepEqual(fs.readdirSync(process.env.CODEX_HOME), target ? ['auth.json'] : []);
        await require('./editor.cjs').editor({ ...slot, dir }, target, step, check);
        mark('verify', 'ok');
        return 0;
    } catch {
        mark(stage, Date.now() >= deadline ? 'timeout' : 'error');
        return 71;
    }
}
process.once('message', (spec) =>
    run(spec).then(
        (code) => process.exit(code),
        () => process.exit(71),
    ),
);
