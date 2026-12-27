'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const preflight = require('./preflight.cjs');

test('main and renderer alone cannot pass preflight', (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rose-v2-build-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    for (const file of ['dist/main/index.js', 'dist/renderer/index.html']) {
        fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        fs.writeFileSync(path.join(root, file), 'mock');
    }
    assert.throws(() => preflight(root), /preload\.js/);
    const preload = path.join(root, 'dist/main/preload.js');
    fs.writeFileSync(preload, '');
    assert.throws(() => preflight(root), /preload\.js/);
    fs.writeFileSync(preload, 'mock');
    assert.doesNotThrow(() => preflight(root));
});

test('the mock pilot keeps the registered assertion grid and issue lifecycle', () => {
    const original = fs.readFileSync('tests/longitudinal/adaptive/live.cjs', 'utf8');
    const driver = fs.readFileSync(path.join(__dirname, 'pilot.cjs'), 'utf8');
    for (const [a, b] of [
        ['const b =', 'async function draft()'],
        ['async function draft()', 'function checkTransport()'],
        ['const open = app.waitForEvent', '    baseline = await files();'],
        ["await click('Agent settings')", "    await record('Suite activated');"],
        ["await record('Suite activated');", '    report.preflight = await holdout(staged);'],
        ['    report.preflight = await holdout(staged);', '    const changed ='],
        ["assert.equal(after['/decimal.test.ts']", 'async function finish()'],
        ['const current = await files();', 'report.restored = true;'],
    ]) {
        const start = original.indexOf(a);
        const end = original.indexOf(b, start);
        assert(start >= 0 && end > start && driver.includes(original.slice(start, end)), a);
    }
});
