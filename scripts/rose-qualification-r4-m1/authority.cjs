'use strict';
const fs = require('node:fs'),
    path = require('node:path'),
    assert = require('node:assert/strict');
const prior = require('../rose-qualification-r4/authority.cjs');
const { file, sha } = require('../rose-qualification-r4/verify.cjs');
const { read } = require('../rose-qualification-r4/pair.cjs');
const id = prior.id + '-metadata-1';
const base = path.join(path.dirname(prior.base), id);
const manifest = __dirname + '/registration.json';
function seal() {
    const m = read(manifest);
    assert(m.id === id && m.production === sha && m.prior === prior.sealed() && m.approved === false);
    for (const [name, hash] of Object.entries(m.files)) assert(file(__dirname + '/' + name) === hash);
    return file(manifest);
}
function privateDir(dir) {
    prior.owned(dir, true);
    assert.equal(fs.realpathSync(dir), dir);
}
function authorize(arm, digest) {
    assert(['luna', 'astra'].includes(arm) && digest === seal());
    privateDir(base);
    const scope = 'metadata-' + arm;
    const grant = base + '/' + scope + '.json';
    prior.owned(grant);
    const g = read(grant),
        t = Date.parse(g.utc);
    assert.deepEqual(g, {
        scope,
        approval: digest,
        permission: read(manifest).permissions[arm],
        utc: g.utc,
        authorized: true,
    });
    assert(new Date(t).toISOString() === g.utc && t <= Date.now() && Date.now() - t < 3600000);
}
module.exports = { id, base, seal, authorize, privateDir };
