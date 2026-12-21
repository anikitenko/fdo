// Interpret a closed subset of numeric expressions in fresh local maps.
// No eval, module loading, getters, ambient identifiers or workspace callbacks.
// An unsupported operation ends reduction. Only measured strict comparisons
// with an independent expectation in the original test are eligible.
const refuse = reason => { throw new Error(reason); };
const unsafe = () => refuse('unsupported');
const scalar = n => typeof n === 'number' && Number.isFinite(n) ? n : unsafe();
export const showNumber = n => Object.is(n,-0) ? '-0' : String(scalar(n));
export const showInput = n => Array.isArray(n) ? '[' + n.map(showInput).join(',') + ']' : showNumber(n);
const binary = {
    '+':(a,b)=>a+b, '-':(a,b)=>a-b, '*':(a,b)=>a*b, '/':(a,b)=>a/b, '%':(a,b)=>a%b,
    '<':(a,b)=>a<b, '>':(a,b)=>a>b, '<=':(a,b)=>a<=b, '>=':(a,b)=>a>=b,
    '===':(a,b)=>a===b, '!==':(a,b)=>a!==b,
};

function value(node, env, step, depth=0) {
    step();
    if (depth > 24 || !node) unsafe();
    const read = n => value(n,env,step,depth+1);
    switch (node.type) {
        case 'NumericLiteral': return scalar(node.value);
        case 'Identifier': return env.has(node.name) ? env.get(node.name) : unsafe();
        case 'ArrayExpression':
            if (node.elements.length > 128) unsafe();
            return node.elements.map(element => {
                const item = read(element);
                // Never expand recursively aliased nested arrays.
                if (Array.isArray(item)) {
                    if (item.some(n=>typeof n!=='number')) unsafe();
                    for (const ignored of item) step();
                } else scalar(item);
                return item;
            });
        case 'UnaryExpression':
            if (node.operator !== '-' && node.operator !== '+') unsafe();
            return (node.operator === '-' ? -1 : 1) * scalar(read(node.argument));
        case 'BinaryExpression': {
            if (!Object.hasOwn(binary,node.operator)) unsafe();
            const result = binary[node.operator](scalar(read(node.left)),scalar(read(node.right)));
            return typeof result === 'boolean' ? result : scalar(result);
        }
        case 'MemberExpression': {
            const array = read(node.object);
            if (!Array.isArray(array)) unsafe();
            if (!node.computed && node.property.name === 'length') return array.length;
            if (!node.computed || node.property.type !== 'NumericLiteral') unsafe();
            return scalar(array[node.property.value]);
        }
        case 'CallExpression': {
            const {callee, arguments:args} = node;
            if (callee.type !== 'MemberExpression' || callee.computed || callee.property.name !== 'filter' ||
                args.length !== 1 || args[0].type !== 'ArrowFunctionExpression' || args[0].async ||
                args[0].params.length !== 1 || args[0].params[0].type !== 'Identifier') unsafe();
            const array = read(callee.object);
            if (!Array.isArray(array)) unsafe();
            return array.filter(item => {
                const local = new Map(env).set(args[0].params[0].name, scalar(item));
                const keep = value(args[0].body,local,step,depth+1);
                return typeof keep === 'boolean' ? keep : unsafe();
            });
        }
        default: return unsafe();
    }
}

const statements = node => node.type === 'BlockStatement' ? node.body : [node];
const measure = values => Buffer.byteLength(showInput(values));

// A table can be sliced down to a single already-observed case. For a
// collection operand, shrink only when the oracle consumes that same input.
export function replayAssertion({body, implementation, calls, pair, maxSteps=12000, maxChecks=256,
    maxMs=40, now=()=>performance.now()}) {
    const deadline = now() + maxMs;
    const step = () => {
        if (--maxSteps < 0 || now() >= deadline) refuse('limit');
    };
    const compute = args => {
        step();
        if (--maxChecks < 0) refuse('limit');
        const fn = implementation;
        if (fn.async || fn.generator || fn.params.length !== args.length || fn.body?.body.length !== 1 ||
            fn.body.body[0].type !== 'ReturnStatement' || fn.params.some(p=>p.type!=='Identifier')) unsafe();
        return scalar(value(fn.body.body[0].argument, new Map(fn.params.map((p,i)=>[p.name,args[i]])), step));
    };
    let found, tableBytes=0;
    function visit(block, parent) {
        const env = new Map(parent);
        for (const stmt of statements(block)) {
            step();
            if (stmt.type === 'VariableDeclaration' && stmt.kind === 'const') {
                for (const d of stmt.declarations) {
                    if (d.id.type !== 'Identifier' || env.has(d.id.name)) unsafe();
                    env.set(d.id.name,value(d.init,env,step));
                }
            } else if (stmt.type === 'ForOfStatement' && !stmt.await && stmt.left.kind === 'const') {
                const key = stmt.left.declarations[0].id;
                const list = value(stmt.right,env,step);
                if (!Array.isArray(list) || key.type !== 'Identifier' || env.has(key.name)) unsafe();
                tableBytes = Math.max(tableBytes,measure(list));
                for (const item of list) {
                    visit(stmt.body,new Map(env).set(key.name,item));
                    if (found) return;
                }
            } else {
                const assertion = calls.find(item=>item.statement===stmt || item.statement===stmt.expression);
                if (!assertion) unsafe();
                const {call,expected} = assertion;
                const args = call.arguments.map(n=>value(n,env,step));
                const oracle = scalar(value(expected,env,step));
                const actual = compute(args);
                if (Object.is(actual,oracle)) continue;
                if (showNumber(actual)!==pair.actual.value || showNumber(oracle)!==pair.expected.value ||
                    !Object.is(actual,compute(args))) refuse('mismatch');
                found = {args,env,call,expected,actual,oracle};
                return;
            }
            if (found) return;
        }
    }
    try {
        visit(body,new Map());
        if (!found) refuse('mismatch');
        const {args,env,call,expected,actual,oracle} = found;
        const before = Math.max(tableBytes,measure(args));
        if (args.length===1 && Array.isArray(args[0]) && call.arguments[0].type==='Identifier') {
            const key = call.arguments[0].name;
            const input = expected.type==='MemberExpression' && expected.object?.callee?.object;
            if (input?.type==='Identifier' && input.name===key) {
                for (let i=args[0].length-1; i>=0; i--) {
                    const smaller = args[0].filter((_,j)=>j!==i);
                    const answer = value(expected,new Map(env).set(key,smaller),step);
                    if (Object.is(answer,oracle) && Object.is(compute([smaller]),actual)) args[0]=smaller;
                }
            }
        }
        if (!Object.is(compute(args),actual)) refuse('mismatch');
        const bytes = measure(args);
        if (bytes>384) refuse('limit');
        return {input:showInput(args), bytes, before, line:call.loc.start.line, verified:true};
    } catch (error) {
        return {reason:['limit','mismatch'].includes(error.message) ? error.message : 'unsupported'};
    }
}
