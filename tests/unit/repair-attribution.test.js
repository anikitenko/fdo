/** @jest-environment node */
import AiProviderClient from '../../src/utils/ai/providers/aiProviderClient';
import { sendCodingLlmRequest } from '../../src/utils/ai/generation/codingLlmRequest';
import { consume, openaiEvents, responseFor } from '../helpers/aiProviderWire';
import { stampSkillFingerprint } from '../../src/utils/sdk/pluginGuideFingerprint';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCoreTaskStore } from '../../src/utils/ai/gateway/coreTasks';
import { openRepair, repairCommand } from '../../src/utils/ai/gateway/repairTasks';
import { collectRepairObservations } from '../../src/utils/ai/gateway/repairObservations';
import { runRepairFlow } from '../../src/utils/ai/gateway/repairFlow';
import { repairObserver, startAttribution } from '../../src/utils/ai/gateway/repairAttribution';
import { generateStagedWorkspace } from '../../src/utils/ai/generation/codingWorkspaceGeneration';
import { parseAiWorkspacePlanResponse } from '../../src/components/editor/utils/aiCodingAgentPlanResponse';
import { modules } from '../../src/utils/ai/gateway/synthesis/programs.cjs';
import { createRecoveryBudget } from '../../src/utils/ai/gateway/recoveryBudget';
import { exploreDomain, identifyDomain } from '../../src/utils/ai/gateway/domainRepair';

jest.mock('../../src/utils/ai/gateway/domainRepair', () => ({
    identifyDomain: jest.fn(),
    exploreDomain: jest.fn(),
}));

const logic = { path: '/calc.ts', content: 'export function sum(a,b){return a-b;}' };
const proof = {
    path: '/private.test.ts',
    content: `import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sum} from './calc';
import {expected} from './reference';
test('private-case',()=>assert.equal(sum(2,3),expected));`,
};
const oracle = { path: '/reference.ts', content: 'export const expected=5;' };
const helper = { path: '/test-helpers.ts', content: '// private-helper' };
const baseline = [logic, proof, oracle, helper];
const result = { file: proof.path, name: 'private-case', passed: false };
let dir;
beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'attribution-'));
});
afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    jest.resetAllMocks();
});

function setup(workspace = baseline, paths = [logic.path], guarded = false) {
    const store = createCoreTaskStore(dir);
    const context = { workspace: 'fixture', files: workspace, snapshot: 'snap', sdk: 'sdk', policy: 'locked', guarded };
    const task = openRepair(store, context, { paths, request: 'private-prompt' });
    const events = [];
    const driver = {
        task,
        workspace,
        destination: 'route',
        assertActive: () => {},
        authorize: async () => true,
        reproduce: async () => ({ results: [result] }),
        canRecover: () => null,
        propose: jest.fn(),
        validate: jest.fn(),
        onAttribution: (row) => events.push(row),
        publish: (row) => events.push(row.phase),
    };
    const inspect = () => createCoreTaskStore(dir).inspect(['editor', 'fixture']).repair;
    return { driver, inspect, events, context };
}
async function denied(files, expected, workspace = baseline, paths = [logic.path], configure = () => {}) {
    const before = JSON.stringify(workspace);
    const { driver, inspect, events } = setup(workspace, paths);
    driver.propose.mockImplementation(async () => {
        for (const f of files) repairObserver(driver.task).decoded(f.path, f.content);
        return files;
    });
    configure(driver);
    await expect(runRepairFlow(driver)).rejects.toThrow(/scope changed|Protected verification/);
    const saved = inspect();
    expect(saved).toMatchObject({
        paths,
        policy: 'locked',
        applying: false,
        flow: { phase: 'blocked', reason: 'scope' },
    });
    expect(saved.attribution.rejection).toMatchObject(expected);
    expect(events.slice(-2)).toEqual([saved.attribution, 'blocked']);
    expect(driver.propose).toHaveBeenCalledTimes(1);
    expect(driver.validate).not.toHaveBeenCalled();
    expect(JSON.stringify(workspace)).toBe(before);
    expect(JSON.stringify(saved.attribution)).not.toMatch(/private|\.ts|export |function |oracle-value/);
    return saved.attribution;
}
test.each([
    ['missing-path', []],
    ['duplicate-path', [logic, logic]],
    ['extra-path', [logic, { path: '/private-leak.ts', content: 'private-body' }]],
])('path-set rejects %s before validation', async (category, files) => {
    const row = await denied(files, {
        boundary: 'path-set',
        category,
        origin: files.length ? 'provider' : 'unknown',
    });
    expect(row.rejection.path).toMatch(/^[a-f0-9]{32}$/);
});
test.each([
    [helper, 'helper'],
    [oracle, 'oracle'],
    [proof, 'test'],
])('detects protected bytes in %s', async (file, role) => {
    await denied(
        [{ ...file, content: file.content + ' // oracle-value' }],
        {
            boundary: 'merged-verification',
            category: 'protected-content',
            origin: 'provider',
            before: role,
            after: role,
        },
        baseline,
        [file.path],
    );
});
test('a changed subject binding is distinct from a path change', async () => {
    await denied([{ ...logic, content: 'export const sum=0;' }], {
        boundary: 'merged-verification',
        category: 'role-change',
        before: 'subject',
        after: 'ambiguous',
        origin: 'provider',
    });
});
test.each([true, false])('guarded local named export, proven callable=%s', async (proven) => {
    const before = JSON.stringify(baseline);
    const { driver, inspect, context } = setup(baseline, [logic.path], true);
    const body = proven ? '(a,b)=>a+b' : 'make((a,b)=>a+b)';
    const candidate = { ...logic, content: `const impl=${body}; export {impl as sum};` };
    const results = [{ ...result, passed: true }];
    driver.propose.mockImplementation(async () => {
        const audit = repairObserver(driver.task);
        audit.decoded(candidate.path, candidate.content);
        audit.normalized(candidate.path, candidate.content);
        return [candidate];
    });
    driver.validate.mockImplementation(async (files, guard, attemptId) => {
        await guard('checks');
        const checks = ['source', 'publishing', 'types', 'contracts', 'build', 'tests']
            .map((id) => ({ id, status: 'passed' }));
        const observations = collectRepairObservations({
            workspaceFiles: baseline, files, scope: [logic.path], taskId: driver.task.record.id, attemptId,
        }, { checks, tests: { results } });
        return { checks, observations, results, errors: [] };
    });
    if (proven) {
        const draft = await runRepairFlow(driver);
        expect(draft.files).toEqual([candidate]);
        expect(draft.report.phase).toBe('ready');
    } else {
        await expect(runRepairFlow(driver)).rejects.toThrow(/Protected verification/);
    }
    const { attribution, flow, completed, outstanding } = inspect();
    expect(attribution.revisions).toHaveLength(1);
    const [file] = attribution.revisions;
    expect(file.decoded).toMatch(/^[a-f0-9]{32}$/);
    expect(file).toMatchObject({ approvedIndex: 0, origin: 'provider', staged: file.decoded, normalized: file.decoded });
    expect(driver.propose).toHaveBeenCalledTimes(1);
    expect(driver.validate).toHaveBeenCalledTimes(proven ? 1 : 0);
    expect(inspect()).toMatchObject({ applying: false, policy: 'locked', paths: [logic.path] });
    const command = {
        proposal: [candidate], requirements: { requiredInteractionPaths: [], requiredTestRuns: [] },
        results, reviewRevision: flow.presented?.revision,
    };
    let token = driver.task.token;
    const send = (op, fields = {}) => repairCommand(createCoreTaskStore(dir), context, { ...command, token, op, ...fields });
    if (proven) {
        expect(attribution.rejection).toBeUndefined();
        expect(completed).toEqual([candidate]);
        token = send('validate');
        for (const check of outstanding) token = send('passed', { check });
        expect(() => send('apply', { proposal: [candidate, oracle] })).toThrow(/authorized paths/);
        expect(() => send('apply', { proposal: [{ ...candidate, content: candidate.content + ' ' }] })).toThrow(/changed/);
        send('apply');
        expect(inspect()).toMatchObject({ applying: true, approvedRevision: flow.presented.revision });
    } else {
        expect(flow).toMatchObject({ phase: 'blocked', reason: 'scope' });
        expect(attribution.rejection).toEqual({
            boundary: 'merged-verification', category: 'role-change', origin: 'provider',
            path: file.path, before: 'subject', after: 'ambiguous',
        });
        expect(completed).toEqual([]);
        expect(() => send('apply')).toThrow(/pending repair steps/);
        expect(inspect().applying).toBe(false);
    }
    expect(JSON.stringify(baseline)).toBe(before);
});
test('baseline drift takes precedence and exposes no fabricated role', async () => {
    const row = await denied(
        [logic],
        { boundary: 'baseline-verification', category: 'baseline-mismatch', origin: 'unknown' },
        baseline,
        [logic.path],
        (d) => d.task.save({ verification: 'f'.repeat(64) }),
    );
    expect(row.rejection.before).toBeUndefined();
});
test('pinned registry literal is a protected range', async () => {
    const files = Object.entries(modules('sdk', [0, 1])).map(([path, content]) => ({
        path,
        content: content + '\nexport const unrelated=42;',
    }));
    const suite = {
        ...proof,
        content: `import {test} from 'node:test';import assert from 'node:assert/strict';
        ${files.map((f) => 'import {' + f.path.slice(1, -3) + "} from '." + f.path.slice(0, -3) + "';").join('\n')}
        test('private-case',async()=>{bindPluginHandler('lookup',async x=>x);
        assert.equal(await invokePluginHandler('lookup',77),77);});`,
    };
    await denied(
        [{ ...files[0], content: files[0].content.replace('unrelated=42', 'unrelated=43') }],
        {
            boundary: 'merged-verification',
            category: 'protected-range',
            origin: 'provider',
            before: 'subject',
            after: 'subject',
        },
        [...files, suite],
        [files[0].path],
    );
});
test('a rejected local candidate never becomes a provider rejection or a second dispatch', async () => {
    const { driver, inspect } = setup();
    identifyDomain.mockReturnValue({ id: 'synthetic' });
    exploreDomain.mockImplementation(({ validate }) => validate([{ ...logic, content: 'export const sum=0;' }]));
    Object.assign(driver, {
        focusBaseline: true,
        probeDomain: jest.fn(),
        budget: createRecoveryBudget({ provider: 'ollama', model: 'test' }),
    });
    driver.propose.mockResolvedValue([logic]);
    driver.validate.mockResolvedValue({ results: [result], errors: ['private'], observations: [] });
    await expect(runRepairFlow(driver)).rejects.toThrow(/Protected verification/);
    expect(inspect()).toMatchObject({
        applying: false,
        policy: 'locked',
        flow: { phase: 'blocked', reason: 'scope' },
        attribution: {
            rejection: { boundary: 'local-verification', category: 'role-change', origin: 'local-synthesis' },
        },
    });
    expect(driver.propose).toHaveBeenCalledTimes(1);
    expect(driver.validate).toHaveBeenCalledTimes(1);
});
test('a throwing observer cannot change denial, and a restart replays only sanitized evidence', async () => {
    const { driver, inspect } = setup();
    driver.onAttribution = () => {
        throw Error('private-listener');
    };
    driver.propose.mockResolvedValue([]);
    await expect(runRepairFlow(driver)).rejects.toThrow(/scope changed/);
    const state = inspect();
    expect(state.flow).toMatchObject({ phase: 'blocked', reason: 'scope' });
    const emit = jest.fn();
    startAttribution({ record: createCoreTaskStore(dir).inspect(['editor', 'fixture']) }, emit);
    expect(emit).toHaveBeenCalledWith(state.attribution, true);
});
test('mechanical export normalization is distinct from decoding and plan serialization', async () => {
    const { driver } = setup([logic]);
    const audit = startAttribution(driver.task);
    audit.begin(1);
    const content = 'function sum(a,b){return a+b;}\nexport function sum(a,b){return sum(a,b);}';
    const generate = (attribution) =>
        generateStagedWorkspace({
            attribution,
            workspaceFiles: [logic],
            repairPaths: [logic.path],
            prompt: 'Repair arithmetic',
            request: async () => JSON.stringify({ path: logic.path, content }),
        });
    const serialized = await generate(audit);
    expect(serialized).toEqual(await generate(undefined));
    const { files } = parseAiWorkspacePlanResponse(serialized);
    audit.staged(files, [logic.path]);
    const [file] = audit.snapshot().revisions;
    expect(file.origin).toBe('mechanical-normalization');
    expect(file.decoded).not.toBe(file.normalized);
    expect(file.staged).toBe(file.normalized);
});
test('HTTP 200 completed usage survives scope denial with unknown cost and no provider body', async () => {
    const transport = jest.fn(async () => {
        const events = openaiEvents('private-provider-body');
        events.at(-1).response.usage = {
            input_tokens: 123,
            output_tokens: 45,
            input_tokens_details: { cached_tokens: 10, cache_write_tokens: 0 },
            output_tokens_details: { reasoning_tokens: 7 },
        };
        const response = responseFor(events);
        expect(response.status).toBe(200);
        return response;
    });
    const row = await denied(
        [],
        { boundary: 'path-set', category: 'missing-path' },
        baseline,
        [logic.path],
        (driver) => {
            driver.propose.mockImplementation(async () => {
                const client = new AiProviderClient({
                    service: 'openai',
                    model: 'fixture',
                    apiKey: 'synthetic',
                    fetchImpl: transport,
                });
                const { complete } = await consume(await sendCodingLlmRequest(client, 'private-prompt'));
                repairObserver(driver.task).completed(complete.usage);
                return parseAiWorkspacePlanResponse(complete.content).files;
            });
        },
    );
    expect(transport).toHaveBeenCalledTimes(1);
    expect(row.responses).toEqual([
        { dispatch: 1, input: 123, output: 45, cached: 10, cacheWrite: 0, reasoning: 7, actualCost: null },
    ]);
});

test('host import cleanup cannot silently expand a focused edit', async () => {
    const source = { ...logic, content: 'import {unused} from "./data";\n' + logic.content };
    const workspace = [source, { path: '/data.ts', content: 'export const unused=7;' }];
    const { driver } = setup(workspace);
    const attribution = startAttribution(driver.task);
    attribution.begin(1);
    const request = jest.fn(async () =>
        JSON.stringify({ path: logic.path, content: 'export function sum(a,b){return a+b;}' }),
    );
    const run = (observer) =>
        generateStagedWorkspace({
            attribution: observer,
            workspaceFiles: workspace,
            repairPaths: [logic.path],
            prompt: '/calc.ts:1:1: TS6133: unused variable.',
            request,
            correction: {
                managed: true,
                focus: {
                    path: logic.path,
                    symbol: 'sum',
                    examples: [{ test: 'private-check', actual: 0, expected: 2 }],
                },
                feedback: 'Arithmetic',
                goal: 'Add',
            },
        });
    for (const observer of [undefined, attribution]) await expect(run(observer)).rejects.toThrow(/source rewrite/);
    expect(request).toHaveBeenCalledTimes(2);
    const { revisions, rejection } = attribution.snapshot();
    expect(rejection).toMatchObject({
        boundary: 'normalization',
        category: 'rewrite-outside-selection',
        origin: 'mechanical-normalization',
    });
    expect(revisions[0].decoded).not.toBe(revisions[0].normalized);
    expect(revisions[0].staged).toBeUndefined();
});
test('diagnostic identifiers are scoped, bounded and detached from the persisted decision', () => {
    const { driver } = setup();
    const observe = () => {
        const attribution = startAttribution(driver.task);
        attribution.begin(1);
        for (let i = 0; i < 30; i++) {
            attribution.decoded('/private-' + i, 'private-body');
            attribution.completed({ input_tokens: NaN, output_tokens: -1, reasoning_tokens: 'private' });
        }
        return attribution.snapshot();
    };
    const first = observe(),
        second = observe();
    expect(first.revisions).toHaveLength(8);
    expect(first.responses).toHaveLength(12);
    expect(first.responses.at(-1)).toMatchObject({
        input: null,
        output: null,
        cached: null,
        reasoning: null,
        actualCost: null,
    });
    expect(first.revisions[0].path).not.toEqual(second.revisions[0].path);
    expect(first.revisions[0].decoded).not.toEqual(second.revisions[0].decoded);
    expect(JSON.stringify(first)).not.toMatch(/private/);
});

test('restoring an approved SDK migration records exact and trimEnd comparisons separately', async () => {
    const guide = {
        path: '/SKILL.md',
        content:
            '# Guide\n\nKeep behavior.\n\n<!-- fdo-acceptance -->\n~~~json\n[{"id":"proof","description":"Keep behavior","testFile":"/proof.test.ts","testName":"proof"}]\n~~~',
    };
    const workspace = [guide, logic],
        paths = workspace.map((file) => file.path);
    const { driver } = setup(workspace, paths);
    const observer = startAttribution(driver.task);
    const sdkFingerprint = 'b'.repeat(64);
    const request = jest.fn(async () =>
        JSON.stringify({ ...logic, content: 'export function sum(a,b){return a+b;}' }),
    );
    const generate = async (repairCheckpoint) => {
        const response = await generateStagedWorkspace({
            workspaceFiles: workspace,
            repairPaths: paths,
            attribution: observer,
            sdkFingerprint,
            refreshGuideFingerprint: true,
            prompt: 'Arithmetic',
            request,
            repairCheckpoint,
            reviewSkill: async (file) => {
                const stamped = stampSkillFingerprint(file.content, sdkFingerprint);
                driver.task.save({ guideApproved: true, guide: stamped });
                return stamped;
            },
        });
        const { files } = parseAiWorkspacePlanResponse(response);
        observer.staged(files, paths);
        return files;
    };
    observer.begin(1);
    const [approved] = await generate();
    const first = observer.snapshot();
    expect(first.guide).toMatchObject({ approved: true, contentMatch: true, trimEndMatch: true });
    expect(first.revisions[0].origin).toBe('host-migration');
    observer.begin(2);
    await generate({ completed: [{ path: approved.path, content: approved.content }], pending: [logic.path] });
    const second = observer.snapshot();
    expect(second.guide).toMatchObject({
        approved: true,
        contentMatch: false,
        trimEndMatch: true,
        fingerprint: first.guide.fingerprint,
    });
    expect(second.revisions[0]).toMatchObject({
        restored: true,
        origin: 'mechanical-normalization',
        decoded: first.revisions[0].staged,
    });
    expect(second.revisions[0].normalized).toBe(second.revisions[0].staged);
    expect(JSON.stringify(second)).not.toContain(sdkFingerprint);
    expect(request).toHaveBeenCalledTimes(2);
});
