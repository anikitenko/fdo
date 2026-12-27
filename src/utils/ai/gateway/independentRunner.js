import {execFile} from 'node:child_process';

// This process sees one implementation and primitive arguments only. Never
// send it the contract, expected values, project directory or host environment.
// The child process owns the deadline. A vm context alone is not a boundary.
const worker = String.raw`
const vm = require('node:vm');
const {stripTypeScriptTypes} = require('node:module');
const decode = v => v && typeof v === 'object' ? Number(v.number) : v;
const encode = v => {
    if (typeof v === 'number') {
        if (Object.is(v,-0)) return {number:'-0'};
        if (!Number.isFinite(v)) return {number:String(v)};
        return v;
    }
    if (v === null || typeof v === 'boolean' || typeof v === 'string' && v.length <= 2048) return v;
    throw Error();
};
async function main() {
    let body = '';
    process.stdin.setEncoding('utf8');
    for await (const part of process.stdin) body += part;
    const {source,typescript,symbol,inputs} = JSON.parse(body);
    const context = vm.createContext(Object.create(null),{codeGeneration:{strings:false,wasm:false}});
    const module = new vm.SourceTextModule(typescript ? stripTypeScriptTypes(source,{mode:'transform'}) : source,{context});
    await module.link(()=>{throw Error()});
    await module.evaluate();
    const fn = module.namespace[symbol];
    if (typeof fn !== 'function') throw Error();
    const results = [];
    let size = 0;
    for (const args of inputs) {
        let row;
        try { row = {value:encode(fn(...args.map(decode)))}; }
        catch { row = {invalid:true}; }
        size += JSON.stringify(row).length;
        if (size > 128*1024) throw Error();
        results.push(row);
    }
    process.stdout.write(JSON.stringify(results));
}
main().catch(()=>{process.exitCode=1});
`;

export function challengeSource({source,typescript,symbol,inputs}, timeoutMs) {
    if (!source || Buffer.byteLength(source)>256*1024) return Promise.resolve(null);
    return new Promise(resolve=>{
        const child = execFile(process.execPath, [
            '--permission','--no-addons','--experimental-vm-modules','--max-old-space-size=64',
            '--disable-proto=throw','-e',worker,
        ], {env:{ELECTRON_RUN_AS_NODE:'1'},timeout:timeoutMs,killSignal:'SIGKILL',maxBuffer:512*1024,
            windowsHide:true}, (error,stdout)=>{
            if (error) return resolve(null);
            try {
                const rows=JSON.parse(stdout);
                resolve(Array.isArray(rows) && rows.length===inputs.length ? rows : null);
            } catch { resolve(null); }
        });
        child.stdin.on('error',()=>resolve(null));
        child.stdin.end(JSON.stringify({source,typescript,symbol,inputs}));
    });
}
