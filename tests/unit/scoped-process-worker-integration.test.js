/** @jest-environment node */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import childProcess, {fork} from 'node:child_process';
import {once} from 'node:events';
import * as sdk from '@anikitenko/fdo-sdk';
import {buildPluginRuntimeBootstrapSource} from '../../src/utils/plugins/security/pluginRuntimeSecurity';
import {buildRuntimeSecurityPolicy} from '../../src/utils/plugins/security/pluginCapabilities';
import {createScopedProcessBroker} from '../../src/utils/plugins/security/scopedProcessSessions';
import {setHostSharedProcessScopes} from '../../src/utils/plugins/security/privilegedProcessScopeRegistry';
import {attachHostServiceBridge} from '../../src/utils/hostServices/workerBridge.cjs';

// The paired SDK is installed before this suite runs; older released SDKs have no session facade.
const pairedTest = typeof sdk.requestScopedProcessStart === 'function' ? test : test.skip;
const grants = ['system.process.start', 'system.process.exec', 'system.process.scope.fixture'];
const source = `
const timer=setInterval(()=>{},1000);
process.on('SIGTERM',()=>{process.stdout.write('final\\n');clearInterval(timer);});
process.stdout.write('rea');setImmediate(()=>process.stdout.write('dy:'+process.pid+'\\n'));
process.stderr.write('private-output-marker\\n');
`;
let root, broker, workers, closes;
function waitMessage(child, predicate) {
    const old = child.messages.find(predicate);
    if (old) return Promise.resolve(old);
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => done(new Error(`Worker response timed out. ${child.errors}`)), 7000);
        const message = value => {if (predicate(value)) done(null, value);};
        const exit = () => done(new Error(`Worker exited. ${child.errors}`));
        function done(error, value) {
            clearTimeout(timer); child.off('message', message); child.off('exit', exit);
            error ? reject(error) : resolve(value);
        }
        child.on('message', message); child.once('exit', exit);
    });
}
async function command(child, action, payload = {}) {
    const tag = `${action}-${child.counter++}`;
    const reply = waitMessage(child, value => value.type === 'reply' && value.tag === tag);
    child.send({fixture: true, tag, action, ...payload});
    return reply;
}
async function worker(hostGrants = grants, confirm = async () => true) {
    const home = path.join(root, `worker-${workers.length}`);
    fs.mkdirSync(home);
    fs.writeFileSync(path.join(home, 'entry.cjs'), `
const {FDO_SDK,PluginRegistry,requestScopedProcessStart,requestScopedProcessStop}=require('@anikitenko/fdo-sdk');
PluginRegistry.configureCapabilities({granted:${JSON.stringify(grants)}});
class Fixture extends FDO_SDK {get metadata(){return {id:'fixture',name:'Fixture',author:'Tests',version:'1.0.0',icon:'cog',description:'Local process fixture'};}init(){}render(){return '<p>Fixture</p>';}}
const plugin=new Fixture();
process.on('message',async message=>{
 if(!message.fixture)return;
 const {tag,action}=message;
 try {
  if(action==='operation'){
   const api=require('@anikitenko/fdo-sdk');
   const receipt=await api.requestScopedProcessOperationStart({primary:{scopeId:'fixture',command:process.execPath,
       args:['-e','process.exitCode=7'],cwd:${JSON.stringify(os.tmpdir())}}});
   process.send({type:'reply',tag,response:receipt});
  } else if(action==='operationStatus'){
   const api=require('@anikitenko/fdo-sdk');
   process.send({type:'reply',tag,response:await api.getScopedProcessOperationStatus(message.id)});
  } else if(action==='start'){
   const response=await requestScopedProcessStart('fixture',{command:process.execPath,args:['-e',${JSON.stringify(source)}],cwd:${JSON.stringify(os.tmpdir())},reason:'private-request-marker'},{output:true});
   if(!response.ok){process.send({type:'reply',tag,response});return;}
   const session=response.result;process.send({type:'reply',tag,response:{ok:true,sessionId:session.sessionId}});
   session.exited.then(result=>process.send({type:'exited',tag,result}),error=>process.send({type:'exited',tag,code:error.code}));
   void (async()=>{let pending='',ready=0,stdout='',stderr='';
    for await(const event of session.events){
     if(event.type==='output'){
      if(event.stream==='stderr')stderr+=event.data;
      else {stdout+=event.data;pending+=event.data;const lines=pending.split('\\n');pending=lines.pop();
       for(const line of lines)if(line.startsWith('ready:')){ready++;process.send({type:'ready',tag,pid:Number(line.slice(6)),ready});if(!message.consume)await new Promise(()=>{});}
      }
     }
     if(event.type==='terminal')process.send({type:'observed',tag,result:event.result,ready,stdout,stderr});
    }
   })().catch(error=>process.send({type:'observation-error',tag,code:error.code}));
  } else if(action==='stop')process.send({type:'reply',tag,response:await requestScopedProcessStop(message.sessionId)});
  else if(action==='dispose'){await plugin.dispose();process.send({type:'reply',tag,disposed:true});}
  else if(action==='clear'){const clearing=PluginRegistry.clearPlugin();process.send({type:'clearing',tag});await clearing;process.send({type:'reply',tag,disposed:true});}
 }catch(error){process.send({type:'reply',tag,code:error.code || 'FAILED'});}
});
process.send({type:'loaded'});
`);
    const child = fork(path.join(root, 'bootstrap.cjs'), [], {
        execArgv: ['-r', path.join(root, 'port.cjs')], silent: true, cwd: home,
        env: {...process.env, FDO_PLUGIN_RUNTIME_ENTRY: path.join(home, 'entry.cjs'),
            FDO_PLUGIN_NODE_PATH: path.resolve('node_modules'), FDO_PLUGIN_CAPABILITIES: grants.join(','),
            FDO_PLUGIN_POLICY_JSON: JSON.stringify(buildRuntimeSecurityPolicy(grants)),
            PLUGIN_HOME: home, PLUGIN_CODE_HOME: home, FDO_SDK_LOG_ROOT: path.join(home, 'logs')},
    });
    child.postMessage = value => child.send(value, () => {});
    child.messages = []; child.counter = 0; child.errors = ''; child.logs = '';
    child.on('message', value => child.messages.push(value));
    child.stderr.on('data', value => {child.errors += value.toString();});
    child.stdout.on('data', value => {child.logs += value.toString();});
    workers.push(child);
    const endpoint = broker.bind({pluginId: 'fixture', isCurrent: () => child.exitCode === null && child.signalCode === null,
        getGrants: () => hostGrants, confirm});
    const close = attachHostServiceBridge(child, {operation: endpoint.operation, close: endpoint.close,
        request() {throw new Error('Process sessions must not initialize other host services.');}});
    closes.push(close); child.closeBridge = close;
    await waitMessage(child, value => value.type === 'loaded');
    return child;
}
beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'fdo-process-workers-'));
    fs.writeFileSync(path.join(root, 'bootstrap.cjs'), buildPluginRuntimeBootstrapSource());
    fs.writeFileSync(path.join(root, 'port.cjs'), `
const {EventEmitter}=require('node:events');const port=new EventEmitter();process.parentPort=port;
port.postMessage=message=>process.send(message);
process.on('message',message=>port.emit('message',{data:message}));
process.on('disconnect',()=>port.emit('close'));
`);
    broker = createScopedProcessBroker(); workers = []; closes = [];
    setHostSharedProcessScopes([{scope: 'fixture', title: 'Local fixture', allowedExecutables: [process.execPath],
        allowedCwdRoots: [os.tmpdir()], allowedEnvKeys: [], requireConfirmation: false, timeoutCeilingMs: 30000}]);
});
afterEach(async () => {
    for (const close of closes) close();
    await broker.close();
    await Promise.all(workers.map(async child => {
        if (child.exitCode !== null || child.signalCode !== null) return;
        const exited = once(child, 'exit'); child.kill(); await exited;
    }));
    jest.restoreAllMocks();
    fs.rmSync(root, {recursive: true, force: true});
    setHostSharedProcessScopes([]);
});

pairedTest('readiness changes once before exit; private output bypasses logging and Stop confirms termination', async () => {
    const child = await worker();
    const started = await command(child, 'start', {consume: true});
    expect(started.response.ok).toBe(true);
    const ready = await waitMessage(child, value => value.type === 'ready');
    expect(ready.ready).toBe(1);
    expect(() => process.kill(ready.pid, 0)).not.toThrow();
    const stopped = await command(child, 'stop', {sessionId: started.response.sessionId});
    expect(stopped.response).toMatchObject({ok: true, result: {reason: 'stopped', exitCode: 0}});
    expect(() => process.kill(ready.pid, 0)).toThrow();
    const observed = await waitMessage(child, value => value.type === 'observed');
    expect(observed).toMatchObject({ready: 1, stdout: `ready:${ready.pid}\nfinal\n`, stderr: 'private-output-marker\n'});
    expect(observed.result).toEqual(stopped.response.result);
    expect(child.logs + child.errors).not.toMatch(/private-output-marker|private-request-marker/);
});

pairedTest.each(['dispose', 'clear', 'unload', 'exit', 'disconnect'])('%s terminates host children without a renderer or cooperative event consumption', async action => {
    const child = await worker();
    await command(child, 'start');
    const {pid} = await waitMessage(child, value => value.type === 'ready');
    if (action === 'dispose') expect((await command(child, action)).disposed).toBe(true);
    else if (action === 'clear') expect((await command(child, action)).disposed).toBe(true);
    else if (action === 'unload') child.closeBridge();
    else if (action === 'disconnect') child.disconnect();
    else {const exited = once(child, 'exit'); child.kill('SIGKILL'); await exited;}
    await broker.close();
    expect(() => process.kill(pid, 0)).toThrow();
    if (action === 'unload') {
        expect(await waitMessage(child, value => value.type === 'exited')).toMatchObject({code: 'UNAVAILABLE'});
        expect(child.listenerCount('message')).toBe(1);
    }
});

pairedTest('unloading a worker cancels pending consent without launching a child', async () => {
    setHostSharedProcessScopes([{scope: 'fixture', title: 'Local fixture', allowedExecutables: [process.execPath],
        allowedCwdRoots: [os.tmpdir()], allowedEnvKeys: [], requireConfirmation: true, timeoutCeilingMs: 30000}]);
    let entered, approve;
    const confirming = new Promise(resolve => {approve = resolve;});
    const requested = new Promise(resolve => {entered = resolve;});
    const child = await worker(grants, () => {entered(); return confirming;});
    const starting = command(child, 'start');
    await requested;
    child.closeBridge();
    expect((await starting).response).toMatchObject({ok: false, code: 'UNAVAILABLE'});
    approve(true);
    await broker.close();
    expect(child.messages.some(value => value.type === 'ready')).toBe(false);
});

pairedTest('host denial remains authoritative and copied IDs cannot control another worker', async () => {
    const denied = await worker([]);
    expect((await command(denied, 'start')).response).toMatchObject({ok: false, code: 'CAPABILITY_DENIED'});
    const first = await worker(), other = await worker();
    const started = await command(first, 'start');
    await waitMessage(first, value => value.type === 'ready');
    expect((await command(other, 'stop', {sessionId: started.response.sessionId})).response).toMatchObject({ok: false, code: 'SESSION_NOT_FOUND'});
    first.closeBridge();
    const replacement = await worker();
    expect((await command(replacement, 'stop', {sessionId: started.response.sessionId})).response).toMatchObject({ok: false, code: 'SESSION_NOT_FOUND'});
});

pairedTest('registry clearing stops a launch whose approval completes during disposal', async () => {
    setHostSharedProcessScopes([{scope: 'fixture', title: 'Local fixture', allowedExecutables: [process.execPath],
        allowedCwdRoots: [os.tmpdir()], allowedEnvKeys: [], requireConfirmation: true, timeoutCeilingMs: 30000}]);
    let entered, approve;
    const requested = new Promise(resolve => {entered = resolve;});
    const decision = new Promise(resolve => {approve = resolve;});
    const child = await worker(grants, () => {entered(); return decision;});
    const spawn = jest.spyOn(childProcess, 'spawn');
    const starting = command(child, 'start');
    await requested;
    const clearing = command(child, 'clear');
    await waitMessage(child, value => value.type === 'clearing');
    approve(true);
    expect((await starting).response).toMatchObject({ok: false, code: 'UNAVAILABLE'});
    expect((await clearing).disposed).toBe(true);
    expect(spawn).toHaveBeenCalledTimes(1);
    const launched = spawn.mock.results[0].value;
    expect(() => process.kill(launched.pid, 0)).toThrow();
});

test('SDK 1.12 worker transports the operation receipt and reconciles a real failed command', async () => {
    const child = await worker();
    const {response} = await command(child,'operation');
    expect(response.ok).toBe(true);
    expect(child.messages.some(message=>message.type==='HOST_UI_CORRELATION_V1')).toBe(true);
    for (let i=0;i<90;i++) {
        const {response:current} = await command(child,'operationStatus',{id:response.result.operationId});
        expect(current.ok).toBe(true);
        if (current.result.phase==='failed') {
            expect(current.result).toMatchObject({exitCode:7,terminationConfirmed:true,failure:{code:'NONZERO_EXIT'}});
            return;
        }
        await new Promise(resolve=>setTimeout(resolve,25));
    }
    throw Error('Missing terminal operation');
});
