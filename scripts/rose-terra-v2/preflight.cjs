const fs = require('node:fs');
const path = require('node:path');

module.exports = function preflight(root) {
    for (const file of ['dist/main/preload.js', 'dist/main/index.js', 'dist/renderer/index.html']) {
        const stat = fs.statSync(path.join(root, file), { throwIfNoEntry: false });
        if (!stat?.isFile() || !stat.size)
            throw Error('Missing ' + file + '. Run npm run build before setup.');
    }
};

function load(file) {
    const { createRequire } = require('node:module');
    const fromRoot = createRequire(process.cwd() + '/package.json');
    const bundle = fromRoot('esbuild').buildSync({
        entryPoints: [file],
        platform: 'node',
        format: 'cjs',
        bundle: true,
        write: false,
    });
    const mod = { exports: {} };
    new Function('module', 'require', bundle.outputFiles[0].text)(mod, fromRoot);
    return mod.exports;
}

module.exports.approvedGuide = function approvedGuide(baseline, proposal, fingerprint) {
    const {approvedMigration} = load('src/utils/ai/gateway/repairHistory.js');
    const files = Object.entries(baseline).map(([path,content])=>({path,content}));
    return approvedMigration({migrateGuide:true,sdk:fingerprint},files,proposal);
};

module.exports.role = function role(baseline) {
    const {verificationRoles} = load('src/utils/ai/gateway/protectedVerification.js');
    const files = Object.entries(baseline).map(([path, content]) => ({ path, content }));
    return verificationRoles(files).get('/logic.ts')?.role;
};

if (require.main === module) module.exports(process.cwd());
