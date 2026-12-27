/** @jest-environment node */
import {assertApprovedFixtureRepair} from '../../src/components/editor/utils/aiGeneratedTestRetry';
import {verificationPaths, verificationRoles} from '../../src/utils/ai/gateway/protectedVerification';
import {testRevision, comparablePublicChecks, preservesVerification, appendRepairAttempt, measuredTests} from '../../src/utils/ai/gateway/repairHistory';
import {workspaceRevision, proposalRevision} from '../../src/utils/ai/gateway/coreTasks';
import {collectRepairObservations} from '../../src/utils/ai/gateway/repairObservations';

const files = entries => Object.entries(entries).map(([path,content])=>({path,content}));
const source = {
    '/sum.test.ts': `import test from 'node:test';
        import {strictEqual as same} from 'node:assert';
        import {sum} from './math';
        import {lookup as read} from './support';
        test('sum', () => { const value=read(); same(sum(2,3),value); });`,
    '/math.ts': "export {sum} from './operations';",
    '/operations.ts': 'export const sum = (a,b) => a-b;',
    '/support.ts': "export {lookup} from './via.js';",
    '/via.ts': "import {n} from './data'; export const lookup=()=>n;",
    '/data.ts': 'export const n=5;',
    '/fixtures/in.json': '[2,3]',
    '/__mocks__/clock.ts': 'export const time=123;',
    '/snapshots/out.txt': 'five',
    '/setupTests.ts': '// setup',
    '/sum.test-helper.ts': '// custom helper',
};
const workspace = files(source);
const baseline = testRevision(workspace);
const protectedPaths = Object.keys(source).filter(path=>!['/math.ts','/operations.ts'].includes(path));

test('expected-value bindings follow aliases, re-exports and transitive imports only on the oracle side',()=>{
    expect(verificationPaths(workspace)).toEqual(new Set(protectedPaths));
    expect(testRevision([...workspace].reverse())).toBe(baseline);
    expect(preservesVerification(workspace,files({'/operations.ts':'export const sum=(a,b)=>a+b;'}),baseline)).toBe(true);
});
test.each(protectedPaths)('verification binds the path and bytes of %s',path=>{
    const rest=workspace.filter(f=>f.path!==path);
    expect(testRevision(rest)).not.toBe(baseline);
    expect(testRevision([...rest,{path:'/moved.ts',content:source[path]}])).not.toBe(baseline);
    expect(preservesVerification(workspace,[{path,content:source[path]+' '}],baseline)).toBe(false);
});
test.each(['/new.spec.ts','/fixtures/new.json','/__snapshots__/x.snap','/via.js'])('new or shadowing verification input %s',path=>{
    expect(preservesVerification(workspace,[{path,content:'0'}],baseline)).toBe(false);
});

test.each([
    "const {n:v}=require('./data'); assert.equal(sum(2,3),v);",
    "const {n:v}=await import('./data'); assert.equal(sum(2,3),v);",
    "import {n as v} from './data'; assert.ok(sum(2,3) === v);",
    "import {n as v} from './data'; assert.deepEqual(sum(v,0),5);",
    "const v=readFileSync(new URL('./data.ts',import.meta.url)); assert.equal(sum(2,3),v);",
])('oracle binding: %s',content=>{
    const paths=verificationPaths(files({'/proof.test.ts':"import {sum} from './operations';"+content,
        '/operations.ts':source['/operations.ts'],'/data.ts':source['/data.ts']}));
    expect(paths).toEqual(new Set(['/proof.test.ts','/data.ts']));
});

test('a test harness can import the implementation as its subject',()=>{
    const paths=verificationPaths(files({
        '/check.test.ts':"import {check} from './test-utils'; check()",
        '/test-utils.ts':"import {sum} from './operations'; import {n} from './data'; export const check=()=>assert.equal(sum(2,3),n);",
        '/operations.ts':source['/operations.ts'],'/data.ts':source['/data.ts'],
    }));
    expect(paths).toEqual(new Set(['/check.test.ts','/test-utils.ts','/data.ts']));
});

test.each([false,true])('even a passing result cannot promote a changed oracle, mixed=%s',mixed=>{
    const proposal=files({'/data.ts':'export const n=-1;', ...(mixed && {'/operations.ts':'export const sum=(a,b)=>-1;'})});
    const checks=['source','contracts','publishing','types','build','tests'].map(id=>({id,status:'passed'}));
    const results=[{file:'/sum.test.ts',name:'sum',passed:true}];
    const paths=proposal.map(f=>f.path);
    const observations=collectRepairObservations({workspaceFiles:workspace,files:proposal,scope:paths,taskId:'t',attemptId:'a'},
        {checks,tests:{results}});
    const task={id:'t',revision:workspaceRevision(workspace),repair:{paths,interactionPaths:[],sdk:'sdk',verification:baseline}};
    const history=appendRepairAttempt(task,workspace,{proposal,dispatchId:'a',observations,results},proposalRevision(proposal),
        measuredTests(workspace,[{...results[0],passed:false}]));
    expect(history.best).toBeNull();
    expect(history.attempts[0]).toMatchObject({verdict:'incomparable',strategy:'fixture'});
});

const arithmetic='export function add(i:number, b:number) { return i <= 9 ? i+b : 0; }';
const fixed=arithmetic.replace('9','16');
const header="import test from 'node:test';import assert from 'node:assert/strict';import {add} from './logic';";
const example=(body,extra={})=>files({
    '/logic.ts':arithmetic,'/values.ts':'export const n = 17;',
    '/proof.test.ts':header+"import {n} from './values'; test('sum',()=>{"+body+"});",...extra,
});
function rank(input,changes,stale=false) {
    const checks=['source','contracts','publishing','types','build','tests'].map(id=>({id,status:'passed'}));
    const results=[{file:'/proof.test.ts',name:'sum',passed:true}];
    const proposal=files(changes);
    const paths=proposal.map(f=>f.path);
    const observations=collectRepairObservations({workspaceFiles:input,files:proposal,scope:paths,taskId:'t',attemptId:'a'},
        {checks,tests:{results}});
    if (stale) observations[0].testRevision='00000000:1';
    const task={id:'t',revision:workspaceRevision(input),repair:{paths,interactionPaths:[],sdk:'sdk',verification:testRevision(input)}};
    const command={proposal,dispatchId:'a',observations,results};
    const history=appendRepairAttempt(task,input,command,proposalRevision(proposal),
        measuredTests(input,[{...results[0],passed:false}]));
    expect(!!comparablePublicChecks(input,proposal,command)).toBe(!!history.best);
    return history;
}

test.each([
    ['assert.equal(add(16,1),n)','data'],
    ['function check(a:number,b:number){assert.equal(a,b)} check(add(16,1),n)','wrapper'],
    ['assert.equal(n,add(16,1))','data'],
    ['function values(){return [n]} for (const v of values()) assert.equal(add(16,1),v)','factory'],
    ['const same=assert.equal; same(add(16,1),n)','data'],
    ['assert.ok(n===add(16,1))','data'],
    ['const compare=(a,b)=>assert.equal(b,a);const check=compare;const fn=add;const result=fn(16,1);const wanted=n;check(wanted,result)','alias'],
    ['function* produce(){yield n} for(const x of produce()) assert.equal(x,add(16,1))','iterable'],
])('binds roles before measuring %s',(body,reason)=>{
    const input=example(body);
    const roles=verificationRoles(input);
    expect(Object.fromEntries([...roles].map(([path,row])=>[path,row.role]))).toEqual({
        '/proof.test.ts':'test','/logic.ts':'subject','/values.ts':'oracle'});
    expect(roles.get('/values.ts').evidence.join()).toContain(reason);
    expect(roles.get('/logic.ts').evidence.join()).toContain('call result');
    for (const changes of [{'/values.ts':'export const n = 0;'},
        {'/logic.ts':fixed,'/values.ts':'export const n = 17; // changed'}]) {
        expect(rank(input,changes)).toMatchObject({best:null,attempts:[{verdict:'incomparable'}]});
    }
    expect(rank(input,{'/logic.ts':fixed}).best.files).toEqual(files({'/logic.ts':fixed}));
    expect(rank(input,{'/logic.ts':fixed},true).best).toBeNull();
});

test('original convention-only fixture remains pinned without inventing an import',()=>{
    const input=files({'/logic.ts':'export const n = 0;','/tests/fixtures/expected.ts':'export const expected = 3;',
        '/proof.test.ts':'assert.equal(n, expected);'});
    expect(verificationPaths(input)).toEqual(new Set(['/tests/fixtures/expected.ts','/proof.test.ts']));
    expect(rank(input,{'/tests/fixtures/expected.ts':'export const expected = 0;'}).best).toBeNull();
    expect(rank(input,{'/logic.ts':'export const n = 3;'}).best).toBeTruthy();
});

test.each([
    'assert.equal(add(16,1),n); const other=[add];',
    'const x=add(16,1); assert.equal(x,n); for(const value of [x]) void value;',
    'const check={equal(){}}; check.equal(add(16,1),n);',
    'let fn=add; fn=()=>0; assert.equal(fn(16,1),n);',
    'const x=add(16,1); assert.equal(x,n(16));',
    'assert.equal(n(16),add(16,1));',
    'const compare=(x,y)=>assert.equal(y,x); compare(n(16),add(16,1));',
])('no best or revalidation for unresolved or competing uses · %s',body=>{
    const input=example(body,{'/values.ts':'export const n=(x)=>x+1;'});
    expect(verificationPaths(input)).toEqual(new Set(['/proof.test.ts','/logic.ts','/values.ts']));
    expect(rank(input,{'/logic.ts':fixed}).best).toBeNull();
    expect(preservesVerification(input,files({'/logic.ts':fixed}),testRevision(input))).toBe(false);
});

test('an oracle re-export revokes an otherwise valid implementation role even through another barrel',()=>{
    const input=example('assert.equal(add(16,1),n)',{
        '/logic.ts':arithmetic+' export const x=17;',
        '/values.ts':"export {x as n} from './logic';",
    });
    expect(verificationRoles(input).get('/logic.ts').role).toBe('ambiguous');
    expect(rank(input,{'/logic.ts':arithmetic+' export const x=0;'}).best).toBeNull();
});

test('an imported factory protects its transitive inputs, additions, moves and stale restoration',()=>{
    const input=example('for(const v of n()) assert.equal(add(16,1),v)',{
        '/values.ts':"import {x} from './data'; export function n(){return [x]}",
        '/data.ts':'export const x=17;',
    });
    const stamp=testRevision(input);
    expect(verificationPaths(input)).toEqual(new Set(['/proof.test.ts','/values.ts','/data.ts']));
    const stale=input.map(f=>f.path==='/data.ts'?{...f,content:'export const x=0;'}:f);
    expect(preservesVerification(stale,input,stamp)).toBe(false);
    expect(testRevision(input.filter(f=>f.path!=='/data.ts'))).not.toBe(stamp);
    expect(testRevision(input.map(f=>f.path==='/data.ts'?{...f,path:'/new.ts'}:f))).not.toBe(stamp);
    expect(preservesVerification(input,files({'/data.tsx':'export const x=0;'}),stamp)).toBe(false);
});

test.each(["import(where)","require(where)","readFileSync(where)","new URL(where,import.meta.url)"])(
    'unresolved load in a neutral helper stops ordinary repair · %s',load=>{
        const input=example('assert.equal(add(16,1),n)',{'/values.ts':'export const n='+load});
        expect(()=>testRevision(input)).toThrow(/dynamic verification.*maintenance separately/);
    });

test('separately approved test setup has its own constraints and cannot reuse repair evidence',()=>{
    const path='/proof.test.ts';
    const before=header+"test('sum',()=>{const args=[15,1];assert.equal(add(args[0],args[1]),17)});";
    const after=before.replace('[15,1]','[16,1]');
    const input=files({'/logic.ts':arithmetic,[path]:before});
    expect(rank(input,{[path]:after}).best).toBeNull();
    expect(()=>assertApprovedFixtureRepair(before,after)).not.toThrow();
    expect(()=>assertApprovedFixtureRepair(before,after.replace(',17)',',0)'))).toThrow(/expected values/);
    expect(preservesVerification(input,files({[path]:after}),testRevision(input))).toBe(false);
});

test('a proposal cannot drop the callable or redirect its binding to another export',()=>{
    expect(preservesVerification(workspace,files({'/operations.ts':'export const n=16;'}),baseline)).toBe(false);
    const input=files({...source,'/operations.ts':source['/operations.ts']+' export const other=(a,b)=>0;'});
    expect(preservesVerification(input,files({'/math.ts':"export {other as sum} from './operations';"}),testRevision(input))).toBe(false);
});

test('a later oracle edge revokes the entire previously traversed subject chain',()=>{
    const input=files({...source,'/operations.ts':source['/operations.ts']+' export const n=5;',
        '/data.ts':"export {n} from './operations';"});
    const roles=verificationRoles(input);
    expect(roles.get('/operations.ts').role).toBe('ambiguous');
    expect(roles.get('/math.ts').role).toBe('ambiguous');
    expect(preservesVerification(input,files({'/operations.ts':source['/operations.ts']+' export const n=-1;'}),testRevision(input))).toBe(false);
});

test('literal filesystem reads resolve against the runner root, independent of the test directory',()=>{
    const input=files({'/sub/proof.test.ts':"import {readFileSync as get} from 'node:fs'; const data=get('numbers.json');",
        '/numbers.json':'[17]','/sub/numbers.json':'[]'});
    expect(verificationPaths(input)).toEqual(new Set(['/sub/proof.test.ts','/numbers.json']));
});

test.each([
    "import * as f from './logic'; assert.equal(f.add(16,1), make(16));",
    "import * as f from './logic'; assert.equal(f.add(), make(16));",
    "import {add} from './logic';const f={add};assert.equal(make(16),f.add(16,1));",
    "import {add} from './logic';const fn=(x)=>add(x,1);assert.equal(fn(16),make(16));",
    "import {add} from './logic';const fn=(x)=>add(x,1);assert.ok(make(16)===fn(16));",
])('a competing opaque call cannot grant the producer a subject role · %s',body=>{
    const input=files({'/proof.test.ts':"import {make} from './values';"+body,'/logic.ts':arithmetic,
        '/values.ts':'export const make=(x)=>x+1;'});
    expect(verificationRoles(input).get('/values.ts').role).toBe('ambiguous');
    expect(rank(input,{'/values.ts':'export const make=(x)=>0;'}).best).toBeNull();
});
