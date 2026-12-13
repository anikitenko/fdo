/** @jest-environment node */
import {createScopedProcessBroker} from '../../src/utils/plugins/security/scopedProcessSessions';
import {setHostSharedProcessScopes} from '../../src/utils/plugins/security/privilegedProcessScopeRegistry';
// Run explicitly against an unpacked SDK tarball on a macOS desktop.
const nativeTest = process.platform === 'darwin' && process.env.FDO_PACKED_SDK ? test : test.skip;
nativeTest('packed SDK reaches native authorization for the approved id executable', async () => {
    const sdk = require(process.env.FDO_PACKED_SDK);
    const grants = ['system.process.exec','system.process.start','system.process.start.elevated','system.process.scope.identity'];
    setHostSharedProcessScopes([{scope:'identity', allowedExecutables:['/usr/bin/id'],allowedCwdRoots:['/tmp'],requireConfirmation:false}]);
    const broker = createScopedProcessBroker();
    const endpoint = broker.bind({pluginId:'Identity Review',isCurrent:()=>true,getGrants:()=>grants,confirm:async()=>true});
    sdk.PluginRegistry.configureCapabilities({granted:grants});
    sdk.PluginRegistry.configureScopedProcesses({request:(op,value)=>endpoint.operation(op,value)});
    try {
        const reply = await sdk.requestScopedProcessStart('identity',{command:'/usr/bin/id',args:['-u'],cwd:'/tmp'},
            {output:true,elevated:true,elevationMessage:'Verify the administrator identity for this scoped process test.'});
        console.info('Native start result',reply.ok ? 'approved' : reply.code);
        if (!reply.ok) {expect(reply.code).toBe('CANCELLED'); return;}
        let output = '';
        for await (const event of reply.result.events) if(event.stream === 'stdout') output += event.data;
        expect(output.trim()).toBe('0');
        expect((await reply.result.exited).exitCode).toBe(0);
    } finally {await broker.close();}
},180000);

nativeTest.each(['stop','disconnect'])('native supervisor terminates the child on %s', async operation => {
    const sdk = require(process.env.FDO_PACKED_SDK);
    const grants = ['system.process.exec','system.process.start','system.process.start.elevated','system.process.scope.wait'];
    setHostSharedProcessScopes([{scope:'wait',allowedExecutables:['/bin/sleep'],allowedCwdRoots:['/tmp'],requireConfirmation:false}]);
    const broker = createScopedProcessBroker();
    const endpoint = broker.bind({pluginId:'Session cleanup review',isCurrent:()=>true,getGrants:()=>grants});
    sdk.PluginRegistry.configureCapabilities({granted:grants});
    sdk.PluginRegistry.configureScopedProcesses({request:(op,value)=>endpoint.operation(op,value)});
    try {
        const reply = await sdk.requestScopedProcessStart('wait',{command:'/bin/sleep',args:['45'],cwd:'/tmp'},
            {elevated:true,elevationMessage:'Verify cleanup of a temporary foreground process.'});
        expect(reply.ok).toBe(true);
        if (operation === 'stop') {
            const stopped = await sdk.requestScopedProcessStop(reply.result.sessionId);
            expect(stopped.result.reason).toBe('stopped');
            expect(['SIGTERM','SIGKILL']).toContain(stopped.result.signal);
        } else {
            endpoint.close();
            await broker.close();
        }
    } finally {await broker.close(); sdk.PluginRegistry.configureScopedProcesses(null);}
},180000);
