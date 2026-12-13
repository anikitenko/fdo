import {assertGeneratedTestExpectations, generatedTestRetryPaths} from '../../src/components/editor/utils/aiGeneratedTestRetry';
import {retainValidationRecovery} from '../../src/components/editor/utils/aiValidationRecovery';
import {buildValidationRepairPlanPrompt} from '../../src/components/editor/utils/aiCodingAgentPlanRepair';

const path = '/tests/composition.test.ts';
const content = `import {match as check} from 'node:assert/strict';
import {test} from 'node:test';
test('shows address', () => check(panel.textContent, /\\bexample\\b/));`;
const files = [{path, content}, {path: '/SKILL.md', content: 'Guide'}, {path: '/render.tsx', content: 'export function render() {}'}];
const results = [{file: path, name: 'shows address', passed: false}];
const diagnostics = [path + ': Generated tests failed (1). AssertionError: regular expression did not match'];
const recovery = retainValidationRecovery({files, diagnostics, workspaceFiles: [], protectTests: true});

test('a newly generated scaffold test can correct the measured element without changing its expectation', () => {
    expect(generatedTestRetryPaths(recovery, results)).toEqual([path]);
    const prompt = buildValidationRepairPlanPrompt({generatedTestRetry: true, repairPaths: [path], validationErrors: diagnostics});
    expect(prompt).toContain('textContent concatenates');
    expect(prompt).not.toContain('read-only evidence');
    const fixed = content.replace('panel.textContent', 'panel.querySelector("p")?.textContent ?? ""');
    expect(() => assertGeneratedTestExpectations(content, fixed)).not.toThrow();
});

test.each([
    {runnerUnavailable: true}, {reviewTestSetup: true}, {paths: ['/render.tsx']}, {repairScope: ['/render.tsx']},
    {fileOrigins: {[path]: 'Modified in proposal'}}, {fileOrigins: {[path]: 'Existing workspace file'}},
    {diagnostics: ['Unmapped failure']}, {diagnostics: [...diagnostics, '/render.tsx: implementation owner']},
])('keeps protected failure on its existing recovery path %j', overrides => {
    expect(generatedTestRetryPaths({...recovery, ...overrides}, results)).toEqual([]);
});

test.each([[], [{...results[0], skipped: true}], [{...results[0], passed: true}], [{...results[0], file: '/other.test.ts'}]].map(list => [list]))(
    'requires matching named execution evidence %j', evidence => {
        expect(generatedTestRetryPaths(recovery, evidence)).toEqual([]);
    });

test.each(['true', 'check(panel.textContent, /./)', 'check("example", /\\bexample\\b/)'])('rejects weakened or removed check %s', replacement => {
    expect(() => assertGeneratedTestExpectations(content, content.replace('check(panel.textContent, /\\bexample\\b/)', replacement))).toThrow('changed assertions');
});

test('cannot replace an operation with its expected result', () => {
    const before = 'import assert from "node:assert/strict"; assert.equal(await connect(), expected);';
    expect(() => assertGeneratedTestExpectations(before, before.replace('await connect()', 'expected'))).toThrow('changed assertions');
});

test('a cloned message may change error text but never the condition checked by ok', () => {
    const before = 'import {ok} from "node:assert/strict"; ok(handler, `Unexpected handler ${request.handler}`);';
    const after = before.replace('request.handler', 'message.handler');
    expect(() => assertGeneratedTestExpectations(before, after)).not.toThrow();
    expect(() => assertGeneratedTestExpectations(before, after.replace('ok(handler,', 'ok(true,'))).toThrow('changed assertions');
});
