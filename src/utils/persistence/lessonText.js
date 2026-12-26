// Both review and dispatch expand the same closed, versioned vocabulary.
// No captured strings (including versions, IDs and names) are interpolated.
const templates = {
    decimal: [
        'Decimal precision. Preserve displayed digits and align integer units before conversion.',
        'Keep signs and exponents separate from digits. Convert once at the output boundary.',
        'Applies only to matching decimal contracts. Native floating point semantics may differ.',
        'Check cancellation, signed zero, mixed scales and magnitude limits.',
    ],
    normalization: [
        'String normalization. Trim outer whitespace before case normalization.',
        'Preserve internal spacing and use the case convention required by the contract.',
        'Applies only to matching text contracts. Exclude locale-sensitive and case-sensitive identities.',
        'Check empty input, mixed case and repeated internal spaces.',
    ],
    retry: [
        'Transient read failures. Limit retries to three total attempts.',
        'Back off exponentially, honor longer server delays within budget, stop on cancellation and preserve the last error.',
        'Read retry v1 requires an idempotent GET with explicit retry ownership. Exclude writes, SDK retries, invalid input and permission failures.',
        'Check throttling, exhaustion and cancellation during backoff.',
    ],
    coalescing: [
        'Duplicate in-flight reads. Share only equivalent work within one read client.',
        'Separate tenant, account, region, time window and canonical filters. Evict on settlement and cancel each caller independently.',
        'Read sharing v1 requires immutable GET results and in-flight freshness. Exclude writes and uncertain identity or ownership.',
        'Check concurrency, window isolation, rejection recovery and cancellation.',
    ],
    pagination: [
        'Empty intermediate page. Follow the continuation token, even with no items.',
        'Keep item order, reject repeated tokens and respect cancellation before and after each fetch.',
        'Token list v1 with optional string continuation and abort signal. Excludes offset and empty-page termination.',
        'Check empty pages, cycles, cancellation and final item order.',
    ],
    timer: [
        'Forbidden browser timer member. Use the unshadowed global cancellation function.',
        'Preserve arguments, call order, duplicate and zero handles.',
        'Global timer v1. Excludes shadowed bindings and changed ownership.',
        'Check active group isolation, cleanup and registry findings.',
    ],
};
export function lessonDetails(kind) {
    const [pattern,invariants,conditions,checks]=templates[kind];
    return {technique:pattern.slice(pattern.indexOf('. ')+2),invariants,conditions,checks};
}

export function lessonText(kind, detailed) {
    const [pattern, invariants, conditions, checks] = templates[kind];
    return ['Historical evidence v1. Unverified here.', pattern, conditions, invariants, checks,
        'Same SDK and host policy required. Recheck types and tests locally.',
        detailed && 'Past checks covered one applied change. No runtime or deployment guarantee.'].filter(Boolean).join(' ');
}

export function stripLessons(text) {
    for (const kind of Object.keys(templates)) {
        for (const detailed of [true, false]) text = text.replaceAll(lessonText(kind, detailed), '[library reference withheld]');
    }
    return text;
}
