import {getAiCodingAgentErrorGuidance} from '../../src/components/editor/utils/aiCodingAgentErrorGuidance';

test.each([
    ['The assistant configuration changed. Review the destination before sending again.', 'Assistant destination changed', 'No request was sent.', 'destination'],
    ['Plugin guide SDK fingerprint is missing or stale.', 'The plugin guide needs an SDK update', 'No workspace files were applied.', undefined],
    ['Required coding context and response allowance exceed this assistant’s context limit.', 'This request needs a smaller context', 'No provider request was sent.', 'context-limit'],
])('explains recovery for %s', (error, title, outcome, recovery) => {
    const guidance = getAiCodingAgentErrorGuidance(error);
    expect(guidance.title).toBe(title);
    expect(guidance.nextStep).toContain(outcome);
    expect(guidance.recovery).toBe(recovery);
});

test.each([
    'context_length_exceeded: maximum context length is 128000 tokens',
    "This model's maximum context length is 128000 tokens. However, you requested 130000 tokens.",
    'The prompt is too long for this model context window.',
    'Input exceeds the context window available for this model.',
])('offers context review after a provider rejects an oversized request: %s', error => {
    const guidance = getAiCodingAgentErrorGuidance(error);

    expect(guidance).toMatchObject({title: 'This request needs a smaller context', recovery: 'context-limit'});
    expect(guidance.explanation).toMatch(/provider rejected/i);
    expect(guidance.nextStep).toMatch(/request was sent/i);
    expect(guidance.nextStep).toMatch(/no workspace files were changed/i);
});

test('leaves unclassified errors to the generic error UI', () => {
    expect(getAiCodingAgentErrorGuidance('Provider is unavailable')).toBeNull();
});
test.each(['Context window is full', 'Your input exceeds the context window of this model.',
    'Codex ran out of room in the model’s context window.', 'Context is too big'])('recognizes %s', message => {
    expect(getAiCodingAgentErrorGuidance(message)?.recovery).toBe('context-limit');
});
test.each(['Output token limit exceeded', 'Rate limit exceeded for tokens per minute', 'Too many output tokens'])(
    'keeps unrelated provider limits out of context recovery: %s', message => {
        expect(getAiCodingAgentErrorGuidance(message)).toBeNull();
    });

test.each(['token', 'time', 'estimated cost', 'request'])('distinguishes cumulative %s budget from model capacity', limit => {
    const guidance = getAiCodingAgentErrorGuidance('Automatic recovery stopped at the ' + limit + ' limit. No changes were applied.');
    expect(guidance.recovery).toBe('recovery-budget');
    expect(guidance.explanation).toContain('cumulative ' + limit);
    expect(guidance.nextStep).toContain('cannot reset');
});
