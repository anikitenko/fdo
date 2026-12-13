/** @jest-environment node */
import * as elevation from '../../src/utils/plugins/security/elevatedProcess';
import childProcess from 'node:child_process';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import os from 'node:os';
import {createScopedProcessBroker} from '../../src/utils/plugins/security/scopedProcessSessions';
import {ScopedProcessQueue} from '../../src/utils/plugins/security/scopedProcessQueue.cjs';
import {setHostSharedProcessScopes} from '../../src/utils/plugins/security/privilegedProcessScopeRegistry';
import {normalizeCapabilityList} from '../../src/utils/plugins/security/pluginCapabilities';
import {getCapabilityPresentation} from '../../src/utils/presentation/capabilityPresentation';
import {applyCapabilityToggle} from '../../src/utils/plugins/security/pluginCapabilitySelection';

const grants = ['system.process.start', 'system.process.exec', 'system.process.scope.fixture'];
const forever = `process.on('SIGTERM',()=>{process.stdout.write('final\\n');process.exitCode=0;clearInterval(timer);});
const timer=setInterval(()=>{},1000);process.stdout.write('rea');setImmediate(()=>process.stdout.write('dy\\n'));process.stderr.write('notice\\n');`;
let broker, endpoints;
function scope(overrides = {}) {
    setHostSharedProcessScopes([{
        scope: 'fixture', title: 'Local fixture', allowedExecutables: [process.execPath, '/missing/process-fixture'],
        allowedCwdRoots: [os.tmpdir()], allowedEnvKeys: ['FIXTURE'], timeoutCeilingMs: 30000,
        requireConfirmation: false, ...overrides,
    }]);
}
function bind(overrides = {}) {
    const endpoint = broker.bind({pluginId: 'fixture-plugin', isCurrent: () => true,
        getGrants: () => grants, confirm: async () => true, ...overrides});
    endpoints.push(endpoint);
    return endpoint;
}
const start = (endpoint, source = forever, extra = {}) => endpoint.operation('process.start', {
    scopeId: 'fixture', payload: {command: process.execPath, args: ['-e', source], cwd: os.tmpdir(), ...extra}, output: true,
});
const next = (endpoint, sessionId) => endpoint.operation('process.next', {sessionId});
async function until(endpoint, sessionId, predicate) {
    const events = [];
    while (!predicate(events)) {
        const reply = await next(endpoint, sessionId);
        if (reply.event) events.push(reply.event);
    }
    return events;
}
const text = events => events.filter(event => event.type === 'output' && event.stream === 'stdout')
    .map(event => Buffer.from(event.dataBase64, 'base64').toString()).join('');
beforeEach(() => {broker = createScopedProcessBroker(); endpoints = []; scope();});
afterEach(async () => {
    for (const endpoint of endpoints) endpoint.close();
    await broker.close();
    jest.restoreAllMocks(); jest.useRealTimers(); setHostSharedProcessScopes([]);
});

test('Start returns while alive; concurrent Stop waits for final output and confirmed close', async () => {
    let current = grants;
    const endpoint = bind({getGrants: () => current});
    const launched = await start(endpoint);
    expect(launched.ok).toBe(true);
    const {sessionId} = launched.result;
    const events = await until(endpoint, sessionId, values => text(values).includes('ready\n'));
    current = [];
    const [a, b] = await Promise.all([endpoint.operation('process.stop', {sessionId}), endpoint.operation('process.stop', {sessionId})]);
    expect(a).toMatchObject({ok: true, result: {sessionId, reason: 'stopped', exitCode: 0, signal: null}});
    expect(b.result).toEqual(a.result);
    events.push(...await until(endpoint, sessionId, values => values.some(event => event.type === 'terminal')));
    expect(text(events)).toBe('ready\nfinal\n');
    expect(events.filter(event => event.stream === 'stderr').map(event => Buffer.from(event.dataBase64, 'base64').toString()).join('')).toBe('notice\n');
    expect(events.at(-1).result).toEqual(a.result);
    await endpoint.operation('process.ack', {sessionId});
    expect((await endpoint.operation('process.stop', {sessionId})).result).toEqual(a.result);
    current = grants;
    const fresh = await start(endpoint);
    expect(fresh.result.sessionId).not.toBe(sessionId);
});

test('immediate nonzero exits remain terminal data and preserve their final bytes', async () => {
    const endpoint = bind();
    const {result: {sessionId}} = await start(endpoint, "process.stdout.write('immediate');process.exitCode=7;");
    const events = await until(endpoint, sessionId, values => values.some(event => event.type === 'terminal'));
    expect(text(events)).toBe('immediate');
    expect(events.at(-1).result).toEqual({sessionId, reason: 'exited', exitCode: 7, signal: null});
    expect((await endpoint.operation('process.stop', {sessionId})).result).toEqual(events.at(-1).result);
});

test.each([[999999, 150], [75, 75]])('explicit timeout %i starts at spawn and respects the scope ceiling', async (timeoutMs, effectiveMs) => {
    jest.useFakeTimers();
    scope({timeoutCeilingMs: 150});
    const child = syntheticChild();
    jest.spyOn(childProcess, 'spawn').mockReturnValue(child);
    const endpoint = bind();
    const opening = start(endpoint, forever, {timeoutMs});
    await jest.advanceTimersByTimeAsync(1000);
    expect(child.kill).not.toHaveBeenCalled();
    child.emit('spawn');
    const {result: {sessionId}} = await opening;
    child.stdout.write('ready\n');
    await jest.advanceTimersByTimeAsync(effectiveMs - 1);
    expect(child.kill).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(child.kill).toHaveBeenCalledWith('SIGTERM');
    child.emit('close', null, 'SIGTERM');
    const events = await until(endpoint, sessionId, values => values.some(event => event.type === 'terminal'));
    expect(text(events)).toContain('ready\n');
    expect(events.at(-1).result.reason).toBe('timeout');
});

test.each(grants)('missing %s is denied before any child exists', async missing => {
    const spawn = jest.spyOn(childProcess, 'spawn');
    const response = await start(bind({getGrants: () => grants.filter(value => value !== missing)}));
    expect(response).toMatchObject({ok: false, code: 'CAPABILITY_DENIED'});
    expect(spawn).not.toHaveBeenCalled();
});

test('policy rejection and spawn errors never expose payloads in metadata, errors or audit', async () => {
    const audit = jest.fn(), confirm = jest.fn(async () => true), marker = 'SECRET-MARKER';
    scope({requireConfirmation: true});
    const endpoint = bind({audit, confirm});
    const denied = await start(endpoint, marker, {env: {DENIED: marker}, reason: marker, input: marker});
    expect(denied).toMatchObject({ok: false, code: 'SCOPE_VIOLATION'});
    const failed = await start(endpoint, marker, {command: '/missing/process-fixture', env: {FIXTURE: marker}, reason: marker, input: marker});
    expect(failed).toMatchObject({ok: false, code: 'PROCESS_SPAWN_ENOENT'});
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(JSON.stringify([denied, failed, audit.mock.calls, confirm.mock.calls])).not.toContain(marker);
});

test('unload during approval invalidates access before asynchronous consent can spawn', async () => {
    scope({requireConfirmation: true});
    let approve;
    const confirming = new Promise(resolve => {approve = resolve;});
    let notified;
    const entered = new Promise(resolve => {notified = resolve;});
    const spawn = jest.spyOn(childProcess, 'spawn');
    const endpoint = bind({confirm: () => {notified(); return confirming;}});
    const pending = start(endpoint);
    await entered;
    endpoint.close();
    expect(await pending).toMatchObject({ok: false, code: 'UNAVAILABLE'});
    approve(true);
    await Promise.resolve();
    expect(spawn).not.toHaveBeenCalled();
});

test('revoked grants are checked again after approval', async () => {
    scope({requireConfirmation: true});
    let current = grants;
    const spawn = jest.spyOn(childProcess, 'spawn');
    const endpoint = bind({getGrants: () => current, confirm: async () => {current = []; return true;}});
    expect(await start(endpoint)).toMatchObject({code: 'CAPABILITY_DENIED'});
    expect(spawn).not.toHaveBeenCalled();
});

test('changed scope limits invalidate pending approval before spawn', async () => {
    scope({requireConfirmation: true});
    const spawn = jest.spyOn(childProcess, 'spawn');
    const endpoint = bind({confirm: async () => {scope({requireConfirmation: true, timeoutCeilingMs: 15000}); return true;}});
    expect(await start(endpoint)).toMatchObject({code: 'SCOPE_VIOLATION'});
    expect(spawn).not.toHaveBeenCalled();
});

test('ownership is endpoint-local and old instances cannot access retained outcomes', async () => {
    const first = bind(), other = bind({pluginId: 'other-plugin'});
    const {result: {sessionId}} = await start(first, 'process.exitCode=0;');
    await until(first, sessionId, values => values.some(event => event.type === 'terminal'));
    for (const operation of ['process.next', 'process.exited', 'process.stop', 'process.unsubscribe', 'process.ack']) {
        await expect(other.operation(operation, {sessionId})).rejects.toMatchObject({code: 'SESSION_NOT_FOUND'});
    }
    first.close();
    await expect(bind().operation('process.stop', {sessionId})).rejects.toMatchObject({code: 'SESSION_NOT_FOUND'});
});

test('opening sessions enforce per-instance and host-wide limits before spawn', async () => {
    scope({requireConfirmation: true});
    const spawn = jest.spyOn(childProcess, 'spawn');
    const opening = [];
    for (let owner = 0; owner < 8; owner++) {
        const endpoint = bind({confirm: () => new Promise(() => {})});
        for (let index = 0; index < 8; index++) opening.push(start(endpoint));
        expect(await start(endpoint)).toMatchObject({code: 'SESSION_LIMIT'});
    }
    expect(await start(bind())).toMatchObject({code: 'SESSION_LIMIT'});
    for (const endpoint of endpoints) endpoint.close();
    expect((await Promise.all(opening)).every(value => value.code === 'UNAVAILABLE')).toBe(true);
    expect(spawn).not.toHaveBeenCalled();
});

test.each([32768, 1])('host output is bounded for %i-byte records and reserves the terminal packet', size => {
    const queue = new ScopedProcessQueue();
    const count = size === 1 ? 258 : 6, retained = size === 1 ? 256 : 4;
    for (let sequence = 0; sequence < count; sequence++) queue.push({
        type: 'output', sessionId: 'fixture', stream: 'stdout', sequence, data: Buffer.alloc(size),
    });
    queue.push({type: 'terminal', sessionId: 'fixture', result: {}});
    expect(queue.shift()).toEqual({type: 'gap', sessionId: 'fixture', stream: 'stdout',
        fromSequence: 0, toSequence: count - retained - 1, droppedBytes: (count - retained) * size});
    for (let sequence = count - retained; sequence < count; sequence++) expect(queue.shift().sequence).toBe(sequence);
    expect(queue.shift().type).toBe('terminal');
    expect(queue.shift()).toBeUndefined();
});

function syntheticChild() {
    const child = new EventEmitter();
    child.stdout = new PassThrough(); child.stderr = new PassThrough(); child.stdin = new PassThrough();
    child.kill = jest.fn(() => false);
    return child;
}
test.each([false, true])('omitting timeoutMs keeps the session alive until Stop (elevated=%s)', async elevated => {
    jest.useFakeTimers();
    const child = syntheticChild();
    const launch = elevated ? jest.spyOn(elevation, 'launchElevated') : jest.spyOn(childProcess, 'spawn');
    launch.mockImplementation(() => {
        Promise.resolve().then(() => child.emit('spawn'));
        return child;
    });
    const endpoint = bind({getGrants: () => [...grants, 'system.process.start.elevated']});
    const response = await endpoint.operation('process.start', {
        scopeId: 'fixture', elevated, payload: {command: process.execPath, cwd: os.tmpdir()},
    });
    expect(response.ok).toBe(true);
    await jest.advanceTimersByTimeAsync(86400000);
    expect(child.kill).not.toHaveBeenCalled();
    const stopped = endpoint.operation('process.stop', response.result);
    expect(child.kill).toHaveBeenCalledWith('SIGTERM');
    child.emit('close', null, 'SIGTERM');
    expect((await stopped).result.reason).toBe('stopped');
});

test('a timed approval cannot silently authorize an unlimited session', async () => {
    scope({requireConfirmation: true});
    const confirm = jest.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const endpoint = bind({confirm});
    const first = await start(endpoint, 'process.exit(0)', {timeoutMs: 5000});
    expect(first.ok).toBe(true);
    expect(await start(endpoint)).toMatchObject({ok: false, code: 'CANCELLED'});
    expect(confirm.mock.calls[1][0].detail).toContain('No runtime limit');
});

test('observed exit wins a Stop race, and successful Stop cannot precede close', async () => {
    const child = syntheticChild();
    jest.spyOn(childProcess, 'spawn').mockImplementation(() => {queueMicrotask(() => child.emit('spawn')); return child;});
    const endpoint = bind(), launched = await start(endpoint);
    const {sessionId} = launched.result;
    child.emit('exit', 3, null);
    let stopped = false;
    const stop = endpoint.operation('process.stop', {sessionId}).then(value => {stopped = true; return value;});
    await Promise.resolve();
    expect(stopped).toBe(false);
    expect(child.kill).not.toHaveBeenCalled();
    child.emit('close', 3, null);
    expect((await stop).result.reason).toBe('exited');
    expect(child.eventNames()).toEqual([]);
    expect(child.stdout.listenerCount('data')).toBe(0);
});

test('failed termination escalates and reports failure without fabricating exit', async () => {
    const child = syntheticChild();
    jest.spyOn(childProcess, 'spawn').mockImplementation(() => {queueMicrotask(() => child.emit('spawn')); return child;});
    const endpoint = bind(), {result: {sessionId}} = await start(endpoint);
    jest.useFakeTimers();
    const stopping = endpoint.operation('process.stop', {sessionId});
    await jest.advanceTimersByTimeAsync(2000);
    expect(await stopping).toMatchObject({ok: false, code: 'PROCESS_STOP_FAILED'});
    expect(child.kill.mock.calls).toEqual([['SIGTERM'], ['SIGKILL']]);
    await expect(next(endpoint, sessionId)).rejects.toMatchObject({code: 'PROCESS_STOP_FAILED'});
    endpoint.close();
    child.emit('close', null, 'SIGKILL');
    expect(child.eventNames()).toEqual([]);
    expect(jest.getTimerCount()).toBe(0);
});

test('unobserved outcomes consume capacity; acknowledgement enables bounded retained Stop results', async () => {
    const children = [];
    jest.spyOn(childProcess, 'spawn').mockImplementation(() => {
        const child = syntheticChild(); children.push(child);
        queueMicrotask(() => {child.emit('spawn'); child.emit('exit', 0, null); child.emit('close', 0, null);});
        return child;
    });
    const endpoint = bind(), ids = [];
    for (let index = 0; index < 8; index++) ids.push((await start(endpoint)).result.sessionId);
    expect(await start(endpoint)).toMatchObject({code: 'SESSION_LIMIT'});
    for (const sessionId of ids) await endpoint.operation('process.ack', {sessionId});
    for (let index = 0; index < 121; index++) {
        const {result: {sessionId}} = await start(endpoint);
        await endpoint.operation('process.ack', {sessionId});
    }
    await expect(endpoint.operation('process.stop', {sessionId: ids[0]})).rejects.toMatchObject({code: 'SESSION_NOT_FOUND'});
    expect((await endpoint.operation('process.stop', {sessionId: ids[1]})).ok).toBe(true);
    const now = Date.now();
    jest.spyOn(Date, 'now').mockReturnValue(now + 300001);
    await expect(endpoint.operation('process.stop', {sessionId: ids[1]})).rejects.toMatchObject({code: 'SESSION_NOT_FOUND'});
});

test('the new grant is known, high-risk and never implied by Exec', () => {
    expect(normalizeCapabilityList(['system.process.start'])).toEqual(['system.process.start']);
    expect(getCapabilityPresentation('system.process.start')).toMatchObject({dependsOn: ['system.process.exec'], risk: 'high'});
    expect(applyCapabilityToggle(grants, {capability: 'system.process.exec', checked: false})).toEqual([]);
    expect(applyCapabilityToggle([], {capability: 'system.process.exec', checked: true})).toEqual(['system.process.exec']);
});

test.each([
    [false, process.execPath, 'CAPABILITY_DENIED'],
    [true, '/outside/scope', 'SCOPE_VIOLATION'],
])('elevated Start checks grant and path before prompting or spawning', async (allowed, command, code) => {
    scope({requireConfirmation: true});
    const audit = jest.fn(), confirm = jest.fn();
    const spawn = jest.spyOn(childProcess, 'spawn');
    const endpoint = bind({getGrants: () => allowed ? [...grants, 'system.process.start.elevated'] : [...grants, 'sudo.prompt'], audit, confirm});
    const response = await endpoint.operation('process.start', {
        scopeId: 'fixture', elevated: true,
        payload: {command, cwd: os.tmpdir(), args: ['--password', 'sstp-secret-fixture']},
    });
    expect(response).toMatchObject({ok: false, code});
    expect(confirm).not.toHaveBeenCalled();
    expect(spawn).not.toHaveBeenCalled();
    expect(JSON.stringify([response, audit.mock.calls])).not.toMatch(/--password|sstp-secret-fixture/);
});

test('elevated Start is an explicit child grant revoked with either prerequisite', () => {
    const elevated = 'system.process.start.elevated';
    expect(normalizeCapabilityList([elevated])).toEqual([elevated]);
    expect(getCapabilityPresentation(elevated)).toMatchObject({dependsOn: ['system.process.start'], risk: 'high'});
    const selected = applyCapabilityToggle(['system.process.exec'], {capability: 'system.process.start', checked: true});
    expect(selected).toEqual(['system.process.exec', 'system.process.start']);
    for (const capability of selected) {
        expect(applyCapabilityToggle([...selected, elevated], {capability, checked: false})).not.toContain(elevated);
    }
});

test.each([undefined, '/unapproved/private'])('reports a denied working directory before confirmation (%s)', async cwd => {
    scope({allowedCwdRoots: [os.tmpdir() + '/specific-only'], requireConfirmation: true});
    const audit = jest.fn(), confirm = jest.fn();
    const response = await start(bind({audit, confirm}), 'sensitive argument', {cwd});
    expect(response).toMatchObject({ok: false, code: 'SCOPE_VIOLATION', reason: 'CWD_OUTSIDE_ALLOWED_ROOTS'});
    expect(response.error).toContain(cwd ? 'requested working directory' : 'inherited working directory');
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({reason: response.reason, scopeId: 'fixture', inheritedCwd: !cwd}));
    expect(JSON.stringify([response, audit.mock.calls])).not.toMatch(/sensitive argument|unapproved|specific-only/);
    expect(confirm).not.toHaveBeenCalled();
});
