'use strict';
// R4 setup through the metadata return only. No task, workspace or repair path.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const pre = require('../rose-terra-v4/preflight.cjs');
const prior = require('../rose-qualification-r4/registration.json');
const root = process.cwd();
async function editor(slot, target, step, check) {
    const { arm, dir, deadline, attempt, fault, id } = slot;
    const cli = arm === 'astra',
        { provider, model } = prior.arms[arm];
    const executable = target?.executable;
    const handle = randomUUID();
    const { launchElectronApp, closeElectronApp } = require(root + '/tests/e2e/helpers/electronApp');
    process.env.FDO_E2E_LAUNCH_RETRIES = '1';
    step('bridge');
    await pre.smoke(root);
    check();
    step('launch');
    const ceiling = cli ? '2' : '3';
    const app = await launchElectronApp(require(root + '/node_modules/playwright')._electron, {
        isolatedUserDataDir: true,
        offlineRegistry: true,
        env: {
            FDO_E2E_LIVE_AI: '1',
            FDO_TEST_AI_PROVIDER: provider,
            FDO_TEST_AI_MODEL: model,
            FDO_TEST_AI_REQUEST_CEILING: ceiling,
            FDO_TEST_AI_MAX_REQUESTS: ceiling,
            FDO_E2E_LIVE_AI_TIMEOUT_MODE: 'fixed',
            FDO_E2E_LIVE_AI_TIMEOUT_MS: '720000',
            FDO_E2E_CODING_MAX_OUTPUT_TOKENS: '8192',
        },
    });
    let passed = false;
    try {
        const home = await app.firstWindow();
        await pre.homeRead(home);
        step('guards');
        await app.evaluate(require('./journal.cjs'), { dir, attempt, role: 'electron' });
        const settings = { dir, arm, deadline, id, mode: 'live', metadata: true };
        await app.evaluate(require('../rose-qualification-r4/admission.cjs'), settings);
        if (cli) {
            await app.evaluate(require('../rose-qualification-r4/astra.cjs'), {
                ...settings,
                executable,
                binary: target.sha256,
                features: require('../rose-qualification-r4/evidence/verify.json').cli.features,
            });
        } else {
            await app.evaluate(require('./transport.cjs'), { fault });
            await app.evaluate(require('../rose-qualification-r4/luna.cjs'), { ...settings, handle });
            await app.evaluate(() => globalThis.observeLuna());
        }
        step('addAssistant');
        check();
        await home.evaluate(
            ({ provider, model, handle, executablePath }) =>
                window.electron.settings.ai.addAssistant({
                    provider,
                    model,
                    ...(executablePath ? { executablePath, reasoningEffort: 'medium' } : { apiKey: handle }),
                    purpose: 'coding',
                    name: 'Rose validation',
                    default: true,
                    defaultThinkingMode: 'auto',
                }),
            { provider, model, handle: fault === 'config' ? '' : handle, executablePath: executable || null },
        );
        step('getAssistants');
        const valid = await home.evaluate(
            async ({ model, provider }) => {
                const a = await window.electron.settings.ai.getAssistants();
                return (
                    a.length === 1 &&
                    a[0].model === model &&
                    a[0].provider === provider &&
                    !a[0].apiKey &&
                    (provider === 'codex-cli'
                        ? a[0].reasoningEffort === 'medium' && a[0].codexAuth?.status === 'authorized'
                        : !!a[0].hasApiKey)
                );
            },
            { provider, model },
        );
        assert(valid);
        if (cli) {
            step('picker');
            check();
            assert(
                await home.evaluate(
                    async ({ model, executable }) =>
                        (
                            await window.electron.settings.ai.getAvailableModels(
                                'codex-cli',
                                '',
                                undefined,
                                undefined,
                                executable,
                            )
                        ).some((x) => x.value === model && x.efforts?.includes('medium')),
                    { model, executable },
                ),
            );
        }
        step('verify');
        passed = true;
    } finally {
        try {
            const summary = await app.evaluate(() => {
                const meter = globalThis.roseMeter;
                return {
                    host: globalThis.__FDO_E2E_LIVE_AI_BUDGET__?.used || 0,
                    gets: meter?.gets.length,
                    posts: meter?.posts.length,
                    denied: !!meter?.denied,
                    listed: !!meter?.listed,
                    retrieved: !!meter?.retrieved,
                    dispatches: (globalThis.__FDO_E2E_CODING_LIFECYCLE__ || []).filter(
                        (e) => e.event === 'provider-request-dispatched',
                    ).length,
                };
            });
            require('../rose-qualification-r4/pair.cjs').save(dir + '/meter.json', summary);
            assert(summary.dispatches === 0 && summary.posts === 0);
            if (passed)
                assert(
                    !summary.denied &&
                        summary.host === (cli ? 0 : 1) &&
                        summary.gets === (cli ? 0 : 2) &&
                        (cli || (summary.listed && summary.retrieved)),
                );
        } finally {
            await closeElectronApp(app);
        }
    }
    check();
}
module.exports = { editor };
