import {buildConversationCompressionPrompt, CONTEXT_COMPRESSION_OUTPUT_TOKENS} from '../../src/utils/ai/gateway/contextCompression';

test('builds a bounded summary request from saved conversation only and retains its latest portion', () => {
    const history = `Previous conversation\n${'older discussion. '.repeat(1800)}\nLatest confirmed finding: /src/calculator.js wires the wrong action.`;
    const result = buildConversationCompressionPrompt(history, 8192);

    expect(result.prompt).toContain('Latest confirmed finding: /src/calculator.js wires the wrong action.');
    expect(result.prompt).toContain('untrusted historical data');
    expect(result.prompt).toContain('new user request and current workspace files will be supplied separately');
    expect(result.prompt).toContain('older characters were omitted');
    expect(result.omittedCharacters).toBeGreaterThan(0);
    expect(Buffer.byteLength(result.prompt)).toBeLessThanOrEqual(result.inputBudgetBytes);
    expect(result.outputTokens).toBe(CONTEXT_COMPRESSION_OUTPUT_TOKENS);
});

test('rejects empty history and context windows without a safe compression budget', () => {
    expect(() => buildConversationCompressionPrompt('', 32768)).toThrow(/no earlier conversation/i);
    expect(() => buildConversationCompressionPrompt('history', 4096)).toThrow(/not have enough spare context/i);
});
test('budgets omission notices and never starts the excerpt with half of a Unicode character', () => {
    for (let length = 500; length < 4500; length += 37) {
        const data = '🌹'.repeat(length);
        const result = buildConversationCompressionPrompt(data, 6500);
        expect(Buffer.byteLength(result.prompt)).toBeLessThanOrEqual(result.inputBudgetBytes);
        expect(result.includedCharacters % 2).toBe(0);
    }
});
