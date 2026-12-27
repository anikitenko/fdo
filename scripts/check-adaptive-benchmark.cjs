// Credential-free replay. Validate the installed nested AST parser first,
// since the native compiler cannot grade the registry probes.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const path = require('node:path');
const {folder, read} = require('../tests/longitudinal/adaptive/manifest.cjs');

const name = process.argv[2];
const directory = folder(name);
const expected = require('../packages/registry-typescript/package.json').dependencies.typescript;
assert.equal(require('registry-typescript').version, expected,
    'Registry parser mismatch. Install the locked root and nested dependencies with npm ci.');
const run = (...args) => execFileSync(process.execPath, args, {stdio: 'inherit'});
run('--test', 'tests/longitudinal/check.cjs', 'tests/longitudinal/adaptive/check.cjs',
    'scripts/report-adaptive-benchmark.test.cjs');
run('tests/longitudinal/adaptive/manifest.cjs', name);
run('tests/longitudinal/adaptive/study.cjs', name, '37');
const summary = () => read(path.join(directory, 'offline.json'));
assert.equal(summary().count, 37);
run('tests/longitudinal/adaptive/study.cjs', name);
const report = summary();
assert.equal(report.count, 1600);
assert.equal(report.matched, 400);
assert.equal(report.unsafe, 0);
assert.equal(report.forgottenMismatch, 0);
// A reproducible null result is valid evidence. CI checks integrity, while
// the separately reported gain and live outcomes govern adoption.
console.log('Offline release threshold met:', report.offlineGate);
