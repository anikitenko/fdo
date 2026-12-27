/** @jest-environment node */
import { createCodingGateway } from '../../src/utils/ai/gateway/responseProtocol';
import {
    generateStagedWorkspace,
    validateWorkspaceFile,
} from '../../src/utils/ai/generation/codingWorkspaceGeneration';
import { bindingChoices, structuredText, validateBindings } from '../../src/utils/ai/gateway/structuredRepair.cjs';
import { validatePluginTypeScriptRepair } from '../../src/utils/sdk/pluginWorkspaceTypecheck';

jest.mock('../../src/utils/plugins/runtime/pluginRuntimeBundle', () => ({
    getHostPluginNodeModulesPath: () => require('node:path').resolve('node_modules'),
}));

const file = { path: '/logic.ts', content: 'export function add(left:number,right:number) {return left-right;}' };
const focus = {
    path: file.path,
    symbol: 'add',
    examples: [{ test: '/add.test.ts', input: '[3,1]', actual: '2', expected: '4' }],
};
const correct = file.content.replace('left-right', 'left+right');
const encode = (content) => JSON.stringify({ path: file.path, lines: [content] });
const fenced = (text) => '\x60\x60\x60json\n' + text + '\n\x60\x60\x60';

test('unwrap one complete JSON object, never splice across blocks or guess a closing brace', () => {
    expect(structuredText(fenced(encode(correct)))).toBe(encode(correct));
    for (const text of [fenced('{}') + fenced('{}'), 'ignore ' + fenced('{}'), '{"path":']) {
        expect(structuredText(text)).toBe(text);
    }
});

test('bind against the current exported runtime operations and named record only', () => {
    const client = 'function hidden(){}; export declare function stub():void; export function send(){}';
    const model = 'type Other = {secret:string}; export interface Data {name:string; id:number}';
    const choices = bindingChoices(client, model, 'Data');
    expect(choices).toEqual({ operation: ['send'], field: ['name'] });
    const valid = { operation: 'send', field: 'name' };
    expect(validateBindings(valid, choices)).toBeNull();
    expect(validateBindings(valid, bindingChoices(client.replace('send', 'post'), model, 'Data'))).toEqual({
        kind: 'identifier',
        keys: ['operation'],
    });
    expect(validateBindings({ ...valid, field: 'Name' }, choices)).toEqual({
        kind: 'identifier',
        keys: ['field'],
    });
    expect(validateBindings({ ...valid, extra: true }, choices).kind).toBe('shape');
    expect(() => bindingChoices(client, model, 'Missing')).toThrow();
});

test.each([
    [encode(correct.replace('left:number', 'other:number')), 'identifier'],
    [encode(correct.replace('add', 'wrong')), 'identifier'],
    [encode(correct.replace('left+right', 'missingName+right')), 'identifier'],
    [JSON.stringify({ path: file.path, source: correct }), 'shape'],
    [JSON.stringify({ path: '/another.ts', source: correct }), undefined],
    [encode(correct + ' export const outside = true;'), undefined],
])('a rejected reply %s reports only safe recovery metadata', async (reply, kind) => {
    const request = jest
        .fn()
        .mockResolvedValueOnce(reply)
        .mockResolvedValueOnce(fenced(encode(correct)));
    const onValidation = jest.fn();
    const plan = await generateStagedWorkspace({
        prompt: 'Fix addition',
        workspaceFiles: [file],
        request,
        onValidation,
        validateRepairFile: validatePluginTypeScriptRepair,
        correction: { focus, feedback: 'Retry', goal: 'Fix addition' },
        repairPaths: [file.path],
    });
    expect(plan).toContain('left+right');
    expect(request).toHaveBeenCalledTimes(2);
    const issue = onValidation.mock.calls[0][0].correctionIssue;
    expect(issue?.kind).toBe(kind);
    if (kind === 'identifier') {
        expect(issue.guidance).toContain('["left","right"]');
        expect(issue.guidance).not.toMatch(/other|missingName|wrong|outside|TS2304/);
    }
});

test.each([
    [encode(correct.replace('export ', '')), 'declaration'],
    [encode(correct.replace('left+right', 'missingName+right')), 'identifier'],
    [encode(correct.slice(0, -1)), 'syntax'],
    [encode(correct + ' export const extra = 1;'), 'scope'],
    [JSON.stringify({ path: '/outside.ts', lines: [correct] }), 'scope'],
    [JSON.stringify({ path: file.path, unexpected: 'hidden' }), 'shape'],
    ['{"path":', 'format'],
])('managed declaration returns a single typed rejection for %s', async (reply, kind) => {
    const request = jest.fn().mockResolvedValue(reply);
    await expect(
        generateStagedWorkspace({
            prompt: 'Fix addition',
            workspaceFiles: [file],
            request,
            validateRepairFile: validatePluginTypeScriptRepair,
            correction: { focus, managed: true, feedback: 'Baseline', goal: 'Fix addition' },
            repairPaths: [file.path],
        }),
    ).rejects.toMatchObject({ code: 'REPAIR_RETRY_REJECTED', correctionIssue: { kind } });
    expect(request).toHaveBeenCalledTimes(1);
});

test('a rejected gateway envelope is attributed before the focused request resolves', async () => {
    const gateway = createCodingGateway({ taskId: 'focused', files: [file] });
    const request = jest.fn(({ onFileReply }) =>
        gateway
            .begin({
                mode: 'file',
                target: file.path,
                validateWorkspaceFile,
                onFileReply,
            })
            .finish(JSON.stringify({ path: file.path, extra: 'sensitive' })),
    );
    await expect(
        generateStagedWorkspace({
            prompt: 'Fix addition',
            workspaceFiles: [file],
            request,
            repairPaths: [file.path],
            correction: { focus, managed: true, feedback: 'Baseline', goal: 'Fix addition' },
        }),
    ).rejects.toMatchObject({ code: 'REPAIR_RETRY_REJECTED', correctionIssue: { kind: 'shape' } });
    expect(request).toHaveBeenCalledTimes(1);
});
