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
    assert.equal((await c.listTools()).tools.length, 16);
    for (const {uri} of (await c.listResources()).resources) assert.ok((await c.readResource({uri})).contents[0].text);
    assert.equal((await call(c,'inspect_plugin')).structuredContent.code,'WORKSPACE_UNAUTHORIZED');
});
test('workspace adapters and enforcement over stdio', async t => {
    const dir = await realpath(await mkdtemp(join(tmpdir(),'mcp-test-')));
    t.after(() => rm(dir,{recursive:true,force:true}));
    const c = await connect(t,'--workspace',dir);
    const {tools} = await c.listTools();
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
