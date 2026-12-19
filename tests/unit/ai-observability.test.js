/** @jest-environment node */
import {generateStagedWorkspace} from '../../src/utils/ai/generation/codingWorkspaceGeneration';
import {createAiObservabilityTrace, startCompactRepairTrace, withGatewayTrace, claimGatewayVerification, resetGatewayTracing} from '../../src/ipc/ai/observability';
import {storedObservabilityConfig, langfuseConfig} from '../../src/utils/persistence/observabilityConfig';
import {saveTrace} from '../../src/utils/persistence/observabilityStorage';
jest.mock('../../src/utils/persistence/observabilityConfig', () => ({storedObservabilityConfig: jest.fn(), langfuseConfig: jest.fn(), exportDestination: () => 'project'}));
jest.mock('../../src/utils/persistence/observabilityStorage', () => ({saveTrace: jest.fn(async () => true)}));
beforeEach(() => {jest.clearAllMocks(); storedObservabilityConfig.mockReturnValue({localTracing: true, captureContent: false}); langfuseConfig.mockReturnValue({enabled: false});});
test('local tracing works without export and excludes prompt, response, tool and sensitive metadata content by default', async () => {
    const trace = createAiObservabilityTrace({input: 'private prompt', metadata: {query: 'private query', provider: 'openai'}});
    const span = trace.startSpan('tool', {input: 'private tool'}); span.finish({output: 'private output'});
    await trace.finish({output: 'private response'}); await trace.finish();
    expect(saveTrace).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(saveTrace.mock.calls[0][0])).not.toContain('private');
    expect(saveTrace.mock.calls[0][0].otel.resourceSpans[0].scopeSpans[0].spans).toHaveLength(2);
    expect(saveTrace.mock.calls[0][1]).toBeNull();
});
test('explicit content capture includes bounded input/output, redacts credential fields, and creates export work', async () => {
    storedObservabilityConfig.mockReturnValue({localTracing: true, captureContent: true}); langfuseConfig.mockReturnValue({enabled: true});
    const trace = createAiObservabilityTrace({input: {text: 'my prompt', apiKey: 'credential'}, metadata: {secretKey: 'another-credential'}});
    await trace.fail(new Error('tool failed'));
    const record = saveTrace.mock.calls[0][0];
    expect(JSON.stringify(record)).toContain('my prompt'); expect(JSON.stringify(record)).not.toContain('credential');
    expect(record.status).toBe('failed'); expect(saveTrace.mock.calls[0][1]).toBe('project');
});
test('disabled recording and exporting produce no local history', async () => {
    storedObservabilityConfig.mockReturnValue({localTracing: false});
    const trace = createAiObservabilityTrace(); await trace.finish(); expect(saveTrace).not.toHaveBeenCalled();
});

describe('local diagnostics for a compact file repair', () => {
    const path = '/private-project.ts';
    const source = 'export const marker = "private-source";';
    function repair(replies, {resume = true, ...options} = {}) {
        const request = jest.fn(async ({onProviderDispatch}) => {
            onProviderDispatch?.();
            const response = replies.shift();
            if (response instanceof Error) throw response;
            return response;
        });
        const result = generateStagedWorkspace({prompt: 'private-prompt', workspaceFiles: [{path, content: source}],
            repairPaths: [path], repairRecoveryPath: resume ? path : undefined, request, startCompactRepairTrace, ...options});
        return {result, request};
    }
    const saved = () => saveTrace.mock.calls[0][0];

    test.each([
        [JSON.stringify({edits: []}), {knownFields: ['edits'], editCount: 0, reason: 'the assistant proposed zero edits'}],
        [JSON.stringify({'private-key': 'private-value'}), {knownFields: [], otherFieldCount: 1, reason: 'reply is missing the edits array'}],
        [JSON.stringify({path: '/private-other.ts', edits: [{start: 1, end: 1, after: 'private-edit'}]}),
            {editCount: 1, editShape: 'line range', reason: 'reply targets a different file'}],
        [new Error('private-provider-error'), {replyShape: 'no reply', reason: 'request did not complete'}],
    ])('preserves evidence without raw text even when chat export and capture are on (%#)', async (reply, observation) => {
        storedObservabilityConfig.mockReturnValue({localTracing: true, captureContent: true});
        langfuseConfig.mockReturnValue({enabled: true});
        const {result, request} = repair([reply]);
        await expect(result).rejects.toThrow();
        expect(request).toHaveBeenCalledTimes(1);
        expect(saveTrace).toHaveBeenCalledTimes(1);
        expect(saveTrace.mock.calls[0][1]).toBeNull();
        expect(saved()).toMatchObject({name: 'Coding Assistant compact repair', status: 'failed', captureContent: false,
            attempts: [{requestedFormat: 'line ranges', providerDispatches: 1, ...observation}]});
        expect(JSON.stringify(saved())).not.toContain('private');
    });

    test('records both malformed attempts and the isolated fallback without retaining reply text', async () => {
        const {result, request} = repair(['private-prose', '{"edits":[', 'private-isolated-reply']);
        await expect(result).rejects.toThrow('expected one complete JSON edits object');
        expect(request).toHaveBeenCalledTimes(3);
        expect(request.mock.calls[2][0].prompt).toContain('ISOLATED SINGLE RANGE REPAIR');
        const invalid = {replyShape: 'invalid JSON', reason: 'expected one complete JSON edits object'};
        expect(saved()).toMatchObject({status: 'failed', attempts: [invalid, invalid, invalid]});
        expect(JSON.stringify(saved())).not.toContain('private');
    });

    test('links an exact-match failure to the line-range request and its validation outcome', async () => {
        const {result, request} = repair([new Error('max_output_tokens'),
            JSON.stringify({edits: [{before: 'private-missing', after: 'private-replacement'}]}),
            JSON.stringify([{start: 1, end: 1, after: 'export const marker = 2;'}])], {resume: false});
        await expect(result).resolves.toContain('marker = 2');
        expect(request).toHaveBeenCalledTimes(3);
        expect(saveTrace).toHaveBeenCalledTimes(1);
        expect(saved()).toMatchObject({status: 'completed', attempts: [
            {requestedFormat: 'exact text', editShape: 'exact text', editCount: 1, providerDispatches: 1, matchCount: 0},
            {requestedFormat: 'line ranges', replyShape: 'array', editCount: 1, providerDispatches: 1, outcome: 'file validation passed'},
        ]});
        expect(JSON.stringify(saved())).not.toContain('private');
    });

    test('distinguishes a decoded file that leaves the implementation unchanged', async () => {
        await expect(repair([JSON.stringify({path, content: source})]).result).rejects.toThrow('unchanged');
        expect(saved().attempts[0]).toMatchObject({knownFields: ['path', 'content'], reason: 'unchanged file'});
    });
    test('Langfuse alone cannot enable these diagnostics', async () => {
        storedObservabilityConfig.mockReturnValue({localTracing: false, captureContent: true});
        langfuseConfig.mockReturnValue({enabled: true});
        await expect(repair(['{}']).result).rejects.toThrow('missing the edits array');
        expect(saveTrace).not.toHaveBeenCalled();
    });
    test('trace storage failure preserves the original repair error and request count', async () => {
        saveTrace.mockRejectedValueOnce(new Error('Storage unavailable'));
        const {result, request} = repair(['{}']);
        await expect(result).rejects.toThrow('missing the edits array');
        expect(request).toHaveBeenCalledTimes(1);
    });
});

test('Gateway history is opt-in, local-only and only accepts one verification from the initiating editor', async () => {
    const sender = {id: 1};
    const run = async metrics => {
        metrics?.dispatch('/private.ts', 'file', {provider: 'ollama', model: 'local'});
        metrics?.received({success: true, content: 'private text'});
        metrics?.normalized({});
        return {success: true, content: 'private answer'};
    };
    langfuseConfig.mockReturnValue({enabled: true});
    storedObservabilityConfig.mockReturnValue({localTracing: false, captureContent: true});
    expect(await withGatewayTrace(sender, run)).not.toHaveProperty('gatewayTraceId');
    storedObservabilityConfig.mockReturnValue({localTracing: true, captureContent: true});
    await withGatewayTrace(sender, async metrics => {resetGatewayTracing(); return run(metrics);});
    expect(saveTrace).not.toHaveBeenCalled();
    const {gatewayTraceId} = await withGatewayTrace(sender, run);
    expect(saveTrace).toHaveBeenCalledWith(expect.objectContaining({id: gatewayTraceId, captureContent: false}), null);
    expect(JSON.stringify(saveTrace.mock.calls)).not.toContain('private');
    expect(claimGatewayVerification(gatewayTraceId, {id: 2})).toBe(false);
    expect(claimGatewayVerification(gatewayTraceId, sender)).toBe(true);
    expect(claimGatewayVerification(gatewayTraceId, sender)).toBe(false);
});
