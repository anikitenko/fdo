import {writeAtomicJson} from '../../persistence/atomicJsonFile';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {z} from 'zod';
import {challengeSource} from './independentRunner';

const digest = value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const {manifest,mode,label,maxBytes}=require('./evaluationManifest.cjs');

const state = z.enum(['passed','failed','skipped','blocked','inconclusive','stale']);
export const independentSchema = z.strictObject({
    status:state, reason:z.enum(['absent','outside','invalid','suite','runtime','changed','measured']),
    revision:hash, baseline:hash, staged:hash, environment:hash,
    source:label.optional(), seed:z.int().optional(), timeoutMs:z.int().optional(),
    criteria:z.array(z.strictObject({name:label,kind:mode,count:z.int(),baseline:state,status:state})).max(16),
});
const revision = files=>digest(files.map(({path,content})=>[path,content]).sort(([a],[b])=>a<b?-1:a>b?1:0));
const environment = (workspace,sdk,policy)=>digest([workspace,sdk,policy,process.versions.node,process.versions.electron,1]);
export const contractFilename = (root,workspace)=>path.join(root,'verification',digest(workspace)+'.json');

// Only compiled data lives here. The desktop designer requires an explicit
// local file selection or save before installing a new revision.
export function readContract(root,workspace) {
    try {
        const file=contractFilename(root,workspace);
        const stats=fs.lstatSync(file);
        if (!stats.isFile() || stats.size>maxBytes) throw Error();
        const bytes=fs.readFileSync(file,'utf8');
        return {revision:digest(bytes), contract:manifest.parse(JSON.parse(bytes))};
    } catch (error) {
        return error.code==='ENOENT' ? {revision:digest(null)} : {revision:digest('invalid'),invalid:true};
    }
}

// Deterministic permutation. Run every case and restore the criterion
// grouping after evaluation. The child cannot see the oracle or group labels.
function permutation(length,seed) {
    const order=Array.from({length},(_,i)=>i);
    for (let i=length-1;i>0;i--) {
        seed^=seed<<13; seed^=seed>>>17; seed^=seed<<5;
        const j=(seed>>>0)%(i+1);
        [order[i],order[j]]=[order[j],order[i]];
    }
    return order;
}
const decode = value=>value && typeof value==='object' ? Number(value.number) : value;
function outcome(rows,cases) {
    if (!rows) return 'inconclusive';
    return cases.every(([,expected],i)=>rows[i] && Object.hasOwn(rows[i],'value') &&
        Object.is(decode(rows[i].value),decode(expected))) ? 'passed' : 'failed';
}

// A designer preview is intentionally separate from a repair receipt.
// Only aggregate results leave the main process.
export async function previewSuite(contract,source) {
    const {criteria,seed,symbol}=contract;
    const cases=criteria.flatMap(group=>group.cases);
    const order=permutation(cases.length,seed);
    const rows=await challengeSource({source,typescript:contract.path.endsWith('ts'),symbol,
        inputs:order.map(i=>cases[i][0])},3000);
    if (!rows) return;
    const checked=[];
    order.forEach((index,i)=>{checked[index]=rows[i];});
    let offset=0;
    return criteria.map(group=>{
        const start=offset;
        offset+=group.cases.length;
        return outcome(checked.slice(start,offset),group.cases);
    });
}

export function independentVerifier(root,workspace,paths,pinned) {
    const config=readContract(root,workspace);
    const {contract}=config;
    return async ({files,proposal,sdk,policy,suitePassed,guard,remainingMs=6000})=>{
        const merged=new Map([...files,...proposal].map(file=>[file.path,file]));
        const base={revision:config.revision, environment:environment(workspace,sdk,policy),
            baseline:revision(files),staged:revision([...merged.values()]),criteria:[]};
        const stop=(status,reason)=>({...base,status,reason,criteria:base.criteria.map(row=>({...row,status,baseline:status}))});
        const changed=()=>readContract(root,workspace).revision!==config.revision;
        if (config.invalid) return stop('blocked','invalid');
        if ((pinned!==undefined && pinned!==(contract ? config.revision : null)) || changed()) return stop('stale','changed');
        if (!contract) return stop('skipped','absent');
        const {symbol,source,seed,criteria}=contract;
        const timeoutMs=Math.min(3000,Math.floor(remainingMs/2));
        Object.assign(base,{source,seed,timeoutMs,criteria:criteria.map(({name,kind,cases})=>({name,kind,count:cases.length}))});
        if (!paths.includes(contract.path)) return stop('skipped','outside');
        if (!suitePassed) return stop('blocked','suite');
        if (timeoutMs<1) return stop('inconclusive','runtime');
        const cases=criteria.flatMap(row=>row.cases);
        const order=permutation(cases.length,seed);
        const inputs=order.map(index=>cases[index][0]);
        const run=async file=>{
            await guard('checks');
            const rows=await challengeSource({source:file?.content,typescript:contract.path.endsWith('ts'),symbol,inputs},timeoutMs);
            const original=[];
            if (rows) order.forEach((index,i)=>{original[index]=rows[i];});
            return rows && original;
        };
        const before=await run(files.find(f=>f.path===contract.path));
        const after=await run(merged.get(contract.path));
        await guard('read');
        if (changed()) return stop('stale','changed');
        let offset=0;
        for (const [i,row] of criteria.entries()) {
            const next=offset+row.cases.length;
            const baseline=outcome(before?.slice(offset,next),row.cases);
            const status=outcome(after?.slice(offset,next),row.cases);
            Object.assign(base.criteria[i],{baseline,status});
            offset=next;
        }
        const status=!before || !after ? 'inconclusive' : base.criteria.some(row=>row.status==='failed') ? 'failed' : 'passed';
        return {...base,status,reason:status==='inconclusive' ? 'runtime' : 'measured'};
    };
}

export function independentReady(report) {
    return report?.status==='passed' && report.reason==='measured' && report.criteria.length > 0 &&
        report.criteria.every(row=>row.count > 0 && row.status==='passed');
}

// A workspace without a contract can still receive manual review. Never
// describe that path, or an out-of-scope contract, as measured success.
export function allowsReview(report,contract) {
    if (!contract && (!report || (report.status==='skipped' && report.reason==='absent'))) return true;
    return independentReady(report) && (!contract || report.revision===contract);
}

export function matchesIndependent({files,workspace,sdk,policy},report,proposal) {
    const staged=proposal ? [...new Map([...files,...proposal].map(f=>[f.path,f])).values()] : files;
    return report?.environment===environment(workspace,sdk,policy) && report.staged===revision(staged) &&
        (!proposal || report.baseline===revision(files));
}

// Recompute all bindings on use, including after an editor restart and
// after Apply. The user's approval remains a separate requirement.
export function assertIndependentCurrent(root,context,report,proposal) {
    const config=readContract(root,context.workspace);
    if (!report && !config.contract && !config.invalid) return;
    if (!report || config.invalid || !allowsReview(report,config.contract && config.revision) ||
        !!config.contract !== independentReady(report) || report.revision!==config.revision ||
        !matchesIndependent(context,report,proposal)) {
        throw new Error('Independent checks are stale or incomplete. Review a fresh repair before continuing.');
    }
}

// An attempt label can recur in another editor generation. Never fall back
// to the old [workspace, attempt] filename: a previously ready task can
// reissue evidence through its bound, rechecked Review path on resume.
function receiptKey({workspace,generation,taskId},attempt) {
    if (![workspace,generation,taskId,attempt].every(value=>typeof value==='string' && value.length))
        throw new Error('Review the saved proposal in its original workspace.');
    return digest(['repair-v2',workspace,generation,taskId,attempt]);
}
const receiptName = (root,key)=>path.join(root,'verification-receipts',key+'.json');
const lifetime=7*86400000;
const issueReceipt = z.strictObject({owner:hash,report:independentSchema,revision:hash,candidate:hash,execution:hash});
function readReceipt(root,context,attempt) {
    const owner=receiptKey(context,attempt);
    const file=receiptName(root,owner);
    if (!fs.existsSync(file) || Date.now()-fs.statSync(file).mtimeMs>=lifetime) return;
    const receipt=issueReceipt.parse(JSON.parse(fs.readFileSync(file,'utf8')));
    if (receipt.owner!==owner) return;
    const {flow}=context;
    if (flow?.phase!=='ready' || flow.presented?.revision!==receipt.revision || flow.presented.candidate!==receipt.candidate ||
        flow.presented.execution!==receipt.execution || digest(independentSchema.parse(flow.independent))!==digest(receipt.report)) return;
    return receipt;
}
export function saveIndependentReceipt(root,context,attempt,report,presented) {
    if (!attempt) return;
    const owner=receiptKey(context,attempt);
    const target=receiptName(root,owner);
    // A stopped or failed recheck must never expose a previous pass.
    if (!report || !allowsReview(report) || !presented) {
        fs.rmSync(target,{force:true});
        return;
    }
    const directory=path.dirname(target);
    fs.mkdirSync(directory,{recursive:true,mode:0o700});
    for (const name of fs.readdirSync(directory)) {
        if (!/^[a-f0-9]{64}\.json$/.test(name)) continue;
        const file=path.join(directory,name);
        if (Date.now()-fs.statSync(file).mtimeMs>=lifetime) fs.unlinkSync(file);
    }
    // A manual-only review also needs a durable binding when the queue moves on.
    writeAtomicJson(target,issueReceipt.parse({owner,report,revision:presented.revision,
        candidate:presented.candidate,execution:presented.execution}));
}

// Recheck the same short-lived host receipt for each lesson lookup. No
// retention of workspace bytes, private inputs or named checks is needed.
export function currentLessonReceipt(root,context,outcome,policy) {
    const {workspace}=context;
    const proof=outcome.verifiedRepair;
    if (!proof || policy!==proof.policy || readContract(root,workspace).revision!==proof.contract) return false;
    const receipt=readReceipt(root,context,outcome.issue.attempt);
    if (!receipt) return false;
    const {report,revision,candidate}=receipt;
    if (!proof.generation || proof.generation.review!==revision || proof.generation.candidate!==candidate) return false;
    return report.status==='passed' && report.reason==='measured' && report.revision===proof.contract &&
        report.baseline===proof.before && report.staged===outcome.candidate && report.staged===proof.after &&
        report.environment===environment(workspace,outcome.host+'/'+outcome.sdk,policy) &&
        report.criteria.length===proof.criteria && report.criteria.every(row=>row.status==='passed') &&
        report.criteria.filter(r=>r.baseline==='failed').length===proof.repaired;
}

export function checkIssueReceipt(root,context,attempt,proposal,expectedRevision,review) {
    const receipt=readReceipt(root,context,attempt);
    if (!receipt) throw new Error('Independent verification expired. Review a fresh repair.');
    const {report}=receipt;
    if (receipt.revision!==review?.revision ||
        (proposal && (receipt.candidate!==review.candidate || receipt.execution!==review.execution))) {
        throw new Error('The reviewed proposal or test evidence changed. Review a fresh repair.');
    }
    if (expectedRevision && report?.revision!==expectedRevision)
        throw new Error('Independent verification expired. Review a fresh repair.');
    assertIndependentCurrent(root,context,report,proposal);
}
