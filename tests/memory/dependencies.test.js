/** @jest-environment node */
import {captureDependencies} from '../../src/utils/persistence/memoryDependencies';
import {createCodingContext} from '../../src/utils/ai/gateway/codingContext';
import {retrieveRepairs} from '../../src/utils/ai/gateway/codingReferences';
import {personalPreference} from '../../src/utils/ai/gateway/decisionMemory';
import {repairContextFixture} from '../unit/fixtures/repairContext';

const skill = {name: 'portable', content: 'Private instructions'};
const primary = {provider: 'codex-cli', id: 'a', model: 'fixture', contextLength: 32000};
const input = {assistant: primary, prompt: 'Fix the rejected export.', outputTokens: 500};
const prior = ctx => ctx.state.entries.at(-1).history.at(-1).outcome;
const session = (ctx, options = {}) => createCodingContext({...ctx, primary, configured: () => primary,
    localOnly: () => false, inspect: jest.fn(), ask: async () => true, ...options});

test.each([
    ['dependencies unverified', ctx => { delete prior(ctx).dependencies; }],
    ['source missing', ctx => { ctx.files.splice(-4, 1); }],
    ['source changed', ctx => { ctx.files.at(-4).content += ' '; }],
    ['symbol changed or removed', ctx => {
        const before = structuredClone(ctx.files);
        before.at(-4).content += 'export const removed = 1;';
        prior(ctx).dependencies = captureDependencies(before, ctx.targets);
    }],
    ['applicable guidance changed', ctx => { ctx.files.splice(-2, 1); }],
    ['applicable guidance changed', ctx => { ctx.files.push({path: '/SKILL.md', content: 'new policy'}); }],
    ['test evidence changed', ctx => { ctx.files.push({path: '/test/view.ts', content: 'new check'}); }],
    ['assigned skill changed or revoked', ctx => {
        prior(ctx).dependencies = captureDependencies(ctx.files, ctx.targets, [skill]);
        ctx.skills = [{...skill, content: 'revised'}];
    }],
    ['conflicting evidence', ctx => { ctx.state.entries[1].links = [{relation: 'contradicts'}]; }],
    ['SDK, host or policy mismatch', ctx => { prior(ctx).policy = 'b'.repeat(64); }],
])('%s withholds evidence before ranking', (reason, change) => {
    const ctx = repairContextFixture();
    change(ctx);
    const onCheck = jest.fn(), publish = jest.fn();
    expect(retrieveRepairs({...ctx, onCheck, publish})).toEqual([]);
    expect(onCheck).toHaveBeenCalledWith({id: 'first-case', revision: 3, status: 'unresolved', reason});
    expect(publish).not.toHaveBeenCalled();
});

test('#64 rechecks registry findings and the SDK export used in a previously passing repair', () => {
    const ctx = repairContextFixture(), onCheck = jest.fn();
    const patch = [{path: ctx.targets[0], content: "import {timer as schedule} from '@anikitenko/fdo-sdk'; schedule(1);"}];
    prior(ctx).dependencies = captureDependencies(ctx.files, ctx.targets, [], patch);
    expect(retrieveRepairs({...ctx, onCheck, capabilities: {api: [{name: 'timer'}]}})).toHaveLength(1);
    expect(onCheck).toHaveBeenLastCalledWith(expect.objectContaining({status: 'confirmed'}));
    expect(retrieveRepairs({...ctx, onCheck, sdk: 'b'.repeat(64), capabilities: {api: []}})).toEqual([]);
    expect(onCheck).toHaveBeenLastCalledWith(expect.objectContaining({status: 'disproved', reason: 'SDK export removed'}));
    expect(JSON.stringify(prior(ctx).dependencies)).not.toMatch(/timer|schedule|view.ts|AGENTS/);
});

test('a revoked skill invalidates dispatch and a fresh provider gets only its own approved evidence', async () => {
    const ctx = repairContextFixture();
    let skills = [skill];
    prior(ctx).dependencies = captureDependencies(ctx.files, ctx.targets, skills);
    ctx.intent += ' Preserve keyboard shortcuts.';
    ctx.state.entries.push({id: 'labels', history: [{decision: personalPreference('both'), status: 'curated',
        revision: 1, constraints: {dependencies: captureDependencies(ctx.files, [])}}]});
    const first = await session(ctx, {currentSkills: () => skills})({...input, skills});
    expect(first.prompt).toContain('17 findings');
    first.verify(1000);
    skills = [];
    expect(() => first.verify(1000)).toThrow(/skills changed/);
    const other = {...primary, provider: 'openai', id: 'b'};
    const ask = jest.fn(async () => true);
    const second = await session(ctx, {primary: other, configured: () => other, ask})({
        ...input, assistant: other, prompt: first.prompt});
    second.verify(1000);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(second.prompt).toContain('Prior workspace choice');
    expect(second.prompt).not.toMatch(/17 findings|Prior local registry|Private instructions/);
});

test('a snapshot switch or SDK replacement after the preview invalidates the prepared request', async () => {
    const ctx = repairContextFixture();
    let active = true, sdk = ctx.sdk;
    const prepared = await session(ctx, {current: () => active, currentSdk: () => sdk})(input);
    prepared.verify(1000);
    sdk = 'changed';
    expect(() => prepared.verify(1000)).toThrow(/SDK evidence/);
    active = false;
    expect(() => prepared.verify(1000)).toThrow(/context changed/);
});

test('nested conflicting guidance leaves product choice to local review even at the same digest', async () => {
    const ctx = repairContextFixture(), ask = jest.fn(async () => true);
    ctx.intent = 'Adjust the keyboard shortcuts';
    ctx.files.at(-2).content = 'Use platform-neutral shortcuts.';
    ctx.state.entries.push({id: 'labels', history: [{decision: personalPreference('both'), status: 'curated',
        revision: 1, constraints: {dependencies: captureDependencies(ctx.files, [])}}]});
    const result = await session(ctx, {ask})(input);
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({conflict: true, reason: expect.stringContaining('conflicts')}));
    expect(result.prompt).not.toContain('Prior workspace choice');
    expect(result.prompt).toContain('Use platform-neutral shortcuts.');
});

test('an unrelated path skips the repair and local validation entirely', () => {
    const ctx = repairContextFixture(), publish = jest.fn(), onCheck = jest.fn();
    expect(retrieveRepairs({...ctx, targets: ['/unrelated.ts'], onCheck, publish})).toEqual([]);
    expect(publish).not.toHaveBeenCalled();
    expect(onCheck).not.toHaveBeenCalled();
});

test.each(['deleted', 'inaccessible', 'superseded'])('a %s revision cannot survive an open consent dialog', async reason => {
    const ctx = repairContextFixture();
    const live = structuredClone(ctx.state);
    if (reason === 'deleted') live.entries = [];
    if (reason === 'inaccessible') live.error = 'locked';
    if (reason === 'superseded') live.entries.at(-1).history.at(-1).revision++;
    const read = jest.fn().mockResolvedValueOnce(ctx.state).mockResolvedValue(live);
    const result = await session(ctx, {read})(input);
    expect(read).toHaveBeenCalledTimes(2);
    expect(result.prompt).not.toContain('Prior local registry');
});

test('retention can expire after consent and before transport', async () => {
    const ctx = repairContextFixture();
    ctx.state.limits = {days: 90};
    const result = await session(ctx)(input);
    const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 91 * 86400000);
    try { expect(() => result.verify(1000)).toThrow(/expired/); }
    finally { clock.mockRestore(); }
});

test('a type-only binding uses the installed declarations and fails closed when they are inaccessible', () => {
    const ctx = repairContextFixture(), onMiss = jest.fn();
    const patch = [{path: ctx.targets[0], content: "import type {Action} from '@anikitenko/fdo-sdk';"}];
    prior(ctx).dependencies = captureDependencies(ctx.files, ctx.targets, [], patch);
    expect(retrieveRepairs({...ctx, capabilities: {api: [], typeExports: ['Action']}})).toHaveLength(1);
    expect(retrieveRepairs({...ctx, onMiss, capabilities: {api: []}})).toEqual([]);
    expect(onMiss).toHaveBeenCalledWith('SDK unavailable');
});

test('unchanged starter guides stay local while stale approved guide evidence blocks repair sharing', async () => {
    const ctx = repairContextFixture();
    const guide = {path: '/SKILL.md', content: 'Private starter instructions'};
    ctx.files.push(guide);
    prior(ctx).dependencies = captureDependencies(ctx.files, ctx.targets);
    const result = await session(ctx)(input);
    expect(result.prompt).toContain('17 findings');
    expect(result.prompt).not.toContain(guide.content);
    guide.content = '<!-- fdo-sdk-fingerprint: ' + 'b'.repeat(64) + ' -->';
    prior(ctx).dependencies = captureDependencies(ctx.files, ctx.targets);
    expect((await session(ctx)(input)).prompt).not.toContain('17 findings');
});
