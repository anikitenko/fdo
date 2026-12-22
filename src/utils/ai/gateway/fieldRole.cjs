'use strict';

// Only compare the role with public declaration semantics. Opaque wire names,
// positions and the observed (possibly broken) binding are never votes.
const noise = new Set(
    'use using the and for from with this that into field input output data event value string boolean object record'.split(
        ' ',
    ),
);
const canonical = new Map([
    ['identifier', 'id'],
    ['uuid', 'id'],
    ['guid', 'id'],
    ['timestamp', 'time'],
    ['datetime', 'time'],
    ['quantity', 'qty'],
    ['description', 'desc'],
    ['address', 'addr'],
    ['configuration', 'config'],
]);
function terms(text) {
    const words =
        text
            .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
            .toLowerCase()
            .match(/[a-z0-9]+/g) || [];
    return new Set(words.filter((w) => w.length > 1 && !noise.has(w)).map((w) => canonical.get(w) || w));
}

function inferFieldRole(role, fields, callers = []) {
    if (typeof role !== 'string' || !role.trim() || fields.length < 2 || fields.length > 32) return;
    const names = new Set(),
        entries = [];
    for (const { name, description } of fields) {
        if (!/^[a-zA-Z_$][\w$]{0,63}$/.test(name) || names.has(name) || typeof description !== 'string') return;
        names.add(name);
        entries.push([name, terms(description)]);
    }
    if (callers.some((name) => !names.has(name))) return;
    const votes = new Set(callers);
    const requested = terms(role);
    if (
        [...requested].some((w) =>
            ['avoid', 'never', 'except', 'not', 'without', 'instead', 'exclude', 'ignore'].includes(w),
        )
    )
        return { status: 'ambiguous' };
    // Require agreement on all distinguishing terms. A shared type/qualifier
    // alone cannot resolve two similarly named entities.
    const constraints = [...requested]
        .map((word) => entries.filter(([, tokens]) => tokens.has(word)))
        .filter((group) => group.length && group.length < entries.length);
    const possible = entries.filter((entry) => constraints.every((group) => group.includes(entry)));
    if (!possible.length || votes.size > 1 || (votes.size && !possible.some(([name]) => votes.has(name))))
        return { status: 'conflict' };
    if (!votes.size && possible.length !== 1) return { status: 'ambiguous' };
    const field = votes.size ? [...votes][0] : possible[0][0];
    return {
        status: 'suggested',
        field,
        basis: votes.size ? (constraints.length ? 'caller and declaration' : 'caller') : 'declaration',
    };
}

// Trusted test adapters only. Observe return values AND subsequent state.
// Repeat each perturbation from a fresh baseline. Abstain on unstable or
// coupled observations. These measurements establish influence, not intent.
function traceField(names, replay) {
    if (names.length < 2 || names.length > 32 || new Set(names).size !== names.length) return;
    try {
        const trace = (key, changed) => {
            const read = () => {
                const result = replay(
                    Object.fromEntries(names.map((name) => [name, name === changed ? 'different 7+' : key])),
                );
                if (
                    !Array.isArray(result) ||
                    !result.length ||
                    result.some((t) => !t || t.threw || !Array.isArray(t.after) || !Object.hasOwn(t, 'returned'))
                )
                    return;
                return JSON.stringify(result);
            };
            const first = read();
            if (!first || first !== read()) throw Error('Incomplete observation');
            return first;
        };
        const affected = new Set();
        for (const key of ['base A', 'base B']) {
            const before = trace(key);
            const changed = names.filter((name) => trace(key, name) !== before);
            if (changed.length !== 1) return;
            affected.add(changed[0]);
        }
        if (affected.size === 1) return [...affected][0];
    } catch {
        /* Missing evidence is not a failed test. */
    }
}
module.exports = { inferFieldRole, traceField };
