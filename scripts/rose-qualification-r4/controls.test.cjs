'use strict';
const { test } = require('node:test');
const fs = require('node:fs'),
    os = require('node:os'),
    assert = require('node:assert/strict');
const { pair, claim, save, read } = require('./pair.cjs');
const { digest } = require('./verify.cjs');
function tmp(t) {
    const d = fs.mkdtempSync(os.tmpdir() + '/r4-unit-');
    t.after(() => fs.rmSync(d, { recursive: true, force: true }));
    return d;
}
const api = 'https://api.openai.com/v1/',
    model = 'gpt-6-luna';
const markers = [
    'full',
    'check1',
    'check2',
    'focused',
    'palette',
    'private',
    'oracle',
    'holdout',
    'exclude',
    'sentinel',
    'hidden',
];
const guide = 'FDO guide\n';
function request(n = 1) {
    const msg = [
        '<plugin-skill>',
        guide,
        '</plugin-skill>',
        'INSTALLED SDK EVIDENCE FOR /logic.ts',
        ...[7, 9, 10].map((i) => 'SDK evidence: types.d.ts#' + i),
        n === 1 ? 'full' : 'focused check1',
    ].join('\n');
    return {
        model,
        stream: true,
        store: false,
        max_output_tokens: 8192,
        input: [{ role: 'user', content: msg }],
    };
}
async function setup(t, options = {}) {
    const dir = tmp(t),
        sent = [],
        deadline = Date.now() + 50000;
    const before = globalThis.fetch;
    t.after(() => {
        globalThis.fetch = before;
        for (const k of [
            'roseGate',
            'roseJournal',
            'roseMeter',
            '__FDO_E2E_CODING_LIFECYCLE__',
            '__FDO_E2E_DISPATCH_MARKERS__',
            '__FDO_E2E_LIVE_AI_BUDGET__',
            'syntheticAnswer',
            'observeMockSend',
        ])
            delete globalThis[k];
    });
    globalThis.fetch = () => assert.fail('network must not be used');
    globalThis.syntheticAnswer = () => 'private-result';
    globalThis.observeMockSend = (kind, opts) => {
        if (kind === 'POST') {
            const n = sent.length + 1;
            const debit = read(dir + '/debit-' + n + '.json');
            assert.equal(debit.reservedMicros, n * 47626);
            assert.equal(debit.bytes, Buffer.byteLength(opts.body));
            assert.equal(debit.tag, read(dir + '/admit-' + n + '.json').tag);
            const body = JSON.parse(opts.body);
            assert.equal(body.model, model);
            assert.equal(body.reasoning.effort, 'medium');
            assert.equal(body.service_tier, 'default');
            assert.equal(opts.redirect, 'error');
            sent.push(n);
        }
    };
    const events = (globalThis.__FDO_E2E_CODING_LIFECYCLE__ = []);
    const budget = (globalThis.__FDO_E2E_LIVE_AI_BUDGET__ = { used: 1 });
    globalThis.roseJournal = { dropped: 0 };
    globalThis.__FDO_E2E_DISPATCH_MARKERS__ = markers;
    const fingerprint = digest('sdk');
    require('./admission.cjs')(null, {
        dir,
        arm: 'luna',
        deadline,
        id: 'trial',
        mode: 'mock',
        guide: { guideHashes: [digest(guide)], guideFingerprint: fingerprint },
    });
    require('./luna.cjs')(null, { mode: 'mock', dir, handle: 'fixture', deadline, ...options });
    const headers = { authorization: 'Bearer fixture' };
    for (const route of ['models', 'models/' + model]) await fetch(api + route, { headers });
    if (!options.metadata) globalThis.roseMeter.phase = 'repair';
    events.push({ event: 'skill-approved', automatic: true, fingerprint });
    function step(n) {
        budget.used = n + 1;
        if (n > 1)
            events.push(
                { event: 'request-completed' },
                { event: 'repair-phase', phase: 'validate' },
                { event: 'repair-phase', phase: 'recover' },
            );
        events.push(
            { event: 'sdk-evidence-selection', ok: true, step: '/logic.ts' },
            {
                event: 'repair-context',
                diagnostic: false,
                regressionBlocks: n === 1 ? 2 : 0,
                hits: markers.map((_, i) => (n === 1 ? i === 0 : [1, 3].includes(i))),
            },
            { event: 'provider-request-dispatched', maxOutputTokens: 8192 },
        );
    }
    step(1);
    const post = (obj = request(), url = api + 'responses', opts = {}) =>
        fetch(url, { headers, method: 'POST', body: JSON.stringify(obj), ...opts });
    return { dir, sent, events, post, step, budget };
}
for (const [name, alter] of Object.entries({
    'wrong model': (b) => (b.model = 'other'),
    'nonstandard tier': (b) => (b.service_tier = 'priority'),
    'wrong effort': (b) => (b.reasoning = { effort: 'low' }),
    persistence: (b) => (b.store = true),
    tools: (b) => (b.tools = [{}]),
    'unknown field': (b) => (b.prompt_cache_key = 'x'),
    'not streaming': (b) => (b.stream = false),
    'missing evidence': (b) => (b.input[0].content = 'path only'),
    'unapproved guide': (b) => (b.input[0].content = b.input[0].content.replace('guide', 'other')),
    'excluded evidence': (b) => (b.instructions = 'sentinel'),
    'too large': (b) => (b.instructions = 'x'.repeat(96000)),
    'missing approval': (_, s) => s.events.shift(),
    'wrong fingerprint': (_, s) => (s.events[0].fingerprint = 'wrong'),
    'missing host charge': (_, s) => (s.budget.used = 1),
    'hidden retry': (_, s) => s.events.push({ event: 'provider-routing-retry' }),
    'output drift': (b) => (b.max_output_tokens = 8193),
    'final serialization overflow': (b) => {
        b.instructions = 'x'.repeat((32768 - 8192) * 3 - JSON.stringify({ ...b, instructions: '' }).length);
    },
    'setup post': () => (globalThis.roseMeter.phase = 'configuration'),
    cap: () => (globalThis.roseMeter.reservedMicros = 60000),
})) {
    test('no send or debit before admission — ' + name, async (t) => {
        const s = await setup(t),
            b = request();
        alter(b, s);
        await assert.rejects(s.post(b));
        assert.deepEqual(s.sent, []);
        assert(!fs.existsSync(s.dir + '/debit-1.json'));
        await assert.rejects(s.post());
    });
}
for (const key of ['wrong URL', 'cancelled', 'redirect', 'metadata', 'disk collision']) {
    test('refusal — ' + key, async (t) => {
        const s = await setup(t, { metadata: key === 'metadata' });
        const controller = new AbortController();
        if (key === 'cancelled') controller.abort();
        if (key === 'disk collision') save(s.dir + '/debit-1.json', { existing: true });
        await assert.rejects(
            s.post(request(), key === 'wrong URL' ? api + 'responses/' : undefined, {
                signal: controller.signal,
                ...(key === 'redirect' && { redirect: 'follow' }),
            }),
        );
        assert.deepEqual(s.sent, []);
        if (key === 'disk collision') assert.deepEqual(read(s.dir + '/debit-1.json'), { existing: true });
    });
}
test('two prepaid sends, no third, no response text or handles in receipts', async (t) => {
    const s = await setup(t);
    await s.post();
    s.step(2);
    await s.post(request(2));
    s.step(3);
    await assert.rejects(s.post());
    assert.deepEqual(s.sent, [1, 2]);
    for (const f of fs.readdirSync(s.dir))
        assert.doesNotMatch(
            fs.readFileSync(s.dir + '/' + f, 'utf8'),
            /private-result|fixture|<plugin-skill>/,
        );
});
test('replay without new measured validation cannot be admitted', async (t) => {
    const s = await setup(t);
    await s.post();
    s.step(2);
    s.events.splice(
        s.events.findIndex((e) => e.phase === 'recover'),
        1,
    );
    await assert.rejects(s.post(request(2)));
    assert.deepEqual(s.sent, [1]);
});
for (const fault of ['http', 'tier', 'model', 'usage', 'interrupted']) {
    test('post-send ' + fault + ' withholds result, retains charge and closes transport', async (t) => {
        const s = await setup(t, { fault, interrupted: fault === 'interrupted' ? 1 : 0 });
        await assert.rejects(s.post());
        s.step(2);
        await assert.rejects(s.post(request(2)));
        assert.deepEqual(s.sent, [1]);
        assert.equal(read(s.dir + '/debit-1.json').reserve, 47626);
        assert(!fs.existsSync(s.dir + '/terminal-1.json'));
    });
}
const spec = (t) => ({
    id: 'mock',
    dir: tmp(t) + '/pair',
    anchor: 5000,
    order: ['luna', 'astra'],
    approval: 'sealed',
    real: false,
});
test('concurrent supervisors cannot claim a pair twice', async (t) => {
    const p = spec(t),
        seen = [];
    p.run = async (s) => {
        seen.push(s.arm);
        return { status: 'failed' };
    };
    const results = await Promise.allSettled([pair(p), pair(p)]);
    assert.equal(results.filter((x) => x.status === 'fulfilled').length, 1);
    assert.deepEqual(seen, p.order);
});
test('crashed supervisor preserves debit and never replays either arm', async (t) => {
    const p = spec(t),
        seen = [];
    p.run = async (s) => {
        seen.push(s.arm);
        if (!s.index) {
            save(s.dir + '/debit-1.json', { reserve: 47626 });
            save(s.dir + '/cleanup.json', { clean: true });
            throw Error('simulated crash');
        }
        return { status: 'verified' };
    };
    await assert.rejects(pair(p), /simulated/);
    await assert.rejects(pair(p));
    const rows = await pair({ ...p, recover: true });
    assert.deepEqual(seen, p.order);
    assert.equal(rows[0].status, 'interrupted');
    assert.equal(rows[1].status, 'verified');
    assert.equal(read(p.dir + '/luna/debit-1.json').reserve, 47626);
    await assert.rejects(pair({ ...p, recover: true }));
});
for (const shared of ['rollback', 'isolation', 'metering', 'oracle', 'leak', 'writes', 'clock', 'revoked']) {
    test('preregistered stop — ' + shared, async (t) => {
        const p = spec(t);
        const rows = await pair({
            ...p,
            run: async (s) => {
                assert.equal(s.index, 0);
                return { status: 'failed', shared };
            },
        });
        assert.equal(rows[1].status, 'unstarted');
        assert.equal(rows[1].shared, shared);
        assert(!fs.existsSync(p.dir + '/astra'));
    });
}
test('arm cancellation leaves the next slot intact', async (t) => {
    const p = spec(t);
    const rows = await pair({ ...p, run: async (s) => ({ status: s.index ? 'verified' : 'cancelled' }) });
    assert.deepEqual(
        rows.map((x) => x.status),
        ['cancelled', 'verified'],
    );
});
test('missed live windows never launch', async (t) => {
    const p = spec(t);
    const rows = await pair({
        ...p,
        real: true,
        now: () => p.anchor + 2400000,
        run: () => assert.fail('missed'),
    });
    assert(rows.every((x) => x.status === 'missed'));
});
test('pre-send cancellation closes the local gate and the API lease', async (t) => {
    const s = await setup(t);
    save(s.dir + '/cancel', { cancelled: true });
    await assert.rejects(s.post());
    assert.deepEqual(s.sent, []);
    assert(!fs.existsSync(s.dir + '/admit-1.json'));
});
test('an arm is not a metadata grant and an expired grant cannot unlock a slot', (t) => {
    const home = tmp(t);
    const original = os.userInfo;
    let auth;
    try {
        os.userInfo = () => ({ homedir: home });
        delete require.cache[require.resolve('./authority.cjs')];
        auth = require('./authority.cjs');
    } finally {
        os.userInfo = original;
        delete require.cache[require.resolve('./authority.cjs')];
    }
    fs.mkdirSync(auth.base, { recursive: true, mode: 0o700 });
    const approval = auth.sealed(),
        scope = 'metadata-luna';
    const permission = require('./registration.json').permissions[scope];
    const now = Date.now();
    const grant = { scope, permission, approval, authorized: true, utc: new Date(now).toISOString() };
    save(auth.base + '/' + scope + '.json', grant);
    assert.equal(auth.authorize(scope, approval, now), now);
    assert.throws(() => auth.authorize('live-luna', approval, now));
    assert.throws(() => auth.authorize(scope, 'wrong', now));
    assert.throws(() => auth.authorize(scope, approval, now + 3600001));
    assert.throws(() => auth.liveReady(approval, now));
});
test('hard process loss after a durable debit preserves the first charge and skips its replay', async (t) => {
    const p = spec(t);
    const source = `
        const {pair,save}=require('./pair.cjs');
        pair({...JSON.parse(process.argv[1]),run:async s=>{
            save(s.dir+'/debit-1.json',{dispatch:1,reserve:47626});
            process.exit(73)
        }})
    `;
    const r = require('node:child_process').spawnSync(process.execPath, ['-e', source, JSON.stringify(p)], {
        cwd: __dirname,
        env: { HOME: tmp(t) },
    });
    assert.equal(r.status, 73);
    assert.deepEqual(read(p.dir + '/luna/debit-1.json'), { dispatch: 1, reserve: 47626 });
    // The child never started a profile. Simulate verified orphan cleanup.
    save(p.dir + '/luna/cleanup.json', { clean: true });
    const observed = [];
    const rows = await pair({
        ...p,
        recover: true,
        run: async (s) => {
            observed.push(s.arm);
            return { status: 'failed' };
        },
    });
    assert.deepEqual(observed, ['astra']);
    assert.equal(rows[0].status, 'interrupted');
});
test('orphan with no cleanup proof stops the pair', async (t) => {
    const p = spec(t);
    await assert.rejects(
        pair({
            ...p,
            run: async () => {
                throw Error('crash');
            },
        }),
    );
    const rows = await pair({ ...p, recover: true, run: async () => assert.fail('unsafe continuation') });
    assert.equal(rows[1].shared, 'isolation');
    assert.equal(rows[1].status, 'unstarted');
});

// Exercise the live transport branch in a VM with no OS keychain or network
// implementation. The only process method resolves two in-memory fakes.
for (const fault of [
    'none',
    'bad-secret',
    'wrong-catalog',
    'redirect',
    'cut-stream',
    'wrong-model',
    'wrong-tier',
    'http-error',
]) {
    test('isolated broker branch with fake I/O — ' + fault, async (t) => {
        const s = await setup(t);
        const calls = [],
            selectors = [];
        const ctx = {
            roseGate: globalThis.roseGate,
            __FDO_E2E_CODING_LIFECYCLE__: s.events,
            __FDO_E2E_LIVE_AI_BUDGET__: s.budget,
            Headers,
            Response,
            AbortSignal,
            Buffer,
            TextDecoder,
            process: {
                getBuiltinModule(name) {
                    if (name === 'fs') return { existsSync: (f) => f === s.dir + '/lease.json' };
                    assert.equal(name, 'child_process');
                    return {
                        execFileSync: (file, args) => {
                            selectors.push([file, args]);
                            return fault === 'bad-secret' ? 'invalid' : 'sk-synthetic-fixture';
                        },
                    };
                },
            },
            fetch: async (target, options) => {
                calls.push(options.method);
                assert.equal(options.headers.authorization, 'Bearer sk-synthetic-fixture');
                assert.equal(options.redirect, 'error');
                let r;
                if (options.method === 'GET') {
                    r = target.endsWith('/models')
                        ? Response.json({ data: [{ id: model }] })
                        : Response.json({ id: fault === 'wrong-catalog' ? 'other' : model });
                } else {
                    assert.equal(target, api + 'responses');
                    assert.equal(read(s.dir + '/debit-1.json').bytes, Buffer.byteLength(options.body));
                    const response = {
                        id: 'resp_123',
                        model: fault === 'wrong-model' ? 'other' : model,
                        service_tier: fault === 'wrong-tier' ? 'priority' : 'default',
                        usage: { input_tokens: 12, output_tokens: 1 },
                        reasoning: { effort: 'medium' },
                        store: false,
                        status: 'completed',
                        output: [
                            {
                                type: 'message',
                                role: 'assistant',
                                content: [{ type: 'output_text', text: 'ok' }],
                            },
                        ],
                    };
                    const start = 'data: {"type":"response.output_text.delta","delta":"ok"}\n\n';
                    r = new Response(
                        start +
                            (fault === 'cut-stream'
                                ? ''
                                : 'data: ' +
                                  JSON.stringify({ type: 'response.completed', response }) +
                                  '\n\n'),
                        {
                            status: fault === 'http-error' ? 503 : 200,
                            headers: { 'content-type': 'text/event-stream' },
                        },
                    );
                }
                Object.defineProperty(r, 'url', {
                    value: fault === 'redirect' ? 'https://example.invalid/' : target,
                });
                return r;
            },
        };
        const install = require('node:vm').runInNewContext('(' + require('./luna.cjs').toString() + ')', ctx);
        install(null, { mode: 'live', handle: 'opaque', dir: s.dir, deadline: Date.now() + 10000 });
        const headers = { authorization: 'Bearer opaque' };
        const execute = async () => {
            s.budget.used = 1;
            for (const p of ['models', 'models/' + model]) await ctx.fetch(api + p, { headers });
            s.budget.used = 2;
            ctx.roseMeter.phase = 'repair';
            return ctx.fetch(api + 'responses', { method: 'POST', headers, body: JSON.stringify(request()) });
        };
        if (fault === 'none') assert.equal((await execute()).status, 200);
        else await assert.rejects(execute());
        assert.equal(
            calls.filter((x) => x === 'POST').length,
            ['bad-secret', 'redirect', 'wrong-catalog'].includes(fault) ? 0 : 1,
        );
        assert.equal(selectors.length, 1);
        assert.deepEqual(JSON.parse(JSON.stringify(selectors[0])), [
            '/usr/bin/security',
            ['find-generic-password', '-a', 'openai', '-s', 'fdo-sdk-openai-pilot', '-w'],
        ]);
        assert.equal(fs.existsSync(s.dir + '/terminal-1.json'), fault === 'none');
        for (const f of fs.readdirSync(s.dir))
            assert.doesNotMatch(fs.readFileSync(s.dir + '/' + f, 'utf8'), /sk-synthetic-fixture|opaque/);
    });
}
test('only an explicit subscription status line is eligible', () => {
    const { subscriptionStatus } = require('./authority.cjs');
    assert(subscriptionStatus('Logged in using ChatGPT'));
    assert(
        subscriptionStatus(
            'WARNING: proceeding, even though we could not create PATH aliases: temporary path\nLogged in with ChatGPT\n',
        ),
    );
    for (const s of [
        '',
        'Logged in with an API key',
        'Not logged in with ChatGPT',
        'ChatGPT',
        'Logged in with ChatGPT\nLogged in using API key',
        'Logged in (mock)',
    ])
        assert(!subscriptionStatus(s));
});
// Exercise the real instrumentation branch with an in-memory child, including
// the spawn callback which the R3 native executable normally owns in dry runs.
for (const fault of [
    'none',
    'wrong-model',
    'default-effort',
    'features',
    'auth-env',
    'copy',
    'metadata',
    'guide',
]) {
    test('isolated CLI branch with fake process — ' + fault, async (t) => {
        const dir = tmp(t),
            path = require('node:path'),
            { PassThrough } = require('node:stream');
        const root = fs.realpathSync(dir) + '/fdo-plugin-assistant-sample';
        fs.mkdirSync(root);
        const binary = 'simulated executable',
            command = root + '/codex';
        fs.writeFileSync(command, binary);
        const receipts = [],
            sent = [];
        class Child extends require('node:events').EventEmitter {
            spawn(opt) {
                assert.deepEqual(
                    receipts.map((r) => r.name),
                    ['exec-1.json'],
                );
                this.stdin = new PassThrough();
                this.stdout = new PassThrough();
                this.stderr = new PassThrough();
                this.stdin.on('data', (data) => sent.push(data.toString()));
                this.emit('spawn');
            }
        }
        const fail = (reason) => {
            throw Error('refused ' + reason);
        };
        const ctx = {
            Buffer,
            process: {
                env: { TMPDIR: dir },
                nextTick: process.nextTick,
                getBuiltinModule(name) {
                    if (name === 'child_process') return { ChildProcess: Child };
                    assert(['fs', 'path', 'stream'].includes(name));
                    return require('node:' + name);
                },
            },
            roseGate: {
                hash: digest,
                check() {},
                fail,
                signal: new AbortController().signal,
                admit() {
                    if (fault === 'guide') fail('guide');
                    return { dispatch: 1, tag: 'bound' };
                },
                write(name, row) {
                    receipts.push({ name, row });
                },
            },
        };
        const install = require('node:vm').runInNewContext(
            '(' + require('./astra.cjs').toString() + ')',
            ctx,
        );
        const features = require('./evidence/verify.json').cli.features;
        install(
            {
                utilityProcess: {
                    fork() {
                        assert.fail('login');
                    },
                },
            },
            {
                dir,
                mode: 'live',
                executable: dir + '/configured',
                binary: digest(fault === 'copy' ? 'other' : binary),
                metadata: fault === 'metadata',
                features,
            },
        );
        const args = [
            '/usr/bin/sandbox-exec',
            '-f',
            root + '/isolation.sb',
            command,
            'exec',
            '--sandbox',
            'read-only',
            '--skip-git-repo-check',
            '--model',
            fault === 'wrong-model' ? 'other' : 'gpt-6.3-astra',
            ...(fault === 'default-effort' ? [] : ['--effort', 'medium']),
            '--json',
            ...[
                ...['hooks', ...features].map((k) => 'features.' + k + '=false'),
                'features.skip_host_skill_discovery=true',
                'features.daemon_auto_start=false',
                'features.unbounded_connection_retries=false',
                'approval_policy="never"',
                'web_search="disabled"',
            ].flatMap((k) => ['-c', k]),
            '-',
        ];
        if (fault === 'features') args.splice(-3, 2);
        const child = new Child();
        const spawn = () =>
            child.spawn({
                args,
                file: args[0],
                cwd: root + '/workspace',
                envPairs: [
                    'HOME=' + root + '/home',
                    'CODEX_HOME=' + root + '/home/.codex',
                    ...(fault === 'auth-env' ? ['OPENAI_API_KEY=invalid'] : []),
                ],
            });
        if (!['none', 'guide'].includes(fault)) assert.throws(spawn, /refused/);
        else {
            spawn();
            assert.equal(receipts.length, 0);
            const prompt =
                'INSTALLED SDK EVIDENCE @anikitenko/fdo-sdk /decimal.test.ts Add signed decimal tenths';
            if (fault === 'guide') {
                const error = require('node:events').once(child, 'error');
                child.stdin.end(prompt);
                await error;
            } else {
                child.stdin.end(prompt);
                child.emit('exit', 0);
                child.emit('close', 0, null);
                assert.deepEqual(sent, [prompt]);
                assert.deepEqual(
                    receipts.map((r) => r.name),
                    ['exec-1.json', 'started-1.json', 'launch1', 'dispatch1', 'exit-1.json'],
                );
                const wire = receipts[3].row;
                assert.equal(wire.full, 1);
                assert.equal(wire.focused, 0);
                assert.equal(wire.check, 0);
                assert.equal(wire.effort, 'medium');
                assert.equal(wire.model, 'gpt-6.3-astra');
            }
        }
        if (fault !== 'none') {
            assert.equal(receipts.length, 0);
            assert(!sent.length);
        }
    });
}
