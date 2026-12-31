// Identity only. Matching keys can reduce a count, never authorize a case,
// establish an evidence dependency or make a missing revision current.
export const attemptKey = issue => 'attempt/' + issue.id + '/' + issue.attempt;

export function observationKeys({task, issue, lineage, verifiedRepair} = {}) {
    const keys = [];
    if (task) keys.push('task/' + task);
    if (issue && verifiedRepair) keys.push(attemptKey(issue));
    if (lineage) {
        for (const id of [lineage.origin, ...(lineage.aliases || [])]) keys.push('origin/' + id);
    }
    if (verifiedRepair) keys.push(...measurementKeys(verifiedRepair.lineage, verifiedRepair.generation?.dispatch));
    return keys;
}

function measurementKeys(lineage, dispatch) {
    return ['experiment/' + lineage, ...(dispatch ? ['dispatch/' + dispatch] : [])];
}

// Union before selecting representatives. A bridge seen last can connect
// two experiments via a dispatch that neither task ID alone would reveal.
export function components(rows, keys) {
    const seen = new Map(), parents = new Map();
    function root(row) {
        const parent = parents.get(row);
        if (!parent) return row;
        const representative = root(parent);
        parents.set(row, representative);
        return representative;
    }
    for (const row of rows) {
        for (const key of keys(row)) {
            const previous = seen.get(key);
            if (previous) {
                const a = root(row), b = root(previous);
                if (a !== b) parents.set(a, b);
            } else seen.set(key, row);
        }
    }
    return root;
}

export function distinctMeasurements(rows) {
    const component = components(rows, row => [
        ...measurementKeys(row.lineage, row.dispatch),
        ...(row.component ? ['component/' + row.component] : []),
    ]);
    const seen = new Set();
    return rows.filter(row => {
        const key = component(row);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}
