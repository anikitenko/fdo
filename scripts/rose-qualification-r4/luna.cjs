'use strict';
// Serialized into Electron main. The editor only sees an ephemeral handle.
// All failures are terminal. Never return an unchecked stream to the SDK.
module.exports = function install(
    _,
    { mode, handle, dir, deadline, metadata = false, interrupted = 0, fault },
) {
    const { fail, write, check, admit, hash } = globalThis.roseGate;
    const net = globalThis.fetch,
        model = 'gpt-6-luna',
        api = 'https://api.openai.com/v1/';
    const real = mode === 'live';
    const state = (globalThis.roseMeter = {
        phase: 'configuration',
        gets: [],
        posts: [],
        reservedMicros: 0,
        denied: null,
        listed: false,
        retrieved: false,
    });
    if (
        !handle ||
        !Number.isSafeInteger(deadline) ||
        (real && (fault || interrupted || !process.getBuiltinModule('fs').existsSync(dir + '/lease.json')))
    )
        fail('configuration');
    let secret,
        busy = false;
    const auth = () => {
        if (!real) return handle;
        if (!secret) {
            const { execFileSync } = process.getBuiltinModule('child_process');
            const value = execFileSync(
                '/usr/bin/security',
                ['find-generic-password', '-a', 'openai', '-s', 'fdo-sdk-openai-pilot', '-w'],
                { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 15000, maxBuffer: 4096 },
            ).trim();
            if (!/^sk-[\w-]+$/.test(value)) fail('credential');
            secret = value;
        }
        return secret;
    };
    const only = (obj, keys) =>
        obj &&
        typeof obj === 'object' &&
        !Array.isArray(obj) &&
        Object.keys(obj).every((k) => keys.includes(k));
    const count = (x) => Number.isSafeInteger(x) && x >= 0;
    const ids = new Set();
    const reserve = Math.ceil((112000 * (0.1 + 0.25) + 8192 * 0.5) * 1.1);
    async function read(response, signal) {
        if (!response.ok || response.status !== 200 || response.redirected) fail('http');
        const chunks = [];
        let size = 0;
        for await (const chunk of response.body) {
            check();
            signal.throwIfAborted();
            size += chunk.length;
            if (size > 4194304) fail('overflow');
            chunks.push(chunk);
        }
        return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
    }
    function terminal(raw, row) {
        const data = raw
            .split(/\r?\n\r?\n/)
            .filter(Boolean)
            .flatMap((frame) => {
                const value = frame
                    .split(/\r?\n/)
                    .filter((l) => l.startsWith('data:'))
                    .map((l) => l.slice(5).trim())
                    .join('\n');
                if (!value || value === '[DONE]') return [];
                return [JSON.parse(value)];
            });
        const last = data.at(-1),
            r = last?.response;
        if (
            last?.type !== 'response.completed' ||
            data.filter((e) => e.type === 'response.completed').length !== 1 ||
            data.some(
                (e) =>
                    !/^response\.(created|queued|in_progress|completed|output_item\.(added|done)|content_part\.(added|done)|output_text\.(delta|done)|reasoning(_summary)?_(text|part)\.(added|delta|done))$/.test(
                        e.type,
                    ) ||
                    (e.item && !['reasoning', 'message'].includes(e.item.type)) ||
                    (e.response &&
                        (e.response.id !== r?.id || (e.response.model && e.response.model !== model))),
            ) ||
            !/^resp_[\w-]+$/.test(r?.id) ||
            ids.has(r.id) ||
            r.model !== model ||
            r.status !== 'completed' ||
            r.error ||
            r.service_tier !== 'default' ||
            r.reasoning?.effort !== 'medium' ||
            r.store !== false ||
            !Array.isArray(r.output) ||
            r.output.some((o) => !['reasoning', 'message'].includes(o.type)) ||
            r.output.filter((o) => o.type === 'message').length !== 1
        )
            fail('terminal');
        const msg = r.output.find((o) => o.type === 'message');
        const text = data
            .filter((e) => e.type === 'response.output_text.delta')
            .map((e) => e.delta)
            .join('');
        if (
            !text ||
            msg.role !== 'assistant' ||
            msg.content.length !== 1 ||
            msg.content[0].type !== 'output_text' ||
            msg.content[0].text !== text
        )
            fail('text');
        const u = r.usage;
        if (
            !count(u?.input_tokens) ||
            !count(u?.output_tokens) ||
            u.input_tokens > 112000 ||
            u.output_tokens > row.outputLimit ||
            (u.total_tokens != null && u.total_tokens !== u.input_tokens + u.output_tokens)
        )
            fail('usage');
        const cached = u.input_tokens_details?.cached_tokens ?? null,
            reasoning = u.output_tokens_details?.reasoning_tokens ?? null;
        if (
            (cached != null && (!count(cached) || cached > u.input_tokens)) ||
            (reasoning != null && (!count(reasoning) || reasoning > u.output_tokens))
        )
            fail('usage');
        ids.add(r.id);
        return {
            resolved: model,
            response: hash(r.id),
            tier: r.service_tier,
            effort: r.reasoning.effort,
            input: u.input_tokens,
            output: u.output_tokens,
            cached,
            reasoning,
        };
    }
    async function request(url, init) {
        check();
        const target = String(url),
            method = init.method || 'GET',
            used = globalThis.__FDO_E2E_LIVE_AI_BUDGET__?.used;
        if (init.redirect && init.redirect !== 'error') fail('redirect');
        const signal = AbortSignal.any(
            [
                globalThis.roseGate.signal,
                init.signal,
                AbortSignal.timeout(Math.max(1, deadline - Date.now())),
            ].filter(Boolean),
        );
        signal.throwIfAborted();
        let row, body;
        if (method === 'GET') {
            const retrieve = target === api + 'models/' + model;
            if (
                (!retrieve && target !== api + 'models') ||
                init.body != null ||
                state.gets.length >= (metadata ? 2 : 8) ||
                (!metadata && (![1, 2, 3].includes(used) || (state.phase === 'configuration' && used !== 1)))
            )
                fail('metadata');
            row = { kind: retrieve ? 'retrieve' : 'list', phase: state.phase, status: null };
        } else {
            if (
                metadata ||
                method !== 'POST' ||
                target !== api + 'responses' ||
                typeof init.body !== 'string' ||
                state.phase !== 'repair' ||
                !state.retrieved ||
                !state.listed ||
                state.posts.length >= 2
            )
                fail('route');
            const b = JSON.parse(init.body);
            if (
                JSON.stringify(b) !== init.body ||
                !only(b, [
                    'model',
                    'instructions',
                    'input',
                    'max_output_tokens',
                    'stream',
                    'store',
                    'text',
                    'tools',
                    'reasoning',
                    'service_tier',
                ]) ||
                b.model !== model ||
                b.store !== false ||
                b.stream !== true ||
                ('service_tier' in b && b.service_tier !== 'default') ||
                ('reasoning' in b && (!only(b.reasoning, ['effort']) || b.reasoning.effort !== 'medium')) ||
                ('tools' in b && (!Array.isArray(b.tools) || b.tools.length)) ||
                ('instructions' in b && typeof b.instructions !== 'string') ||
                ('text' in b &&
                    (!only(b.text, ['format']) ||
                        !['json_schema', 'json_object', 'text'].includes(b.text.format?.type))) ||
                !Array.isArray(b.input) ||
                !b.input.length ||
                b.input.length > 32 ||
                b.input.some(
                    (x) =>
                        !only(x, ['role', 'content']) ||
                        !['assistant', 'system', 'user'].includes(x.role) ||
                        typeof x.content !== 'string',
                )
            )
                fail('body');
            const dispatch = state.posts.length + 1;
            const sends = globalThis.__FDO_E2E_CODING_LIFECYCLE__.filter(
                (e) => e.event === 'provider-request-dispatched',
            );
            if (
                sends.at(-1)?.maxOutputTokens !== b.max_output_tokens ||
                state.reservedMicros + reserve > 100000
            )
                fail('budget');
            body = JSON.stringify({ ...b, reasoning: { effort: 'medium' }, service_tier: 'default' });
            const text = [b.instructions, ...b.input.map((i) => i.content)].join('\n');
            const admission = admit(text, body, b.max_output_tokens, signal);
            row = {
                phase: state.phase,
                adapterBytes: Buffer.byteLength(init.body),
                bytes: Buffer.byteLength(body),
                hostUsed: used,
                dispatch,
                tag: admission.tag,
                sdk: true,
                context: true,
                wireSdk: true,
                wireRegression: true,
                tier: 'default',
                store: false,
                model,
                stream: true,
                outputLimit: b.max_output_tokens,
                status: null,
                effort: 'medium',
                nativeEffort: b.reasoning?.effort ?? null,
                reserve,
            };
        }
        const token = auth();
        signal.throwIfAborted();
        check();
        if (body) {
            state.reservedMicros += reserve;
            write('debit-' + row.dispatch + '.json', {
                ...row,
                reservedMicros: state.reservedMicros,
                at: Date.now(),
            });
            state.posts.push(row);
        } else state.gets.push(row);
        const options = {
            method,
            body,
            signal,
            redirect: 'error',
            headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        };
        check();
        signal.throwIfAborted();
        const response = real ? await net(target, options) : mock(row, options);
        row.status = response.status;
        if (real && response.url !== target) fail('redirect');
        const raw = await read(response, signal);
        if (!body) {
            const data = JSON.parse(raw);
            if (row.kind === 'retrieve' ? data.id !== model : !data.data?.some((m) => m.id === model))
                fail('catalog');
            state[row.kind === 'retrieve' ? 'retrieved' : 'listed'] = true;
            return Response.json(data);
        }
        if (!response.headers.get('content-type')?.startsWith('text/event-stream')) fail('content-type');
        const receipt = terminal(raw, row);
        check();
        signal.throwIfAborted();
        write('terminal-' + row.dispatch + '.json', {
            ...receipt,
            tag: row.tag,
            dispatch: row.dispatch,
            status: row.status,
            at: Date.now(),
        });
        row.receivedBytes = Buffer.byteLength(body);
        return new Response(raw, { headers: { 'content-type': 'text/event-stream' } });
    }
    globalThis.fetch = async (url, init = {}) => {
        if (new Headers(init.headers).get('authorization') !== 'Bearer ' + handle) throw Error('Offline');
        if (busy || state.denied) fail('closed');
        busy = true;
        try {
            return await request(url, init);
        } catch {
            return fail(state.denied || 'interrupted');
        } finally {
            busy = false;
        }
    };
    function mock(row, options) {
        globalThis.observeMockSend?.(row.kind || 'POST', options);
        if (row.kind === 'retrieve') return Response.json({ object: 'model', id: model });
        if (row.kind === 'list') return Response.json({ object: 'list', data: [{ id: model }] });
        const text = globalThis.syntheticAnswer(row.dispatch);
        const response = {
            id: 'resp_mock' + row.dispatch,
            model,
            status: 'completed',
            service_tier: 'default',
            store: false,
            reasoning: { effort: 'medium' },
            output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }],
            usage: { input_tokens: 17, output_tokens: 1 },
        };
        if (fault === 'tier') response.service_tier = 'priority';
        if (fault === 'model') response.model = 'other';
        if (fault === 'usage') delete response.usage;
        const frame = (o) => 'data: ' + JSON.stringify(o) + '\n\n';
        return new Response(
            frame({ type: 'response.output_text.delta', delta: text }) +
                (interrupted === row.dispatch ? '' : frame({ type: 'response.completed', response })),
            { status: fault === 'http' ? 429 : 200, headers: { 'content-type': 'text/event-stream' } },
        );
    }
};
