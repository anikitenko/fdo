export const CODEX_JSON_EARLY_RETRY_MS = 15000;

export function shouldRetryCodexWithoutJsonEarly({
    jsonMode = false,
    retrying = false,
    generationActive = false,
    elapsedMs = 0,
    hasFirstContent = false,
    progressEventCount = 0,
    hasJsonEventStream = false,
} = {}) {
    if (!jsonMode || retrying || generationActive) return false;
    if (hasFirstContent) return false;
    if (!hasJsonEventStream) return false;
    if (progressEventCount < 2) return false;
    return elapsedMs >= CODEX_JSON_EARLY_RETRY_MS;
}

// Check only a stalled CLI launch. One reachable host or an unrelated resolver
// error is inconclusive, so leave the CLI in control in either case.
export async function codexHostsUnresolved(lookup) {
    const results = await Promise.allSettled(['chatgpt.com', 'api.openai.com'].map(host => lookup(host)));
    return results.every(result => result.status === 'rejected'
        && ['ENOTFOUND', 'EAI_AGAIN'].includes(result.reason?.code));
}

export function codexRoutingError(message) {
    if (!/workspace routing discovery failed/i.test(message)) return '';
    return 'Codex could not reach its workspace routing service. Check your connection, VPN and DNS, then retry. If this continues, check your Codex sign-in. (Workspace routing discovery failed)';
}
