import {safeBriefText} from '../../persistence/pluginIssueRedaction';

// Only host compiler diagnostics for an approved owner can select advice.
// Never derive instructions from message text, source, or a provider response.
export function typeScriptRecovery(errors, paths) {
    const owners = new Set(paths);
    let identifier = false;
    const findings = new Set();
    const advice = new Set();
    for (const diagnostic of errors) {
        // Prefer native compiler records. Keep the string adapter for saved
        // pre-observation feedback and existing generation callers.
        const error = typeof diagnostic === 'string' ? diagnostic :
            diagnostic && owners.has(diagnostic.path) && Number.isSafeInteger(diagnostic.code) &&
            Number.isSafeInteger(diagnostic.line) && Number.isSafeInteger(diagnostic.column) &&
            typeof diagnostic.message === 'string'
                ? diagnostic.path + ':' + diagnostic.line + ':' + diagnostic.column + ': TS' + diagnostic.code + ': ' + diagnostic.message
                : '';
        const match = /^(\/[^:\r\n]+):(\d+):(\d+): TS(\d+): (.+)/.exec(error);
        if (!match || !owners.has(match[1])) continue;
        const [, path, line, column, code, message] = match;
        if (/^(2304|2305|2339|2551|2552|2614|2724)$/.test(code)) identifier = true;
        const detail = safeBriefText(message).replace(/\s+/g, ' ').trim().slice(0, 200);
        findings.add(`${path}:${line}:${column}: TS${code}: ${detail}`);
        if (/['"]BigInt['"]/.test(message) && /^(2322|2345|236[235]|2469|2551)$/.test(code)) {
            advice.add('Check for boxed types. Use primitive annotations or inference, e.g. bigint for values and BigInt(...) only for conversion. Keep operands in the same numeric domain.');
        } else if (/^236[235]$/.test(code)) {
            advice.add('Check the operand types at their declarations. Narrow them before arithmetic and preserve precision when converting between numeric types.');
        } else if (/^(2322|2345|2416|2769)$/.test(code)) {
            advice.add('Compare the value at its origin with the declared target or overload. Fix the producer or call while preserving the public signature.');
        } else if (/^(2339|2551|1804[678]|253[123])$/.test(code)) {
            advice.add('Narrow the actual union or guard missing values before access. Check member names against the installed declarations.');
        } else if (/^(230[457]|2552|2614|2724)$/.test(code)) {
            advice.add('Check the symbol and import against actual exports, module paths and installed declarations.');
        }
    }
    if (!findings.size) return null;
    const guidance = [
        'Correct the TypeScript errors at their source. Keep strict checks, public APIs and tests intact. Avoid suppression comments and unsafe casts.',
        ...advice,
    ].join('\n');
    // Leave space for developer comments in the 2,000 character review field.
    const excerpt = safeBriefText([...findings].join('\n'));
    const limit = Math.min(900, 1600 - guidance.length);
    const evidence = excerpt.length > limit ? excerpt.slice(0, limit - 1) + '…' : excerpt;
    return {guidance, evidence, ...(identifier && {identifier})};
}
