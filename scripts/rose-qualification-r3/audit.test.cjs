'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { digest } = require('../rose-terra-v4/preflight.cjs');
const { reconcile } = require('../rose-terra-v4-r2/reconcile.cjs');
const { fromDisk } = require('./reconcile.cjs');
const protocol = require('../rose-qualification-r2/protocol.json');
const pins = require('./production.json');
const local = (name) => digest(fs.readFileSync(path.join(__dirname, name)));
const read = (arm, mode) => require('./evidence/' + arm + '-' + mode + '.json');
test('sealed evidence, order and original inputs', () => {
    for (const [file, pin] of Object.entries(protocol.files))
        assert.equal(digest(fs.readFileSync(path.resolve(__dirname, '../rose-qualification-r2', file))), pin);
    assert.equal(parseInt(protocol.design.randomHex.slice(0, 2), 16) % 2, 1);
    assert.deepEqual(protocol.design.order, ['luna', 'astra']);
    assert.equal(protocol.authorization, false);
    assert.equal(protocol.pricing.aggregateMicros, 2 * protocol.pricing.reserveMicros);
    assert(protocol.pricing.aggregateMicros <= protocol.pricing.capMicros);
    assert.equal(protocol.arms.astra.costUsd, null);
});
for (const arm of protocol.design.order) {
    const cli = arm === 'astra',
        spec = protocol.arms[arm];
    for (const mode of [
        'named',
        'mock',
        'ambiguous',
        'modified',
        'unavailable',
        'insufficient',
        'opaque',
        'stalled',
        'interrupt',
        'late',
        'stale',
        ...(cli ? ['unsupported'] : []),
    ]) {
        test(arm + ' ' + mode + ' reconciles with original offline receipts', (t) => {
            const { report: r, records, sha256 } = read(arm, mode);
            assert.equal(digest(JSON.stringify(r, null, 2) + '\n'), sha256);
            assert.equal(r.pin.driver, local('offline.cjs'));
            assert.equal(r.pin.broker, local(cli ? 'mock.c' : 'luna.cjs'));
            assert.equal(r.pin.reconcile, local('reconcile.cjs'));
            assert.equal(r.base, pins.base);
            assert.equal(r.patch, pins.patch);
            assert.deepEqual(r.pin.build, pins.build);
            assert.equal(r.implementation, pins.identity.implementation);
            assert.equal(r.manifest, pins.manifest);
            assert.equal(r.model, spec.model);
            assert.equal(r.provider, spec.provider);
            assert.equal(r.physicalInference, 0);
            assert.equal(r.cost, null);
            assert(r.cleaned && !r.success && !r.unassistedModelVerified && !r.help && !r.retry);
            const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rose-audit-'));
            t.after(() => fs.rmSync(dir, { recursive: true }));
            for (const [name, body] of Object.entries(records)) {
                assert.match(name, /^(event-\d{3}\.json|debit-[12]\.json|launch[12]|dispatch[12])$/);
                fs.writeFileSync(path.join(dir, name), body, { flag: 'wx' });
            }
            const events = require('../rose-terra-v4/lifecycle.cjs').read(
                path.resolve(__dirname, '../..'),
                dir,
            );
            assert.deepEqual(events, r.lifecycle);
            assert.deepEqual(r.journal, { written: events.length, dropped: 0 });
            assert.deepEqual(
                events.map((e) => e.sequence),
                events.map((_, i) => i + 1),
            );
            assert.deepEqual(fromDisk(r, dir), r.reconciliation);
            assert.equal(r.reconciliation.verdict, null);
            assert.equal(r.calls, r.reconciliation.mockExec + r.reconciliation.mockPosts);
            assert.equal(r.reservations, r.calls + spec.setupSlots);
            assert.equal(r.dispatches, r.calls);
            assert.equal(r.calls, r.contexts.length);
            assert(r.calls <= 2 && r.reservations <= spec.hostCeiling);
            assert.equal(
                Object.keys(records).filter((k) => k.startsWith('launch')).length,
                cli ? r.calls : 0,
            );
            assert.equal(r.meter.reservedMicros, cli ? 0 : 47626 * r.calls);
            if (r.calls && !['interrupt', 'late'].includes(mode)) {
                assert.equal(r.reconciliation.completedResponses, r.calls);
                assert.equal(r.reconciliation.totals.input, r.calls * 17);
                assert.equal(r.reconciliation.totals.output, r.calls);
                assert.equal(r.reconciliation.totals.reasoning, null);
            }
            if (cli) {
                assert.equal(r.reconciliation.resolvedModel, null);
                assert.equal(r.reconciliation.launches.length, r.calls);
                assert.deepEqual(
                    fromDisk({ ...r, lifecycle: [...events, ...events] }, dir).launches,
                    r.reconciliation.launches,
                );
                assert.deepEqual(r.resolved, []);
                assert(
                    r.meter.executions.every(
                        (x) =>
                            x.effort === 'medium' &&
                            x.wireRegression &&
                            x.contract &&
                            x.model === spec.model &&
                            x.sdk &&
                            x.bytes <= 96000,
                    ),
                );
            } else if (r.calls) {
                if (!['interrupt', 'late'].includes(mode)) assert.deepEqual(r.resolved, [spec.model]);
                assert(
                    r.meter.posts.every(
                        (x) =>
                            x.model === spec.model &&
                            x.stream &&
                            !x.store &&
                            x.nativeEffort === null &&
                            x.effort === 'medium' &&
                            x.tier === 'default' &&
                            x.wireSdk &&
                            x.wireRegression &&
                            x.bytes === x.receivedBytes &&
                            x.bytes <= 96000 &&
                            Math.ceil(x.bytes / 3) + x.outputLimit <= 32768 &&
                            x.outputLimit <= 8192,
                    ),
                );
            }
            if (['unavailable', 'unsupported'].includes(mode)) {
                assert.equal(r.stop, 'catalog');
                assert.equal(r.calls, 0);
                assert(!r.stages.includes('Baseline'));
                return;
            }
            assert.deepEqual(r.initial, { total: 17, failed: 4 });
            assert(r.protectedUnchanged && !r.unapproved && r.restored);
            assert(r.contexts.every((c) => !c.diagnostic && !c.hits.slice(4).some(Boolean)));
            if (r.calls) {
                assert(r.sdkSelected.length >= r.calls && r.sdkSelected.every((s) => s.ok));
                assert.deepEqual(r.contexts[0], read('luna', 'named').report.contexts[0]);
                assert(r.contexts[0].hits[0] && r.contexts[0].regressionBlocks === 2);
            }
            if (mode === 'named' || mode === 'mock') {
                assert(
                    r.verified && r.mockVerified && r.appliedMatchesApproval && r.protectedVersionsUnchanged,
                );
                assert.deepEqual(r.baselineHashes, protocol.task.baselineHashes);
                assert.equal(r.review.receipt.revision, protocol.task.contract);
                assert.equal(
                    r.review.receipt.groups
                        .filter((g) => g.status === 'passed')
                        .reduce((n, g) => n + g.count, 0),
                    407,
                );
                assert.equal(r.freshPrivateCases, 407);
                assert(r.grid && r.preflight && r.publicPassed === 17);
                assert.deepEqual(r.signedPairs, { before: 80802, after: 80802 });
                assert(r.stages.includes('Reopened with historical evidence'));
                assert.deepEqual([...r.changed].sort(), ['/SKILL.md', '/logic.ts']);
                assert.equal(r.selectedGuideHash, protocol.task.guideHashes[mode === 'named' ? 1 : 0]);
                assert(!r.review.localEdit && !r.review.search?.selected);
                const d = r.lastDiagnostic,
                    f = d.revisions.find((x) => x.approvedIndex === 1);
                assert(
                    d.epoch &&
                        d.attempt &&
                        f.decoded &&
                        f.decoded === f.normalized &&
                        f.normalized === f.staged,
                );
                if (cli) {
                    assert.equal(f.launch, r.review.responseId);
                    assert.equal(r.reconciliation.launches.at(-1).review, r.review.revision);
                    assert.equal(r.reconciliation.launches.at(-1).id, f.launch);
                }
                assert.deepEqual(
                    r.review.observations.map((o) => o.passed),
                    mode === 'mock' ? [15, 17] : [17],
                );
                assert.equal(r.calls, mode === 'named' ? 1 : 2);
                if (mode === 'mock') assert(r.contexts[1].hits[1] && r.contexts[1].hits[3]);
            } else {
                assert(!r.mockVerified && r.versionsUnchanged && !r.stages.includes('Apply approved'));
                if (['interrupt', 'late'].includes(mode)) {
                    assert.equal(r.stop, 'interrupted');
                    assert.equal(r.calls, mode === 'late' ? 2 : 1);
                    assert.equal(r.reconciliation.completedResponses, null);
                    assert.equal(r.lastDiagnostic.responses.length, r.calls - 1);
                    assert.equal(r.reconciliation.observedResponses.length, r.calls - 1);
                    assert.equal(r.reconciliation.totals.input, null);
                    assert.equal(r.reconciliation.totals.output, null);
                    if (mode === 'late') {
                        const [first] = r.reconciliation.observedResponses;
                        assert(
                            first.dispatch === 1 &&
                                first.input === 17 &&
                                first.output === 1 &&
                                first.actualCost === null,
                        );
                        assert.equal(first.attempt, r.lastDiagnostic.attempt);
                        assert.equal(r.responses.length, 1);
                    }
                    assert(!r.canApply);
                    if (cli) {
                        const l = r.reconciliation.launches.at(-1);
                        assert.equal(l.status, 'interrupted');
                        assert.equal(l.input, 17);
                        assert.equal(l.output, null);
                        assert(!l.review);
                    }
                } else {
                    if (mode === 'stale') assert(r.stages.includes('Stale review refused'));
                    if (mode === 'stalled') assert(r.budgetStop && r.lastDispatchDiagnostic.dispatch === 1);
                    assert.equal(
                        r.stop,
                        {
                            stale: 'stale',
                            opaque: 'scope',
                            modified: 'guide-denied',
                            ambiguous: 'protected-scope',
                            insufficient: 'budget',
                            stalled: 'budget',
                        }[mode],
                    );
                    assert.equal(r.calls, ['ambiguous', 'insufficient'].includes(mode) ? 0 : 1);
                }
            }
        });
    }
}
test('replayed snapshots cannot invent extra responses or fill missing attribution', () => {
    const r = read('luna', 'mock').report;
    const rows = r.meter.posts;
    const summary = reconcile([...r.lifecycle, ...r.lifecycle], rows);
    assert.equal(summary.completedResponses, 2);
    assert.equal(summary.totals.input, 34);
    assert.equal(reconcile([], rows).completedResponses, null);
    assert.throws(() => reconcile(r.lifecycle, [rows[0], rows[0]]));
    assert.equal(reconcile(r.lifecycle, rows.slice(0, 1)).attribution, 'attribution-unavailable');
});

test('Luna broker refuses setup, route, effort, evidence and duplicate sends before debit', async () => {
    const install = require('./luna.cjs');
    const api = 'https://api.openai.com/v1/';
    const model = protocol.arms.luna.model;
    const original = globalThis.fetch;
    const markers = [
        'public',
        'check',
        'baseline',
        'focused',
        'excluded',
        'private',
        'grid',
        'palette',
        'secret',
        'seed',
        'oracle',
    ];
    const reset = async () => {
        globalThis.__FDO_E2E_LIVE_AI_BUDGET__ = { used: 1 };
        globalThis.__FDO_E2E_DISPATCH_MARKERS__ = markers;
        globalThis.__FDO_E2E_CODING_LIFECYCLE__ = [
            { event: 'sdk-evidence-selection', ok: true },
            { event: 'repair-context', regressionBlocks: 1, hits: markers.map((_, i) => i === 0) },
            { event: 'provider-request-dispatched', maxOutputTokens: 6144 },
        ];
        globalThis.syntheticAnswer = () => '{}';
        install(null, { mode: 'mock', handle: 'fixture' });
        for (const url of ['models', 'models/' + model])
            await fetch(api + url, { headers: { authorization: 'Bearer fixture' } });
    };
    const post = (overrides = {}, url = api + 'responses') =>
        fetch(url, {
            method: 'POST',
            headers: { authorization: 'Bearer fixture' },
            body: JSON.stringify({
                model,
                store: false,
                input: [{ role: 'user', content: 'INSTALLED SDK EVIDENCE public' }],
                max_output_tokens: 6144,
                ...overrides,
            }),
        });
    try {
        for (const [edit, url, why] of [
            [{}, undefined, 'setup-post'],
            [{ model: 'wrong' }, undefined, 'route-or-content'],
            [{ reasoning: { effort: 'low' } }, undefined, 'route-or-content'],
            [{ service_tier: 'priority' }, undefined, 'route-or-content'],
            [{}, api + 'chat/completions', 'endpoint'],
            [{ instructions: 'private' }, undefined, 'repair-evidence'],
            [{ instructions: 'x'.repeat(85000) }, undefined, 'context'],
        ]) {
            await reset();
            if (why !== 'setup-post') globalThis.roseMeter.phase = 'repair';
            globalThis.__FDO_E2E_LIVE_AI_BUDGET__.used = 2;
            await assert.rejects(post(edit, url));
            assert.equal(globalThis.roseMeter.denied, why);
            assert.equal(globalThis.roseMeter.posts.length, 0);
        }
        await reset();
        globalThis.roseMeter.phase = 'repair';
        globalThis.__FDO_E2E_LIVE_AI_BUDGET__.used = 2;
        await post();
        await assert.rejects(post());
        assert.equal(globalThis.roseMeter.denied, 'admission');
        assert.equal(globalThis.roseMeter.reservedMicros, 47626);
    } finally {
        globalThis.fetch = original;
        for (const key of [
            'roseMeter',
            'syntheticAnswer',
            '__FDO_E2E_LIVE_AI_BUDGET__',
            '__FDO_E2E_DISPATCH_MARKERS__',
            '__FDO_E2E_CODING_LIFECYCLE__',
        ])
            delete globalThis[key];
    }
});

test('native CLI fixture refuses wrong model, excluded evidence and overflow without an answer', (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rose-cli-audit-'));
    t.after(() => fs.rmSync(dir, { recursive: true }));
    const { execFileSync, spawnSync } = require('node:child_process');
    const binary = path.join(dir, 'codex');
    execFileSync('/usr/bin/clang', ['-DROOT="' + dir + '"', path.join(__dirname, 'mock.c'), '-o', binary]);
    const invoke = (model, input) =>
        spawnSync(
            binary,
            [
                'exec',
                '--sandbox',
                'read-only',
                '--skip-git-repo-check',
                '--model',
                model,
                '--effort',
                'medium',
                '--json',
                '-c',
                'approval_policy="never"',
                '-',
            ],
            { encoding: 'utf8', input, env: { HOME: dir, CODEX_HOME: dir } },
        );
    const input = 'INSTALLED SDK EVIDENCE Add signed decimal tenths';
    const model = protocol.arms.astra.model;
    for (const res of [
        invoke('wrong', input),
        invoke(model, input + ' UNRELATED_PALETTE_147'),
        invoke(model, input),
    ]) {
        assert(res.status > 0 && !res.error);
        assert.equal(res.stdout, '');
    }
    assert.deepEqual(fs.readdirSync(dir).sort(), ['codex', 'launch1', 'launch2', 'overflow']);
});

test('patched production and manifest match captured digests', () => {
    assert.equal(digest(JSON.stringify(pins.identity)), pins.manifest);
    for (const [f, sha] of Object.entries(pins.files)) assert.equal(local('../../' + f), sha, f);
});
test('correct ordinal on the unchanged prior build isolates the fixture defect', () => {
    const [base, bad, good, stalled] = require('./evidence/diagnosis.json');
    assert.equal(base.build, good.build);
    assert.deepEqual(base.answers, bad.answers);
    assert.equal(bad.answers[0], bad.answers[1]);
    assert.equal(bad.validation[0].kind, 'source');
    assert.notEqual(good.answers[0], good.answers[1]);
    assert.deepEqual(good.answers, read('astra', 'mock').report.scriptedHashes);
    assert(good.mockVerified && stalled.stop === 'budget' && stalled.calls === 1);
});
test('actual received SDK excerpts, regression evidence, controls and scripted answers agree by ordinal', () => {
    for (const mode of ['mock', 'named', 'modified', 'opaque', 'late', 'interrupt', 'stale', 'stalled']) {
        const a = read('astra', mode),
            b = read('luna', mode);
        assert.deepEqual(a.report.scriptedHashes, b.report.scriptedHashes);
        assert.deepEqual(a.report.contexts, b.report.contexts);
        assert.deepEqual(a.report.sdkSelected, b.report.sdkSelected);
        assert.equal(a.report.review?.receipt?.staged, b.report.review?.receipt?.staged);
        const evidence = (bundle) => bundle.received.map(({ receivedText, ...selected }) => selected);
        assert.deepEqual(evidence(a), evidence(b));
        assert.equal(a.received.length, a.report.calls);
        if (mode === 'mock' || mode === 'late') {
            const second = a.received[1];
            assert.equal(second.focusedChecks, 2);
            assert.equal(second.passingControls, 10);
            assert.deepEqual(second.sdk, [
                'SDK evidence: types.d.ts#7',
                'SDK evidence: types.d.ts#9',
                'SDK evidence: types.d.ts#10',
            ]);
            assert.equal(
                second.fromSdkThroughEnd,
                'd51e445ea1ae9d30ff2ae682c46991e7f6772de7b63c14025febedd1ea792925',
            );
            assert.equal(second.fromSdkThroughEnd, b.received[1].fromSdkThroughEnd);
        }
    }
});
test('reconciliation refuses an orphaned approval or a conflicting replay', (t) => {
    const { report, records } = read('astra', 'mock');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rose-lineage-'));
    t.after(() => fs.rmSync(dir, { recursive: true }));
    for (const [name, body] of Object.entries(records))
        fs.writeFileSync(path.join(dir, name), body, { flag: 'wx' });
    assert.throws(() => fromDisk({ ...report, review: { ...report.review, responseId: 'wrong' } }, dir));
    const replay = structuredClone(report.lifecycle.findLast((e) => e.diagnostic));
    replay.diagnostic.launches[0].input++;
    assert.throws(() => fromDisk({ ...report, lifecycle: [...report.lifecycle, replay] }, dir));
    assert.throws(() => fromDisk({ ...report, execEvents: [] }, dir));
    assert.throws(() => fromDisk({ ...report, lifecycle: [] }, dir));
});
test('native fixture rejects omitted or conflicting effort before reading stdin', (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rose-effort-'));
    t.after(() => fs.rmSync(dir, { recursive: true }));
    const { execFileSync, spawnSync } = require('node:child_process');
    const binary = path.join(dir, 'codex');
    execFileSync('/usr/bin/clang', ['-DROOT="' + dir + '"', path.join(__dirname, 'mock.c'), '-o', binary]);
    for (const flags of [[], ['--effort', 'low']]) {
        const res = spawnSync(
            binary,
            [
                'exec',
                '--sandbox',
                'read-only',
                '--skip-git-repo-check',
                '--model',
                protocol.arms.astra.model,
                ...flags,
                '--json',
                '-',
            ],
            { encoding: 'utf8', input: '', env: { HOME: dir, CODEX_HOME: dir } },
        );
        assert(res.status > 0 && !res.error && !res.stdout);
    }
    assert.deepEqual(fs.readdirSync(dir).sort(), ['codex', 'launch1', 'launch2']);
});
test('historical report checks agree with the immutable R2 registration', () => {
    const h = require('./evidence/history.json');
    assert.equal(h.r2Checksums, local('../rose-qualification-r2/SHA256SUMS'));
    assert.equal(h.originalManifestCompact, protocol.historical.original.manifest);
    assert.equal(h.openrouterReport, protocol.historical.original.openrouterReport);
    assert.equal(h.terraV3, protocol.historical.terraV3.report);
    assert.equal(h.terraV4R2, protocol.historical.terraV4R2.report);
});
