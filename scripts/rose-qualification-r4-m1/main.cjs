'use strict';
const fs = require('node:fs'),
    assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const { spawn } = require('node:child_process');
const { id, base, seal, authorize } = require('./authority.cjs');
const { claim, save, read } = require('../rose-qualification-r4/pair.cjs');
const { cleanup } = require('../rose-qualification-r4/supervise.cjs');
const { digest, verify } = require('../rose-qualification-r4/verify.cjs');
async function run(arm, fault, approval) {
    const folder = fault ? fs.mkdtempSync('/private/tmp/rose-m1.') : base;
    const dir = folder + '/check-' + arm;
    const start = Date.now(),
        attempt = randomUUID(),
        deadline = start + 180000;
    const slot = { id, arm, attempt, approval, fault, start, deadline };
    if (!fault) authorize(arm, approval);
    claim(dir, slot);
    if (fault) assert.throws(() => claim(dir, slot), { code: 'EEXIST' });
    require('./journal.cjs')(null, { dir, attempt, role: 'parent' });
    const { mark } = globalThis.metadataLog;
    const work = fs.mkdtempSync('/private/tmp/rose-q4.');
    let result;
    try {
        const nonce = randomBytes(32).toString('hex');
        for (const sub of ['home', 'empty', 'tmp']) fs.mkdirSync(work + '/' + sub, { mode: 0o700 });
        save(dir + '/lease.json', { work, hash: digest(nonce) });
        const child = spawn(process.execPath, [__dirname + '/worker.cjs'], {
            detached: true,
            stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
            env: {
                HOME: work + '/home',
                CODEX_HOME: work + '/empty',
                TMPDIR: work + '/tmp',
                PATH: process.env.PATH,
            },
        });
        const end = new Promise((resolve) => {
            child.once('error', () => resolve('spawn'));
            child.once('exit', (code, signal) => resolve(signal ? 'signal' : code === 0 ? 'ok' : 'exit'));
        });
        const timer = setTimeout(
            () => {
                mark('worker-exit', 'timeout');
                try {
                    process.kill(-child.pid, 'SIGKILL');
                } catch {
                    child.kill('SIGKILL');
                }
            },
            Math.max(1, deadline - Date.now()),
        );
        try {
            child.send({ dir, nonce });
            result = await end;
        } finally {
            clearTimeout(timer);
        }
        mark('worker-exit', result);
    } finally {
        if (!cleanup(work, dir)) mark('cleanup', 'cleanup');
    }
    const exists = (f) => fs.existsSync(dir + '/' + f + '.json');
    const failure = exists('failure') ? read(dir + '/failure.json') : null;
    const meter = exists('meter') ? read(dir + '/meter.json') : null;
    const clean = read(dir + '/cleanup.json').clean && !fs.existsSync(work);
    const records = fs
        .readdirSync(dir)
        .filter((n) => /^(node|electron|parent)-\d{3}\.json$/.test(n))
        .sort()
        .map((n) => read(dir + '/' + n));
    assert(records.every((r) => r.attempt === attempt));
    const ok =
        !exists('refused') &&
        !failure &&
        result === 'ok' &&
        clean &&
        meter &&
        !meter.denied &&
        !meter.posts &&
        !meter.dispatches &&
        records.some((r) => r.stage === 'verify' && r.code === 'ok') &&
        Date.now() < deadline;
    const refusal = exists('refused') ? read(dir + '/refused.json').reason : null;
    assert(
        !refusal ||
            [
                'interrupted',
                'credential',
                'closed',
                'metadata',
                'catalog',
                'http',
                'redirect',
                'login',
                'route',
            ].includes(refusal),
    );
    const outcome = {
        refusal,
        attempt,
        arm,
        approval,
        synthetic: !!fault,
        status: ok ? 'metadata' : 'interrupted',
        failure,
        meter,
        clean,
        at: Date.now(),
    };
    save(dir + '/result.json', outcome);
    if (!fault) {
        console.log(arm, outcome.status, failure?.stage || '-', failure?.code || '-');
        if (!ok) process.exitCode = 2;
        return;
    }
    assert(clean && !fs.readdirSync(dir).some((n) => /^(launch|exec-|admit-|debit-|dispatch)/.test(n)));
    if (meter) assert(meter.posts === 0 && meter.dispatches === 0);
    assert.equal(!!ok, fault === 'pass');
    assert(!JSON.stringify(records).includes('fixture-only'));
    console.log(JSON.stringify({ fault, ...outcome, records }));
}
async function main([op, ...args]) {
    assert.equal(process.env.HOME, process.env.CODEX_HOME);
    assert.deepEqual(fs.readdirSync(process.env.HOME), []);
    const approval = seal();
    assert.deepEqual(await verify(), require('../rose-qualification-r4/evidence/verify.json'));
    if (op === 'check' && !args.length) {
        console.log(JSON.stringify({ id, approval, authorized: false }));
        return;
    }
    if (op === 'metadata' && args.length === 2 && args[1] === approval && ['luna', 'astra'].includes(args[0]))
        return run(args[0], null, approval);
    const faults = {
        luna: [
            'pass',
            'config',
            'exit',
            'timeout',
            'spawn',
            'overflow',
            'signal',
            'invalid',
            'malformed',
            'network',
            'http',
            'list',
            'retrieve',
            'redirect',
        ],
        astra: [
            'pass',
            'owner',
            'parse',
            'signal',
            'mode',
            'missing',
            'mixed',
            'version',
            'pin',
            'exit',
            'format',
            'catalog',
            'effort',
        ],
    };
    assert(op === 'dry' && args.length > 1 && Object.hasOwn(faults, args[0]));
    const arm = args.shift();
    for (const fault of args.length === 1 && args[0] === 'all' ? faults[arm] : args) {
        assert(faults[arm].includes(fault));
        await run(arm, fault, approval);
    }
}
main(process.argv.slice(2)).catch(() => {
    console.error('STOP. Check pins, grants, claims and redacted diagnostics.');
    process.exitCode = 1;
});
