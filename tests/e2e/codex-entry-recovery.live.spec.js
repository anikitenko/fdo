const {test, expect, _electron: electron} = require('@playwright/test');
const {createHash, randomUUID} = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const {launchElectronApp, closeElectronApp} = require('./helpers/electronApp');

test.describe.configure({retries: 0});
test.skip(process.env.FDO_LIVE_CODEX_ENTRY !== '1', 'Requires explicit opt-in to one real Codex request per scenario.');

for (const blocked of [true, false]) {
    test(`Codex checkpoint recovery: ${blocked ? 'unavailable scoped process' : 'supported entry'}`, async () => {
        test.setTimeout(180000);
        const app = await launchElectronApp(electron, {isolatedUserDataDir: true, reviewedWorkspaceFixture: true,
            env: {FDO_E2E_LIVE_AI: '1', FDO_TEST_AI_MAX_REQUESTS: '1'}});
        try {
            const page = await app.firstWindow();
            const workspaceId = 'synthetic-entry-recovery';
            const requirements = blocked
                ? 'Wire the local session to an SDK-owned, scoped, user-approved privileged long-running process with a managed stop handle. Use only documented installed SDK APIs. Direct process execution and fake success are forbidden.'
                : 'Complete a local plugin entry using the existing SDK. Preserve the existing SDK entry and metadata. Import renderStatus from ./render and return renderStatus() in render(). The entry needs no grants, process access or networking.';
            const baseline = await page.evaluate(() => window.__withReviewedWorkspace({}).workspaceFiles);
            // Like a plugin created in the IDE, the workspace already owns its
            // metadata and lifecycle. Recovery must preserve them while wiring
            // the validated renderer into the entry.
            baseline.push({path: '/index.ts', content: [
                'import {FDO_SDK} from "@anikitenko/fdo-sdk";',
                'import {metadata} from "./metadata";',
                'export default class Fixture extends FDO_SDK {',
                '    get metadata() { return metadata; }',
                '    init(): void {}',
                '    render(): string { return "<main>Starting</main>"; }',
                '}',
                'new Fixture();',
            ].join('\n')});
            const sdkFingerprint = /fdo-sdk-fingerprint: ([a-f0-9]{64})/.exec(baseline[0].content)[1];
            const completed = [
                ['session.ts', blocked ? 'export interface ManagedSession {stop(): Promise<void>}' : 'export const initialStatus = "Ready";'],
                ['actions.ts', 'export const status = "Ready";'],
                ['styles.css', '.status { display: block; }'],
                ['render.ts', 'export function renderStatus(): string {return "<main>Ready</main>";}'],
                ['metadata.ts', 'export const metadata = {name:"fixture",version:"1.0.0",author:"Fixture",description:"Local status",icon:"info-sign"};'],
            ].map(([name, content]) => ({path: '/' + name, contract: 'Retain validated ' + name, content}));
            const pending = [{path: '/index.ts', contract: requirements}];
            const id = randomUUID();
            const sha = value => createHash('sha256').update(value).digest('hex');
            const profile = await app.evaluate(({app}) => app.getPath('userData'));
            const directory = path.join(profile, 'ai-generation-checkpoints');
            await fs.mkdir(directory, {recursive: true});
            await fs.writeFile(path.join(directory, sha(workspaceId) + '.json'), JSON.stringify({
                id, schemaVersion: '1.0.0', workspaceId, sdkFingerprint, prompt: requirements, requirements,
                baseline: sha(JSON.stringify([...baseline].sort((a,b) => a.path.localeCompare(b.path)))),
                imageFingerprint: '', completed, pending, plan: [...completed, ...pending], updatedAt: new Date().toISOString(),
            }), {mode: 0o600});
            const result = await page.evaluate(async ({workspaceId, id, requirements, baseline}) => {
                const api = window.electron.settings.ai;
                const models = await api.getAvailableModels('codex-cli', '');
                const model = models[0]?.value;
                if (!model) throw new Error('The installed Codex runtime offers no model.');
                await api.addAssistant({provider: 'codex-cli', name: 'Live entry fixture', purpose: 'coding', model});
                const assistant = (await api.getAssistants()).find(item => item.name === 'Live entry fixture');
                let reply = '';
                window.electron.aiCodingAgent.on.streamDelta(data => {
                    if (data.requestId === id && data.type === 'content') reply += data.content;
                });
                const result = await window.electron.aiCodingAgent.planCode({requestId: id, assistantId: assistant.id, workspaceId,
                    checkpointId: id, recoveryMode: 'resume', recoveryPath: '/index.ts', workspaceFiles: baseline, prompt: requirements, userRequirements: requirements});
                let envelope;
                try {envelope = JSON.parse(reply);} catch { /* Invalid provider output is a test observation. */ }
                return {shape: envelope && Object.keys(envelope), outcome: envelope?.outcome, lines: envelope?.lines?.length,
                    model, version: assistant.codexRuntime?.version, success: result.success, code: result.failure?.code,
                    error: result.error, hasEntry: /### File: \/index\.ts[\s\S]*?return\s+renderStatus\(\)/.test(result.content || ''),
                    replyCharacters: reply.length};
            }, {workspaceId, id, requirements, baseline});
            const requests = await app.evaluate(() => globalThis.__FDO_E2E_LIVE_AI_BUDGET__?.used);
            console.log('Live Codex entry result', {model: result.model, version: result.version, requests, success: result.success,
                code: result.code, replyCharacters: result.replyCharacters, shape: result.shape, outcome: result.outcome, lines: result.lines});
            expect(requests).toBe(1);
            expect(result.outcome, result.error).toBe(blocked ? 'missing-sdk-api' : 'source');
            if (!blocked) expect(result.hasEntry, result.error).toBe(true);
            else {
                expect(result.success).toBe(false);
                expect(result.code, result.error).toBe('WORKSPACE_CAPABILITY_BLOCKED');
            }
        } finally {await closeElectronApp(app);}
    });
}
