// Bundle the repository's existing validators, never a model response.
const fs = require('node:fs');
const path = require('node:path');

async function main() {
    if (process.env.FDO_E2E_LIVE_AI !== '1' || !process.env.FDO_E2E_LIVE_AI_MODEL?.trim() || process.env.CI) {
        throw new Error('Select a model with FDO_E2E_LIVE_AI_MODEL and set FDO_E2E_LIVE_AI=1 outside CI.');
    }
    fs.mkdirSync('artifacts', {recursive: true});
    const dir = fs.mkdtempSync(path.resolve('artifacts/.codex-memory-run-'));
    try {
        const outfile = path.join(dir, 'run.cjs');
        require('esbuild').buildSync({entryPoints: ['tests/memory/liveCodex.js'], outfile, bundle: true,
            platform: 'node', packages: 'external', format: 'cjs'});
        await require(outfile).run();
    } finally {
        fs.rmSync(dir, {recursive: true, force: true});
    }
}

main().catch(error => {
    console.error(error.message.slice(0, 320));
    process.exitCode = 1;
});
