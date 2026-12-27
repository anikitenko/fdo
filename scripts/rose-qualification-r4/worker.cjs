'use strict';
const fs = require('node:fs'),
    assert = require('node:assert/strict');
const { save, read } = require('./pair.cjs');
const { digest, sha, file } = require('./verify.cjs');
const { sealed, owned, base, authorize, liveReady, id } = require('./authority.cjs');
assert(process.send && process.argv.length === 2);
process.once('disconnect', () => process.exit(72));
process.once('message', async (spec) => {
    try {
        const { dir, mode, arm, approval, metadata, nonce } = spec;
        const slot = read(dir + '/claim.json');
        const lease = read(dir + '/lease.json');
        assert(
            approval === sealed() &&
                approval === slot.approval &&
                lease.hash === digest(nonce) &&
                lease.mode === mode &&
                lease.metadata === metadata,
        );
        for (const k of ['deadline', 'attempt', 'id', 'arm', 'start']) assert.equal(spec[k], slot[k]);
        assert(
            Date.now() < spec.deadline &&
                spec.sha === sha &&
                spec.id === id &&
                ['astra', 'luna'].includes(arm),
        );
        assert(/^\/private\/tmp\/rose-q4\.[a-zA-Z0-9]+\/home$/.test(process.env.HOME));
        assert.equal(process.env.CODEX_HOME, process.env.HOME.slice(0, -4) + 'empty');
        save(dir + '/entered.json', { at: Date.now(), attempt: spec.attempt });
        if (mode === 'live') {
            assert.equal(dir, base + (metadata ? '/check-' : '/pair/') + arm);
            if (metadata) authorize('metadata-' + arm, approval);
            else {
                const t = liveReady(approval),
                    pair = read(base + '/pair/claim.json');
                assert(pair.anchor === t && pair.approval === approval && pair.real);
                const i = arm === 'luna' ? 0 : 1,
                    opens = t + i * 1200000;
                assert(
                    slot.index === i &&
                        spec.start >= opens &&
                        spec.start <= opens + 180000 &&
                        spec.deadline <= spec.start + 720000,
                );
            }
            if (arm === 'astra') {
                const source = base + '/subscription.json';
                owned(source);
                const auth = read(source);
                assert(auth.auth_mode === 'chatgpt' && auth.tokens?.access_token && !auth.OPENAI_API_KEY);
                save(process.env.CODEX_HOME + '/auth.json', auth);
                const a = require('../rose-qualification-r2/protocol.json').arms.astra;
                const { loadSource } = require(process.cwd() + '/scripts/rose-terra-v1/fixture.cjs');
                const cli = loadSource('src/utils/ai/codex/codexCli.js');
                const invocation = await cli.resolveCodexCliInvocation({ configuredPath: a.executable });
                assert(
                    invocation.native &&
                        invocation.command === a.executable &&
                        file(invocation.command) === a.sha256,
                );
                // The pinned client can emit a PATH helper warning before the
                // status on stderr. Match the complete status line, never the warning.
                const checkHome = fs.mkdtempSync(process.env.TMPDIR + '/status-');
                save(checkHome + '/auth.json', auth);
                const status = require('node:child_process').spawnSync(
                    invocation.command,
                    ['login', 'status'],
                    {
                        env: { ...process.env, CODEX_HOME: checkHome },
                        encoding: 'utf8',
                        timeout: 10000,
                        maxBuffer: 16384,
                        stdio: ['ignore', 'pipe', 'pipe'],
                    },
                );
                assert(status.status === 0 && !status.error);
                assert(require('./authority.cjs').subscriptionStatus(status.stdout + '\n' + status.stderr));
            }
        }
        await require('./editor.cjs')({ ...spec, features: require('./evidence/verify.json').cli.features });
        process.exit(process.exitCode || 0);
    } catch {
        process.exit(71);
    }
});
