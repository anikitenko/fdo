'use strict';
const { catalog } = require('./programs.cjs');

// Public deterministic examples. No test source or recorded value from a
// workspace enters these generators. An independent seed is reserved by the
// benchmark driver and never used to select a program.
function random(seed) {
    return (n) => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return Math.floor((seed / 4294967296) * n);
    };
}

// Exhaust every length of a wildcard, independent of the DP table.
function glob([head, ...rest], text) {
    if (head === undefined) return !text.length;
    if (head === '*') {
        for (let i = 0; i <= text.length; i++) if (glob(rest, text.slice(i))) return true;
        return false;
    }
    return !!text.length && (head === '?' || head === text[0]) && glob(rest, text.slice(1));
}
function history(actions) {
    let states = [0],
        at = 0;
    return actions.map(({ kind, value }) => {
        if (kind === 'undo') at = Math.max(0, at - 1);
        if (kind === 'redo') at = Math.min(at + 1, states.length - 1);
        if (kind === 'set') {
            states = states.slice(0, at + 1).concat(value);
            at++;
        }
        return states[at];
    });
}
function cache(events, capacity, ttl) {
    const records = new Map(),
        reads = [];
    events.forEach(({ op, key, value, now }, index) => {
        for (const [k, v] of records) if (now - v.written >= ttl) records.delete(k);
        if (op === 'get') {
            const hit = records.get(key);
            reads.push(hit ? hit.value : null);
            if (hit) hit.used = index;
        } else {
            records.set(key, { value, written: now, used: index });
            if (records.size > capacity) records.delete([...records].sort((a, b) => a[1].used - b[1].used)[0][0]);
        }
    });
    return reads;
}
function coverage(ranges) {
    const busy = Array(60).fill(false),
        out = [];
    for (const [a, b] of ranges) for (let i = a; i < b; i++) busy[i] = true;
    for (let i = 0; i < busy.length; i++)
        if (busy[i]) {
            const start = i;
            while (busy[i]) i++;
            out.push([start, i]);
        }
    return out;
}
// Small graphs only. Enumerate permutations in lexical order.
function firstOrder(vertices, edges, order = []) {
    if (!vertices.length) return edges.every(([a, b]) => order.indexOf(a) < order.indexOf(b)) ? order : null;
    for (const v of [...vertices].sort()) {
        const valid = firstOrder(
            vertices.filter((w) => w !== v),
            edges,
            [...order, v],
        );
        if (valid) return valid;
    }
    return null;
}
function expression(pick, depth) {
    if (!depth) {
        const key = ['a', 'b', 'c'][pick(3)],
            n = pick(7) - 3;
        return pick(2)
            ? { source: key + ' > ' + n, check: (r) => r[key] > n }
            : { source: key + ' IN (' + n + ', ' + (n + 1) + ')', check: (r) => [n, n + 1].includes(r[key]) };
    }
    const a = expression(pick, depth - 1),
        b = expression(pick, depth - 1);
    switch (pick(3)) {
        case 0:
            return { source: 'NOT (' + a.source + ')', check: (r) => !a.check(r) };
        case 1:
            return { source: '(' + a.source + ' OR ' + b.source + ')', check: (r) => a.check(r) || b.check(r) };
        default:
            return { source: '(' + a.source + ' AND ' + b.source + ')', check: (r) => a.check(r) && b.check(r) };
    }
}

function examples(domain, seed) {
    const pick = random(seed),
        rows = [];
    const add = (axis, args, expected, throws = false) => rows.push({ axis, args, expected, throws });
    const repeat = (fn, n = 32) => {
        for (let i = 0; i < n; i++) fn(i);
    };
    const list = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));
    const key = 'k' + seed;
    switch (domain) {
        case 'glob': {
            const pair = (pattern, text, axis) => add(axis, [pattern, text], glob([...pattern], [...text]));
            pair('*' + key, key, 0);
            pair('?', '🍀', 1);
            pair('', '', 0);
            const word = (alphabet) => list(pick(7), () => alphabet[pick(alphabet.length)]).join('');
            repeat(() => pair(word(['a', 'b', '?', '*', '🍀']), word(['a', 'b', '🍀']), 0), 80);
            break;
        }
        case 'history': {
            const trace = (seq, axis) => {
                const actions = seq.map((v) =>
                    typeof v === 'number' ? { kind: 'set', value: v } : { kind: v, value: 0 },
                );
                add(axis, [actions], history(actions));
            };
            trace([seed, 2, 'undo', 3, 'redo'], 0);
            trace([seed, seed, 'undo', 'redo'], 1);
            repeat(() =>
                trace(
                    list(48, () => ['undo', 'redo', pick(4), pick(4)][pick(4)]),
                    0,
                ),
            );
            break;
        }
        case 'cache': {
            const trace = (events, capacity, ttl, axis) =>
                add(axis, [events, capacity, ttl], cache(events, capacity, ttl));
            const event = (op, key, now = 0) => ({ op, key, value: pick(99), now });
            trace([event('put', key), event('get', key, 3)], 2, 3, 0);
            trace(
                [event('put', 'a'), event('put', 'b'), event('get', 'a'), event('put', 'c'), event('get', 'a')],
                2,
                4,
                1,
            );
            for (const capacity of [0, 1, 4]) {
                let now = 0;
                trace(
                    list(1000, () => event(pick(2) ? 'put' : 'get', 'k' + pick(7), (now += pick(3)))),
                    capacity,
                    capacity ? 7 : 0,
                    0,
                );
            }
            break;
        }
        case 'intervals': {
            const union = (ranges, axis) => add(axis, [ranges], coverage(ranges));
            const start = seed % 40;
            union(
                [
                    [start, start + 1],
                    [start + 1, start + 3],
                ],
                0,
            );
            union(
                [
                    [start + 1, start + 9],
                    [start + 3, start + 5],
                ],
                1,
            );
            union([], 0);
            repeat(
                () =>
                    union(
                        list(12, () => [pick(61), pick(61)]),
                        1,
                    ),
                64,
            );
            break;
        }
        case 'graph': {
            const graph = (vs, es, axis) => add(axis, [vs, es], firstOrder(vs, es));
            graph(
                ['z', key, 'b'],
                [
                    [key, 'b'],
                    [key, 'b'],
                ],
                0,
            );
            graph([key], [[key, key]], 1);
            graph(
                ['z', 'b', 'c', 'a'],
                [
                    ['a', 'b'],
                    ['b', 'c'],
                    ['c', 'b'],
                ],
                1,
            );
            repeat(() => {
                const vertices = list(pick(6) + 1, (i) => 'v' + i);
                const edges = vertices.flatMap((a) => vertices.filter(() => !pick(5)).map((b) => [a, b]));
                graph(vertices.reverse(), edges, 0);
            });
            break;
        }
        case 'filter': {
            add(0, ['a = 1 OR b = 2 AND NOT c = 3', { a: 1, b: 2, c: 3 }], true);
            for (const source of ['a = 1 @', 'a IN ()', 'NOT', '(a > 2', 'a > 2 OR', 'a = 1 b = 3', 'a = 1.2'])
                add(1, [source, { a: 1, b: seed }], null, true);
            repeat(() => {
                const expr = expression(pick, 3),
                    record = { a: pick(7) - 3, b: pick(7) - 3, c: pick(7) - 3 };
                add(0, [expr.source, record], expr.check(record));
            }, 64);
            break;
        }
        case 'wire': {
            repeat((i) => {
                const entries = [
                    ['z', String(i)],
                    ['__proto__', '🍀'],
                    ['a', '\n"'],
                    [key, String(pick(50))],
                ];
                add(
                    0,
                    [Object.fromEntries(entries)],
                    JSON.stringify(entries.sort(([a], [b]) => (a < b ? -1 : 1))),
                );
            }, 12);
            for (const payload of [
                JSON.stringify([
                    [key, '1'],
                    [key, '2'],
                ]),
                '{}',
                '[[1,"x"]]',
                '[["a",null]]',
                '[',
                '[["a","b",0]]',
            ])
                add(1, [payload], null, true);
            break;
        }
        case 'sdk':
            add(0, [' ' + key + ' ', key], key);
            add(1, [key, ' ' + key + ' '], key);
            add(0, [' ', key], null, true);
            add(1, [key, '  '], null, true);
            add(0, [key, key], key);
            add(1, [key + '-reject', key + '-reject'], key + '-reject');
            break;
        case 'scheduler':
            add(1, [1, 1, 1, 'ok'], null);
            add(0, [1, 3, 3, 'ok'], null);
            add(1, [2, 1, 4, 'failure'], null);
            for (const mode of ['before', 'during', 'backoff']) add(1, [2, 2, 1, mode], null);
            repeat(() => add(0, [1 + pick(4), 3, pick(4), 'ok'], null), 12);
            for (const row of rows) row.args.push(5 + (seed % 5));
            break;
        default:
            throw Error('Unknown synthesis contract');
    }
    return rows;
}

const schedulerCheck = `
    const [limit,retries,failures,mode,count] = args;
    const abort = new AbortController(), attempts=Array(count).fill(0), delays=[];
    let running=0, peak=0, stopped=false, outcome, settled=false;
    const clock=[];
    const sleep = signal => new Promise((resolve,reject)=>{
        const tick=()=>{signal.removeEventListener('abort',cancel);resolve();};
        const cancel=()=>{clock.splice(clock.indexOf(tick),1);reject(signal.reason);};
        signal.addEventListener('abort',cancel,{once:true});
        clock.push(tick);
    });
    const jobs=attempts.map((_,i)=>async signal=>{
        assert.ok(!stopped && !signal.aborted);
        attempts[i]++; running++; peak=Math.max(peak,running);
        try {
            await sleep(signal);
            if (i===0 && attempts[i]<=failures) throw Error('work failed');
            return i;
        } finally { running--; }
    });
    const stop=()=>{stopped=true;abort.abort(Error('cancelled'));};
    if(mode==='before') stop();
    const work=scheduleTasks(jobs,limit,retries,(ms,signal)=>{
        delays.push(ms);
        const timer=sleep(signal);
        if(mode==='backoff') stop();
        return timer;
    },abort.signal);
    work.then(value=>{outcome=value;settled=true;},err=>{outcome=err.message;settled=true;});
    if(mode==='during') stop();
    // Drain the promise queue between virtual ticks, with no wall-clock sleeps.
    for(let n=0;n<=jobs.length*(2*retries+1)+1 && !settled;n++) {
        await new Promise(resolve=>setImmediate(resolve));
        if(clock.length) clock.shift()();
    }
    assert.ok(settled);
    assert.equal(clock.length,0);
    assert.equal(running,0);
    assert.ok(peak<=limit);
    assert.ok(attempts.every(x=>x<=retries+1));
    if(mode==='ok' || mode==='failure'){
        assert.deepEqual(delays,Array.from({length:Math.min(retries,failures)},(_,i)=>2**i));
        assert.equal(attempts[0],Math.min(retries,failures)+1);
        assert.deepEqual(outcome,mode==='ok'?attempts.map((_,i)=>i):'work failed');
    } else {
        assert.equal(outcome,'cancelled');
        if(mode==='before') assert.equal(peak,0);
    }`;

function checker(domain, names) {
    switch (domain) {
        case 'graph':
            return `
    const {order,cycle}=dependencyOrder(...args);
    if(expected!==null) {
        assert.deepEqual(order,expected);assert.deepEqual(cycle,[]);
    } else {
        assert.deepEqual(order,[]);
        assert.ok(cycle.length>1 && cycle[0]===cycle.at(-1));
        assert.equal(new Set(cycle.slice(1)).size,cycle.length-1);
        for(let i=1;i<cycle.length;i++) assert.ok(args[1].some(([a,b])=>a===cycle[i-1] && b===cycle[i]));
    }`;
        case 'wire':
            return `
    if(throws) assert.throws(()=>decodeEntries(args[0]));
    else {
        assert.equal(encodeEntries(args[0]),expected);
        assert.deepEqual(decodeEntries(expected),args[0]);
    }`;
        case 'sdk':
            return `
    const [bind,invoke]=args;
    const payload={value:expected};
    const reject=expected?.endsWith('-reject');
    const handler=async input=>{if(reject) throw Error('handler rejected');return input;};
    if(!bind.trim()) assert.throws(()=>bindPluginHandler(bind,handler),TypeError);
    else {
        bindPluginHandler(bind,handler);
        try {
            if(reject) assert.deepEqual(await invokePluginHandler(invoke,payload),await PluginRegistry.callHandler('plugin.'+expected,payload));
            else if(throws) await assert.rejects(invokePluginHandler(invoke,payload),TypeError);
            else {
                assert.deepEqual(await PluginRegistry.callHandler('plugin.'+expected,payload),payload);
                assert.deepEqual(await invokePluginHandler(invoke,payload),payload);
            }
        } finally { PluginRegistry.clearHandler('plugin.'+bind.trim()); }
    }`;
        case 'scheduler':
            return schedulerCheck;
        default:
            return `
    if(throws) assert.throws(()=>${names[0]}(...args),SyntaxError);
    else assert.deepEqual(${names[0]}(...args),expected);`;
    }
}

function suite(domain, seed, exclude = []) {
    const seen = new Set(exclude.map((row) => JSON.stringify(row.args)));
    const cases = examples(domain, seed).filter((row) => {
        const id = JSON.stringify(row.args);
        if (seen.has(id)) return false;
        seen.add(id);
        return true;
    });
    return corpusFor(domain, cases);
}

function corpusFor(domain, cases) {
    const names = catalog[domain].build(0, 0).map((row) => row.name);
    const test = `import {test} from 'node:test';
import assert from 'node:assert/strict';
${domain === 'sdk' ? "import {PluginRegistry} from '@anikitenko/fdo-sdk';" : ''}
${names.map((name) => 'import {' + name + "} from './" + name + "';").join('\n')}
const rows=JSON.parse(${JSON.stringify(JSON.stringify(cases))});
rows.forEach(({args,expected,throws},i)=>test('probe-'+i,async()=>{
    const before=JSON.stringify(args);
    ${checker(domain, names)}
    assert.equal(JSON.stringify(args),before);
}));`;
    return { cases, test };
}

module.exports = { suite, corpusFor };
