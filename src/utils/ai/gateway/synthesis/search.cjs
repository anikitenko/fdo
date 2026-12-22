'use strict';
const { modules } = require('./programs.cjs');
const { suite, corpusFor } = require('./oracles.cjs');

const publicSeed = 18737;
async function measure(domain, bits, corpus, execute) {
    const files = modules(domain, bits);
    const report = await execute({ ...files, '/properties.test.ts': corpus.test });
    const results = report?.results;
    if (
        !Array.isArray(results) ||
        report.timedOut ||
        report.skipped ||
        report.runnerUnavailable ||
        results.length !== corpus.cases.length ||
        new Set(results.map((row) => row?.name)).size !== results.length
    )
        return;
    const indexed = new Map(results.map((row) => [row.name, row]));
    const ordered = corpus.cases.map((_, i) => indexed.get('probe-' + i));
    if (
        ordered.some(
            (row) =>
                row?.file !== '/properties.test.ts' ||
                (!row.passed && !['assertion', 'runtime'].includes(row.failureKind)) ||
                row.skipped ||
                row.todo ||
                typeof row.passed !== 'boolean',
        )
    )
        return;
    const failed = ordered.findIndex((row) => !row.passed);
    if (report.success !== (failed === -1)) return;
    return { files, failed };
}

// Change the dimension exposed by the first counterexample and replay the
// entire corpus, including every earlier witness. No user code or oracle
// output is submitted to a provider. Never award a pass on missing evidence.
async function synthesize(domain, start, execute, admit = () => true, { failedDraft = false } = {}) {
    const corpus = suite(domain, publicSeed);
    const seen = new Set(),
        witnesses = [];
    let bits = start;
    const challenges = [];
    const summary = () => ({ evaluated: seen.size, checks: corpus.cases.length, witnesses, challenges });
    while (!seen.has(bits.join('')) && (await admit())) {
        seen.add(bits.join(''));
        const result = await measure(domain, bits, corpus, execute);
        if (!result) return { ...summary(), status: 'inconclusive' };
        if (result.failed === -1) {
            // A measured failure makes each untested policy a competing
            // explanation. Reuse earlier refutations and challenge the rest
            // on the public boundary cases for their differing dimensions.
            if (failedDraft || witnesses.length) {
                for (const axes of [[0], [1], [0, 1]]) {
                    const rival = bits.map((v, i) => (axes.includes(i) ? 1 - v : v));
                    if (seen.has(rival.join(''))) continue;
                    const indices = axes.map((axis) => corpus.cases.findIndex((row) => row.axis === axis));
                    if (indices.includes(-1)) return { ...summary(), status: 'inconclusive' };
                    if (!(await admit())) return { ...summary(), status: 'stopped' };
                    const challenge = { bits: rival, indices };
                    challenges.push(challenge);
                    const targeted = corpusFor(
                        domain,
                        indices.map((i) => corpus.cases[i]),
                    );
                    const other = await measure(domain, rival, targeted, execute);
                    if (!other) return { ...summary(), status: 'inconclusive' };
                    if (other.failed === -1) return { ...summary(), status: 'ambiguous' };
                    challenge.refutedBy = indices[other.failed];
                }
            }
            return { ...summary(), status: 'passed', bits, files: result.files };
        }
        const axis = corpus.cases[result.failed].axis;
        witnesses.push({ index: result.failed, axis });
        bits = bits.map((v, i) => (i === axis ? 1 - v : v));
    }
    return { ...summary(), status: 'stopped' };
}
module.exports = { measure, synthesize, publicSeed };
