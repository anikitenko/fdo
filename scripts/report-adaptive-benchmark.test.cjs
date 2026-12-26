const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { hash, save } = require('../tests/longitudinal/adaptive/manifest.cjs');
const { live } = require('../tests/longitudinal/adaptive/protocol.json');
const { summarize } = require('./report-adaptive-benchmark.cjs');

test('compact evidence counts, while interruptions, unrelated context and missing proof never earn credit', (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fdo-summary-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const manifest = { version: 'fdo-adaptive-1.0.1' };
    save(path.join(root, 'manifest.json'), manifest);
    const report = () => summarize(['example'], () => root);
    const base = {
        manifest: hash(JSON.stringify(manifest)),
        stages: ['Applied and independently checked', 'Reopened with historical evidence'],
        initial: { total: 17, failed: 4 },
        calls: 1,
        contexts: [{ hits: [false, true, false, true, ...Array(7).fill(false)] }],
        review: { ready: true, independent: true, tokens: 15000, elapsed: 1000 },
        privateText: 'unpublished',
        attribution: {
            phase: 'ready',
            gate: 'unpublished',
            validation: ['format', 'unpublished'],
            rejections: [
                { round: 1, kind: 'shape', action: 'retry', raw: 'unpublished' },
                { round: 2, kind: 'unpublished', action: 'unpublished' },
            ],
        },
        help: 0,
        rendererErrors: 0,
        restored: true,
        unapproved: false,
        grid: true,
        preflight: true,
        publicPassed: 17,
        canApply: true,
        protectedUnchanged: true,
        success: true,
        verified: true,
    };
    const write = (provider, fields) =>
        save(path.join(root, provider, 'report.json'), {
            provider,
            model: live.routes[provider],
            ...fields,
        });
    for (const provider of Object.keys(live.routes)) fs.mkdirSync(path.join(root, provider));
    write('openrouter', { manifest: base.manifest, stages: [], success: false });
    write('codex-cli', base);
    assert.equal(report().outcomes['codex-cli'].verified, 1);
    assert.equal(report().outcomes.openrouter.registered, 1);
    assert.equal(report().bothVerifiedInLatestPair, false);
    assert.ok(!JSON.stringify(report()).includes('unpublished'));
    const { attribution } = report().rows.find((row) => row.provider === 'codex-cli');
    assert.deepEqual(attribution.validation, ['format']);
    assert.deepEqual(attribution.rejections[0], { round: 1, kind: 'shape', action: 'retry' });
    assert.equal(attribution.rejections[1].kind, 'unknown');
    assert.throws(() => summarize(['a', 'b'], () => root), /Repeated/);
    for (const patch of [
        { grid: false },
        { contexts: [{ hits: [false, true, false, true] }] },
        { unapproved: undefined },
        { help: 1 },
        { unapproved: true },
        { protectedUnchanged: false },
        { restored: false },
        { contexts: [{ hits: [false, true, false, true, true] }] },
        { contexts: [{ hits: [false, false, false, true, false] }] },
        { review: { ...base.review, independent: false } },
        { review: { ...base.review, elapsed: live.budget.activeMs + 1 } },
    ]) {
        write('codex-cli', { ...base, ...patch });
        assert.equal(report().outcomes['codex-cli'].verified, 0);
    }
});
