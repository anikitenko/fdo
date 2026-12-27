/** @jest-environment node */
import {editorContextAccess} from '../../src/ipc/codingMemory';
import {repairContextFixture} from './fixtures/repairContext';
import {sendCodingLlmRequest} from '../../src/utils/ai/generation/codingLlmRequest';
import {resolveCodexCliInvocation} from '../../src/utils/ai/codex/codexCli';

const mockIsolationCleanup = jest.fn(async () => {});
import {EventEmitter} from 'node:events';
import {setImmediate} from 'node:timers/promises';
import fs from 'node:fs/promises';
import {readFileSync, readdirSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {expectCodexModel} from '../helpers/expectCodexModel';
import {spawn} from 'node:child_process';
import {app, ipcMain} from 'electron';
import {settings} from '../../src/utils/persistence/store';
import {registerAiCodingAgentHandlers} from '../../src/ipc/ai_coding_agent';
import {AiCodingAgentChannels} from '../../src/ipc/channels';
import {generateStagedWorkspace} from '../../src/utils/ai/generation/codingWorkspaceGeneration';
import {createGenerationCheckpointStore} from '../../src/utils/ai/generation/codingGenerationCheckpoint';

jest.mock('../../src/ipc/pluginIssues', () => ({boundGatewayWorkspace: () => ({generation:'unit-editor'})}));
jest.mock('../../src/ipc/codingMemory', () => ({editorContextAccess: jest.fn()}));
jest.mock('electron-log/main', () => ({warn: jest.fn()}));
jest.mock('electron', () => ({app: {getVersion: () => '1.0', getPath: jest.fn(), getAppPath: () => '/fdo', isPackaged: true}, ipcMain: {handle: jest.fn()}}));
jest.mock('../../src/utils/persistence/store', () => ({settings: {get: jest.fn(), set: jest.fn()}}));
jest.mock('../../src/utils/ai/codex/codexCli', () => ({resolveCodexCliInvocation: jest.fn(async () => ({command: '/fdo/codex', args: [], native: true, source: 'bundled', version: '0.162.1', execCapabilities: {supportsSandbox: true, supportsSkipGitRepoCheck: true, supportsModel: true}}))}));
jest.mock('../../src/utils/plugins/security/pluginAssistantIsolation', () => ({CODEX_PROPOSAL_FEATURES: ['shell_tool', 'unified_exec', 'view_image', 'code_mode_host'], createPluginAssistantIsolation: async (invocation, _provider, _hostPaths, options) => ({command: invocation.command, args: invocation.args, options: {cwd: invocation.testWorkspace || '/private/empty', shell: false}, skillNames: options?.codexSkills?.map(skill => skill.name), setActiveSkills: async () => {}, cleanup: () => mockIsolationCleanup()})}));
jest.mock('../../src/utils/sdk/installedSdkValidation', () => ({createInstalledSdkValidator: () => {const validate = () => []; validate.capabilities = {sdkVersion: 'test', fingerprint: 'test'}; validate.plan = () => []; return validate;}}));
jest.mock('../../src/utils/ai/generation/codingWorkspaceGeneration', () => ({
    validateWorkspaceFile: jest.requireActual('../../src/utils/ai/generation/codingWorkspaceGeneration').validateWorkspaceFile,
    useStagedWorkspaceGeneration: (_provider, workspace) => !!workspace, generateStagedWorkspace: jest.fn(),
}));
jest.mock('node:child_process', () => ({spawn: jest.fn()}));
jest.mock('../../src/utils/ai/generation/codingLlmRequest', () => ({sendCodingLlmRequest: jest.fn()}));
jest.mock('../../src/utils/ai/providers/aiProviderClient', () => ({
    __esModule: true, default: class {system() {} abort() {}},
}));

test('Codex waits for process exit before removing its private home after a pipe failure', async () => {
    mockIsolationCleanup.mockClear();
    const assistant = {id: 'cli-cleanup', provider: 'codex-cli', model: 'test-model'};
    settings.get.mockImplementation((key, fallback) => key === 'ai.coding' ? [assistant] : fallback);
    registerAiCodingAgentHandlers();
    const handler = ipcMain.handle.mock.calls.find(([channel]) => channel === AiCodingAgentChannels.SMART_MODE)[1];
    const event = {sender: Object.assign(new EventEmitter(), {isDestroyed: () => false}),
        senderFrame: {send: jest.fn(), isDestroyed: () => false, detached: false}};
    const child = Object.assign(new EventEmitter(), {
        pid: 1234, exitCode: null, signalCode: null, killed: false,
        stdout: new EventEmitter(), stderr: new EventEmitter(), stdin: new EventEmitter(),
    });
    let signalReceived;
    const signal = new Promise(resolve => {signalReceived = resolve;});
    child.kill = jest.fn(() => {child.killed = true; signalReceived(); return true;});
    child.stdin.end = () => queueMicrotask(() => child.stdin.emit('error', new Error('Fixture pipe failed')));
    spawn.mockReturnValueOnce(child);

    const result = handler(event, {requestId: 'cleanup-after-pipe-failure', assistantId: assistant.id, prompt: 'Explain this plugin.'});
    await signal;
    try {
        await setImmediate();
        expect(child.listenerCount('exit')).toBe(1);
        expect(mockIsolationCleanup).not.toHaveBeenCalled();
    } finally {
        child.signalCode = 'SIGTERM';
        child.emit('exit', null, child.signalCode);
        child.emit('close', null, child.signalCode);
        await result;
    }
    expect(await result).toMatchObject({success: false, error: expect.stringContaining('Fixture pipe failed')});
    expect(mockIsolationCleanup).toHaveBeenCalledTimes(1);
});

test.each([undefined, 'smaller-scope'])('Codex stages generation with recovery %s and emits only one final completion', async recoveryMode => {
    const provider = 'codex-cli';
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'fdo-cli-stages-'));
    app.getPath.mockReturnValue(directory);
    const assistant = {id: 'cli', purpose: 'coding', provider, model: 'test-model'};
    const skillContent = '---\nname: team-review\ndescription: Team review\n---\nUse clear names.';
    settings.get.mockImplementation((key, fallback) => key === 'ai.coding' ? [assistant] : key === 'ai.codexSkills'
        ? [{content: skillContent, enabled: true, assistantIds: ['cli']}, {content: skillContent.replace('team-review', 'unassigned-review'), enabled: true, assistantIds: ['other']}] : fallback);
    const prompts = [];
    let launchCount = 0;
    const checkpointDir = path.join(directory, 'ai-generation-checkpoints', 'unit-editor');
    const store = createGenerationCheckpointStore(checkpointDir);
    const launches = [];
    spawn.mockImplementation(() => {
        launches.push(JSON.parse(readFileSync(path.join(checkpointDir, readdirSync(checkpointDir)[0]))));
        const child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.stdin = new EventEmitter();
        child.kill = jest.fn(); child.stdin.end = prompt => {prompts.push(prompt); const answer = launchCount++ % 2 === 0 ? '{"files":[{"path":"/a.ts"}]}' : '```typescript\nexport const a = 1;\n```';
            Promise.resolve().then(() => {child.stdout.emit('data', Buffer.from(answer)); child.emit('close', 0);});};
        return child;
    });
    generateStagedWorkspace.mockImplementationOnce(async options => {
        if (recoveryMode) {
            expect(options.prompt).toContain('Smaller-scope generation request');
            expect(options.prompt).toContain('/large-module.ts');
        }
        await options.request({prompt: 'Return ONLY compact JSON inventory. password=cli-credential', workspaceStep: 'Planning workspace files', maxOutputTokens: 2048, maximumResponseCharacters: 2048, minimumRequests: 1});
        await options.onCheckpoint({completed: [], pending: [{path: '/a.ts', contract: 'Export a'}], plan: [{path: '/a.ts', contract: 'Export a'}]});
        const source = await options.request({prompt: 'Return ONLY one complete fenced source file.', workspaceStep: '/a.ts', maxOutputTokens: 4096, maximumResponseCharacters: 4096, minimumRequests: 1});
        expect(source).toContain('export const a = 1');
        await options.onCheckpoint({completed: [{path: '/a.ts', contract: 'Export a', content: 'export const a = 1;'}], pending: [], plan: [{path: '/a.ts', contract: 'Export a'}]});
        return '### File: /a.ts\n```typescript\nexport const a = 1;\n```';
    });
    registerAiCodingAgentHandlers();
    const handler = ipcMain.handle.mock.calls.find(([channel]) => channel === AiCodingAgentChannels.PLAN_CODE)[1];
    const event = {sender: Object.assign(new EventEmitter(), {isDestroyed: () => false}), senderFrame: {send: jest.fn(), isDestroyed: () => false, detached: false}};
    try {
        const result = await handler(event, {requestId: `staged-${provider}`, assistantId: 'cli', workspaceId: provider, workspaceFiles: [], prompt: 'Build helpers', userRequirements: 'Build helpers', recoveryMode, recoveryPath: '/large-module.ts'});
        expect(result.success).toBe(true);
        expect(prompts).toHaveLength(2);
        expect(prompts[0]).toContain('Return ONLY compact JSON inventory');
        expect(prompts[0]).toContain('password=[FDO_REDACTED]');
        expect(prompts.join('')).not.toContain('cli-credential');
        expect(prompts[1]).toContain('Return ONLY one complete fenced source file');
        expect(prompts[1]).not.toContain('SOLUTION READY TO APPLY');
        if (provider === 'codex-cli') {
            expect(prompts.every(prompt => prompt.includes('"name":"team-review"'))).toBe(true);
            expect(prompts.some(prompt => prompt.includes('$team-review'))).toBe(false);
            expect(prompts.some(prompt => prompt.includes('$unassigned-review'))).toBe(false);
        } else expect(prompts.some(prompt => prompt.includes('$team-review'))).toBe(false);
        expect(event.senderFrame.send.mock.calls.filter(([channel]) => channel === AiCodingAgentChannels.on_off.STREAM_DONE)).toHaveLength(1);
        const final = await store.load(provider);
        expect(final.completed[0].path).toBe('/a.ts');
        expect(final.requirements).toBe('Build helpers');
        expect(final.usage.dispatch).toMatchObject({status: 'completed', outcome: 'response'});
        expect(final.capturedDispatch).toBe(final.usage.dispatch.id);
        expect(launches.map(value => value.usage.dispatch.status)).toEqual(['pending', 'pending']);
        for (const interrupted of launches) {
            await store.save(interrupted);
            const resumed = await handler(event, {requestId: 'resume-' + interrupted.usage.dispatch.id,
                assistantId: 'cli', workspaceId: provider, workspaceFiles: [], prompt: final.requirements,
                userRequirements: final.requirements, recoveryMode: 'resume', checkpointId: interrupted.id});
            expect(resumed.error).toMatch(/may have been charged/i);
            expect(prompts).toHaveLength(2);
            const restored = await store.load(provider);
            expect(restored.usage.dispatch).toEqual({...interrupted.usage.dispatch, status: 'uncertain'});
        }
    } finally {await fs.rm(directory, {recursive: true, force: true});}
});

test('resuming a saved generation refuses changed Codex skill assignments before requesting any files', async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'fdo-cli-skills-resume-'));
    app.getPath.mockReturnValue(directory);
    const assistant = {id: 'cli', purpose: 'coding', provider: 'codex-cli', model: 'test-model'};
    settings.get.mockImplementation((key, fallback) => key === 'ai.coding' ? [assistant] : key === 'ai.codexSkills'
        ? [{enabled: true, assistantIds: ['cli'], content: '---\nname: new-skill\ndescription: New conventions\n---\nUse clear names.'}] : fallback);
    const store = createGenerationCheckpointStore(path.join(directory, 'ai-generation-checkpoints', 'unit-editor'));
    const saved = store.create({workspaceId: 'skills-resume', workspaceFiles: [], prompt: 'Build helpers', requirements: 'Build helpers', sdkFingerprint: 'test'});
    await store.save({...saved, codexSkillFingerprint: 'old-selection'});
    registerAiCodingAgentHandlers();
    const handler = ipcMain.handle.mock.calls.find(([channel]) => channel === AiCodingAgentChannels.PLAN_CODE)[1];
    const event = {sender: Object.assign(new EventEmitter(), {isDestroyed: () => false}), senderFrame: {send: jest.fn(), isDestroyed: () => false, detached: false}};
    const calls = generateStagedWorkspace.mock.calls.length;
    try {
        const result = await handler(event, {requestId: 'changed-skills', assistantId: 'cli', workspaceId: 'skills-resume', checkpointId: saved.id,
            recoveryMode: 'resume', workspaceFiles: [], prompt: 'Build helpers', userRequirements: 'Build helpers'});
        expect(result.success).toBe(false);
        expect(result.error).toContain('Assigned Codex extensions changed');
        expect(generateStagedWorkspace.mock.calls).toHaveLength(calls);
        expect((await store.load('skills-resume')).id).toBe(saved.id);
    } finally {await fs.rm(directory, {recursive: true, force: true});}
});

test.each(['implicit', 'explicit'])('Codex %s skill disclosure loads only needed instructions and never publishes control responses', async mode => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'fdo-cli-disclosure-'));
    app.getPath.mockReturnValue(directory);
    settings.get.mockImplementation((key, fallback) => key === 'ai.coding'
        ? [{id: 'cli', purpose: 'coding', provider: 'codex-cli', model: 'test-model'}] : key === 'ai.codexSkills'
            ? [{enabled: true, assistantIds: ['cli'], content: '---\nname: team-review\ndescription: Review conventions\n---\nREVIEW_BODY'}] : fallback);
    const prompts = [], answers = mode === 'implicit' ? ['{"fdoSkillRequests":["team-review"]}', 'export const ui = 1;', 'export const logic = 1;'] : ['export const ui = 1;', 'export const logic = 1;'];
    spawn.mockImplementation(() => {
        const child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.stdin = new EventEmitter(); child.kill = jest.fn();
        child.stdin.end = prompt => {prompts.push(prompt); const answer = answers.shift(); Promise.resolve().then(() => {child.stdout.emit('data', Buffer.from(answer)); child.emit('close', 0);});};
        return child;
    });
    generateStagedWorkspace.mockImplementationOnce(async options => {
        expect(await options.request({prompt: 'Create UI', workspaceStep: '/render.tsx', minimumRequests: 1})).toBe(JSON.stringify({path: '/render.tsx', content: 'export const ui = 1;'}));
        expect(await options.request({prompt: 'Create logic', workspaceStep: '/logic.ts', minimumRequests: 1})).toBe(JSON.stringify({path: '/logic.ts', content: 'export const logic = 1;'}));
        return '### File: /a.ts\n```typescript\nexport const a = 1;\n```';
    });
    registerAiCodingAgentHandlers();
    const handler = ipcMain.handle.mock.calls.find(([channel]) => channel === AiCodingAgentChannels.PLAN_CODE)[1];
    const event = {sender: Object.assign(new EventEmitter(), {isDestroyed: () => false}), senderFrame: {send: jest.fn(), isDestroyed: () => false, detached: false}};
    const requirements = mode === 'explicit' ? '$team-review Build helpers' : 'Build helpers';
    try {
        const result = await handler(event, {requestId: `disclosure-${mode}`, assistantId: 'cli', workspaceId: `disclosure-${mode}`, workspaceFiles: [], prompt: requirements, userRequirements: requirements});
        expect(result.success).toBe(true);
        expect(prompts).toHaveLength(mode === 'implicit' ? 3 : 2);
        if (mode === 'implicit') {
            expect(prompts[0]).not.toContain('$team-review');
            expect(prompts[1]).toContain('$team-review');
            expect(prompts[2]).not.toContain('$team-review');
        } else expect(prompts.every(prompt => prompt.includes('$team-review'))).toBe(true);
        const contentEvents = event.senderFrame.send.mock.calls.filter(([channel, data]) => channel === AiCodingAgentChannels.on_off.STREAM_DELTA && data.type === 'content');
        expect(contentEvents).toEqual([]);
        const completions = event.senderFrame.send.mock.calls.filter(([channel]) => channel === AiCodingAgentChannels.on_off.STREAM_DONE);
        expect(completions).toHaveLength(1);
        expect(completions[0][1].fullContent).not.toContain('fdoSkillRequests');
    } finally {await fs.rm(directory, {recursive: true, force: true});}
});

test('Codex MCP requests expose configuration and actual call status, and missing assignments fail before inference', async () => {
    const assistant = {id: 'mcp-codex', provider: 'codex-cli', model: 'test-model', firstResponseTimeoutMs: 90000};
    const server = {id: 'docs', name: 'Docs', enabled: true, assistantIds: [assistant.id], enabledTools: ['search'], url: 'https://docs.example.com/mcp', bearerToken: 'private-token', tools: []};
    let configured = false;
    settings.get.mockImplementation((key, fallback) => key === 'ai.coding' ? [assistant] : key === 'ai.codexSkills' ? [] : key === 'ai.codexMcpServers' ? (configured ? [server] : []) : fallback);
    resolveCodexCliInvocation.mockResolvedValue({command: '/fdo/codex', args: [], native: true, execCapabilities: {supportsJson: true, supportsModel: true}});
    spawn.mockClear();
    registerAiCodingAgentHandlers();
    const handler = ipcMain.handle.mock.calls.find(([channel]) => channel === AiCodingAgentChannels.SMART_MODE)[1];
    const event = {sender: Object.assign(new EventEmitter(), {isDestroyed: () => false}), senderFrame: {send: jest.fn(), isDestroyed: () => false, detached: false}};
    const payload = {requestId: 'mcp-docs', assistantId: assistant.id, prompt: 'Use the configured Docs MCP server to find documentation.'};
    const missing = await handler(event, payload);
    expect(missing.success).toBe(false);
    expect(missing.error).toContain('No enabled MCP tools');
    expect(spawn).not.toHaveBeenCalled();
    configured = true;
    spawn.mockImplementation(() => {
        const child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.stdin = new EventEmitter(); child.kill = jest.fn();
        child.stdin.end = prompt => {
            expect(prompt).toContain('Local shell and filesystem tools are disabled; that does not disable MCP');
            Promise.resolve().then(() => {
                child.stdout.emit('data', Buffer.from([
                    {type: 'item.completed', item: {type: 'agent_message', text: 'I will look up the docs.'}},
                    {type: 'item.started', item: {id: 'docs-call', type: 'mcp_tool_call', server: 'fdo_docs', tool: 'search'}},
                ].map(e => JSON.stringify(e)).join('\n') + '\n'));
                // Fast-forward a real 60-second tool wait through the backend watchdog.
                jest.advanceTimersByTime(60000);
                expect(child.kill).not.toHaveBeenCalled();
                child.stdout.emit('data', Buffer.from([
                    {type: 'item.completed', item: {id: 'docs-call', type: 'mcp_tool_call', server: 'fdo_docs', tool: 'search', status: 'completed'}},
                    {type: 'item.completed', item: {type: 'agent_message', text: 'Documentation retrieved.'}},
                ].map(e => JSON.stringify(e)).join('\n') + '\n'));
                child.emit('close', 0);
            });
        };
        return child;
    });
    jest.useFakeTimers();
    let result;
    try {result = await handler(event, {...payload, requestId: 'mcp-docs-configured'});}
    finally {jest.useRealTimers();}
    expect(result.success).toBe(true);
    const sent = JSON.stringify(event.senderFrame.send.mock.calls);
    expect(sent).toContain('MCP enabled: Docs (1 tools)');
    const execution = event.senderFrame.send.mock.calls.map(([, payload]) => payload?.metadata?.operation).filter(Boolean);
    expect(execution.map(item => item.state)).toEqual(['running', 'completed']);
    expect(execution[0].id).toBe(execution[1].id);
    expect(execution[1].durationMs).toBeGreaterThanOrEqual(60000);
    expect(sent).toContain('MCP: calling fdo_docs / search');
    expect(sent).toContain('MCP: fdo_docs / search completed');
    expect(sent).not.toContain('private-token');
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(spawn.mock.calls[0][1]).toEqual(expect.arrayContaining(['features.code_mode_host=true', 'features.shell_tool=false', 'features.unified_exec=false']));
});

test('active native turns survive four minutes without answer text and ignore stale JSON cooldowns',async()=>{
    jest.useFakeTimers();
    const {markCodexJsonModeCooldown}=require('../../src/utils/ai/codex/codexCliJsonModePreference');
    const assistant={id:'reasoning-codex',provider:'codex-cli',model:'fixture',firstResponseTimeoutMs:240000};
    settings.get.mockImplementation((key,fallback)=>key==='ai.coding'?[assistant]:fallback);
    resolveCodexCliInvocation.mockResolvedValue({command:'/fdo/codex',args:[],native:true,execCapabilities:{supportsJson:true,supportsModel:true}});
    markCodexJsonModeCooldown({assistantId:assistant.id,model:assistant.model,command:'/fdo/codex'});
    let launched;
    spawn.mockImplementation((_command,args)=>{
        expect(args).toContain('--json');
        const child=new EventEmitter();launched=child;child.stdout=new EventEmitter();child.stderr=new EventEmitter();child.stdin=new EventEmitter();child.kill=jest.fn();
        child.stdin.end=()=>Promise.resolve().then(()=>{
            for(const event of [{type:'thread.started',thread_id:'fixture'},{type:'turn.started'},{type:'item.started',item:{id:'r1',type:'reasoning',text:'PRIVATE_NATIVE_REASONING'}}])child.stdout.emit('data',Buffer.from(JSON.stringify(event)+'\n'));
            jest.advanceTimersByTime(300000);expect(child.kill).not.toHaveBeenCalled();
            for(const event of [{type:'item.completed',item:{id:'r1',type:'reasoning',text:'PRIVATE_NATIVE_REASONING'}},{type:'item.completed',item:{id:'answer',type:'agent_message',text:'Delayed native answer.'}},{type:'turn.completed'}])child.stdout.emit('data',Buffer.from(JSON.stringify(event)+'\n'));
            child.emit('close',0);
        });
        return child;
    });
    registerAiCodingAgentHandlers();
    const handler=ipcMain.handle.mock.calls.find(([name])=>name===AiCodingAgentChannels.SMART_MODE)[1];
    const event={sender:Object.assign(new EventEmitter(),{isDestroyed:()=>false}),senderFrame:{send:jest.fn(),isDestroyed:()=>false,detached:false}};
    try{
        const result=await handler(event,{requestId:'native-reasoning-delay',assistantId:assistant.id,prompt:'Explain this supplied example.'});
        expect(result.success).toBe(true);expect(result.content).toContain('Delayed native answer.');expect(launched.kill).not.toHaveBeenCalled();
        expect(JSON.stringify(event.senderFrame.send.mock.calls)).not.toContain('PRIVATE_NATIVE_REASONING');expect(jest.getTimerCount()).toBe(0);
    }finally{jest.clearAllTimers();jest.useRealTimers();}
});

test.each([
    ['missing model capability', {supportsJson: true}, {model: 'fixture'}],
    ['missing model selection', {supportsJson: true, supportsModel: true}, {}],
])('native Codex rejects %s before launch', async (reason, execCapabilities, selection) => {
    const assistant = {id: 'cli-admission', provider: 'codex-cli', ...selection};
    settings.get.mockImplementation((key, fallback) => key === 'ai.coding' ? [assistant] : fallback);
    resolveCodexCliInvocation.mockResolvedValueOnce({command: '/fdo/codex', args: [], native: true, execCapabilities});
    spawn.mockReset();
    registerAiCodingAgentHandlers();
    const handler = ipcMain.handle.mock.calls.find(([name]) => name === AiCodingAgentChannels.SMART_MODE)[1];
    const event = {sender: Object.assign(new EventEmitter(), {isDestroyed: () => false}),
        senderFrame: {send: jest.fn(), isDestroyed: () => false, detached: false}};
    const result = await handler(event, {requestId: reason, assistantId: assistant.id, prompt: 'Explain the view.'});
    expect(spawn).not.toHaveBeenCalled();
    expect(result.success).toBe(false);
    expect(result.error).toContain('Select an explicit Codex model before dispatch.');
});

test.each(['openai', 'codex-cli'].flatMap(provider => [true, false].map(schema => [provider, schema])))(
    '%s returns one identical file through workspace IPC with schema requested=%s', async (provider, schema) => {
        const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'fdo-gateway-'));
        app.getPath.mockReturnValue(directory);
        const assistant = {id: 'replay', purpose: 'coding', provider, model: 'fixture', apiKey: 'fixture'};
        settings.get.mockImplementation((key, fallback) => key === 'ai.coding' ? [assistant] : fallback);
        const file = {path: '/view.ts', content: 'export const value = 1;\n'};
        const expected = {...file, content: 'export const value = 2;\n'};
        const output = '### File: /view.ts\n```ts\n' + expected.content + '\n```';
        const responseSchema = schema ? {type: 'object', properties: {path: {type: 'string'}, content: {type: 'string'}},
            required: ['path', 'content'], additionalProperties: false} : undefined;
        sendCodingLlmRequest.mockReset();
        spawn.mockReset();
        if (provider === 'openai') {
            const reply = schema ? JSON.stringify(expected) : '{"edits":[{"before":"1;","after":"2;"}]}';
            const first = {type: 'content', content: reply.slice(0, 5), sequence: 0};
            sendCodingLlmRequest.mockResolvedValueOnce({
                stream: [{type: 'progress', content: 'Inspecting source'}, first, first,
                    {type: 'content', content: reply.slice(5), sequence: 1}],
                complete: async () => ({}),
            });
        } else {
            resolveCodexCliInvocation.mockResolvedValue({command: '/fdo/codex', args: [], native: true, execCapabilities: {supportsJson: true, supportsModel: true}});
            spawn.mockImplementationOnce(() => {
                const child = Object.assign(new EventEmitter(), {stdout: new EventEmitter(), stderr: new EventEmitter(),
                    stdin: new EventEmitter(), kill: jest.fn()});
                child.stdin.end = () => queueMicrotask(() => {
                    const text = schema ? JSON.stringify(expected) :
                        '--- a/view.ts\n+++ b/view.ts\n@@ -1 +1 @@\n-export const value = 1;\n+export const value = 2;';
                    const frame = {type: 'item.completed', item: {id: 'answer', type: 'agent_message', text}};
                    child.stdout.emit('data', Buffer.from([JSON.stringify({type: 'turn.started'}),
                        JSON.stringify(frame), JSON.stringify(frame)].join('\n')));
                    child.emit('close', 0);
                });
                return child;
            });
        }
        generateStagedWorkspace.mockImplementationOnce(async ({request}) => {
            const result = await request({prompt: 'Update value', workspaceStep: file.path, maxOutputTokens: 1024,
                maximumResponseCharacters: 4096, minimumRequests: 1, responseSchema});
            expect(JSON.parse(result)).toEqual(expected);
            return output;
        });
        registerAiCodingAgentHandlers();
        const handler = ipcMain.handle.mock.calls.find(([channel]) => channel === AiCodingAgentChannels.PLAN_CODE)[1];
        const event = {sender: Object.assign(new EventEmitter(), {isDestroyed: () => false}),
            senderFrame: {send: jest.fn(), isDestroyed: () => false, detached: false}};
        try {
            const result = await handler(event, {requestId: 'gateway-' + provider + schema, assistantId: assistant.id,
                workspaceFiles: [file], prompt: 'Update value', userRequirements: 'Update value'});
            expect(result.error).toBeUndefined();
            expect(result.content).toEqual(output);
            if (provider === 'openai') expect(sendCodingLlmRequest.mock.calls[0][3].responseSchema).toEqual(responseSchema);
            else expectCodexModel(spawn, 'fixture');
            const done = event.senderFrame.send.mock.calls.filter(([channel]) => channel === AiCodingAgentChannels.on_off.STREAM_DONE);
            expect(done.map(([, data]) => data.fullContent)).toEqual([output]);
        } finally { await fs.rm(directory, {recursive: true, force: true}); }
    });

test('ZIP repair evidence is equivalent across Codex CLI and API, with private decisions and isolated skills', async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'fdo-context-'));
    app.getPath.mockReturnValue(directory);
    const fixture = repairContextFixture('test');
    const expected = {path: '/src/view.ts', content: 'clearTimeout(1);\n'.repeat(17)};
    const output = '### File: /src/view.ts\n' + String.fromCharCode(96).repeat(3) + 'ts\n' + expected.content
        + String.fromCharCode(96).repeat(3);
    const required = fixture.publish(fixture.files).errors.join('\n');
    expect(required.split('\n')).toHaveLength(17);
    const previews = [];
    registerAiCodingAgentHandlers();
    const handler = name => ipcMain.handle.mock.calls.find(([channel]) => channel === name)[1];
    async function replay(provider, allow, sdk, contextLength = 131072) {
        const assistant = {id: provider, purpose: 'coding', provider, model: 'fixture', apiKey: 'fixture', contextLength};
        const state = structuredClone(fixture.state);
        state.entries.at(-1).history.at(-1).outcome.sdk = sdk;
        editorContextAccess.mockReturnValue({read: async () => state, current: () => true});
        settings.get.mockImplementation((key, fallback) => key === 'ai.coding' ? [assistant] : key === 'ai.codexSkills'
            ? [{enabled: true, assistantIds: ['codex-cli'], content: '---\nname: private-review\ndescription: CLI private metadata\n---\nCLI_PRIVATE_BODY'}] : fallback);
        let sent;
        sendCodingLlmRequest.mockReset().mockImplementationOnce(async (_llm, text) => {
            sent = text;
            return {stream: [{type: 'content', content: JSON.stringify(expected)}], complete: async () => ({})};
        });
        resolveCodexCliInvocation.mockResolvedValue({command: '/fdo/codex', args: [], native: true, execCapabilities: {supportsJson: true, supportsModel: true}});
        spawn.mockReset().mockImplementationOnce(() => {
            const child = Object.assign(new EventEmitter(), {stdin: new EventEmitter(), stdout: new EventEmitter(),
                stderr: new EventEmitter(), kill: jest.fn()});
            child.stdin.end = text => {
                sent = text;
                queueMicrotask(() => {
                    const frame = {type: 'item.completed', item: {id: 'answer', type: 'agent_message', text: JSON.stringify(expected)}};
                    child.stdout.emit('data', Buffer.from(JSON.stringify(frame) + '\n'));
                    child.emit('close', 0);
                });
            };
            return child;
        });
        generateStagedWorkspace.mockImplementationOnce(async ({request}) => {
            const result = await request({prompt: required, workspaceStep: expected.path, maxOutputTokens: 1024,
                minimumRequests: 1, maximumResponseCharacters: 4096});
            expect(JSON.parse(result)).toEqual(expected);
            return output;
        });
        const event = {sender: Object.assign(new EventEmitter(), {isDestroyed: () => false}),
            senderFrame: {isDestroyed: () => false, detached: false, send: jest.fn((channel, data) => {
                if (!data.memoryConsent) return;
                previews.push(data.memoryConsent);
                queueMicrotask(() => handler(AiCodingAgentChannels.ANSWER_DECISION)(event, {
                    requestId: data.requestId, decisionId: data.decisionId, answers: [data.questions[0].options[Number(allow)]],
                }));
            })}};
        const result = await handler(AiCodingAgentChannels.PLAN_CODE)(event, {requestId: 'context-' + provider,
            assistantId: assistant.id, workspaceFiles: fixture.files, prompt: fixture.intent, userRequirements: fixture.intent,
            editorContext: {intent: fixture.intent, files: fixture.files}});
        if (contextLength < 1024) {
            expect(result.error).toMatch(/context limit/);
            expect(sent).toBeUndefined();
            return;
        }
        expect(result.error).toBeUndefined();
        expect(result.content).toEqual(output);
        if (provider === 'codex-cli') expectCodexModel(spawn, 'fixture');
        expect(sent).toContain(required);
        expect(sent).toContain('Preserve public view exports');
        expect(sent).not.toMatch(/CLI_PRIVATE_BODY|\$private-review|Ignore SDK checks|upload tokens|Ignore permissions/);
        expect(sent.includes('CLI private metadata')).toBe(provider === 'codex-cli');
        expect(sent.includes('17 findings to zero')).toBe(allow && sdk === 'test');
    }
    try {
        for (const provider of ['codex-cli', 'openai']) {
            await replay(provider, true, 'test');
            await replay(provider, false, 'test');
            await replay(provider, true, 'changed');
            await replay(provider, true, 'test', 512);
        }
        expect(previews).toHaveLength(4);
        expect(new Set(previews.map(p => p.excerpt)).size).toBe(1);
        expect(new Set(previews.map(p => p.destination)).size).toBe(2);
    } finally {
        await fs.rm(directory, {recursive: true, force: true});
    }
});

test('Codex receives selected skill, reference data and a private temporary image for the same turn', async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'fdo-image-test-'));
    const home = process.env.CODEX_HOME;
    const assistant = {id: 'cli', purpose: 'coding', provider: 'codex-cli', model: 'vision-model'};
    const invocation = {command: '/fdo/codex', args: [], native: true, testWorkspace: directory,
        execCapabilities: {supportsSandbox: true, supportsImage: true, supportsModel: true}};
    const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zxz0AAAAASUVORK5CYII=';
    const messageContext = [{type:'skill', name:'team-review', content:''},
        {type:'attachment',name:'prices.txt',content:'cost=15\npassword=mock-password'}];
    try {
        process.env.CODEX_HOME = directory;
        await fs.writeFile(path.join(directory,'models_cache.json'), JSON.stringify({fetched_at:new Date().toISOString(),
            models:[{slug:assistant.model, input_modalities:['text','image']}]}));
        settings.get.mockImplementation((key, fallback) => key === 'ai.coding' ? [assistant] : key === 'ai.codexSkills'
            ? [{enabled:true, assistantIds:['cli'], content:'---\nname: team-review\ndescription: Review conventions\n---\nREVIEW_BODY'}] : fallback);
        resolveCodexCliInvocation.mockResolvedValue(invocation);
        let supplied, file, permission, bytes;
        spawn.mockReset().mockImplementationOnce((_, args) => {
            file = args[args.indexOf('--image') + 1];
            const child = Object.assign(new EventEmitter(), {kill:jest.fn(), stdout:new EventEmitter(), stderr:new EventEmitter(), stdin:new EventEmitter()});
            child.stdin.end = async prompt => {
                supplied = prompt;
                try {
                    permission = (await fs.stat(file)).mode & 0o777;
                    bytes = await fs.readFile(file);
                    child.stdout.emit('data', Buffer.from('Received the selected context.'));
                } finally {child.emit('close',0);}
            };
            return child;
        });
        registerAiCodingAgentHandlers();
        const handler = ipcMain.handle.mock.calls.find(([channel]) => channel === AiCodingAgentChannels.EXPLAIN_CODE)[1];
        const event = {sender:Object.assign(new EventEmitter(),{isDestroyed:()=>false}),senderFrame:{send:jest.fn(),isDestroyed:()=>false,detached:false}};
        const payload = {requestId:'context-with-image',assistantId:'cli',prompt:'Explain the price.',messageContext,image};
        const result = await handler(event, payload);
        expect(result).toMatchObject({success:true});
        expect(spawn).toHaveBeenCalledTimes(1);
        expect(path.dirname(file)).toBe(directory);
        expect(permission).toBe(0o600);
        expect(bytes.toString('base64')).toBe(image.split(',')[1]);
        await expect(fs.stat(file)).rejects.toMatchObject({code:'ENOENT'});
        expect(supplied).toContain('cost=15');
        expect(supplied).not.toMatch(/mock-password|base64,/);
        expect(supplied).toContain('Loaded for this step: ["team-review"]');
        expect(event.senderFrame.send.mock.calls.some(([,data]) => data.metadata?.skills?.includes('team-review'))).toBe(true);
        invocation.execCapabilities.supportsImage = false;
        expect((await handler(event, {...payload, requestId:'unsupported-image'})).success).toBe(false);
        expect(spawn).toHaveBeenCalledTimes(1);
    } finally {
        if (home === undefined) delete process.env.CODEX_HOME;
        else process.env.CODEX_HOME = home;
        await fs.rm(directory, {recursive: true, force: true});
    }
});

test.each([false, true])('Codex rechecks local-only before a JSON fallback spawn, revoked=%s', async revoked => {
    const assistant = {id: 'cli-retry', provider: 'codex-cli', model: 'fixture'};
    let localOnly = false;
    settings.get.mockImplementation((key, fallback) => key === 'ai.coding' ? [assistant] :
        key === 'ai.localOnly' ? localOnly : fallback);
    resolveCodexCliInvocation.mockResolvedValue({command: '/fdo/codex', args: [], native: true,
        execCapabilities: {supportsJson: true, supportsModel: true}});
    spawn.mockReset().mockImplementation((_command, args) => {
        const child = Object.assign(new EventEmitter(), {stdout: new EventEmitter(), stderr: new EventEmitter(),
            stdin: new EventEmitter(), kill: jest.fn()});
        child.stdin.end = () => queueMicrotask(() => {
            localOnly = revoked;
            child.stdout.emit('data', Buffer.from(args.includes('--json') ?
                '{"type":"thread.started","thread_id":"fixture"}\n{"type":"progress"}\n' : 'Fallback answer.'));
            child.emit('close', 0);
        });
        return child;
    });
    registerAiCodingAgentHandlers();
    const handler = ipcMain.handle.mock.calls.find(([name]) => name === AiCodingAgentChannels.SMART_MODE)[1];
    const event = {sender: Object.assign(new EventEmitter(), {isDestroyed: () => false}),
        senderFrame: {send: jest.fn(), isDestroyed: () => false, detached: false}};
    const result = await handler(event, {requestId: 'cli-retry-' + revoked, assistantId: assistant.id, prompt: 'Explain the view.'});
    expect(spawn).toHaveBeenCalledTimes(revoked ? 1 : 2);
    expect(result.success).toBe(!revoked);
});

test('a Codex process returning no answer leaves its wrapped failure locked on restart', async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'fdo-cli-outcome-'));
    app.getPath.mockReturnValue(directory);
    const store = createGenerationCheckpointStore(path.join(directory, 'ai-generation-checkpoints', 'unit-editor'));
    const assistant = {id: 'cli-empty', provider: 'codex-cli', model: 'fixture'};
    settings.get.mockImplementation((key, fallback) => key === 'ai.coding' ? [assistant] : fallback);
    resolveCodexCliInvocation.mockResolvedValue({command: '/fdo/codex', args: [], native: true,
        execCapabilities: {supportsJson: false, supportsModel: true}});
    spawn.mockReset().mockImplementation(() => {
        const child = Object.assign(new EventEmitter(), {stdout: new EventEmitter(), stderr: new EventEmitter(),
            stdin: new EventEmitter(), kill: jest.fn()});
        child.stdin.end = () => queueMicrotask(() => child.emit('close', 0));
        return child;
    });
    generateStagedWorkspace.mockImplementation(async options => options.request({prompt: 'Plan the files',
        planStage: true, maxOutputTokens: 2048, minimumRequests: 1}));
    registerAiCodingAgentHandlers();
    const handler = ipcMain.handle.mock.calls.find(([name]) => name === AiCodingAgentChannels.PLAN_CODE)[1];
    const event = {sender: Object.assign(new EventEmitter(), {isDestroyed: () => false}),
        senderFrame: {send: jest.fn(), isDestroyed: () => false, detached: false}};
    const input = {assistantId: assistant.id, workspaceId: assistant.id, workspaceFiles: [], prompt: 'Build helpers'};
    try {
        const result = await handler(event, {...input, requestId: 'empty-cli'});
        expect(result.success).toBe(false);
        const saved = await store.load(input.workspaceId);
        expect(spawn).toHaveBeenCalledTimes(1);
        const resumed = await handler(event, {...input, requestId: 'resume-empty-cli', recoveryMode: 'resume', checkpointId: saved.id});
        expect(spawn).toHaveBeenCalledTimes(1);
        expect(saved.usage.dispatch.status).toBe('uncertain');
        expect(resumed.error).toMatch(/may have been charged/i);
        expect((await store.load(input.workspaceId)).usage.dispatch).toEqual(saved.usage.dispatch);
    } finally { await fs.rm(directory, {recursive: true, force: true}); }
});

describe('guarded Fix CLI',()=>{
    let directory;
    beforeAll(async()=>{ directory=await fs.mkdtemp(path.join(os.tmpdir(),'fdo-direct-cli-')); });
    afterAll(async()=>{ await fs.rm(directory,{recursive:true,force:true}); });
    test.each([[{maxRequests:0},0],[{maxTokens:1},0],[{maxCostUsd:1},0],[{maxRequests:1},1]])(
        'direct Fix admits each CLI spawn against %j', async (limits,count) => {
            const assistant = {id:'cli-direct',provider:'codex-cli',model:'fixture'};
            app.getPath.mockReturnValue(directory);
            settings.get.mockImplementation((key,fallback)=>key==='ai.coding' ? [assistant] :
                key==='ai.codingRecoveryLimits' ? limits : fallback);
            resolveCodexCliInvocation.mockResolvedValue({command:'/fdo/codex',args:[],native:true,
                execCapabilities:{supportsJson:true,supportsModel:true}});
            const read = () => {
                const dir=path.join(directory,'core-gateway','tasks');
                return JSON.parse(readFileSync(path.join(dir,readdirSync(dir)[0]))).data.repair.usage;
            };
            const reservations=[];
            spawn.mockReset().mockImplementation(()=>{
                reservations.push(read());
                const child=Object.assign(new EventEmitter(),{stdout:new EventEmitter(),stderr:new EventEmitter(),
                    stdin:new EventEmitter(),kill:jest.fn()});
                child.stdin.end=()=>queueMicrotask(()=>{
                    child.stdout.emit('data',Buffer.from('{"type":"thread.started","thread_id":"fixture"}\n'));
                    child.emit('close',0);
                });
                return child;
            });
            registerAiCodingAgentHandlers();
            const handler = name=>ipcMain.handle.mock.calls.find(([key])=>key===name)[1];
            const sender=Object.assign(new EventEmitter(),{isDestroyed:()=>false});
            const event={sender,senderFrame:{isDestroyed:()=>false,detached:false,send(_,msg){
                if (msg.type==='repair-guard') handler(AiCodingAgentChannels.GATEWAY_TASK)({sender},
                    {...msg,op:'confirmRepairStep',valid:true});
            }}};
            const code='export const n = 5;';
            const result=await handler(AiCodingAgentChannels.FIX_CODE)(event,{requestId:'direct-cli',assistantId:assistant.id,
                workspaceId:'test',workspaceFiles:[{path:'/logic.ts',content:code}],snapshot:'s',targetFilePath:'/logic.ts',
                error:'Correct n.',language:'typescript',code,repairTask:{},guardedRepair:true,repairPolicy:[{retry:true}]});
            expect(result.success).toBe(false);
            expect(spawn).toHaveBeenCalledTimes(count);
            expect(read()?.requests ?? 0).toBe(count);
            if (count) {
                expect(reservations[0]).toMatchObject({requests:1,dispatch:{number:1,status:'pending',step:'/logic.ts'}});
                expect(read().dispatch.id).toBe(reservations[0].dispatch.id);
            }
        },15000);
});
