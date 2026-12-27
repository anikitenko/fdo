'use strict';
const fs = require('node:fs'),
    path = require('node:path'),
    assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const pre = require('../rose-terra-v4/preflight.cjs');
const r2 = require('../rose-qualification-r2/protocol.json');
const pins = require('../rose-qualification-r3/production.json');
const sha = '82c61a1da0f0125c35c35926b98ed48bb553d4c2';
const repo = path.resolve(__dirname, '../..');
const digest = pre.digest;
const file = (name) => digest(fs.readFileSync(name));
const git = (...args) =>
    execFileSync('/usr/bin/git', ['-C', repo, ...args], { maxBuffer: 8388608 })
        .toString()
        .trim();
function source(root) {
    assert.equal(git('rev-parse', sha + '^{tree}'), '67eea6da67002d49b947616e4c45a20816277679');
    const inventory = git('ls-tree', '-r', '-z', sha).split('\0').filter(Boolean);
    const names = new Set();
    for (const line of inventory) {
        const [, mode, oid, name] = line.match(/^(100644|100755) blob ([a-f0-9]{40})\t(.+)$/);
        const f = path.join(root, name),
            st = fs.lstatSync(f);
        assert(st.isFile() && !!(st.mode & 0o111) === (mode === '100755'), name);
        const data = fs.readFileSync(f);
        assert.equal(
            createHash('sha1')
                .update('blob ' + data.length + '\0')
                .update(data)
                .digest('hex'),
            oid,
            name,
        );
        if (/^scripts\/rose-/.test(name)) assert.equal(file(path.join(repo, name)), digest(data), name);
        names.add(name);
    }
    function check(base) {
        for (const entry of fs.readdirSync(path.join(root, base), { withFileTypes: true })) {
            const name = path.join(base, entry.name);
            if (['dist', 'node_modules', 'packages/registry-typescript/node_modules'].includes(name)) {
                assert(entry.isDirectory());
                continue;
            }
            if (entry.isDirectory()) check(name);
            else assert(names.has(name), name);
        }
    }
    check('');
    for (const [k, v] of Object.entries({ ...r2.inputs, ...pins.files }))
        assert.equal(file(path.join(root, k)), v, k);
    return {
        sha,
        tree: git('rev-parse', sha + '^{tree}'),
        src: git('rev-parse', sha + ':src'),
        tests: git('rev-parse', sha + ':tests'),
        blobs: names.size,
    };
}
async function verify() {
    pre.runtime();
    const root = process.cwd();
    const commit = source(root);
    const dependencies = pre.dependencies(root);
    assert.deepEqual(dependencies, r2.production.dependencies);
    const build = pre.build(root);
    assert.deepEqual(build, pins.build);
    const identity = await require(root + '/tests/longitudinal/adaptive/manifest.cjs').manifest();
    const manifest = digest(JSON.stringify(identity));
    assert.equal(manifest, pins.manifest);
    const suite = file('tests/longitudinal/adaptive/rose.fdo-eval');
    const { loadSource } = require(root + '/scripts/rose-terra-v1/fixture.cjs');
    const a = r2.arms.astra;
    assert.equal(file(a.executable), a.sha256);
    const invocation = await loadSource('src/utils/ai/codex/codexCli.js').resolveCodexCliInvocation({
        configuredPath: a.executable,
    });
    assert(invocation.native && invocation.command === a.executable && invocation.version === a.version);
    const read = (...args) =>
        execFileSync(a.executable, args, {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe'],
            timeout: 15000,
            maxBuffer: 16777216,
        });
    const help = read('exec', '--help');
    const entries = JSON.parse(read('debug', 'models', '--bundled')).models.filter(
        (x) => x.slug === a.model && x.visibility === 'list',
    );
    assert.equal(entries.length, 1);
    const efforts = entries[0].supported_reasoning_levels.map((l) => l.effort);
    const argv = loadSource('src/utils/ai/codex/codexModels.js').codexModelArgs(
        invocation,
        { model: a.model, reasoningEffort: 'medium' },
        [{ value: a.model, efforts }],
    );
    assert.deepEqual(argv, ['--model', a.model, '--effort', 'medium']);
    assert(
        !/--max-(?:output-)?tokens|--max-turns|--max-requests|--no-paid-overflow|--ask-for-approval/.test(
            help,
        ),
    );
    const features = JSON.parse(
        fs
            .readFileSync('src/utils/plugins/security/pluginAssistantIsolation.js', 'utf8')
            .match(/CODEX_PROPOSAL_FEATURES = (\[.*?\])/)[1]
            .replaceAll("'", '"'),
    );
    return {
        commit,
        dependencies,
        build,
        manifest,
        implementation: identity.implementation,
        sdk: identity.sdk,
        suite,
        contract: r2.task.contract,
        cli: {
            version: a.version,
            sha256: a.sha256,
            help: digest(help),
            argv,
            efforts,
            bundledDefault: entries[0].default_reasoning_level,
            features,
            serviceBounds: null,
        },
        accountAvailability: null,
    };
}
module.exports = { sha, verify, source, digest, file };
