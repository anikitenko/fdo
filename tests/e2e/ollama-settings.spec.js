const {test, expect, _electron: electron} = require('@playwright/test');
const {createServer} = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {launchElectronApp, closeElectronApp} = require('./helpers/electronApp');

test('Ollama assistant settings survive native IPC persistence and an app restart', async () => {
    // Only model metadata is simulated. IPC, schema validation, encryption and
    // disk persistence use the built application. No model generation occurs.
    const requests = [];
    let rejectOpenAI = false;
    const server = createServer((request, response) => {
        requests.push(request.url);
        request.resume();
        if (request.url === '/proxy/api/tags') {
            response.writeHead(502, {'Content-Type': 'text/html', 'X-Request-Id': 'proxy_fixture_502'});
            response.end('<!doctype html><title>Private proxy fixture</title>');
            return;
        }
        response.setHeader('Content-Type', 'application/json');
        if (request.url === '/api/show') response.end(JSON.stringify({capabilities: ['completion', 'vision']}));
        else if (request.url === '/v1/models') {
            if (rejectOpenAI) { response.statusCode = 503; response.end(JSON.stringify({error: 'Catalog unavailable'})); }
            else response.end(JSON.stringify({data: [{id: 'qwen3-vl:8b'}]}));
        }
        else { response.statusCode = 404; response.end('{}'); }
    });
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fdo-ollama-settings-'));
    let app;
    try {
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
        const baseUrl = `http://127.0.0.1:${server.address().port}`;
        const launch = async () => {
            app = await launchElectronApp(electron, {isolatedUserDataDir: true, env: {
                FDO_E2E_USER_DATA_DIR: directory, FDO_E2E_LIVE_AI: '0',
            }});
            const page = await app.firstWindow();
            // The first window can load before main-process handlers register.
            await expect.poll(() => page.evaluate(async () => {
                try { return Array.isArray(await window.electron.settings.ai.getAssistants()); }
                catch { return false; }
            }), {timeout: 15000}).toBe(true);
        };
        await launch();
        let page = await app.firstWindow();
        const assistant = {name: 'Local regression', provider: 'ollama', purpose: 'coding', model: 'qwen3-vl:8b',
            apiKey: '', baseUrl: `${baseUrl}/`, contextLength: '16384', defaultThinkingMode: 'auto'};
        await page.evaluate(data => window.electron.settings.ai.addAssistant(data), assistant);
        const initial = await page.evaluate(() => window.electron.settings.ai.getAssistants());
        const stored = initial.find(item => item.name === 'Local regression');
        expect(stored).toMatchObject({provider: 'ollama', purpose: 'coding', apiKey: '', baseUrl, contextLength: 16384,
            ollamaOpenAICompatible: false});
        // Updating the existing assistant should also preserve normalized fields.
        await page.evaluate(data => window.electron.settings.ai.addAssistant(data), {...assistant, contextLength: '32768'});
        rejectOpenAI = true;
        await expect(page.evaluate(id => window.electron.settings.ai.updateOllamaMode(id, true), stored.id)).rejects.toThrow('Catalog unavailable');
        expect((await page.evaluate(() => window.electron.settings.ai.getAssistants())).find(item => item.id === stored.id))
            .toMatchObject({ollamaOpenAICompatible: false});
        rejectOpenAI = false;
        await page.evaluate(id => window.electron.settings.ai.updateOllamaMode(id, true), stored.id);
        const switched = (await page.evaluate(() => window.electron.settings.ai.getAssistants())).find(item => item.id === stored.id);
        expect(switched).toMatchObject({ollamaOpenAICompatible: true, inputCapabilities: {imageSupport: 'unknown'}});
        await page.evaluate(data => window.electron.settings.ai.addAssistant(data),
            {...assistant, name: 'Native regression', ollamaOpenAICompatible: false});
        // Keep the strict schema: arbitrary properties must still be rejected.
        await expect(page.evaluate(data => window.electron.settings.ai.addAssistant(data), {...assistant, unexpectedSetting: true}))
            .rejects.toThrow('additional properties');
        await closeElectronApp(app);
        app = null;
        await launch();
        page = await app.firstWindow();
        const reloaded = await page.evaluate(() => window.electron.settings.ai.getAssistants());
        expect(reloaded.filter(item => item.name === 'Local regression')).toEqual([
            expect.objectContaining({id: stored.id, provider: 'ollama', baseUrl, contextLength: 32768, apiKey: '',
                ollamaOpenAICompatible: true}),
        ]);
        expect(reloaded.find(item => item.name === 'Native regression')).toMatchObject({ollamaOpenAICompatible: false});
        // Saving validates model support and discovers input capabilities.
        // Renderer metadata refreshes may add probes; no inference is allowed.
        expect(requests.length).toBeGreaterThanOrEqual(4);
        expect(new Set(requests)).toEqual(new Set(['/api/show', '/v1/models']));
        const diagnostic = await page.evaluate(async url => {
            try { await window.electron.settings.ai.getAvailableModels('ollama', '', url); }
            catch (error) { return error.message; }
        }, `${baseUrl}/proxy`);
        expect(diagnostic).toMatch(/Ollama returned an HTML page.*HTTP 502.*Content-Type text\/html.*proxy_fixture_502/);
        expect(diagnostic).not.toMatch(/doctype|Private proxy fixture/);
    } finally {
        if (app) await closeElectronApp(app);
        await new Promise(resolve => server.close(resolve));
        fs.rmSync(directory, {recursive: true, force: true});
    }
});
