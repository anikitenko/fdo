import {semanticAdvice} from './semanticRepair.cjs';

// Feedback from the previous *local* check only. Never interpolate provider
// text, hidden assertions or a historical diagnostic into a retry.
const findings = {
    scope: 'The candidate did not stay within the requested file list.',
    format: 'The candidate did not contain complete parseable workspace file sections.',
    registry: 'The local publishing check still failed. Recheck source restrictions and required features.',
    behavior: 'The candidate compiled but failed local behavior checks. Recheck the requested invariants.',
    unchanged: 'The reported source diagnostics remain and no dependency contract changed.',
};

export function repairRetry({outcomes, remainingCalls, maxAttempts = 2}) {
    const latest = outcomes.at(-1);
    if (!latest || !(remainingCalls > 0) || outcomes.length >= maxAttempts || outcomes.slice(0, -1).includes(latest))
        return;
    const issue = /^types(?:-\d{1,5}){1,4}$/.test(latest)
        ? 'The compiler still reports ' +
          latest
              .slice(6)
              .split('-')
              .map((code) => 'TS' + code)
              .join(', ') +
          '.'
        : Object.hasOwn(findings, latest) ? findings[latest] : semanticAdvice(latest);
    if (!issue) return;
    return (
        issue +
        ' Keep the original scope and behavior. Inspect the current types and SDK declarations. Correct the cause without casts, suppressions or removing behavior.'
    );
}
