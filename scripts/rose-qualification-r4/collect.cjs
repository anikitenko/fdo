'use strict';
// Package only mock records and deliberately omit private profile and wire data.
const fs = require('node:fs'),
    assert = require('node:assert/strict'),
    path = require('node:path');
const { audit } = require('./audit.cjs');
const { read } = require('./pair.cjs');
const { digest } = require('./verify.cjs');
const approval = require('./authority.cjs').sealed();
const record =
    /^(claim\.json|entered\.json|cleanup\.json|refused\.json|cancel|event-\d{3}\.json|(?:admit|debit|exec|started|exit|terminal)-[12]\.json|launch[12]|dispatch[12])$/;
// Retain R3's independent read of the native fixture's captured stdin.
function wire(dir, n, cli, receipt) {
    const text = fs.readFileSync(path.join(dir, 'wire' + n), 'utf8');
    if (cli) assert.equal(Buffer.byteLength(text), receipt.bytes);
    const start = text.indexOf('INSTALLED SDK EVIDENCE FOR /logic.ts');
    assert(start >= 0);
    const shared = text.slice(start);
    const lines = shared.split('\n');
    const sdk = lines.filter((l) => l.startsWith('SDK evidence: '));
    assert(sdk.length && sdk.some((l) => l.includes('.d.ts#')));
    const checks = lines.filter((l) => l.startsWith('{"check":')).map((l) => JSON.parse(l));
    const controls = lines.filter((l) => l.startsWith('{"alreadyPassing'));
    if (n === 2) {
        assert(shared.includes('Focused failure evidence'));
        assert.equal(checks.length, 2);
        assert(
            checks.every(
                (c) =>
                    c.check === '/decimal.test.ts' &&
                    c.function === 'add' &&
                    c.expected != null &&
                    c.originalCheck,
            ),
        );
        assert(controls.length > 0);
    } else assert(shared.includes('Add signed decimal tenths'));
    return {
        receivedText: digest(text),
        sharedBytes: Buffer.byteLength(shared),
        fromSdkThroughEnd: digest(shared),
        sdk,
        focusedChecks: checks.length,
        passingControls: controls.length,
    };
}
function collect(dir) {
    const report = read(dir + '/report.json'),
        lease = read(dir + '/lease.json');
    assert(report.mode !== 'live' && read(dir + '/claim.json').approval === approval);
    assert(read(dir + '/cleanup.json').clean && !fs.existsSync(lease.work));
    const result = audit(dir, path.resolve(__dirname, '../..'));
    const records = Object.fromEntries(
        fs
            .readdirSync(dir)
            .filter((k) => record.test(k))
            .map((k) => [k, fs.readFileSync(dir + '/' + k, 'utf8')]),
    );
    const stdin =
        report.provider === 'codex-cli'
            ? report.meter.executions.map((e, i) => {
                  const input = wire(dir, i + 1, true, e);
                  assert.equal(input.fromSdkThroughEnd, read(dir + '/admit-' + (i + 1) + '.json').shared);
                  return input;
              })
            : [];
    const bundle = { report, records, profile: digest(lease.work), result, stdin };
    assert(
        !/Bearer |apiKey|sk-synthetic|\/Users\/|\/private\/tmp|<plugin-skill>/.test(JSON.stringify(bundle)),
    );
    return bundle;
}
function pack(dir) {
    if (dir.includes('/rose-meta.')) {
        const arm = path.basename(dir).slice(6),
            bundle = collect(dir);
        assert.equal(bundle.result.status, 'metadata');
        return { metadata: arm, bundle };
    }
    const complete = read(dir + '/complete.json');
    assert(!complete.real && complete.approval === approval);
    const runs = complete.slots.map(({ arm, at, ...result }) => {
        const b = collect(dir + '/' + arm);
        assert.deepEqual(b.result, result);
        return b;
    });
    return { complete, runs };
}
if (require.main === module) {
    const result = process.argv.slice(2).map(pack);
    fs.writeFileSync(__dirname + '/evidence/native.json', JSON.stringify(result, null, 2) + '\n', {
        flag: 'wx',
    });
}
module.exports = { record, pack };
