const {test, expect, _electron: electron} = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createRequire} = require('node:module');
const {DatabaseSync} = require('node:sqlite');
const Conf = createRequire(require.resolve('electron-store'))('conf').default;
const {launchElectronApp, closeElectronApp} = require('./helpers/electronApp');
const {checkpointEditor} = require('./helpers/stagedConfirmation.cjs');

async function installTransport(app, allowExport = false) {
    await app.evaluate((_electron, allowExport) => {
        globalThis.__observabilityAllowExport = allowExport;
        globalThis.__observabilityExports = [];
        globalThis.fetch = async (url, options = {}) => {
            const address = String(url);
            if (address === 'https://langfuse.example/api/public/projects') return Response.json({data: [{id: 'project', name: 'Fixture'}]});
            if (address === 'https://langfuse.example/api/public/otel/v1/traces') {
                globalThis.__observabilityExports.push({body: JSON.parse(options.body), header: options.headers['x-langfuse-ingestion-version']});
                return globalThis.__observabilityAllowExport ? Response.json({}) : new Response('', {status: 503});
            }
            if (address === 'https://api.openai.com/v1/models/test-model') return Response.json({id: 'test-model'});
            if (address === 'https://api.openai.com/v1/responses') return Response.json({id: 'response', status: 'completed',
                output: [{type: 'message', role: 'assistant', content: [{type: 'output_text', text: 'Rotations and color rules maintain balance.'}]}],
                usage: {input_tokens: 1000, output_tokens: 100, total_tokens: 1100}});
            throw new Error('Unexpected HTTP request in observability fixture');
        };
    }, allowExport);
}

test('observability settings, encrypted history migration, AI accounting and durable Langfuse retries work across restart', async ({}, testInfo) => {
    test.setTimeout(120000);
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'fdo-observability-e2e-'));
    const store = new Conf({cwd: profile, configName: 'settings', encryptionKey: 'FDO-APPLICATION', projectVersion: '1.0.0', migrations: {}});
    store.set('ai.metrics', {tokens: {requests: 11}, retrieval: {totalQueries: 7, recentMisses: [{ts: new Date().toISOString(), tool: 'search', query: 'private retrieval fixture', scope: 'general', reason: 'no_results'}]}});
    store.set('ai.usageLedger', [{id: 'existing-usage', provider: 'openai', model: 'test-model', surface: 'chat', startedAt: new Date().toISOString(), status: 'pending', usage: {}, cost: {status: 'unknown'}}]);
    store.set('ai.observability.langfuse', {enabled: false, host: 'https://langfuse.example', publicKey: 'pk-lf-fixture', secretKey: 'private-langfuse-secret', environment: 'test'});
    fs.mkdirSync(path.join(profile, 'logs'));
    fs.writeFileSync(path.join(profile, 'logs/startup.log'), JSON.stringify({event: 'imported-start', session: 'previous-launch', elapsed: '25ms', error: {message: 'private startup fixture'}}) + '\n');
    let app;
    const launch = () => launchElectronApp(electron, {isolatedUserDataDir: true, env: {FDO_E2E_USER_DATA_DIR: profile, FDO_E2E_LIVE_AI: '0'}});
    const openSettings = async page => {
        await page.getByLabel('Open command search').click();
        await page.getByRole('menuitem').filter({hasText: 'Configure FDO'}).click();
        await page.getByRole('tab', {name: 'Observability', exact: true}).click();
        await expect(page.getByRole('heading', {name: 'Observability', exact: true})).toBeVisible();
    };
    try {
        app = await launch(); let page = await app.firstWindow(); await installTransport(app);
        const get = () => page.evaluate(() => window.electron.settings.observability.get());
        const initial = await get();
        expect(initial.metrics.tokens.requests).toBe(11);
        expect(initial.langfuse.hasSecretKey).toBe(true);
        expect(JSON.stringify(initial)).not.toContain('private-langfuse-secret');
        expect(store.has('ai.metrics')).toBe(false); expect(store.has('ai.usageLedger')).toBe(false);
        expect(store.has('ai.observability.langfuse.secretKey')).toBe(false); expect(store.has('observabilityMigration')).toBe(false);
        await expect.poll(() => fs.existsSync(path.join(profile, 'logs/startup.log'))).toBe(false);
        const importedUsage = await page.evaluate(() => window.electron.aiUsage.get());
        expect(importedUsage.entries.find(item => item.id === 'existing-usage').status).toBe('interrupted');
        await openSettings(page);
        await expect(page.getByLabel('Secret key', {exact: true})).toHaveValue('');
        await expect(page.getByLabel('Include prompts, responses, and tool content')).not.toBeChecked();
        await page.getByRole('heading', {name: 'Observability', exact: true}).scrollIntoViewIfNeeded();
        await page.screenshot({path: testInfo.outputPath('langfuse-configuration.png')});
        await page.getByRole('button', {name: 'Test connection', exact: true}).click();
        await expect(page.getByText('Connection verified. Your keys can access a Langfuse project.')).toBeVisible();
        await page.getByText('Record AI traces locally', {exact: true}).click();
        await page.getByText('Include prompts, responses, and tool content', {exact: true}).click();
        await page.getByText('Export traces to Langfuse', {exact: true}).click();
        await page.getByRole('button', {name: 'Save observability settings'}).click();
        await expect(page.getByText('Observability settings saved.')).toBeVisible();
        await page.screenshot({path: testInfo.outputPath('observability-settings.png')});
        const chat = await page.evaluate(async () => {
            await window.electron.settings.ai.addAssistant({name: 'Observability fixture', provider: 'openai', purpose: 'chat', model: 'test-model', apiKey: 'test-only-token'});
            const assistant = (await window.electron.settings.ai.getAssistants()).find(item => item.name === 'Observability fixture');
            const session = await window.electron.aiChat.createSession('Trace fixture');
            const result = await window.electron.aiChat.sendMessage({sessionId: session.id, assistantId: assistant.id,
                content: 'Explain how a red-black tree maintains balance. Private trace fixture.', stream: false, think: false});
            return {result, usage: await window.electron.aiUsage.get({surface: 'chat', sessionId: session.id})};
        });
        expect(chat.result.messages.at(-1).content).not.toMatch(/^Error:/);
        expect(chat.usage.requests).toBeGreaterThan(0); expect(chat.usage.persistenceError).toBe(false);
        const recorded = await get(); expect(recorded.traces).toHaveLength(1);
        const traceId = recorded.traces[0].id;
        const detail = await page.evaluate(id => window.electron.settings.observability.trace(id), traceId);
        expect(JSON.stringify(detail)).toContain('Private trace fixture.');
        await page.evaluate(() => window.electron.settings.observability.retry());
        const failedAttempt = (await get()).traces[0]; expect(failedAttempt).toMatchObject({exportState: 'pending', attempts: 1});
        await expect.poll(async () => (await get()).counts.runtime_samples).toBeGreaterThan(0);
        await closeElectronApp(app); app = null;
        app = await launch(); page = await app.firstWindow(); await installTransport(app, true);
        expect((await get()).traces[0].id).toBe(traceId);
        expect((await page.evaluate(() => window.electron.aiUsage.get())).entries.some(item => item.id === 'existing-usage')).toBe(true);
        await openSettings(page);
        await expect(page.getByLabel('Record AI traces locally')).toBeChecked();
        await page.getByRole('button', {name: 'Retry pending exports'}).click();
        await expect.poll(async () => (await get()).traces[0].exportState).toBe('sent');
        const exported = await app.evaluate(() => globalThis.__observabilityExports);
        expect(exported.at(-1).header).toBe('4'); expect(exported.at(-1).body.resourceSpans[0].scopeSpans[0].spans.length).toBeGreaterThan(0);
        await page.getByRole('button', {name: 'View trace', exact: true}).click();
        await expect(page.getByRole('dialog', {name: 'AI trace details'})).toContainText('Private trace fixture.');
        const inspection = new DatabaseSync(path.join(profile, 'observability.sqlite'));
        expect(inspection.prepare(/* language=SQLite */ 'SELECT count(*) AS n FROM usage_entries').get().n).toBeGreaterThan(1);
        inspection.close();
        for (const file of fs.readdirSync(profile).filter(name => name.startsWith('observability.sqlite'))) {
            const bytes = fs.readFileSync(path.join(profile, file));
            for (const secret of ['private retrieval fixture', 'private startup fixture', 'Private trace fixture.', 'private-langfuse-secret']) expect(bytes.includes(Buffer.from(secret))).toBe(false);
        }
    } finally {await closeElectronApp(app); fs.rmSync(profile, {recursive: true, force: true});}
});

test('a rejected compact repair can be diagnosed from local history with content capture off',
    async ({}, info) => compactRepair(info, []));
test('a normalized compact repair that fails a behavior test records a workspace failure',
    async ({}, info) => compactRepair(info, [{start: 1, end: 1,
        after: 'export function marker(input: string) { return input === "private-input" ? "private-candidate" : input; }'}]));
test('compact repair rejects imported oracle data before dispatch',
    async ({}, info) => compactRepair(info, [], {oracle: true}));

async function compactRepair(testInfo, edits, {oracle = false} = {}) {
    const empty = edits.length === 0;
    const app = await launchElectronApp(electron, {isolatedUserDataDir: true,
        env: {FDO_E2E_LIVE_AI: '0', LANGFUSE_ENABLED: 'false'}});
    try {
        const page = await app.firstWindow();
        await app.evaluate((_, edits) => {
            globalThis.__compactRepairResponses = 0;
            globalThis.fetch = async (url, options = {}) => {
                const address = String(url);
                if (address.includes('/models/search')) return Response.json({success: true,
                    result: [{name: '@cf/test/model', task: {name: 'Text Generation'}}]});
                if (!address.endsWith('/run/@cf/test/model') || options.method !== 'POST') throw new Error('Unexpected fixture request');
                globalThis.__compactRepairResponses++;
                return Response.json({result: {choices: [{message: {content: JSON.stringify({edits})}, finish_reason: 'stop'}]}});
            };
        }, edits);
        await page.getByLabel('Open command search').click();
        await page.getByRole('menuitem').filter({hasText: 'Configure FDO'}).click();
        await page.getByRole('tab', {name: 'Observability', exact: true}).click();
        await page.getByText('Record AI traces locally', {exact: true}).click();
        await expect(page.getByLabel('Include prompts, responses, and tool content')).not.toBeChecked();
        await page.getByRole('button', {name: 'Save observability settings'}).click();
        await expect(page.getByText('Observability settings saved.')).toBeVisible();
        const editor = await checkpointEditor(app);
        await editor.waitForFunction(() => window.__editorTestApi.getState().workspaceTreeIds.includes('/index.ts')
            && window.__editorTestApi.getState().nodeModulesLoading === false);
        const original = oracle ? 'export const marker = "private-source";' :
            'export function marker(input: string) { return input === "private-input" ? "private-source" : input; }';
        const state = () => editor.evaluate(() => {
            const api = window.__editorTestApi;
            return {source: api.getFileContent('/logic.ts'), version: api.getFileVersion('/logic.ts'),
                suite: api.getFileContent('/logic.test.ts'), suiteVersion: api.getFileVersion('/logic.test.ts'),
                snapshot: api.getState().currentVersion};
        });
        await editor.evaluate(({source, oracle}) => {
            const api = window.__editorTestApi;
            for (const file of window.__withReviewedWorkspace({}).workspaceFiles) api.createFile(file.path, file.content);
            api.createFile('/logic.ts', source);
            api.createFile('/logic.test.ts', `import test from 'node:test';
import assert from 'node:assert/strict';
import {marker} from './logic';
test('marker', () => assert.equal(${oracle ? 'marker' : "marker('private-input')"}, 'private-expected'));`);
            api.createSnapshot();
        }, {source: original, oracle});
        const before = await state();
        expect(before.source).toBe(original);
        const result = await editor.evaluate(async () => {
            await window.electron.settings.ai.addAssistant({name: 'Mock repair provider', purpose: 'coding', provider: 'cloudflare',
                accountId: 'a'.repeat(32), apiKey: 'fixture-only-token', model: '@cf/test/model', defaultThinkingMode: 'off'});
            const assistant = (await window.electron.settings.ai.getAssistants()).find(item => item.name === 'Mock repair provider');
            const api = window.__editorTestApi;
            const agent = window.electron.aiCodingAgent;
            const requestId = 'local-trace-fixture', prompt = 'Correct the private-fixture behavior.';
            const {sandboxName, currentVersion, workspaceTreeIds} = api.getState();
            const workspaceFiles = workspaceTreeIds
                .map(path => ({path, content: api.getFileContent(path)})).filter(file => typeof file.content === 'string');
            const off = agent.on.streamDelta(msg => {
                if (msg.requestId !== requestId || msg.type !== 'repair-guard') return;
                const valid = ['read', 'draftFiles', 'checks', 'send', 'settle'].includes(msg.action)
                    && api.getState().currentVersion === currentVersion
                    && workspaceFiles.every(file => api.getFileContent(file.path) === file.content);
                return agent.gatewayTask({op: 'confirmRepairStep', requestId, nonce: msg.nonce, valid});
            });
            try {
                return await agent.planCode({requestId, assistantId: assistant.id, prompt,
                    workspaceId: sandboxName, snapshot: currentVersion, workspaceFiles,
                    guardedRepair: true, repairTask: {request: prompt}, repairPolicy: [{retry: false}],
                    repairRecoveryPath: '/logic.ts', repairPaths: ['/logic.ts']});
            } finally { off(); }
        });
        expect(result.success).toBe(false);
        expect(result.content).toBeUndefined();
        expect(await state()).toEqual(before);
        const posts = await app.evaluate(() => globalThis.__compactRepairResponses);
        if (oracle) {
            expect(result.error).toContain('Protected verification inputs cannot be repaired (/logic.ts, oracle)');
            expect(posts).toBe(0);
            return;
        }
        expect(posts).toBe(1);
        if (empty) expect(result.error).toContain('proposed zero edits');
        else expect(result.repairReport?.rejected, result.error).toMatchObject({
            suite: expect.any(String), gates: expect.arrayContaining([['tests', 'failed']]),
        });
        await page.bringToFront();
        await page.getByRole('button', {name: 'Refresh history'}).click();
        await expect(page.getByText('Coding Assistant compact repair', {exact: true})).toBeVisible();
        await page.getByRole('button', {name: 'Open dashboard'}).click();
        const dashboard = page.getByRole('dialog', {name: 'AI Gateway dashboard'});
        await expect(dashboard.getByRole('table')).toContainText('@cf/test/model');
        await expect(dashboard).toContainText('1 failed or stopped');
        await dashboard.getByLabel('Dashboard time window').selectOption('1');
        await dashboard.getByRole('button', {name: /cloudflare/}).click();
        await dashboard.locator('summary').click();
        const attempt = dashboard.getByRole('listitem');
        const expected = empty
            ? {normalization: 'rejected', validation: 'not run', outcome: 'parsing'}
            : {normalization: 'accepted', validation: 'failed', outcome: 'workspace'};
        await expect(attempt).toContainText(empty ? 'Parsing failure' : 'Workspace failure');
        await expect(attempt).toContainText('Normalization ' + expected.normalization);
        await expect(attempt).toContainText('Validation ' + expected.validation);
        const history = await page.evaluate(() => window.electron.settings.observability.gateway(1));
        expect(history.until - history.since).toBe(86400000);
        expect(history.tasks).toHaveLength(1);
        expect(history.tasks[0].status).toBe(expected.outcome);
        expect(history.tasks[0].attempts).toMatchObject([{format: 'JSON', ...expected}]);
        const privateMarkers = ['private-fixture', 'private-source', 'private-input', 'private-candidate', 'private-expected',
            '/logic.ts', '/logic.test.ts', 'fixture-only-token', 'local-trace-fixture'];
        for (const value of privateMarkers) {
            expect(JSON.stringify(history)).not.toContain(value);
        }
        await dashboard.screenshot({path: testInfo.outputPath('gateway-dashboard.png')});
        await dashboard.getByText('Clear Gateway history').click();
        await dashboard.getByText('Delete metrics').click();
        await expect(dashboard).toContainText('No tasks in this window');
        await dashboard.getByRole('button', {name: 'Close', exact: true}).click();
        await expect(dashboard).toBeHidden();
        await page.getByRole('button', {name: 'View trace'}).click();
        const detail = page.getByRole('dialog').filter({hasText: 'AI trace details'}).locator('pre');
        // This trace ends at file validation. The workspace test runs afterwards.
        await expect(detail).toContainText(empty ? 'the assistant proposed zero edits' : 'file validation passed');
        const trace = JSON.parse(await detail.textContent());
        expect(trace).toMatchObject({status: empty ? 'failed' : 'completed', captureContent: false, attempts: [
            {requestedFormat: 'line ranges', replyShape: 'object', knownFields: ['edits'], editCount: edits.length, providerDispatches: 1},
        ]});
        for (const value of privateMarkers) expect(JSON.stringify(trace)).not.toContain(value);
    } finally {await closeElectronApp(app);}
}
