'use strict';
// Allocate one call inside a task's active time pool. Protect measured work
// still owed to other calls and verification. With sparse latency evidence,
// interpolate between the cold estimate and a fair share of spare time.
function transportDeadline({
    remainingMs,
    verificationMs = 0,
    pending = 1,
    observedMs = 0,
    outputTokens,
    baseMs = 90000,
}) {
    if (
        ![remainingMs, verificationMs, observedMs, outputTokens, baseMs, pending].every(
            (n) => Number.isSafeInteger(n) && n >= 0,
        ) ||
        !pending ||
        !baseMs
    )
        return 0;
    const pool = remainingMs - verificationMs;
    const ceiling = pool - (pending - 1) * Math.max(1, observedMs);
    if (ceiling < 1) return 0;
    const estimate = Math.max(baseMs, observedMs);
    const weight = outputTokens / (outputTokens + 8192);
    const share = Math.max(estimate, pool / pending);
    const target = estimate * (share / estimate) ** weight;
    return Math.floor(Math.min(target, ceiling, baseMs * 3, 2147483647));
}
module.exports = { transportDeadline };
