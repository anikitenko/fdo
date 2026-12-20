import {runWithDeveloperDecisions} from '../../src/utils/ai/generation/codingDecision';
import {generateStagedWorkspace} from '../../src/utils/ai/generation/codingWorkspaceGeneration';
import {readRepairRevisit} from '../../src/utils/ai/generation/workspaceRepairRevisit';

const actions = '/features/calculator/actions.ts';
const root = '/render.tsx';
const spec = '/tests/acceptance.test.ts';
const view = '/features/calculator/render.ts';
const other = '/unrelated.ts';
const paths = [actions, root, spec, view];
const original = [...paths, other].map((path, i) => ({path, content: 'export const initial = ' + i + ';'}));
const run = (request, options = {}) => generateStagedWorkspace({
    request, prompt: 'Wire Equals and Enter together', workspaceFiles: original, repairPaths: paths, ...options,
});
const file = (path, source) => JSON.stringify({path, lines: source.split('\n')});
const revisit = (...paths) => 'FDO_REVISIT: ' + JSON.stringify({paths, reason: 'Use the same equals binding for Enter and click.'});

test.each([false, true])('late calculator finding reopens earlier drafts and resumes, streaming=%s', async streamFiles => {
    const stages = [], checks = [];
    const before = JSON.stringify(original);
    const drafts = [
        "export const binding = 'click';",
        "export const rootId = 'calculator';",
        "import {test} from 'node:test';\nimport assert from 'node:assert/strict';\nimport {binding} from '../features/calculator/actions';\ntest('equals', () => assert.equal(binding, 'click'));",
        revisit(actions, root, spec),
        "export const binding = 'equals';",
        "import {binding} from './features/calculator/actions';\nexport const rootId = 'calculator-' + binding;",
        "import {test} from 'node:test';\nimport assert from 'node:assert/strict';\nimport {binding} from '../features/calculator/actions';\ntest('equals', () => assert.equal(binding, 'equals'));",
        "import {binding} from './actions';\nexport const wired = [binding, 'Enter'];",
    ];
    const request = jest.fn(async ({workspaceStep}) => {
        const source = drafts.shift();
        if (source === undefined) throw Error('unexpected dispatch');
        return streamFiles ? source : file(workspaceStep, source);
    });
    const result = await run(request, {streamFiles, onStage: stage => stages.push(stage.label),
        validateRepairFile: (candidate, workspace) => { checks.push(workspace); return []; }});
    const calls = request.mock.calls.map(([call]) => call);
    expect(calls.map(call => call.workspaceStep)).toEqual([...paths, ...paths]);
    expect(calls[3].prompt).toContain('FDO_REVISIT:');
    expect(calls[4].prompt).toContain("export const binding = 'click'");
    expect(calls[4].prompt).toContain('same equals binding');
    expect(calls[7].prompt).toContain("export const binding = 'equals'");
    expect(checks.at(-1).find(item => item.path === root).content).toContain('calculator-');
    expect(stages).toContain('Revisiting earlier repair: ' + actions);
    expect(stages).toContain('Resuming repair: ' + view);
    expect(result.match(/^### File: .+$/gm)).toEqual(paths.map(path => '### File: ' + path));
    expect(result).not.toMatch(/FDO_REVISIT|unrelated|initial|binding = 'click'/);
    expect(JSON.stringify(original)).toBe(before);
});

test('a late export mismatch repairs the approved caller without regenerating its producer or siblings', async () => {
    const request = jest.fn()
        .mockResolvedValueOnce(file(root, "import {oldName} from './features/calculator/actions';\nexport const wired = oldName;"))
        .mockResolvedValueOnce(file(other, 'export const kept = true;'))
        .mockResolvedValueOnce(file(actions, 'export const equals = 1;'))
        .mockResolvedValueOnce(file(root, "import {equals} from './features/calculator/actions';\nexport const wired = equals;"));
    const result = await run(request, {repairPaths: [root, other, actions]});
    expect(request.mock.calls.map(([call]) => call.workspaceStep)).toEqual([root, other, actions, root]);
    expect(result).toContain('kept = true');
    expect(result).not.toContain('oldName');
    expect(result.match(/^### File: /gm)).toHaveLength(3);
});

test.each([[other], [actions, other], [root], [spec], [actions, actions], ['/SKILL.md'], ['../actions.ts']])(
    'rejects an invalid or partially authorized revisit starting with %s', async (...targets) => {
        const request = jest.fn().mockResolvedValueOnce(file(actions, 'export const binding = 1;'))
            .mockResolvedValueOnce(revisit(...targets));
        await expect(run(request)).rejects.toThrow('Invalid repair revisit');
        expect(request).toHaveBeenCalledTimes(2);
    });

test('a path can be reopened only once and the whole remaining queue must fit the budget', async () => {
    const request = () => jest.fn().mockResolvedValueOnce(file(actions, 'export const a = 1;'))
        .mockResolvedValueOnce(revisit(actions)).mockResolvedValueOnce(file(actions, 'export const a = 2;'))
        .mockResolvedValueOnce(revisit(actions));
    const limited = request();
    await expect(run(limited, {assertBudget: n => {
        if (limited.mock.calls.length === 2 && n === 4) throw Error('insufficient budget');
    }})).rejects.toThrow('insufficient budget');
    expect(limited).toHaveBeenCalledTimes(2);
    const looping = request();
    await expect(run(looping)).rejects.toThrow('Invalid repair revisit');
    expect(looping).toHaveBeenCalledTimes(4);
});

test('a marker embedded in code or a different file response cannot dispatch a revisit', () => {
    expect(readRepairRevisit(file(root, '// ' + revisit(actions)), root, [actions])).toBeNull();
    expect(readRepairRevisit(file(other, revisit(actions)), root, [actions])).toBeNull();
    expect(readRepairRevisit(file(root, revisit(actions) + '\nexport {};'), root, [actions])).toBeNull();
});

test('a late developer answer stays binding while revisiting and resuming', async () => {
    const answers = [];
    const ask = jest.fn(async () => ['Use both bindings']);
    const question = {question: 'Which bindings?', options: ['Click', 'Enter', 'Use both bindings']};
    const responses = [
        file(actions, 'export const both = false;'),
        file(view, 'FDO_ASK:' + JSON.stringify(question)),
        file(view, revisit(actions)),
        file(actions, 'export const both = true;'),
        file(view, "import {both} from './actions';\nexport const wired = both;"),
    ];
    const provider = jest.fn(async () => ({success: true, content: responses.shift()}));
    const result = await run(async ({prompt}) => (await runWithDeveloperDecisions({
        prompt, answers, ask, run: provider,
    })).content, {repairPaths: [actions, view]});
    expect(ask).toHaveBeenCalledTimes(1);
    expect(provider).toHaveBeenCalledTimes(5);
    for (const [prompt] of provider.mock.calls.slice(2)) expect(prompt).toContain('Use both bindings');
    expect(result).toContain('both = true');
    expect(result).toContain('wired = both');
});

const fixtureSource = "import {test} from 'node:test';\nimport assert from 'node:assert/strict';\nconst evaluations = 1;\ntest('Enter and Equals', () => assert.equal(evaluations, 1));";
const fixtureRepair = fixtureSource.replace('const evaluations', 'const evaluations: number');
const scopeOption = 'Reissue the repair with /tests/acceptance.test.ts included alongside the renderer, bindings and render entry. Preserve every named test and assertion.';
const scopeQuestion = {question: 'The guide is approved. The current repair order still omits /tests/acceptance.test.ts. Which scope should the editor issue?',
    options: [scopeOption, 'Keep the current order', 'Stop here']};

async function changeOrder({answer = scopeOption, question = scopeQuestion, extra = spec, source = fixtureRepair} = {}) {
    const answers = [];
    const ask = jest.fn(async () => [answer]);
    const responses = [
        file(actions, 'export const usesEnter = true;'),
        file(view, 'FDO_ASK:' + JSON.stringify(question)),
        file(view, 'export const wired = true;'),
        file(extra, source),
    ];
    const additions = [];
    const calls = [];
    const result = await run(async ({prompt, repairOrder, workspaceStep}) => {
        calls.push({prompt, workspaceStep});
        return (await runWithDeveloperDecisions({prompt, answers, ask, repairOrder,
            run: async () => ({success:true,content:responses.shift()})})).content;
    }, {repairPaths:[actions,view], workspaceFiles:original.map(f => f.path === spec ? {...f,content:fixtureSource} : f),
        onRepairPathsAdded: paths => additions.push(...paths)});
    expect(ask).toHaveBeenCalledTimes(1);
    expect(calls.map(item => item.workspaceStep)).toEqual([actions,view,view,extra]);
    expect(calls[2].prompt).toContain('UPDATED HOST REPAIR ORDER');
    expect(additions).toEqual([extra]);
    expect(result).toContain('### File: ' + extra);
}

test('the selected answer extends a running repair without replaying completed files', async () => {
    await changeOrder();
});
test('a custom answer can change an implementation order without a test-specific keyword', async () => {
    await changeOrder({answer:'Wire the keyboard handler in /render.tsx too.', extra:root, source:'export const root = true;'});
});
test('structured choices work when the answer does not name a path', async () => {
    const options = ['Use both files', 'Leave it', 'Stop'];
    await changeOrder({question:{question:'Which implementation?', options, repairPathsByOption:[[root],[],[]]},
        answer: options[0], extra:root, source:'export const root = true;'});
});
test.each([['Enter and Equals','different test'],['evaluations, 1','evaluations, 2']])('a changed %s blocks a fixture repair', async (from,to) => {
    await expect(changeOrder({source:fixtureRepair.replace(from,to)})).rejects.toThrow(/named tests|changed assertions/);
});

test.each([true, false])('compact repair adds the existing root manifest only on approval=%s', async approved => {
    const manifest = '/package.json';
    const workspaceFiles = [{path: view, content: 'export const value = 1;'},
        {path: manifest, content: '{"name":"plugin"}'}, {path: '/other/package.json', content: '{}'}];
    const options = ['Declare required features', 'Keep the manifest unchanged', 'Stop'];
    const question = {question: 'Include the manifest?', options, repairPathsByOption: [[manifest], [], []]};
    const replies = [JSON.stringify({developerDecisions: [question]}),
        JSON.stringify({edits: [{start: 1, end: 1, after: 'export const value = 2;'}]}),
        file(manifest, '{"name":"plugin","fdo":{"compatibility":{"features":["aiDesktopSessions"]}}}')];
    const answers = [], additions = [];
    const request = jest.fn(async ({prompt, repairOrder}) => (await runWithDeveloperDecisions({
        prompt, answers, repairOrder,
        ask: async questions => {
            expect(questions[0].availablePaths).toEqual([manifest]);
            return [options[approved ? 0 : 1]];
        },
        run: async () => ({success: true, content: replies.shift()}),
    })).content);
    const result = await run(request, {workspaceFiles, repairPaths: [view], repairRecoveryPath: view,
        onRepairPathsAdded: paths => additions.push(...paths)});
    expect(result).toContain('export const value = 2;');
    expect(additions).toEqual(approved ? [manifest] : []);
    expect(result.includes('### File: /package.json')).toBe(approved);
    if (approved) {
        expect(request.mock.calls[1][0].prompt).toContain('SCOPED LINE RANGE REPAIR');
        expect(request.mock.lastCall[0].prompt).toContain('fdo.compatibility.features');
    }
});

test('a rejected fixture is reopened alone before the next checkpoint, preserving verified siblings', async () => {
    const saves = [];
    const approved = {path:actions, content:'export const ready = true;'};
    const invalid = {path:spec, content:fixtureSource.replace('evaluations, 1','evaluations, 2')};
    const request = jest.fn(async ({workspaceStep}) => workspaceStep === spec ? file(spec, fixtureRepair) : file(view, 'export const wired = true;'));
    await run(request, {repairPaths:[actions,spec,view],
        workspaceFiles:original.map(f => f.path === spec ? {...f,content:fixtureSource} : f),
        repairCheckpoint:{added:[spec], completed:[approved,invalid],pending:[view]},
        onCheckpoint:saved => saves.push(saved)});
    expect(saves[0].completed.map(f => f.path)).toEqual([actions]);
    expect(request.mock.calls.map(([data]) => data.workspaceStep)).toEqual([spec,view]);
    expect(request.mock.calls[0][0].prompt).toContain('FIXTURE-ONLY APPROVAL');
    expect(request.mock.calls[1][0].prompt).not.toContain('evaluations, 2');
});

test('compact resume requests only line edits to an approved test fixture', async () => {
    const request = jest.fn(async () => JSON.stringify({edits:[{start:3, end:3, after:'const evaluations: number = 1;'}]}));
    const result = await run(request, {compactRepairContext:true, repairPaths:[actions,spec],
        workspaceFiles:original.map(f => f.path === spec ? {...f,content:fixtureSource} : f),
        repairCheckpoint:{added:[spec], completed:[{path:actions, content:'export const ready = true;'}],pending:[spec]}});
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][0].prompt).toContain('SCOPED LINE RANGE REPAIR');
    expect(result).toContain(fixtureRepair);
});
