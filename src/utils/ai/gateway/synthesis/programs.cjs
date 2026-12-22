'use strict';

// Only closed grammar choices select syntax. Provider strings, examples and
// diagnostics never become source. Each part is a separately scoped export.
const part = (name, signature, body, async = false) => ({ name, signature, body: body.trim(), async });
const catalog = {
    glob: {
        goal: 'Match the entire text. ? consumes one Unicode code point, * any sequence including empty. Other characters are literal.',
        choices: [
            ['oneOrMore', 'zeroOrMore'],
            ['codeUnit', 'codePoint'],
        ],
        build: (star, unicode) => [
            part(
                'matchGlob',
                '(pattern: string, text: string): boolean',
                `
    const split = (value: string) => ${unicode ? 'Array.from(value)' : "value.split('')"};
    const chars = split(text);
    let previous = Array<boolean>(chars.length + 1).fill(false);
    previous[0] = true;
    for (const token of split(pattern)) {
        const next = Array<boolean>(chars.length + 1).fill(false);
        if (token === '*') {
            next[0] = ${star ? 'previous[0]!' : 'false'};
            for (let i = 1; i <= chars.length; i++) next[i] = next[i-1]! || previous[${star ? 'i' : 'i-1'}]!;
        } else {
            for (let i = 1; i <= chars.length; i++) next[i] = previous[i-1]! && (token === '?' || token === chars[i-1]);
        }
        previous = next;
    }
    return previous[chars.length]!;`,
            ),
        ],
    },
    history: {
        goal: 'Starting at 0, report the value after every set, undo or redo. Keep repeated values as distinct edits. A new edit after undo discards the redo branch.',
        choices: [
            ['truncate', 'preserve'],
            ['coalesce', 'record'],
        ],
        build: (branch, repeated) => [
            part(
                'undoTimeline',
                "(actions: Array<{kind: 'set' | 'undo' | 'redo', value: number}>): number[]",
                `
    const past: number[] = [], future: number[] = [];
    let current = 0;
    return actions.map(action => {
        if (action.kind === 'set'${repeated ? '' : ' && action.value !== current'}) {
            past.push(current);
            ${branch ? '' : 'future.length = 0;'}
            current = action.value;
        } else if (action.kind === 'undo' && past.length) {
            future.push(current);
            current = past.pop()!;
        } else if (action.kind === 'redo' && future.length) {
            past.push(current);
            current = future.pop()!;
        }
        return current;
    });`,
            ),
        ],
    },
    cache: {
        goal: 'Simulate a bounded LRU cache on nondecreasing integer timestamps. Return a value or null for each get. Reads update recency only. Expire at written time + TTL before eviction. Overwrites renew TTL.',
        choices: [
            ['exclusiveExpiry', 'inclusiveExpiry'],
            ['insertion', 'access'],
        ],
        build: (expiry, access) => [
            part(
                'cacheReads',
                "(events: Array<{op: 'put' | 'get', key: string, value: number, now: number}>, capacity: number, ttl: number): Array<number | null>",
                `
    const cache = new Map<string, { value: number, expires: number }>();
    const reads: Array<number | null> = [];
    for (const {op, key, value, now} of events) {
        for (const [id, entry] of cache) if (entry.expires ${expiry ? '<' : '<='} now) cache.delete(id);
        if (op === 'get') {
            const hit = cache.get(key);
            reads.push(hit?.value ?? null);
            ${access ? 'if (hit) { cache.delete(key); cache.set(key, hit); }' : ''}
        } else if (capacity > 0 && ttl > 0) {
            cache.delete(key);
            cache.set(key, {value, expires: now + ttl});
            if (cache.size > capacity) cache.delete(cache.keys().next().value!);
        }
    }
    return reads;`,
            ),
        ],
    },
    graph: {
        goal: 'Sort all declared nodes by prerequisite edges, choosing the lexically smallest ready node. Ignore duplicate edges. For any cycle return an empty order and a closed simple cycle following actual directed edges.',
        choices: [
            ['fifo', 'lexical'],
            ['closed', 'open'],
        ],
        build: (lex, open) => [
            part(
                'dependencyOrder',
                '(vertices: string[], edges: [string, string][]): {order: string[], cycle: string[]}',
                `
    const next = new Map<string, Set<string>>();
    const degree = new Map<string, number>();
    for (const v of vertices) { next.set(v,new Set()); degree.set(v,0); }
    for (const [a,b] of edges) {
        if (!next.has(a) || !degree.has(b)) throw new Error('Unknown node');
        if (next.get(a)!.has(b)) continue;
        next.get(a)!.add(b);
        degree.set(b, degree.get(b)! + 1);
    }
    const ready = [...degree.keys()].filter(v => degree.get(v) === 0);
    const order: string[] = [];
    while (ready.length) {
        ${lex ? 'ready.sort();' : ''}
        const v = ready.shift()!;
        order.push(v);
        for (const w of next.get(v)!) {
            degree.set(w, degree.get(w)! - 1);
            if (!degree.get(w)) ready.push(w);
        }
    }
    if (order.length === degree.size) return {order, cycle: []};
    const visited = new Set<string>(), active = new Map<string, number>();
    const stack: string[] = [];
    function visit(v: string): string[] | undefined {
        if (active.has(v)) return stack.slice(active.get(v)!)${open ? '' : '.concat(v)'};
        if (visited.has(v)) return;
        visited.add(v);
        active.set(v,stack.length);
        stack.push(v);
        for (const w of [...next.get(v)!].sort()) {
            const found = visit(w);
            if (found) return found;
        }
        stack.pop();
        active.delete(v);
    }
    for (const v of [...degree.keys()].sort()) {
        const cycle = visit(v);
        if (cycle) return {order: [], cycle};
    }
    throw new Error('Inconsistent dependency graph');`,
            ),
        ],
    },
    intervals: {
        goal: 'Canonical union of half-open integer minute ranges. Ignore empty or reversed intervals, combine adjacent coverage, return sorted intervals, never mutate input.',
        choices: [
            ['join', 'separate'],
            ['replaceEnd', 'maxEnd'],
        ],
        build: (touch, max) => [
            part(
                'mergeIntervals',
                '(ranges: [number, number][]): [number, number][]',
                `
    const sorted = ranges.filter(([a,b]) => a < b).sort(([a],[b]) => a-b);
    const merged: [number,number][] = [];
    for (const [start,end] of sorted) {
        const last = merged[merged.length-1];
        if (last && start ${touch ? '<' : '<='} last[1]) last[1] = ${max ? 'Math.max(last[1],end)' : 'end'};
        else merged.push([start,end]);
    }
    return merged;`,
            ),
        ],
    },
    scheduler: {
        goal: 'Run jobs with bounded parallelism and ordered results. Retries are extra attempts with injected exponential delays starting at 1. Stop scheduling on abort or exhausted retries, cancel cooperative peers, drain work and propagate the first error.',
        choices: [
            ['linear', 'exponential'],
            ['extraAttempts', 'totalAttempts'],
        ],
        build: (exp, total) => [
            part(
                'scheduleTasks',
                '(jobs: Array<(signal: AbortSignal) => Promise<number>>, limit: number, retries: number, delay: (ms: number, signal: AbortSignal) => Promise<void>, signal: AbortSignal): Promise<number[]>',
                `
    if (!Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(retries) || retries < 0) throw new RangeError('Invalid limits');
    const controller = new AbortController();
    const active = controller.signal;
    const cancel = () => controller.abort(signal.reason);
    signal.throwIfAborted();
    signal.addEventListener('abort',cancel,{once:true});
    let cursor = 0;
    const results: number[] = [];
    async function worker() {
        try {
            while (!active.aborted && cursor < jobs.length) {
                const index = cursor++;
                for (let attempt = 0; ; attempt++) {
                    active.throwIfAborted();
                    try { results[index] = await jobs[index]!(active); break; }
                    catch (error) {
                        active.throwIfAborted();
                        if (attempt ${total ? '+ 1 ' : ''}>= retries) throw error;
                        await delay(${exp ? '2 ** attempt' : 'attempt + 1'},active);
                    }
                }
            }
        } catch (error) { controller.abort(error); }
    }
    try {
        await Promise.all(Array.from({length: Math.min(limit,jobs.length)},worker));
        active.throwIfAborted();
        return results;
    } finally { signal.removeEventListener('abort',cancel); }`,
                true,
            ),
        ],
    },
    filter: {
        goal: 'Compile integer comparisons (>, =, IN with a nonempty comma list) and parentheses. NOT binds above AND above OR. Reject unknown characters, invalid syntax and trailing tokens with SyntaxError. Missing fields compare false.',
        choices: [
            ['equalPrecedence', 'andFirst'],
            ['consumeAll', 'prefix'],
        ],
        build: (andFirst, prefix) => [
            part(
                'matchesFilter',
                '(source: string, record: Record<string, number>): boolean',
                String.raw`
    const tokens = source.match(/[A-Za-z_]\w*|-?\d+|[^\s]/g) ?? [];
    let at = 0;
    const invalid = (): never => { throw new SyntaxError('Invalid filter'); };
    function take(token: string) {
        if (tokens[at] !== token) return false;
        at++;
        return true;
    }
    function integer() {
        const token = tokens[at++] ?? '';
        if (!/^-?\d+$/.test(token) || !Number.isSafeInteger(Number(token))) invalid();
        return Number(token);
    }
    type Predicate = () => boolean;
    function atom(): Predicate {
        if (take('NOT')) { const operand = atom(); return () => !operand(); }
        if (take('(')) { const nested = expression(0); if (!take(')')) invalid(); return nested; }
        const key = tokens[at++] ?? '';
        if (!/^[A-Za-z_]\w*$/.test(key) || ['AND','OR','IN'].includes(key)) invalid();
        const value = Object.prototype.hasOwnProperty.call(record,key) ? record[key] : undefined;
        if (take('IN')) {
            if (!take('(')) invalid();
            const choices = [integer()];
            while (take(',')) choices.push(integer());
            if (!take(')')) invalid();
            return () => value !== undefined && choices.includes(value);
        }
        const op = tokens[at++];
        if (op !== '>' && op !== '=') invalid();
        const n = integer();
        return () => value !== undefined && (op === '>' ? value > n : value === n);
    }
    function expression(min: number): Predicate {
        let left = atom();
        while (at < tokens.length) {
            const op = tokens[at];
            const priority = op === 'AND' ? ${andFirst ? 2 : 1} : op === 'OR' ? 1 : 0;
            if (priority <= min) break;
            at++;
            const a = left, b = expression(priority);
            left = op === 'AND' ? () => a() && b() : () => a() || b();
        }
        return left;
    }
    const predicate = expression(0);
    ${prefix ? '' : 'if (at !== tokens.length) invalid();'}
    return predicate();`,
            ),
        ],
    },
    wire: {
        goal: 'Serialize own string entries to JSON pairs sorted lexically by key. Deserialize string pairs, rejecting duplicate keys, non-string values and invalid payloads. Preserve Unicode and literal prototype keys.',
        choices: [
            ['lexical', 'insertion'],
            ['lastWins', 'rejectDuplicate'],
        ],
        build: (insertion, reject) => [
            part(
                'encodeEntries',
                '(entries: Record<string, string>): string',
                `
    return JSON.stringify(Object.keys(entries)${insertion ? '' : '.sort()'}.map(key => [key,entries[key]]));`,
            ),
            part(
                'decodeEntries',
                '(payload: string): Record<string, string>',
                `
    const rows: unknown = JSON.parse(payload);
    if (!Array.isArray(rows)) throw new TypeError('Expected pairs');
    const entries = new Map<string,string>();
    for (const row of rows) {
        if (!Array.isArray(row) || row.length !== 2 || typeof row[0] !== 'string' || typeof row[1] !== 'string'${reject ? ' || entries.has(row[0])' : ''}) throw new TypeError('Invalid pair');
        entries.set(row[0], row[1]);
    }
    return Object.fromEntries(entries);`,
            ),
        ],
    },
    sdk: {
        goal: 'Use the installed FDO PluginRegistry to bind and invoke a handler on the same plugin.<trimmed name> channel. Pass the payload unchanged and preserve the SDK result on handler failure. Reject blank names.',
        choices: [
            ['rawBinding', 'trimBinding'],
            ['trimInvocation', 'rawInvocation'],
        ],
        build: (trimBind, rawCall) => [
            part(
                'bindPluginHandler',
                '(name: string, handler: (payload: unknown) => Promise<unknown>): void',
                `
    if (!name.trim()) throw new TypeError('Empty handler name');
    PluginRegistry.registerHandler('plugin.' + name${trimBind ? '.trim()' : ''}, handler);`,
            ),
            part(
                'invokePluginHandler',
                '(name: string, payload: unknown): Promise<unknown>',
                `
    if (!name.trim()) throw new TypeError('Empty handler name');
    return PluginRegistry.callHandler('plugin.' + name${rawCall ? '' : '.trim()'},payload);`,
                true,
            ),
        ],
    },
};

function modules(domain, bits) {
    if (!Object.hasOwn(catalog, domain) || bits?.length !== 2 || ![...bits].every((bit) => bit === 0 || bit === 1))
        throw Error('Unsupported plan');
    return Object.fromEntries(
        catalog[domain]
            .build(...bits)
            .map(({ name, signature, body, async }) => [
                '/' + name + '.ts',
                (domain === 'sdk' ? "import {PluginRegistry} from '@anikitenko/fdo-sdk';\n" : '') +
                    'export ' +
                    (async ? 'async ' : '') +
                    'function ' +
                    name +
                    signature +
                    ' {\n    ' +
                    body +
                    '\n}\n',
            ]),
    );
}
module.exports = { catalog, modules };
