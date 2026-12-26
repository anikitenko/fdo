import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {rejectDuplicateKeys} from '../utils/ai/gateway/fileActions';
import {contractFilename,previewSuite,readContract} from '../utils/ai/gateway/independentVerification';
const {manifest,maxBytes}=require('../utils/ai/gateway/evaluationManifest.cjs');

const revision=z.string().regex(/^[a-f0-9]{64}$/);
const token=z.string().uuid();
const command=z.discriminatedUnion('op',[
    z.strictObject({op:z.literal('read')}),
    z.strictObject({op:z.literal('open'),revision}),
    z.strictObject({op:z.literal('draft'),revision,suite:manifest}),
    z.strictObject({op:z.literal('preview'),revision,token:token.optional(),source:z.string().max(256*1024)}),
    z.strictObject({op:z.literal('activate'),revision,token}),
]);
const filters=[{name:'FDO evaluation suite',extensions:['fdo-eval']}];
const stale={error:'The workspace or active suite changed. Reload the designer and try again.'};
const busy={error:'Wait for the active operation in this workspace to finish.'};
const summary=contract=>contract && ({
    source:contract.source,path:contract.path,symbol:contract.symbol,seed:contract.seed,
    criteria:contract.criteria.map(({name,kind,cases})=>({name,kind,count:cases.length})),
});
function readSelection(file) {
    if (path.extname(file)!=='.fdo-eval') throw Error();
    const stat=fs.lstatSync(file);
    if (!stat.isFile() || stat.size>maxBytes) throw Error();
    const bytes=fs.readFileSync(file,'utf8');
    rejectDuplicateKeys(bytes);
    const data=JSON.parse(bytes);
    // Only a deliberately opened, editable example document can populate
    // fields. Compiled suites and installed checks never reveal their cases.
    if (data?.format==='fdo-examples-v1') {
        const parsed=z.strictObject({format:z.literal('fdo-examples-v1'),suite:manifest}).parse(data);
        return {contract:parsed.suite,editable:true};
    }
    return {contract:manifest.parse(data)};
}

function install(root,workspace,bytes) {
    const file=contractFilename(root,workspace);
    const directory=path.dirname(file);
    fs.mkdirSync(directory,{recursive:true,mode:0o700});
    if (!fs.lstatSync(directory).isDirectory()) throw Error();
    const temporary=path.join(directory,randomUUID()+'.tmp');
    try {
        fs.writeFileSync(temporary,bytes,{flag:'wx',mode:0o600});
        fs.renameSync(temporary,file);
    } finally {
        fs.rmSync(temporary,{force:true});
    }
}

// Each owner has one staged suite. Only the OS picker can authorize a
// compiled file or a new developer-authored export. Never accept an IPC path.
export function createSuiteDesigner() {
    const pending=new WeakMap();
    const working=new Set();
    return async ({root,owner,current,locked,window,dialog},input)=>{
        const workspace='sandbox_'+owner.id;
        const active=()=>readContract(root,workspace);
        const state=()=>{
            const {revision,contract,invalid}=active();
            return {revision,active:summary(contract),invalid:!!invalid};
        };
        if (!current()) return stale;
        const parsed=command.safeParse(input);
        if (!parsed.success) return {error:'Check the suite name, module path, seed and unique criteria. Use up to 1,024 scalar cases.'};
        const data=parsed.data;
        if (working.has(workspace)) return busy;
        working.add(workspace);
        try {
            if (data.op==='read') return state();
            const guard=()=>!current() || active().revision!==data.revision ? stale : locked(workspace) ? busy : null;
            const denied=guard();
            if (denied) return denied;
            if (data.op==='open' || data.op==='draft') {
                let contract=data.suite,editable=false;
                if (data.op==='open') {
                    const result=await dialog.showOpenDialog(window,{title:'Choose a trusted evaluation suite',filters,properties:['openFile']});
                    if (result.canceled) return {cancelled:true};
                    const changed=guard();
                    if (changed) return changed;
                    ({contract,editable}=readSelection(result.filePaths[0]));
                }
                const bytes=JSON.stringify(data.op==='draft' ? {format:'fdo-examples-v1',suite:contract} : contract);
                if (Buffer.byteLength(bytes)>maxBytes) return {error:'Reduce the suite to 512 KiB or less.'};
                const entry={contract,token:randomUUID(),revision:data.revision,custom:data.op==='draft'};
                pending.set(owner,entry);
                return {token:entry.token,suite:summary(contract),...(editable && {examples:contract})};
            }
            const staged=pending.get(owner);
            if (data.token && (!staged || staged.token!==data.token || staged.revision!==data.revision)) return stale;
            if (data.op==='preview') {
                const contract=data.token ? staged.contract : active().contract;
                if (!contract) return stale;
                if (data.token) staged.previewed=false;
                const results=await previewSuite(contract,data.source);
                const changed=guard();
                if (changed) return changed;
                if (!results) return {error:'Could not run the module. Choose a standalone file with a synchronous named export and no imports.'};
                if (data.token) staged.previewed=true;
                return {results};
            }
            if (!staged.previewed) return {error:'Preview this suite before activating it.'};
            const bytes=JSON.stringify(staged.contract);
            if (staged.custom) {
                const result=await dialog.showSaveDialog(window,{title:'Save and activate private evaluation suite',
                    buttonLabel:'Save and activate',defaultPath:staged.contract.symbol+'.fdo-eval',filters});
                if (result.canceled) return {cancelled:true};
                const changed=guard();
                if (changed) return changed;
                if (path.extname(result.filePath)!=='.fdo-eval') return {error:'Choose a new file ending in .fdo-eval.'};
                // Never overwrite another private suite or follow a symlink.
                fs.writeFileSync(result.filePath,JSON.stringify({format:'fdo-examples-v1',suite:staged.contract}),{flag:'wx',mode:0o600});
            }
            install(root,workspace,bytes);
            pending.delete(owner);
            return state();
        } catch (error) {
            if (error.code==='EEXIST') return {error:'That file already exists. Save this revision with a new name.'};
            return {error:'Could not use this suite. Check its format, size and file permissions.'};
        } finally {
            working.delete(workspace);
        }
    };
}
