import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {z} from 'zod';
import {challengeSource} from './independentRunner';

const digest = value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const label = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}$/);
const mode = z.enum(['boundary','differential','property']);
const scalar = z.union([z.string().max(2048),z.boolean(),z.null(),z.number(),
    z.strictObject({number:z.enum(['-0','NaN','Infinity','-Infinity'])})]);
const limit = 1024;
const manifest = z.strictObject({
    version:z.literal(1), source:label, seed:z.int().min(1).max(4294967295),
    path:z.string().regex(/^\/[\w./-]+\.[cm]?[jt]s$/), symbol:z.string().regex(/^[A-Za-z_$][\w$]*$/),
    criteria:z.array(z.strictObject({name:label, kind:mode,
        cases:z.array(z.tuple([z.array(scalar).max(8),scalar])).min(1).max(limit),
    })).min(1).max(16),
}).refine(c=>new Set(c.criteria.map(row=>row.name)).size===c.criteria.length &&
    c.criteria.reduce((n,row)=>n+row.cases.length,0)<=limit);

const state = z.enum(['passed','failed','skipped','blocked','inconclusive','stale']);
export const independentSchema = z.strictObject({
    status:state, reason:z.enum(['absent','outside','invalid','suite','runtime','changed','measured']),
    revision:hash, baseline:hash, staged:hash, environment:hash,
    source:label.optional(), seed:z.int().optional(), timeoutMs:z.int().optional(),
    criteria:z.array(z.strictObject({name:label,kind:mode,count:z.int(),baseline:state,status:state})).max(16),
});
const revision = files=>digest(files.map(({path,content})=>[path,content]).sort(([a],[b])=>a<b?-1:a>b?1:0));
const environment = (workspace,sdk,policy)=>digest([workspace,sdk,policy,process.versions.node,process.versions.electron,1]);
const filename = (root,workspace)=>path.join(root,'verification',digest(workspace)+'.json');

// Local developer configuration only. Neither a workspace file, model
// response nor a renderer-supplied set of expectations can register checks.
export function readContract(root,workspace) {
    try {
        const file=filename(root,workspace);
        const stats=fs.lstatSync(file);
        if (!stats.isFile() || stats.size>512*1024) throw Error();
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
    return !report || report.status==='passed' || report.status==='skipped';
}

// Recompute all bindings on use, including after an editor restart and
// after Apply. The user's approval remains a separate requirement.
export function assertIndependentCurrent(root,context,report,proposal) {
    const {files,workspace,sdk,policy}=context;
    const config=readContract(root,workspace);
    const staged=proposal ? [...new Map([...files,...proposal].map(f=>[f.path,f])).values()] : files;
    if (!report && !config.contract && !config.invalid) return;
    if (!report || !independentReady(report) || config.invalid || report.revision!==config.revision ||
        report.environment!==environment(workspace,sdk,policy) || report.staged!==revision(staged) ||
        (proposal && report.baseline!==revision(files))) {
        throw new Error('Independent checks are stale or incomplete. Review a fresh repair before continuing.');
    }
}

// An issue queue can replace the active gateway task before Review. Keep a
// separate host receipt for each ready attempt. It contains no test data.
const receiptName = (root,workspace,attempt)=>path.join(root,'verification-receipts',digest([workspace,attempt])+'.json');
const lifetime=7*86400000;
export function saveIndependentReceipt(root,workspace,attempt,report) {
    if (!attempt || !report || !independentReady(report) || report.reason==='absent') return;
    const target=receiptName(root,workspace,attempt);
    const directory=path.dirname(target);
    fs.mkdirSync(directory,{recursive:true,mode:0o700});
    for (const name of fs.readdirSync(directory)) {
        if (!/^[a-f0-9]{64}\.json$/.test(name)) continue;
        const file=path.join(directory,name);
        if (Date.now()-fs.statSync(file).mtimeMs>=lifetime) fs.unlinkSync(file);
    }
    fs.writeFileSync(target,JSON.stringify(independentSchema.parse(report)),{mode:0o600});
}

export function checkIssueReceipt(root,context,attempt,proposal,expectedRevision) {
    const file=receiptName(root,context.workspace,attempt);
    let report;
    if (fs.existsSync(file) && Date.now()-fs.statSync(file).mtimeMs<lifetime)
        report=independentSchema.parse(JSON.parse(fs.readFileSync(file,'utf8')));
    if (expectedRevision && report?.revision!==expectedRevision)
        throw new Error('Independent verification expired. Review a fresh repair.');
    assertIndependentCurrent(root,context,report,proposal);
}
