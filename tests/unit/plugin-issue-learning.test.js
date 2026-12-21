/** @jest-environment node */
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import limits from '../../src/utils/persistence/codingMemoryLimits.cjs';
import {createCodingMemory} from '../../src/utils/persistence/codingMemory';
import {openCodingMemoryDatabase} from '../../src/utils/persistence/codingMemoryDatabase.cjs';
import {fingerprintWorkspaceFiles} from '../../src/components/editor/utils/workspaceFingerprint';
import {observeRepair} from '../../src/components/editor/utils/repairOutcome';
import {publishingFixture} from '../helpers/publishingFixture';

jest.mock('../../src/utils/persistence/osProtection', () => ({
    encryptDiagnostic: jest.fn(value => Buffer.from(JSON.stringify(value))),
    decryptDiagnostic: data => JSON.parse(Buffer.from(data)),
}));

const source = {path:'/private-logic.ts', content:'export const x = 1;'};
const changed = {...source,content:'export const x = 2;'};
const testFile = {path:'/private.test.ts',content:"import {x} from './private-logic'; test('SECRET CASE', () => assert.equal(x,2));"};
const other = Object.entries(publishingFixture()).map(([name,content]) => ({path:'/'+name,content}));
const before = [...other,source,testFile];
const files = [...other,changed,testFile];
let issues, directory, db, receipt, invoke, memory, skills, sdk, capture;
const read = () => memory({op:'read'});
const view = () => memory({op:'issueLearning',files});
const update = async command => memory({...command, token:(await read()).token});
const hints = async (extra = {}) => (await memory({op:'regressionHints',targets:[source.path],files,
    tests:[testFile],assistantId:'coder',...extra})).hints;
const pass = {passes:1,failures:0};
const issue = () => {
    const record = {id:randomUUID(), number:issues.length+1, status:'needs_review', revision:4,
        relativePaths:['private-logic.ts'],expected:'PRIVATE EXPECTATION',evidenceRefs:[{id:randomUUID()}],
        attempts:[{id:randomUUID(),status:'completed',taskLink:'linked'}],activity:[]};
    issues.push(record);
    return record;
};
const close = item => {
    item.status = 'closed';
    item.verifiedRevision = item.revision++;
    item.activity.push({actor:'developer',attemptId:item.attempts.at(-1).id,toStatus:'closed',
        revision:item.revision,workspaceRevision:fingerprintWorkspaceFiles(files)});
};
const reopen = item => {
    item.status = 'open';
    item.activity.push({fromStatus:'closed',toStatus:'open',revision:++item.revision});
    delete item.verifiedRevision;
};
async function record(item, tests = 'passed') {
    const rejected = tests === 'failed';
    const attemptId = item.attempts.at(-1).id;
    const accepted = await memory({op:'accepted',capture,before,changes:[changed],issueId:item.id,attemptId,
        assistantId:'coder',step:'workspace',task:attemptId,protectedTests:true,scoped:true});
    if (!accepted.id) return accepted;
    const checked = await memory({op:'checked',capture,id:accepted.id,revision:accepted.revision,
        rejected,checks:{build:'passed',types:'passed',tests},runs:[{path:testFile.path,passed:!rejected}]});
    if (rejected) return checked;
    return memory({op:'applied',capture,id:checked.id,revision:checked.revision,files});
}
beforeEach(async () => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(),'fdo-issue-learning-'));
    db = openCodingMemoryDatabase(path.join(directory,'memory.sqlite'));
    issues = []; skills = []; sdk = 'b'.repeat(64);
    receipt = {issues:()=>issues, evidence:()=>['PRIVATE SCREENSHOT',1]};
    invoke = createCodingMemory({request:db.execute},{publish:()=>({errors:[],valid:true}),
        host:()=>'1.0.0',sdk:()=>sdk,skills:()=>skills});
    memory = command => invoke('rose',command,receipt);
    await update({op:'configure',enabled:true});
    capture = (await update({op:'learning',enabled:true})).capture;
});
afterEach(() => {
    db.close();
    fs.rmSync(directory,{recursive:true,force:true});
    delete global.window;
});

test('a rejected attempt and a verified repair remain distinct through duplicate events, reopen and revalidation', async () => {
    const item = issue();
    expect((await record(item,'failed')).id).toBeTruthy();
    item.attempts.push({id:randomUUID(),status:'completed',taskLink:'linked'});
    await record(item);
    expect(await hints()).toEqual({[testFile.path]:{passes:0,failures:1}});
    expect((await view()).counts).toMatchObject({issues:1,attempts:2,verified:0,failed:1});
    close(item);
    await record(item);
    for (let i=0;i<2;i++) expect((await view()).counts.verified).toBe(1);
    expect(await hints()).toEqual({[testFile.path]:{passes:1,failures:1}});
    expect((await read()).entries).toHaveLength(2);
    expect(JSON.stringify((await read()).entries)).not.toMatch(/PRIVATE|private-logic|\.test\.ts|SECRET CASE/);
    reopen(item);
    expect(await hints()).toEqual({[testFile.path]:{passes:0,failures:1}});
    expect((await view()).counts).toMatchObject({verified:0,reopened:1});
    close(item);
    expect((await view()).counts.verified).toBe(1);
});

test('same candidate supported by independent issues only loses the affected evidence', async () => {
    const first = issue(), second = issue();
    await record(first);
    const entry = await record(second);
    close(first); close(second);
    expect(await hints()).toEqual({[testFile.path]:{passes:2,failures:0}});
    reopen(first);
    expect(await hints()).toEqual({[testFile.path]:pass});
    await update({op:'status',id:entry.id,disabled:true});
    expect(await hints()).toEqual({});
    await update({op:'forget',id:entry.id});
    expect(second.status).toBe('closed');
    expect((await view()).counts.verified).toBe(0);
});

test('withdrawn evidence, revoked skills, stale code and disabled learning invalidate suggestions before retrieval', async () => {
    const item = issue();
    await record(item); close(item);
    expect(await hints()).toEqual({[testFile.path]:pass});
    expect(await hints({files:before})).toEqual({});
    skills = [{name:'extra',content:'unexpected'}];
    expect(await hints()).toEqual({});
    skills = []; sdk = 'f'.repeat(64);
    expect(await hints()).toEqual({});
    sdk = 'b'.repeat(64);
    receipt.evidence = () => undefined;
    expect(await hints()).toEqual({});
    expect((await view()).lessons[0].reason).toMatch(/unavailable/);
    receipt.evidence = () => ['PRIVATE SCREENSHOT',1];
    item.evidenceRefs = [];
    expect(await hints()).toEqual({});
    expect((await invoke('finops',{op:'issueLearning',files},receipt)).lessons).toBeUndefined();
    await update({op:'learning',enabled:false});
    expect(await hints()).toEqual({});
    expect((await view()).reason).toMatch(/off/);
    expect(item.status).toBe('closed');
});

test('test skips, stops, repeated failures and zero attempts have explicit denominators', async () => {
    expect((await view()).counts.attempts).toBe(0);
    const item = issue();
    await record(item,'not-run'); close(item);
    const other = issue();
    other.attempts = ['failed','failed','stopped'].map(status => ({status,id:randomUUID()}));
    expect((await view()).counts).toMatchObject({issues:2,attempts:4,stopped:1,recurring:1,verified:0,failed:2});
    expect(await hints()).toEqual({});
});

test('a full workspace explicitly skips recording and keeps issue verification independent', async () => {
    for (let i = 0; i < limits.entries; i++) {
        const result = await update({op:'create',kind:'decision',text:'Manual choice '+i,evidence:'Developer'});
        expect(result.error).toBeUndefined();
    }
    const item = issue();
    expect((await record(item)).skipped).toMatch(/full/);
    close(item);
    expect(await view()).toMatchObject({skipped:'Workspace memory is full',counts:{issues:1,verified:0}});
    expect(item.status).toBe('closed');
    expect(await hints()).toEqual({});
});

test('the renderer records a linked outcome without acquiring approval authority', async () => {
    const item = issue();
    global.window = {electron:{aiCodingAgent:{memory}}};
    const observer = observeRepair({requestId:item.attempts[0].id,issueId:item.id,assistantId:'coder',
        repairPaths:[source.path]},'workspace',before,[changed],true);
    observer.checked(['types','tests','build'].map(id => ({id,status:'passed'})),false,undefined,[{path:testFile.path,passed:true}]);
    observer.applied(files);
    await new Promise(resolve => setImmediate(resolve));
    expect((await read()).entries[0].history.at(-1).outcome.issue.id).toBe(item.id);
    expect(await hints()).toEqual({});
    close(item);
    expect(await hints()).toEqual({[testFile.path]:pass});
    await memory({op:'regression',capture,files,restored:before,reason:'reverted'});
    expect(await hints()).toEqual({});
});
