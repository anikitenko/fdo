/** @jest-environment node */
// Synthetic boundary controls, never an observation importer. No test run
// contributes a discovery or confirms a product defect in a user's memory.
import {EventEmitter} from 'node:events';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {app, ipcMain} from 'electron';
import {settings} from '../../src/utils/persistence/store';
import {registerAiCodingAgentHandlers} from '../../src/ipc/ai_coding_agent';
import {AiCodingAgentChannels} from '../../src/ipc/channels';
import * as evidence from '../../src/utils/ai/generation/codingEvidence';
import {retrieveRepairs} from '../../src/utils/ai/gateway/codingReferences';
import {updateDiscovery} from '../../src/utils/persistence/improvementReview';
import {memoryEvolution} from '../../src/utils/persistence/memoryEvolution';
import {registryPolicyRevision, transition} from '../../src/utils/persistence/repairOutcomes';
import {checkPublishingWorkspace} from '../../src/utils/plugins/publishing/publishingWorkspace';
import {createInstalledSdkValidator} from '../../src/utils/sdk/installedSdkValidation';
import {getHostPluginNodeModulesPath} from '../../src/utils/plugins/runtime/pluginRuntimeBundle';
import {copyMemorySdk} from '../helpers/installedMemorySdk';
import {publishingFixture} from '../helpers/publishingFixture';

jest.mock('electron', () => ({dialog: {showMessageBox: jest.fn()}, ipcMain: {handle: jest.fn()},
    app: {isPackaged: false, getAppPath: () => process.cwd(), getVersion: () => '1.0.0'}}));
jest.mock('electron-log/main', () => ({warn: jest.fn(), error: jest.fn(), info: jest.fn()}));
jest.mock('../../src/ipc/plugin', () => ({}));
jest.mock('../../src/ipc/pluginIssues', () => ({boundGatewayWorkspace: () => ({generation:'fixture'})}));
jest.mock('../../src/ipc/codingMemory', () => ({editorContextAccess: jest.fn()}));
jest.mock('../../src/utils/persistence/store', () => ({settings: {get: jest.fn()}}));
jest.mock('../../src/utils/plugins/runtime/pluginRuntimeBundle', () => ({
    getHostPluginNodeModulesPath: jest.fn(() => require('node:fs').realpathSync('node_modules')),
    ensureExecutableEsbuildBinary: () => {},
    loadHostEsbuild: () => require('esbuild'),
}));

let plan, directory;
const originalFetch = globalThis.fetch;
const sdk = () => createInstalledSdkValidator().capabilities;
beforeAll(() => {
    directory = fs.mkdtempSync(path.join(tmpdir(), 'fdo-attribution-'));
    app.getPath = () => directory;
    registerAiCodingAgentHandlers();
    plan = ipcMain.handle.mock.calls.find(([channel]) => channel === AiCodingAgentChannels.PLAN_CODE)[1];
});
beforeEach(() => {
    getHostPluginNodeModulesPath.mockReturnValue(fs.realpathSync('node_modules'));
    globalThis.fetch = jest.fn(() => { throw Error('Unexpected network request'); });
});
afterEach(() => {
    jest.restoreAllMocks();
    globalThis.fetch = originalFetch;
});
afterAll(() => fs.rmSync(directory, {recursive:true, force:true}));

const rootId = 'sym:.:DOM', uiId = 'sym:./ui:DOM';
const ui = "import * as UI from '@anikitenko/fdo-sdk/ui';";
const mixed = ui + " export const text=UI.DOM; import {DOM as Base} from '@anikitenko/fdo-sdk';";
const signature = 'createClassFromStyle(styleObj: DOMStyleMap): string;';
const binding = receiver => receiver + '.createClassFromStyle';

// Record only the synthetic request's SDK contract selections. Inspect inside
// the HTTP adapter before constructing the first byte of the mock answer.
async function capture(receiver, wrongAnswer = false) {
    const prompt = 'Use ' + receiver + '.';
    const assistant = {id:'fixture', contextLength:32768, provider:'ollama', model:'fixture',
        baseUrl:'http://127.0.0.1:11434', defaultThinkingMode:'off'};
    settings.get.mockImplementation((key, fallback) => key === 'ai.coding' ? [assistant] : fallback);
    const events = [];
    globalThis.fetch = async (url, init) => {
        if (String(url).endsWith('/api/show')) return Response.json({capabilities:['completion']});
        if (String(url).endsWith('/api/tags')) return Response.json({models:[{name:'fixture'}]});
        if (String(url) !== assistant.baseUrl + '/api/chat' || init.method !== 'POST') throw Error('Unexpected transport');
        const body = JSON.parse(init.body);
        const text = body.messages.map(item => item.content).join('\n');
        const blocks = text.split('SDK CONTRACT BEGIN: ').slice(1);
        const bindings = {};
        for (const block of blocks) {
            const id = block.split('\n')[0];
            if (![rootId, uiId].includes(id)) continue;
            const contract = block.split('SDK CONTRACT END: ' + id)[0];
            bindings[id] = {selection:contract.match(/selection: (\w+)/)?.[1],
                complete:block.includes('SDK CONTRACT END: ' + id) && contract.includes(signature)};
        }
        events.push({requested:text.includes(prompt) && !text.includes(prompt + ' Base'), bindings, rootGuide:text.includes('dom:cac612d4d6e0de8f')});
        const selected = wrongAnswer ? ['Base'] : receiver.split(' and ').map(r => r.split('.createClassFromStyle')[0]);
        const answer = 'export const selected = [' +
            selected.map(r => 'new ' + r + '().createClassFromStyle({})').join(', ') + '];';
        const content = JSON.stringify({path:'/index.ts', lines:[mixed,answer]});
        const reply = {message:{role:'assistant',content},done:true,done_reason:'stop',prompt_eval_count:1000,eval_count:100};
        return body.stream ? new Response(JSON.stringify(reply) + '\n', {headers:{'content-type':'application/x-ndjson'}})
            : Response.json(reply);
    };
    const sender = Object.assign(new EventEmitter(), {isDestroyed:() => false});
    const result = await plan({sender, senderFrame:{isDestroyed:()=>false, detached:false, send:jest.fn()}},
        {assistantId:assistant.id, requestId:randomUUID(), workspaceFiles:[{path:'/index.ts',content:mixed}],
            repairPaths:['/index.ts'], prompt});
    expect(events).toHaveLength(1);
    expect(result.error).toBeUndefined();
    return {sent:events[0], response:result.content};
}

const mandatory = {selection:'required', complete:true};
const onlyUi = {requested:true, bindings:{[uiId]:mandatory}, rootGuide:false};
test('synthetic K.2 admission fault versus the installed host on the same task and SDK', async () => {
    const installed = sdk();
    expect(installed.sdkVersion).toBe('1.17.0');
    // Simulate the old false alias promotion only in the selector's inputs.
    // The user's actual task, source, SDK, budget and transport are unchanged.
    const select = evidence.buildSdkEvidence;
    const synthetic = jest.spyOn(evidence,'buildSdkEvidence').mockImplementation((index, request) =>
        select(index, {...request, task:(request.task ?? request.prompt) + ' Base'}));
    const old = await capture(binding('UI.DOM'));
    synthetic.mockRestore();
    const fixed = await capture(binding('UI.DOM'));
    expect(old.sent).toEqual({requested:true, bindings:{[uiId]:mandatory,[rootId]:mandatory}, rootGuide:true});
    expect(fixed.sent).toEqual(onlyUi);
    expect(fixed.response).toEqual(old.response);
    expect(sdk().fingerprint).toBe(installed.fingerprint);
}, 30000);

test('Base alone and dual requests preserve root guidance independently', async () => {
    const root = await capture(binding('Base'));
    expect(root.sent).toMatchObject({requested:true, bindings:{[rootId]:mandatory}, rootGuide:true});
    expect(root.sent.bindings[uiId]?.selection).not.toBe('required');
    const both = await capture(binding('Base') + ' and ' + binding('UI.DOM'));
    expect(both.sent).toEqual({requested:true, bindings:{[uiId]:mandatory,[rootId]:mandatory}, rootGuide:true});
}, 30000);

test('a wrong mock answer follows a correct UI-only outbound contract', async () => {
    const {sent,response} = await capture(binding('UI.DOM'),true);
    expect(sent).toEqual(onlyUi);
    expect(response).toContain('new Base().createClassFromStyle({})');
}, 30000);

// A local repair can be supported by an actual registry pass. It is still
// historical evidence, independent of any release revalidation experiment.
function registryCase(change) {
    const header = "import {DOM as Widget} from '@anikitenko/fdo-sdk';\n";
    const view = {path:'/view.ts',content:header+'window.clearTimeout(0);'};
    const project = publishingFixture({dependencies:{'@anikitenko/fdo-sdk':'1.17.0'}});
    const other = Object.entries(project).map(([name,content]) => ({path:'/'+name,content}));
    const files = [...other,view];
    const edit = {...view,content:header+change};
    const after = [...other,edit];
    const publish = checkPublishingWorkspace;
    const services = {publish,host:()=>app.getVersion(),sdkIdentity:sdk,validator:createInstalledSdkValidator};
    const entry = {scope:'synthetic',id:randomUUID(),history:[]};
    const advance = data => {
        const {outcome} = transition({id:entry.id,revision:entry.history.length,...data},
            entry.history.length ? [entry] : [], services, {version:1,origin:randomUUID(),complete:true,edges:[]});
        entry.history.push({revision:entry.history.length+1,updated:Date.now(),status:'curated',outcome});
    };
    advance({op:'accepted', task:'fixture', step:'repair', before:files, changes:[edit],scoped:true,protectedTests:true});
    const {valid} = publish(after);
    advance({op:'checked',checks:{publishing:valid ? 'passed' : 'failed'},rejected:!valid});
    if (valid) advance({op:'applied',files:after});
    const state = {entries:[entry],enabled:true,capture:randomUUID()};
    return {
        files, entry,
        inspect:discovery=>memoryEvolution({...state,discovery},{files,services,policy:registryPolicyRevision,threshold:1}),
        retrieve:()=>{
            const capabilities = sdk();
            const checks = [];
            const matches = retrieveRepairs({state,files,targets:[view.path],semantic:false,publish,
                capabilities,host:services.host(),sdk:capabilities.fingerprint,skills:[],
                intent:'Fix publishing failure',onCheck:result=>checks.push(result)});
            return {matches, checks};
        },
    };
}

test('a project error predates transport and requires explicit local attribution', () => {
    const {files,inspect} = registryCase('window.clearTimeout(1);');
    expect(checkPublishingWorkspace(files).errors).toEqual([expect.stringMatching(/^DANGEROUS_RUNTIME_API: /)]);
    const target = files.at(-1);
    const corrected = {...target,content:target.content.replace('window.clearTimeout','clearTimeout')};
    expect(checkPublishingWorkspace([...files.slice(0,-1),corrected]).valid).toBe(true);
    const {candidates} = inspect();
    expect(candidates).toMatchObject([{cause:'unknown',reviewed:false}]);
    const review = updateDiscovery({decisions:[]},candidates,{op:'improvementReview',action:'review',
        id:candidates[0].id,cause:'project',severity:'low'});
    expect(inspect(review).candidates).toMatchObject([{cause:'project',reviewed:true}]);
    expect(globalThis.fetch).not.toHaveBeenCalled();
}, 30000);

test('ambiguous failed correction stays unknown even at the configured threshold', () => {
    const {inspect,entry} = registryCase('window.clearTimeout(2);');
    expect(entry.history.at(-1).outcome.rejected).toBe(true);
    expect(inspect().candidates).toMatchObject([{operation:'window.clearTimeout',cause:'unknown',included:true,
        reviewed:false,validations:[]}]);
    expect(globalThis.fetch).not.toHaveBeenCalled();
}, 30000);

test('runtime removal withdraws a previously retrievable root repair without retiring or rewriting it', () => {
    const {modules,dist} = copyMemorySdk(directory);
    getHostPluginNodeModulesPath.mockReturnValue(modules);
    const {entry,inspect,retrieve} = registryCase('clearTimeout(0);');
    const retained = structuredClone(entry);
    const original = sdk();
    expect(original.sdkVersion).toBe('1.17.0');
    expect(retrieve().matches).toHaveLength(1);
    expect(inspect().evaluations).toMatchObject([{revalidation:'historical'}]);

    // Only a disposable package copy is changed. No version bump or
    // declaration drift. The UI export still exists.
    const runtime = path.join(dist,'fdo-sdk.mjs');
    const originalSource = fs.readFileSync(runtime,'utf8');
    fs.writeFileSync(runtime,originalSource.replace(', DOM, DOMButton,',', DOMButton,'));
    const changed = sdk();
    const identity = inventory => inventory.entrypoints.map(item => [item.specifier,item.runtimeExportNames.includes('DOM')]);
    expect(identity(original)).toEqual([['@anikitenko/fdo-sdk',true],['@anikitenko/fdo-sdk/ui',true]]);
    expect(identity(changed)).toEqual([['@anikitenko/fdo-sdk',false],['@anikitenko/fdo-sdk/ui',true]]);
    expect(changed.sdkVersion).toBe(original.sdkVersion);
    expect(changed.fingerprint).not.toBe(original.fingerprint);
    expect(retrieve()).toMatchObject({matches:[],checks:[{reason:'SDK export removed'}]});
    expect(inspect().evaluations).toMatchObject([{applicability:'changed',revalidation:'required',reason:'SDK changed'}]);
    expect(entry).toEqual(retained);

    fs.writeFileSync(runtime,originalSource);
    expect(retrieve().matches).toHaveLength(1);

    // A metadata-only version change asks for revalidation. It is not
    // evidence that the project no longer needs its workaround.
    const manifest = path.join(dist,'../package.json');
    const pkg = JSON.parse(fs.readFileSync(manifest,'utf8'));
    fs.writeFileSync(manifest,JSON.stringify({...pkg,version:'1.17.0-synthetic'}));
    expect(sdk().sdkVersion).toBe('1.17.0-synthetic');
    expect(inspect().evaluations).toMatchObject([{applicability:'changed',revalidation:'required'}]);
    expect(entry).toEqual(retained);
    expect(globalThis.fetch).not.toHaveBeenCalled();
}, 30000);
