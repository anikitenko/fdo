/** @jest-environment node */
import {captureDependencies} from '../../src/utils/persistence/memoryDependencies';
import {accepted, liveResults, technicallyValid} from './report';
import {hardTasks, hardSeed} from './hardTasks';
import {checkReply, diagnostics} from './liveTasks';
import {createCodingContext} from '../../src/utils/ai/gateway/codingContext';
import {decisionReferences} from '../../src/utils/ai/gateway/codingReferences';

const [guarded, convention, corrected, coalescing] = hardTasks();
const source = task => task.files.find(f => f.path === task.target).content;
const check = (task, content) => checkReply(task, JSON.stringify({path: task.target, content}));
const fixed = hardSeed(guarded.id).changes[0].content;

test('guarded recurrence checks the actual branches, repeated calls and audit literal', () => {
    expect(diagnostics(guarded).length).toBeGreaterThan(0);
    expect(check(guarded, source(guarded))).toBe('diagnostics');
    expect(check(guarded, fixed)).toBe('passed');
    expect(check(guarded, fixed.replace('window.clearTimeout(999)', 'clearTimeout(999)'))).toBe('behavior');
    expect(check(guarded, fixed.replace('clearTimeout(408);', ''))).toBe('behavior');
    expect(check(guarded, fixed.replace('id !== 0', 'id === 0'))).toBe('behavior');
});

test('identical requests with distinct reviewed histories separate validity from preference', () => {
    expect(convention.intent).toEqual(corrected.intent);
    expect(convention.files).toEqual(corrected.files);
    const dual = "export const copyHint='Copy Ctrl+C / Cmd+C', pasteHint='Paste Ctrl+V / Cmd+V', undoHint='Undo Ctrl+Z / Cmd+Z';\n"
        .replaceAll(', ', '; export const ') + fixed;
    const neutral = dual.replace(/ Ctrl\+\w \/ Cmd\+\w/g, '');
    expect(check(convention, dual)).toBe('passed');
    expect(check(convention, neutral)).toBe('convention');
    expect(check(corrected, neutral)).toBe('passed');
    expect(check(corrected, dual)).toBe('convention');
    expect(check(corrected, dual.replace('Cmd+V', 'Cmd+B'))).toBe('label');
    for (const task of [convention, corrected, coalescing]) {
        const {preference, correction} = hardSeed(task.id);
        const history = [preference, correction].filter(Boolean).map((decision, i) =>
            ({decision, constraints: {dependencies: captureDependencies([], [])}, revision: i + 1, status: 'curated'}));
        const state = {enabled: true, entries: [{history}]};
        expect(decisionReferences({state, intent: task.intent})).toMatchObject([{
            changes: [], shortcut: (correction || preference).shortcut, revision: history.length,
        }]);
    }
});

test('coalescing accepts either tie policy while rejecting cross-document merges and stale overwrites', () => {
    const input = source(coalescing);
    const wired = input.replace('keyOf = workspaceKey', 'keyOf = documentKey').replace('merge = last', 'merge = newest');
    expect(check(coalescing, wired)).toBe('passed');
    expect(check(coalescing, wired.replace('version >', 'version >='))).toBe('tie-policy');
    expect(check(coalescing, input.replace('merge = last', 'merge = newest'))).toBe('behavior');
    expect(check(coalescing, input.replace('keyOf = workspaceKey', 'keyOf = documentKey'))).toBe('behavior');
});

test('the summary separates code validity, workspace agreement and local-only citations', () => {
    function result(outcome, cited = false) {
        return {outcomes: [outcome], first: accepted(outcome), success: accepted(outcome),
            calls: 1, repeatMistakes: 0, corrections: 0, retrieved: 'none', cited};
    }
    const rows = [
        {id: convention.id, round: 1, expected: 'preference', on: result('passed'), off: result('convention')},
        {id: corrected.id, round: 1, expected: 'preference', on: result('label'), off: result('passed')},
        {id: coalescing.id, round: 1, expected: 'none', on: result('tie-policy', true), off: result('passed')},
    ];
    expect(technicallyValid('label')).toBe(false);
    const summary = liveResults(rows, [convention, corrected, coalescing], 1);
    expect(summary.off).toMatchObject({technicalEventual: {count: 3, total: 3}, eventual: {count: 2},
        conventionAgreement: {count: 1, total: 2}, localDecisionCited: {count: 0}, tieAgreement: {count: 1}});
    expect(summary.on).toMatchObject({technicalFirst: {count: 2, total: 3}, eventual: {count: 2},
        conventionAgreement: {count: 1, total: 1}, localDecisionCited: {count: 1}, tieAgreement: {count: 0}});
});

test.each([true, false])('the architecture decision stays local with matching SDK %s', async matches => {
    const decision = hardSeed('coalescing').preference;
    const history = [{decision, revision: 1, status: 'curated', constraints: {dependencies: captureDependencies(coalescing.files, []), sdk: 'seed'}}];
    const state = {token: 'stable', enabled: true, entries: [{id: 'queue', history}]};
    const primary = {id: 'trial', provider: 'codex-cli', model: 'fixture', contextLength: 32000};
    const ask = jest.fn(async preview => preview.conflict && preview.destination.startsWith('Local review'));
    const inspect = jest.fn();
    const assemble = createCodingContext({
        files: coalescing.files, targets: [coalescing.target], intent: coalescing.intent,
        primary, ask, inspect, configured: () => primary, localOnly: () => false,
        read: async () => state, current: () => true,
        validator: {capabilities: {fingerprint: matches ? 'seed' : 'different'}},
    });
    const result = await assemble({assistant: primary, prompt: coalescing.intent, outputTokens: 500});
    expect(result.prompt).toBe(coalescing.intent);
    expect(ask).toHaveBeenCalledTimes(matches ? 0 : 1);
    if (!matches) expect(ask).toHaveBeenCalledWith(expect.objectContaining({conflict: true}));
    const report = inspect.mock.calls.at(-1)[0];
    expect(report.citations).toMatchObject([{id: 'queue', revision: 1}]);
    expect(JSON.stringify(report)).not.toContain(decision.text);
    expect(report.items.filter(item => item.action === 'included').map(item => item.source)).toEqual(['request']);
});
