'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { fixtureRole, loadSource } = require('./fixture.cjs');
const installBroker = require('./broker.cjs');
const { openaiRequest } = loadSource('src/utils/ai/providers/openai.js');
const model = 'gpt-6.1-terra';
const endpoint = 'https://api.openai.com/v1/';
const reserve = 476256;
const originalFetch = globalThis.fetch;
test.afterEach(() => {
    globalThis.fetch = originalFetch;
    delete globalThis.observeMockSend;
});
function setup(limit) {
    const handle = crypto.randomUUID();
    const sent = [];
    globalThis.fetch = () => {
        throw Error('network prohibited');
    };
    globalThis.observeMockSend = (kind, cost) => sent.push([kind, cost]);
    globalThis.__FDO_E2E_LIVE_AI_BUDGET__ = undefined;
    globalThis.__FDO_E2E_CODING_LIFECYCLE__ = [];
    globalThis.__FDO_E2E_DISPATCH_MARKERS__ = Array(11).fill('PROHIBITED');
    const { reserveLiveAiTestRequest } = loadSource('src/utils/ai/testing/liveAiTestBudget.js');
    const admit = () =>
        reserveLiveAiTestRequest({
            FDO_E2E: '1',
            FDO_E2E_LIVE_AI: '1',
            FDO_TEST_AI_MAX_REQUESTS: '2',
            FDO_TEST_AI_REQUEST_CEILING: '2',
        });
    installBroker(null, { mode: 'mock', handle, limit });
    const headers = { authorization: 'Bearer ' + handle };
    const post = (fields = {}, route = 'responses') =>
        fetch(endpoint + route, {
            method: 'POST',
            headers,
            body: JSON.stringify({
                model,
                input: [{ role: 'user', content: 'mock' }],
                store: false,
                max_output_tokens: 8192,
                ...fields,
            }),
        });
    async function configure() {
        admit();
        await fetch(endpoint + 'models/' + model, { headers });
        await fetch(endpoint + 'models', { headers });
    }
    function repair() {
        roseMeter.phase = 'repair';
        admit();
        globalThis.__FDO_E2E_CODING_LIFECYCLE__.push(
            { event: 'repair-context', hits: [true, ...Array(10).fill(false)], regressionBlocks: 1 },
            { event: 'provider-request-dispatched' },
        );
    }
    return { post, sent, configure, repair, admit, handle };
}
test('Pinned Rose fixture is protected before any credentials are needed', () => {
    assert.deepEqual(fixtureRole(), { role: 'ambiguous', comparisons: 4, uses: 1 });
});
test('Public fixture, grid, issue, verification and rollback match original', () => {
    const original = fs.readFileSync('tests/longitudinal/adaptive/live.cjs', 'utf8');
    const driver = fs.readFileSync(__dirname + '/pilot.cjs', 'utf8');
    for (const [a, b] of [
        ['const b =', 'function checkTransport()'],
        ['const open = app.waitForEvent', "    if (provider === 'openrouter') {"],
        ['await app.evaluate(({ dialog }', 'async function finish()'],
        ['const current = await files();', 'report.restored = true;'],
    ]) {
        const start = original.indexOf(a);
        const end = original.indexOf(b, start);
        assert(start >= 0 && end > start && driver.includes(original.slice(start, end)));
    }
});
test('Ordinary OpenAI Responses adapter, model default and one counted repair', async () => {
    const { configure, repair, sent, admit, handle } = setup();
    await configure();
    assert.deepEqual(sent, [
        ['retrieve', 0],
        ['list', 0],
    ]);
    assert.equal(roseMeter.posts.length, 0);
    repair();
    let result;
    for await (const event of openaiRequest(
        { apiKey: handle, maxRetries: 0, fetch: globalThis.fetch },
        { messages: [{ role: 'user', content: 'mock' }] },
        { model, stream: true, max_tokens: 8192 },
        new AbortController().signal,
    )) {
        if (event.type === 'result') result = event.result;
    }
    assert.equal(result.usage.input_tokens, 17);
    assert.equal(result.usage.output_tokens, 1);
    assert.equal(roseMeter.posts[0].effort, 'model-default');
    assert.deepEqual(sent.slice(2), [['POST', reserve]]);
    assert.throws(admit, /limit reached/);
});
test('A hypothetical setup inference and repair are debited independently before transport', async () => {
    const { configure, repair, post, sent } = setup();
    await configure();
    await post();
    repair();
    await post();
    assert.deepEqual(sent.slice(2), [
        ['POST', reserve],
        ['POST', 2 * reserve],
    ]);
    assert.deepEqual(
        roseMeter.posts.map((x) => x.phase),
        ['configuration', 'repair'],
    );
    await assert.rejects(post());
    assert.equal(sent.length, 4);
});
test('One microdollar short refuses second POST, including after a setup inference', async () => {
    const { configure, repair, post, sent } = setup(2 * reserve - 1);
    await configure();
    await post();
    repair();
    await assert.rejects(post());
    assert.equal(roseMeter.denied, 'aggregate');
    assert.equal(sent.length, 3);
});
test('No admission means no physical POST', async () => {
    const { post, sent } = setup();
    await assert.rejects(post());
    assert.equal(sent.length, 0);
});
for (const [label, fields, path] of [
    ['oversize', { instructions: 'a'.repeat(96001) }],
    ['output', { max_output_tokens: 8193 }],
    ['model', { model: 'other' }],
    ['tools', { tools: [{ type: 'web_search' }] }],
    ['route', {}, 'chat/completions'],
    ['tier', { service_tier: 'priority' }],
    ['excluded', { instructions: 'PROHIBITED' }],
    ['effort', { reasoning: { effort: 'high' } }],
])
    test('Reject before send: ' + label, async () => {
        const { configure, repair, post, sent } = setup();
        await configure();
        repair();
        await assert.rejects(post(fields, path));
        assert.equal(sent.length, 2);
        assert.equal(roseMeter.reservedMicros, 0);
    });

test('Without automatic evidence no repair leaves the broker', async () => {
    const { configure, repair, post, sent } = setup();
    await configure();
    repair();
    globalThis.__FDO_E2E_CODING_LIFECYCLE__.shift();
    await assert.rejects(post());
    assert.equal(sent.length, 2);
    assert.equal(roseMeter.denied, 'repair-evidence');
});
