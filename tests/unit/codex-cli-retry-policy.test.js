import {
    codexHostsUnresolved, codexRoutingError,
    CODEX_JSON_EARLY_RETRY_MS,
    shouldRetryCodexWithoutJsonEarly,
} from "../../src/utils/ai/codex/codexCliRetryPolicy.js";

describe("codex CLI retry policy", () => {
    test("switches away from JSON mode after 15 seconds of progress-only events", () => {
        expect(shouldRetryCodexWithoutJsonEarly({
            jsonMode: true,
            retrying: false,
            elapsedMs: CODEX_JSON_EARLY_RETRY_MS,
            hasFirstContent: false,
            progressEventCount: 2,
            hasJsonEventStream: true,
        })).toBe(true);
    });

    test("does not switch if visible content already started", () => {
        expect(shouldRetryCodexWithoutJsonEarly({
            jsonMode: true,
            retrying: false,
            elapsedMs: CODEX_JSON_EARLY_RETRY_MS,
            hasFirstContent: true,
            progressEventCount: 4,
            hasJsonEventStream: true,
        })).toBe(false);
    });
});


test('does not restart an active turn just because reasoning has produced no visible answer',()=>{
    expect(shouldRetryCodexWithoutJsonEarly({jsonMode:true,generationActive:true,elapsedMs:240000,progressEventCount:8,hasJsonEventStream:true})).toBe(false);
});

test('reports DNS failure only when both Codex hosts fail name resolution', async () => {
    const missing = async () => {throw Object.assign(new Error(), {code:'ENOTFOUND'});};
    expect(await codexHostsUnresolved(missing)).toBe(true);
    expect(await codexHostsUnresolved(host => host === 'chatgpt.com' ? missing() : Promise.resolve('ok'))).toBe(false);
    expect(await codexHostsUnresolved(async () => {throw new Error('unexpected');})).toBe(false);
});

test('explains Codex routing failure without treating it as a local workspace issue', () => {
    expect(codexRoutingError('workspace routing discovery failed')).toContain('VPN and DNS');
    expect(codexRoutingError('unrelated failure')).toBe('');
});
