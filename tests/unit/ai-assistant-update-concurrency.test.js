const {mergeVerifiedAssistantRecord} = require('../../src/ipc/aiAssistantUpdateGuard');

test('rejects an Ollama assistant removed while model inspection awaits', () => {
    expect(() => mergeVerifiedAssistantRecord([], 'ollama-one', {id: 'ollama-one'}, {baseUrl: 'http://new'}))
        .toThrow('Ollama assistant no longer exists.');
});

test('rejects an Ollama assistant changed while model inspection awaits', () => {
    const expected = {id: 'ollama-one', baseUrl: 'http://old', model: 'qwen'};
    const changed = [{...expected, model: 'llama'}];
    expect(() => mergeVerifiedAssistantRecord(changed, 'ollama-one', expected, {baseUrl: 'http://new'}))
        .toThrow('changed while the update was in progress');
});

test('merges verified fields into the latest list without overwriting other cards', () => {
    const target = {id: 'ollama-one', baseUrl: 'http://old', model: 'qwen', name: 'Local'};
    const latest = [
        {id: 'ollama-other', provider: 'ollama', model: 'llama'},
        {...target},
        {id: 'added', provider: 'openrouter', model: 'sonar'},
    ];
    const merged = mergeVerifiedAssistantRecord(latest, 'ollama-one', target, {
        baseUrl: 'http://new',
        ollamaOpenAICompatible: true,
        updatedAt: '2026-12-10T15:00:00Z',
    });
    expect(merged).toEqual([
        latest[0],
        {...target, baseUrl: 'http://new', ollamaOpenAICompatible: true, updatedAt: '2026-12-10T15:00:00Z'},
        latest[2],
    ]);
});
