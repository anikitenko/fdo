const path = require('node:path');
const root = path.resolve(__dirname, '..');
require('esbuild').buildSync({
    absWorkingDir: root,
    entryPoints: ['src/utils/system/workspaceCli.js'],
    outfile: 'dist/cli/workspace.cjs',
    platform: 'node',
    target: 'node24',
    format: 'cjs',
    packages: 'external',
    bundle: true,
});

const fs = require('node:fs');
const launcher = path.join(root, 'dist/cli/fdo.cjs');
fs.copyFileSync(path.join(__dirname, 'workspace-cli-launcher.cjs'), launcher);
fs.chmodSync(launcher, 0o755);
