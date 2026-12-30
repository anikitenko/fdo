import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {gzipSync,deflateSync} from 'node:zlib';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {MockAgent,getGlobalDispatcher,setGlobalDispatcher} from 'undici';
import {parseReport} from './contract.mts';
import {withStore,save,details} from './store.mjs';
import * as github from './github.mjs';

const repo = 'anikitenko/fdo';
const other = 'anikitenko/fdo-sdk';
function confirm(db,id) {
    db.prepare("UPDATE reports SET status='confirmed',review='local-test',revision=1 WHERE id=?").run(id);
    db.prepare("INSERT INTO reviews VALUES(?,1,'confirmed','local-test','2026-01-01')").run(id);
}
function fixture(t, overrides={}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(),'publication-'));
    t.after(()=>fs.rmSync(root,{force:true,recursive:true}));
    const report = parseReport({source:'human',category:'sdk-bug',component:'timer',title:'Synthetic timer',
        description:'Test a timer',evidence:{origin:'user',basis:'observed',errorCode:'TIMER',fixture:'timer'},...overrides}, true);
    const {id} = report;
    const store = fn=>withStore(root,fn);
    store(db=>{
        save(db,report);
        confirm(db,id);
    });
    const preview = (purpose='submit',number,destination=repo)=>store(db=>github.issuePreview(db,id,destination,purpose,number));
    const submit = (request,approval=preview().approval,guard)=>github.submitIssue(store,id,repo,approval,'fixture',request,guard);
    const pending = async()=>assert.rejects(submit(async()=>{throw Error('lost');}));
    const inspect = ()=>store(db=>details(db,id));
    return {store,report,id,preview,submit,pending,inspect};
}
function remote(payload, changes={}, number=31) {
    return {number,repository_url:'https://api.github.com/repos/'+repo,html_url:'https://github.com/'+repo+'/issues/'+number,
        ...payload,labels:payload.labels.map(name=>({name})),...changes};
}
const reply = (issue,status=200)=>({ok:true,status,json:async()=>issue});

test('purpose, store, review and destination all participate in approval',async t=>{
    const x=fixture(t);
    const approved=x.preview().approval;
    assert.notEqual(x.preview('lookup').approval,approved);
    assert.notEqual(x.preview('link','1').approval,x.preview('link','2').approval);
    const second = fs.mkdtempSync(path.join(os.tmpdir(),'separate-'));
    t.after(()=>fs.rmSync(second,{recursive:true,force:true}));
    withStore(second,db=>{
        save(db,x.report);
        confirm(db,x.id);
        assert.notEqual(github.issuePreview(db,x.id,repo).approval,approved);
    });
    let sent=0;
    const request=async()=>{sent++;return reply(remote(x.preview().payload),201);};
    await assert.rejects(github.submitIssue(x.store,x.id,other,approved,'fixture',request));
    x.store(db=>db.exec('UPDATE reports SET revision=2'));
    await assert.rejects(x.submit(request,approved));
    assert.equal(sent,0);
});

test('lost 201 stays reserved after regroup, reimport and truncated empty search, exact GET can only associate',async t=>{
    const x=fixture(t), original=x.preview(), post=[];
    const send=async(url,options)=>{
        post.push(options.body);
        return {status:201,json:async()=>{throw Error('lost reply');}};
    };
    await assert.rejects(x.submit(send));
    x.store(db=>{
        save(db,x.report);
        db.prepare('UPDATE reports SET groupOverride=?,revision=revision+1').run('e'.repeat(64));
    });
    await assert.rejects(x.submit(send),/pending/i);
    const search=await github.lookupIssues(x.store,x.id,repo,'fixture',async()=>reply({items:[],incomplete_results:true,total_count:12}),x.preview('lookup'));
    assert.deepEqual(search.candidates,[]);
    assert.equal(search.incomplete,true);
    assert.equal(search.truncated,true);
    await assert.rejects(x.submit(send));
    const result=await github.reconcileIssue(x.store,x.id,repo,'31','fixture',async()=>reply(remote(original.payload)),x.preview('reconcile','31'));
    assert.equal(result.state,'associated');
    assert.equal((await x.submit(send)).url,result.url);
    assert.deepEqual(post,[JSON.stringify(original.payload)]);
});

for (const [name,fields] of Object.entries({edited:{body:'Copied marker'},title:{title:'similar'},labels:{labels:[]},
    repository:{repository_url:'https://api.github.com/repos/'+other},url:{html_url:'https://github.com/'+other+'/issues/31'},
    pr:{pull_request:{}},mismatch:{number:30}})) {
    test('pending survives '+name+' mismatch',async t=>{
        const x=fixture(t), {payload}=x.preview();
        await x.pending();
        const changed=remote(payload,fields);
        if(name==='edited') changed.body='Unrelated text\n'+payload.body.slice(payload.body.indexOf('fingerprint\n'));
        await assert.rejects(github.reconcileIssue(x.store,x.id,repo,'31','fixture',async()=>reply(changed),x.preview('reconcile','31')),/verif/);
        assert.equal(x.inspect().issues[0].url,null);
    });
}

test('revoked review while waiting for issue GET cannot complete',async t=>{
    const x=fixture(t), {payload}=x.preview();
    await x.pending();
    await assert.rejects(github.reconcileIssue(x.store,x.id,repo,'31','fixture',async()=>{
        await Promise.resolve();
        x.store(db=>db.exec("UPDATE reports SET status='rejected',revision=revision+1"));
        return reply(remote(payload));
    },x.preview('reconcile','31')),/review/i);
    assert.equal(x.inspect().status,'rejected');
    assert.equal(x.inspect().issues[0].url,null);
});

test('a private or unreviewed observation cannot authorize any action',t=>{
    for (const change of [{sensitivity:'private'},{category:'security'},{category:'isolation'},{}]) {
        const x=fixture(t,change);
        if (!Object.keys(change).length) x.store(db=>db.exec('DELETE FROM reviews'));
        for (const purpose of ['link','reconcile','lookup','submit'])
            assert.throws(()=>x.preview(purpose,['link','reconcile'].includes(purpose)?'3':undefined),/private|review/i);
    }
});

test('explicit link verifies the actual issue but claims no match, publication or authorship',async t=>{
    const x=fixture(t);
    const {approval,payload}=x.preview('link','31');
    const calls=[];
    const get=async(url,options)=>{
        calls.push([url,options.method,options.body]);
        return reply(remote(payload,{body:'Other issue text',title:'A related problem'}));
    };
    await assert.rejects(github.linkIssue(x.store,x.id,repo,'32','fixture',get,{approval}));
    await assert.rejects(github.linkIssue(x.store,x.id,other,'31','fixture',get,{approval}));
    const link=await github.linkIssue(x.store,x.id,repo,'31','fixture',get,{approval});
    assert.deepEqual(link,{url:'https://github.com/'+repo+'/issues/31',created:false,state:'associated'});
    assert.deepEqual(calls,[['https://api.github.com/repos/'+repo+'/issues/31','GET',undefined]]);
    assert.equal((await x.submit(assert.fail)).url,link.url);
});

test('direct submission requires the complete 201 receipt, pending is durable after recording failure',async t=>{
    for (const failure of ['record','truncated','wrong body','offline','redirect','server']) {
        const x=fixture(t), {payload,approval}=x.preview();
        let posts=0;
        if (failure==='record') x.store(db=>db.exec(`CREATE TRIGGER reject_update BEFORE UPDATE ON submissions
            BEGIN SELECT RAISE(ABORT, 'disk error'); END;`));
        const request=async(url,opts)=>{
            posts++;
            assert.equal(opts.redirect,'error');
            assert.equal(opts.body,JSON.stringify(payload));
            if (failure==='offline') throw Error('synthetic offline');
            if (failure==='redirect') return {status:302};
            if (failure==='server') return {status:500};
            if (failure==='truncated') return reply({number:31},201);
            return reply(remote(payload,failure==='wrong body'?{body:'different'}:{}),201);
        };
        await assert.rejects(x.submit(request,approval),/pending/i);
        await assert.rejects(x.submit(request,approval),/pending/i);
        assert.equal(posts,1);
        assert.equal(x.inspect().issues[0].url,null);
    }
});

test('pre-dispatch revocation makes no POST or stranded reservation, definite rejection permits fresh action',async t=>{
    const x=fixture(t);
    const {approval,payload}=x.preview();
    const calls=[];
    const request=async(url,opts)=>{
        calls.push(opts.method);
        return calls.length===1 ? {status:422} : reply(remote(payload),201);
    };
    let checks=0;
    await assert.rejects(x.submit(request,approval,{current:()=>++checks===1}),/expired/);
    assert.equal(checks,2);
    assert.deepEqual(calls,[]);
    assert.deepEqual(x.inspect().issues,[]);
    await assert.rejects(x.submit(request),/422/);
    assert.deepEqual(x.inspect().issues,[]);
    const result=await x.submit(request);
    assert.equal(result.state,'submitted');
    assert.equal((await x.submit(request)).url,result.url);
    assert.deepEqual(calls,['POST','POST']);
});

test('a revised report with the same UUID inherits a duplicate guard but not an exact creation claim',async t=>{
    const x=fixture(t);
    const {payload}=x.preview();
    assert.equal((await x.submit(async()=>reply(remote(payload),201))).state,'submitted');
    x.store(db=>{
        db.exec('DELETE FROM reports');
        save(db,{...x.report,title:'Other title'});
        confirm(db,x.id);
    });
    assert.equal((await x.submit(assert.fail)).state,'related');
});

test('unapproved, expired and wrong-purpose reads never reach the transport', async t=>{
    const x=fixture(t);
    let calls=0;
    const request=async()=>{calls++;return reply({items:[]});};
    const wrong=x.preview('submit');
    for(const guard of [{},wrong,{...x.preview('lookup'),current:()=>false}])
        await assert.rejects(github.lookupIssues(x.store,x.id,repo,'fixture',request,guard));
    await x.pending();
    for(const guard of [{},wrong,x.preview('reconcile','32')])
        await assert.rejects(github.reconcileIssue(x.store,x.id,repo,'31','fixture',request,guard));
    assert.equal(calls,0);
});

test('late receipts cannot settle a substituted database file, even when it contains the reservation',async t=>{
    const x=fixture(t), {payload}=x.preview();
    const file=x.store(db=>db.prepare('PRAGMA database_list').get().file);
    await assert.rejects(x.submit(async()=>{
        await Promise.resolve();
        fs.renameSync(file,file+'.original');
        fs.copyFileSync(file+'.original',file);
        return reply(remote(payload),201);
    }),/pending/i);
    assert.equal(x.inspect().publications[0].state,'pending');
    fs.renameSync(file+'.original',file);
    assert.equal(x.inspect().publications[0].state,'pending');
});

test('concurrent submit and link cannot take over a committed intent, revocation does not erase the remote fact',async t=>{
    const x=fixture(t), {payload,approval}=x.preview();
    const outbound=Promise.withResolvers();
    const calls=[];
    const request=async(url,options)=>{
        calls.push([url,options.body]);
        return outbound.promise;
    };
    const first=x.submit(request,approval);
    assert.equal(x.inspect().publications[0].state,'pending');
    await assert.rejects(x.submit(request,approval),/pending/);
    await assert.rejects(github.linkIssue(x.store,x.id,repo,'31','fixture',request,x.preview('link','31')),/reservation/);
    assert.deepEqual(calls,[['https://api.github.com/repos/'+repo+'/issues',JSON.stringify(payload)]]);
    x.store(db=>db.exec("UPDATE reports SET status='rejected',revision=revision+1"));
    outbound.resolve(reply(remote(payload),201));
    assert.equal((await first).state,'submitted');
    assert.throws(()=>x.preview(),/review/i);
    const data=x.inspect();
    assert.equal(data.status,'rejected');
    assert.deepEqual(data.publications.map(({url,state,revision})=>[url,state,revision]),
        [['https://github.com/'+repo+'/issues/31','submitted',1]]);
    assert.equal(calls.length,1);
});

test('permission revoked during an approved GET withholds the association and search result',async t=>{
    const x=fixture(t);
    let active=true, count=0;
    const attempt=async(kind)=>{
        active=true;
        const action=x.preview(kind,kind==='link'?'31':undefined);
        const guard={approval:action.approval,current:()=>active};
        const request=async()=>{
            count++;
            await Promise.resolve();
            active=false;
            return reply(kind==='link'?remote(action.payload):{items:[]});
        };
        return kind==='link'?github.linkIssue(x.store,x.id,repo,'31','fixture',request,guard):
            github.lookupIssues(x.store,x.id,repo,'fixture',request,guard);
    };
    await assert.rejects(attempt('lookup'),/expired/);
    await assert.rejects(attempt('link'),/expired/);
    assert.equal(count,2);
    assert.deepEqual(x.inspect().publications,[]);
});

for(const linked of [31,32]) test('a verified 201 after overlapping reconciliation retains both facts for issue '+linked,async t=>{
    const x=fixture(t), {payload}=x.preview();
    const response=Promise.withResolvers();
    const first=x.submit(()=>response.promise);
    const read=x.preview('reconcile',String(linked));
    const association=await github.reconcileIssue(x.store,x.id,repo,String(linked),'fixture',
        async()=>reply(remote(payload,{},linked)),read);
    assert.equal(association.state,'associated');
    response.resolve(reply(remote(payload),201));
    const result=await first;
    assert.equal(result.state,'submitted');
    assert.equal(result.url,'https://github.com/'+repo+'/issues/31');
    const [record]=x.inspect().publications;
    assert.equal(record.state,'submitted');
    assert.equal(record.url,result.url);
    assert.equal(record.associatedUrl,linked===31?undefined:association.url);
    assert.equal((await x.submit(assert.fail)).url,result.url);
});

test('a related observation has a duplicate guard without claiming a verified association',async t=>{
    const x=fixture(t);
    const related=parseReport({...x.report,id:crypto.randomUUID()});
    const response=Promise.withResolvers();
    const first=x.submit(()=>response.promise);
    const observations=()=>x.store(db=>details(db,related.id));
    x.store(db=>save(db,related));
    assert.equal(observations().publications[0].state,'related-pending');
    response.resolve(reply(remote(x.preview().payload),201));
    const result=await first;
    const data=observations();
    assert.equal(data.status,'reported');
    assert.equal(data.publications[0].state,'related');
    assert.equal(data.publications[0].url,result.url);
});

for (const purpose of ['lookup','link','reconcile']) {
    test(purpose+' accepts only a complete 200 representation',async t=>{
        const x=fixture(t), issue=remote(x.preview().payload);
        if (purpose==='reconcile') await x.pending();
        const original=x.inspect().publications;
        const guard=x.preview(purpose,purpose==='lookup'?undefined:'31');
        const body=purpose==='lookup'?{items:[issue],total_count:2,incomplete_results:true}:issue;
        const get=response=>{
            const request=async()=>response;
            if (purpose==='lookup') return github.lookupIssues(x.store,x.id,repo,'fixture',request,guard);
            return github[purpose+'Issue'](x.store,x.id,repo,'31','fixture',request,guard);
        };
        const bytes=Buffer.from(JSON.stringify(body));
        for (const response of [
            Response.json(body,{status:206}),Response.json(body,{status:202}),
            Response.json(body,{headers:{'Content-Range':'bytes 100-200/800'}}),
            Response.json(body,{headers:{'content-range':''}}),
            Response.json(body,{headers:{'content-length':String(bytes.length+1)}}),
            new Response('{"invalid":'),Response.json({}),
            ...(purpose==='lookup' ? [Response.json({items:[{}]}),Response.json({...body,incomplete_results:'false'})] : []),
            {ok:true,json:async()=>body},
        ]) {
            await assert.rejects(get(response));
            assert.deepEqual(x.inspect().publications,original);
        }
        const result=await get(Response.json(body,{headers:{'content-length':String(bytes.length)}}));
        assert.equal(result.state,purpose==='lookup'?'lookup':'associated');
        if(purpose==='lookup') assert.deepEqual([result.incomplete,result.truncated],[true,true]);
    });
}

for (const [name,coding,mode,expected] of [
    ['plain',undefined,'exact','associated'],
    ['mixed case identity','IdEnTiTy','exact','associated'],
    ['short identity','Identity','short','pending'],
    ['empty coding','','short','pending'],
    ['unknown coding','unsupported-demo','short','pending'],
    ['unsupported with exact length','unsupported-demo','exact','pending'],
    ['ambiguous coding','identity, identity','exact','pending'],
    ['invalid token','gzip;level=1','exact','pending'],
    ['compressed','GZip','gzip','associated'],
    ['already decoded by transport','gzip','opaque','pending'],
    ['compressed invalid UTF-8','gzip','invalid-utf8','pending'],
    ['truncated compressed JSON','gzip','incomplete','pending'],
    ['failed decoding','gzip','corrupt','pending'],
]) {
    test('reconciliation checks representation encoding: '+name,async t=>{
        const x=fixture(t), mock=new MockAgent(), methods=[];
        mock.disableNetConnect();
        // Route the real request-scoped wire reader into MockAgent. Replacing
        // the dispatcher instead deliberately tests the opaque Fetch boundary.
        const previous=getGlobalDispatcher();
        setGlobalDispatcher(mock);
        t.after(()=>{
            setGlobalDispatcher(previous);
            return mock.close();
        });
        const pool=mock.get('https://api.github.com'), path='/repos/'+repo+'/issues';
        pool.intercept({path,method:'POST'}).replyWithError(Error('lost'));
        const request=(url,options)=>{
            methods.push(options.method);
            return fetch(url,mode==='opaque'?{...options,dispatcher:mock}:options);
        };
        const issue=remote(x.preview().payload);
        await assert.rejects(x.submit(request),/pending/);
        const original=x.inspect().publications;
        assert.equal(original[0].state,'pending');
        let bytes=Buffer.from(JSON.stringify(issue));
        if (mode==='invalid-utf8') {
            bytes=gzipSync(Buffer.concat([bytes.subarray(0,-1),Buffer.from(',"note":"'),Buffer.from([255]),Buffer.from('"}')]));
        }
        if (mode==='gzip' || mode==='opaque') bytes=gzipSync(bytes);
        if (mode==='incomplete') bytes=gzipSync(bytes).subarray(0,50);
        if (mode==='corrupt') {
            bytes=gzipSync(bytes);
            bytes[bytes.length-8]^=1;
        }
        const headers={'content-length':String(bytes.length+(mode==='short'?1:0))};
        if (coding!==undefined) headers['content-encoding']=coding;
        pool.intercept({path:path+'/31',method:'GET'}).reply(200,bytes,{headers});
        const result=github.reconcileIssue(x.store,x.id,repo,'31','fixture',request,x.preview('reconcile','31'));
        if (expected==='pending') {
            await assert.rejects(result);
            assert.deepEqual(x.inspect().publications,original);
        } else assert.equal((await result).url,issue.html_url);
        assert.equal(x.inspect().publications[0].state,expected);
        assert.deepEqual(methods,['POST','GET']);
        mock.assertNoPendingInterceptors();
    });
}

const loopbackCases = [
    ['plain',undefined,'associated'],
    ['identity','IdeNTity','associated'],
    ['short','Identity'],
    ['empty coding',''],
    ['unknown coding','unsupported-demo'],
    ['multiple coding','gzip, br'],
    ['gzip','gzip','associated'],
    ['bad CRC','gzip'],
    ['gzip 50 bytes','gzip'],
    ['gzip cut 1','gzip'],
    ['gzip cut 8','gzip'],
    ['deflate','deflate','associated'],
    ['deflate cut 4','deflate'],
    ['gzip-wire','gzip'],
    ['deflate-wire','deflate'],
];
const extraCases = [
    ['short declared length','gzip'],
    ['trailing junk','deflate'],
    ['chunked gzip','gzip','associated'],
    ['decoded limit','gzip'],
];
for (const [name,coding,expected='pending'] of [...loopbackCases,...extraCases]) {
    const group=extraCases.some(([label])=>label===name)?'extra':'review';
    test('loopback reconciliation '+group+': '+name,async t=>{
        const x=fixture(t), methods=[];
        const issue=remote(x.preview().payload);
        if (name==='decoded limit') issue.extra='x'.repeat(2*1024*1024);
        let data=Buffer.from(JSON.stringify(issue));
        if (coding==='gzip') data=gzipSync(data);
        if (coding==='deflate') data=deflateSync(data);
        const original=data.length;
        if (name==='bad CRC') data[data.length-8]^=1;
        if (name==='gzip 50 bytes') data=data.subarray(0,50);
        if (name==='gzip cut 1') data=data.subarray(0,-1);
        if (name==='gzip cut 8' || name==='gzip-wire') data=data.subarray(0,-8);
        if (name==='deflate cut 4' || name==='deflate-wire') data=data.subarray(0,-4);
        if (name==='trailing junk') data=Buffer.concat([data,Buffer.from('extra')]);
        let declared=name.endsWith('-wire')?original:data.length;
        if (name==='short') declared++;
        if (name==='short declared length') declared--;
        let negotiation;
        const server=createServer((req,res)=>{
            methods.push(req.method);
            res.setHeader('Connection','close');
            res.setHeader('Content-Type','application/json');
            if (req.method==='POST') {
                req.resume();
                res.writeHead(201);
                return res.end('{');
            }
            negotiation=req.headers['accept-encoding'];
            if (coding!==undefined) res.setHeader('Content-Encoding',coding);
            if (name!=='chunked gzip') res.setHeader('Content-Length',declared);
            res.write(data);
            res.end();
        });
        server.listen(0,'127.0.0.1');
        await once(server,'listening');
        t.after(()=>server.close());
        const request=(url,options)=>{
            const endpoint='/repos/'+repo+'/issues'+(options.method==='GET'?'/31':'');
            assert.equal(url,'https://api.github.com'+endpoint);
            return fetch('http://127.0.0.1:'+server.address().port+endpoint,options);
        };
        await assert.rejects(x.submit(request),/pending/);
        const rows=()=>x.store(db=>db.prepare('SELECT key,state,url FROM submissions').all().map(row=>({...row})));
        const before=rows();
        assert.deepEqual(before,[{key:before[0].key,state:'pending',url:null}]);
        const guard=x.preview('reconcile','31');
        const result=await github.reconcileIssue(x.store,x.id,repo,'31','fixture',request,guard)
            .then(value=>value.url,()=>null);
        const after=rows();
        const retry=x.submit(request);
        if (after[0].state==='pending') await assert.rejects(retry,/pending/);
        else assert.equal((await retry).created,false);
        assert.equal(negotiation,'identity');
        assert.deepEqual(methods,['POST','GET']);
        assert.deepEqual(rows(),after);
        const url=expected==='pending'?null:issue.html_url;
        assert.deepEqual(after,[{key:before[0].key,state:expected,url}]);
        assert.equal(result,url);
    });
}
