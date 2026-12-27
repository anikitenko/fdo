'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { loadHost } = require('../host.cjs');
const protocol = require('./protocol.json');
const base = path.resolve('artifacts/phase147');
function hash(value) {
    return createHash('sha256').update(value).digest('hex');
}
function fingerprint(...inputs) {
    const files = [];
    function visit(name) {
        if (fs.statSync(name).isDirectory()) {
            for (const f of fs.readdirSync(name).sort())
                if (f !== 'node_modules' && !f.startsWith('.')) visit(path.join(name, f));
        } else if (/\.(?:[cm]?[jt]sx?|json|css|less|fdo-eval|html|mts)$/.test(name))
            files.push([name, hash(fs.readFileSync(name))]);
    }
    inputs.forEach(visit);
    return hash(JSON.stringify(files));
}
async function manifest(api) {
    const sdk = 'node_modules/@anikitenko/fdo-sdk';
    return {
        version: protocol.version,
        protocol: hash(JSON.stringify(protocol)),
        implementation: fingerprint('src'),
        host: require('../run.cjs').manifest(api || (await loadHost())),
        database: fingerprint('src/utils/persistence/codingMemoryDatabase.cjs'),
        sdk: fingerprint(sdk + '/package.json', sdk + '/dist'),
        policy: fingerprint(
            'src/utils/ai/testing',
            'src/components/editor/utils/assistantPolicy.js',
            'src/utils/ai/gateway/recoveryBudget.js',
        ),
        tests: fingerprint(
            'tests/longitudinal',
            'tests/evaluation/repairRankingReplay.js',
            'tests/evaluation/openRouter.js',
            'tests/e2e/helpers',
            'tests/fixtures/plugin-issues',
            'tests/unit',
            'tests/helpers',
            'tests/e2e/ai-gateway-recovery.spec.js',
            'tests/e2e/plugin-issue-repair.spec.js',
        ),
        runtime: [process.version, process.arch, process.platform, require('electron/package.json').version],
    };
}
function folder(name) {
    if (!/^[a-z0-9][a-z0-9-]{0,47}$/.test(name || '')) throw Error('Provide a study name');
    return path.join(base, name);
}
function save(file, data) {
    fs.writeFileSync(file + '.tmp', JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
    fs.renameSync(file + '.tmp', file);
}
function read(file) {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
}
async function register(dir) {
    const identity = await manifest();
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    fs.mkdirSync(dir, { mode: 0o700 });
    save(path.join(dir, 'manifest.json'), identity);
    return hash(JSON.stringify(identity));
}
async function verify(dir, api) {
    const identity = await manifest(api);
    if (JSON.stringify(identity) !== JSON.stringify(read(path.join(dir, 'manifest.json'))))
        throw Error('Frozen study fingerprint changed. Resume refused.');
    return hash(JSON.stringify(identity));
}
module.exports = { folder, register, verify, save, read, hash, manifest };
if (require.main === module) register(folder(process.argv[2])).then(console.log);
