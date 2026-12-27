'use strict';
// Read-only. Never call login, model verification, online refresh, exec with a prompt or any provider.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const pre = require('../rose-terra-v4/preflight.cjs');
const protocol = require('./protocol.json');
const root = process.cwd();
const fileHash = (name) => pre.digest(fs.readFileSync(name));
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
async function check() {
    assert.equal(process.argv.length, 2);
    pre.runtime();
    assert.equal(git('rev-parse', 'HEAD'), protocol.production.sha);
    assert.equal(git('status', '--porcelain'), '');
    assert.equal(git('branch', '--show-current'), '');
    assert.equal(process.env.CODEX_HOME, process.env.HOME);
    assert.deepEqual(fs.readdirSync(process.env.HOME), []);
    for (const [name, hash] of Object.entries(protocol.files))
        assert.equal(fileHash(path.resolve(__dirname, name)), hash, name);
    for (const [name, hash] of Object.entries(protocol.inputs)) assert.equal(fileHash(name), hash, name);
    assert.deepEqual(pre.build(root), protocol.production.build);
    assert.deepEqual(pre.dependencies(root), protocol.production.dependencies);
    const { manifest } = require(root + '/tests/longitudinal/adaptive/manifest.cjs');
    const identity = await manifest();
    assert.equal(pre.digest(JSON.stringify(identity)), protocol.production.manifest);
    const { loadSource } = require(root + '/scripts/rose-terra-v1/fixture.cjs');
    const { resolveCodexCliInvocation } = loadSource('src/utils/ai/codex/codexCli.js');
    const { providerProfile } = loadSource('src/utils/ai/gateway/providerProfile.js');
    const arm = protocol.arms.astra;
    assert.equal(fileHash(arm.executable), arm.sha256);
    const invocation = await resolveCodexCliInvocation({ configuredPath: arm.executable });
    assert.equal(invocation.command, arm.executable);
    assert.equal(invocation.version, arm.version);
    assert(invocation.native && invocation.execCapabilities.supportsModel);
    const read = (...args) =>
        execFileSync(arm.executable, args, { encoding: 'utf8', maxBuffer: 16777216, timeout: 15000 });
    const catalog = JSON.parse(read('debug', 'models', '--bundled'));
    const entries = catalog.models.filter((m) => m.slug === arm.model);
    assert.equal(entries.length, 1);
    const [entry] = entries;
    const levels = entry.supported_reasoning_levels.map((l) => l.effort);
    assert.equal(entry.visibility, 'list');
    assert(levels.includes(arm.effort));
    assert.match(read('exec', '--help'), /--effort <LEVEL>/);
    for (const a of Object.values(protocol.arms))
        assert.equal(providerProfile({ provider: a.provider, model: a.model }).context, 32768);
    const p = protocol.pricing;
    const micros = Math.ceil(
        ((p.inputCeiling * (p.input + p.write12h) + p.outputCeiling * p.output) * 11) / 10,
    );
    assert.equal(micros, p.reserveMicros);
    assert.equal(micros * protocol.budget.repairRequests, p.aggregateMicros);
    assert(p.aggregateMicros <= p.capMicros);
    assert.equal(git('status', '--porcelain'), '');
    console.log(
        JSON.stringify(
            {
                study: protocol.id,
                production: protocol.production.sha,
                adaptive: protocol.production.manifest,
                build: protocol.production.build.tree,
                dependencies: 'matched',
                fdoNative: invocation.native,
                version: invocation.version,
                model: entry.slug,
                levels,
                bundledDefault: entry.default_reasoning_level,
                execEffortFlag: true,
                accountAvailability: null,
                isolatedEffectiveEffort: null,
                lunaNativeEffort: null,
                lunaMockEnvelope: 'medium',
                lunaReserveMicros: micros,
                liveInference: 0,
                authorized: false,
                verdict: 'STOP',
                reasons: protocol.stops,
            },
            null,
            2,
        ),
    );
    process.exitCode = 2;
}
check().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
});
