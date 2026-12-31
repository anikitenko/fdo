// Run from the checkout root. One fresh Node/Jest process per cold session.
const {spawnSync} = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createHash} = require('node:crypto');

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fdo-p10-perf-'));
const bench = 'tests/qualification/phase10/perf.bench.js';
const digest = name => createHash('sha256').update(fs.readFileSync(path.join(__dirname, name))).digest('hex');
const sizes = [8, 64];
const report = {
    version: 1,
    protocol: digest('perf-protocol.md'),
    harness: [digest('perf.cjs'), digest('perf.bench.js')],
    host: {os: os.type(), release: os.release(), arch: os.arch(), cpu: os.cpus()[0].model,
        logical: os.cpus().length, memory: os.totalmem(), node: process.version,
        sdk: require('../../../dist/main/node_modules/@anikitenko/fdo-sdk/package.json').version},
    samples: [],
};

function launch(size, phase) {
    const profile = path.join(directory, String(size));
    if (phase === 'seed') fs.mkdirSync(profile);
    const output = path.join(profile, phase + '.json');
    const result = spawnSync(process.execPath, ['--experimental-vm-modules', require.resolve('jest/bin/jest'),
        '--runInBand', '--no-watchman', '--testMatch', '**/perf.bench.js', '--runTestsByPath', bench], {
        stdio: ['ignore', 2, 2],
        env: {HOME: directory, TMPDIR: directory, PATH: process.env.PATH, CI: '1', NODE_ENV: 'test',
            PROFILE: profile, SIZE: String(size), RESULT: output, PHASE: phase, LAUNCH: String(process.hrtime.bigint())},
    });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error('Performance child failed for ' + phase + ' at ' + size + ' sources');
    return JSON.parse(fs.readFileSync(output, 'utf8'));
}

try {
    report.seeds = sizes.map(size => launch(size, 'seed'));
    if (process.argv.includes('--pause')) {
        console.error('Seeding complete. Press Enter to start the isolated measurements.');
        if (!fs.readSync(0, Buffer.alloc(1))) throw new Error('No input to start measurements');
    }
    for (let round = 1; round <= 5; ++round) {
        for (const size of sizes) report.samples.push({size, round, ...launch(size, String(round))});
    }
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
} finally {
    fs.rmSync(directory, {recursive:true, force:true});
}
