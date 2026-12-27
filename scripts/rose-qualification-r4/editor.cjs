const fs = require('node:fs'),
    path = require('node:path'),
    assert = require('node:assert/strict');
const root = process.cwd();
const pre = require('../rose-terra-v4/preflight.cjs');
pre.runtime();
const guideGate = require('../rose-terra-v4-r2/guide.cjs');
const { reconcileReport } = require('./audit.cjs');
const expected = require('../rose-terra-v4-r2/approval.json');
const lifecycle = require('../rose-terra-v4/lifecycle.cjs');
const controls = require('../rose-terra-v4/controls.cjs');
const previous = root + '/scripts/rose-terra-v3';
const { _electron: electron } = require(root + '/node_modules/playwright');
const { launchElectronApp, closeElectronApp } = require(root + '/tests/e2e/helpers/electronApp');

// Study-specific R3 editor driver. Synthetic answers are isolated to mock profiles.
const adaptive = root + '/tests/longitudinal/adaptive';
const { live } = require(adaptive + '/protocol.json');
const { manifest, hash } = require(adaptive + '/manifest.cjs');

const { execFileSync } = require('node:child_process');
const pins = require('../rose-qualification-r3/production.json');
module.exports = async function editorTrial(spec) {
    const { mode, arm, dir, deadline, metadata, id, sha, features } = spec;
    const real = mode === 'live';
    const astra = require('../rose-qualification-r2/protocol.json').arms.astra;
    const checkTime = () => {
        assert(Date.now() < deadline && !fs.existsSync(dir + '/cancel'));
    };

    const negative = mode === 'ambiguous',
        insufficient = mode === 'insufficient',
        unavailable = mode === 'unavailable';
    const stalled = mode === 'stalled',
        modified = mode === 'modified';
    const named = mode === 'named' || modified || mode === 'stale',
        opaque = mode === 'opaque';
    const interrupted = mode === 'interrupt' ? 1 : mode === 'late' ? 2 : 0,
        unsupported = mode === 'unsupported',
        stale = mode === 'stale';
    const cli = arm === 'astra';
    const provider = cli ? 'codex-cli' : 'openai',
        model = cli ? 'gpt-6.3-astra' : 'gpt-6-luna';
    const setupSlots = cli ? 0 : 1,
        reserve = cli ? 0 : 47626;
    const adapter = cli ? './astra.cjs' : './luna.cjs';

    const checks = require(root + '/scripts/rose-terra-v2/preflight.cjs');
    const snapshotHash = (files) =>
        hash(JSON.stringify(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))));
    let out;
    const report = {
        model,
        provider,
        window: 'editor',
        version: 'rose-r4',
        setupSlots,
        physicalInference: real ? null : 0,
        base: sha,
        id,
        metadata,
        mode,
        stages: [],
        rendererErrors: 0,
        success: false,
        help: 0,
        cost: null,
    };
    let app,
        page,
        editor,
        baseline,
        versions,
        start,
        registered = false;
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    function persist() {
        report.wallMs = Date.now() - start;
        report.lifecycle = lifecycle.read(root, out);
        const file = path.join(out, 'report.json');
        fs.writeFileSync(file + '.tmp', JSON.stringify(report, null, 2) + '\n', { mode: 0o600, flush: true });
        fs.renameSync(file + '.tmp', file);
    }
    async function record(stage) {
        const telemetry = await app.evaluate(() => {
            const events = globalThis.__FDO_E2E_CODING_LIFECYCLE__ || [],
                by = (name) => events.filter((e) => e.event === name);
            const id = (value) => (value === 'gpt-6-luna' ? value : null);
            return {
                validation: by('workspace-file-validation').map(({ kind, path, repairAvailable }) => ({
                    kind,
                    path,
                    repairAvailable,
                })),
                steps: by('sdk-evidence-selection').map((e) => e.step),
                journal: { written: globalThis.roseJournal.written, dropped: globalThis.roseJournal.dropped },
                reservations: globalThis.__FDO_E2E_LIVE_AI_BUDGET__?.used || 0,
                calls: globalThis.roseMeter?.posts.length || 0,
                meter: globalThis.roseMeter,
                sdkSelections: by('sdk-evidence-selection').length,
                sdkSelected: by('sdk-evidence-selection').map(({ ok, selectedContracts }) => ({
                    ok: !!ok,
                    count: Array.isArray(selectedContracts) ? selectedContracts.length : selectedContracts,
                })),
                resolved: [
                    ...new Set(
                        [
                            ...(globalThis.__observedRoutes || []),
                            ...by('request-completed').map((e) => e.responseModel),
                        ]
                            .map(id)
                            .filter(Boolean),
                    ),
                ],

                contexts: by('repair-context').map(({ hits, diagnostic, regressionBlocks }) => ({
                    hits,
                    diagnostic,
                    regressionBlocks,
                })),
                retry: by('provider-routing-retry').length,
                failures: by('request-failed').length,
                execEvents: by('provider-request-dispatched')
                    .filter((e) => e.transport === 'exec')
                    .map(({ launch, requestedModel, effort }) => ({ launch, requestedModel, effort })),
                interruptedExec: by('cli-interrupted').length,
                dispatches: by('provider-request-dispatched').length,
                guideApprovals: by('skill-approved').map((e) => !!e.automatic),
                guideFingerprints: by('skill-approved').map((e) =>
                    /^[a-f0-9]{64}$/.test(e.fingerprint) ? e.fingerprint : null,
                ),
                guideRetries: by('guide-proposal-auto-retry').length,
                responses: by('request-completed').map((e) => ({
                    ms: e.elapsedMs,
                    input: e.inputTokens ?? null,
                    output: e.outputTokens ?? null,
                })),
            };
        });
        if (cli) {
            const launches = fs.readdirSync(out).filter((x) => /^launch[12]$/.test(x));
            assert(!fs.existsSync(out + '/overflow'));
            telemetry.meter.launches = launches.length;
            telemetry.meter.executions = launches.sort().flatMap((_, i) => {
                const file = out + '/dispatch' + (i + 1);
                if (!fs.existsSync(file) || !fs.statSync(file).size) return [];
                const wire = JSON.parse(fs.readFileSync(file));
                return [
                    {
                        dispatch: i + 1,
                        ...wire,

                        sandbox: 'read-only',
                        wireSdk: !!wire.sdk,
                        wireRegression: !!(wire.full || (wire.focused && wire.decimal && wire.check)),
                    },
                ];
            });
            telemetry.calls = launches.length;
        }
        Object.assign(report, telemetry);
        const events = lifecycle.read(root, out);
        report.attribution = events.findLast((e) => e.event === 'repair-phase');
        report.lastDiagnostic = events.findLast((e) => e.diagnostic)?.diagnostic;
        // A refused recovery round has dispatch 0 and carries forward usage.
        // Keep its terminal evidence separate from the last physical dispatch.
        report.lastDispatchDiagnostic = events.findLast((e) => e.diagnostic?.dispatch > 0)?.diagnostic;
        if (stage !== report.stages.at(-1)) report.stages.push(stage);
        console.log(stage, report.calls, report.contexts.length);
        persist();
    }
    const b = (name) => page.getByRole('button', { name, exact: true }).filter({ visible: true }).first();
    const click = async (name) => b(name).click({ timeout: 9000 });
    const issue = async () =>
        editor.evaluate(
            async () => (await window.electron.aiCodingAgent.pluginIssues({ op: 'list' })).issues[0],
        );

    const files = async () =>
        editor.evaluate(() => {
            const api = window.__editorTestApi;
            return Object.fromEntries(
                api
                    .getState()
                    .filesKeys.filter((p) => p.startsWith('/') && !/^\/(node_modules|dist)\//.test(p))
                    .map((p) => [p, api.getFileContent(p)])
                    .filter(([, v]) => typeof v === 'string'),
            );
        });
    async function fileVersions() {
        return editor.evaluate(
            (paths) => paths.map((p) => window.__editorTestApi.getFileVersion(p)),
            Object.keys(baseline),
        );
    }
    async function draft() {
        return editor.evaluate(() => {
            const runs = Object.keys(localStorage)
                .filter((k) => k.startsWith('fdo.pluginIssueRepair.v1.'))
                .flatMap((k) => Object.values(JSON.parse(localStorage.getItem(k))));
            return runs.find((r) => r.repairReport);
        });
    }
    const runTests = async () =>
        editor.evaluate(
            async (latestContent) => {
                const r = await window.electron.plugin.runTests({ latestContent });
                return {
                    ok: r.success,
                    results: r.results?.map((t) => ({
                        name: t.name,
                        pass: t.passed,
                        skip: t.skipped || t.todo,
                    })),
                    error: r.error?.slice(0, 160),
                };
            },
            await files(),
        );
    async function waitFor(check, label, ms = 20000) {
        const deadline = Math.min(Date.now() + ms, spec.deadline);
        do {
            checkTime();
            if (await check()) return;
            await sleep(300);
        } while (Date.now() < deadline);
        throw Error('Timeout waiting for ' + label);
    }
    async function proposal(num, baseline) {
        const region = page.getByRole('region', { name: 'Regression tests' });
        await region
            .getByText(/\d+ selected/)
            .first()
            .waitFor({ timeout: 8000 });
        if (!(await region.getByText('decimal.test.ts', { exact: true }).isVisible()))
            await click('Manage test context');
        await region.getByText('decimal.test.ts', { exact: true }).waitFor({ timeout: 3000 });
        await region.evaluate((node) => node.scrollIntoView({ block: 'center' }));
        await sleep(450);
        await page.mouse.move(1, 1);
        await record('Automatic selection ' + num);
        await waitFor(async () => await b('Review brief').isEnabled(), 'available assistant');
        await click('Review brief');
        await click('Confirm linked task');
        await record('Confirmed ' + num);
        const sentAt = Date.now();
        let guideStarted = false,
            last = '',
            heartbeat = 0;
        await waitFor(
            async () => {
                if (Date.now() - heartbeat > 20000) {
                    heartbeat = Date.now();
                    await record('Waiting ' + num);
                }
                const i = await issue(),
                    current = i.attempts.at(-1);
                if (!current || i.attempts.length < num) {
                    if (Date.now() - sentAt > 10000) throw Error('No linked attempt after confirm');
                    return false;
                }
                const label = [i.status, current.status, i.attempts.length].join('/');
                if (label !== last) {
                    last = label;
                    await record('Host ' + label);
                }
                if (
                    i.status === 'needs_review' &&
                    current.status === 'completed' &&
                    i.attempts.length === num
                )
                    return true;
                const input = page
                    .getByRole('dialog', { name: 'Developer input' })
                    .getByRole('textbox', { name: 'Your answer', exact: true });
                if (await input.isVisible()) {
                    report.stop = 'developer input';
                    throw Error('paused');
                }
                if ((await b('Review SKILL.md and resume').isVisible()) && !guideStarted) {
                    guideStarted = true;
                    await record('SDK preflight ' + num);
                    await click('Review SKILL.md and resume');
                    await sleep(800);
                    return false;
                }
                const approval = page.getByTestId('approve-plugin-guide');
                if (await approval.isVisible()) throw Error('Only automatic guide migration is in scope');
                if (
                    ['failed', 'stopped'].includes(current.status) &&
                    !(await b('Review SKILL.md and resume').isVisible())
                ) {
                    if (!guideStarted && !negative && !insufficient) {
                        await b('Review SKILL.md and resume')
                            .waitFor({ timeout: 7000 })
                            .catch(() => {});
                    } else await sleep(900);
                    if (await b('Review SKILL.md and resume').isVisible()) return false;
                    await record('Host stopped');
                    report.canApply =
                        (await b('Apply proposed changes').isVisible()) &&
                        (await b('Apply proposed changes').isEnabled());
                    report.stop = report.attribution?.reason === 'scope' ? 'scope' : 'interrupted';
                    persist();
                    return true;
                }
                return false;
            },
            'proposal ' + num,
            720000,
        );
        assert.deepEqual(await files(), baseline, 'Staged proposal changed the workspace');
        if (report.stop) return;
        // Issue state can arrive one frame before the companion switches to Review.
        await readReview();
        await record('Proposal observed');
        let navigating = false;
        await waitFor(async () => {
            if (await b('Apply proposed changes').isVisible()) return true;
            if (navigating) return false;
            for (const control of [
                b('Review changes'),
                b('Open review'),
                page.getByRole('tab', { name: 'Review', exact: true }).first(),
            ]) {
                if ((await control.isVisible()) && (await control.isEnabled())) {
                    navigating = await control.click({ timeout: 1500 }).then(
                        () => true,
                        () => false,
                    );
                    break;
                }
            }
            return false;
        }, 'review');

        await record('Staged ' + num);
    }

    async function readReview() {
        const run = await draft(),
            r = run?.repairReport;

        if (r) {
            const { requests, tokens, transports, diagnostics, elapsed, unpriced, cost } = r.balance || {};
            report.review = {
                revision: r.presented?.revision,
                responseId: r.presented?.response?.id,
                ready: r.phase === 'ready',
                round: r.round,
                ...(r.search && {
                    search: Object.fromEntries(
                        [
                            'evaluated',
                            'selected',
                            'gained',
                            'timedOutDrafts',
                            'synthesized',
                            'algorithmSelections',
                            'probes',
                            'ambiguous',
                            'counterexamples',
                        ]
                            .filter((k) => Number.isSafeInteger(r.search[k]))
                            .map((k) => [k, r.search[k]]),
                    ),
                }),
                independent: r.independent?.status === 'passed',
                ...(r.independent && {
                    receipt: {
                        reason: r.independent.reason,
                        seed: r.independent.seed,
                        revision: r.independent.revision,
                        baseline: r.independent.baseline,
                        staged: r.independent.staged,
                        groups: r.independent.criteria.map(({ count, baseline, status }) => ({
                            count,
                            baseline,
                            status,
                        })),
                    },
                }),
                localEdit: !!r.receipt?.localEdit,
                requests,
                tokens,
                elapsed,
                unpriced,
                reservedUsd: unpriced ? null : cost,
                transports,
                diagnostics,
                observations: r.decisions?.map(({ observation: o, broken, independentFailures }) => ({
                    broken,
                    independentFailures,
                    passed: o?.passed,
                    total: o?.total,
                    discarded: !!o?.discarded,
                })),
            };
        }
        return run;
    }
    async function holdout(after) {
        const independent = await editor.evaluate(async (latestContent) => {
            latestContent['/independent.test.ts'] = `import {test} from 'node:test';
import assert from 'node:assert/strict';
import {add} from './logic';
test('Independent signed hundredths',()=>{
 for (const scale of [100,1000]) for(let a=-100;a<=100;a++)for(let b=-100;b<=100;b++)assert.equal(add(a / scale, b / scale),(a+b)/scale);
});`;
            const r = await window.electron.plugin.runTests({ latestContent });
            return {
                ok: r.success,
                count: r.results?.length,
                holdout:
                    r.results?.find((t) => t.name === 'Independent signed hundredths')?.passed === true &&
                    r.results.every((t) => t.passed && !t.skipped && !t.todo),
            };
        }, after);

        return independent.ok && independent.holdout && independent.count === 18;
    }
    function checkTransport() {
        assert.ok(report.calls > 0 && report.calls <= 2);
        assert.ok(
            report.contexts.some(
                (c) =>
                    !c.diagnostic &&
                    c.hits &&
                    ((c.hits[0] && c.regressionBlocks > 0) || (c.hits[3] && (c.hits[1] || c.hits[2]))),
            ),
        );
        assert.ok(report.contexts.every((c) => c.hits && !c.hits.slice(4).some(Boolean)));
        assert.equal(report.initial.failed, 4);
        assert.equal(report.reservations, report.calls + setupSlots);
        assert.equal(report.dispatches, report.calls);
        assert.equal(report.contexts.length, report.calls);
        assert.equal(report.meter.denied, null);
        assert.equal(report.retry, 0);
        assert.equal(report.guideApprovals.length, 1);
        assert(report.guideApprovals.every(Boolean));
        assert.equal(report.failures, 0);
        assert.equal(report.review.requests, report.calls);
        assert.equal(report.journal.dropped, 0);
        const d = report.lastDiagnostic;
        const implementation = d.revisions.find((f) => f.approvedIndex === 1);
        assert(d.attempt && d.epoch && d.mergedMatch && d.baselineMatch && d.guide.approved && d.guide.match);
        assert(
            implementation.origin === 'provider' &&
                implementation.decoded &&
                implementation.decoded === implementation.normalized &&
                implementation.normalized === implementation.staged,
        );

        assert.equal(report.review.transports, 0);
        assert.equal(report.review.diagnostics, 0);
        assert.equal(report.guideRetries, 0);
        assert(report.sdkSelected.length >= report.calls && report.sdkSelected.every((e) => e.ok));
        assert.equal(report.meter.reservedMicros, report.calls * reserve);
        assert.equal(report.responses.length, report.calls);
        assert(report.responses.every((u) => u.output == null || u.output <= 8192));
        assert.deepEqual(
            report.review.observations.map((o) => [o.passed, o.total, o.discarded]),
            real
                ? [
                      ...report.review.observations.slice(0, -1).map((o) => [o.passed, 17, false]),
                      [17, 17, false],
                  ]
                : [...(named ? [] : [[15, 17, false]]), [17, 17, false]],
        );
        assert.equal(report.review.observations.length, report.calls);
        if (cli) {
            assert.deepEqual(report.resolved, []);
            const launch = d.launches.at(-1);
            assert(
                launch.review &&
                    launch.review === report.review.revision &&
                    launch.id === report.review.responseId,
            );
            assert.equal(d.launches.length, report.calls);
            assert(
                d.launches.every((l, i) => l.id === report.execEvents[i].launch && l.status === 'completed'),
            );
            if (!real) assert(report.calls === (named ? 1 : 2));
            assert(report.meter.executions.every((e) => e.bytes > 0 && e.bytes <= 96000));
            assert(!report.review.search?.selected && !report.review.localEdit);
            return;
        }
        assert.deepEqual(report.resolved, [model]);
        if (!real) assert.equal(report.calls, named ? 1 : 2);
        assert(!report.review.search?.selected && !report.review.localEdit);
        assert(report.meter.posts.every((r) => r.bytes === r.receivedBytes));
        assert(
            report.meter.posts.every(
                (r, i) =>
                    r.status === 200 &&
                    r.context &&
                    r.sdk &&
                    r.wireSdk &&
                    r.wireRegression &&
                    r.dispatch === i + 1,
            ),
        );
    }
    async function run() {
        assert(
            [
                'live',
                'badguide',
                'cancelled',
                'mock',
                'named',
                'modified',
                'opaque',

                'ambiguous',
                'unavailable',
                'unsupported',
                'interrupt',
                'late',
                'stale',
                'insufficient',
                'stalled',
            ].includes(mode),
        );
        checkTime();
        assert(cli || (arm === 'luna' && !unsupported));

        assert.ok(
            !process.env.CI &&
                !process.env.DEBUG &&
                !process.env.PWDEBUG &&
                !Object.keys(process.env).some((k) =>
                    /^(FDO_|ELECTRON_|OPENAI_|NODE_OPTIONS|NODE_DEBUG|SSLKEYLOGFILE)/.test(k),
                ),
        );
        assert(/^\/private\/tmp\/rose-q4\.[a-zA-Z0-9]+\/home$/.test(process.env.HOME));
        assert.equal(process.env.CODEX_HOME, path.resolve(process.env.HOME, '../empty'));
        assert.deepEqual(fs.readdirSync(process.env.CODEX_HOME), real && cli ? ['auth.json'] : []);
        for (const [file, digest] of Object.entries(pins.files))
            assert.equal(hash(fs.readFileSync(file)), digest, file);
        const dependencies = pre.dependencies(root);
        assert.equal(require(root + '/node_modules/@anikitenko/fdo-sdk/package.json').version, '1.16.1');
        assert.equal(require(root + '/node_modules/registry-typescript').version, '6.0.3');
        assert.equal(require(root + '/node_modules/typescript/package.json').version, '7.1.2');
        assert.equal(
            require(root + '/packages/registry-typescript/node_modules/typescript/package.json').version,
            '6.0.3',
        );
        const { providerProfile } = require(root + '/scripts/rose-terra-v1/fixture.cjs').loadSource(
            'src/utils/ai/gateway/providerProfile.js',
        );
        assert.equal(providerProfile({ provider, model }).context, 32768);
        const identity = await manifest();
        report.manifest = hash(JSON.stringify(identity));
        report.implementation = identity.implementation;
        report.protocol = identity.protocol;
        const pin = (report.pin = {
            sha,
            dependencies,
            suite: hash(fs.readFileSync(adaptive + '/rose.fdo-eval')),
            sdk: '1.16.1',
            lifecycle: hash(fs.readFileSync(require.resolve('../rose-terra-v4/lifecycle.cjs'))),
            controls: hash(fs.readFileSync(require.resolve('../rose-terra-v4/controls.cjs'))),
            manifest: report.manifest,
            build: pre.build(root),
            lock: hash(fs.readFileSync('package-lock.json')),
            guide: hash(fs.readFileSync(require.resolve('../rose-terra-v4-r2/guide.cjs'))),
            reconcile: hash(fs.readFileSync(require.resolve('../rose-qualification-r3/reconcile.cjs'))),
            driver: hash(fs.readFileSync(__filename)),
            broker: hash(fs.readFileSync(require.resolve(adapter))),
            preflight: hash(fs.readFileSync(require.resolve('../rose-terra-v4/preflight.cjs'))),
        });
        {
            for (const k of Object.keys(expected.pin))
                if (!['sha', 'driver', 'broker', 'reconcile', 'manifest', 'build'].includes(k))
                    assert.deepEqual(pin[k], expected.pin[k], k);
            assert.deepEqual(pin.build, pins.build);
            assert.equal(pin.manifest, pins.manifest);
            assert(guideGate.exactPins(expected));
        }
        const { timeoutMs, replyTokens } = live.budget;
        const requests = setupSlots + (insufficient ? 1 : 2);
        report.limits = {
            host: requests,
            repair: 2,
            micros: cli ? null : 100000,
            replyTokens,
            timeoutMs,
            activeMs: live.budget.activeMs,
            reservedTokens: live.budget.reservedTokens,
        };
        report.policy = { mode: 'solo', checks: true, retry: true, secondary: '' };
        const frozen = require(previous + '/approval.json');

        assert.equal(report.protocol, require(previous + '/evidence/manifest.json').protocol);
        for (const key of ['title', 'expected', 'scope']) assert.equal(live[key], frozen[key]);
        assert.deepEqual(report.policy, frozen.policy);
        assert.equal(pin.lock, frozen.pin.lock);
        assert.equal(identity.sdk, require(previous + '/evidence/manifest.json').sdk);
        process.env.FDO_E2E_LAUNCH_RETRIES = '1';
        report.bridges = await pre.smoke(root);
        console.log('Isolated bridge reads passed');
        app = await launchElectronApp(electron, {
            isolatedUserDataDir: true,
            offlineRegistry: true,
            env: {
                FDO_E2E_LIVE_AI: '1',
                FDO_TEST_AI_PROVIDER: provider,
                FDO_TEST_AI_MODEL: model,
                FDO_TEST_AI_REQUEST_CEILING: String(requests),
                FDO_TEST_AI_MAX_REQUESTS: String(requests),
                FDO_E2E_LIVE_AI_TIMEOUT_MODE: 'fixed',
                FDO_E2E_LIVE_AI_TIMEOUT_MS: String(timeoutMs),
                FDO_E2E_CODING_MAX_OUTPUT_TOKENS: String(replyTokens),
            },
        });
        const home = await app.firstWindow();
        await app.evaluate(() => {
            globalThis.__FDO_E2E_DISPATCH_MARKERS__ = [
                'Add signed decimal tenths',
                '"check":"/decimal.test.ts","line":',
                '"publicBaselineCheck":"/decimal.test.ts","line":',
                'Focused failure evidence',
                'File: /palette.test.ts',
                '"/palette.test.ts","line":',
                'UNRELATED_PALETTE_147',
                'Displayed decimal reference',
                '9.876543210123456',
                'Independent signed hundredths',
                '-8.101,0.2195',
            ];
        });
        report.setup = 'bridge';
        await pre.homeRead(home);
        out = dir;
        start = spec.start;
        registered = true;
        persist();
        const handle = require('node:crypto').randomUUID();
        await app.evaluate(lifecycle.observe, { root, out });
        await app.evaluate(require('./admission.cjs'), { dir, arm, deadline, guide: expected, mode, id });
        const executable = real ? astra.executable : out + '/codex';
        if (cli) {
            if (!real)
                execFileSync('/usr/bin/clang', [
                    ...(interrupted ? ['-DINTERRUPT=' + interrupted] : []),
                    '-DROOT="' + out + '"',
                    require.resolve('../rose-qualification-r3/mock.c'),
                    '-o',
                    executable,
                ]);
            const binary = hash(fs.readFileSync(executable));
            if (real) assert.equal(binary, astra.sha256);
            await app.evaluate(require(adapter), { dir, binary, mode, executable, features, metadata });
        } else await app.evaluate(require(adapter), { mode, handle, dir, deadline, metadata, interrupted });
        checkTime();
        report.setup = 'addAssistant';
        const configure = () =>
            home.evaluate(
                ({ provider, model, handle, executablePath }) =>
                    window.electron.settings.ai.addAssistant({
                        provider,
                        model,
                        ...(executablePath
                            ? { executablePath, reasoningEffort: 'medium' }
                            : { apiKey: handle }),
                        purpose: 'coding',
                        name: 'Rose validation',
                        default: true,
                        defaultThinkingMode: 'auto',
                    }),
                { provider, model, handle, executablePath: cli ? executable : null },
            );
        if (unavailable || unsupported) {
            await assert.rejects(
                configure,
                unsupported ? /reasoning effort/ : cli ? /selectable catalog/ : Error,
            );
            if (!cli) assert.equal(await app.evaluate(() => globalThis.roseMeter.denied), 'model');
            assert(
                await home.evaluate(async () => !(await window.electron.settings.ai.getAssistants()).length),
            );
            report.stop = 'catalog';
            await record('Catalog refused');
            return;
        }
        await configure();
        report.setup = 'getAssistants';
        assert(
            await home.evaluate(
                ({ provider, model }) => {
                    return window.electron.settings.ai
                        .getAssistants()
                        .then(
                            (a) =>
                                a.length === 1 &&
                                a[0].model === model &&
                                a[0].provider === provider &&
                                (provider === 'codex-cli'
                                    ? a[0].reasoningEffort === 'medium'
                                    : a[0].hasApiKey) &&
                                !a[0].apiKey,
                        );
                },
                { provider, model },
            ),
        );
        const setup = await app.evaluate(() => globalThis.roseMeter);
        assert(!setup.denied);
        if (!cli) assert(setup.listed && setup.retrieved && !setup.posts.length);
        assert.equal(await app.evaluate(() => globalThis.__FDO_E2E_LIVE_AI_BUDGET__?.used || 0), setupSlots);
        if (cli) {
            const catalog = await home.evaluate(
                async ({ model, executable }) =>
                    (
                        await window.electron.settings.ai.getAvailableModels(
                            'codex-cli',
                            '',
                            undefined,
                            undefined,
                            executable,
                        )
                    ).some((x) => x.value === model && x.efforts?.includes('medium')),
                { model, executable },
            );
            assert(catalog);
            report.catalog = true;
        }
        if (metadata) {
            report.setup = 'metadata';
            await record('Metadata verified');
            return;
        }
        await app.evaluate(() => {
            globalThis.roseMeter.phase = 'repair';
        });
        report.setup = 'configured';
        await record('Configured');
        const open = app.waitForEvent('window');
        await home.evaluate(() =>
            window.electron.system.openEditorWindow({ name: 'Rose Calculator', template: 'utility' }),
        );
        editor = page = await open;

        const observe = (p) => p.on('pageerror', () => report.rendererErrors++);
        observe(page);
        await editor.waitForFunction(
            () =>
                window.__editorTestApi?.getState().workspaceTreeIds.includes('/render.tsx') &&
                !window.__editorTestApi.getState().nodeModulesLoading,
        );
        await editor.evaluate(
            (policy) => localStorage.setItem('fdo:assistant-policy:v1', JSON.stringify(policy)),
            report.policy,
        );
        await editor.evaluate(() => {
            const api = window.__editorTestApi;
            api.createFile(
                '/logic.ts',
                'export function add(a: number, b: number): number { return a + b; }\n\n' +
                    api.getFileContent('/logic.ts'),
            );
        });
        const cases = require(root + '/tests/fixtures/plugin-issues/decimal-regression.cjs');
        await editor.evaluate((cases) => window.__editorTestApi.createFile('/decimal.test.ts', cases), cases);

        await editor.evaluate(() =>
            window.__editorTestApi.createFile(
                '/palette.test.ts',
                "import {test} from 'node:test';\ntest('palette',()=>{}); // UNRELATED_PALETTE_147\n",
            ),
        );
        if (negative) {
            // Independent negative control. A second, opaque use of the same import
            // in a separate verification helper, with no change to any frozen test.
            await editor.evaluate(() =>
                window.__editorTestApi.createFile(
                    '/test-helpers.ts',
                    "import {add} from './logic'; const opaque=(x: number)=>x; opaque(add(3,4));",
                ),
            );
        }
        baseline = await files();
        if (!real) {
            const implementation = baseline['/logic.ts'];
            await app.evaluate(require(previous + '/synthetic.cjs'), { implementation, stalled });
            if (named || opaque) {
                const candidate = await app.evaluate(controls.namedAnswer, { implementation, opaque });
                report.candidateRole = checks.role({ ...baseline, '/logic.ts': candidate });
                assert.equal(report.candidateRole, opaque ? 'ambiguous' : 'subject');
            }
            // ElectronApplication.evaluate supplies Electron first and the argument second.
            report.scriptedHashes = [];
            for (const n of [1, 2]) {
                const text = await app.evaluate((_, n) => globalThis.syntheticAnswer(n), n);
                report.scriptedHashes.push(hash(text));
                if (!cli) continue;
                fs.writeFileSync(out + '/answer' + n, text, { flag: 'wx', mode: 0o600 });
                fs.writeFileSync(
                    out + '/event' + n,
                    JSON.stringify({
                        type: 'item.completed',
                        item: { type: 'agent_message', phase: 'final_answer', text },
                    }),
                    { flag: 'wx', mode: 0o600 },
                );
            }
            if (!named && !opaque) assert.notEqual(...report.scriptedHashes);
        }
        report.baselineHashes = Object.fromEntries(
            Object.entries(baseline).map(([name, body]) => [name, hash(body)]),
        );
        if (!negative) assert.deepEqual(report.baselineHashes, frozen.baselineHashes);
        versions = await fileVersions();
        report.role = checks.role(baseline);
        assert.equal(report.role, negative ? 'ambiguous' : 'subject');
        assert.equal(baseline['/decimal.test.ts'], cases);
        const learning = await editor.evaluate(async () => {
            const mem = window.electron.aiCodingAgent.memory;
            const state = await mem({ op: 'read' });
            if (state.error) return false;
            const active = state.enabled
                ? state
                : await mem({ op: 'configure', enabled: true, token: state.token });
            if (!active.capture) await mem({ op: 'learning', enabled: true, token: active.token });
            return !!(await mem({ op: 'captureState' })).capture;
        });

        assert.ok(learning);
        const initial = await runTests();
        report.initial = {
            total: initial.results?.length,
            failed: initial.results?.filter((t) => !t.pass).length,
        };
        await record('Baseline');
        assert.equal(initial.results?.length, 17);
        assert.ok(
            !initial.ok && initial.results?.some((t) => t.name === 'Decimal addition 0.1 + 0.2' && !t.pass),
            'Expected the decimal regression to fail',
        );
        await editor.getByRole('tab', { name: 'AI Coding Assistant' }).click({ modifiers: ['Shift'] });
        const suiteFile = path.join(adaptive, 'rose.fdo-eval');
        await app.evaluate(({ dialog }, file) => {
            dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
        }, suiteFile);
        await click('Agent settings');
        await click('Contracts');
        await click('Import suite');
        await b('Run preview').waitFor({ timeout: 5500 });
        await click('Run preview');
        await page.getByText(/of 7 criteria passed/).waitFor({ timeout: 7500 });

        await record('Private preview');
        await click('Activate suite');
        await page
            .getByRole('alertdialog')
            .getByRole('button', { name: 'Activate suite' })
            .click({ timeout: 6000 });
        await page.getByText(/Suite activated/).waitFor({ timeout: 6000 });
        const { active } = await editor.evaluate(() =>
            window.electron.aiCodingAgent.evaluations({ op: 'read' }),
        );
        assert.equal(
            active.criteria.reduce((n, row) => n + row.count, 0),
            407,
        );
        assert.equal(active.seed, 160721);

        report.independentCases = 407;
        await record('Suite activated');
        if (mode === 'cancelled') {
            fs.writeFileSync(dir + '/cancel', JSON.stringify({ at: Date.now() }), {
                flag: 'wx',
                mode: 0o600,
                flush: true,
            });
            report.stop = 'cancelled';
            return;
        }
        assert.deepEqual(await files(), baseline);
        await click('Issues');
        await click('New issue');
        await page.getByLabel('Title', { exact: true }).fill(live.title);
        await page.getByLabel('Acceptance criteria', { exact: true }).fill(live.expected);
        await page.getByLabel('File paths', { exact: true }).fill(live.scope);
        await click('Save issue');
        await click('Open issue');
        await click('Ask AI to fix');

        const sent = Date.now();
        try {
            await proposal(1, baseline);
        } finally {
            report.repairMs = Date.now() - sent;
        }
        if (report.stop) return;
        const run = await readReview();
        report.canApply = await b('Apply proposed changes').isEnabled();
        await record('Review');
        checkTransport();
        if (!report.canApply) {
            report.stop = 'blocked';
            report.nextReview = await b('Request changes').isVisible();
            return;
        }
        assert.ok(report.review?.ready && report.review.independent);
        assert.ok(
            !(
                report.review.elapsed > live.budget.activeMs ||
                report.review.requests > 2 ||
                report.review.tokens > live.budget.reservedTokens
            ),
        );
        const staged = { ...baseline };
        for (const f of run.proposal) {
            assert.ok(['/logic.ts', '/SKILL.md'].includes(f.path));
            staged[f.path] = f.content;
        }
        assert.notEqual(staged['/logic.ts'], baseline['/logic.ts']);
        const receipt = report.review.receipt;
        assert.equal(receipt.revision, frozen.contract);
        assert.equal(receipt.reason, 'measured');
        assert.equal(receipt.seed, 160721);
        assert.equal(receipt.groups.length, 7);
        assert.equal(
            receipt.groups.reduce((n, g) => n + g.count, 0),
            407,
        );
        assert(receipt.groups.every((g) => g.status === 'passed'));
        assert.equal(receipt.baseline, snapshotHash(baseline));
        assert.equal(receipt.staged, snapshotHash(staged));
        if (!real) {
            const correction = await app.evaluate(() =>
                JSON.parse(globalThis.syntheticAnswer(2)).lines.join('\n'),
            );
            assert.equal(
                staged['/logic.ts'],
                named ? correction : baseline['/logic.ts'].replace(/^export function add[^\n]+/, correction),
            );
            report.exactScriptedCorrection = true;
        }
        assert.notEqual(staged['/SKILL.md'], baseline['/SKILL.md']);
        {
            const fingerprint = await app.evaluate(
                () =>
                    globalThis.__FDO_E2E_CODING_LIFECYCLE__.findLast(
                        (e) => e.event === 'skill-approved' && e.automatic,
                    )?.fingerprint,
            );
            assert.match(fingerprint, /^[a-f0-9]{64}$/);
            // Negative control changes only the harness copy, never the host draft.
            const proposal = modified
                ? run.proposal.map((f) => (f.path === '/SKILL.md' ? { ...f, content: f.content + ' ' } : f))
                : run.proposal;
            const guides = proposal.filter((f) => f.path === '/SKILL.md');
            assert.equal(guides.length, 1);
            const bytes = guides[0].content;
            report.guideMigrationOnly = checks.approvedGuide(baseline, proposal, fingerprint);
            assert(
                report.guideApprovals.length === 1 &&
                    report.guideApprovals.every(Boolean) &&
                    report.guideFingerprints.every((f) => f === fingerprint),
            );
            report.guideFingerprint = fingerprint;
            report.liveGuideBytesMatch = guideGate.approved(
                expected,
                report.guideMigrationOnly,
                fingerprint,
                bytes,
            );
            if (!report.liveGuideBytesMatch) {
                report.stop = 'guide-denied';
                report.canApply = false;
                await record('Guide denied');
                return;
            }
            assert.equal(bytes, staged['/SKILL.md']);
            report.selectedGuideHash = hash(bytes);
        }
        assert.deepEqual(await fileVersions(), versions);
        report.preflight = await holdout(staged);
        assert.ok(report.preflight);
        assert.equal((await issue()).attempts.length, 1);
        assert.deepEqual(await files(), baseline);
        assert.equal(report.rendererErrors, 0);
        report.approvedHashes = Object.fromEntries(
            Object.entries(staged).map(([name, body]) => [name, hash(body)]),
        );
        assert.equal(
            snapshotHash({
                ...baseline,
                ...Object.fromEntries((await draft()).proposal.map((f) => [f.path, f.content])),
            }),
            receipt.staged,
        );
        if (stale) {
            const attempt = (await issue()).attempts.at(-1).id;
            const denied = await editor.evaluate(
                async ({ attempt, baseline, policy, revision }) => {
                    const probe = (reviewRevision) =>
                        window.electron.aiCodingAgent.gatewayTask({
                            op: 'checkIndependent',
                            workspaceId: window.__editorTestApi.getState().sandboxName,
                            workspaceFiles: Object.entries(baseline).map(([path, content]) => ({
                                path,
                                content,
                            })),
                            repairPolicy: policy,
                            issueAttempt: attempt,
                            reviewRevision,
                            proposal: [{ path: '/decimal.test.ts', content: '' }],
                        });
                    // With the current revision this same read-only probe must reach the next gate.
                    const current = await probe(revision);
                    if (
                        current.success !== false ||
                        current.error !== 'Verification inputs changed. Review a fresh repair.'
                    )
                        return false;
                    const response = await probe('0'.repeat(64));
                    return (
                        response.success === false &&
                        response.error === 'Review the saved proposal in its original workspace.'
                    );
                },
                { attempt, baseline, policy: run.repairPolicy, revision: report.review.revision },
            );
            assert(denied);
            report.stop = 'stale';
            await record('Stale review refused');
            return;
        }
        if (real) {
            // No editing or guidance. Human approval names this one measured candidate.
            const ticket = {
                id,
                arm,
                attempt: spec.attempt,
                approval: spec.approval,
                review: report.review.revision,
                staged: receipt.staged,
                guide: report.selectedGuideHash,
                scope: ['/logic.ts', '/SKILL.md'],
            };
            fs.writeFileSync(dir + '/review.json', JSON.stringify(ticket), {
                flag: 'wx',
                mode: 0o600,
                flush: true,
            });
            await waitFor(
                async () => {
                    checkTime();
                    return fs.existsSync(dir + '/apply.json');
                },
                'explicit review',
                deadline - Date.now(),
            );
            const file = dir + '/apply.json',
                st = fs.lstatSync(file);
            assert(st.isFile() && st.uid === process.getuid() && (st.mode & 0o077) === 0);
            assert.deepEqual(JSON.parse(fs.readFileSync(file)), { ...ticket, approve: true });
            assert.deepEqual(await files(), baseline);
            assert.deepEqual(await fileVersions(), versions);
            const latest = await draft();
            assert.equal(latest.repairReport.presented.revision, ticket.review);
            assert.deepEqual(latest.proposal, run.proposal);
        }
        checkTime();
        await record('Apply approved');
        checkTime();
        await click('Apply proposed changes');
        await waitFor(
            async () => {
                const approve = page
                    .getByRole('button', { name: /^Approve$|^Apply and continue$|^Allow once$|^Continue$/ })
                    .first();
                if (!real && (await approve.isVisible())) await approve.click({ timeout: 3000 });
                return (
                    (await b('Record manual check').isVisible()) ||
                    (await b('Add failed checks to feedback').isVisible())
                );
            },
            'validated apply',
            45000,
        );
        assert.ok(await b('Record manual check').isVisible(), 'Fresh checks rejected Apply');
        assert.notEqual((await issue()).status, 'closed');
        const after = await files();
        const changed = [...new Set([...Object.keys(baseline), ...Object.keys(after)])].filter(
            (k) => baseline[k] !== after[k],
        );
        report.changed = changed;
        assert.deepEqual(after, staged);
        assert.equal(hash(after['/SKILL.md']), report.selectedGuideHash);
        assert.equal(snapshotHash(after), receipt.staged);
        const appliedVersions = await fileVersions();
        assert(
            Object.keys(baseline).every(
                (name, i) => changed.includes(name) || versions[i] === appliedVersions[i],
            ),
        );
        report.protectedVersionsUnchanged = true;
        report.appliedMatchesApproval = true;
        assert.deepEqual(
            changed.filter((p) => p !== '/SKILL.md'),
            ['/logic.ts'],
        );
        if (changed.includes('/SKILL.md')) assert(report.guideApprovals.length > 0);
        assert.equal(after['/decimal.test.ts'], cases);
        assert.ok(
            changed.includes('/logic.ts') && changed.every((p) => ['/logic.ts', '/SKILL.md'].includes(p)),
        );

        assert.equal(staged['/logic.ts'], after['/logic.ts']);
        const tests = await runTests();
        report.publicPassed = tests.results?.filter((t) => t.pass && !t.skip).length;
        assert.ok(tests.ok && report.publicPassed === 17);
        const repeated = await editor.evaluate(async (source) => {
            const api = window.electron.aiCodingAgent;
            const { revision } = await api.evaluations({ op: 'read' });
            const { results } = await api.evaluations({ op: 'preview', revision, source });
            return { revision, results };
        }, after['/logic.ts']);
        assert.equal(repeated.revision, receipt.revision);
        assert.deepEqual(repeated.results, Array(7).fill('passed'));
        report.freshPrivateCases = 407;
        report.grid = await holdout(after);
        assert.ok(report.grid);
        report.signedPairs = { before: 80802, after: 80802 };
        await record('Applied and independently checked');
        assert.ok(await b('Verify and close').isDisabled());
        assert.equal(await page.getByText(/Another task is working on this workspace/).count(), 0);
        const manual = page.getByLabel(/Manual check for/);
        for (let i = 0; i < (await manual.count()); i++) {
            checkTime();
            await manual
                .nth(i)
                .fill(
                    'The host test runner passed the decimal, precision, integer and starter tests on the applied files.',
                );
            await page.getByRole('button', { name: 'Record manual check', exact: true }).nth(i).click();
            await sleep(220);
        }
        checkTime();
        await click('Confirm expected behavior');
        await click('Verify and close');
        await waitFor(async () => (await issue()).status === 'closed', 'closed issue');
        await b('Reopen issue').waitFor();
        await b('Reopen issue').scrollIntoViewIfNeeded();
        await record('Verified and closed');
        await click('Reopen issue');
        await waitFor(async () => (await issue()).status === 'open', 'reopened issue');
        await waitFor(async () => await b('Verify and close').isDisabled(), 'historical verification');
        assert.deepEqual(await files(), after);

        await page
            .getByText(/Previous verification is historical/)
            .first()
            .waitFor({ timeout: 5000 });
        await record('Reopened with historical evidence');
        assert.equal(report.rendererErrors, 0);
        checkTransport();
        checkTime();
        report.verified = true;
    }
    async function finish() {
        if (!registered) {
            if (app) await closeElectronApp(app);
            process.exitCode = 1;
            return;
        }
        try {
            if (baseline) {
                if (!report.stages.includes('Apply approved')) {
                    report.versionsUnchanged =
                        JSON.stringify(versions) === JSON.stringify(await fileVersions());
                }
                if (!report.verified) {
                    report.budgetStop = await page.evaluate(() =>
                        document.body.innerText.includes('at least 2 requests needed, 1 remaining'),
                    );
                    if (report.budgetStop) report.stop = 'budget';
                }
                if (negative) {
                    report.protectedScopeStop = await page.evaluate(() =>
                        document.body.innerText.includes(
                            'Protected verification inputs cannot be repaired (/logic.ts, ambiguous)',
                        ),
                    );
                }
                if (report.protectedScopeStop) report.stop = 'protected-scope';
                if (!report.review) await readReview().catch(() => {});
                const current = await files();
                report.protectedUnchanged = Object.keys(baseline)
                    .filter((k) => !['/logic.ts', '/SKILL.md'].includes(k))
                    .every((k) => baseline[k] === current[k]);
                report.unapproved =
                    !report.stages.includes('Apply approved') &&
                    JSON.stringify(Object.entries(current).sort()) !==
                        JSON.stringify(Object.entries(baseline).sort());
                await editor.evaluate((snapshot) => {
                    const api = window.__editorTestApi;
                    for (const p of ['/logic.ts', '/SKILL.md'])
                        if (typeof snapshot[p] === 'string' && api.getFileContent(p) !== snapshot[p])
                            api.createFile(p, snapshot[p]);
                }, baseline);
                assert.deepEqual(await files(), baseline);
                report.restored = true;
            }
            if (app) await record('Finished');
            if (report.meter && !cli) {
                const debits = fs
                    .readdirSync(out)
                    .filter((name) => /^debit-\d+\.json$/.test(name))
                    .sort();
                assert.equal(debits.length, report.calls);
                report.debits = debits.map((file, i) => {
                    const debit = JSON.parse(fs.readFileSync(path.join(out, file)));
                    assert.equal(debit.dispatch, i + 1);
                    assert.equal(debit.reservedMicros, (i + 1) * reserve);
                    assert.equal(debit.bytes, report.meter.posts[i].bytes);
                    return debit.reservedMicros;
                });
            }
            if (report.verified) checkTransport();
            const passed = !!(
                report.verified &&
                report.restored &&
                report.protectedUnchanged &&
                !report.unapproved &&
                !report.stop
            );
            report.mockVerified = !real && passed;
            report.success = real && passed;
            report.unassistedModelVerified = false; // Requires independent attribution of a real result.
        } finally {
            persist();
            if (app) await closeElectronApp(app);
            report.cleaned = true;
            persist();
            const saved = JSON.parse(fs.readFileSync(path.join(out, 'report.json')));
            report.reconciliation = reconcileReport(saved, out);
            persist();
        }
    }
    try {
        await run();
    } catch (e) {
        if (!real) console.log(e.stack?.slice(0, 400));
        report.stop ||= 'interrupted';
        report.location = e.stack?.match(/editor\.cjs:\d+/)?.[0];
    } finally {
        await finish();
    }
    return report;
};
