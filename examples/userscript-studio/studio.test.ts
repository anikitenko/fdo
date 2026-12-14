import test from 'node:test';
import assert from 'node:assert/strict';
import type { AIOperation } from '@anikitenko/fdo-sdk';
import { buildTask, createSession, maxSize, normalizeScript, review } from './studio';

const script = [
    '// ==UserScript==',
    '// @name Tables',
    '// @version 1.0',
    '// @match https://example.org/*',
    '// @grant none',
    '// ==/UserScript==',
    'document.querySelector("table");',
].join('\n');
const input = { assistantId: 'selected', access: 'inspect' as const, request: 'Change the header', source: script };
const id = { operationId: 'test', assistantId: 'selected', access: 'inspect' as const };
test('checks metadata, broad matches and privileged directives without evaluating source', () => {
    assert.deepEqual(review(script), []);
    assert.ok(review(script.replace('https://example.org', '*://*')).length);
    assert.ok(review(script.replace('none', 'GM_xmlhttpRequest')).length);
    assert.ok(review('throw new Error()').length);
    assert.equal(normalizeScript('```javascript\n' + script + '\n```'), script);
});
test('revisions include the current draft as data and a distinct task', () => {
    const prompt = buildTask('text', input.request, script);
    assert.ok(prompt.includes(JSON.stringify(script)));
    assert.ok(prompt.endsWith(input.request));
    assert.throws(() => buildTask('inspect', ' ', script));
    assert.throws(() => buildTask('inspect', 'run', 'x'.repeat(maxSize + 1)));
});
test('preserves the chosen assistant, evidence and script across polling', async () => {
    const session = createSession(async (options) => {
        assert.equal(options.assistantId, id.assistantId);
        assert.equal(options.access, id.access);
        return {
            ...id,
            cancel: async () => {},
            status: async () => ({ ...id, phase: 'completed', text: script, snapshots: 1, revision: 2 }),
        };
    });
    await session.generate(input);
    await assert.rejects(session.generate(input), /RATE_LIMITED/);
    assert.deepEqual(await session.status(), { phase: 'completed', source: script, snapshots: 1 });
    assert.deepEqual(await session.status(), { phase: 'idle' });
});
test('cancellation during startup reaches the eventual handle', async () => {
    let ready!: (op: AIOperation) => void,
        cancelled = false;
    const session = createSession(
        () =>
            new Promise((resolve) => {
                ready = resolve;
            }),
    );
    const start = session.generate(input);
    await session.cancel();
    ready({
        ...id,
        cancel: async () => {
            cancelled = true;
        },
        status: async () => ({ ...id, phase: 'cancelled', snapshots: 0, revision: 1 }),
    });
    await start;
    assert.ok(cancelled);
    assert.equal((await session.status()).phase, 'cancelled');
});
test('a lost operation does not block subsequent work', async () => {
    const session = createSession(async () => ({
        ...id,
        cancel: async () => {},
        status: async () => {
            throw Error('OPERATION_NOT_FOUND');
        },
    }));
    await session.generate(input);
    await assert.rejects(session.status(), /OPERATION_NOT_FOUND/);
    assert.equal((await session.generate(input)).phase, 'queued');
});
