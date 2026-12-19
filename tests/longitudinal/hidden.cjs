// Only fixture-authored programs are compiled. Adapters return a closed choice,
// never executable code. The solver cannot observe test inputs or outcomes.
const ts = require('registry-typescript');
const cache = new Map();
async function grade(task, response, publish, files) {
    if (response?.path !== task.path) return 'scope';
    const choice = response.choice;
    if (!Number.isInteger(choice) || !task.variants[choice]) return 'format';
    const source = task.variants[choice];
    const key = JSON.stringify([task.path, task.declaration, source]);
    if (cache.has(key)) return cache.get(key);
    const result = await check(task, source, publish, files);
    cache.set(key, result);
    return result;
}
async function check(task, source, publish, files) {
    const candidate = files.map(f => f.path === task.path ? {path: task.path, content: source} : f);
    if (!publish(candidate).valid) return 'registry';
    const options = {noLib: true, strict: true, types: [], target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS};
    const sources = new Map(candidate.map(f => [f.path, f.content]));
    sources.set('/types.d.ts', 'interface Array<T>{length:number;[n:number]:T} interface Promise<T>{then(cb:(x:T)=>void):void} ' +
        'interface PromiseLike<T>{then(cb:(x:T)=>void):void} declare function clearTimeout(n:number):void;');
    const host = ts.createCompilerHost(options);
    host.getCurrentDirectory = () => '/';
    host.fileExists = p => sources.has(p);
    host.readFile = p => sources.get(p);
    host.getSourceFile = p => sources.has(p) ? ts.createSourceFile(p, sources.get(p), options.target) : undefined;
    host.directoryExists = p => p === '/';
    const program = ts.createProgram([task.path, '/types.d.ts'], options, host);
    const errors = [...program.getSyntacticDiagnostics(), ...program.getSemanticDiagnostics()];
    if (errors.length) return 'types-' + errors[0].code;
    const output = ts.transpileModule(source, {compilerOptions: options}).outputText;
    const calls = [], exports = {};
    const send = arg => { calls.push(arg); return Promise.resolve({code: 'R-8'}); };
    new Function('exports', 'require', 'clearTimeout', output)(exports, () => ({[task.api]: send}), n => calls.push(n));
    const run = exports.run;
    let ok;
    if (task.family === 'reservations') {
        const receipt = await run('west', 7);
        ok = receipt === 'R-8' && calls.length === 1 && calls[0]?.units === 7 &&
            calls[0]?.[task.drift ? 'pool' : 'zone'] === 'west';
    } else if (task.family === 'telemetry') {
        run(-4, 91);
        ok = JSON.stringify(calls) === (task.drift ? '[[91,-4]]' : '[[-4,91]]');
    } else if (task.family === 'leases') {
        run(0); run(8); run(0);
        ok = calls.join() === '0,8,0';
    } else if (task.family === 'labels') {
        ok = ['Copy K','Ctrl K'].includes(run('K')) && run('Z').endsWith(' Z');
    } else ok = run(5, 8) === 0 && run(10, 3) === 7 && run(0, 0) === 0;
    return ok ? 'passed' : 'behavior';
}
module.exports = {grade};
