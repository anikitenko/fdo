'use strict';
// Exercise sealed R4 code in memory. Never mount a study directory or use
// real filesystem, subprocess, network or process-exit APIs inside the VM.
const { test } = require('node:test'),
    assert = require('node:assert/strict');
const fs = require('node:fs'),
    vm = require('node:vm');
const r4 = require('../rose-qualification-r4/registration.json');
const { subscriptionStatus } = require('../rose-qualification-r4/authority.cjs');
const source = fs.readFileSync(require.resolve('../rose-qualification-r4/worker.cjs'), 'utf8');
const consumed = require('./evidence/consumed.json');
for (const fault of [
    'grant',
    'ownership',
    'schema',
    'copy',
    'resolver',
    'identity',
    'exit',
    'format',
    'editor',
    'pass',
]) {
    test('sealed worker / ' + fault, async () => {
        let message,
            exit,
            stage,
            entered = false,
            editor = false;
        const base = '/fiction',
            home = '/private/tmp/rose-q4.fake/';
        const spec = {
            dir: base + '/check-astra',
            arm: 'astra',
            mode: 'live',
            approval: 'unit',
            metadata: true,
            id: r4.id,
            sha: r4.sha,
            deadline: Date.now() + 10000,
            attempt: 'fake',
            nonce: 'one',
        };
        function check(s) {
            stage = s;
            if (s === fault) throw Error('fixture');
        }
        const a = r4.arms.astra;
        const cli = {
            async resolveCodexCliInvocation() {
                check('resolver');
                return { native: true, command: a.executable };
            },
        };
        const mocks = {
            'node:fs': { mkdtempSync: () => home + 'isolated' },
            'node:assert/strict': assert,
            './pair.cjs': {
                read: (p) =>
                    p.endsWith('/claim.json')
                        ? spec
                        : p.endsWith('/lease.json')
                          ? { hash: 'one', mode: 'live', metadata: true }
                          : {
                                auth_mode: fault === 'schema' ? 'other' : 'chatgpt',
                                tokens: { access_token: 'fixture-only' },
                            },
                save: (p) => {
                    if (p.endsWith('/entered.json')) entered = true;
                    else check('copy');
                },
            },
            './verify.cjs': {
                digest: (x) => x,
                sha: r4.sha,
                file: () => (fault === 'identity' ? 'mismatch' : a.sha256),
            },
            './authority.cjs': {
                sealed: () => spec.approval,
                base,
                id: r4.id,
                authorize: () => check('grant'),
                owned: () => check('ownership'),
                subscriptionStatus,
            },
            '../rose-qualification-r2/protocol.json': r4,
            '/fixture/scripts/rose-terra-v1/fixture.cjs': { loadSource: () => cli },
            'node:child_process': {
                spawnSync: (_, args) => {
                    assert.equal(args.join(' '), 'login status');
                    return {
                        status: fault === 'exit' ? 9 : 0,
                        stdout: fault === 'format' ? 'other' : 'Logged in using ChatGPT',
                        stderr: '',
                    };
                },
            },
            './editor.cjs': async () => {
                check('editor');
                editor = true;
            },
            './evidence/verify.json': { cli: { features: [] } },
        };
        vm.runInNewContext(source, {
            require: (name) => mocks[name],
            process: {
                send: true,
                argv: ['node', 'worker'],
                env: { HOME: home + 'home', CODEX_HOME: home + 'empty', TMPDIR: home + 'tmp' },
                cwd: () => '/fixture',
                once: (kind, handler) => {
                    if (kind === 'message') message = handler;
                },
                exit: (code) => {
                    exit = code;
                },
            },
        });
        await message(spec);
        assert(entered);
        assert.equal(exit, fault === 'pass' ? 0 : 71);
        assert.equal(editor, fault === 'pass');
        const last = {
            schema: 'ownership',
            identity: 'resolver',
            exit: 'copy',
            format: 'copy',
            pass: 'editor',
        };
        assert.equal(stage, last[fault] || fault);
    });
}
for (const fault of ['abort', 'lookup', 'bad-format', 'network', 'pass']) {
    test('sealed live Luna / ' + fault, async () => {
        let attempts = 0,
            lookups = 0;
        const signal = new AbortController();
        if (fault === 'abort') signal.abort();
        const ctx = {
            AbortSignal,
            Headers,
            Response,
            TextDecoder,
            Buffer,
            roseGate: {
                signal: signal.signal,
                check() {},
                fail: (reason) => {
                    ctx.roseMeter.denied ||= reason;
                    throw Error('blocked');
                },
            },
            __FDO_E2E_LIVE_AI_BUDGET__: { used: 1 },
            process: {
                getBuiltinModule(name) {
                    if (name === 'fs') return { existsSync: () => true };
                    return {
                        execFileSync() {
                            lookups++;
                            if (fault === 'lookup') throw Error('fixture');
                            return fault === 'bad-format' ? 'invalid' : 'sk-fixture-only';
                        },
                    };
                },
            },
            fetch: async (url, opts) => {
                attempts++;
                assert.equal(opts.method, 'GET');
                if (fault === 'network') throw Error('fixture');
                const r = Response.json({ id: r4.arms.luna.model });
                Object.defineProperty(r, 'url', { value: url });
                return r;
            },
        };
        const install = vm.runInNewContext(
            '(' + require('../rose-qualification-r4/luna.cjs').toString() + ')',
            ctx,
        );
        install(null, {
            mode: 'live',
            metadata: true,
            handle: 'unit',
            dir: '/fiction',
            deadline: Date.now() + 10000,
        });
        const request = ctx.fetch('https://api.openai.com/v1/models/gpt-6-luna', {
            headers: { authorization: 'Bearer unit' },
        });
        if (fault === 'pass') await request;
        else await assert.rejects(request);
        assert.equal(lookups, fault === 'abort' ? 0 : 1);
        assert.equal(attempts, ['network', 'pass'].includes(fault) ? 1 : 0);
        assert.equal(ctx.roseMeter.gets.length, attempts);
        assert.equal(ctx.roseMeter.posts.length, 0);
        assert.equal(
            ctx.roseMeter.denied,
            fault === 'bad-format' ? 'credential' : fault === 'pass' ? null : consumed.luna.denied,
        );
    });
}
test('exact R4 live metadata gate blocks POST before lookup or transport', async () => {
    let contacted = false;
    const ctx = {
        AbortSignal,
        Headers,
        Buffer,
        process: {
            getBuiltinModule(name) {
                if (name === 'fs') return { existsSync: () => true };
                contacted = true;
            },
        },
        fetch: () => {
            contacted = true;
        },
        roseGate: {
            signal: new AbortController().signal,
            check() {},
            fail: (reason) => {
                ctx.roseMeter.denied ||= reason;
                throw Error('blocked');
            },
        },
    };
    vm.runInNewContext('(' + require('../rose-qualification-r4/luna.cjs').toString() + ')', ctx)(null, {
        mode: 'live',
        metadata: true,
        handle: 'unit',
        dir: '/fiction',
        deadline: Date.now() + 10000,
    });
    await assert.rejects(
        ctx.fetch(r4.arms.luna.route, { method: 'POST', headers: { authorization: 'Bearer unit' } }),
    );
    assert.equal(ctx.roseMeter.denied, 'route');
    assert.equal(ctx.roseMeter.posts.length, 0);
    assert(!contacted);
});
test('R4 metadata guards reject login and repair before the child starts', () => {
    let starts = 0;
    class Child {
        spawn() {
            starts++;
        }
    }
    const ctx = {
        process: {
            getBuiltinModule(name) {
                return name === 'child_process' ? { ChildProcess: Child } : require('node:' + name);
            },
        },
        roseGate: {
            check() {},
            fail: (reason) => {
                throw Error(reason);
            },
        },
    };
    const electron = {
        utilityProcess: {
            fork() {
                starts++;
            },
        },
    };
    vm.runInNewContext('(' + require('../rose-qualification-r4/astra.cjs').toString() + ')', ctx)(electron, {
        mode: 'live',
        metadata: true,
        executable: '/fiction/codex',
    });
    const child = new Child();
    assert.throws(() => electron.utilityProcess.fork('', [], { serviceName: 'codex-auth-test' }), /login/);
    assert.throws(() => child.spawn({ file: '/fiction/codex', args: ['codex', 'exec', '-'] }), /metadata/);
    assert.throws(
        () =>
            child.spawn({
                file: '/usr/bin/sandbox-exec',
                args: ['sandbox-exec', '/fiction/codex', 'exec', '-'],
            }),
        /metadata-exec/,
    );
    assert.equal(starts, 0);
});
test('single claim survives failure and ignored diagnostic details stay private', (t) => {
    const folder = fs.mkdtempSync(require('node:os').tmpdir() + '/m1-ledger-');
    t.after(() => {
        fs.rmSync(folder, { recursive: true, force: true });
        delete globalThis.metadataLog;
    });
    const dir = folder + '/slot';
    const { claim, read } = require('../rose-qualification-r4/pair.cjs');
    claim(dir, { attempt: 'fake' });
    require('./journal.cjs')(null, { dir, attempt: 'fake', role: 'node' });
    const { mark, subprocess } = globalThis.metadataLog;
    subprocess('status-process', { status: 4, stderr: 'fixture-only', error: { message: 'fixture-only' } });
    mark('worker-exit', 'exit', 71);
    assert.throws(() => mark('fixture-only', 'error'));
    assert.throws(() => claim(dir, { attempt: 'new' }), { code: 'EEXIST' });
    assert.equal(read(dir + '/claim.json').attempt, 'fake');
    assert.equal(read(dir + '/failure.json').status, 4);
    for (const f of fs.readdirSync(dir))
        assert(!fs.readFileSync(dir + '/' + f, 'utf8').includes('fixture-only'));
});
// Point a separately loaded authority module exclusively at a synthetic tree.
test('fresh grant required for the exact digest, arm, timestamp and permission', (t) => {
    const path = require('node:path');
    const parent = fs.realpathSync(fs.mkdtempSync(require('node:os').tmpdir() + '/grant-'));
    t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
    const prior = require('../rose-qualification-r4/authority.cjs');
    const isolated = { exports: {} };
    const load = (name) =>
        name === '../rose-qualification-r4/authority.cjs'
            ? { ...prior, base: path.join(parent, prior.id) }
            : require(name);
    const code = fs.readFileSync(require.resolve('./authority.cjs'), 'utf8');
    new Function('require', 'module', '__dirname', code)(load, isolated, __dirname);
    const { base, authorize, seal } = isolated.exports;
    assert.equal(path.dirname(base), parent);
    fs.mkdirSync(base, { mode: 0o700 });
    const m = require('./registration.json'),
        digest = seal();
    for (const arm of ['luna', 'astra']) {
        const scope = 'metadata-' + arm,
            file = path.join(base, scope + '.json');
        const grant = {
            scope,
            approval: digest,
            permission: m.permissions[arm],
            authorized: true,
            utc: new Date().toISOString(),
        };
        assert.throws(() => authorize(arm, digest));
        for (const override of [
            { approval: m.prior },
            { authorized: false },
            { scope: 'pair' },
            { permission: 'other' },
            { utc: new Date(Date.now() - 3601000).toISOString() },
        ]) {
            fs.writeFileSync(file, JSON.stringify({ ...grant, ...override }), { mode: 0o600 });
            assert.throws(() => authorize(arm, digest));
        }
        fs.writeFileSync(file, JSON.stringify(grant));
        assert.throws(() => authorize(arm, m.prior));
        authorize(arm, digest);
    }
});
