// Playwright serializes this function into the editor. Keep it self-contained.
// Only trace is persisted. Never copy provider content, decision text, paths,
// request IDs, exception messages or arbitrary host strings into trace.
export async function dispatchInEditor({payload, expected, localReview, destination, enabled}) {
    const api = window.electron.aiCodingAgent;
    const trace = {previews: [], approved: [], included: [], reports: 0, cited: false,
        conflict: null, withheld: null, failure: null};
    const pending = [];
    let signalReport;
    const firstReport = new Promise(resolve => { signalReport = resolve; });
    const requested = new Set();
    const allowedReasons = new Set(['memory unavailable', 'memory disabled', 'SDK unavailable',
        'not a publishing request', 'no verified repair', 'SDK, host or policy mismatch',
        'no in-scope registry findings', 'diagnostics changed', 'source changed',
        'editor context changed', 'repair check unavailable', 'handoff or shared draft',
        'no current permission', 'empty or duplicate', 'context limit', 'dependencies unverified', 'requires SDK guide review',
        'assigned skill changed or revoked', 'ambiguous workspace', 'source missing', 'symbol changed or removed',
        'source unavailable', 'SDK export removed', 'test evidence changed', 'applicable guidance changed', 'conflicting evidence']);
    let questions = 0;
    function cancel(reason) {
        if (!trace.failure || reason === 'unapproved-inclusion') trace.failure = reason;
        Promise.resolve(api.cancelRequest({requestId: payload.requestId})).catch(() => {});
    }
    function receive(data) {
        if (data.requestId !== payload.requestId) return;
        if (data.type === 'coding-context') {
            trace.reports++;
            signalReport();
            trace.cited ||= !!data.report.citations?.length;
            if (trace.cited && !enabled) cancel('unexpected-citation');
            for (const item of data.report.items) {
                if (!['repair', 'shortcut preference'].includes(item.source)) continue;
                const kind = item.source === 'repair' ? 'repair' : 'preference';
                if (item.action === 'withheld' && kind === expected) {
                    trace.withheld = allowedReasons.has(item.reason) ? item.reason : 'other';
                }
                if (item.action !== 'included') continue;
                trace.included.push(kind);
                if (kind !== expected || !requested.has(kind) || data.report.destination !== destination) {
                    cancel('unapproved-inclusion');
                }
            }
            return;
        }
        if (data.type !== 'developer-decision' || trace.failure) return;
        const consent = data.memoryConsent;
        if (!consent) {
            questions++;
            cancel('question');
            return;
        }
        const kind = consent.conflict ? 'conflict' : consent.preference ? 'preference' : 'repair';
        trace.previews.push(kind);
        if (consent.conflict) {
            trace.conflict = /SDK or host/.test(consent.reason) ? 'sdk' : /FDO version/.test(consent.reason) ? 'host' :
                /Registry policy/.test(consent.reason) ? 'policy' : 'other';
        }
        const option = consent.conflict ? 'Use current requirements' : 'Share this reference';
        const validDestination = consent.conflict
            ? /^Local review · v\d+$/.test(consent.destination)
            : consent.destination === destination;
        if (!enabled || (kind !== expected && !(localReview && kind === 'conflict')) ||
            !validDestination || data.questions?.length !== 1 || !data.questions[0].options?.includes(option)) {
            cancel('blocked-preview');
            return;
        }
        // The context event can arrive before the answer acknowledgement.
        // Require both correct event ordering and a successful acknowledgement.
        requested.add(kind);
        pending.push(api.answerDecision({requestId: data.requestId, decisionId: data.decisionId, answers: [option]})
            .then(result => {
                if (result?.success) trace.approved.push(kind);
                else cancel('answer-rejected');
            }).catch(() => cancel('answer-rejected')));
    }
    api.on.streamDelta(receive);
    const timer = setTimeout(() => cancel('timeout'), 120000);
    try {
        const reply = await api.smartMode(payload).catch(() => {
            if (!trace.failure) trace.failure = 'request-error';
            return {};
        });
        // A fast API response can resolve the invoke before the queued stream
        // event reaches the renderer. Never infer a report from success alone.
        if (reply.success && !trace.reports && !trace.failure) {
            let grace;
            await Promise.race([firstReport, new Promise(resolve => { grace = setTimeout(resolve, 500); })]);
            clearTimeout(grace);
        }
        await Promise.all(pending);
        if (trace.included.some(kind => !trace.approved.includes(kind))) trace.failure = 'unapproved-inclusion';
        if (reply.success && !trace.reports && !trace.failure) trace.failure = 'missing-context-report';
        const usage = reply.usage;
        const tokens = usage?.total_tokens ?? (usage?.input_tokens + usage?.output_tokens);
        return {success: reply.success, content: reply.content, error: reply.error || '', questions, trace,
            tokens: Number.isSafeInteger(tokens) && tokens >= 0 ? tokens : null,
            costUSD: Number.isFinite(usage?.cost) && usage.cost >= 0 ? usage.cost : null};
    } finally {
        clearTimeout(timer);
        api.off.streamDelta(receive);
    }
}
