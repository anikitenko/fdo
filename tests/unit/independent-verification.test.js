/** @jest-environment node */
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import {assertIndependentCurrent,checkIssueReceipt,independentVerifier,independentSchema,saveIndependentReceipt} from '../../src/utils/ai/gateway/independentVerification';
import {install,roseContract,textContract,decimalSum} from '../fixtures/plugin-issues/private-contracts.cjs';

const workspace='isolated', sdk='v1',policy='read-check';
const src=content=>({path:'/logic.ts',content});
const adder=body=>src('export function add(a:number,b:number){'+body+'}');
const native=adder('return a+b;');
const good=src('export '+decimalSum.toString().replace('decimalSum','add'));
const files=[native,{path:'/weak.test.ts',content:'// Only whole numbers'}];
let root;
const check=(proposal,extra={})=>independentVerifier(root,workspace,['/logic.ts'])({
    files,proposal:[proposal],sdk,policy,suitePassed:true,guard:jest.fn(),...extra,
});
beforeEach(()=>{
    root=fs.mkdtempSync(path.join(os.tmpdir(),'fdo-independent-'));
    install(root,workspace,roseContract());
});
afterEach(()=>fs.rmSync(root,{recursive:true,force:true}));

test.each([
    ['native drift',native],
    ['hardcoded visible examples',adder('return a===0.1 && b===0.2 ? 0.3 : a+b;')],
    ['blanket rounding',adder('return Number((a+b).toPrecision(15));')],
])('an implementation that passes a weak control still fails independent checks for %s',async(label,proposal)=>{
    const report=await check(proposal);
    expect(report.status).toBe('failed');
    expect(report.criteria.some(row=>row.status==='failed')).toBe(true);
    expect(JSON.stringify(report)).not.toMatch(/9\.876543|1\.0000000000000002|BigInt|decimalSum/);
});
test('seeded checks replay, bind the code and contract, and survive a new issue taking the task slot',async()=>{
    const report=await check(good);
    expect(independentSchema.parse(report)).toEqual(await check(good));
    expect(report.status).toBe('passed');
    expect(report.criteria[0]).toMatchObject({baseline:'failed',status:'passed'});
    const context={workspace,sdk,policy,files};
    const validate=(ctx=context,draft=[good])=>assertIndependentCurrent(root,ctx,report,draft);
    validate();
    for (const change of [{workspace:'elsewhere'},{sdk:'other'},{policy:'new'},{files:[native,{...files[1],content:'different'}]}])
        expect(()=>validate({...context,...change})).toThrow(/stale/);
    expect(()=>validate(context,[native])).toThrow(/stale/);
    saveIndependentReceipt(root,workspace,'one',report);
    checkIssueReceipt(root,context,'one',[good],report.revision);
    checkIssueReceipt(root,{...context,files:[good,files[1]]},'one',undefined,report.revision);
    expect(()=>checkIssueReceipt(root,context,'another',[good],report.revision)).toThrow();
    install(root,workspace,roseContract(27));
    expect(()=>validate()).toThrow(/stale/);
});
test('a separate Unicode reference rejects lossy text transformations and never exposes its probes',async()=>{
    install(root,workspace,textContract());
    const reverse=body=>src('export function reverse(text:string){return '+body+';}');
    const data={files:[reverse('text')]};
    const ok=await check(reverse('Array.from(text).reverse().join("")'),data);
    expect(ok.status).toBe('passed');
    expect(JSON.stringify(ok)).not.toContain('private-probe');
    expect((await check(reverse('text.trim().split("").reverse().join("")'),data)).status).toBe('failed');
});
test('no private code runs before a complete protected suite or without permission',async()=>{
    const guard=jest.fn();
    expect((await check(good,{suitePassed:false,guard})).status).toBe('blocked');
    expect(guard).not.toHaveBeenCalled();
    await expect(check(good,{guard:()=>{throw Error('Permission changed');}})).rejects.toThrow('Permission changed');
    const verify=independentVerifier(root,workspace,['/logic.ts']);
    install(root,workspace,textContract());
    expect((await verify({files,proposal:[good],sdk,policy,guard})).status).toBe('stale');
    expect(guard).not.toHaveBeenCalled();
    expect((await independentVerifier(root,'missing',[] )({files,proposal:[good],sdk,policy})).status).toBe('skipped');
    install(root,workspace,{bad:true});
    expect((await check(good)).status).toBe('blocked');
});
test('a timeout, unavailable dependency or attempted host mutation cannot earn a pass or change the host',async()=>{
    const before=JSON.stringify(files);
    expect((await check(adder('for(;;){}'),{remainingMs:600})).status).toBe('inconclusive');
    expect((await check(src('import {writeFile} from "node:fs"; export function add(){return 0}'))).status).toBe('inconclusive');
    const marker=path.join(root,'marker');
    const draft=adder('globalThis.polluted=true;process.getBuiltinModule("fs").writeFileSync('+JSON.stringify(marker)+',"bad");return a+b;');
    expect((await check(draft)).status).toBe('failed');
    expect(fs.existsSync(marker)).toBe(false);
    expect(globalThis.polluted).toBeUndefined();
    expect(JSON.stringify(files)).toBe(before);
});
