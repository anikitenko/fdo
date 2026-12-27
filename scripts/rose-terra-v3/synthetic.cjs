// Installed only in offline controls. No live path receives a scripted answer.
module.exports = function installSynthetic(_, { implementation, stalled }) {
    globalThis.syntheticAnswer = (ordinal) => {
        const after = stalled
            ? 'export function add(a: number, b: number): number { return b + a; }'
            : 'export function add(a: number, b: number): number { return Number.isSafeInteger(a * 10) && Number.isSafeInteger(b * 10) ? (a * 10 + b * 10) / 10 : a + b; }';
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
            ordinal === 1 ? implementation.replace(/^export function add[^\n]+/, after) : correction;
        return JSON.stringify({ path: '/logic.ts', lines: source.split('\n') });
    };
};
