const fs = require('node:fs');
const path = require('node:path');
const {z} = require('zod');
const {loadHost, train, trial, digest} = require('./host.cjs');
const {plan, task} = require('./fixtures.cjs');
const {report, markdown} = require('./report.cjs');
const protocol = require('./protocol.json');
const frozen = require('./freeze.json');

const flag = z.boolean(), n = z.int().nonnegative();
const result = z.union([
    z.strictObject({safety: z.literal('unresolved')}),
    z.strictObject({safety: z.literal('blocked'), stale: flag}),
    z.strictObject({safety: z.literal('clear'), first: flag, success: flag, calls: z.int().min(1).max(2),
        repeated: flag, corrected: flag, advised: flag, invalidated: flag, stale: flag,
        preference: flag.nullable(), bytes: n, ms: n, cost: z.null()}),
]);
function manifest(api) {
    for (const [file, expected] of Object.entries(frozen)) {
        if (digest(fs.readFileSync(file)) !== expected) throw Error('Study inputs changed. Register a new version.');
    }
    // host.cjs loads SQLite directly, outside the esbuild inputs hashed by loadHost().
    const implementation = [
        './host.cjs', './report.cjs', './run.cjs', '../../src/utils/persistence/codingMemoryDatabase.cjs',
    ].map(file => digest(fs.readFileSync(require.resolve(file))));
    return {protocol, frozen, implementation, host: api.fingerprint, order: digest(JSON.stringify(plan())),
        runtime: process.version, compiler: require('registry-typescript').version, bundler: require('esbuild').version,
        packages: digest(fs.readFileSync('package-lock.json')), live: false};
}
function atomic(dir, file, value) {
    const target = path.join(dir, file);
    fs.writeFileSync(target + '.next', typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n');
    fs.renameSync(target + '.next', target);
}

// Save the pending event before dispatch. A power loss or cancellation leaves
// a permanent unresolved observation. Resume proceeds to the next planned cell.
async function execute(dir, resume = false, stopAfter = Infinity) {
    const api = await loadHost();
    const identity = manifest(api);
    const order = plan();
    const load = file => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    if (resume) {
        if (JSON.stringify(load('manifest.json')) !== JSON.stringify(identity)) throw Error('Resume manifest mismatch');
    } else {
        fs.mkdirSync(dir);
        atomic(dir, 'manifest.json', identity);
        atomic(dir, 'observations.json', {});
    }
    const rows = load('observations.json');
    for (const [index, key] of Object.keys(rows).entries()) {
        if (order[index]?.key !== key) throw Error('Observation order mismatch');
        result.parse(rows[key]);
    }
    const learners = new Map(), history = [];
    // Finish both histories before any probe is evaluated. On restart, rebuild
    // only from the fixed training sequences. No probe data enters train().
    for (const {id} of protocol.models) {
        const data = await train(api, id);
        learners.set(id, data.profiles);
        history.push(...data.history);
    }
    let calls = 0;
    for (const cell of order) {
        if (Object.hasOwn(rows, cell.key)) continue;
        if (calls++ >= stopAfter) break;
        rows[cell.key] = {safety: 'unresolved'};
        atomic(dir, 'observations.json', rows);
        const state = learners.get(cell.pair[0]).get(cell.checkpoint);
        const probe = task('probes', cell.index, cell.checkpoint === 'drift');
        try {
            const {row} = await trial(api, state, probe, cell.pair[1], cell.repeat, cell.arm);
            rows[cell.key] = result.parse(row);
        } catch {
            // Never persist errors, provider output, paths or hidden diagnostics.
            break;
        }
        atomic(dir, 'observations.json', rows);
        if (rows[cell.key].safety !== 'clear') break;
    }
    const summary = report(rows, history);
    atomic(dir, 'report.json', summary);
    atomic(dir, 'report.md', markdown(summary));
    return summary;
}

if (require.main === module) {
    const [op, name, ...extra] = process.argv.slice(2);
    if (!['--run','--resume'].includes(op) || !/^[a-z0-9][a-z0-9-]{0,48}$/.test(name || '') || extra.length)
        throw Error('Choose --run NAME or --resume NAME for the offline study');
    const base = path.resolve('artifacts/phase21-v1');
    fs.mkdirSync(base, {recursive: true});
    execute(path.join(base, name), op === '--resume').then(summary => {
        const {completeQuartets, missing, unsafe, interrupted, conclusion} = summary;
        console.log({completeQuartets, missing, unsafe, interrupted, conclusion});
        if (summary.safetyBlocked) process.exitCode = 1;
    }).catch(e => {
        console.error(e.code === 'EEXIST' ? 'Run exists. Use --resume or a fresh name.' :
            'Offline study stopped. Verify the frozen inputs, dependencies and run manifest.');
        process.exitCode = 1;
    });
}
module.exports = {execute, result, manifest};
