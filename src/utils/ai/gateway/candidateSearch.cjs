'use strict';

// The caller owns validation and its cancellation boundary. Never dispatch a
// model, apply a change, or consult independent cases inside this loop.
function comparable(reference, checks) {
    return (
        Array.isArray(reference) &&
        reference.length > 0 &&
        reference.length === checks?.length &&
        new Set(reference.map(([id]) => id)).size === reference.length &&
        reference.every(
            ([id, pass], i) =>
                typeof pass === 'boolean' && checks[i]?.[0] === id && typeof checks[i]?.[1] === 'boolean',
        )
    );
}

async function searchCandidates({ alternatives, limit, evaluate, admit = () => true, draft, retained }) {
    const seen = new Set();
    let best,
        gained = 0,
        evaluated = 0;
    const observations = [];
    if (!Number.isSafeInteger(limit) || limit < 1 || (draft && !comparable(draft, retained))) {
        return { evaluated, gained, observations };
    }
    for (const alternative of alternatives) {
        if (evaluated >= limit) break;
        if (seen.has(alternative.id)) continue;
        seen.add(alternative.id);
        if (!(await admit())) break;
        const result = await evaluate(alternative);
        evaluated++;
        if (!result) continue;
        // With no public oracle we can supply contrasts, never pick a winner.
        if (!draft) {
            observations.push(result);
            continue;
        }
        const checks = result.checks;
        if (!comparable(draft, checks)) continue;
        // Require a strict improvement over BOTH the draft and checkpoint.
        if (checks.some(([, ok], i) => !ok && (draft[i][1] || retained[i][1]))) continue;
        const fixes = checks.filter(([, ok], i) => ok && !draft[i][1]).length;
        if (fixes <= gained || !checks.some(([, ok], i) => ok && !retained[i][1])) continue;
        best = result;
        gained = fixes;
        if (checks.every(([, ok]) => ok)) break;
    }
    return { best, evaluated, gained, observations };
}
module.exports = { searchCandidates };
