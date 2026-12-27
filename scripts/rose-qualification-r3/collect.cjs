// Package only the receipts from an explicit offline matrix log. Raw synthetic
// answer files and the received text stay out of the evidence bundle.
const fs = require('node:fs'),
    path = require('node:path'),
    assert = require('node:assert/strict');
const { digest } = require('../rose-terra-v4/preflight.cjs');
const pins = require('./production.json');
const [log, destination] = process.argv.slice(2);
const dirs = fs
    .readFileSync(log, 'utf8')
    .split('\n')
    .filter((x) => /^\.\.\/rose-q3\.[A-Za-z0-9]+\/results\/(astra|luna)-[a-z]+-[A-Za-z0-9]+$/.test(x));
const bundles = new Map();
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
for (const relative of dirs) {
    const dir = path.join('/private/tmp', relative.slice(3));
    const bytes = fs.readFileSync(dir + '/report.json'),
        report = JSON.parse(bytes);
    const { mode, pin, cleaned, reconciliation, calls, provider } = report;
    const cli = provider === 'codex-cli';
    const name = (cli ? 'astra' : 'luna') + '-' + mode;
    assert(!bundles.has(name) && cleaned && reconciliation);
    assert.equal(pin.driver, digest(fs.readFileSync(__dirname + '/offline.cjs')));
    assert.equal(report.patch, pins.patch);
    const records = Object.fromEntries(
        fs
            .readdirSync(dir)
            .filter((k) => /^(event-\d{3}\.json|debit-[12]\.json|launch[12]|dispatch[12])$/.test(k))
            .map((k) => [k, fs.readFileSync(path.join(dir, k), 'utf8')]),
    );
    const received = Array.from({ length: calls }, (_, i) =>
        wire(dir, i + 1, cli, report.meter.executions?.[i]),
    );
    bundles.set(name, { sha256: digest(bytes), report, records, received });
    console.log(name, report.stop || 'verified', calls, report.reservations, report.freshPrivateCases || '-');
}
assert.equal(bundles.size, 23);
fs.mkdirSync(destination, { recursive: true });
for (const [name, bundle] of bundles)
    fs.writeFileSync(path.join(destination, name + '.json'), JSON.stringify(bundle, null, 2) + '\n', {
        flag: 'wx',
    });
