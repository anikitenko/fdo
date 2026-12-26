/** @jest-environment node */
import {assertLocal, createProviderRoute, handoffReason} from '../../src/utils/ai/gateway/providerRoute';
import {destination, fitsStep, providerProfile} from '../../src/utils/ai/gateway/providerProfile';
import {createCodingFirstContentDeadline} from '../../src/utils/ai/generation/codingFirstContentDeadline';
import {createRecoveryBudget} from '../../src/utils/ai/gateway/recoveryBudget';

const primary = {id: 'one', name: 'First', provider: 'openai', model: 'gpt-5', apiKey: 'fixture'};
const second = {...primary, id: 'two', provider: 'anthropic', model: 'second'};
const third = {id: 'three', provider: 'ollama', model: 'local', baseUrl: 'http://127.0.0.1:11434'};
const needs = {inputBytes: 1200, outputTokens: 100, streaming: true};
const fault = (status = 503) => Object.assign(new Error('Unavailable'), {status});
const policy = {enabled: true, primary: destination(primary), chain: [destination(second), destination(third)]};
const create = (overrides = {}) => createProviderRoute({
    primary, policy, configured: () => [primary, second, third], resolve: a => a,
    cancelled: () => false, restricted: () => false, report: jest.fn(), ...overrides,
});

test('timeout routes only the failed step, preserving its answer and starting a new step on the selected assistant', async () => {
    const report = jest.fn();
    const route = create({report});
    const dispatch = jest.fn(async (a, handoff) => {
        if (a === primary) throw fault(408);
        handoff.report({requests: 1, tokens: 600});
        return a.id;
    });
    await expect(route('/view.ts', needs, dispatch)).resolves.toBe('two');
    expect(report).toHaveBeenCalledWith(expect.objectContaining({step: '/view.ts', reason: 'Provider timeout',
        attempt: 2, provider: 'anthropic', requests: 1, tokens: 600}));
    await expect(route('/view.ts', needs, async a => a.id)).resolves.toBe('two');
    await expect(route('/other.ts', needs, async a => a.id)).resolves.toBe('one');
    expect(handoffReason({code: 'stream_stalled'})).toBe('Provider timeout');
});

test.each([
    ['noteBuffered', 'buffered_response_timeout'],
    ['noteReasoning', 'reasoning_timeout'],
    ['noteGeneration', 'generation_timeout'],
])('%s deadline hands the interrupted step to the approved backup', async (signal, code) => {
    jest.useFakeTimers();
    try {
        const deadline = createCodingFirstContentDeadline({timeoutMs: 1000, abort: jest.fn()});
        deadline[signal]();
        const report = jest.fn();
        const send = jest.fn().mockReturnValueOnce(deadline.promise).mockImplementationOnce((assistant, handoff) => {
            handoff.report({});
            return assistant.id;
        });
        const result = create({report})('/view.ts', needs, send);
        jest.advanceTimersByTime(3000);
        await expect(deadline.promise).rejects.toMatchObject({code});
        await expect(result).resolves.toBe(second.id);
        expect(send).toHaveBeenCalledTimes(2);
        expect(report).toHaveBeenCalledWith(expect.objectContaining({reason: 'Provider timeout', attempt: 2}));
    } finally { jest.useRealTimers(); }
});

test.each([undefined, {...policy, enabled: false}, {...policy, primary: 'obsolete'}, {...policy, chain: []}])(
    'no sharing without explicit, current approval %#', async value => {
        const send = jest.fn().mockRejectedValue(fault());
        await expect(create({policy: value})('step', needs, send)).rejects.toThrow('Unavailable');
        expect(send).toHaveBeenCalledTimes(1);
    });

test.each([{code: 'POLICY_REJECTION'}, {code: 'APPROVAL_DENIED'}, {name: 'AbortError'}, {cancelled: true},
    {code: 'reasoning_timeout', failure: {code: 'WORKSPACE_GENERATION_BUDGET_EXHAUSTED'}},
    {code: 'buffered_response_timeout', message: 'Recovery budget exhausted'},
    {code: 'generation_timeout', cancelled: true}, {code: 'reasoning_timeout', message: 'Approval denied'},
    {message: 'Request budget exceeded'}, {code: 'AI_RECOVERY_LIMIT'}, {message: 'insufficient quota'}, {status: 403}, {retryable: false},
    {status: 408, code: '3008'}, {message: 'content filtered'}, {code: 'UNDECLARED_TOOL_CALL'}])(
    'vetoes non-recoverable errors even with transient status %j', async details => {
        const error = Object.assign(fault(), details);
        const send = jest.fn().mockRejectedValue(error);
        await expect(create()('step', needs, send)).rejects.toBe(error);
        expect(send).toHaveBeenCalledTimes(1);
    });

test('disabled, missing, replaced, unconfigured and tool-bound assistants cannot receive the prompt', async () => {
    for (const record of [{...second, disabled: true}, {...second, apiKey: ''}, {...second, model: 'different'},
        {...second, accountId: 'changed'}, {...second, purpose: 'chat'}, {...second, contextLength: 128}]) {
        const send = jest.fn().mockRejectedValue(fault());
        await expect(create({configured: () => [primary, record]})('step', needs, send)).rejects.toThrow();
        expect(send).toHaveBeenCalledTimes(1);
    }
    for (const override of [{restricted: () => true}, {configured: () => []}]) {
        const send = jest.fn().mockRejectedValue(fault());
        await expect(create(override)('step', needs, send)).rejects.toThrow();
        expect(send).toHaveBeenCalledTimes(1);
    }
    const send = jest.fn().mockRejectedValue(fault());
    await expect(create()('step', {...needs, tools: true}, send)).rejects.toThrow();
    expect(send).toHaveBeenCalledTimes(1);
});

test('a metadata timestamp refresh keeps an approved fallback destination current', async () => {
    const refreshed = {...second, updatedAt: 'changed'};
    const send = jest.fn().mockRejectedValueOnce(fault()).mockResolvedValueOnce('backup');
    await expect(create({configured: () => [primary, refreshed]})('step', needs, send)).resolves.toBe('backup');
    expect(send).toHaveBeenCalledTimes(2);
});

test('local-only excludes cloud, non-loopback, proxies, remote Ollama and CLI execution', async () => {
    for (const record of [primary, {...third, baseUrl: 'https://localhost.example.org'},
        {...third, baseUrl: 'http://127.0.0.1/v1'}, {...third, model: 'foo:cloud'},
        {...third, modelMetadata: {remote_host: 'remote'}}, {...third, provider: 'codex-cli'}]) {
        expect(() => assertLocal(record, true)).toThrow('Local-only');
    }
    const local = {...third, id: 'four', model: 'other'};
    const route = create({primary: third, configured: () => [third, second, local],
        policy: {...policy, localOnly: true, primary: destination(third), chain: [destination(second), destination(local)]}});
    const send = jest.fn().mockRejectedValueOnce(fault()).mockImplementation(async a => a.id);
    await expect(route('step', needs, send)).resolves.toBe('four');
});

test('requires compatible context, output, images, schema, streaming and tool support', () => {
    const profile = providerProfile({...third, contextLength: 4096, maxOutputTokens: 160,
        modelMetadata: {structuredOutput: false, streaming: false}});
    const buffered = {...needs, streaming: false};
    expect(fitsStep(profile, buffered)).toBe(true);
    for (const extra of [{inputBytes: 18000}, {outputTokens: 161}, {image: true},
        {schema: true}, {streaming: true}, {tools: true}]) {
        expect(fitsStep(profile, {...buffered, ...extra})).toBe(false);
    }
    expect(providerProfile({...third, inputCapabilities: {...third, imageSupport: 'supported'}}).images).toBe(true);
});

test('cancellation and duplicate models cannot cause additional attempts', async () => {
    const alias = {...second, id: 'alias'};
    const route = create({configured: () => [primary, second, third, alias],
        policy: {...policy, chain: [primary, second, second, alias, third, primary].map(destination)}});
    const send = jest.fn().mockRejectedValue(fault());
    await expect(route('a', needs, send)).rejects.toMatchObject({retryable: false});
    expect(send.mock.calls.map(([a]) => a.id)).toEqual(['one','two','three']);
    let cancelled = false;
    const stop = jest.fn(async () => { cancelled = true; throw fault(); });
    await expect(create({cancelled: () => cancelled})('b', needs, stop)).rejects.toThrow();
    expect(stop).toHaveBeenCalledTimes(1);
});

test('handoffs charge destination rates and cannot reset or evade the shared budget', async () => {
    const budget = createRecoveryBudget({...third, limits: {maxCostUsd: 0.001, maxRequests: 2}});
    const send = jest.fn();
    const deliver = (assistant, handoff) => budget.run('file', 100, async admit => {
        const reject = admit(200);
        send(assistant.id);
        if (!handoff) {
            reject();
            throw fault();
        }
    }, null, {...assistant, handoff: !!handoff, rate: {input: 10, output: 20}});
    await expect(create()('file', needs, deliver)).rejects.toMatchObject({code: 'AI_RECOVERY_LIMIT'});
    expect(send.mock.calls).toEqual([['one']]);
    const blocked = createRecoveryBudget({...third, limits: {maxRequests: 0}});
    await expect(blocked.run('before-first-send', 10, async admit => admit(100), null,
        {...second, handoff: true})).rejects.toThrow('request limit');
});

test.each([[primary], [{...primary, disabled: true}, second], [{...primary, baseUrl: 'https://changed.invalid'}, second]])(
    'revoking a destination during model preflight stops the dispatch %#', async (...latest) => {
    let current = [primary, second];
    const send = jest.fn();
    const route = create({configured: () => current});
    await expect(route('step', needs, async (a, handoff) => {
        if (a === primary) throw fault();
        current = latest;
        handoff.verify();
        send();
    })).rejects.toThrow('approval');
    expect(send).not.toHaveBeenCalled();
});

test('a handoff does not probe a destination when the retry ceiling is exhausted', async () => {
    const budget = createRecoveryBudget({...primary, limits: {maxRequests: 0}});
    const probe = jest.fn();
    await expect(budget.run('step', 10, probe, undefined, {...third, handoff: true})).rejects.toThrow('request limit');
    expect(probe).not.toHaveBeenCalled();
});

test('Codex runtime status is not a new destination, but changing its model or account is', () => {
    const record = {id: 'rose', provider: 'codex-cli', model: 'codex-6.1-sol', updatedAt: 'before'};
    const fingerprint = destination(record);
    expect(destination({...record, updatedAt: 'after', codexRuntime: {version: 'latest'}})).toBe(fingerprint);
    expect(destination({...record, model: 'other'})).not.toBe(fingerprint);
    expect(destination({...record, accountId: 'other'})).not.toBe(fingerprint);
});
