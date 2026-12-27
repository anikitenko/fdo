/** @jest-environment node */
import { randomUUID } from 'node:crypto';
import { codexEffort, codexModelArgs } from '../../src/utils/ai/codex/codexModels';
import { createCodexTurnReceipt } from '../../src/utils/ai/codex/codexCliJson';
import { startAttribution } from '../../src/utils/ai/gateway/repairAttribution';
import { destination } from '../../src/utils/ai/gateway/providerProfile';

const assistant = { provider: 'codex-cli', model: 'example', reasoningEffort: 'medium' };
const runtime = { execCapabilities: { supportsModel: true, supportsEffort: true } };
const catalog = [{ value: 'example', efforts: ['low', 'medium'] }];
test('only exact advertised efforts and a capable executable can build configured argv', () => {
    expect(codexModelArgs(runtime, assistant, catalog)).toEqual(['--model', 'example', '--effort', 'medium']);
    expect(codexEffort({ defaultThinkingMode: 'medium' })).toBe('medium');
    expect(codexEffort({ defaultThinkingMode: 'auto' })).toBeUndefined();
    expect(() => codexEffort({ ...assistant, defaultThinkingMode: 'high' })).toThrow();
    expect(() => codexModelArgs({ execCapabilities: { supportsModel: true } }, assistant, catalog)).toThrow();
    expect(() => codexModelArgs(runtime, assistant, [])).toThrow();
    expect(() => codexModelArgs(runtime, { ...assistant, reasoningEffort: 'max' }, catalog)).toThrow();
    expect(destination(assistant)).not.toEqual(destination({ ...assistant, reasoningEffort: 'low' }));
});
test('partial terminal usage is retained and duplicate/conflicting values never inflate totals', () => {
    const turn = createCodexTurnReceipt();
    const frame = (usage) => JSON.stringify({ type: 'turn.completed', usage });
    turn.read('not-json');
    turn.read('{"type":"item.completed","usage":{"input_tokens":800}}');
    expect(turn.usage).toEqual({});
    const sample = frame({
        input_tokens: 17,
        cached_input_tokens: 0,
        output_tokens: 1,
        reasoning_tokens: -1,
    });
    turn.read(sample);
    turn.read(sample);
    expect(turn.usage).toEqual({ input_tokens: 17, cached_input_tokens: 0, output_tokens: 1 });
    turn.read(frame({ input_tokens: 21, reasoning_tokens: 1 }));
    turn.read('{"type":"turn.failed"}');
    expect(turn.failed).toBe(true);
    expect(turn.usage).toEqual({ cached_input_tokens: 0, output_tokens: 1, reasoning_tokens: 1 });
});
function begin() {
    const dispatch = { step: '/m.ts', number: 1, status: 'pending', id: randomUUID() };
    const repair = { paths: ['/m.ts'], usage: { dispatch } };
    const task = { record: { id: randomUUID(), repair }, save: (patch) => Object.assign(repair, patch) };
    const events = [];
    const observer = startAttribution(task, (d, replay) => events.push({ d, replay }));
    observer.begin(1);
    const id = observer.launched();
    return { observer, dispatch, task, events, id };
}
test('launch is durable before reply, interrupted usage is distinct from a completed response', () => {
    const { observer, id, task } = begin();
    expect(task.record.repair.attribution.launches[0]).toMatchObject({ id, status: 'launched', input: null });
    expect(observer.launched()).toBeUndefined();
    observer.ended(id, { input_tokens: 23 });
    observer.ended(id, { input_tokens: 99 });
    const saved = task.record.repair.attribution;
    expect(saved.responses).toEqual([]);
    expect(saved.launches).toEqual([
        expect.objectContaining({ status: 'interrupted', input: 23, output: null, actualCost: null }),
    ]);
    const replay = jest.fn();
    startAttribution(task, replay);
    expect(replay).toHaveBeenCalledWith(saved, true);
});
test('review lineage requires the captured dispatch, matching revision and unchanged provider bytes', () => {
    const { observer, id, dispatch } = begin();
    Object.assign(dispatch, { status: 'completed', outcome: 'response' });
    observer.ended(id, { output_tokens: 2 });
    observer.ended(id, { output_tokens: 2 });
    const path = '/m.ts',
        content = 'const privateSource=1';
    observer.decoded(path, content);
    observer.normalized(path, content);
    observer.staged([{ path, content }], [path]);
    observer.verified();
    const revision = 'c'.repeat(64);
    const presentation = { revision, response: { id, revision: 'staged' } };
    observer.presented(presentation, 'mismatch');
    observer.presented({ ...presentation, response: { id: randomUUID(), revision: 'staged' } }, 'staged');
    expect(observer.snapshot().launches[0].review).toBeUndefined();
    observer.presented(presentation, 'staged');
    const snapshot = observer.snapshot();
    expect(snapshot.launches[0].review).toBe(revision);
    expect(snapshot.responses).toEqual([
        expect.objectContaining({ dispatch: 1, input: null, output: 2, actualCost: null }),
    ]);
    expect(JSON.stringify(snapshot)).not.toContain('privateSource');
});

test.each(['wrong-step', 'restored', 'local', 'normalized', 'missing'])(
    'incomplete %s lineage cannot claim review',
    (reason) => {
        const { observer, dispatch, id } = begin();
        Object.assign(dispatch, { status: 'completed', outcome: 'response' });
        if (reason === 'wrong-step') dispatch.step = '/other.ts';
        observer.ended(id, {});
        const path = '/m.ts',
            content = 'one';
        if (reason !== 'missing') observer.decoded(path, content);
        observer.normalized(path, reason === 'normalized' ? 'two' : content);
        if (reason === 'restored') observer.restored(path, content, content);
        if (reason === 'local') observer.local([{ path, content }]);
        observer.staged([{ path, content }], [path]);
        observer.verified();
        observer.presented({ revision: 'c'.repeat(64), response: { id, revision: 'staged' } }, 'staged');
        const saved = observer.snapshot();
        expect(saved.launches[0].review).toBeUndefined();
        expect(saved.responses[0]).toMatchObject({ input: null, output: null, actualCost: null });
    },
);
