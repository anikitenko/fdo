// Bundle the repository's existing validators, never a model response.
const {createHash} = require('node:crypto');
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
        const digest = createHash('sha256');
        for (const file of [outfile, 'dist/main/index.js', 'dist/main/preload.js', 'tests/e2e/helpers/electronApp.js']) {
            digest.update(fs.readFileSync(file));
        }
        if (['difficulty', 'evaluation'].includes(process.env.FDO_MEMORY_SUITE)) {
            for (const file of ['tests/evaluation/runner/score.cjs', 'tests/evaluation/runner/package-lock.json',
                'tests/evaluation/phase16/tasks.json', 'tests/evaluation/phase16/plan.json']) digest.update(fs.readFileSync(file));
        }
        await require(outfile).run(digest.digest('hex'));
    } finally {
        fs.rmSync(dir, {recursive: true, force: true});
    }
}

main().catch(error => {
    console.error(error.message.slice(0, 320));
    process.exitCode = 1;
});
