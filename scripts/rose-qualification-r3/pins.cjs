const fs = require('fs');
const { execFileSync } = require('child_process');
const git = (...args) => execFileSync('git', args);
const pre = require('../rose-terra-v4/preflight.cjs');
const root = process.argv[2];
const { hash, manifest } = require(root + '/tests/longitudinal/adaptive/manifest.cjs');
const files = {};
for (const f of [
    ...git('diff', '--name-only', 'HEAD', '--', 'src', 'tests').toString().trim().split('\n'),
    'tests/unit/codex-repair-lifecycle.test.js',
]) {
    files[f] = hash(fs.readFileSync(f));
    require('assert').equal(files[f], hash(fs.readFileSync(root + '/' + f)), f);
}
const base = git('rev-parse', 'HEAD').toString().trim();
const patch = hash(git('diff', '--binary', 'HEAD', '--', 'src'));
process.chdir(root);
manifest().then((identity) =>
    console.log(
        JSON.stringify(
            {
                base,
                patch,
                files,
                build: pre.build(root),
                manifest: hash(JSON.stringify(identity)),
                identity,
            },
            null,
            2,
        ),
    ),
);
