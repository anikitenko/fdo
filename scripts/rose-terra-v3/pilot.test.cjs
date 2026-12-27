'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { build, claim, smoke } = require('./preflight.cjs');
const install = require('./broker.cjs');
const { loadSource } = require(process.cwd() + '/scripts/rose-terra-v1/fixture.cjs');
const model = 'gpt-6.1-terra';
const original = globalThis.fetch;
test.afterEach(() => {
    globalThis.fetch = original;
    delete globalThis.observeMockSend;
    delete globalThis.syntheticAnswer;
});
function scratch(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rose-terra-v3-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return dir;
}
for (const bundle of ['preload.js', 'assistant-preload.js'])
    test('Missing and empty ' + bundle + ' fail before claim', (t) => {
        const dir = scratch(t);
        for (const file of [
            'main/index.js',
            'main/preload.js',
            'main/assistant-preload.js',
            'renderer/index.html',
            'renderer/index.js',
        ]) {
            fs.mkdirSync(path.dirname(path.join(dir, 'dist', file)), { recursive: true });
            if (file !== 'main/' + bundle) fs.writeFileSync(path.join(dir, 'dist', file), 'mock');
        }
        const attempt = () => claim(path.join(dir, 'slots'), build(dir));
        assert.throws(attempt, /Missing or empty/);
        fs.writeFileSync(path.join(dir, 'dist/main', bundle), '');
        assert.throws(attempt, /Missing or empty/);
        assert(!fs.existsSync(path.join(dir, 'slots')));
    });
test('Broken nonempty bridge fails a native read with no slot', async (t) => {
    const dir = scratch(t),
        file = path.join(dir, 'broken.js');
    fs.writeFileSync(
        file,
        "require('electron').contextBridge.exposeInMainWorld('electron', {settings:{ai:{}}})",
    );
    process.env.FDO_E2E_LAUNCH_RETRIES = '1';
    await assert.rejects(
        async () => claim(path.join(dir, 'slots'), await smoke(process.cwd(), file)),
        /Home read failed/,
    );
    assert(!fs.existsSync(path.join(dir, 'slots')));
});
test('Exclusive claim survives interrupted execution and refuses a duplicate', (t) => {
    const dir = scratch(t);
    const lock = claim(dir, { offline: true });
    assert.throws(() => claim(dir, {}), { code: 'EEXIST' });
    assert(JSON.parse(fs.readFileSync(path.join(lock, 'attempt.json'))).identity.offline);
});
function fixture(limit) {
    const handle = crypto.randomUUID();
    const sent = [];
    const api = 'https://api.openai.com/v1/';
    const headers = { authorization: 'Bearer ' + handle };
    const { reserveLiveAiTestRequest } = loadSource('src/utils/ai/testing/liveAiTestBudget.js');
    const reserve = () =>
        reserveLiveAiTestRequest({
            FDO_E2E: '1',
            FDO_E2E_LIVE_AI: '1',
            FDO_TEST_AI_MAX_REQUESTS: '3',
            FDO_TEST_AI_REQUEST_CEILING: '3',
        });
    globalThis.fetch = () => assert.fail('Network disabled');
    globalThis.observeMockSend = (kind, cost) => sent.push([kind, cost]);
    globalThis.syntheticAnswer = () => '{}';
    globalThis.__FDO_E2E_CODING_LIFECYCLE__ = [];
    globalThis.__FDO_E2E_DISPATCH_MARKERS__ = ['public', ...Array(10).fill('excluded')];
    install(null, { mode: 'mock', handle, limit });
    reserve();
    const configure = async () => {
        await fetch(api + 'models/' + model, { headers });
        await fetch(api + 'models', { headers });
        roseMeter.phase = 'repair';
    };
    function dispatch() {
        reserve();
        globalThis.__FDO_E2E_CODING_LIFECYCLE__.push(
            { event: 'sdk-evidence-selection', ok: true },
            { event: 'repair-context', hits: [true, ...Array(10).fill(false)], regressionBlocks: 1 },
            { event: 'provider-request-dispatched', maxOutputTokens: 8192 },
        );
    }
    function post(extra = {}, url = api + 'responses') {
        return fetch(url, {
            method: 'POST',
            headers,
            body: JSON.stringify({
                model,
                input: [{ role: 'user', content: 'public INSTALLED SDK EVIDENCE' }],
                store: false,
                max_output_tokens: 8192,
                ...extra,
            }),
        });
    }
    return { sent, configure, dispatch, post };
}
test('Unexpected setup POST stops before transport or debit', async () => {
    const { post, sent } = fixture();
    await assert.rejects(post());
    assert.equal(roseMeter.denied, 'setup-post');
    assert.deepEqual(sent, []);
    assert.equal(roseMeter.reservedMicros, 0);
});
for (const [label, fields, url] of [
    ['fallback model', { model: 'another' }],
    ['fallback endpoint', {}, 'https://example.invalid/v1/responses'],
    ['priority', { service_tier: 'priority' }],
    ['storage', { store: true }],
    ['explicit effort', { reasoning: { effort: 'low' } }],
    ['output ceiling', { max_output_tokens: 8193 }],
    ['UTF-8 bytes', { instructions: '€'.repeat(32000) }],
    [
        'message ceiling',
        { input: Array(33).fill({ role: 'user', content: 'public INSTALLED SDK EVIDENCE' }) },
    ],
    ['private marker', { instructions: 'excluded' }],
    ['missing evidence', { input: [{ role: 'user', content: 'public' }] }],
])
    test(label + ' refused before physical send', async () => {
        const { configure, dispatch, post, sent } = fixture();
        await configure();
        dispatch();
        await assert.rejects(post(fields, url));
        assert.deepEqual(sent, [
            ['retrieve', 0],
            ['list', 0],
        ]);
        assert.equal(roseMeter.reservedMicros, 0);
    });
test('Two pre-debits, two sends, no third POST even if requested', async () => {
    const { configure, dispatch, post, sent } = fixture();
    await configure();
    dispatch();
    await post();
    dispatch();
    await post();
    await assert.rejects(post());
    assert.equal(roseMeter.denied, 'post-limit');
    assert.deepEqual(sent, [
        ['retrieve', 0],
        ['list', 0],
        ['POST', 476256],
        ['POST', 952512],
    ]);
});
test('One microdollar short refuses second send and retains first debit', async () => {
    const { configure, dispatch, post, sent } = fixture(952511);
    await configure();
    dispatch();
    await post();
    dispatch();
    await assert.rejects(post());
    assert.equal(roseMeter.denied, 'aggregate');
    assert.deepEqual(sent, [
        ['retrieve', 0],
        ['list', 0],
        ['POST', 476256],
    ]);
    assert.equal(roseMeter.reservedMicros, 476256);
});
test('Cannot dispatch without FDO admission', async () => {
    const { configure, post, sent } = fixture();
    await configure();
    await assert.rejects(post());
    assert.equal(sent.length, 2);
});

test('Frozen task, test fixture, signed grid, Apply and close/reopen actions match the original', async () => {
    const prettier = require(process.cwd() + '/node_modules/prettier');
    const format = (file) =>
        prettier.format(fs.readFileSync(file, 'utf8'), {
            parser: 'babel',
            printWidth: 110,
            tabWidth: 4,
            singleQuote: true,
        });
    const original = await format('tests/longitudinal/adaptive/live.cjs');
    const pilot = await format(__dirname + '/pilot.cjs');
    for (const [start, end] of [
        ['async function holdout(after)', 'function checkTransport()'],
        ["'export function add(a: number, b: number): number { return a + b; }", 'baseline = await files();'],
        ["await click('Agent settings')", "await record('Suite activated');"],
        ["await record('Suite activated');", 'const sent = Date.now();'],
        ["await click('Apply proposed changes');", 'const after = await files();'],
        ['const manual = page.getByLabel', "await record('Reopened with historical evidence');"],
    ]) {
        const i = original.indexOf(start),
            j = original.indexOf(end, i);
        assert(i >= 0 && j > i && pilot.includes(original.slice(i, j).trim()), start);
    }
});
test('Live approval is pinned to this exact clean build, broker, driver, fixture and verified receipt', async () => {
    const { hash, manifest } = require(process.cwd() + '/tests/longitudinal/adaptive/manifest.cjs');
    const expected = require('./approval.json'),
        mock = require('./evidence/openai-account/mock.json');
    assert.equal(
        hash(JSON.stringify(expected)),
        '4e4a19da1bbd6333066c20c9034da9a24db316376d9e47cc3787de91634622f3',
    );
    assert.equal(hash(JSON.stringify(await manifest())), expected.pin.manifest);
    assert.deepEqual(build(process.cwd()), expected.pin.build);
    for (const [key, file] of [
        ['driver', 'pilot.cjs'],
        ['broker', 'broker.cjs'],
        ['preflight', 'preflight.cjs'],
    ])
        assert.equal(hash(fs.readFileSync(path.join(__dirname, file))), expected.pin[key]);
    assert.equal(hash(fs.readFileSync('package-lock.json')), expected.pin.lock);
    assert.equal(
        expected.baselineHashes['/decimal.test.ts'],
        hash(require(process.cwd() + '/tests/fixtures/plugin-issues/decimal-regression.cjs')),
    );
    assert.deepEqual(mock.pin, expected.pin);
    assert.equal(mock.guideFingerprint, expected.guideFingerprint);
    assert.equal(mock.approvedHashes['/SKILL.md'], expected.guideHash);
    assert.deepEqual(mock.baselineHashes, expected.baselineHashes);
    assert.equal(mock.review.receipt.revision, expected.contract);
    assert(mock.mockVerified && !mock.success && !mock.unassistedModelVerified);
});

test('A short first reservation stops locally and a failed send retains its entire debit', async () => {
    let run = fixture(476255);
    await run.configure();
    run.dispatch();
    await assert.rejects(run.post());
    assert.equal(roseMeter.denied, 'aggregate');
    assert.equal(run.sent.length, 2);
    run = fixture();
    await run.configure();
    run.dispatch();
    globalThis.syntheticAnswer = () => {
        throw Error('Interrupted mock stream');
    };
    await assert.rejects(run.post(), /Interrupted mock stream/);
    assert.equal(roseMeter.posts.length, 1);
    assert.equal(roseMeter.reservedMicros, 476256);
    assert.equal(roseMeter.posts[0].status, null);
});
test('Final Standard tier envelope must still fit the FDO context allowance', async () => {
    const { configure, dispatch, post, sent } = fixture();
    await configure();
    dispatch();
    const fixed = JSON.stringify({
        model,
        input: [{ role: 'user', content: 'public INSTALLED SDK EVIDENCE' }],
        store: false,
        max_output_tokens: 8192,
        instructions: '',
    });
    await assert.rejects(post({ instructions: 'x'.repeat(3 * (32768 - 8192) - Buffer.byteLength(fixed)) }));
    assert.equal(roseMeter.denied, 'context');
    assert.equal(sent.length, 2);
});
test('All native reports reconcile debits, approval scope and protected bytes', () => {
    const expected = require('./approval.json');
    for (const [mode, posts, reason] of [
        ['mock', 2, undefined],
        ['insufficient', 0, 'budget'],
        ['ambiguous', 0, 'protected-scope'],
        ['stalled', 1, 'budget'],
    ]) {
        const r = require('./evidence/openai-account/' + mode + '.json');
        assert.deepEqual(r.pin, expected.pin);
        assert.equal(r.stop, reason);
        assert(r.restored && r.protectedUnchanged && !r.unapproved && !r.success);
        assert.equal(r.calls, posts);
        assert.equal(r.dispatches, posts);
        assert.equal(r.reservations, posts + 1);
        assert.equal(r.meter.posts.length, posts);
        assert.equal(r.meter.reservedMicros, posts * 476256);
        for (const [i, p] of r.meter.posts.entries()) {
            const debit = require('./evidence/openai-account/' + mode + '-debit-' + (i + 1) + '.json');
            assert.equal(debit.reservedMicros, 476256 * (i + 1));
            assert.equal(debit.bytes, p.receivedBytes);
            assert.equal(p.adapterBytes + 25, p.receivedBytes);
            assert.equal(p.hostUsed, i + 2);
            assert(p.wireSdk && p.wireRegression && p.status === 200);
        }
        if (mode !== 'mock') {
            assert(r.versionsUnchanged && !r.stages.includes('Apply approved'));
            continue;
        }
        assert(r.protectedVersionsUnchanged && r.exactScriptedCorrection && r.appliedMatchesApproval);
        assert.deepEqual(
            Object.keys(r.baselineHashes).filter((k) => r.baselineHashes[k] !== r.approvedHashes[k]),
            ['/logic.ts', '/SKILL.md'],
        );
        assert.equal(r.publicPassed, 17);
        assert.equal(
            r.review.receipt.groups.filter((g) => g.status === 'passed').reduce((n, g) => n + g.count, 0),
            407,
        );
        assert.deepEqual(r.signedPairs, { before: 80802, after: 80802 });
    }
});

test('Keychain selector uses the fixed OpenAI account and service before transport', async () => {
    // Run the same serialized installer as Electron with no access to native modules.
    const calls = [];
    const sandbox = {
        Headers,
        __FDO_E2E_LIVE_AI_BUDGET__: { used: 1 },
        fetch: () => assert.fail('Unexpected transport'),
        process: {
            getBuiltinModule(name) {
                if (name === 'node:fs') return { existsSync: () => true };
                assert.equal(name, 'node:child_process');
                return {
                    execFileSync(command, args, options) {
                        calls.push([command, Array.from(args), Array.from(options.stdio)]);
                        return ''; // Synthetic missing item. No secret or subprocess.
                    },
                };
            },
        },
    };
    const isolated = require('node:vm').runInNewContext('(' + install.toString() + ')', sandbox);
    isolated(null, { mode: 'approved-live', handle: 'synthetic', ledger: 'mock-slot' });
    await assert.rejects(
        sandbox.fetch('https://api.openai.com/v1/models/' + model, {
            headers: { authorization: 'Bearer synthetic' },
        }),
        /Pilot request refused/,
    );
    assert.deepEqual(calls, [
        [
            '/usr/bin/security',
            ['find-generic-password', '-a', 'openai', '-s', 'fdo-sdk-openai-pilot', '-w'],
            ['ignore', 'pipe', 'ignore'],
        ],
    ]);
    assert.equal(sandbox.roseMeter.denied, 'credential');
    assert.equal(sandbox.roseMeter.gets.length + sandbox.roseMeter.posts.length, 0);
});
