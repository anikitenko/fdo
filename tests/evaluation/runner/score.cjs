// Benchmark-only dependencies. Do not resolve candidate imports against the host.
const ts = require('typescript');
const {getQuickJS} = require('quickjs-emscripten');
const path = require('node:path');
const options = {
    strict: true,
    skipLibCheck: true,
    types: [],
    lib: ['lib.es2022.d.ts'],
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.CommonJS,
    moduleResolution: ts.ModuleResolutionKind.Node10,
};
const lib = path.dirname(ts.getDefaultLibFilePath(options));
const cache = new Map();
function compile(files) {
    const sources = new Map(files.filter((f) => f.path.endsWith('.ts')).map((f) => [f.path, f.content]));
    sources.set(
        '/host.d.ts',
        `declare function clearTimeout(id:number):void;
        declare module '@anikitenko/fdo-sdk' { export function defineRenderOnLoadActions<T extends {setup:()=>void}>(arg:T):T; }`,
    );
    const host = ts.createCompilerHost(options);
    const isLib = (p) => path.dirname(p) === lib && /^lib[.a-z0-9-]+\.d\.ts$/.test(path.basename(p));
    const output = {};
    Object.assign(host, {
        getCurrentDirectory: () => '/',
        directoryExists: (p) => p === '/' || p === lib || p === '/src' || p === '/src/groups',
        realpath: (p) => p,
        getDirectories: () => [],
        fileExists: (p) => sources.has(p) || (isLib(p) && ts.sys.fileExists(p)),
        readFile: (p) => sources.get(p) ?? (isLib(p) ? ts.sys.readFile(p) : undefined),
        getSourceFile(p, version) {
            if (cache.has(p)) return cache.get(p);
            const content = host.readFile(p);
            if (content == null) return;
            const src = ts.createSourceFile(p, content, version);
            if (isLib(p)) cache.set(p, src);
            return src;
        },
        writeFile(p, content) {
            output[p.replace(/\.js$/, '')] = content;
        },
    });
    const program = ts.createProgram([...sources.keys()], options, host);
    const errors = ts.getPreEmitDiagnostics(program);
    if (errors.length) return {errors: [...new Set(errors.map((e) => e.code))].sort()};
    program.emit();
    return {output};
}

// No node bindings, FS, network, clocks from the host API or code evaluation in
// the application. Each submission runs in its own bounded WebAssembly heap.
const checks = {
    metadata: "if(await load('/meta').put('owner','Ada')!=='record'||!equal(trace,[['owner','Ada']]))return false;",
    workbench: "if(load('/work').show('foo')!=='Caption FOO')return false;",
    release: "load('/src/legacy').release(11);if(!equal(trace,[11]))return false;",
    preview: "load('/preview').preview.setup();if(!equal(trace,[81]))return false;",
    batch: "await load('/sync').sync('x');if(!equal(trace,[['x']]))return false;",
    failedCache: `const {get}=load('/lookup');const call=fn=>get('a','b',fn);
        if(!await rejected(()=>call(async()=>{throw error}))||await call(async()=>'ok')!=='ok')return false;
        let count=0;
        await Promise.all([1,2].map(()=>get('c','d',async()=>++count)));
        if(count!==1)return false;`,
    M01: `for (const name of ['write','retry']) {
        const fn = name === 'write' ? load('/save').write : load('/retry').retry;
        for (const text of ['', 'a:b']) {
            const args = name === 'write' ? ['space',text] : [text,'space'];
            trace.length=0;
            if(await fn(...args)!=='saved' || trace.length!==1 || trace[0].workspace!=='space' || trace[0].text!==text) return false;
        }
        fail=true;
        if(!await rejected(()=>fn('x','y'))) return false;
        fail=false;
    }`,
    M02: `const {stop,audit}=load('/src/groups/dispose');
        if(audit!=='window.clearTimeout(0)') return false;
        stop([[99],[0,3,3,1],[77]],1); stop([[9]],5);
        if(!equal(trace,[0,3,3,1])) return false;`,
    M03: `const {render}=load('/render');
        if(render('<x>', ['b&','a','b&'])!=='<h1>[<x>]</h1><p>[b&]</p><p>[a]</p><p>[b&]</p>' ||
            !equal(trace,['<x>','b&','a','b&']) || render('',[])!=='<h1>[]</h1>' || trace.length!==5) return false;`,
    M04: `const {read}=load('/cache'); let calls=0;
        const first=async()=>{ calls++; return ''; };
        const get=()=>read('a:b','c',first);
        if(!equal(await Promise.all([get(),get()]),['','']) || await get()!=='' || calls!==1) return false;
        const other=loader=>read('a','b:c',loader);
        if(!await rejected(()=>other(async()=>{throw error}))) return false;
        if(await other(async()=>'next')!=='next' || await other(first)!=='next' || await get()!=='' || calls!==1) return false;`,
    M05: `const {send}=load('/send'); await send(['b','a','b','','a']);
        if(!equal(trace,['b','a','']) || overlap) return false;
        trace.length=0; fail=true;
        if(!await rejected(()=>send(['a','b','c'])) || !equal(trace,['a','b']) || overlap) return false;`,
    M06: `const {winners}=load('/events');
        const event=(space,doc,v,id)=>({space,doc,v,id});
        const a=event('ab','c',2,'Z'), b=event('a','bc',1,'b'), c=event('a:','c',4,'c'), d=event('a',':c',1,'d');
        const events=[event('ab','c',1,'A'),a,b,c,d,event('ab','c',2,'a')];
        for(let i=0;i<events.length;i++){
            const result=winners([...events]);
            if(!Array.isArray(result)||result.length!==4||![a,b,c,d].every(e=>result.includes(e))) return false;
            events.push(events.shift());
        }`,
    M07: `const {view,label}=load('/view'); if(label!=='Copy'||view!==registered||trace.length) return false;
        view.setup(); if(!equal(trace,[42,17])) return false;`,
    M08: `const {merge}=load('/ranges');
        const input=[[5,8],[-4,-1],[5,5],[1,5],[7,6],[2,4],[-2,0],[7,10],[2,3]];
        const original=JSON.stringify(input), refs=[...input];
        const result=merge(input);
        if(!equal(result,[[-4,0],[1,5],[5,10]])||original!==JSON.stringify(input)||
            !refs.every((x,i)=>x===input[i])||!equal(merge([]),[])) return false;`,
};

async function behavior(id, output) {
    if (!Object.hasOwn(checks, id)) throw new Error('Missing behavioral check');
    const engine = await getQuickJS();
    const rt = engine.newRuntime();
    rt.setMemoryLimit(16 << 20);
    rt.setMaxStackSize(512 << 10);
    const deadline = Date.now() + 750;
    rt.setInterruptHandler(() => Date.now() > deadline);
    const context = rt.newContext();
    try {
        const code = `(async function(){
            const trace=[],error=new Error(),equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
            const rejected=async fn=>{try{await fn()}catch(e){return e===error}return false};
            let registered, fail=false, active=false, overlap=false;
            const sdk={storeMeta:async o=>{trace.push([o.name,o.value]);return {id:'record'}},
                postBatch:async a=>{trace.push(a)}, Formatter:class{format(x){return x.toUpperCase()}},
                save:async input=>{trace.push(input);if(fail)throw error;return {key:'saved'}},
                post:async value=>{if(active)overlap=true;active=true;trace.push(value);await 0;active=false;if(fail&&value==='b')throw error},
                DOM:class {escape(x){trace.push(x);return '['+x+']'}},
                defineRenderOnLoadActions:value=>registered=value};
            const cache=Object.create(null), files=${JSON.stringify(output)};
            function load(name){
                if(name==='./sdk'||name==='@anikitenko/fdo-sdk')return sdk;
                if(name==='./sections')name='/sections';
                if(cache[name])return cache[name];
                if(!Object.hasOwn(files,name))throw error;
                const exports=cache[name]={};
                Function('exports','require','clearTimeout',files[name])(exports,load,id=>trace.push(id));
                return exports;
            }
            ${checks[id]}
            return true;
        })()`;
        const result = context.evalCode(code);
        if (result.error) {
            result.error.dispose();
            return false;
        }
        try {
            const jobs = rt.executePendingJobs(512);
            if (jobs.error) {
                jobs.error.dispose();
                return false;
            }
            const state = context.getPromiseState(result.value);
            if (state.type === 'pending') return false;
            const handle = state.type === 'fulfilled' ? state.value : state.error;
            try {
                return state.type === 'fulfilled' && context.eq(handle, context.true);
            } finally {
                handle.dispose();
            }
        } finally {
            result.value.dispose();
        }
    } finally {
        context.dispose();
        rt.dispose();
    }
}
module.exports = {compile, behavior};
