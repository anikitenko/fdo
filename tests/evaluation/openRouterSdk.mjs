// Offline migration check. Load a candidate installed outside FDO's dependencies.
// Run from the repository with node tests/evaluation/openRouterSdk.mjs <temporary npm prefix>.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import OpenAI from 'openai';

if (!process.argv[2]) throw new Error('Supply a temporary npm prefix containing @openrouter/sdk');
const candidate = createRequire(resolve(process.argv[2], 'package.json'));
const {OpenRouter, HTTPClient} = await import(pathToFileURL(candidate.resolve('@openrouter/sdk')));
const request = {model: 'openrouter/free', stream: true, messages: [{role: 'user', content: 'Fixture'}]};
const envelope = {object: 'chat.completion.chunk', id: 'gen-fixture', model: 'example/model:free', created: 123};
const chunk = (content, finish_reason) => ({...envelope, choices: [{index: 0, delta: {content}, finish_reason}]});
const partial = chunk('draft', null);
const failure = code => ({error: {code, message: 'Provider returned error'}});
const cases = [
    ['complete', [chunk('ok', 'stop')]],
    ['abbreviated choice', [{choices: chunk('ok', 'stop').choices}]],
    ['early stream error', [failure(429)]],
    ['late stream error', [partial, failure(503)]],
    ['full stream error', [partial, {...chunk('', 'error'), ...failure(502)}]],
    ['failed choice', [{...envelope, choices: [{...chunk('invalid', 'stop').choices[0], ...failure(503)}]}]],
    ['missing finish', [partial]],
    ['HTTP error', null],
];

async function observe(send, events) {
    let calls = 0;
    const fetcher = async () => {
        calls++;
        if (!events) return Response.json(failure(503), {status: 503, headers: {'retry-after': '42'}});
        const data = events.map(event => 'data: ' + JSON.stringify(event) + '\n\n').join('');
        return new Response(data + 'data: [DONE]\n\n', {headers: {'content-type': 'text/event-stream'}});
    };
    const result = {text: '', finish: null};
    try {
        for await (const event of await send(fetcher)) {
            const choice = event.choices?.[0];
            const error = event.error ?? choice?.error;
            if (error) {
                result.status = error.code;
                break;
            }
            result.text += choice?.delta?.content || '';
            result.finish = choice?.finish_reason ?? choice?.finishReason ?? result.finish;
            result.model ||= event.model;
        }
    } catch (error) {
        result.status = error.statusCode ?? error.status ?? error.error?.code ?? error.name;
        const retry = error.headers?.get?.('retry-after');
        if (retry) result.retryAfter = retry;
    }
    assert.equal(calls, 1, 'Each SDK must make exactly one transport attempt');
    return JSON.stringify(result);
}

const compatible = fetch => new OpenAI({apiKey: 'fixture', maxRetries: 0, fetch}).chat.completions.create(request);
const native = fetcher => new OpenRouter({apiKey: 'fixture', httpClient: new HTTPClient({fetcher}),
    retryConfig: {strategy: 'none'}}).chat.send({chatRequest: request}, {retries: {strategy: 'none'}});
console.log('@openrouter/sdk', candidate('@openrouter/sdk/package.json').version);
for (const [name, events] of cases) {
    const baseline = await observe(compatible, events);
    const trial = await observe(native, events);
    console.log(name, baseline === trial ? 'match' : 'DIFFERENCE', baseline);
    if (trial !== baseline) console.log('  native', trial);
}
