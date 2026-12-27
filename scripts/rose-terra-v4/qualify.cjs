'use strict';
// Offline only. Generate the proposed identity from completed mock reports.
// Never read a live ledger or overwrite a previous qualification.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = process.cwd();
const pre = require('./preflight.cjs');
const evidence = __dirname + '/evidence/';
const { manifest, hash } = require(root + '/tests/longitudinal/adaptive/manifest.cjs');
const v3 = require(root + '/scripts/rose-terra-v3/approval.json');
const modes = ['mock', 'named', 'opaque', 'stalled', 'insufficient', 'ambiguous', 'selector'];
const write = (file, value) =>
    fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
async function qualify() {
    pre.runtime();
    const identity = await manifest();
    const dirs = process.argv.slice(2);
    assert.equal(dirs.length, modes.length);
    const base = path.resolve('artifacts/rose-terra-v4');
    const reports = modes.map((mode, i) => {
        const dir = dirs[i];
        assert(new RegExp('^' + mode + '-[a-zA-Z0-9]{6}$').test(dir));
        const file = path.join(base, dir, 'report.json');
        const r = JSON.parse(fs.readFileSync(file));
        assert.equal(r.mode, mode);
        assert.equal(r.version, 'rose-terra-v4');
        assert(r.cleaned && !r.success && !r.unassistedModelVerified);
        assert.equal(r.cost, null);
        assert.equal(r.sha, pre.sha);
        assert.deepEqual(require('./lifecycle.cjs').read(root, path.dirname(file)), r.lifecycle);
        return r;
    });
    const [direct, named, opaque, stalled, insufficient, ambiguous, selector] = reports;
    assert(direct.mockVerified && direct.liveGuideBytesMatch && named.mockVerified);
    assert.equal(opaque.stop, 'scope');
    assert.equal(stalled.stop, 'budget');
    assert.equal(insufficient.stop, 'budget');
    assert.equal(ambiguous.stop, 'protected-scope');
    assert.equal(selector.stop, 'credential');
    const pin = direct.pin;
    for (const r of reports) assert.deepEqual(r.pin, pin);
    assert.equal(pin.manifest, hash(JSON.stringify(identity)));
    assert.equal(pin.broker, v3.pin.broker);
    assert.deepEqual(pin.build, pre.build(root));
    assert.deepEqual(pin.dependencies, pre.dependencies(root));
    assert.deepEqual(direct.baselineHashes, v3.baselineHashes);
    assert.equal(direct.guideFingerprint, v3.guideFingerprint);
    assert.equal(direct.approvedHashes['/SKILL.md'], v3.guideHash);
    for (const [key, file] of Object.entries({
        driver: 'pilot',
        broker: 'broker',
        controls: 'controls',
        preflight: 'preflight',
        lifecycle: 'lifecycle',
    }))
        assert.equal(pin[key], hash(fs.readFileSync(__dirname + '/' + file + '.cjs')));
    const approval = {
        ...v3,
        version: 'rose-terra-v4',
        pin,
        selector: { service: 'fdo-sdk-openai-pilot', account: 'openai' },
        pricing: {
            standardInput: 1,
            cachedRead: 0.05,
            write30m: 1.25,
            write12h: 2.5,
            output: 5,
            per: 1000000,
            inputCeiling: 112000,
            outputCeiling: 8192,
            regionalFactor: 1.1,
            reserveMicros: 476256,
        },
    };
    write(evidence + 'manifest.json', identity);
    for (const [i, r] of reports.entries()) {
        write(evidence + r.mode + '.json', r);
        if (r.mode === 'opaque') {
            for (const event of r.lifecycle.slice(-2)) {
                const name = 'event-' + String(event.sequence).padStart(3, '0') + '.json';
                const data = fs.readFileSync(path.join(base, dirs[i], name));
                assert.deepEqual(JSON.parse(data), event);
                fs.writeFileSync(evidence + 'opaque-' + name, data, { flag: 'wx', mode: 0o600 });
            }
        }
        for (const post of r.meter.posts) {
            const name = 'debit-' + post.dispatch + '.json';
            write(
                evidence + r.mode + '-' + name,
                JSON.parse(fs.readFileSync(path.join(base, dirs[i], name))),
            );
        }
    }
    write(__dirname + '/approval.json', approval);
    console.log(hash(JSON.stringify(approval)));
}
qualify().catch((e) => {
    console.error('Qualification refused', e.stack?.match(/qualify\.cjs:\d+/)?.[0]);
    process.exitCode = 1;
});
