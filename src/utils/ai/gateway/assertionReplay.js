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

export function evaluateReturn(fn,args,step) {
    if (fn.async || fn.generator || fn.params.length !== args.length || fn.body?.body.length !== 1 ||
        fn.body.body[0].type !== 'ReturnStatement' || fn.params.some(p=>p.type!=='Identifier')) unsafe();
    return scalar(value(fn.body.body[0].argument, new Map(fn.params.map((p,i)=>[p.name,args[i]])), step));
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
        return evaluateReturn(implementation,args,step);
    };
    let found, tableBytes=0;
    // Perturb only the binding consumed directly by both operands of the
    // approved assertion. Never infer an oracle from a constant or a sample.
    function counterexamples({call,expected,env,args,domains}) {
        const probes = [];
        const seen = new Set([showInput(args)]);
        const probe = local => {
            step();
            const values = call.arguments.map(n=>value(n,local,step));
            const input = showInput(values);
            if (seen.has(input) || Buffer.byteLength(input)>384) return;
            seen.add(input);
            const answer = scalar(value(expected,local,step));
            const result = compute(values);
            if (!Object.is(answer,result)) probes.push({input,expected:showNumber(answer),actual:showNumber(result)});
        };
        const depends = (n,key) => n.type==='Identifier' ? n.name===key :
            n.type==='BinaryExpression' ? depends(n.left,key) || depends(n.right,key) :
            n.type==='UnaryExpression' && depends(n.argument,key);
        try {
            const key = call.arguments[0]?.name;
            const filter = expected.type==='MemberExpression' && expected.object?.callee;
            if (key && args.length===1 && Array.isArray(args[0]) && args[0].every(n=>typeof n==='number') && filter?.object?.name===key &&
                filter.property.name==='filter' && expected.object.arguments[0].body.type==='BinaryExpression') {
                const predicate = expected.object.arguments[0];
                // Only a scalar predicate against a literal, with no captures.
                if (predicate.body.left.name===predicate.params[0].name && predicate.body.right.type==='NumericLiteral') {
                    for (const item of new Set(args[0])) {
                        if (probes.length>=3) break;
                        probe(new Map(env).set(key,[item]));
                    }
                }
            }
            for (const [name,min,max] of domains) {
                if (!depends(expected,name) || !call.arguments.some(n=>depends(n,name))) continue;
                for (const n of [min,max,0,env.get(name)-1,env.get(name)+1]) {
                    if (probes.length>=3) return probes;
                    if (n>=min && n<=max) probe(new Map(env).set(name,n));
                }
            }
        } catch { /* Optional probes share the replay limits. Keep the measured witness. */ }
        return probes;
    }
    function visit(block, parent, domains=[]) {
        const env = new Map(parent);
        for (const stmt of statements(block)) {
            step();
            if (stmt.type === 'VariableDeclaration' && stmt.kind === 'const') {
                for (const d of stmt.declarations) {
                    if (d.id.type !== 'Identifier' || env.has(d.id.name)) unsafe();
                    env.set(d.id.name,value(d.init,env,step));
                    // Derived locals would need recomputing for each probe.
                    domains = [];
                }
            } else if (stmt.type==='ForStatement') {
                const {init,test,update} = stmt;
                const binding = init?.declarations?.[0];
                const name = binding?.id?.name;
                if (!name || env.has(name) || init.kind!=='let' || init.declarations.length!==1 ||
                    test?.type!=='BinaryExpression' || test.left.name!==name || test.operator!=='<=' ||
                    update?.type!=='UpdateExpression' || update.argument.name!==name || update.operator!=='++') unsafe();
                const min = value(binding.init,env,step), max = value(test.right,env,step);
                if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max)) unsafe();
                const literal = n=>n.type==='NumericLiteral' || (n.type==='UnaryExpression' && n.argument.type==='NumericLiteral');
                const inner = [...(literal(binding.init) && literal(test.right) ? domains : []),[name,min,max]];
                for (let i=min; i<=max; i++) {
                    step();
                    visit(stmt.body,new Map(env).set(name,i),inner);
                    if (found) return;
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
                found = {args,env,call,expected,actual,oracle,domains};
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
        const probes = counterexamples(found);
        return {input:showInput(args), bytes, before, line:call.loc.start.line, verified:true,
            ...(probes.length && {probes})};
    } catch (error) {
        return {reason:['limit','mismatch'].includes(error.message) ? error.message : 'unsupported'};
    }
}
