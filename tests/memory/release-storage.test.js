/** @jest-environment node */
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import memory from '../../src/utils/persistence/codingMemoryDatabase.cjs';

// The worker stores opaque host-encrypted bytes. These synthetic byte strings
// test the transaction boundary independently from envelope/runner validation.
const scope='draft-a', peer='draft-b';
const original=Buffer.from('synthetic-original');
const payload=Buffer.from('synthetic-measurement');
let file,request,id;

function worker(operation,args,now=Date.now()) {
    const db=memory.openCodingMemoryDatabase(file);
    try { return db.execute(operation,args,now); }
    finally { db.close(); }
}
function sql(fn,filename=file) {
    const db=new DatabaseSync(filename);
    try { return fn(db); }
    finally { db.close(); }
}
function snapshot(filename=file) {
    return sql(db=>({
        version:db.prepare('PRAGMA user_version').get().user_version,
        workspaces:db.prepare('SELECT * FROM workspaces ORDER BY scope').all(),
        entries:db.prepare('SELECT * FROM entries ORDER BY scope,id').all(),
    }),filename);
}
const read=target=>worker('read',{scope:target});
const write=(op,data,target=scope,now)=>expect(worker(op,{scope:target,token:read(target).token,...data},now)).toBe('ok');
const commit=(override={},live=()=>true)=>memory.commitRelease(file,{...request,...override},live);

beforeEach(()=>{
    file=path.join(fs.mkdtempSync(path.join(os.tmpdir(),'release-memory-')),'memory.sqlite');
    id=randomUUID();
    for (const target of [scope,peer]) {
        write('configure',{enabled:true},target);
        write('learning',{enabled:true},target);
        write('create',{id,payload:original,days:30},target,Date.now()-86400000);
        write('publishLesson',{id,payload:Buffer.from('synthetic-library-grant')},target);
    }
    const {token,capture}=read(scope);
    request={scope,token,capture,id,original,payload,expires:Date.now()+30000,storage:memory.storageIdentity(file)};
});
afterEach(()=>fs.rmSync(path.dirname(file),{recursive:true,force:true}));

test('a missing file is never created by a delayed result',()=>{
    fs.unlinkSync(file);
    expect(commit()).toBe(false);
    expect(fs.existsSync(file)).toBe(false);
});

test('an exact replacement database cannot inherit the old approval',()=>{
    const before=snapshot();
    const moved=file+'.old';
    fs.renameSync(file,moved);
    fs.copyFileSync(moved,file);
    expect(commit()).toBe(false);
    expect(snapshot()).toEqual(before);
    expect(snapshot(moved)).toEqual(before);
});

test('the original storage identity must survive until the final commit',()=>{
    const before=snapshot();
    const moved=file+'.old';
    fs.copyFileSync(file,file+'.copy');
    const swap=jest.fn(()=>{
        fs.renameSync(file,moved);
        fs.renameSync(file+'.copy',file);
        return true;
    });
    expect(commit({},swap)).toBe(false);
    expect(swap).toHaveBeenCalledTimes(1);
    expect(snapshot()).toEqual(before);
    expect(snapshot(moved)).toEqual(before);
});

test('a future schema refuses stale writers without changing either scope',()=>{
    sql(db=>db.exec('PRAGMA user_version=5'));
    const before=snapshot();
    expect(commit()).toBe(false);
    expect(snapshot()).toEqual(before);
});

test('v4 CAS rotates only the chosen token and drops only its grant without renewing retention',()=>{
    const before=snapshot();
    expect(before.version).toBe(4);
    const live=jest.fn(()=>true);
    expect(commit({},live)).toBe(true);
    expect(live).toHaveBeenCalledTimes(1);
    const after=snapshot();
    const [local,other]=after.workspaces;
    expect(local.token).not.toBe(request.token);
    expect(local).toEqual({...before.workspaces[0],token:local.token});
    expect(other).toEqual(before.workspaces[1]);
    expect(after.entries[0]).toEqual({...before.entries[0],payload:new Uint8Array(payload),contribution:null});
    expect(after.entries[1]).toEqual(before.entries[1]);
    expect(after.version).toBe(4);
    expect(read(scope)).toMatchObject({token:local.token,capture:request.capture,count:1});
    expect(commit()).toBe(false);
    expect(snapshot()).toEqual(after);
});

test('v3 files reject direct writes, worker upgrade preserves age and a fresh check can commit',()=>{
    sql(db=>db.exec(`DROP INDEX contributions;
        ALTER TABLE entries DROP COLUMN contribution;
        ALTER TABLE workspaces DROP COLUMN subscriptions;
        PRAGMA user_version=3`));
    const legacy=snapshot();
    expect(commit()).toBe(false);
    expect(snapshot()).toEqual(legacy);
    const reopened=read(scope);
    expect(reopened.rows[0]).toMatchObject({updated:legacy.entries[0].updated,expires:legacy.entries[0].expires,
        payload:legacy.entries[0].payload,contribution:null});
    expect(snapshot().version).toBe(4);
    expect(commit({token:reopened.token,capture:reopened.capture,storage:memory.storageIdentity(file)})).toBe(true);
    expect(read(scope).rows[0]).toMatchObject({updated:legacy.entries[0].updated,expires:legacy.entries[0].expires});
});

test('discovery review and consolidation group survive without renewing expiry',()=>{
    const second=randomUUID();
    write('create',{id:second,payload:Buffer.from('independent')});
    write('combine',{ids:[id,second]});
    write('discovery',{payload:Buffer.from('opaque-review'),expires:request.expires});
    const fresh=read(scope);
    expect(commit({token:fresh.token})).toBe(true);
    const updated=read(scope);
    expect(updated.discovery).toEqual(fresh.discovery);
    expect(updated.count).toBe(1);
    expect(updated.rows).toEqual(fresh.rows.map(row=>row.id!==id ? row :
        {...row,contribution:null,payload:new Uint8Array(payload)}));
});

test.each([
    ['storage identity',{storage:undefined}],
    ['capture',{capture:randomUUID()}],
    ['capture absent',{capture:null}],
    ['token',{token:randomUUID()}],
    ['scope',{scope:peer}],
    ['id',{id:randomUUID()}],
    ['source bytes',{original:Buffer.from('other')}],
    ['deadline missing',{expires:undefined}],
    ['deadline expired',{expires:0}],
    ['unbounded deadline',{expires:Infinity}],
])('CAS rejects a mismatched %s without a mutation',(_,override)=>{
    const before=snapshot();
    expect(commit(override)).toBe(false);
    expect(snapshot()).toEqual(before);
});

test.each([
    ['learning disabled',()=>write('learning',{enabled:false})],
    ['learning rotated',()=>{write('learning',{enabled:false});write('learning',{enabled:true});}],
    ['workspace disabled',()=>write('configure',{enabled:false})],
    ['workspace disabled without a token change',()=>sql(db=>db.prepare('UPDATE workspaces SET enabled=0 WHERE scope=?').run(scope))],
    ['forgotten entry',()=>write('forget',{id})],
    ['changed token, same bytes',()=>write('revise',{id,payload:original,preserve:true})],
    ['changed bytes, same token',()=>sql(db=>db.prepare('UPDATE entries SET payload=? WHERE scope=?')
        .run(Buffer.from('competing-verdict'),scope))],
    ['expired entry',()=>sql(db=>db.prepare('UPDATE entries SET expires=? WHERE scope=?').run(Date.now(),scope))],
])('a late result cannot undo %s',(_,change)=>{
    change();
    const before=snapshot();
    expect(commit()).toBe(false);
    expect(snapshot()).toEqual(before);
});

test('an unrelated workspace edit cannot retire the live ticket',()=>{
    write('revise',{id,payload:Buffer.from('peer-change'),preserve:true},peer);
    const before=snapshot();
    expect(commit()).toBe(true);
    const after=snapshot();
    expect(after.entries[1]).toEqual(before.entries[1]);
    expect(after.workspaces[1]).toEqual(before.workspaces[1]);
});

test('an exact deadline during final host validation rolls back both updates',()=>{
    const before=snapshot();
    const clock=jest.spyOn(Date,'now');
    try {
        expect(commit({},()=>{
            clock.mockReturnValue(request.expires);
            return true;
        })).toBe(false);
    } finally { clock.mockRestore(); }
    expect(snapshot()).toEqual(before);
});

test('revocation or a validation exception inside the transaction rolls back both updates',()=>{
    const before=snapshot();
    expect(commit({},()=>false)).toBe(false);
    expect(snapshot()).toEqual(before);
    expect(()=>commit({},()=>{throw Error('lost owner');})).toThrow('lost owner');
    expect(snapshot()).toEqual(before);
    expect(commit()).toBe(true);
});

test.each(['BEGIN IMMEDIATE','BEGIN'])('SQLite contention (%s) cannot publish a delayed result',begin=>{
    const before=snapshot();
    sql(db=>{
        db.exec(begin+'; SELECT token FROM workspaces');
        const live=jest.fn(()=>true);
        expect(()=>commit({},live)).toThrow(/locked/);
        // A separate reader permits both writes but prevents COMMIT.
        expect(live).toHaveBeenCalledTimes(begin==='BEGIN'?1:0);
    });
    expect(snapshot()).toEqual(before);
    expect(commit()).toBe(true);
});

test('the worker pins its opened file through spawn even when an identical clone replaces the pathname',()=>{
    const db=memory.openCodingMemoryDatabase(file);
    const start=jest.fn(()=>true);
    try {
        const stored=db.execute('read',{scope,pinStorage:true});
        expect(stored.storage).toBe(request.storage);
        expect(memory.startRelease(file,request,start)).toBe(true);
        expect(memory.startRelease(file,{...request,original:payload},start)).toBe(false);
        expect(memory.startRelease(file,{...request,capture:randomUUID()},start)).toBe(false);
        fs.renameSync(file,file+'.prior');
        fs.copyFileSync(file+'.prior',file);
        const {storage}=db.execute('read',{scope,pinStorage:true});
        expect(memory.startRelease(file,{...request,storage},start)).toBe(false);
        expect(start).toHaveBeenCalledTimes(1);
    } finally { db.close(); }
});
