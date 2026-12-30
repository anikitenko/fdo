/** @jest-environment node */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {workspaceRevision} from '../../src/utils/ai/gateway/coreTasks';
import {independentSchema} from '../../src/utils/ai/gateway/independentVerification';
import {measuredControl} from '../../src/utils/persistence/revalidation';
import {checkPublishingWorkspace} from '../../src/utils/plugins/publishing/publishingWorkspace';
import {releaseControl,controlSource,selectedArtifact,controlEnvironment,measureRelease}
    from '../../src/utils/plugins/publishing/releaseControl';
const {fixture} = require('../../src/utils/plugins/publishing/releaseControl/oracle.cjs');
const build = require('../../scripts/build-release-control.cjs');

const directory = fs.mkdtempSync(path.join(os.tmpdir(),'release-scanners-'));
const affected = path.join(directory,'affected');
const fixed = path.join(directory,'fixed');
beforeAll(()=>{
    const built = build(directory);
    expect(built).toEqual({affected:releaseControl.affected.digest,fixed:releaseControl.fixed.digest});
});
afterAll(()=>fs.rmSync(directory,{recursive:true,force:true}));

test('the actual protected publishing check needs the workaround on the original host',()=>{
    const {before,after}=controlSource(fixture());
    expect(checkPublishingWorkspace(before)).toMatchObject({valid:false,errors:[expect.stringMatching(/^MISSING_FEATURE: .*pluginDoctorReport/)]});
    expect(checkPublishingWorkspace(after)).toMatchObject({valid:true,errors:[]});
    expect(controlSource(after)).toBeUndefined();
    expect(controlSource([...before,before[0]])).toBeUndefined();
    expect(controlSource([...before,null])).toBeUndefined();
    const manifest=JSON.parse(before[1].content);
    manifest.fdo.compatibility.features=[];
    expect(controlSource([before[0],{...before[1],content:JSON.stringify(manifest)}])).toBeUndefined();
    const nested='{"source":"index.ts","fdo":{"compatibility":{}},"data":'+'['.repeat(12000)+']'.repeat(12000)+'}';
    expect(controlSource([before[0],{...before[1],content:nested}])).toBeUndefined();
    expect(after[0]).toEqual(before[0]);
});

test('one unchanged oracle checks two actual builds, with an unguarded negative control',async()=>{
    const original=fixture();
    const {after}=controlSource(original);
    const measured=await measureRelease(affected,original);
    const rechecked=await measureRelease(fixed,original);
    expect(selectedArtifact(affected)).toEqual(releaseControl.affected);
    expect(selectedArtifact(fixed)).toEqual(releaseControl.fixed);
    expect(measured.environment).not.toBe(rechecked.environment);
    for (const [report,artifact,staged] of [[measured,releaseControl.affected,after],[rechecked,releaseControl.fixed,original]]) {
        expect(independentSchema.parse(report)).toEqual(report);
        expect(report).toMatchObject({
            revision:releaseControl.oracle,reason:'measured',status:'passed',
            environment:controlEnvironment(artifact),baseline:workspaceRevision(original),staged:workspaceRevision(staged),
        });
        expect(report.criteria).toEqual(releaseControl.criteria.map((criterion,i)=>({...criterion,
            baseline:i===0 && report===measured?'failed':'passed',status:'passed'})));
    }
    expect(original).toEqual(fixture());
});

test('unchanged names cannot authorize substituted bytes or unsupported source',async()=>{
    const directoryCopy=path.join(directory,'changed');
    fs.mkdirSync(directoryCopy);
    const file=path.join(directoryCopy,'control.cjs');
    const bytes=fs.readFileSync(path.join(fixed,'control.cjs'));
    bytes[bytes.length-1]^=1;
    fs.writeFileSync(file,bytes);
    expect(selectedArtifact(directoryCopy)).toBeUndefined();
    expect(await measureRelease(directoryCopy,fixture())).toBeUndefined();
    fs.unlinkSync(file);
    fs.symlinkSync(path.join(fixed,'control.cjs'),file);
    expect(selectedArtifact(directoryCopy)).toBeUndefined();
    const input=fixture();
    input[0].content+='// substituted';
    expect(await measureRelease(fixed,input)).toBeUndefined();
    expect(await measureRelease(fixed,controlSource(fixture()).after)).toBeUndefined();
});

test('an interrupted or withdrawn check cannot yield a measurement',async()=>{
    const controller=new AbortController();
    const pending=measureRelease(fixed,fixture(),{signal:controller.signal});
    controller.abort();
    expect(await pending).toBeUndefined();
    expect(await measureRelease(fixed,fixture(),{signal:controller.signal})).toBeUndefined();
    expect(await measureRelease(fixed,fixture(),{timeoutMs:1})).toBeUndefined();
    expect(await measureRelease(fixed,fixture(),{current:()=>false})).toBeUndefined();
    let live=true;
    const reading=measureRelease(fixed,fixture(),{current:()=>live});
    live=false;
    expect(await reading).toBeUndefined();
});

describe('release measurement binding',()=>{
    const {before,after}=controlSource(fixture());
    const {oracle,criteria,id:runner}=releaseControl;
    const binding={
        source:workspaceRevision(before),workaround:workspaceRevision(after),oracle,criteria,runner,
        environment:controlEnvironment(releaseControl.fixed),affected:false,
    };
    const prior={...binding,environment:controlEnvironment(releaseControl.affected),affected:true};
    let baseline,measurement;
    beforeAll(async()=>{
        baseline=await measureRelease(affected,before);
        measurement=await measureRelease(fixed,before);
    });

    test('each report qualifies only its own artifact, source pair and protected oracle',()=>{
        expect(oracle).toBe('42ceec3e31b93c3fd77ae22c7fd1262707f0863995ccc3b78cc58d0675690d85');
        expect(measuredControl(measurement,binding)).toBe(true);
        expect(measuredControl(baseline,prior)).toBe(true);
        expect(measuredControl(baseline,binding)).toBe(false);
        expect(measuredControl(measurement,prior)).toBe(false);
        expect(measuredControl(measurement,{...binding,workaround:binding.source})).toBe(false);
        const wrongBaseline=baseline.criteria.map(row=>({...row,baseline:'passed'}));
        expect(measuredControl({...baseline,criteria:wrongBaseline},prior)).toBe(false);
    });

    test.each([
        ['source','standalone-source-module'],['environment',prior.environment],['revision','a'.repeat(64)],
        ['staged',binding.workaround],['baseline',binding.workaround],['reason','changed'],
        ['status','skipped'],['status','inconclusive'],['status','blocked'],['status','failed'],
        ['timeoutMs',0],['timeoutMs',3001],['timeoutMs',undefined],
    ])('rejects %s = %s',(key,value)=>{
        expect(measuredControl({...measurement,[key]:value},binding)).toBe(false);
    });

    test.each([
        ['substitution',rows=>[{...rows[0],name:'Another guarded call'},...rows.slice(1)]],
        ['duplicate',rows=>[rows[0],rows[0],rows[2]]],
        ['order',rows=>[...rows].reverse()],
        ['partial',rows=>rows.slice(0,-1)],
        ['different mode',rows=>[{...rows[0],kind:'property'},...rows.slice(1)]],
        ['test count',rows=>[{...rows[0],count:2},...rows.slice(1)]],
        ['empty',rows=>[]],
        ['skipped',rows=>rows.map(row=>({...row,status:'skipped'}))],
        ['failed control',rows=>[rows[0],{...rows[1],status:'failed'},rows[2]]],
        ['stale original',rows=>[rows[0],rows[1],{...rows[2],baseline:'stale'}]],
    ])('rejects criterion drift: %s',(_,change)=>{
        expect(measuredControl({...measurement,criteria:change(measurement.criteria)},binding)).toBe(false);
    });
});
