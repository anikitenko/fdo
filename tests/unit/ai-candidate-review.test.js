/** @jest-environment node */
import {evaluateCandidates} from '../../src/utils/ai/gateway/candidateReview';
import {authorizedPeers, reviewPolicy, reviewResponse} from '../../src/utils/ai/gateway/reviewSession';
import {createRecoveryBudget} from '../../src/utils/ai/gateway/recoveryBudget';
import {destination} from '../../src/utils/ai/gateway/providerProfile';

const file = (content, path = '/view.ts') => ({path, content});
const before = 'const a = 1;\nconst b = 2;\nconst c = 3;';
const first = before.replace('1', '10');
const second = before.replace('3', '30');
const other = before.replace('1', '11');
const ok = {checks: [{label: 'Build', status: 'passed'}], errors: []};
const rejected = {checks: [{label: 'Build', status: 'failed'}], errors: ['Failed compilation']};
function fixture(changes = {}) {
    return {mode: 'consensus', task: 'Change the values', workspace: [file(before)], allowedPaths: ['/view.ts'],
        primary: {name: 'P', files: [file(first)]}, answers: [], evidence: [],
        peers: [{name: 'B', verify: jest.fn()}], request: jest.fn(async () => JSON.stringify(file(first))),
        validate: jest.fn(async () => ok), ask: jest.fn(async q => q.options[0]), assertActive: jest.fn(),
        publish: jest.fn(), ...changes};
}

test('identical proposals are rechecked, credited to both providers and need no choice', async () => {
    const options = fixture();
    expect(await evaluateCandidates(options)).toEqual([file(first)]);
    expect(options.validate).toHaveBeenCalledTimes(3);
    expect(options.ask).not.toHaveBeenCalled();
    expect(options.publish.mock.calls[0][0].provenance[0].authors).toEqual(['P', 'B']);
});

test('complementary hunks use one immutable baseline and a separately checked union', async () => {
    const options = fixture({request: jest.fn(async () => JSON.stringify(file(second)))});
    const expected = [file(first.replace('3', '30'))];
    expect(await evaluateCandidates(options)).toEqual(expected);
    const prompt = options.request.mock.calls[0][1];
    expect(prompt).toContain('const a = 1;');
    expect(prompt).not.toContain('const a = 10;');
    expect(options.workspace).toEqual([file(before)]);
    expect(options.validate.mock.calls.slice(-2).map(call => call[0])).toEqual([expected, expected]);
    expect(options.publish.mock.calls[0][0].provenance.map(item => item.authors)).toEqual([['B'], ['P']]);
});

test('overlaps require a choice and do not combine incompatible lines', async () => {
    const options = fixture({request: async () => JSON.stringify(file(other)), ask: jest.fn(async q => q.options[1])});
    expect(await evaluateCandidates(options)).toEqual([file(other)]);
    expect(options.ask.mock.calls[0][0].options).toEqual(['Use P', 'Use B', 'Keep workspace unchanged']);
    expect(options.ask.mock.calls[0][1].conflicts).toEqual(['/view.ts']);
});

test('an invalid majority never has a vote or contributes any hunks', async () => {
    const options = fixture({peers: [{name: 'B'}, {name: 'C'}], request: async () => JSON.stringify(file(second)),
        validate: async files => files[0].content === first ? ok : rejected});
    expect(await evaluateCandidates(options)).toEqual([file(first)]);
    expect(options.ask.mock.calls[0][0].options).toEqual(['Use P', 'Keep workspace unchanged']);
    expect(options.publish.mock.calls[0][0].provenance[0].authors).toEqual(['P']);
});

test('a failed merged candidate is excluded, a failed final recheck blocks release', async () => {
    const validate = jest.fn().mockResolvedValueOnce(ok).mockResolvedValueOnce(ok).mockResolvedValue(rejected);
    const options = fixture({request: async () => JSON.stringify(file(second)), validate});
    await expect(evaluateCandidates(options)).rejects.toThrow(/Final candidate failed/);
    expect(options.ask.mock.calls[0][0].options).not.toContain('Use Combined changes');
});

test('out of scope files, masked credentials and malformed peers cannot become choices', async () => {
    for (const reply of [JSON.stringify(file(second, '/extra.ts')), JSON.stringify(file('[FDO_REDACTED]')), '{']) {
        const options = fixture({request: async () => reply, ask: async () => 'Use B'});
        await expect(evaluateCandidates(options)).rejects.toThrow('No proposal selected');
        expect(options.validate).toHaveBeenCalledTimes(1);
    }
});

test('a read-only reviewer receives evidence and a masked diff, and findings need permission', async () => {
    const message = 'The new limit is too high.';
    const findings = [{path: '/view.ts', severity: 'warning', message}];
    const options = fixture({mode: 'reviewer', evidence: ['SDK rule'], answers: [{answer: 'preserve history'}],
        task: 'Fix apiKey=sensitive-fixture', request: jest.fn(async () => JSON.stringify({findings}))});
    expect(await evaluateCandidates(options)).toEqual([file(first)]);
    const prompt = options.request.mock.calls[0][1];
    for (const text of ['SDK rule', 'preserve history', '"diff"', 'const a = 10;']) expect(prompt).toContain(text);
    expect(prompt).not.toContain('sensitive-fixture');
    expect(options.ask.mock.calls[0][1].findings).toEqual(findings);
});

test('reviewers cannot edit, invent paths, or substitute a timeout for approval', async () => {
    for (const reply of [{files: [file(other)]}, {findings: [], edits: []},
        {findings: [{path: '/else.ts', message: 'test', severity: 'info'}]}]) {
        await expect(evaluateCandidates(fixture({mode: 'reviewer', request: async () => JSON.stringify(reply)})))
            .rejects.toThrow(/invalid report/);
    }
    const options = fixture({mode: 'reviewer', request: async () => { throw new Error('Reviewer timeout'); }});
    await expect(evaluateCandidates(options)).rejects.toThrow('Reviewer timeout');
    expect(options.ask).not.toHaveBeenCalled();
    expect(options.publish).not.toHaveBeenCalled();
});

test('cancellation while waiting for review prevents another dispatch or a late choice', async () => {
    let cancelled = false;
    const options = fixture({peers: [{name: 'B'}, {name: 'C'}], assertActive: () => {
        if (cancelled) throw new Error('Stopped');
    }, request: jest.fn(async () => { cancelled = true; return JSON.stringify(file(second)); })});
    await expect(evaluateCandidates(options)).rejects.toThrow('Stopped');
    expect(options.request).toHaveBeenCalledTimes(1);
    expect(options.ask).not.toHaveBeenCalled();
});

test('consent pins identity, rejects CLI, duplicate, restricted and non-local destinations, and can be revoked', () => {
    const a = {id: 'a', provider: 'ollama', model: 'a'};
    const b = {id: 'b', provider: 'openai', model: 'b', hasApiKey: true};
    const policy = {mode: 'reviewer', enabled: true, primary: destination(a), chain: [destination(b)]};
    expect(reviewPolicy(a)).toBeNull();
    expect(reviewPolicy({...a, routing: {...policy, enabled: false}})).toBeNull();
    expect(() => reviewPolicy({...a, routing: {...policy, chain: []}})).toThrow();
    const settings = [a, b];
    const get = (other = b, extra = {}) => authorizedPeers({primary: a, policy: {...policy, chain: [destination(other)]},
        configured: () => other === b ? settings : [a, other], resolve: x => x, restricted: () => false,
        assertActive: jest.fn(), localOnly: () => false, ...extra});
    expect(() => get({...b, provider: 'codex-cli'})).toThrow();
    expect(() => get({...a, id: 'copy'})).toThrow();
    expect(() => get(b, {restricted: () => true})).toThrow();
    expect(() => get(b, {localOnly: () => true})).toThrow();
    const [peer] = get();
    expect(() => peer.verify({inputBytes: 1e9, outputTokens: 1})).toThrow();
    settings[1] = {...b, updatedAt: 456};
    expect(() => peer.verify()).not.toThrow();
    settings[1] = {...b, model: 'changed', updatedAt: 457};
    expect(() => peer.verify()).toThrow();
});

test('one aggregate price cap covers the initial primary call and the review', async () => {
    const budget = createRecoveryBudget({provider: 'openai', model: 'fixture', rate: {input: 2, output: 10}, chargeInitial: true, limits: {maxCostUsd: .015}});
    const dispatch = jest.fn(async admit => { admit(1000); return {content: 'draft'}; });
    await budget.run('primary', 1000, dispatch);
    await expect(budget.run('review', 1000, dispatch, null, {provider: 'openai', model: 'fixture', rate: {input: 2, output: 10}, handoff: true,
        minimumBytes: 1000})).rejects.toThrow(/estimated cost/);
    expect(dispatch).toHaveBeenCalledTimes(1);
});

test('a selection is validated in its full file and a peer cannot edit outside it', async () => {
    const options = fixture({policy: {mode: 'consensus'}, mode: 'selection', target: '/view.ts', source: 'const a = 1;',
        direct: file('const a = 10;'), request: async () => JSON.stringify(file(second))});
    const result = await reviewResponse(options);
    expect(result.content).toContain('<<<<<<< SEARCH\nconst a = 1;');
    expect(result.files).toEqual([file(first)]);
    expect(options.ask.mock.calls[0][1].candidates[1].errors[0]).toMatch(/selection/);
});

test('a reviewer deadline aborts the request and a late result cannot release a proposal', async () => {
    jest.useFakeTimers();
    try {
        const budget = createRecoveryBudget({provider: 'ollama', model: 'review', chargeInitial: true,
            limits: {maxDurationMs: 20}});
        let late;
        const abort = jest.fn();
        const options = fixture({mode: 'reviewer', request: () => budget.run('review', 100, admit => {
            admit(100);
            return new Promise(resolve => { late = resolve; });
        }, abort)});
        const pending = expect(evaluateCandidates(options)).rejects.toThrow(/time limit/);
        await jest.advanceTimersByTimeAsync(25);
        await pending;
        late('{"findings":[]}');
        expect(abort).toHaveBeenCalledTimes(1);
        expect(options.publish).not.toHaveBeenCalled();
        expect(options.validate).toHaveBeenCalledTimes(1);
    } finally { jest.useRealTimers(); }
});

test('a provider cannot hide findings with a duplicate JSON key', async () => {
    const options = fixture({mode: 'reviewer', request: async () => '{"findings":[{}],"findings":[]}'});
    await expect(evaluateCandidates(options)).rejects.toThrow(/invalid report/);
});

test('separate files can be combined, but the developer can decline every candidate', async () => {
    const options = fixture({workspace: [file(before), file('old', '/notes.md')], allowedPaths: ['/view.ts', '/notes.md'],
        request: async () => JSON.stringify(file('new', '/notes.md')),
        ask: jest.fn(async q => q.options.at(-1))});
    await expect(evaluateCandidates(options)).rejects.toThrow(/No proposal selected/);
    expect(options.ask.mock.calls[0][0].options[0]).toBe('Use Combined changes');
    expect(options.validate.mock.calls[2][0]).toEqual([file(first), file('new', '/notes.md')]);
});
test('candidate observations stay outside peer prompts and published review events', async () => {
    const options = fixture({validate:async()=>({...ok, observations:[{local:'private measurement'}]})});
    await evaluateCandidates(options);
    expect(options.publish).toHaveBeenCalledTimes(1);
    expect(options.publish.mock.calls[0][0].final).toEqual(ok);
    expect(JSON.stringify([options.request.mock.calls, options.publish.mock.calls])).not.toContain('private measurement');
});
