/** @jest-environment node */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {openPluginIssueStore} from '../../src/utils/persistence/pluginIssueStore';
import {parseIssueQueueRequest, priorityPreview, queueProgress} from '../../src/components/editor/utils/pluginIssueQueue';

let root;
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(),'fdo-queue-')); });
afterEach(() => { fs.rmSync(root,{recursive:true,force:true}); });

const open = (pluginId = 'rose', session) =>
    openPluginIssueStore({pluginId,home:'/plugins/' + pluginId},{userDataRoot:root,session});
const create = (store, title, priority = 'high') =>
    store.apply({op:'create',commandId:randomUUID(),title,priority,relativePaths:['logic.ts']}).issue;
const snapshot = items => items.map(({id,revision}) => ({id,revision}));
const progress = store => queueProgress(store.list().queue,store.list().issues);
function queue(store,action,data = {}) {
    return store.apply({op:'queue',action,expectedRevision:store.list().queue?.revision || 0,...data});
}
const update = (store,id,op,fields) => store.apply({
    commandId:randomUUID(),id,op,expectedRevision:store.get({id}).issue.revision,...fields,
});
function link(store,id,queueRevision) {
    const attempt = {id:randomUUID(),taskId:randomUUID(),taskLink:'linked',issueRevisionAtStart:store.get({id}).issue.revision,status:'pending',createdAt:1,updatedAt:1};
    return update(store,id,'linkAttempt',{attempt,queueRevision});
}

test('an explicit conversational batch resolves offline and honors priority and exclusions', () => {
    const prompt = 'Address all high-priority issues one by one, save progress and stop when you need me';
    expect(parseIssueQueueRequest(prompt)).toEqual({priority:'high'});
    expect(parseIssueQueueRequest('fix all issues')).toEqual({priority:'all'});
    expect(parseIssueQueueRequest('Do not fix all issues')).toBeNull();
    expect(parseIssueQueueRequest('Fix all high priority issues except #2')).toBeNull();
    expect(parseIssueQueueRequest('Explain this issue')).toBeNull();
    const store = open();
    const a = create(store,'Wrong addition');
    const b = create(store,'Explain rounding');
    const c = create(store,'Second decimal');
    create(store,'Negative zero','low');
    const {selected, skipped} = priorityPreview(store.list().issues,'high');
    expect(selected).toEqual([a,b,c]);
    expect(skipped[0].reason).toBe('Different priority');
    expect(store.list().queue).toBeUndefined();
});

test('one frozen order across windows, stale starts rejected, restart after verified work never replays it', () => {
    const store = open(), peer = open();
    const a = create(store,'Clarify precision');
    const b = create(store,'Add decimals');
    const c = create(store,'Reject duplicate decimal point');
    const order = snapshot([b,a,c]);
    expect(queue(store,'save',{selection:order}).ok).toBe(true);
    expect(peer.list().queue.entries.map(item => item.id)).toEqual([b.id,a.id,c.id]);
    const start = {op:'queue',action:'start',expectedRevision:1,selection:order};
    expect(store.apply(start).ok).toBe(true);
    expect(peer.apply(start).ok).toBe(false);
    const late = create(peer,'Later priority');
    expect(progress(store)).toMatchObject({position:1,total:3,current:{id:b.id},next:{id:a.id}});
    expect(link(peer,late.id).ok).toBe(false);
    expect(link(store,b.id,1).ok).toBe(false);
    const linked = link(store,b.id,2);
    expect(linked.ok).toBe(true);
    const attemptId = linked.issue.attempts[0].id;
    expect(link(peer,a.id,3).ok).toBe(false);
    expect(update(store,b.id,'transition',{to:'in_progress'}).ok).toBe(true);
    expect(update(store,b.id,'updateAttempt',{attemptId,status:'running'}).ok).toBe(true);
    expect(queue(peer,'pause').ok).toBe(true);
    expect(progress(store).needsAttention).toBe(true);
    expect(queue(store,'remove',{id:b.id,issueRevision:store.get({id:b.id}).issue.revision}).ok).toBe(false);
    expect(update(store,b.id,'updateAttempt',{attemptId,status:'completed'}).ok).toBe(true);
    const review = update(store,b.id,'transition',{to:'needs_review'});
    expect(progress(peer).current.id).toBe(b.id);
    expect(update(store,b.id,'transition',{to:'closed'}).ok).toBe(false);
    expect(update(store,b.id,'transition',{to:'closed',attemptId,workspaceRevision:'w',
        verifiedRevision:review.issue.revision}).ok).toBe(true);
    expect(progress(peer)).toMatchObject({verified:1,position:2,current:{id:a.id},needsAttention:true});
    expect(link(peer,a.id,peer.list().queue.revision).ok).toBe(false);
    const session = randomUUID();
    const restored = open('rose',session);
    expect(restored.list().queue.status).toBe('paused');
    const before = progress(restored);
    expect(update(restored,a.id,'edit',{priority:'low'}).ok).toBe(true);
    expect(queue(restored,'resume',{id:a.id,issueRevision:before.current.revision}).ok).toBe(false);
    expect(progress(restored).changed).toBe(true);
    expect(queue(restored,'resume',{id:a.id,issueRevision:progress(restored).current.revision}).ok).toBe(true);
    expect(progress(restored).reason).toContain('Confirm the expected');
    expect(update(restored,b.id,'transition',{to:'open'}).ok).toBe(true);
    expect(progress(restored).current.id).toBe(a.id);
    expect(queue(restored,'remove',{id:c.id,issueRevision:progress(restored).next.revision}).ok).toBe(true);
    expect(restored.get({id:c.id}).issue.status).toBe('open');
    expect(queue(restored,'stop').ok).toBe(true);
    expect(progress(restored)).toMatchObject({active:false,verified:0,historical:1,skipped:1});
    expect(restored.list().queue.entries.map(item => item.result)).toEqual(['verified','interrupted','skipped']);
    expect(restored.get({id:late.id}).issue.status).toBe('open');
    expect(open('aws').list().queue).toBeUndefined();
});

test('removing a manually added draft clears only that badge and respects concurrent edits', () => {
    const store = open();
    const a = create(store,'First');
    const b = create(store,'Second');
    const queued = update(store,a.id,'transition',{to:'queued'}).issue;
    const other = update(store,b.id,'transition',{to:'queued'}).issue;
    const remove = {selection:[],id:a.id,issueRevision:queued.revision};
    const fresh = update(store,a.id,'edit',{priority:'normal'}).issue;
    expect(queue(store,'save',remove).ok).toBe(false);
    expect(queue(store,'save',{...remove,issueRevision:fresh.revision}).ok).toBe(true);
    expect(store.get({id:a.id}).issue.status).toBe('open');
    expect(store.get({id:b.id}).issue).toEqual(other);
});

test('invalid order never partially mutates data and a competing manual repair blocks queue start', () => {
    const store = open();
    const a = create(store,'First');
    const b = create(store,'Second');
    const foreign = create(open('aws'),'AWS FinOps');
    for (const rows of [[a,a],[a,foreign],[a,{...b,revision:7}],[]]) {
        expect(queue(store,'start',{selection:snapshot(rows)}).ok).toBe(false);
        expect(store.list().issues).toEqual([a,b]);
    }
    expect(link(store,b.id).ok).toBe(true);
    expect(queue(store,'start',{selection:snapshot([a])}).ok).toBe(false);
    expect(store.list().queue).toBeUndefined();
});

test('a running queue restores paused, requires review and keeps externally closed work separate', () => {
    const store = open();
    const a = create(store,'First');
    const b = create(store,'Second');
    expect(queue(store,'start',{selection:snapshot([a,b])}).ok).toBe(true);
    const restored = open('rose',randomUUID());
    expect(restored.list().queue.status).toBe('paused');
    expect(progress(restored).reason).toContain('restart');
    expect(link(restored,a.id,restored.list().queue.revision).ok).toBe(false);
    expect(update(restored,b.id,'transition',{to:'closed'}).ok).toBe(true);
    expect(queue(restored,'remove',{id:a.id,issueRevision:progress(restored).current.revision}).ok).toBe(true);
    expect(progress(restored)).toMatchObject({active:false,verified:0,skipped:2});
    expect(restored.list().queue.status).toBe('complete');
});
