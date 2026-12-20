import {catalogWindow, codexImages, codexWindow, withCodexWindow} from '../../src/utils/ai/codex/codexContext';
import {providerProfile} from '../../src/utils/ai/gateway/providerProfile';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const model = 'gpt-6.1-sol';
const entry = {slug: model, context_window: 500000, max_context_window: 872000, effective_context_window_percent: 95};
const assistant = {model, provider: 'codex-cli'};
const catalog = {fetched_at: new Date().toISOString(), models: [entry]};

test('reads the exact default Codex window and retains smaller configured limits', async () => {
    const home = await mkdtemp(join(tmpdir(), 'fdo-models-'));
    try {
        const file = join(home, 'models_cache.json');
        expect(await codexWindow(model, home)).toBeUndefined();
        await writeFile(file, '{');
        expect(await codexWindow(model, home)).toBeUndefined();
        await writeFile(file, JSON.stringify(catalog));
        const invocation = {execCapabilities: {supportsImage: true}};
        expect(await codexImages(invocation, model, home)).toBe(false);
        await writeFile(file, JSON.stringify({...catalog, models: [{...entry, input_modalities: ['text', 'image']}]}));
        expect(await codexImages(invocation, model, home)).toBe(true);
        expect(await codexImages(invocation, model + '-other', home)).toBe(false);
        expect(await codexImages({}, model, home)).toBe(false);
        const tokens = await codexWindow(model, home);
        expect(providerProfile(withCodexWindow(assistant, tokens)).context).toBe(475000);
        expect(providerProfile(withCodexWindow({...assistant, contextLength: 8192}, tokens)).context).toBe(8192);
        expect(providerProfile(withCodexWindow({...assistant, modelMetadata: {context_length: 16384}}, tokens)).context).toBe(16384);
        expect(withCodexWindow({provider: 'openai'}, tokens)).toEqual({provider: 'openai'});
    } finally {
        await rm(home, {recursive: true, force: true});
    }
});

test('unknown, stale, ambiguous and invalid data retain the conservative fallback', () => {
    expect(catalogWindow(catalog, model + '-other')).toBeUndefined();
    expect(catalogWindow(catalog, model, Date.now() + 86400000)).toBeUndefined();
    for (const data of [{}, {...catalog, fetched_at: 'invalid'}, {...catalog, models: [entry, entry]},
        {...catalog, models: [{...entry, context_window: -1}]},
        {...catalog, models: [{...entry, effective_context_window_percent: 105}]}]) {
        expect(providerProfile(withCodexWindow(assistant, catalogWindow(data, model))).context).toBe(32768);
    }
});
