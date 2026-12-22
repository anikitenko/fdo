/** @jest-environment node */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createSuiteDesigner} from '../../src/ipc/evaluationSuites';
import {readContract,contractFilename} from '../../src/utils/ai/gateway/independentVerification';
import {roseContract,install} from '../fixtures/plugin-issues/private-contracts.cjs';
import {compileDraft,editExamples,newSuite} from '../../src/components/editor/utils/evaluationDraft';

let root,api,ctx,revision,selected;
const workspace='sandbox_rose';
const source='export function add(a:number,b:number) { return a+b; }';
beforeEach(async()=>{
    root=fs.mkdtempSync(path.join(os.tmpdir(),'fdo-suites-'));
    selected=path.join(root,'selected.fdo-eval');
    fs.writeFileSync(selected,JSON.stringify(roseContract()));
    const handler=createSuiteDesigner();
    ctx={root,owner:{id:'rose'},current:()=>true,locked:()=>false,dialog:{
        showOpenDialog:jest.fn(async()=>({filePaths:[selected]})),
        showSaveDialog:jest.fn(async()=>({filePath:path.join(root,'new.fdo-eval')})),
    }};
    api=data=>handler(ctx,data);
    revision=(await api({op:'read'})).revision;
});
afterEach(()=>fs.rmSync(root,{recursive:true,force:true}));

test('host previews frozen approved bytes, emits only aggregates and activates once',async()=>{
    const opened=await api({op:'open',revision});
    expect(opened.suite.criteria).toHaveLength(7);
    fs.writeFileSync(selected,'untrusted replacement');
    const preview=await api({op:'preview',revision,token:opened.token,source});
    expect(preview.results).toContain('failed');
    expect(readContract(root,workspace).contract).toBeUndefined();
    const activate={op:'activate',revision,token:opened.token};
    const saved=await api(activate);
    expect(saved.revision).not.toBe(revision);
    expect(readContract(root,workspace).contract).toEqual(roseContract());
    expect(JSON.stringify([opened,preview,saved])).not.toMatch(/9\.87654321|cases|expected|0\.300000/);
    expect(await api(activate)).toHaveProperty('error');
    expect(readContract(root,'rose').contract).toBeUndefined();
});

test.each(['extra','unknown','locked','switched','edited','different owner'])('blocks %s authority before activation',async kind=>{
    const opened=await api({op:'open',revision});
    const activate={op:'activate',revision,token:opened.token};
    if (kind==='extra') activate.workspace='other';
    if (kind==='unknown') activate.token='00000000-0000-4000-8000-000000000000';
    if (kind==='locked') ctx.locked=()=>true;
    if (kind==='switched') ctx.current=()=>false;
    if (kind==='edited') install(root,workspace,roseContract(44));
    if (kind==='different owner') ctx.owner={id:'other'};
    expect(await api(activate)).toHaveProperty('error');
    expect(readContract(root,workspace).contract?.seed).toBe(kind==='edited' ? 44 : undefined);
    expect(readContract(root,'sandbox_other').contract).toBeUndefined();
});

test('a visual draft requires a successful file save and never overwrites another file',async()=>{
    const {token}=await api({op:'draft',suite:roseContract(),revision});
    expect((await api({op:'activate',revision,token})).error).toMatch(/Preview/);
    await api({op:'preview',revision,token,source});
    const activate={op:'activate',revision,token};
    ctx.dialog.showSaveDialog.mockResolvedValueOnce({canceled:true}).mockResolvedValueOnce({filePath:selected});
    expect(await api(activate)).toEqual({cancelled:true});
    expect((await api(activate)).error).toMatch(/exists/);
    expect(fs.existsSync(contractFilename(root,workspace))).toBe(false);
    expect((await api(activate)).active.criteria).toHaveLength(7);
    selected=path.join(root,'new.fdo-eval');
    const current=readContract(root,workspace);
    const reopened=await api({op:'open',revision:current.revision});
    expect(compileDraft(editExamples(reopened.examples),[{path:'/logic.ts'}])).toEqual(current.contract);
});

test('an editor change during an OS save dialog invalidates consent',async()=>{
    const {token}=await api({op:'draft',suite:roseContract(),revision});
    await api({op:'preview',revision,token,source});
    let valid=true;
    ctx.current=()=>valid;
    ctx.dialog.showSaveDialog.mockImplementationOnce(async()=>{
        valid=false;
        return {filePath:path.join(root,'discard.fdo-eval')};
    });
    expect(await api({op:'activate',revision,token})).toHaveProperty('error');
    expect(fs.readdirSync(root)).toEqual(['selected.fdo-eval']);
});

test.each(['not json','{"version":1,"version":1}','x'.repeat(524289),JSON.stringify({...roseContract(),path:'/../logic.ts'})])(
    'malformed input is rejected before preview %#',async bytes=>{
        fs.writeFileSync(selected,bytes);
        expect(await api({op:'open',revision})).toHaveProperty('error');
        expect(await api({op:'open',revision,path:selected})).toHaveProperty('error');
        expect(ctx.dialog.showOpenDialog).toHaveBeenCalledTimes(1);
    });

test('visual examples retain scalar types and reject accidental blank numeric fields',()=>{
    const draft={...newSuite(),source:'Demo',path:'logic.ts',symbol:'add'};
    const group=draft.criteria[0];
    group.name='Special values';
    const files=[{path:'/logic.ts'}];
    expect(()=>compileDraft(draft,files)).toThrow(/needs a number/);
    group.cases=[{args:[{type:'Number',text:'-0'},{type:'Boolean',text:'false'},{type:'Null'},{type:'Text',text:'001'}],
        expected:{type:'Number',text:'Infinity'}}];
    expect(compileDraft(draft,files).criteria[0].cases).toEqual([[[{number:'-0'},false,null,'001'],{number:'Infinity'}]]);
    draft.criteria.push(group);
    expect(()=>compileDraft(draft,files)).toThrow(/unique/);
});
