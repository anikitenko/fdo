'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const { file, sha } = require('./verify.cjs');
const { read } = require('./pair.cjs');
const manifest = __dirname + '/registration.json';
const id = 'rose-astra-luna-r4-82c61a1d';
const base = os.userInfo().homedir + '/Library/Application Support/FDO Rose Studies/' + id;
function sealed() {
    const p = read(manifest);
    assert(p.id === id && p.sha === sha && p.approved === false);
    for (const [name, digest] of Object.entries(p.files))
        assert.equal(file(__dirname + '/' + name), digest, name);
    return file(manifest);
}
function owned(name, folder = false) {
    const stat = fs.lstatSync(name);
    assert(
        stat.uid === process.getuid() &&
            !(stat.mode & 0o077) &&
            (folder ? stat.isDirectory() : stat.isFile() && stat.nlink === 1),
    );
}
function authorize(scope, approval, now = Date.now()) {
    owned(base, true);
    const path = base + '/' + scope + '.json';
    owned(path);
    const grant = read(path);
    const p = read(manifest);
    assert(Object.hasOwn(p.permissions, scope));
    assert.deepEqual(grant, {
        approval,
        scope,
        permission: p.permissions[scope],
        authorized: true,
        utc: grant.utc,
    });
    const t = Date.parse(grant.utc);
    assert(new Date(t).toISOString() === grant.utc && t <= now && now - t <= 3600000);
    return t;
}
function liveReady(approval, now = Date.now()) {
    for (const arm of ['luna', 'astra']) {
        const folder = base + '/check-' + arm;
        const result = read(folder + '/result.json');
        const slot = read(folder + '/claim.json');
        assert(
            slot.approval === approval &&
                slot.arm === arm &&
                slot.id === id &&
                result.status === 'metadata' &&
                result.calls === 0 &&
                !result.denied &&
                !result.shared &&
                result.at <= now &&
                now - result.at <= 3600000 &&
                result.report === file(folder + '/report.json') &&
                read(folder + '/cleanup.json').clean,
        );
        assert.equal(read(folder + '/report.json').mode, 'live');
    }
    authorize('amendment', approval, now);
    authorize('live-astra', approval, now);
    authorize('live-luna', approval, now);
    return authorize('pair', approval, now);
}
function subscriptionStatus(lines) {
    const result = lines
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(
            (s) => s && !s.startsWith('WARNING: proceeding, even though we could not create PATH aliases:'),
        );
    return result.length === 1 && /^Logged in (?:using|with) ChatGPT$/i.test(result[0]);
}
module.exports = { subscriptionStatus, id, base, sealed, owned, authorize, liveReady };
