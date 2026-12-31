import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {parseReport} from './contract.mts';

const repo = 'anikitenko/fdo-sdk';
const url = 'https://github.com/'+repo+'/issues/31';

// The launcher's filtered environment deliberately strips test preloads.
// Only use the built inner CLI with an installed transport stub for remote commands.
test('built CLI checks fresh, purpose-specific approvals and preserves the submission across OS processes',t=>{
    const home=fs.mkdtempSync(path.join(os.tmpdir(),'feedback-operator-'));
    t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
    const env={PATH:process.env.PATH,HOME:home,TMPDIR:home,FDO_FEEDBACK_STORE:path.join(home,'feedback')};
    const report=parseReport({source:'human',category:'documentation-gap',component:'sdk',
        title:'Synthetic documentation example',description:'Verify fixture'},true);
    const file=path.join(home,'sample.json');
    fs.writeFileSync(file,JSON.stringify(report));
    const harness=path.join(home,'mock.cjs');
    const log=path.join(home,'requests');
    fs.writeFileSync(harness,`
        const fs=require('node:fs');
        if (process.env.ADVANCE) {
            const now=Date.now()+310000;
            Date.now=()=>now;
        }
        global.fetch = async (endpoint, options) => {
            fs.appendFileSync(${JSON.stringify(log)},JSON.stringify({endpoint,method:options.method,body:options.body})+'\\n');
            if (options.method==='POST') {
                const payload=JSON.parse(options.body);
                return Response.json({...payload,number:31,html_url:${JSON.stringify(url)},
                    repository_url:'https://api.github.com/repos/anikitenko/fdo-sdk'},{status:201});
            }
            return Response.json({total_count:11,incomplete_results:true,items:[{number:31}]});
        };
        process.env.FDO_FEEDBACK_GITHUB_TOKEN='offline-only';
    `);
    function cli(args,ok=true,advance=false) {
        const online=['submit','issue-lookup','link','reconcile'].includes(args[0]);
        const command=online?['--require',harness,'dist/cli/workspace.cjs']:['dist/cli/fdo.cjs'];
        const child=spawnSync(process.execPath,[...command,'--json','feedback',...args],{
            encoding:'utf8',env:advance?{...env,ADVANCE:'yes'}:env,timeout:20000,
        });
        assert.equal(child.error,undefined);
        const result=JSON.parse(child.stdout);
        assert.equal(result.ok,ok,JSON.stringify(result));
        assert.equal(child.stdout.includes('offline-only'),false);
        return result.data;
    }
    const {id}=report;
    const preview=purpose=>cli(['issue-preview',id,'--repo',repo,'--purpose',purpose]);
    const send=(command,approval)=>[command,id,'--repo',repo,'--approve',approval];
    assert.equal(cli(['import',file]).created,true);
    cli(['issue-preview',id,'--repo',repo],false);
    cli(['review',id,'confirmed','--evidence','offline-repro']);
    const lookup=preview('lookup'), submit=preview('submit');
    cli(send('issue-lookup',submit.approval),false);
    cli(send('submit',lookup.approval),false);
    cli(send('submit',submit.digest),false);
    cli(send('submit',submit.approval),false,true);
    assert.equal(fs.existsSync(log),false);
    assert.equal(cli(send('issue-lookup',lookup.approval)).truncated,true);
    assert.deepEqual(cli(send('submit',submit.approval)),{created:true,state:'submitted',url});
    cli(['group',id,'separate']);
    cli(send('submit',submit.approval),false);
    const known=cli(send('submit',preview('submit').approval));
    assert.equal(known.created,false);
    assert.equal(known.url,url);
    const [entry]=cli(['inspect',id]).publications;
    assert.deepEqual([entry.state,entry.url,entry.reportId,entry.revision],['submitted',url,id,1]);
    assert.deepEqual(fs.readFileSync(log,'utf8').trim().split('\n').map(line=>JSON.parse(line)),[
        {method:'GET',endpoint:lookup.endpoint},
        {method:'POST',endpoint:submit.endpoint,body:JSON.stringify(submit.payload)},
    ]);
});

for (const json of [true,false]) test('built launcher discloses the exact approved payload or withholds it, JSON='+json,t=>{
    const home=fs.mkdtempSync(path.join(os.tmpdir(),'publication-disclosure-'));
    t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
    const env={PATH:process.env.PATH,HOME:home,TMPDIR:home,FDO_FEEDBACK_STORE:path.join(home,'--help'),
        FDO_FEEDBACK_GITHUB_TOKEN:'offline-only'};
    const hook=path.join(home,'hook.cjs'), stub=path.join(home,'stub.cjs'), calls=path.join(home,'calls');
    fs.writeFileSync(hook,`
        const cp=require('node:child_process'), spawn=cp.spawn;
        cp.spawn=(cmd,args,options)=>spawn(cmd,['--require',${JSON.stringify(stub)},...args],options);
    `);
    fs.writeFileSync(stub,`
        global.fetch=async(url,opts)=>{
            require('node:fs').appendFileSync(${JSON.stringify(calls)},opts.body+'\\n');
            return Response.json({...JSON.parse(opts.body),number:31,repository_url:url.slice(0,-7),
                html_url:${JSON.stringify(url)}},{status:201});
        };
    `);
    const run=(...args)=>spawnSync(process.execPath,['--require',hook,path.resolve('dist/cli/fdo.cjs'),
        ...(json?['--json']:[]),'feedback',...args],{cwd:home,env,encoding:'utf8',timeout:20000});
    const read=output=>json?JSON.parse(output.stdout).data:JSON.parse(output.stdout);
    const report=parseReport({source:'human',category:'core-defect',component:'fixture',title:'Disclosure test',
        description:'Public synthetic canary-seven'},true);
    const file=path.join(home,'observation.json');
    fs.writeFileSync(file,JSON.stringify(report));
    assert.equal(run('import',file).status,0);
    assert.equal(run('review',report.id,'confirmed','--evidence','test').status,0);
    const preview=()=>run('issue-preview',report.id,'--repo',repo);
    const send=approval=>run('submit',report.id,'--repo',repo,'--approve',approval);
    const disclosed=read(preview());
    env.FIXTURE_SECRET='canary-seven';
    const denied=preview();
    assert.equal(denied.status,1);
    assert.doesNotMatch(denied.stdout+denied.stderr,/canary-seven|approval|digest/);
    const named=run('--store','--help','issue-preview',report.id,'--repo',repo);
    assert.equal(named.status,1);
    assert.doesNotMatch(named.stdout+named.stderr,/canary-seven|approval|digest/);
    assert.equal(send(disclosed.approval).status,1);
    assert.equal(fs.existsSync(calls),false);
    assert.deepEqual(read(run('inspect',report.id)).publications,[]);
    delete env.FIXTURE_SECRET;
    const fresh=read(preview());
    assert.equal(read(send(fresh.approval)).state,'submitted');
    assert.equal(fs.readFileSync(calls,'utf8'),JSON.stringify(fresh.payload)+'\n');
});
