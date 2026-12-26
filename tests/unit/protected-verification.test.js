/** @jest-environment node */
import {verificationPaths} from '../../src/utils/ai/gateway/protectedVerification';
import {testRevision, preservesVerification, appendRepairAttempt, measuredTests} from '../../src/utils/ai/gateway/repairHistory';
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
