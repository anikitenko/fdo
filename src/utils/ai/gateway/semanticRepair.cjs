'use strict';

// Closed vocabulary shared by the host and the transfer harness. Never use a
// provider explanation, test label, exception text or private value as advice.
const guidance = {
    'output contract':
        'Trace the chosen input through the transformation to its returned value. Compare alternative sources and transformations independently. A failed combination does not prove either choice wrong on its own.',
    'state invariant':
        'Trace state before and after each call, including repeated inputs. Preserve unrelated entries and check both the identity used for updates and their order.',
    'runtime exception':
        'Check input preconditions and the first operation that can throw. Preserve valid behavior instead of swallowing exceptions or substituting a constant.',
    regression:
        'Reconcile the newly failing control with the earlier failing requirement. Find the first step where their behavior must differ. Preserve the working path for both.',
    collision:
        'Distinct inputs produced the same value but require different results. Trace where information is lost before that output. Preserve the distinguishing input through that step.',
    repeat: 'The same public input still produced the same wrong output. Replace the responsible transformation rather than changing names or formatting.',
    'signed zero':
        'Check the sign of zero at each conversion and return boundary. Strict equality here distinguishes the two zeros.',
    sign: 'The magnitude matches but the sign is reversed. Trace where the sign is removed and where it should be restored.',
    precision:
        'The outputs differ by a floating-point rounding step. Check the representation before the first lossy operation and avoid a second rounding during reconstruction.',
};

function semanticAdvice(kind) {
    return Object.hasOwn(guidance, kind) ? guidance[kind] : '';
}

const numeric = (value) =>
    typeof value === 'string' &&
    value.length <= 32 &&
    /^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value) &&
    Number.isFinite(Number(value));

function failureKind(expected, actual) {
    const a = Number(expected),
        b = Number(actual);
    if (a === 0 && b === 0 && !Object.is(a, b)) return 'signed zero';
    if (a !== 0 && a === -b) return 'sign';
    if (a !== b && Math.abs(a - b) <= Number.EPSILON * Math.max(Math.abs(a), Math.abs(b))) return 'precision';
    return 'output contract';
}

// One trace per active repair. The only remembered values are approved
// numeric assertion witnesses. No source or values are written to history.
// Matching the check as well as its input matters for loops with many cases.
function semanticTrace() {
    let owner;
    const previous = new Map();
    return (focus, observations) => {
        const target = JSON.stringify([focus?.path, focus?.symbol]);
        if (target !== owner) previous.clear();
        owner = target;
        if (!focus?.symbol || !focus.path || focus.controlsOnly) return;
        const outcomes = new Map(
            observations.filter((row) => row.origin === 'runner').map((row) => [row.check, row.outcome]),
        );
        const current = [];
        for (const item of focus.examples || []) {
            const input = item.verified ? item.input : item.literal;
            if (
                !item.check ||
                outcomes.get(item.check) !== 'failed' ||
                typeof input !== 'string' ||
                !/^\[[\d.eE+,\[\]-]{1,382}\]$/.test(input) ||
                !numeric(item.expected) ||
                !numeric(item.actual)
            )
                continue;
            current.push({
                check: item.check,
                input,
                expected: item.expected,
                actual: item.actual,
                lost: item.change === 'lost',
            });
        }
        const preserved = [];
        for (const [check, prior] of previous) {
            if (outcomes.get(check) === 'passed') {
                preserved.push({ input: prior.input, expected: prior.expected });
                prior.actual = undefined;
            }
            if (!outcomes.has(check)) previous.delete(check);
        }
        // Contradictory witnesses cannot safely describe one deterministic function.
        const expected = new Map();
        for (const row of [...current, ...preserved]) {
            if (expected.has(row.input) && expected.get(row.input) !== row.expected) {
                previous.clear();
                return;
            }
            expected.set(row.input, row.expected);
        }
        const cases = current.map(({ check, input, expected, actual, lost }) => {
            const old = previous.get(check);
            const repeated = old?.input === input && old.expected === expected && old.actual === actual;
            const collision = current.find(
                (row) => row.input !== input && row.actual === actual && row.expected !== expected,
            );
            const kind = collision
                ? 'collision'
                : repeated
                  ? 'repeat'
                  : lost
                    ? 'regression'
                    : failureKind(expected, actual);
            previous.set(check, { input, expected, actual });
            return {
                input,
                expected,
                actual,
                kind,
                lost,
                repeated,
                ...(collision && { contrast: collision.input }),
            };
        });
        if (!cases.length) return;
        cases.sort((a, b) => Number(b.lost) - Number(a.lost) || Number(b.repeated) - Number(a.repeated));
        const primary = cases[0];
        return { primary, preserved, advice: semanticAdvice(primary.kind) };
    };
}
module.exports = { semanticTrace, semanticAdvice };
