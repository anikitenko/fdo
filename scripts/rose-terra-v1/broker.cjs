'use strict';
// Self-contained for ElectronApplication.evaluate. Only the main process can
// replace the profile's disposable handle, and only on the allowlisted URLs.
module.exports = function installBroker(_, { mode, handle, limit = 1000000 }) {
    const model = 'gpt-6.1-terra';
    const api = 'https://api.openai.com/v1/';
    const live = mode === 'approved-live';
    const transport = globalThis.fetch;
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
            const body = JSON.parse(init.body);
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
                            'reasoning',
                        ].includes(k),
                ) ||
                (body.reasoning && body.reasoning.effort !== 'medium') ||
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
            if (
                bytes > 96000 ||
                !Number.isSafeInteger(body.max_output_tokens) ||
                body.max_output_tokens < 1 ||
                body.max_output_tokens > 8192
            )
                return deny('size');
            if (phase === 'repair') {
                const markers = globalThis.__FDO_E2E_DISPATCH_MARKERS__;
                const events = globalThis.__FDO_E2E_CODING_LIFECYCLE__ || [];
                const selected = events.findLast((e) => e.event === 'repair-context');
                const hits = selected?.hits;
                if (
                    !state.retrieved ||
                    !state.listed ||
                    markers?.length !== 11 ||
                    markers.slice(4).some((marker) => init.body.includes(marker)) ||
                    selected?.diagnostic ||
                    hits?.length !== 11 ||
                    !hits.slice(4).every((bit) => bit === false) ||
                    !((hits[0] && selected.regressionBlocks > 0) || (hits[3] && (hits[1] || hits[2]))) ||
                    !events.some((e) => e.event === 'provider-request-dispatched')
                )
                    return deny('repair-evidence');
            } else if (phase !== 'configuration') return deny('phase');
            if (used !== (phase === 'configuration' ? 1 : 2) || state.posts.some((p) => p.phase === phase))
                return deny('admission');
            // USD millionths. Allow both uncached input and a long cache write,
            // 16k framing slack, full reasoning/output and 10% regional margin.
            const reserve = Math.ceil(((112000 * 3.5 + 8192 * 5) * 11) / 10);
            if (state.reservedMicros + reserve > limit) return deny('aggregate');
            row = {
                phase,
                bytes,
                outputLimit: body.max_output_tokens,
                status: null,
                effort: body.reasoning?.effort || 'model-default',
                reserve,
            };
        }
        const auth = credential();
        init.signal?.throwIfAborted();
        if (method === 'POST') {
            state.reservedMicros += row.reserve;
            state.posts.push(row);
        } else state.gets.push(row);
        const response = live
            ? await transport(target, {
                  method,
                  body: init.body,
                  signal: init.signal,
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
        // Deliberate non-repair. No code, fixture answer or hints.
        const response = {
            model,
            status: 'completed',
            output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '{}' }] }],
            usage: { input_tokens: 17, output_tokens: 1 },
        };
        return JSON.parse(init.body).stream
            ? new Response('data: ' + JSON.stringify({ type: 'response.completed', response }) + '\n\n', {
                  headers: { 'Content-Type': 'text/event-stream' },
              })
            : Response.json(response);
    }
};
