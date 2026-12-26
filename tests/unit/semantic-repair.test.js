/** @jest-environment node */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { semanticTrace, semanticAdvice } from '../../src/utils/ai/gateway/semanticRepair.cjs';
import { createCoreTaskStore } from '../../src/utils/ai/gateway/coreTasks';
import { openRepair } from '../../src/utils/ai/gateway/repairTasks';
import { runRepairFlow } from '../../src/utils/ai/gateway/repairFlow';
import { correctionPrompt } from '../../src/utils/ai/gateway/repairExamples';
import { collectRepairObservations } from '../../src/utils/ai/gateway/repairObservations';

const make = (check, input, actual, expected) => ({ check, input, actual, expected, verified: true });
const focus = (...examples) => ({ path: '/f.ts', symbol: 'scale', examples });
const failed = (check) => ({ check, outcome: 'failed', origin: 'runner' });

test.each([
    ['0', '-0', 'signed zero'],
    ['-4', '4', 'sign'],
    ['0.3', '0.30000000000000004', 'precision'],
    ['12', '3', 'output contract'],
])('classifies measured numeric divergence %s vs %s without test labels', (expected, actual, kind) => {
    const trace = semanticTrace();
    const current = focus(make('a', '[2]', actual, expected));
    expect(trace(current, [failed('a')]).primary.kind).toBe(kind);
    expect(trace(current, [failed('a')]).primary.kind).toBe('repeat');
    expect(trace({ ...current, path: '/elsewhere.ts' }, [failed('a')]).primary.kind).toBe(kind);
});

test('only matching public observations are comparable and conflicting requirements abstain', () => {
    const trace = semanticTrace();
    const a = make('a', '[1]', '0', '4'),
        b = make('b', '[2]', '0', '5');
    const observed = [failed('a'), failed('b')];
    expect(trace(focus(a, b), observed).primary).toMatchObject({ kind: 'collision', contrast: '[2]' });
    expect(trace(focus(a, { ...b, input: '[1]' }), observed)).toBeUndefined();
    expect(trace(focus(a), [failed('b')])).toBeUndefined();
    expect(trace(focus({ ...a, verified: false }), observed)).toBeUndefined();
    expect(trace(focus({ ...a, input: '[secret]' }), observed)).toBeUndefined();
    expect(trace({ ...focus(a), controlsOnly: true }, observed)).toBeUndefined();
    expect(semanticAdvice('arbitrary message')).toBe('');
});

test('reconcile a gain and a regression from the original checkpoint without leaking runner data', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'fdo-semantic-'));
    const source = (expr) => ({ path: '/f.ts', content: 'export function scale(x:number){return ' + expr + ';}' });
    const files = [
        source('x+1'),
        {
            path: '/f.test.ts',
            content:
                "import {test} from 'node:test'; import assert from 'node:assert/strict';" +
                "import {scale} from './f'; test('a',()=>assert.equal(scale(1),2)); test('b',()=>assert.equal(scale(3),6));",
        },
    ];
    const results = (a, b) =>
        [a, b].map((actual, i) => ({
            file: files[1].path,
            name: i ? 'b' : 'a',
            passed: actual === (i ? 6 : 2),
            ...(actual !== (i ? 6 : 2) && {
                failureKind: 'assertion',
                comparison: { expected: i ? '6' : '2', actual: String(actual) },
                message: 'do not echo',
            }),
        }));
    try {
        const task = openRepair(
            createCoreTaskStore(dir),
            { workspace: 'scale', files, snapshot: 'snap', sdk: 'sdk', policy: 'grant' },
            { request: 'Fix scaling', paths: ['/f.ts'] },
        );
        const propose = jest.fn(async ({ feedback }) => [source(feedback ? '2*x' : 'x+3')]);
        const result = await runRepairFlow({
            workspace: files,
            task,
            destination: 'test',
            assertActive: () => {},
            authorize: async () => true,
            focusBaseline: true,
            canRecover: () => null,
            propose,
            reproduce: async () => ({ results: results(2, 4) }),
            validate: async (draft, guard, attemptId) => {
                await guard('checks');
                const bad = draft[0].content.includes('x+3');
                const rows = results(bad ? 4 : 2, 6);
                const checks = ['source', 'publishing', 'types', 'contracts', 'build', 'tests'].map((id) => ({
                    id,
                    status: id === 'tests' && bad ? 'failed' : 'passed',
                }));
                return {
                    checks,
                    errors: bad ? ['do not echo'] : [],
                    results: rows,
                    observations: collectRepairObservations(
                        {
                            workspaceFiles: files,
                            files: draft,
                            scope: ['/f.ts'],
                            taskId: task.record.id,
                            attemptId,
                        },
                        { checks, tests: { results: rows } },
                    ),
                };
            },
        });
        expect(result.report.phase).toBe('ready');
        expect(propose).toHaveBeenCalledTimes(2);
        const retry = propose.mock.calls[1][0];
        expect(retry.workspace[0]).toEqual(files[0]);
        expect(retry.feedback).toContain('Separate the checks');
        expect(retry.focus.semantic).toMatchObject({
            primary: { input: '[1]', lost: true },
            preserved: [{ input: '[3]', expected: '6' }],
        });
        const { text } = correctionPrompt({ ...retry, source: files[0].content, budget: 8000 });
        expect(text).toContain('previouslyFailedCheckNowPassing');
        expect(text).not.toContain('do not echo');
        expect(JSON.stringify(result.report)).not.toContain('previouslyFailedCheckNowPassing');
    } finally {
        rmSync(dir, { force: true, recursive: true });
    }
});
