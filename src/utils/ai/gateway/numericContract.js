import { evaluateReturn, showInput, showNumber } from './assertionReplay';

// Compare arithmetic over the displayed decimals with native operations.
// No candidate syntax, test names or provider text participates in inference.
function decimal(a, b, subtract) {
    if (subtract) b = -b;
    const parts = (n) => {
        const [digits, power] = n.toExponential().split('e');
        return [BigInt(digits.replace('.', '')), Number(power) - (digits.split('.')[1]?.length || 0)];
    };
    const [x, i] = parts(a),
        [y, j] = parts(b);
    const p = Math.min(i, j);
    const sum = x * 10n ** BigInt(i - p) + y * 10n ** BigInt(j - p);
    return sum === 0n ? (Object.is(a, -0) && Object.is(b, -0) ? -0 : 0) : Number(sum + 'e' + p);
}

const hypotheses = {
    sum: (a, b) => a + b,
    difference: (a, b) => a - b,
    product: (a, b) => a * b,
    minimum: Math.min,
    maximum: Math.max,
    'decimal sum': (a, b) => decimal(a, b, false),
    'decimal difference': (a, b) => decimal(a, b, true),
};

// Fit only public, replayed assertions. Challenge the implementation by
// changing a single argument outside the fitting set. A prediction is never
// a test expectation, a verification gate, or a reason to start a request.
export function numericContract(fn, examples, invariants) {
    const failed = examples.filter((row) => row.verified);
    if (!failed.length || failed.length !== examples.length || fn?.params.length !== 2) return;
    let steps = 4096;
    const step = () => {
        if (--steps < 0) throw Error('limit');
    };
    try {
        const seen = new Map();
        const rows = [
            ...failed,
            ...invariants.map(([input, expected]) => ({ input, expected, actual: expected })),
        ];
        for (const { input, expected, actual } of rows) {
            const args = JSON.parse(input);
            if (
                !Array.isArray(args) ||
                args.length !== 2 ||
                !args.every(Number.isFinite) ||
                showInput(args) !== input ||
                showNumber(Number(expected)) !== expected ||
                showNumber(evaluateReturn(fn, args, step)) !== actual
            )
                return;
            if (seen.has(input) && seen.get(input).expected !== expected) return;
            seen.set(input, { args, expected });
        }
        const samples = [...seen.values()];
        if (samples.length < 3 || [0, 1].some((i) => new Set(samples.map((s) => s.args[i])).size < 2)) return;
        const laws = Object.entries(hypotheses).filter(([, calculate]) =>
            samples.every(({ args, expected }) => Object.is(calculate(...args), Number(expected))),
        );
        if (!laws.length) return;
        const compatible = laws.map(([name]) => name);
        let checked = 0;
        const visited = new Set(seen.keys());
        for (const row of failed) {
            const { args } = seen.get(row.input);
            for (const index of [0, 1]) {
                for (const changed of [-args[index], 0, args[index] * 2, args[index] * 4]) {
                    if (!Number.isFinite(changed)) continue;
                    const next = [...args];
                    next[index] = changed;
                    const input = showInput(next);
                    if (visited.has(input)) continue;
                    visited.add(input);
                    const values = laws.map(([, calculate]) => calculate(...next));
                    const prediction = values[0];
                    if (!Number.isFinite(prediction) || !values.every((n) => Object.is(n, prediction))) continue;
                    const observed = evaluateReturn(fn, next, step);
                    checked++;
                    if (!Object.is(observed, prediction))
                        return {
                            compatible,
                            samples: samples.length,
                            checked,
                            contrast: {
                                from: row.input,
                                input,
                                predicted: showNumber(prediction),
                                observed: showNumber(observed),
                            },
                        };
                }
            }
        }
        if (checked) return { compatible, samples: samples.length, checked };
    } catch {
        /* Unsupported syntax, limits or incomplete data. Abstain. */
    }
}
