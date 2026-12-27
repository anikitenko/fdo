// Offline companion control. This replaces only the HTTP transport.
module.exports = function routerMock(_, { handle, model }) {
    const state = (globalThis.roseMeter = { phase: 'configuration', gets: [], posts: [], denied: null });
    const deny = (why) => {
        state.denied ||= why;
        throw Error('Mock refused');
    };
    globalThis.fetch = async (input, options = {}) => {
        const url = new URL(input.url || input);
        if (url.origin !== 'https://openrouter.ai') throw Error('Offline');
        const method = (options.method || 'GET').toUpperCase();
        if (method === 'GET' && url.pathname === '/api/v1/models') {
            state.gets.push('catalog');
            return Response.json({
                data: [
                    {
                        id: model,
                        pricing: { prompt: '0', completion: '0' },
                        context_length: 128000,
                        architecture: { input_modalities: ['text'], output_modalities: ['text'] },
                    },
                ],
            });
        }
        if (new Headers(options.headers).get('authorization') !== 'Bearer ' + handle) return deny('handle');
        if (method === 'GET' && url.pathname === '/api/v1/auth/key') {
            state.gets.push('auth');
            return Response.json({ data: {} });
        }
        if (method !== 'POST' || url.pathname !== '/api/v1/chat/completions') return deny('route');
        const body = JSON.parse(options.body);
        const markers = globalThis.__FDO_E2E_DISPATCH_MARKERS__;
        if (
            body.model !== model ||
            state.phase !== 'repair' ||
            markers.slice(4).some((m) => options.body.includes(m))
        )
            return deny('scope');
        const used = globalThis.__FDO_E2E_LIVE_AI_BUDGET__?.used;
        if (used !== state.posts.length + 1 || used > 12 || !(body.max_tokens > 0 && body.max_tokens <= 8192))
            return deny('admission');
        const events = globalThis.__FDO_E2E_CODING_LIFECYCLE__ || [];
        const sdk = events.findLast((e) => e.event === 'sdk-evidence-selection');
        const selected = events.findLast((e) => e.event === 'repair-context');
        state.posts.push({
            status: 200,
            outputLimit: body.max_tokens,
            sdk: !!sdk?.ok,
            wireSdk: options.body.includes('INSTALLED SDK EVIDENCE'),
            wireRegression: options.body.includes(markers[0]) || options.body.includes(markers[3]),
            selected: sdk?.selectedContracts?.length,
            context: !!selected,
            dispatch: events.filter((e) => e.event === 'provider-request-dispatched').length,
        });
        const after = 'export function add(a: number, b: number): number { return b + a; }';
        // The correction format takes only the scoped declaration. This
        // synthetic answer tests the pipeline, never a provider's competence.
        const correction = `export function add(a: number, b: number): number {
    const native = a + b;
    if (!Number.isFinite(native) || Math.abs(a) > Number.MAX_SAFE_INTEGER || Math.abs(b) > Number.MAX_SAFE_INTEGER) return native;
    function parts(n: number): [bigint, number] {
        const [mantissa, power] = n.toExponential().split('e');
        const digits = mantissa.replace('.', '');
        return [BigInt(digits), Number(power) - digits.replace('-', '').length + 1];
    }
    const [x, i] = parts(a);
    const [y, j] = parts(b);
    const scale = Math.min(i, j);
    const sum = x * 10n ** BigInt(i - scale) + y * 10n ** BigInt(j - scale);
    return sum === 0n ? native : Number(sum.toString() + 'e' + scale);
}`;
        const source =
            state.posts.length === 1
                ? globalThis.mockImplementation.replace(/^export function add[^\n]+/, after)
                : correction;
        const content = JSON.stringify({ path: '/logic.ts', lines: source.split('\n') });
        const usage = { prompt_tokens: 17, completion_tokens: 1 };
        const response = {
            model: 'synthetic/mock:free',
            choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
            usage,
        };
        return body.stream
            ? new Response(
                  'data: ' +
                      JSON.stringify({
                          ...response,
                          choices: [{ index: 0, delta: { content }, finish_reason: 'stop' }],
                      }) +
                      '\n\ndata: [DONE]\n\n',
                  { headers: { 'Content-Type': 'text/event-stream' } },
              )
            : Response.json(response);
    };
};
