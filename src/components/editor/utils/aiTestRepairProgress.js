import {fingerprintText} from './workspaceFingerprint';

// Compare a fresh Apply run to the checked draft even after the queue has
// advanced. Never copy test titles or diagnostics into task presentation state.
export function testExecutionFingerprint(results) {
    const entries = indexTestExecutions(results);
    return entries ? fingerprintText(JSON.stringify([...entries].sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0))) : null;
}

// A complete execution has one result per identity. A newly passing case
// cannot compensate for losing an old pass or dropping a failed check.
export function compareTestExecutions(before, after) {
    if (!before?.size || !after || before.size !== after.size ||
        [...before.keys()].some(key => !after.has(key))) return 'incomparable';
    let improved = false;
    for (const [key, passed] of before) {
        if (passed && !after.get(key)) return 'regressed';
        if (!passed && after.get(key)) improved = true;
    }
    return improved ? 'improved' : 'unchanged';
}

export function indexTestExecutions(results, keyFor = row => JSON.stringify([row.file, row.name])) {
    if (!Array.isArray(results) || !results.length) return null;
    const entries = new Map();
    for (const result of results) {
        if (typeof result?.file !== 'string' || !result.file || typeof result.name !== 'string' || !result.name ||
            typeof result.passed !== 'boolean' || result.skipped || result.todo) return null;
        const key = keyFor(result);
        if (entries.has(key)) return null;
        entries.set(key, result.passed);
    }
    return entries;
}

export function hasStrictTestRepairProgress(previous, current) {
    const after = indexTestExecutions(current);
    // A fully green candidate is an improvement, but needs no further retry.
    return compareTestExecutions(indexTestExecutions(previous), after) === 'improved' &&
        [...after.values()].includes(false);
}
