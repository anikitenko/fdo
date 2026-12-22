'use strict';
const { catalog } = require('../../src/utils/ai/gateway/synthesis/programs.cjs');
const { suite } = require('../../src/utils/ai/gateway/synthesis/oracles.cjs');
const { synthesize, measure, publicSeed } = require('../../src/utils/ai/gateway/synthesis/search.cjs');
const { openrouter, codex } = require('../hard/solvers.cjs');
const { load } = require('./host.cjs');
const fs = require('node:fs'),
    { createHash } = require('node:crypto');
const heldSeed = 61123;
function prompt(domain) {
    const { goal, choices, build } = catalog[domain];
    return {
        goal,
        signatures: build(0, 0).map((row) => row.name + row.signature),
        choices: { first: choices[0], second: choices[1] },
        task: 'Choose the two implementation policies for this contract. Return only one JSON object with string keys first and second using exact values from their respective choices.',
    };
}
function plan(domain, reply) {
    if (!reply || Object.keys(reply).sort().join(',') !== 'first,second') return;
    const bits = ['first', 'second'].map((key, i) => catalog[domain].choices[i].indexOf(reply[key]));
    if (!bits.includes(-1)) return bits;
}
async function trial(domain, host, solve) {
    let reply;
    try {
        reply = await solve(prompt(domain));
    } catch {
        return { domain, status: 'transport' };
    }
    const start = plan(domain, reply);
    if (!start) return { domain, status: 'invalid' };
    const result = await synthesize(domain, start, host.execute);
    const row = {
        domain,
        start,
        evaluated: result.evaluated,
        examples: result.checks,
        witnesses: result.witnesses,
        challenges: result.challenges,
    };
    if (!result.files) return { ...row, status: result.status };
    if (!host.check(result.files).success) return { ...row, status: 'types' };
    // No feedback edge from held-out grading into enumeration or dispatch.
    const holdout = suite(domain, heldSeed, suite(domain, publicSeed).cases);
    if (!holdout.cases.length) throw Error('Empty holdout');
    const grade = await measure(domain, result.bits, holdout, host.execute);
    return { ...row, heldOut: holdout.cases.length, status: grade?.failed === -1 ? 'verified' : 'failed' };
}
function fingerprint(host) {
    const hash = createHash('sha256');
    const paths = [
        ...host.inputs,
        __filename,
        require.resolve('./host.cjs'),
        require.resolve('../hard/solvers.cjs'),
        require.resolve('../../src/utils/ai/gateway/transportDeadline.cjs'),
        require.resolve('../../src/utils/ai/gateway/structuredRepair.cjs'),
        require.resolve('../../tests/longitudinal/adaptive/protocol.json'),
        ...['programs', 'oracles', 'search'].map((name) =>
            require.resolve('../../src/utils/ai/gateway/synthesis/' + name + '.cjs'),
        ),
    ];
    for (const file of paths) hash.update(fs.readFileSync(file));
    return hash.update(fs.readFileSync('node_modules/@anikitenko/fdo-sdk/package.json')).digest('hex');
}
async function run(route) {
    if (!['--offline', '--codex', '--openrouter'].includes(route)) throw Error('Choose an explicit route');
    const host = await load(),
        revision = fingerprint(host);
    const solver = route === '--codex' ? await codex() : route === '--openrouter' ? await openrouter() : null;
    const rows = [];
    for (const domain of Object.keys(catalog)) {
        if (solver) rows.push(await trial(domain, host, solver));
        else
            for (const i of [0, 1])
                for (const j of [0, 1])
                    rows.push(
                        await trial(domain, host, ({ choices }) => ({
                            first: choices.first[i],
                            second: choices.second[j],
                        })),
                    );
    }
    return {
        version: 2,
        revision,
        route: solver?.route || 'offline',
        publicSeed,
        heldSeed,
        dispatches: solver?.dispatches,
        verified: rows.filter((x) => x.status === 'verified').length,
        recovered: rows.filter((x) => x.status === 'verified' && x.evaluated > 1).length,
        rows,
    };
}
module.exports = { run, trial, plan, prompt };
if (require.main === module)
    run(process.argv.length === 3 ? process.argv[2] : null)
        .then((report) => {
            console.log(JSON.stringify(report, null, 2));
            if (report.verified !== report.rows.length) process.exitCode = 1;
        })
        .catch(() => {
            console.error('Domain evaluation failed. Check host setup, selected route and benchmark access.');
            process.exitCode = 1;
        });
