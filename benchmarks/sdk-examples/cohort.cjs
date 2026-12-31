'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const name = '@anikitenko/fdo-sdk';
const expected = {
    sdk: '1.17.0',
    integrity: 'sha512-vvphY5hSz5kzNoMvLGXaju/ySH7/JXmnSgIt/bVZXO9GIq2/VYGWIbXzdJcE8ax73j0LN5B3icSD6YqD3yoz/w==',
    exampleFiles: 37,
    sdkDigest: 'b9967ca4d2d855b0f67338049b9522aae53aa2211c70bfa482dd659917715a13',
    declarationFiles: 75,
    declarationDigest: '0350921aa8228d33cb9abf0536629bc298d59218906ba82628b3d5b744e22d30',
};
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

function tree(root, pattern) {
    const paths = fs
        .readdirSync(root, { recursive: true })
        .map((p) => p.split(path.sep).join('/'))
        .filter((p) => pattern.test(p) && fs.lstatSync(path.join(root, p)).isFile())
        .sort();
    const files = paths.map((p) => [p, fs.readFileSync(path.join(root, p))]);
    return { files, hash: digest(JSON.stringify(files.map(([p, bytes]) => [p, digest(bytes)]))) };
}

function readCohort(root) {
    const { packages } = require('../../package-lock.json');
    const locked = packages['node_modules/' + name];
    assert.equal(require('../../package.json').dependencies[name], expected.sdk);
    assert.equal(packages[''].dependencies[name], expected.sdk);
    assert.equal(locked.version, expected.sdk);
    assert.equal(locked.integrity, expected.integrity);
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    assert.equal(pkg.name, name);
    assert.equal(pkg.version, expected.sdk, 'Unsupported SDK benchmark cohort');
    const dir = path.join(root, 'examples');
    const examples = tree(dir, /\.(ts|css)$/);
    const declarations = tree(root, /^dist\/.*\.d\.ts$/);
    const provenance = {
        sdk: pkg.version,
        integrity: locked.integrity,
        exampleFiles: examples.files.length,
        sdkDigest: examples.hash,
        declarationFiles: declarations.files.length,
        declarationDigest: declarations.hash,
    };
    assert.deepEqual(provenance, expected, 'SDK inputs changed. Review the cohort before executing or sharing.');
    // npm ci verifies the archive. Also check the installed bytes, excluding
    // dependencies placed under the SDK by npm rather than shipped in the tarball.
    assert.equal(
        tree(root, /^(?!node_modules\/)/).hash,
        '383ae9a09162f3995340cc3f7fb422f5d140423011584e46068cf108733d751b',
        'SDK inputs changed outside the example and declaration trees.',
    );
    const sources = Object.fromEntries(examples.files.map(([p, bytes]) => [p, bytes.toString('utf8')]));
    return { dir, sources, provenance };
}

module.exports = { digest, readCohort };
