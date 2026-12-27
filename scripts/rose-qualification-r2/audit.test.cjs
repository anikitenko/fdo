'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { digest } = require('../rose-terra-v4/preflight.cjs');
const { reconcile } = require('../rose-terra-v4-r2/reconcile.cjs');
const { fromDisk } = require('./reconcile.cjs');
const protocol = require('./protocol.json');
const read = (arm, mode) => require('./evidence/' + arm + '-' + mode + '.json');
test('sealed evidence, order and original inputs', () => {
    for (const [file, pin] of Object.entries(protocol.files))
        assert.equal(digest(fs.readFileSync(path.resolve(__dirname, file))), pin);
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
    ]) {
        test(arm + ' ' + mode + ' reconciles with original offline receipts', (t) => {
            const { report: r, records, sha256 } = read(arm, mode);
            assert.equal(digest(JSON.stringify(r, null, 2) + '\n'), sha256);
            assert.equal(r.pin.driver, protocol.files['offline.cjs']);
            assert.equal(r.pin.broker, protocol.files[cli ? 'mock.c' : 'luna.cjs']);
            assert.equal(r.pin.reconcile, protocol.files['reconcile.cjs']);
            assert.equal(r.sha, protocol.production.sha);
            assert.equal(r.manifest, protocol.production.manifest);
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
            assert.equal(r.dispatches, cli ? 0 : r.calls);
            assert.equal(r.calls, r.contexts.length);
            assert(r.calls <= 2 && r.reservations <= spec.hostCeiling);
            assert.equal(
                Object.keys(records).filter((k) => k.startsWith('launch')).length,
                cli ? r.calls : 0,
            );
            assert.equal(r.meter.reservedMicros, cli ? 0 : 47626 * r.calls);
            if (cli) {
                assert.equal(r.reconciliation.usage, 'unknown-usage');
                assert.equal(r.reconciliation.completedResponses, null);
                assert.deepEqual(r.resolved, []);
                assert(
                    r.meter.executions.every(
                        (x) => x.effort === null && x.model === spec.model && x.sdk && x.bytes <= 96000,
                    ),
                );
            } else if (r.calls) {
                assert.equal(r.reconciliation.completedResponses, r.calls);
                assert.deepEqual(r.resolved, [spec.model]);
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
            if (mode === 'unavailable') {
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
            if (mode === 'named' || (!cli && mode === 'mock')) {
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
                assert.equal(r.calls, mode === 'named' ? 1 : 2);
                if (mode === 'mock') assert(r.contexts[1].hits[1] && r.contexts[1].hits[3]);
            } else {
                assert(!r.mockVerified && r.versionsUnchanged && !r.stages.includes('Apply approved'));
                if (cli && ['mock', 'stalled'].includes(mode)) {
                    assert.equal(r.stop, 'interrupted');
                    assert.equal(r.calls, 2);
                    assert(!r.contexts[1].hits.some(Boolean));
                    assert(!r.meter.executions[1].wireRegression && r.meter.executions[1].decimal);
                } else {
                    assert.equal(
                        r.stop,
                        {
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
