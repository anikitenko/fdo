// Run from the clean production checkout. No provider traffic or user profiles.
const root = process.cwd();
const { launchElectronApp, closeElectronApp } = require(root + '/tests/e2e/helpers/electronApp');
const { _electron } = require(root + '/node_modules/playwright');
const assert = require('node:assert/strict');
async function probe(scenario) {
    const direct = scenario === 'direct';
    const provider = direct ? 'openai' : 'openrouter';
    const model = direct ? 'gpt-6.1-terra' : 'openrouter/free';
    const app = await launchElectronApp(_electron, {
        isolatedUserDataDir: true,
        offlineRegistry: true,
        env: {
            FDO_E2E_LIVE_AI: '1',
            FDO_TEST_AI_PROVIDER: provider,
            FDO_TEST_AI_MODEL: model,
            FDO_TEST_AI_MAX_REQUESTS: '2',
            FDO_TEST_AI_REQUEST_CEILING: '2',
        },
    });
    try {
        await app.evaluate(
            (_, { scenario, model }) => {
                const events = (globalThis.mockEvents = []);
                globalThis.fetch = async (url, init) => {
                    const { origin, pathname } = new URL(url.url || url);
                    const record = (type) => {
                        if (events.length < 12) events.push(type);
                    };
                    if ((init?.method || url.method || 'GET').toUpperCase() !== 'GET') {
                        record('unexpected-post');
                        throw Error('offline');
                    }
                    if (origin === 'https://openrouter.ai') {
                        if (pathname === '/api/v1/auth/key') {
                            record('inspect-key');
                            return Response.json({ data: {} });
                        }
                        if (pathname === '/api/v1/models') {
                            record('inspect-catalog');
                            return Response.json({
                                data:
                                    scenario === 'missing'
                                        ? []
                                        : [
                                              {
                                                  id: model,
                                                  pricing: { prompt: '0', completion: '0' },
                                                  context_length: 128000,
                                                  architecture: {
                                                      input_modalities: ['text'],
                                                      output_modalities: ['text'],
                                                  },
                                              },
                                          ],
                            });
                        }
                    }
                    if (origin === 'https://api.openai.com') {
                        if (pathname === '/v1/models/' + model) {
                            record('retrieve');
                            return Response.json({ id: model, object: 'model' });
                        }
                        if (pathname === '/v1/models') {
                            record('list');
                            return Response.json({ data: [{ id: model, object: 'model' }], object: 'list' });
                        }
                    }
                    throw Error('offline');
                };
            },
            { scenario, model },
        );
        const page = await app.firstWindow();

        const result = await page.evaluate(
            async ({ provider, model }) => {
                const ai = window.electron?.settings?.ai;
                if (!ai)
                    return {
                        stage: 'bridge',
                        ok: false,
                        electron: !!window.electron,
                        settings: !!window.electron?.settings,
                        ready: document.readyState,
                        blank: location.href === 'about:blank',
                    };
                let stage = 'addAssistant';
                try {
                    await ai.addAssistant({
                        provider,
                        model,
                        name: 'Rose validation',
                        purpose: 'coding',
                        default: true,
                        apiKey: crypto.randomUUID(),
                        defaultThinkingMode: provider === 'openai' ? 'medium' : 'off',
                    });
                    stage = 'getAssistants';
                    const a = await ai.getAssistants();
                    return {
                        stage,
                        ok:
                            a.length === 1 &&
                            a[0].provider === provider &&
                            a[0].model === model &&
                            !!a[0].hasApiKey &&
                            !a[0].apiKey,
                    };
                } catch (e) {
                    const message = String(e.message);
                    const categories = [
                        [/does not offer|model discovery|model catalog/i, 'catalog'],
                        [/keychain|credential store|safeStorage/i, 'credential-store'],
                        [/schema|validation|config.*invalid/i, 'schema'],
                        [/is not defined/i, 'undefined-reference'],
                        [/is not a function/i, 'non-callable'],
                        [/not registered|no handler/i, 'missing-handler'],
                        [/rejected the API key/i, 'key-rejected'],
                    ];
                    return {
                        stage,
                        ok: false,
                        category: categories.find(([pattern]) => pattern.test(message))?.[1] || 'other',
                    };
                }
            },
            { provider, model },
        );
        const counts = await app.evaluate(() => ({
            events: globalThis.mockEvents,
            reservations: globalThis.__FDO_E2E_LIVE_AI_BUDGET__?.used || 0,
        }));
        console.log(JSON.stringify({ scenario, ...result, ...counts }));
        assert(!counts.events.includes('unexpected-post'));
        return { ...result, ...counts };
    } finally {
        await closeElectronApp(app);
    }
}
async function main() {
    assert(
        !process.env.DEBUG && !process.env.PWDEBUG && !process.env.CI && !process.env.FDO_E2E_KEEP_USER_DATA,
    );
    process.env.FDO_E2E_LAUNCH_RETRIES = '1';
    const valid = await probe('valid');
    if (valid.stage === 'bridge') {
        assert.equal(valid.events.length, 0);
        process.exitCode = 1;
        return;
    }
    assert(valid.ok && valid.stage === 'getAssistants' && valid.reservations === 0);
    assert.deepEqual(valid.events, ['inspect-key', 'inspect-catalog', 'inspect-key', 'inspect-catalog']);
    const missing = await probe('missing');
    assert(!missing.ok && missing.stage === 'addAssistant' && missing.category === 'catalog');
    const direct = await probe('direct');
    assert(direct.ok && direct.reservations === 1);
    assert.deepEqual(direct.events, ['retrieve', 'list']);
}
main().catch(() => {
    console.error('Mock setup failed');
    process.exitCode = 1;
});
