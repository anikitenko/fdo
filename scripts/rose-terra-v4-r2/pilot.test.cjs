'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { build, claim, smoke } = require('../rose-terra-v4/preflight.cjs');
const install = require('../rose-terra-v4/broker.cjs');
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
        mock = require('./evidence/mock.json');
    assert.equal(
        hash(JSON.stringify(expected)),
        'b49d1252f0d23436d8aceb7f647dc0b6a789090df4f3e431fe80824734cbcbab',
    );
    assert.equal(hash(JSON.stringify(await manifest())), expected.pin.manifest);
    assert.deepEqual(build(process.cwd()), expected.pin.build);
    for (const [key, file] of [
        ['driver', 'pilot.cjs'],
        ['guide', 'guide.cjs'],
        ['reconcile', 'reconcile.cjs'],
        ['broker', '../rose-terra-v4/broker.cjs'],
        ['preflight', '../rose-terra-v4/preflight.cjs'],
        ['lifecycle', '../rose-terra-v4/lifecycle.cjs'],
        ['controls', '../rose-terra-v4/controls.cjs'],
    ])
        assert.equal(hash(fs.readFileSync(path.join(__dirname, file))), expected.pin[key]);
    assert.equal(hash(fs.readFileSync('package-lock.json')), expected.pin.lock);
    assert.equal(
        expected.baselineHashes['/decimal.test.ts'],
        hash(require(process.cwd() + '/tests/fixtures/plugin-issues/decimal-regression.cjs')),
    );
    assert.deepEqual(mock.pin, expected.pin);
    const v3 = require(process.cwd() + '/scripts/rose-terra-v3/approval.json');
    assert.equal(v3.pin.broker, expected.pin.broker);
    assert.equal(expected.pin.sha, '2744694d11d8960f773a57f3e78b963effb837ad');
    assert.equal(expected.version, 'rose-terra-v4');
    assert.deepEqual(
        expected.pin.dependencies,
        require('../rose-terra-v4/preflight.cjs').dependencies(process.cwd()),
    );
    assert.equal(expected.pin.suite, hash(fs.readFileSync('tests/longitudinal/adaptive/rose.fdo-eval')));
    assert.deepEqual(expected.selector, { service: 'fdo-sdk-openai-pilot', account: 'openai' });
    for (const [key, value] of Object.entries(v3))
        if (!['version', 'pin', 'guideHash'].includes(key)) assert.deepEqual(expected[key], value);
    assert.equal(mock.guideFingerprint, expected.guideFingerprint);
    assert.equal(mock.approvedHashes['/SKILL.md'], expected.guideHashes[0]);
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
        ['named', 1, undefined],
        ['opaque', 1, 'scope'],
        ['modified', 1, 'guide-denied'],
        ['insufficient', 0, 'budget'],
        ['ambiguous', 0, 'protected-scope'],
        ['stalled', 1, 'budget'],
    ]) {
        const r = require('./evidence/' + mode + '.json');
        assert.deepEqual(r.pin, expected.pin);
        assert.deepEqual(
            r.reconciliation,
            require('./reconcile.cjs').fromDisk(r, __dirname + '/evidence', mode + '-'),
        );
        assert.equal(r.reconciliation.physicalPosts, posts);
        assert.equal(r.stop, reason);
        assert(r.restored && r.protectedUnchanged && !r.unapproved && !r.success);
        assert.equal(r.calls, posts);
        assert.equal(r.dispatches, posts);
        assert.equal(r.reservations, posts + 1);
        assert.equal(r.meter.posts.length, posts);
        assert.equal(r.meter.reservedMicros, posts * 476256);
        for (const [i, p] of r.meter.posts.entries()) {
            const debit = require('./evidence/' + mode + '-debit-' + (i + 1) + '.json');
            assert.equal(debit.reservedMicros, 476256 * (i + 1));
            assert.equal(debit.bytes, p.receivedBytes);
            assert.equal(p.adapterBytes + 25, p.receivedBytes);
            assert.equal(p.hostUsed, i + 2);
            assert(p.wireSdk && p.wireRegression && p.status === 200);
        }
        assert(r.cleaned && !r.journal.dropped && r.journal.written === r.lifecycle.length);
        assert.equal(r.retry, 0);
        assert.equal(r.cost, null);
        assert.equal(r.meter.gets.filter((g) => g.phase === 'configuration').length, 2);
        assert(
            r.meter.posts.every(
                (p) =>
                    p.phase === 'repair' &&
                    p.store === false &&
                    p.tier === 'default' &&
                    p.effort === 'model-default',
            ),
        );
        if (posts) {
            const d = r.lastDispatchDiagnostic;
            assert.equal(d.dispatch, posts);
            assert.deepEqual(d.responses, r.lastDiagnostic.responses);
            if (mode === 'stalled') {
                assert.equal(r.lastDiagnostic.round, 2);
                assert.equal(r.lastDiagnostic.dispatch, 0);
                assert.equal(r.attribution.phase, 'failed');
                assert.equal(r.attribution.reason, 'interrupted');
                assert(r.budgetStop && d.baselineMatch && d.mergedMatch);
            }
            assert.equal(d.responses.length, posts);
            assert(
                d.responses.every(
                    (u, i) =>
                        u.dispatch === i + 1 && u.input === 17 && u.output === 1 && u.actualCost === null,
                ),
            );
            assert(d.guide.approved && d.guide.fingerprint && d.baselineMatch);
            for (const e of r.lifecycle.filter((e) => e.diagnostic)) {
                assert(
                    require(
                        process.cwd() + '/src/utils/ai/gateway/repairAttribution.js',
                    ).repairAttributionSchema.safeParse(e.diagnostic).success,
                );
            }
        }
        if (reason) {
            assert(r.versionsUnchanged && !r.stages.includes('Apply approved'));
            continue;
        }
        assert(
            r.mockVerified &&
                r.canApply &&
                r.guideMigrationOnly &&
                r.guideFingerprint === expected.guideFingerprint,
        );
        assert(
            r.stages.includes('Verified and closed') &&
                r.stages.includes('Reopened with historical evidence'),
        );
        assert(
            r.lastDiagnostic.mergedMatch &&
                r.lastDiagnostic.guide.match &&
                r.lastDiagnostic.guide.trimEndMatch,
        );
        assert(!r.review.localEdit && !r.review.search?.selected);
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

test('Synchronous, strict and bounded journal persists before the next phase and survives cleanup', (t) => {
    const root = process.cwd(),
        out = scratch(t);
    const journal = require('../rose-terra-v4/lifecycle.cjs');
    const sandbox = { process: { getBuiltinModule: (name) => process.getBuiltinModule(name) } };
    const install = require('node:vm').runInNewContext('(' + journal.observe.toString() + ')', sandbox);
    install(null, { root, out });
    const emit = (event) => {
        sandbox.__FDO_E2E_CODING_LIFECYCLE__ = [event];
    };
    const token = 'd'.repeat(32);
    const diagnostic = {
        attempt: crypto.randomUUID(),
        epoch: token,
        round: 1,
        dispatch: 1,
        expected: 1,
        received: 1,
        baselineMatch: true,
        mergedMatch: false,
        revisions: [
            {
                path: token,
                approvedIndex: 0,
                origin: 'provider',
                decoded: token,
                normalized: token,
                staged: token,
            },
        ],
        rejection: {
            boundary: 'merged-verification',
            category: 'role-change',
            origin: 'provider',
            path: token,
            before: 'subject',
            after: 'ambiguous',
        },
        responses: [
            { dispatch: 1, input: 88, output: 13, cached: 5, cacheWrite: 0, reasoning: 4, actualCost: null },
        ],
    };
    const privateText = 'private-prompt-source-oracle-key-response';
    emit({ event: 'repair-attribution', diagnostic, extra: privateText });
    const before = journal.read(root, out);
    assert.deepEqual(before, [{ sequence: 1, event: 'repair-attribution', diagnostic, replay: false }]);
    emit({ event: 'repair-phase', phase: 'blocked', reason: 'scope', error: privateText });
    emit({ event: 'repair-attribution', diagnostic: { ...diagnostic, prompt: privateText } });
    emit({
        event: 'repair-attribution',
        diagnostic: { ...diagnostic, revisions: [{ ...diagnostic.revisions[0], path: privateText }] },
    });
    emit({
        event: 'repair-attribution',
        diagnostic: { ...diagnostic, responses: [{ ...diagnostic.responses[0], actualCost: 0 }] },
    });
    emit({ event: 'repair-attribution', diagnostic, replay: true });
    fs.writeFileSync(path.join(out, 'event-007.json'), '{');
    const replay = journal.read(root, out);
    assert.equal(replay.length, 3);
    assert.deepEqual(replay[0], before[0]);
    assert.deepEqual(replay[1], { sequence: 2, event: 'repair-phase', phase: 'blocked', reason: 'scope' });
    assert(replay.at(-1).replay);
    assert.equal(sandbox.roseJournal.dropped, 3);
    for (const f of fs.readdirSync(out))
        assert(!fs.readFileSync(path.join(out, f), 'utf8').includes(privateText));
    for (let i = 0; i < 135; i++) emit({ event: 'repair-phase', phase: privateText, reason: privateText });
    assert(journal.read(root, out).length <= 128);
    assert.equal(sandbox.__FDO_E2E_CODING_LIFECYCLE__[0].phase, privateText);
    assert(!JSON.stringify(journal.read(root, out)).includes(privateText));
});

test('Opaque factory preserves precise, keyed, pre-stop and post-cleanup evidence', () => {
    const r = require('./evidence/opaque.json'),
        a = r.lastDiagnostic;
    assert(r.cleaned && !r.canApply && r.role === 'subject' && r.candidateRole === 'ambiguous');
    assert.deepEqual(r.lifecycle.at(-2).diagnostic, a);
    for (const event of r.lifecycle.slice(-2)) {
        const name = 'opaque-event-' + String(event.sequence).padStart(3, '0') + '.json';
        assert.deepEqual(require('./evidence/' + name), event);
    }
    assert.equal(r.lifecycle.at(-2).sequence + 1, r.lifecycle.at(-1).sequence);
    assert.equal(r.attribution.phase, 'blocked');
    assert.equal(r.attribution.reason, 'scope');
    const impl = a.revisions.find((f) => f.approvedIndex === 1),
        guide = a.revisions.find((f) => f.approvedIndex === 0);
    assert.equal(guide.origin, 'host-migration');
    assert.equal(impl.origin, 'provider');
    assert(impl.decoded && impl.decoded === impl.normalized && impl.staged === impl.normalized);
    assert(a.guide.approved && a.guide.contentMatch && a.guide.trimEndMatch && !a.mergedMatch);
    assert.equal(a.guide.match, undefined);
    assert.deepEqual(a.rejection, {
        boundary: 'merged-verification',
        category: 'role-change',
        origin: 'provider',
        path: impl.path,
        before: 'subject',
        after: 'ambiguous',
    });
    const other = require('./evidence/named.json').lastDiagnostic;
    assert.notEqual(other.epoch, a.epoch);
    assert.notEqual(other.attempt, a.attempt);

    assert.doesNotMatch(JSON.stringify(r.lifecycle), /\.ts|SKILL\.md|private|return |function |Bearer |sk-/);
});

test('Native wrong-account control never reaches metadata or inference', () => {
    const r = require('./evidence/selector.json');
    assert.deepEqual(r.selector, { lookups: 1, selectorMatch: true, transports: 0 });
    assert.equal(r.stop, 'credential');
    assert.equal(r.meter.gets.length + r.meter.posts.length + r.dispatches, 0);
    assert.equal(r.reservations, 1);
    assert.equal(r.meter.denied, 'credential');
    assert(r.cleaned && !r.success);
});

test('The v4 slot is exclusive across checkout changes and leaves a synthetic v3 slot intact', (t) => {
    const dir = scratch(t),
        approval = require('./approval.json');
    const prior = path.join(
        dir,
        'rose-terra-v3-' + require(process.cwd() + '/scripts/rose-terra-v3/approval.json').pin.sha,
    );
    fs.mkdirSync(prior);
    fs.writeFileSync(path.join(prior, 'attempt.json'), 'existing', { flag: 'wx' });
    const identity = {
        version: approval.version,
        pin: approval.pin,
        approval: require('../rose-terra-v4/preflight.cjs').digest(JSON.stringify(approval)),
    };
    const claimed = claim(dir, identity);
    assert.equal(path.basename(claimed), 'rose-terra-v4-' + approval.pin.sha);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(claimed, 'attempt.json'))).identity, identity);
    assert.throws(() => claim(dir, { ...identity, approval: 'different' }), { code: 'EEXIST' });
    assert.equal(fs.readFileSync(path.join(prior, 'attempt.json'), 'utf8'), 'existing');
});
test('Both positive mocks satisfy the identical live approval rule', () => {
    const direct = require('./evidence/mock.json'),
        named = require('./evidence/named.json');
    assert(direct.liveGuideBytesMatch && named.liveGuideBytesMatch);
    assert.equal(direct.lastDiagnostic.guide.contentMatch, false);
    assert.equal(named.lastDiagnostic.guide.contentMatch, true);
    assert.equal(named.guideFingerprint, direct.guideFingerprint);
    assert.notEqual(named.approvedHashes['/SKILL.md'], direct.approvedHashes['/SKILL.md']);
    assert.equal(named.candidateRole, 'subject');
    assert(
        named.lastDiagnostic.revisions.some(
            (f) =>
                f.approvedIndex === 1 &&
                f.origin === 'provider' &&
                f.decoded &&
                f.decoded === f.normalized &&
                f.normalized === f.staged,
        ),
    );
});
test('Reserve covers Standard input, longest write, full output and one 10% uplift', () => {
    const a = require('./approval.json'),
        p = a.pricing;
    const reserve = Math.ceil(
        ((p.inputCeiling * (p.standardInput + p.write12h) + p.outputCeiling * p.output) * 11) / 10,
    );
    assert.equal(p.regionalFactor, 1.1);
    assert.equal(p.per, 1000000);
    assert.equal(reserve, 476256);
    assert.equal(reserve, p.reserveMicros);
    assert.equal(reserve * a.limits.posts, a.maximumReservedMicros);
    assert(a.maximumReservedMicros <= a.limits.micros && a.limits.micros === 1000000);
});

test('Only the two previously verified guide hashes satisfy the shared predicate', () => {
    const gate = require('./guide.cjs'),
        a = require('./approval.json');
    assert.deepEqual(
        a.guideHashes,
        ['mock', 'named'].map(
            (m) => require('../rose-terra-v4/evidence/' + m + '.json').approvedHashes['/SKILL.md'],
        ),
    );
    for (const mode of ['mock', 'named']) {
        const r = require('./evidence/' + mode + '.json');
        assert.equal(r.selectedGuideHash, r.approvedHashes['/SKILL.md']);
        assert(a.guideHashes.includes(r.selectedGuideHash));
        assert(r.guideMigrationOnly && r.appliedMatchesApproval);
    }
    const rejected = require('./evidence/modified.json');
    assert(rejected.guideMigrationOnly && !rejected.canApply && !rejected.liveGuideBytesMatch);
    assert.equal(rejected.guideFingerprint, a.guideFingerprint);
    assert.equal(rejected.stop, 'guide-denied');
    assert(rejected.versionsUnchanged && rejected.protectedUnchanged && rejected.restored);
    const other = require('../rose-terra-v4/preflight.cjs').digest('other');
    for (const guideHashes of [
        [...a.guideHashes, other],
        [other, a.guideHashes[1]],
        [a.guideHashes[0], a.guideHashes[0]],
    ])
        assert(!gate.approved({ ...a, guideHashes }, true, a.guideFingerprint, 'other'));
    assert(!gate.approved(a, true, a.guideFingerprint, 'other'));
});

test('Two ledger POSTs survive repeated snapshots, replay, omission and conflicting usage after cleanup', (t) => {
    const { fromDisk, sameRevision } = require('./reconcile.cjs');
    const r = require('./evidence/mock.json');
    assert(r.cleaned && r.lifecycle.some((e) => e.replay));
    const dir = scratch(t);
    for (const n of [1, 2])
        fs.copyFileSync(__dirname + '/evidence/mock-debit-' + n + '.json', dir + '/debit-' + n + '.json');
    const snapshots = r.lifecycle.filter((e) => e.diagnostic?.dispatch === 2);
    assert(snapshots.length >= 2);
    const replay = structuredClone(snapshots.at(-1));
    replay.replay = true;
    replay.diagnostic.epoch = 'f'.repeat(32);
    const tag = (d) => ({ attempt: d.attempt, epoch: d.epoch, revision: d.revisions[0].staged });
    const original = tag(snapshots.at(-1).diagnostic);
    assert.equal(sameRevision(original, tag(replay.diagnostic)), null);
    assert.equal(sameRevision(original, original), true);
    assert.equal(sameRevision(original, { ...original, revision: '0'.repeat(32) }), false);
    const check = (lifecycle) => {
        const file = path.join(dir, 'report.json');
        fs.writeFileSync(file, JSON.stringify({ cleaned: true, meter: r.meter, lifecycle }));
        return fromDisk(JSON.parse(fs.readFileSync(file)), dir);
    };
    const full = check([...r.lifecycle, replay]);
    assert.equal(full.physicalPosts, 2);
    assert.equal(full.completedResponses, 2);
    assert.deepEqual(
        full.responses.map((u) => u.dispatch),
        [1, 2],
    );
    assert.deepEqual(full.totals, { input: 34, output: 2, cached: null, cacheWrite: null, reasoning: null });
    assert.equal(full.actualCost, null);
    assert.equal(full.reservedMicros, 952512);
    replay.diagnostic.responses[0].input++;
    for (const omitted of [undefined, [], [...r.lifecycle, replay]]) {
        const missing = check(omitted);
        assert.equal(missing.physicalPosts, 2);
        assert.equal(missing.completedResponses, null);
        assert.equal(missing.attribution, 'attribution-unavailable');
        assert.equal(missing.usage, 'unknown-usage');
        assert.equal(missing.verdict, null);
        assert.equal(missing.actualCost, null);
        assert(Object.values(missing.totals).every((n) => n === null));
    }
    for (const u of replay.diagnostic.responses) u.input = u.output = null;
    const unknown = check([replay]);
    assert.equal(unknown.completedResponses, 2);
    assert.equal(unknown.usage, 'unknown-usage');
    assert.equal(unknown.totals.input, null);
    fs.unlinkSync(dir + '/debit-2.json');
    assert.throws(() => check(r.lifecycle));
});

test('Revision 2 changes only the harness pins and exact guide list', () => {
    const old = require('../rose-terra-v4/approval.json');
    const revised = require('./approval.json');
    const { guideHash, ...unchanged } = old;
    const {
        guideHashes,
        pin: { guide, reconcile, ...pins },
        ...scope
    } = revised;
    assert.deepEqual({ ...scope, pin: { ...pins, driver: old.pin.driver } }, unchanged);
    assert.equal(guideHashes.length, 2);
    assert.equal(guideHashes[0], guideHash);
    // Isolate fingerprint and migration checks even for an allowed digest.
    const sandbox = { module: { exports: {} }, require: () => ({ digest: () => guideHash }) };
    require('node:vm').runInNewContext(fs.readFileSync(__dirname + '/guide.cjs', 'utf8'), sandbox);
    const { approved } = sandbox.module.exports;
    assert(approved(revised, true, old.guideFingerprint, 'synthetic'));
    assert(!approved(revised, false, old.guideFingerprint, 'synthetic'));
    assert(!approved(revised, true, 'wrong', 'synthetic'));
});
