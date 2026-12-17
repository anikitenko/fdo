/** @jest-environment node */
import fs from 'node:fs';
import {heldOut} from './cases';
import {seedMemory, replay} from './replay';
import {pairedResults} from './report';

jest.mock('electron', () => ({app: {getVersion: () => '1.0', getPath: jest.fn(), getAppPath: () => process.cwd(),
    isPackaged: false}, ipcMain: {handle: jest.fn()}}));
jest.mock('electron-log/main', () => ({warn: jest.fn()}));
jest.mock('../../src/ipc/codingMemory', () => ({editorContextAccess: jest.fn()}));
jest.mock('../../src/utils/persistence/store', () => ({settings: {get: jest.fn(), set: jest.fn()}}));
jest.mock('../../src/utils/plugins/runtime/pluginRuntimeBundle', () => ({
    getHostPluginNodeModulesPath: () => require('node:path').resolve('node_modules'),
}));
jest.mock('node:child_process', () => ({spawn: jest.fn(), execFile: jest.fn()}));
jest.mock('../../src/utils/ai/codex/codexCli', () => ({resolveCodexCliInvocation: async () => ({
    command: '/fixture/codex', args: [], native: true, execCapabilities: {supportsJson: true},
})}));
jest.mock('../../src/utils/plugins/security/pluginAssistantIsolation', () => ({
    CODEX_PROPOSAL_FEATURES: [], createPluginAssistantIsolation: async invocation => ({
        command: invocation.command, args: [], options: {shell: false}, cleanup: async () => {},
    }),
}));
jest.mock('../../src/utils/ai/providers/aiProviderClient', () => ({
    __esModule: true, default: class {system() {} abort() {} chat(...args) {return mockChat(...args);}},
}));

const mockChat = jest.fn();
// Re-evaluating TypeScript's sync channel registers another process exit
// handler. Share only the tool binary and API constructors. Every SDK scan
// creates and disposes its own compiler and snapshot.
const compiler = jest.requireActual('../../src/utils/sdk/typeScriptRuntime').loadTypeScriptRuntime(require);
jest.doMock('../../src/utils/sdk/typeScriptRuntime', () => ({loadTypeScriptRuntime: () => compiler}));

const adapters = ['openai', 'codex-cli'];
const rows = [];
let seed;
beforeAll(async () => { seed = await seedMemory(mockChat); }, 60000);
for (const provider of adapters) {
    test.each(heldOut())(provider + ' • $id', async task => {
        const off = await replay(provider, task, seed, false, mockChat);
        const on = await replay(provider, task, seed, true, mockChat);
        rows.push({provider, id: task.id, expected: task.expected, off, on});
        for (const arm of [off, on]) {
            expect(arm.cancelled).toBe(!!task.cancel);
            expect(arm.success).toBe(!task.cancel);
            expect(arm.first).toBe(!task.cancel && !task.malformed && !['last-five', 'sdk-calls'].includes(task.id));
        }
    }, 60000);
}

afterAll(() => {
    if (rows.length !== adapters.length * heldOut().length) return;
    const summary = Object.fromEntries(adapters.map(provider =>
        [provider, pairedResults(rows.filter(row => row.provider === provider))]));
    const report = {version: 1, mode: 'scripted', model: 'scripted-v1', seedProvider: 'openai',
        sdk: require('@anikitenko/fdo-sdk/package.json').version,
        repetitions: 1, variability: null, liveTrials: 0, localModelTrials: 0, conclusion: 'inconclusive', summary, rows};
    const json = JSON.stringify(report, null, 2);
    expect(json).not.toMatch(/PRIVATE_TRAINING_NOTE|navigator|Ctrl|apiKey|prompt|excerpt|assistantId/);
    fs.mkdirSync('artifacts', {recursive: true});
    fs.writeFileSync('artifacts/coding-memory-benchmark.json', json + '\n');
});
