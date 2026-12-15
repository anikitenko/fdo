import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile, symlink, realpath, unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';

async function connect(t, ...args) {
    const client = new Client({name:'integration', version:'1'});
    await client.connect(new StdioClientTransport({command:process.execPath, args:[
        fileURLToPath(new URL('./server.mts', import.meta.url)), ...args
    ]}));
    t.after(() => client.close());
    return client;
}
const call = (client, name, args = {}) => client.callTool({name:'fdo_' + name, arguments:args});
test('catalog and unapproved workspace', async t => {
    const c = await connect(t);
    assert.equal((await c.listTools()).tools.length, 27);
    for (const {uri} of (await c.listResources()).resources) assert.ok((await c.readResource({uri})).contents[0].text);
    assert.equal((await call(c,'inspect_plugin')).structuredContent.code,'WORKSPACE_UNAUTHORIZED');
});
test('developer feedback needs neither a workspace nor a store', async t => {
    const c = await connect(t);
    const draft = {source:'human', category:'sdk-bug', component:'sdk', title:'Example', description:'Observation', project:'private-project'};
    const prepared = (await call(c,'prepare_feedback_issue',{draft})).structuredContent;
    assert.equal(prepared.url,'https://github.com/anikitenko/fdo/issues/new?template=developer_feedback.yml');
    assert.match(prepared.body,/Observation/);
    assert.doesNotMatch(JSON.stringify(prepared), /private-project/);
    for (const restriction of [{sensitivity:'private'}, {category:'security'}, {category:'isolation'}]) {
        const response = (await call(c,'prepare_feedback_issue',{draft:{...draft,...restriction}})).structuredContent;
        assert.deepEqual(response,{url:'https://github.com/anikitenko/fdo/blob/main/SECURITY.md',privateReporting:true});
    }
});
test('workspace adapters and enforcement over stdio', async t => {
    const dir = await realpath(await mkdtemp(join(tmpdir(),'mcp-test-')));
    t.after(() => rm(dir,{recursive:true,force:true}));
    const c = await connect(t,'--workspace',dir);
    const {tools} = await c.listTools();
    const feedback = await call(c,'create_feedback',{draft:{source:'agent',category:'other',component:'sdk',title:'Example',description:'Example observation'}});
    assert.equal((await call(c,'validate_feedback',feedback.structuredContent)).structuredContent.valid,true);
    assert.equal((await call(c,'request_feedback_submission')).structuredContent.code,'APPROVAL_REQUIRED');
    const {id}=feedback.structuredContent.report;
    assert.equal((await call(c,'inspect_feedback',{id})).structuredContent.report.id,id);
    const second=await connect(t,'--workspace',dir);
    assert.equal((await call(second,'export_feedback',{id})).structuredContent.code,'REPORT_UNAVAILABLE');
    assert.ok((await call(c,'collect_diagnostics',{scope:'logs'})).isError);
    assert.equal((await call(c,'collect_diagnostics',{scope:'runtime'})).structuredContent.data.node,process.version);
    const scaffold = tools.find(tool => tool.name === 'fdo_scaffold_plugin');
    const {pattern, maxLength} = scaffold.inputSchema.properties.name;
    assert.equal(maxLength, 48);
    for (const name of ['my-plugin-', 'my--plugin']) {
        assert.equal(new RegExp(pattern).test(name), false);
        const response = await call(c, 'scaffold_plugin', {name});
        assert.ok(response.isError);
        assert.match(response.content[0].text, /input validation/i);
    }
    const pending = call(c,'scaffold_plugin',{name:'my-plugin-2'});
    assert.equal((await call(c,'inspect_plugin')).structuredContent.code,'WORKSPACE_BUSY');
    const {files} = (await pending).structuredContent;
    assert.ok(files['index.ts']);
    for (const [name, source] of Object.entries(files)) await writeFile(join(dir,name),source);
    assert.equal((await call(c,'validate_plugin')).structuredContent.valid,true);
    const clean = await call(c, 'validate_publishing', {files});
    assert.equal(clean.structuredContent.valid, true, JSON.stringify(clean.structuredContent));
    const suppliedManifest = JSON.parse(files['package.json']);
    assert.deepEqual(suppliedManifest.fdo.compatibility.features, ['renderOnLoadDeclarativeActions']);
    suppliedManifest.fdo.compatibility.features = [];
    const missing = await call(c, 'validate_publishing', {files: {...files, 'package.json': JSON.stringify(suppliedManifest)}});
    assert.equal(missing.structuredContent.valid, false);
    assert.match(missing.structuredContent.errors.join(' '), /MISSING_FEATURE.*renderOnLoadDeclarativeActions/);
    const rejected = await call(c, 'validate_publishing', {files: {...files, 'ui/view.ts': 'navigator.platform;'}});
    assert.equal(rejected.structuredContent.valid, false);
    assert.match(rejected.structuredContent.errors.join('\n'), /DANGEROUS_RUNTIME_API: ui\/view.ts:1:1/);
    assert.equal(rejected.structuredContent.scope, 'supplied-source');
    assert.ok((await call(c, 'validate_publishing', {files: {'../outside.ts': ''}})).isError);
    const manifest = join(dir,'package.json');
    await writeFile(manifest, JSON.stringify({fdo:{},password:'test-private-value'}));
    assert.deepEqual((await call(c,'inspect_plugin')).structuredContent,{hasFdoManifest:true});
    assert.ok((await call(c,'inspect_plugin',{path:'../private'})).isError);
    await unlink(manifest);
    await symlink(process.execPath,manifest);
    assert.ok((await call(c,'inspect_plugin')).isError);
    await writeFile(join(dir,'source.zip'),'artifact');
    const sha256 = createHash('sha256').update('artifact').digest('hex');
    assert.deepEqual((await call(c,'verify_plugin',{sha256})).structuredContent,{sha256,verification:'checksum'});
    assert.ok((await call(c,'verify_plugin',{sha256:'0'.repeat(64)})).isError);
    assert.equal((await call(c,'request_publish')).structuredContent.code,'APPROVAL_REQUIRED');
    assert.equal((await call(c,'preview_plugin')).structuredContent.code,'DESKTOP_UNAVAILABLE');
});
test('publishing validation receives a JSON-escaped file over 64 KiB via stdio', async t => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), 'mcp-publishing-')));
    t.after(() => rm(dir, {recursive:true, force:true}));
    const c = await connect(t, '--workspace', dir);
    const {files} = (await call(c, 'scaffold_plugin', {name:'large-source'})).structuredContent;
    const line = '// ' + '"'.repeat(1020) + '\n';
    const source = line.repeat(1023) + 'navigator.platform;'.padEnd(1024);
    assert.equal(Buffer.byteLength(source), 1024 * 1024);
    assert.ok(Buffer.byteLength(JSON.stringify(source)) > 1024 * 1024);
    const response = await c.callTool({name:'fdo_validate_publishing', arguments:{files:{...files, 'view.ts':source}}},
        undefined, {timeout: 15000});
    assert.equal(response.structuredContent.valid, false);
    assert.match(response.structuredContent.errors.join('\n'), /DANGEROUS_RUNTIME_API: view\.ts:1024:1:/);
});

test('client deadline cancels a CLI call and releases the workspace', async t => {
    const dir = await realpath(await mkdtemp(join(tmpdir(),'mcp-timeout-')));
    t.after(() => rm(dir,{recursive:true,force:true}));
    const c = await connect(t,'--workspace',dir);
    await assert.rejects(c.callTool({name:'fdo_scaffold_plugin',arguments:{name:'deadline'}},
        undefined,{timeout:25}), /timed out/i);
    let response;
    for (let attempt = 0; attempt < 50; attempt++) {
        response = await call(c,'preview_plugin');
        if (response.structuredContent.code !== 'WORKSPACE_BUSY') break;
        await new Promise(resolve => setTimeout(resolve,20));
    }
    assert.equal(response.structuredContent.code,'DESKTOP_UNAVAILABLE');
    await c.close();
    assert.equal(c.transport,undefined);
});

test('authorized project store is shared across processes and clients cannot select another project',async t=>{
    const root=await realpath(await mkdtemp(join(tmpdir(),'feedback-mcp-')));
    t.after(()=>rm(root,{recursive:true,force:true}));
    const store=join(root,'store');
    const client=await connect(t,'--workspace',root,'--feedback-store',store,'--feedback-project','monitor');
    const draft={source:'agent',category:'other',component:'sdk',title:'SDK test',description:'Synthetic integration fixture'};
    assert.equal((await call(client,'create_feedback',{draft:{...draft,project:'other'}})).structuredContent.code,'WORKSPACE_UNAUTHORIZED');
    assert.equal((await call(client,'create_feedback',{draft})).structuredContent.report.project,'monitor');
    const data=(await call(client,'get_feedback_overview')).structuredContent;
    const {execFileSync}=await import('node:child_process');
    const cli=JSON.parse(execFileSync(process.execPath,['dist/cli/fdo.cjs','--json','feedback','--store',store,'overview','--shared-project','monitor']));
    delete cli.data.createdAt;
    assert.deepEqual(data,cli.data);
    assert.equal(data.total,1);
});
