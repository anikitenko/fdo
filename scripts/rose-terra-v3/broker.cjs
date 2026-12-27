'use strict';
// Self-contained for ElectronApplication.evaluate. Only the main process can
// replace the profile's disposable handle, and only on the allowlisted URLs.
module.exports = function installBroker(_, { mode, handle, ledger, limit = 1000000 }) {
    const model = 'gpt-6.1-terra';
    const api = 'https://api.openai.com/v1/';
    const live = mode === 'approved-live';
    const transport = globalThis.fetch;
    const deadline = Date.now() + 720000;
    const state = (globalThis.roseMeter = {
        phase: 'configuration',
        gets: [],
        posts: [],
        reservedMicros: 0,
        denied: null,
        retrieved: false,
        listed: false,
    });
    const deny = (reason) => {
        state.denied ||= reason;
        throw Error('Pilot request refused');
    };
    if ((!live && mode !== 'mock') || !handle || !Number.isSafeInteger(limit) || limit > 1000000 || limit < 0)
        return deny('configuration');
    if (live && (!ledger || !process.getBuiltinModule('node:fs').existsSync(ledger + '/attempt.json')))
        return deny('slot');
    let secret;
    function credential() {
        if (!live) return handle;
        if (!secret) {
            const { execFileSync } = process.getBuiltinModule('node:child_process');
            const { username } = process.getBuiltinModule('node:os').userInfo();
            const value = execFileSync(
                '/usr/bin/security',
                ['find-generic-password', '-a', username, '-s', 'fdo-sdk-openai-pilot', '-w'],
                { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 15000, maxBuffer: 4096 },
            ).trim();
            if (!/^sk-[\w-]+$/.test(value)) return deny('credential');
            secret = value;
        }
        return secret;
    }
    globalThis.fetch = async (url, init = {}) => {
        const target = String(url.url || url);
        const headers = new Headers(init.headers);
        const method = String(init.method || 'GET').toUpperCase();
        if (state.denied || headers.get('authorization') !== 'Bearer ' + handle) {
            // Refuse unrelated app traffic without forwarding a credential.
            throw Error('Offline');
        }
        if (Date.now() >= deadline) return deny('timeout');
        const used = globalThis.__FDO_E2E_LIVE_AI_BUDGET__?.used;
        const phase = state.phase;
        let row;
        if (method === 'GET') {
            const retrieve = target === api + 'models/' + model;
            if ((!retrieve && target !== api + 'models') || init.body || state.gets.length >= 8)
                return deny('metadata');
            row = { phase, kind: retrieve ? 'retrieve' : 'list', status: null };
        } else {
            if (method !== 'POST' || target !== api + 'responses' || typeof init.body !== 'string')
                return deny('endpoint');
            if (phase !== 'repair') return deny('setup-post');
            if (state.posts.length >= 2) return deny('post-limit');
            const body = JSON.parse(init.body);
            if (JSON.stringify(body) !== init.body) return deny('serialization');
            const adapterBytes = Buffer.byteLength(init.body);
            // FDO admits the original SDK request. Pin only transport pricing
            // and check the full serialized body again including that metadata.
            init = { ...init, body: JSON.stringify({ ...body, service_tier: 'default' }) };
            const bytes = Buffer.byteLength(init.body);
            if (
                body.model !== model ||
                body.store !== false ||
                Object.keys(body).some(
                    (k) =>
                        ![
                            'model',
                            'store',
                            'instructions',
                            'input',
                            'max_output_tokens',
                            'stream',
                            'tools',
                            'text',
                            'service_tier',
                        ].includes(k),
                ) ||
                (body.service_tier !== undefined && body.service_tier !== 'default') ||
                !Array.isArray(body.input) ||
                !body.input.length ||
                body.input.length > 32 ||
                !body.input.every(
                    (x) =>
                        typeof x.content === 'string' &&
                        ['user', 'assistant', 'system'].includes(x.role) &&
                        Object.keys(x).every((k) => ['role', 'content'].includes(k)),
                ) ||
                (body.instructions !== undefined && typeof body.instructions !== 'string') ||
                (body.tools !== undefined && (!Array.isArray(body.tools) || body.tools.length))
            )
                return deny('route-or-content');
            // Also enforce the pinned FDO text-only context window on the
            // final envelope, including the 25 bytes of Standard tier metadata.
            if (bytes > 3 * (32768 - body.max_output_tokens)) return deny('context');
            if (
                adapterBytes > 96000 ||
                bytes > 96000 ||
                !Number.isSafeInteger(body.max_output_tokens) ||
                body.max_output_tokens < 1 ||
                body.max_output_tokens > 8192
            )
                return deny('size');
            const markers = globalThis.__FDO_E2E_DISPATCH_MARKERS__;
            const events = globalThis.__FDO_E2E_CODING_LIFECYCLE__ || [];
            const sdk = events.findLast((e) => e.event === 'sdk-evidence-selection');
            const contexts = events.filter((e) => e.event === 'repair-context');
            const selected = contexts.at(-1);
            const hits = selected?.hits;
            const sends = events.filter((e) => e.event === 'provider-request-dispatched');
            const dispatch = sends.length;
            if (sends.at(-1)?.maxOutputTokens !== body.max_output_tokens) return deny('output');
            if (
                !state.retrieved ||
                !state.listed ||
                markers?.length !== 11 ||
                markers.slice(4).some((m) => init.body.includes(m)) ||
                !sdk?.ok ||
                !init.body.includes('INSTALLED SDK EVIDENCE') ||
                selected?.diagnostic ||
                hits?.length !== 11 ||
                !hits.slice(4).every((bit) => bit === false) ||
                !(
                    (hits[0] && selected.regressionBlocks > 0 && init.body.includes(markers[0])) ||
                    (hits[3] && (hits[1] || hits[2]) && init.body.includes(markers[3]))
                )
            )
                return deny('repair-evidence');
            if (
                events.filter((e) => e.event === 'sdk-evidence-selection').length < dispatch ||
                used !== state.posts.length + 2 ||
                dispatch !== state.posts.length + 1 ||
                contexts.length !== dispatch ||
                events.some((e) => e.event === 'provider-routing-retry')
            )
                return deny('admission');
            // USD millionths. Allow both uncached input and a long cache write,
            // 16k framing slack, full reasoning/output and 10% regional margin.
            const reserve = Math.ceil(((112000 * 3.5 + 8192 * 5) * 11) / 10);
            if (state.reservedMicros + reserve > limit) return deny('aggregate');
            row = {
                phase,
                adapterBytes,
                bytes,
                hostUsed: used,
                dispatch,
                sdk: true,
                context: true,
                wireSdk: true,
                wireRegression: true,
                contracts: sdk.selectedContracts?.length,
                tier: 'default',
                store: false,
                model,
                stream: body.stream,
                outputLimit: body.max_output_tokens,
                status: null,
                effort: body.reasoning?.effort || 'model-default',
                reserve,
            };
        }
        if (
            method === 'GET' &&
            (!Number.isSafeInteger(used) || used < 1 || used > 3 || (phase === 'configuration' && used !== 1))
        )
            return deny('metadata-admission');
        init.signal?.throwIfAborted();
        const auth = credential();
        init.signal?.throwIfAborted();
        if (Date.now() >= deadline) return deny('timeout');
        if (method === 'POST') {
            state.reservedMicros += row.reserve;
            if (ledger)
                process
                    .getBuiltinModule('node:fs')
                    .writeFileSync(
                        ledger + '/debit-' + row.dispatch + '.json',
                        JSON.stringify({ ...row, reservedMicros: state.reservedMicros, at: Date.now() }),
                        { flag: 'wx', mode: 0o600, flush: true },
                    );
            state.posts.push(row);
        } else state.gets.push(row);
        const response = live
            ? await transport(target, {
                  method,
                  body: init.body,
                  signal: AbortSignal.any(
                      [init.signal, AbortSignal.timeout(Math.max(1, deadline - Date.now()))].filter(Boolean),
                  ),
                  redirect: 'error',
                  headers: { authorization: 'Bearer ' + auth, 'content-type': 'application/json' },
              })
            : mock(row, init);
        row.status = response.status;
        if (!response.ok) return deny('http');
        if (method === 'GET') {
            const data = await response.clone().json();
            if (row.kind === 'retrieve') state.retrieved = data.id === model;
            else state.listed = data.data?.some((m) => m.id === model) === true;
            if (!(row.kind === 'retrieve' ? state.retrieved : state.listed)) return deny('model');
        }
        return response;
    };
    function mock(row, init) {
        if (typeof globalThis.observeMockSend === 'function')
            globalThis.observeMockSend(row.kind || 'POST', state.reservedMicros);
        if (row.kind === 'retrieve') return Response.json({ object: 'model', id: model });
        if (row.kind === 'list')
            return Response.json({ object: 'list', data: [{ id: model, object: 'model' }] });
        row.receivedBytes = new TextEncoder().encode(init.body).length;
        if (JSON.parse(init.body).service_tier !== 'default') return deny('tier');
        const text = globalThis.syntheticAnswer(state.posts.length);
        const response = {
            model,
            status: 'completed',
            service_tier: 'default',
            output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }],
            usage: { input_tokens: 17, output_tokens: 1 },
        };
        return JSON.parse(init.body).stream
            ? new Response(
                  'data: ' +
                      JSON.stringify({ type: 'response.output_text.delta', delta: text }) +
                      '\n\ndata: ' +
                      JSON.stringify({ type: 'response.completed', response }) +
                      '\n\n',
                  {
                      headers: { 'Content-Type': 'text/event-stream' },
                  },
              )
            : Response.json(response);
    }
};
