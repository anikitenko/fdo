/** @jest-environment node */
import childProcess from 'node:child_process';
import {createScopedProcessBroker} from '../../src/utils/plugins/security/scopedProcessSessions';
import {setHostSharedProcessScopes} from '../../src/utils/plugins/security/privilegedProcessScopeRegistry';
import {windowsLaunchPacket, windowsSupervisor} from '../../src/utils/plugins/security/windowsElevation';

const platform = Object.getOwnPropertyDescriptor(process, 'platform');
const grants = ['system.process.exec','system.process.start','system.process.start.elevated','system.process.scope.review'];
const message = 'Check the network interface.';
let broker;
function setup(os, confirm) {
    Object.defineProperty(process, 'platform', {value:os});
    const command = os === 'win32' ? '/fixture/tool.exe' : '/usr/bin/printf';
    setHostSharedProcessScopes([{scope:'review',allowedExecutables:[command],allowedCwdRoots:['/tmp'],requireConfirmation:false}]);
    broker = createScopedProcessBroker();
    const endpoint = broker.bind({pluginId:'review',isCurrent:()=>true,getGrants:()=>grants,confirm});
    const start = () => endpoint.operation('process.start',{scopeId:'review',elevated:true,output:true,
        elevationMessage:message,payload:{command,args:['%s','secret-fixture'],cwd:'/tmp'}});
    return {endpoint,start};
}
afterEach(async () => {
    Object.defineProperty(process,'platform',platform);
    await broker?.close();
    setHostSharedProcessScopes([]);
    jest.restoreAllMocks();
});

test.each(['linux','win32'])('%s shows attributed explanation on each request and cancels before OS launch', async os => {
    const confirm = jest.fn(async () => false);
    const spawn = jest.spyOn(childProcess, 'spawn');
    const {start} = setup(os,confirm);
    for (let i=0; i<2; i++) expect(await start()).toMatchObject({ok:false,code:'CANCELLED'});
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(confirm.mock.calls[0][0].detail).toContain('Plugin explanation: ' + message);
    expect(JSON.stringify(confirm.mock.calls)).not.toContain('secret-fixture');
    expect(spawn).not.toHaveBeenCalled();
});

test('UAC supervisor binds the launch packet without including plugin data in its script', () => {
    const packet = windowsLaunchPacket({command:'C:\\Tools\\tool.exe',cwd:'C:\\Tools',args:['','a b','a"b','c\\'],input:'private'});
    expect(JSON.parse(packet).arguments).toBe('"" "a b" "a\\"b" "c\\\\"');
    const script = windowsSupervisor('fixture',packet);
    expect(script).not.toMatch(/private|tool\.exe|PREFIX|LENGTH|DIGEST/);
    expect(script).toContain('fixture-');
});

const unixTest = process.platform === 'win32' ? test.skip : test;
unixTest('Linux supervisor streams output and reports exit with only pkexec substituted',async () => {
    const spawn = childProcess.spawn;
    const mock = jest.spyOn(childProcess,'spawn').mockImplementation((file,args,options) => {
        return spawn(args[1],args.slice(2),options);
    });
    const {start,endpoint} = setup('linux',async()=>true);
    const launched = await start(); expect(launched.code).toBeUndefined();
    expect(mock.mock.calls[0][0]).toBe('/usr/bin/pkexec');
    expect(JSON.stringify(mock.mock.calls)).not.toContain('secret-fixture');
    expect(launched.ok).toBe(true);
    const event = await endpoint.operation('process.next', launched.result);
    expect(Buffer.from(event.event.dataBase64,'base64').toString()).toBe('secret-fixture');
    expect((await endpoint.operation('process.exited',launched.result)).result.exitCode).toBe(0);
});

unixTest.each([[126,'CANCELLED'],[127,'ACCESS_DENIED']])('pkexec exit %i maps to %s',async (code,expected) => {
    const spawn = childProcess.spawn;
    jest.spyOn(childProcess,'spawn').mockImplementation((_file,_args,options) =>
        spawn(process.execPath,['-e', 'process.exit(' + code + ')'],options));
    const {start} = setup('linux',async()=>true);
    expect(await start()).toMatchObject({ok:false,code:expected});
});

unixTest('per-command elevation clears an inherited TERM mask before exec', async () => {
    const spawn = childProcess.spawn;
    jest.spyOn(childProcess, 'spawn').mockImplementation((_file, args, options) =>
        spawn(
            args[1],
            [
                '-MPOSIX',
                '-e',
                'sigprocmask(SIG_BLOCK, POSIX::SigSet->new(SIGTERM)) or die $!; exec @ARGV or die $!;',
                '--',
                ...args.slice(1),
            ],
            options,
        ),
    );
    const { endpoint } = setup('linux', async () => true);
    setHostSharedProcessScopes([
        {
            scope: 'review',
            allowedExecutables: ['/bin/sleep'],
            allowedCwdRoots: ['/tmp'],
            requireConfirmation: false,
        },
    ]);
    const receipt = await endpoint.operation('process.start', {
        scopeId: 'review',
        elevated: true,
        output: false,
        elevationMessage: message,
        payload: { command: '/bin/sleep', args: ['10'], cwd: '/tmp' },
    });
    expect(receipt.ok).toBe(true);
    const stopped = await endpoint.operation('process.stop', receipt.result);
    expect(stopped).toMatchObject({ ok: true, result: { reason: 'stopped', signal: 'SIGTERM' } });
});
