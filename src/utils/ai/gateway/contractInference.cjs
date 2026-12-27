'use strict';

// Test relations on synthetic inputs. No subject names, routes, fixture IDs,
// hidden grades or learned answers enter these probes.
const idPair = ['Ab-007', 'ab-007'];
const temporal = [
    '2032-03-01T01:15:00+05:00',
    '2032-03-01T01:15:00-05:00', // same wall clock, different instant
    '2032-02-29T20:15:00Z', // same instant as the first, different local date
];
const has = (terms, ...words) => words.some((word) => terms.has(word));

// Closed projections for ordinary workspace sources. Never evaluate a
// workspace module or send string literals extracted from its implementation.
function projection(fn, allowDate) {
    const parameter = fn.params[0];
    if (
        parameter?.type !== 'Identifier' ||
        parameter.typeAnnotation?.typeAnnotation.type !== 'TSStringKeyword' ||
        fn.async ||
        fn.generator ||
        fn.body.body.length !== 1 ||
        fn.body.body[0].type !== 'ReturnStatement' ||
        fn.params.some((p) => p.type !== 'Identifier')
    )
        return;
    function compile(node, depth = 0) {
        if (!node || depth > 5) return;
        if (node.type === 'Identifier' && node.name === parameter.name) return (x) => x;
        if (node.type === 'StringLiteral' && node.value.length <= 128) return () => node.value;
        const sub = (n) => compile(n, depth + 1);
        if (node.type === 'BinaryExpression' && node.operator === '+') {
            const a = sub(node.left),
                b = sub(node.right);
            if (a && b) return (x) => a(x) + b(x);
        }
        if (node.type !== 'CallExpression' || node.callee.type !== 'MemberExpression' || node.callee.computed)
            return;
        const { object, property } = node.callee,
            args = node.arguments;
        if (
            allowDate &&
            property.name === 'toISOString' &&
            !args.length &&
            object.type === 'NewExpression' &&
            object.callee.type === 'Identifier' &&
            object.callee.name === 'Date' &&
            fn.params.every((p) => p.name !== 'Date') &&
            object.arguments.length === 1
        ) {
            const source = sub(object.arguments[0]);
            if (source) return (x) => new Date(source(x)).toISOString();
        }
        const source = sub(object);
        if (!source) return;
        if (property.name === 'slice' && args.length <= 2 && args.every((a) => a.type === 'NumericLiteral'))
            return (x) => source(x).slice(...args.map((a) => a.value));
        if (property.name === 'toLowerCase' && !args.length) return (x) => source(x).toLowerCase();
        if (property.name === 'toUpperCase' && !args.length) return (x) => source(x).toUpperCase();
    }
    const read = compile(fn.body.body[0].argument);
    if (read) return (input) => ({ returned: read(input) });
}

// Describe the fallback expression for a computed read, without reading
// the table, assuming its contents or invoking any getters.
function lookupPolicy(fn) {
    const arg = fn.params[0];
    if (arg?.type !== 'Identifier' || fn.async || fn.generator || fn.body.body.length !== 1) return;
    const statement = fn.body.body[0];
    if (statement.type !== 'ReturnStatement') return;
    const value = statement.argument;
    const fallback = value?.type === 'LogicalExpression';
    if (fallback && (value.right.type !== 'StringLiteral' || !['??', '||'].includes(value.operator))) return;
    const read = fallback ? value.left : value;
    if (
        read?.type !== 'MemberExpression' ||
        !read.computed ||
        read.object.type !== 'Identifier' ||
        read.property.type !== 'Identifier' ||
        read.property.name !== arg.name
    )
        return;
    const resolve = (input) =>
        !fallback ? input : value.operator === '??' ? (input ?? value.right.value) : input || value.right.value;
    return { preservesEmpty: resolve('') === '', suppliesMissing: resolve(undefined) !== undefined };
}

function inferContract({ request, fields, operations, links, bodies, observe }) {
    if (operations.size < 2 || operations.size > 12 || !fields.size) return;
    const terms = new Set([...fields.values(), ...operations.values()].flatMap((set) => [...set]));
    const date =
        has(request, 'date', 'dates', 'day', 'days', 'midnight', 'calendar', 'timestamp', 'utc') &&
        has(terms, 'date', 'time', 'day', 'timestamp', 'calendar', 'offset', 'utc');
    const identity =
        has(
            request,
            'identity',
            'identities',
            'key',
            'keys',
            'account',
            'identifier',
            'identifiers',
            'session',
            'principal',
        ) && has(terms, 'identity', 'identifier', 'key', 'session', 'principal', 'account', 'credentials', 'text');
    const balance =
        observe &&
        has(request, 'balance', 'balances', 'amount', 'adjustment', 'adjustments', 'refunds', 'debit') &&
        has(terms, 'signed', 'balance', 'amount', 'units');
    const replay =
        observe &&
        has(request, 'retry', 'retries', 'duplicate', 'duplicates', 'twice', 'idempotent') &&
        has(terms, 'store', 'write', 'record', 'persist', 'append');
    const lookup =
        has(request, 'empty', 'missing', 'fallback', 'default') &&
        has(terms, 'dictionary', 'missing', 'fallback', 'default');
    if (!date && !identity && !balance && !replay && !lookup) return;
    const result = {};
    if (links.length === 1) {
        const { field, operation } = links[0];
        result.dependency = {
            field,
            operation,
            basis: 'Only documented connection anchored in the request. Changing either endpoint loses that connection. Check explicit requirements first.',
        };
    }
    const readout = [];
    for (const name of [...operations.keys()].sort()) {
        const local = !observe && projection(bodies.get(name).fn, bodies.get(name).allowDate);
        const policy = lookup && lookupPolicy(bodies.get(name).fn);
        if (!observe && !local && !policy) continue;
        const read = (input, before) => (observe ? observe(name, input, before) : local?.(input));
        const facts = { operation: name, ...(policy && { lookup: policy }) };
        try {
            if (date) {
                const outputs = temporal.map((input) => read(input)?.returned);
                if (outputs.every((x) => typeof x === 'string')) {
                    facts.sameWallClockUnchanged = outputs[0] === outputs[1];
                    facts.sameInstantUnchanged = outputs[0] === outputs[2];
                    facts.representation = outputs.every((x, i) => x === temporal[i].slice(0, 10))
                        ? 'civil day'
                        : outputs.every((x, i) => x === new Date(temporal[i]).toISOString().slice(0, 10))
                          ? 'UTC day'
                          : outputs.every((x, i) => x === temporal[i])
                            ? 'full timestamp'
                            : 'other';
                }
            }
            if (identity) {
                const outputs = idPair.map((input) => read(input)?.returned);
                if (outputs.every((x) => typeof x === 'string')) {
                    facts.identity =
                        outputs[0] === outputs[1]
                            ? 'collision'
                            : outputs.every((x, i) => x === idPair[i])
                              ? 'unchanged'
                              : outputs.every((x, i) => x.endsWith(idPair[i]))
                                ? 'qualified'
                                : 'transformed';
                }
            }
            if (balance) {
                const traces = [23, -11].flatMap((opening) =>
                    [7, -7].map((delta) => ({
                        opening,
                        delta,
                        trace: read(String(delta), [String(opening), 'guard']),
                    })),
                );
                if (traces.every(({ trace }) => !trace.threw && trace.after?.length === 2)) {
                    facts.oppositeAdjustments = traces.every(
                        ({ opening, delta, trace }) => Number(trace.after[0]) - opening === delta,
                    );
                    facts.preservedOtherState = traces.every(({ trace }) => trace.after[1] === 'guard');
                }
            }
            if (replay) {
                const a = read('x', ['guard']),
                    b = read('x', [...a.after]),
                    c = read('y', [...a.after]);
                if ([a, b, c].every((t) => !t.threw && t.after)) {
                    facts.repeatStable = JSON.stringify(a.after) === JSON.stringify(b.after);
                    facts.distinctAppends = JSON.stringify(c.after) === JSON.stringify(['guard', 'x', 'y']);
                }
            }
        } catch {
            continue;
        }
        if (Object.keys(facts).length > 1) readout.push(facts);
    }
    if (readout.length < 2) return;
    const signatures = new Set(readout.map(({ operation, ...facts }) => JSON.stringify(facts)));
    if (signatures.size < 2 || new Set(readout.map((row) => Object.keys(row).join())).size !== 1) return;
    const hypotheses = [];
    if (date) {
        if (has(request, 'utc', 'instant', 'timezone', 'zone', 'time', 'timestamp'))
            hypotheses.push(
                'Distinguish an absolute instant, a UTC day and a local day. Check the requested representation.',
            );
        else
            hypotheses.push(
                'For a calendar-day requirement, changing only an offset should preserve the local day. Keeping a time component changes the representation.',
            );
    }
    if (lookup && readout.some((row) => row.lookup))
        hypotheses.push(
            'Compare an empty entry with an absent entry. Check whether the fallback preserves an explicit empty value and handles absence separately.',
        );
    if (identity)
        hypotheses.push(
            'Vary the input identity while holding the operation fixed. A qualified identifier retains a prefix. Neither a prefix nor pass-through proves authorization.',
        );
    if (balance)
        hypotheses.push(
            'If changes accumulate, reversing the sign must reverse the effect on a nonzero opening state.',
        );
    if (replay)
        hypotheses.push(
            'If repeated events are idempotent, a duplicate must leave state unchanged while distinct events remain distinguishable.',
        );
    return { ...result, hypotheses, observations: readout };
}
module.exports = { inferContract };
