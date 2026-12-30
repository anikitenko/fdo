// A closed release rehearsal for the FDO host feature checker. No SDK runtime
// or plugin execution, and no caller-defined entrypoint, cases or exemptions.
import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {workspaceRevision} from '../../../ai/gateway/coreTasks';
import {revisionOf} from '../../../ai/gateway/repairHistory';
import {independentSchema} from '../../../ai/gateway/independentVerification';
import {source} from './oracle.cjs';

const id='fdo-feature-guard-v1';
const criteria=Object.freeze([
    Object.freeze({name:'Parenthesized guard stays optional',kind:'boundary',count:1}),
    Object.freeze({name:'Unguarded call requires declaration',kind:'property',count:1}),
    Object.freeze({name:'Direct guard stays optional',kind:'differential',count:1}),
]);
const feature='pluginDoctorReport';
const missing=column=>({errors:[
    'MISSING_FEATURE: package.json: Add "pluginDoctorReport" to fdo.compatibility.features (used at index.ts:3:'+
        column+'). Preserve existing requirements.',
],notes:[]});
const optional={errors:[],notes:['Guarded feature pluginDoctorReport: verify the fallback on a host without it.']};
const declared={errors:[],notes:[]};
const original=[
    [source,[]],
    [source.replace('if ((getSdkFeatureFlags().pluginDoctorReport)) ',''),[]],
    [source.replace('((getSdkFeatureFlags().pluginDoctorReport))','(getSdkFeatureFlags().pluginDoctorReport)'),[]],
];
const workaround=[[source,[feature]],...original.slice(1)];
const expected=[optional,missing(12),optional];
const oracle=revisionOf([id,criteria,original,workaround,expected,missing(59),declared]);

// Pinned offline control releases built by scripts/build-release-control.cjs.
// A manifest or version reported by the selected installation is never trusted.
export const releaseControl=Object.freeze({
    id,oracle,criteria,
    affected:Object.freeze({version:'0.0.1-synthetic',digest:'ff9eca7e318edec76b91a953a932d9ccfbf7b5106e2ad3c7b656b1544523ca9d'}),
    fixed:Object.freeze({version:'0.0.2-synthetic',digest:'8685c0d11fc54e6e91ed1480953bb2c4735e7d682164dcf371a5d66457a569c7'}),
});

export function controlEnvironment(artifact) {
    return revisionOf([id,oracle,artifact.digest,process.versions.node,process.versions.electron,process.platform,process.arch]);
}

export function controlSource(files) {
    if (!Array.isArray(files) || files.length>4096 || files.some(f=>
        typeof f?.path!=='string' || typeof f.content!=='string') || new Set(files.map(f=>f.path)).size!==files.length ||
        files.find(f=>f.path==='/index.ts')?.content!==source) return;
    const manifest=files.find(f=>f.path==='/package.json');
    if (!manifest || typeof manifest.content!=='string' || Buffer.byteLength(manifest.content)>65536) return;
    let pkg;
    try { pkg=JSON.parse(manifest.content); }
    catch { return; }
    const compatibility=pkg?.fdo?.compatibility;
    if (pkg?.source!=='index.ts' || !compatibility || typeof compatibility!=='object' ||
        Array.isArray(compatibility) || Object.hasOwn(compatibility,'features') || Object.hasOwn(pkg.fdo,'features')) return;
    // Bound the cost of reconstructing the exact formatted manifest. Deeply
    // nested JSON can be cheap to parse but expensive to indent or serialize.
    let level=[pkg];
    for (let depth=0;level.length;depth++) {
        if (depth>=32) return;
        level=level.flatMap(item=>Object.values(item).filter(v=>v && typeof v==='object'));
    }
    compatibility.features=[feature];
    const content=JSON.stringify(pkg,null,2)+'\n';
    return {before:files,after:files.map(f=>f===manifest?{path:f.path,content}:f)};
}

function installed(directory) {
    if (!directory) return;
    let fd;
    try {
        if (!fs.lstatSync(directory).isDirectory()) return;
        const file=path.join(fs.realpathSync(directory),'control.cjs');
        const stat=fs.lstatSync(file);
        if (!stat.isFile() || stat.size>4*1024*1024) return;
        fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
        const opened=fs.fstatSync(fd);
        if (opened.dev!==stat.dev || opened.ino!==stat.ino || opened.size!==stat.size || !opened.isFile()) return;
        const bytes=Buffer.alloc(stat.size);
        if (fs.readSync(fd,bytes,0,bytes.length,0)!==bytes.length) return;
        const digest=createHash('sha256').update(bytes).digest('hex');
        const artifact=[releaseControl.affected,releaseControl.fixed].find(item=>item.digest===digest);
        if (artifact) return {artifact,bytes};
    } catch { return; }
    finally { if (fd!==undefined) fs.closeSync(fd); }
}
export function selectedArtifact(directory) {
    return installed(directory)?.artifact;
}

// Feed ONLY the pinned, already verified bytes to Node. Never reopen the
// artifact for execution. Arguments are fixed public literals, never a path,
// private manifest, oracle answer or editable workspace text.
function execute(bytes,inputs,signal,timeout) {
    return new Promise(resolve=>{
        const child=execFile(process.execPath,[
            '--permission','--no-addons','--disable-proto=throw','--max-old-space-size=128',
            '--input-type=commonjs','-',JSON.stringify(inputs),
        ],{env:{ELECTRON_RUN_AS_NODE:'1'},signal,timeout,killSignal:'SIGKILL',windowsHide:true,maxBuffer:16384},
        (error,stdout)=>{
            if (error) return resolve();
            try { resolve(JSON.parse(stdout)); }
            catch { resolve(); }
        });
        child.stdin.on('error',()=>resolve());
        child.stdin.end(bytes);
    });
}

// Host provenance is deliberately non-serializable. A valid-looking result
// copied from another invocation cannot authorize a release transition.
const executions = new WeakMap();
export function takeExecution(report, signal) {
    const proof = executions.get(report);
    executions.delete(report);
    return !!proof && proof.signal===signal && !signal.aborted && proof.digest===revisionOf(report);
}

// Preserve the same negative and positive safety controls in both passes.
// Only the affected artifact's staged target uses the reviewed workaround.
export async function measureRelease(directory,files,{signal,timeoutMs=3000,current=()=>true}={}) {
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs<1 || timeoutMs>3000 || signal?.aborted) return;
    const deadline=Date.now()+timeoutMs;
    const pair=controlSource(files);
    const selected=pair && installed(directory);
    if (!selected) return;
    const {artifact,bytes}=selected;
    const affected=artifact===releaseControl.affected;
    const baseline=workspaceRevision(pair.before);
    const staged=affected?workspaceRevision(pair.after):baseline;
    if (!current() || signal?.aborted) return;
    const remaining=deadline-Date.now();
    if (remaining<=0) return;
    const rows=await execute(bytes,[...original,...(affected?workaround:original)],signal,remaining);
    if (!Array.isArray(rows) || rows.length!==criteria.length*2 || signal?.aborted ||
        !current() || selectedArtifact(directory)!==artifact || Date.now()>=deadline) return;
    const same=(actual,wanted)=>JSON.stringify(actual)===JSON.stringify(wanted);
    const checked=criteria.map((criterion,i)=>{
        const observed=rows[i];
        const control=expected[i];
        const initial=same(observed,control)?'passed':i===0 && same(observed,missing(59))?'failed':'inconclusive';
        const status=same(rows[i+criteria.length],affected && i===0?declared:control)?'passed':'failed';
        return {...criterion,baseline:initial,status};
    });
    const report=independentSchema.parse({
        status:checked.every((row,i)=>row.status==='passed' &&
            row.baseline===(affected && i===0?'failed':'passed'))?'passed':'failed',
        reason:'measured',revision:oracle,source:id,baseline,staged,
        environment:controlEnvironment(artifact),timeoutMs,criteria:checked,
    });
    if (signal) executions.set(report,{signal,digest:revisionOf(report)});
    return report;
}
