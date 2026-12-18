// Both review and dispatch expand the same closed, versioned vocabulary.
// No captured strings (including versions, IDs and names) are interpolated.
const templates = {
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
