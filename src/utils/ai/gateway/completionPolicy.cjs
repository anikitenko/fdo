'use strict';

// Keep the negotiated total fixed. The split is advisory on transports
// that support reasoning effort. Admission continues to enforce the total.
function completionPlan({ limit, answerTokens, recovering = false }) {
    if (!Number.isSafeInteger(limit) || limit <= 0 || !Number.isSafeInteger(answerTokens) || answerTokens <= 0)
        throw new RangeError('Invalid completion budget');
    const spare = Math.max(0, limit - answerTokens);
    const reserve = limit - Math.floor(spare / (recovering ? 8 : 4));
    return { limit, reserve, reasoningTokens: limit - reserve, effort: 'low' };
}
const compactRestart =
    'Start over with one complete response. Omit narration, analysis and formatting fences. Never continue or repeat a partial response. Preserve the exact schema and all required content.';
function budgetHint(plan) {
    if (!plan.reasoningTokens)
        return 'Use the full available budget for the requested answer. Omit explanations outside the schema.';
    return (
        'Prioritize the final answer. Keep internal deliberation within ' +
        plan.reasoningTokens +
        ' tokens and leave room for a complete result. Never include internal analysis.'
    );
}
const reviewStandard =
    'Report only a reproducible behavioral contradiction. Trace a reachable input or action, the expected behavior supported by the supplied contract, and the actual failure. Check guards, defaults, alternative paths and callers before deciding. Omit speculative edge cases, style preferences, missing optional enhancements and assumptions about unavailable APIs. A clean review is a valid outcome.';

// Only accepted answer text earns time. The hard end protects queued work
// and verification. No keepalive, reasoning, late chunk or retry renews it.
function progressWindow({ initialMs, remainingMs, verificationMs = 0, pending = 1, observedMs = 0 }) {
    const ceiling = Math.max(initialMs, remainingMs - verificationMs - (pending - 1) * Math.max(1, observedMs));
    let deadline = initialMs;
    return {
        get deadline() {
            return deadline;
        },
        note(elapsedMs, delta) {
            if (typeof delta !== 'string' || !delta.trim() || elapsedMs < 0 || elapsedMs >= deadline) return;
            const idle = Math.ceil(initialMs / 2);
            deadline = Math.min(ceiling, Math.max(deadline, elapsedMs + idle));
        },
    };
}
module.exports = { completionPlan, budgetHint, compactRestart, reviewStandard, progressWindow };
