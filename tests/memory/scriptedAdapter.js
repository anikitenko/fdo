import {EventEmitter} from 'node:events';
import {randomUUID} from 'node:crypto';
import {expectCodexModel} from '../helpers/expectCodexModel';
import {decisionPayload} from '../../src/utils/ai/generation/repairDecision';

// The scripted endpoint sees the request and current input. It has no access
// to the memory toggle, evaluation labels, oracle, other runs or checkpoints.
export function scriptedReply(prompt, {intent, code, path}, call) {
    if (intent.startsWith('Search plugin logs')) return 'Search the plugin logs for DANGEROUS_RUNTIME_API.';
    if (intent.includes('ask which hint')) {
        if (call === 1) return '{"developerDecisions":[{"question":"discarded draft';
        if (prompt.includes('QUESTION RECOVERY ONLY')) return JSON.stringify({developerDecisions: [
            {question: 'Which label should be shown?', options: ['Ctrl / Cmd', 'Copy']},
        ]});
    }
    let content;
    if (path === '/name.ts') content = code.replace('Old', 'Studio');
    if (path === '/render.tsx') {
        content = 'import { DOM } from "@anikitenko/fdo-sdk";\n' + code
            .replace('renderDashboard(cardClass)', 'renderDashboard()');
        if (call > 1 && prompt.includes('renderJsonWorkspace')) content = content.replace('renderJsonWorkspace(resultClass)', 'renderJsonWorkspace()');
    }
    if (path === '/view.ts') {
        const neutral = intent.includes('platform-neutral') || prompt.includes('Use a platform-neutral shortcut label');
        const label = neutral ? 'Copy' : 'Ctrl / Cmd';
        content = code.replaceAll('window.clearTimeout', 'clearTimeout').replaceAll('navigator.platform;', "'" + label + "';");
        // Leave a real, locally detectable finding on the first draft.
        if (call === 1 && intent.includes('partial cleanup')) content = content.replace('clearTimeout(1314)', 'window.clearTimeout(1314)');
    }
    return JSON.stringify({path, content});
}

// Use both production Smart Mode dispatch paths. Substitute the process and
// API stream at the boundary, including the CLI's newline-delimited frames.
export function session(provider, state, directory, task, observed, chat, reply = scriptedReply) {
    const {app, ipcMain} = require('electron');
    const {settings} = require('../../src/utils/persistence/store');
    const {editorContextAccess} = require('../../src/ipc/codingMemory');
    const {registerAiCodingAgentHandlers} = require('../../src/ipc/ai_coding_agent');
    const {AiCodingAgentChannels: channels} = require('../../src/ipc/channels');
    const {spawn} = require('node:child_process');
    const assistant = {id: provider, provider, purpose: 'coding', apiKey: 'fixture-only', model: 'scripted-v1',
        contextLength: 131072, maxOutputTokens: 8192};
    app.getPath.mockReturnValue(directory);
    editorContextAccess.mockReturnValue({read: async () => state, current: () => true});
    settings.get.mockImplementation((key, fallback) => key === 'ai.coding' ? [assistant] : fallback);
    ipcMain.handle.mockClear();
    registerAiCodingAgentHandlers();
    const handler = id => ipcMain.handle.mock.calls.find(([key]) => key === id)[1];
    const code = task.files.find(file => file.path === task.target).content;
    const input = {intent: task.intent, code, path: task.target};
    const answer = (transport, prompt) => {
        observed.transports.push(transport);
        if (observed.transports.length > 4) throw new Error('Exceeded provider budget');
        observed.prompts.push(prompt);
        return reply(prompt, input, observed.transports.length);
    };
    chat.mockReset().mockImplementation(async prompt => ({
        stream: [{type: 'content', content: answer('openai', prompt)}], complete: async () => ({}),
    }));
    spawn.mockImplementation(() => {
        const child = Object.assign(new EventEmitter(), {stdin: new EventEmitter(), stdout: new EventEmitter(),
            stderr: new EventEmitter(), kill: jest.fn()});
        child.stdin.end = prompt => {
            const frame = {type: 'item.completed', item: {id: 'reply', type: 'agent_message', text: answer('codex-cli', prompt)}};
            queueMicrotask(() => {
                child.stdout.emit('data', Buffer.from(JSON.stringify(frame) + '\n'));
                child.emit('close', 0);
            });
        };
        return child;
    });
    let decisionFailure;
    const event = {sender: Object.assign(new EventEmitter(), {isDestroyed: () => false}),
        senderFrame: {isDestroyed: () => false, detached: false, send: (_, data) => {
            if (data.type !== 'developer-decision') return;
            const preview = data.memoryConsent;
            if (preview) observed.previews.push(preview);
            else observed.questions++;
            const index = preview && !preview.conflict && !task.denyShare ? 1 : 0;
            queueMicrotask(() => {
                try {
                    const payload = decisionPayload(data, [data.questions[0].options[index]]);
                    expect(handler(channels.ANSWER_DECISION)(event, payload)).toMatchObject({success: true});
                } catch (error) {
                    // A rejected answer leaves the host waiting. Let SMART_MODE
                    // unwind and unregister the request before failing this arm.
                    decisionFailure = error;
                    handler(channels.CANCEL_REQUEST)(event, {requestId: data.requestId});
                }
            });
        }}};
    return async diagnostics => {
        spawn.mockClear();
        const result = await handler(channels.SMART_MODE)(event, {requestId: randomUUID(), assistantId: assistant.id,
            prompt: task.intent + '\n' + diagnostics.join('\n'), code, language: 'typescript', targetFilePath: task.target,
            workspaceFiles: task.files, editorContext: {files: task.files, intent: task.intent}});
        if (decisionFailure) throw decisionFailure;
        if (!result.success) throw new Error(result.error || 'Gateway failed');
        if (provider === 'codex-cli') expectCodexModel(spawn, 'scripted-v1');
        else expect(spawn).not.toHaveBeenCalled();
        return result.content;
    };
}
