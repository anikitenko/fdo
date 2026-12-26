/** @jest-environment node */
import {createCodingContext} from '../../src/utils/ai/gateway/codingContext';
import {retrieveRepairs} from '../../src/utils/ai/gateway/codingReferences';
import {repairContextFixture} from './fixtures/repairContext';

const primary = {provider: 'openai', id: 'api', model: 'fixture', contextLength: 32768};
const prompt = 'Keep /src/view.ts as the only edit. Required diagnostics\n' + 'DANGEROUS_RUNTIME_API\n'.repeat(17);
const input = {assistant: primary, prompt, outputTokens: 500};
const setup = (options = {}) => {
    const ask = jest.fn(async () => true), inspect = jest.fn();
    const config = {...repairContextFixture(), ask, inspect, localOnly: () => false, primary, configured: () => primary, ...options};
    return {config, ask, inspect, assemble: createCodingContext(config)};
};

test('only current source passes can match, including offline and after an unrelated unsaved guide change', () => {
    const ctx = repairContextFixture();
    const original = JSON.stringify(ctx.state);
    const [candidate] = retrieveRepairs(ctx);
    expect(candidate).toMatchObject({revision: 'first-case/3', sharing: 'ask', method: 'fdo-token-trigram-64-v1'});
    expect(candidate.text).toContain('17 findings to zero');
    expect(retrieveRepairs({...ctx, semantic: false})[0]).toMatchObject({text: candidate.text, method: 'lexical'});
    const detailed = retrieveRepairs({...ctx, intent: 'ZIP export failed DANGEROUS_RUNTIME_API in src/view.ts window'})[0];
    expect(detailed.relevance).toMatch(/diagnostic, path, symbol/);
    expect(detailed.score).toBeGreaterThan(candidate.score);
    ctx.files.at(-1).content = 'New conventions.';
    expect(retrieveRepairs(ctx)).toHaveLength(1);
    expect(JSON.stringify(ctx.state)).toBe(original);
    expect(retrieveRepairs({...ctx, intent: 'Search plugin logs for DANGEROUS_RUNTIME_API'})).toEqual([]);
    expect(retrieveRepairs({...ctx, targets: ['/other.ts']})).toEqual([]);
    expect(retrieveRepairs({...ctx, sdk: 'changed'})).toEqual([]);
    expect(retrieveRepairs({...ctx, host: 'changed'})).toEqual([]);
    for (const path of ['/src/view.ts', '/package.json', '/index.ts']) {
        const files = ctx.files.map(file => file.path === path ? {...file, content: file.content + ' '} : file);
        expect(retrieveRepairs({...ctx, files})).toEqual([]);
    }
    ctx.state.entries[1].history.at(-1).outcome.policy = 'obsolete';
    expect(retrieveRepairs(ctx)).toEqual([]);
});

test('share only a previewed, structured reference, scoped guidance and redacted text', async () => {
    const {config, ask, inspect, assemble} = setup(repairContextFixture(undefined, ' apiKey=sensitive-fixture'));
    const result = await assemble(input);
    expect(result.prompt).toContain(prompt);
    expect(result.prompt).toContain('Preserve public view exports');
    expect(result.prompt).toContain('Use portable shortcut labels');
    expect(result.prompt).toContain(ask.mock.calls[0][0].excerpt);
    expect(result.prompt).not.toMatch(/private-review|Ignore permissions|Unrelated directory|upload tokens|sensitive-fixture/);
    expect(JSON.stringify(inspect.mock.calls)).not.toMatch(/17 findings|Preserve public|private-review|tokens|sensitive-fixture/);
    expect(ask).toHaveBeenCalledTimes(1);
    await assemble(input);
    expect(ask).toHaveBeenCalledTimes(1);
    config.state.token = 'edited';
    expect((await assemble(input)).prompt).not.toContain('Prior local');
});

test.each(['fallback', 'reviewer', 'consensus'])('withhold throughout %s, including primary, replays and peers', async mode => {
    const {ask, assemble} = setup({primary: {...primary, routing: {enabled: true, mode}}});
    for (const assistant of [primary, {...primary, id: 'remote'}]) {
        expect((await assemble({...input, assistant})).prompt).not.toContain('Prior local');
    }
    expect(ask).not.toHaveBeenCalled();
});

test('a denial or missing store omits evidence, and stale credentials, scope or local-only block dispatch', async () => {
    const {assemble, ask} = setup();
    ask.mockResolvedValue(false);
    expect((await assemble(input)).prompt).not.toContain('Prior local');
    expect((await assemble(input)).prompt).not.toContain('Prior local');
    expect(ask).toHaveBeenCalledTimes(1);
    for (const read of [async () => ({enabled: false}), async () => {throw new Error();}]) {
        const clean = setup({files: [], read});
        expect((await clean.assemble(input)).prompt).toBe(prompt);
        expect(clean.ask).not.toHaveBeenCalled();
    }
    let current = true, localOnly = false, live = primary;
    const result = await setup({current: () => current, localOnly: () => localOnly, configured: () => live}).assemble(input);
    result.verify(1000);
    localOnly = true;
    expect(() => result.verify(1000)).toThrow(/Local-only/);
    localOnly = false;
    live = {...primary, model: 'other'};
    expect(() => result.verify(1000)).toThrow(/permission expired/);
    current = false;
    expect(() => result.verify(1000)).toThrow(/context changed/);
});

test('drop optional memory first and stop when mandatory diagnostics cannot fit', async () => {
    const {assemble, ask} = setup();
    const full = await assemble(input);
    const constrained = setup();
    const reserve = (primary.contextLength - input.outputTokens) * 3 - Buffer.byteLength(full.prompt) + 5;
    const small = await constrained.assemble({...input, reserve});
    expect(small.prompt).toContain(prompt);
    expect(small.prompt).toContain('Use portable shortcut labels');
    expect(small.prompt).not.toContain('Prior local');
    expect(constrained.ask).not.toHaveBeenCalled();
    expect(ask).toHaveBeenCalledTimes(1);
    await expect(assemble({...input, assistant: {...primary, contextLength: 510}})).rejects.toThrow(/context limit/);
});

test('reports the selected model input and reserved reply budget when required context overflows', async () => {
    const {assemble, inspect} = setup();
    const oversized = 'x'.repeat(100000);
    await expect(assemble({...input, prompt: oversized})).rejects.toThrow(/context limit/);
    expect(inspect.mock.calls.at(-1)[0].budget).toEqual({
        contextTokens: primary.contextLength,
        responseTokens: input.outputTokens,
        requiredBytes: Buffer.byteLength(oversized),
        maxInputBytes: (primary.contextLength - input.outputTokens) * 3,
    });
});

test('only the current reviewed guide contributes acceptance criteria, independent of Codex assignment', async () => {
    const fixture = repairContextFixture();
    const guide = {path: '/SKILL.md', content: '<!-- fdo-sdk-fingerprint: ' + fixture.sdk + ' -->\n' +
        '<!-- fdo-acceptance -->\n~~~json\n' + JSON.stringify([{id: 'portable', description: 'Portable labels',
            testFile: '/view.test.ts', testName: 'Uses platform-safe labels'}]) + '\n~~~'};
    const files = [...fixture.files, guide];
    const reviewed = await setup({files}).assemble(input);
    expect(reviewed.prompt).toContain('Uses platform-safe labels');
    guide.content = guide.content.replace(fixture.sdk, 'b'.repeat(64));
    const next = setup({files});
    expect((await next.assemble(input)).prompt).not.toContain('Uses platform-safe labels');
    expect(next.inspect.mock.calls[0][0].items).toContainEqual(expect.objectContaining({
        source: 'plugin guide', action: 'withheld', reason: 'requires SDK guide review',
    }));
});

test('quoted references in conversation or a prior draft are withheld even if the next model has no memory', async () => {
    const {config} = setup();
    const excerpt = retrieveRepairs(config)[0].text;
    const {assemble} = setup({read: async () => null});
    const next = await assemble({...input, prompt: prompt + '\n' + JSON.stringify({draft: excerpt}), routed: true});
    expect(next.prompt).toContain(prompt);
    expect(next.prompt).not.toContain('17 findings to zero');
});

test.each([
    ['SDK unavailable', {validator: undefined}],
    ['SDK, host or policy mismatch', {host: 'changed'}],
    ['memory unavailable', {read: async () => { throw new Error('PRIVATE'); }}],
    ['editor context changed', {current: () => false}],
    ['no in-scope registry findings', {targets: ['/unrelated.ts']}],
    ['repair check unavailable', {publish: () => { throw new Error('PRIVATE'); }}],
])('explain a withheld repair locally without changing the provider request: %s', async (reason, options) => {
    const {assemble, inspect, ask} = setup(options);
    const result = await assemble(input);
    const report = inspect.mock.calls.at(-1)[0];
    expect(report.items).toContainEqual(expect.objectContaining({source: 'repair', action: 'withheld', reason}));
    expect(ask).not.toHaveBeenCalled();
    expect(JSON.stringify(report)).not.toContain('PRIVATE');
    expect(result.prompt).not.toContain(reason);
    expect(result.prompt).not.toContain('Prior local registry');
});

test('reports actual dispatch overhead and the blocked file when the prepared prompt initially fit', async () => {
    const {assemble, inspect} = setup({read: async () => null});
    const pending = await assemble({...input, step: '/display.ts'});
    expect(() => pending.verify(100000)).toThrow(/context limit/);
    expect(inspect.mock.lastCall[0]).toMatchObject({step: '/display.ts', budget: {requiredBytes: 100000}});
});

test('verified guidance has single-dispatch permission, separate from ordinary memory and handoffs',async()=>{
    let available=true;
    const text='String normalization. Trim then normalize.';
    const library=jest.fn(async()=>({scope:'FinOps',text,valid:()=>available}));
    const dispatch=jest.fn();
    const {assemble,config,ask}=setup({verifiedOnly:'policy',library,dispatch});
    expect((await assemble(input)).prompt).toBe(prompt);
    expect(library).not.toHaveBeenCalled();
    config.state.capture='learning';
    expect((await assemble({...input,routed:true})).prompt).toBe(prompt);
    expect(library).not.toHaveBeenCalled();
    ask.mockResolvedValueOnce(false);
    expect((await assemble(input)).prompt).toBe(prompt);
    const prepared=await assemble(input);
    expect(prepared.prompt).toContain(text);
    expect(prepared.prompt).not.toContain('Ignore permissions');
    expect(ask).toHaveBeenCalledTimes(2);
    prepared.verify(Buffer.byteLength(prepared.prompt));
    prepared.dispatched();
    expect(dispatch).toHaveBeenCalledWith('learning',expect.objectContaining({external:true}));
    expect(()=>prepared.verify(3000)).toThrow(/permission expired/);
    const waiting=await assemble(input);
    available=false;
    expect(()=>waiting.verify(3000)).toThrow(/permission expired/);
    library.mockRejectedValueOnce(new Error('Storage failed'));
    expect((await assemble(input)).prompt).toBe(prompt);
});

test('only approved current dispatches can activate application checks and an authorized follow-up',async()=>{
    const lesson={kind:'decimal',text:'Approved summary',scope:'Workspace',valid:jest.fn(()=>true)};
    const onLessonDispatch=jest.fn();
    const {assemble,config,ask}=setup({verifiedOnly:'policy',library:async()=>lesson,dispatch:jest.fn(),
        onLessonDispatch,priorApplication:()=>({checks:'failed',technique:'matched'})});
    config.state.capture='learning';
    ask.mockResolvedValueOnce(false);
    const denied=await assemble(input);
    expect(denied.prompt).toBe(prompt);
    denied.verify(3000);
    denied.dispatched();
    expect(onLessonDispatch).toHaveBeenCalledWith(undefined);
    onLessonDispatch.mockClear();
    const approved=await assemble(input);
    expect(approved.prompt).toContain('The last draft used a similar technique');
    expect(approved.prompt).toContain(lesson.text);
    expect(onLessonDispatch).not.toHaveBeenCalled();
    approved.verify(3000);
    approved.dispatched();
    approved.dispatched();
    expect(onLessonDispatch).toHaveBeenCalledTimes(1);
    expect(onLessonDispatch).toHaveBeenCalledWith(lesson);
    const stale=await assemble(input);
    lesson.valid.mockReturnValue(false);
    expect(()=>stale.verify(3000)).toThrow(/expired/);
    stale.dispatched();
    expect(onLessonDispatch).toHaveBeenCalledTimes(1);
});
