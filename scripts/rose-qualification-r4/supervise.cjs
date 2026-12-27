'use strict';
const fs = require('node:fs'),
    path = require('node:path'),
    assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { save, read } = require('./pair.cjs');
const { digest, sha, source } = require('./verify.cjs');
const { sealed } = require('./authority.cjs');
const { audit } = require('./audit.cjs');
function cleanup(work, dir) {
    assert(/^\/private\/tmp\/rose-q4\.[a-zA-Z0-9]+$/.test(work));
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
    const clean = !fs.existsSync(work);
    save(dir + '/cleanup.json', { clean, at: Date.now() });
    return clean;
}
async function run(slot, mode, metadata = false) {
    const { dir, arm, deadline } = slot,
        real = mode === 'live';
    assert.equal(slot.approval, sealed());
    if (real) source(process.cwd());
    const work = fs.mkdtempSync('/private/tmp/rose-q4.');
    for (const f of ['home', 'tmp', 'empty']) fs.mkdirSync(work + '/' + f, { mode: 0o700 });
    const env = {
        HOME: work + '/home',
        CODEX_HOME: work + '/empty',
        TMPDIR: work + '/tmp',
        PATH: process.env.PATH,
    };
    const nonce = randomBytes(32).toString('hex');
    save(dir + '/lease.json', { mode, metadata, hash: digest(nonce), work });
    const child = spawn(process.execPath, [__dirname + '/worker.cjs'], {
        env,
        detached: true,
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    });
    let abort, stop, clean;
    try {
        save(dir + '/pid.json', { pid: child.pid, at: Date.now() });
        const origin = Date.now(),
            mono = performance.now();
        const exited = new Promise((resolve) => {
            child.once('exit', resolve);
            child.once('error', () => resolve(71));
        });
        child.send({ ...slot, mode, nonce, metadata, sha });
        const timer = setInterval(() => {
            const now = Date.now();
            if (!abort) {
                if (fs.existsSync(path.dirname(dir) + '/stop')) stop = 'revoked';
                if (Math.abs(now - origin - (performance.now() - mono)) > 3000) stop = 'clock';
                if (now >= deadline || stop || fs.existsSync(dir + '/cancel')) {
                    abort = now;
                    if (!fs.existsSync(dir + '/cancel')) save(dir + '/cancel', { at: now });
                }
            }
            if (abort && now - abort > 10000 && child.exitCode === null && child.signalCode === null) {
                try {
                    kill(child.pid);
                } catch {
                    stop = 'isolation';
                    child.kill('SIGKILL');
                }
            }
        }, 100);
        try {
            await exited;
        } finally {
            clearInterval(timer);
        }
    } finally {
        // A normal exit already closed Electron. Never signal a recycled process group.
        clean = cleanup(work, dir);
    }
    const exists = (f) => fs.existsSync(dir + '/' + f);
    if (!clean) return { status: 'interrupted', shared: 'isolation' };
    if (!exists('report.json')) return { status: 'interrupted', ...(stop && { shared: stop }) };
    const r = read(dir + '/report.json');
    if (r.unapproved || r.protectedUnchanged === false) return { status: 'interrupted', shared: 'writes' };
    if (r.baselineHashes && !r.restored) return { status: 'interrupted', shared: 'rollback' };
    if (stop) return { status: 'cancelled', shared: stop };
    if (abort && !r.cleaned) return { status: 'cancelled', shared: 'isolation' };
    if (abort && r.stop !== 'cancelled') return { status: 'cancelled' };
    if (!r.cleaned || (!r.baselineHashes && !metadata && r.stop)) return { status: 'interrupted' };
    const result = audit(dir, process.cwd());
    if (
        real &&
        ['duplicate', 'guide', 'sequence', 'isolation', 'argv', 'config', 'schema', 'size'].includes(
            result.denied,
        )
    )
        result.shared = 'integrity';
    return result;
}
function kill(pid) {
    if (!Number.isSafeInteger(pid) || pid < 2) return;
    try {
        process.kill(-pid, 'SIGKILL');
    } catch (e) {
        if (e.code !== 'ESRCH') throw e;
    }
}
module.exports = { run, cleanup };
