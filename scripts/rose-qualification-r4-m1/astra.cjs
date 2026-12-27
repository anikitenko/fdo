'use strict';
const fs = require('node:fs'),
    { execFileSync, spawnSync } = require('node:child_process');
const { owned, subscriptionStatus } = require('../rose-qualification-r4/authority.cjs');
const { save } = require('../rose-qualification-r4/pair.cjs');
const { file } = require('../rose-qualification-r4/verify.cjs');
const pin = require('../rose-qualification-r4/registration.json').arms.astra;

function fixture(fault) {
    const binary = process.env.TMPDIR + '/codex';
    // Use R3's native picker protocol. The fixture has no repair implementation.
    const source =
        fs
            .readFileSync(require.resolve('../rose-qualification-r3/mock.c'), 'utf8')
            .split('    FILE *claim=')[0]
            .replace('Logged in (mock)', fault === 'format' ? 'Unexpected status' : 'Logged in using ChatGPT')
            .replace(
                'return puts("Logged in using ChatGPT") < 0;',
                fault === 'exit'
                    ? 'return 9;'
                    : fault === 'signal'
                      ? 'return raise(SIGTERM);'
                      : 'return puts("Logged in using ChatGPT") < 0;',
            )
            .replace('0.180.0', fault === 'version' ? '0.001.0' : '0.180.0')
            .replace('medium', fault === 'effort' ? 'low' : 'medium') + '    return 70;\n}\n';
    execFileSync(
        '/usr/bin/clang',
        ['-x', 'c', '-', ...(fault === 'catalog' ? ['-DUNAVAILABLE'] : []), '-o', binary],
        { input: '#include <signal.h>\n' + source, stdio: ['pipe', 'ignore', 'ignore'] },
    );
    return { ...pin, executable: binary, sha256: fault === 'pin' ? 'invalid' : file(binary) };
}
async function prepare(source, fault, step, check) {
    const { mark, subprocess } = globalThis.metadataLog;
    check();
    if (fault) {
        source = process.env.TMPDIR + '/synthetic';
        fs.writeFileSync(
            source,
            fault === 'parse'
                ? '['
                : JSON.stringify({
                      auth_mode: fault === 'mode' ? 'other' : 'chatgpt',
                      tokens: { access_token: fault === 'missing' ? null : 'fixture-only' },
                      OPENAI_API_KEY: fault === 'mixed' ? 'invalid' : null,
                  }),
            { flag: 'wx', mode: 0o600 },
        );
        if (fault === 'owner') fs.chmodSync(source, 0o644);
    }
    step('auth-owner');
    owned(source);
    step('auth-read');
    const raw = fs.readFileSync(source, 'utf8');
    step('auth-json');
    const auth = JSON.parse(raw);
    step('auth-schema');
    if (
        auth?.auth_mode !== 'chatgpt' ||
        typeof auth.tokens?.access_token !== 'string' ||
        !auth.tokens.access_token.trim() ||
        auth.OPENAI_API_KEY
    ) {
        mark('auth-schema', auth?.OPENAI_API_KEY ? 'conflict' : 'schema');
        return;
    }
    step('auth-copy');
    save(process.env.CODEX_HOME + '/auth.json', auth);
    step('resolver');
    const target = fault ? fixture(fault) : pin;
    const { loadSource } = require(process.cwd() + '/scripts/rose-terra-v1/fixture.cjs');
    const cli = loadSource('src/utils/ai/codex/codexCli.js');
    // Check the selected binary before allowing even version/help probes.
    if (file(target.executable) !== target.sha256) {
        mark('binary', 'pin');
        return;
    }
    check();
    const i = await cli.resolveCodexCliInvocation({ configuredPath: target.executable });
    step('binary');
    if (
        !i.native ||
        i.command !== target.executable ||
        i.version !== pin.version ||
        !i.execCapabilities.supportsEffort ||
        file(i.command) !== target.sha256
    ) {
        mark('binary', 'pin');
        return;
    }
    step('status-home');
    const home = fs.mkdtempSync(process.env.TMPDIR + '/status-');
    save(home + '/auth.json', auth);
    step('status-process');
    check();
    const status = spawnSync(i.command, ['login', 'status'], {
        env: { ...process.env, CODEX_HOME: home },
        encoding: 'utf8',
        timeout: 10000,
        maxBuffer: 16384,
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (status.error || status.status !== 0 || status.signal) {
        subprocess('status-process', status);
        return;
    }
    step('status-format');
    if (!subscriptionStatus(status.stdout + '\n' + status.stderr)) {
        mark('status-format', 'rejected');
        return;
    }
    return target;
}
module.exports = { prepare };
