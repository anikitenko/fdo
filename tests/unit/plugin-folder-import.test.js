/** @jest-environment node */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRegistryInstallStore} from "../../src/utils/plugins/importing/registryInstallStore";
import {inspectPluginFolder, installPluginFolder} from '../../src/utils/plugins/importing/pluginFolderImport';
import {getIgnoreInstance} from '../../src/utils/filesystem/getIgnoreInstance';
let root;
const metadata = {name: 'Folder Tools', version: '1.0.0', author: 'Team', description: 'Folder import', icon: 'application'};
const source = `export class Plugin {get metadata() {return ${JSON.stringify(metadata)};}}`;

test('previews supported FDO versions and blocks an incompatible import before building or registering', async () => {
    const dir = await fixture({'package.json': JSON.stringify({...metadata, source: 'index.ts', main: 'dist/index.cjs',
        fdo: {compatibility: {fdo: '>=99.0.0'}}}), 'dist/index.cjs': 'module.exports = {};'});
    const snapshot = await inspectPluginFolder(dir);
    expect(snapshot.compatibility).toMatchObject({status: 'incompatible', supportedFdo: '>=99.0.0'});
    for (const mode of ['build', 'bundle']) {
        const config = {...options(), mode};
        await expect(installPluginFolder(snapshot, config)).rejects.toThrow('Requires FDO');
        expect(config.build).not.toHaveBeenCalled();
        expect(config.registry.addPlugin).not.toHaveBeenCalled();
    }
});
async function fixture(files = {}) {
    const dir = path.join(root, 'input'); await fs.mkdir(dir, {recursive: true});
    const defaults = {'package.json': JSON.stringify({...metadata, name: 'folder-tools', source: 'index.ts', main: 'dist/index.cjs'}), 'index.ts': source};
    for (const [name, content] of Object.entries({...defaults, ...files})) {
        await fs.mkdir(path.dirname(path.join(dir, name)), {recursive: true}); await fs.writeFile(path.join(dir, name), content);
    }
    return dir;
}
const options = () => ({id: 'folder-tools', mode: 'build', pluginsDir: path.join(root, 'plugins'),
    registry: {isInstalled: jest.fn(() => false), addPlugin: jest.fn()},
    build: jest.fn(async () => ({outputFiles: [{path: '/index.cjs', text: 'compiled bundle'}]})),
    normalizeMetadata: value => value, sign: jest.fn(async () => ({success: true})), verify: jest.fn(async () => ({success: true}))});
beforeEach(async () => {root = await fs.mkdtemp(path.join(os.tmpdir(), 'fdo-folder-import-'));});
afterEach(async () => {await fs.rm(root, {recursive: true, force: true});});
test('detects source-only folders without running scripts and excludes dependencies, VCS and env files', async () => {
    const dir = await fixture({'node_modules/malware.js': 'throw 1', '.git/config': 'private', '.env': 'SECRET', 'package.json': JSON.stringify({...metadata, source: 'index.ts', main: 'dist/index.cjs', scripts: {install: 'throw 1'}})});
    const snapshot = await inspectPluginFolder(dir);
    expect(snapshot.hasCompiled).toBe(false); expect(snapshot.sourceEntry).toBe('index.ts');
    expect(snapshot.files.map(file => file.path)).toEqual(expect.arrayContaining(['index.ts', 'package.json']));
    expect(snapshot.files.some(file => /node_modules|\.git|\.env/.test(file.path))).toBe(false);
    const config = options(); await installPluginFolder(snapshot, config);
    expect(config.build).toHaveBeenCalledTimes(1); expect(config.sign).toHaveBeenCalledWith(expect.any(String), 'root');
    const [, , home, entry, overwrite, grants] = config.registry.addPlugin.mock.calls[0];
    expect(overwrite).toBe(false); expect(grants).toEqual([]);
    expect(await fs.readFile(path.join(home, entry), 'utf8')).toBe('compiled bundle');
    expect(JSON.parse(await fs.readFile(path.join(home, 'package.json'), 'utf8')).main).toBe(entry);
    expect(await fs.readFile(path.join(home, 'index.ts'), 'utf8')).toBe(source);
});
test('preserves compiled exports, binary assets and signatures byte-for-byte without rebuilding or re-signing', async () => {
    const signature = Buffer.from([0, 255, 1, 128]), asset = Buffer.from([137, 80, 78, 71, 0, 255]);
    const dir = await fixture({'dist/index.cjs': 'module.exports = {};', 'fdo.signature': signature, 'assets/icon.png': asset});
    const snapshot = await inspectPluginFolder(dir);
    expect(snapshot.hasCompiled).toBe(true); expect(snapshot.sourceEntry).toBe('index.ts');
    const config = {...options(), mode: 'bundle'}; await installPluginFolder(snapshot, config);
    const home = config.registry.addPlugin.mock.calls[0][2];
    expect(await fs.readFile(path.join(home, 'fdo.signature'))).toEqual(signature);
    expect(await fs.readFile(path.join(home, 'assets/icon.png'))).toEqual(asset);
    expect(config.build).not.toHaveBeenCalled(); expect(config.sign).not.toHaveBeenCalled(); expect(config.verify).toHaveBeenCalled();
});
test('failed builds, signing and verification do not register a plugin or leave partial folders', async () => {
    const snapshot = await inspectPluginFolder(await fixture());
    for (const failure of ['build', 'sign', 'verify']) {
        const config = options();
        if (failure === 'build') config.build.mockRejectedValue(new Error('Compilation failed'));
        else config[failure].mockResolvedValue({success: false, error: failure + ' failed'});
        await expect(installPluginFolder(snapshot, config)).rejects.toThrow();
        expect(config.registry.addPlugin).not.toHaveBeenCalled();
        expect(await fs.readdir(config.pluginsDir)).toEqual([]);
    }
});
test('rejects collisions, traversal, missing declared sources and symlinks', async () => {
    const dir = await fixture(); const snapshot = await inspectPluginFolder(dir);
    const config = options(); config.registry.isInstalled.mockReturnValue(true);
    await expect(installPluginFolder(snapshot, config)).rejects.toThrow('already installed');
    expect(config.build).not.toHaveBeenCalled();
    await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({...metadata, source: '../outside.ts'}));
    await expect(inspectPluginFolder(dir)).rejects.toThrow('inside');
    await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({...metadata, source: 'missing.ts'}));
    await expect(inspectPluginFolder(dir)).rejects.toThrow('missing');
    await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({...metadata, source: 'index.ts'}));
    if (process.platform !== 'win32') {
        await fs.symlink(path.join(root, 'outside'), path.join(dir, 'link'));
        await expect(inspectPluginFolder(dir)).rejects.toThrow('Symbolic links');
    }
});
test('compiled-only projects are supported and export includes runtime dist unless explicitly ignored', async () => {
    const dir = await fixture({'dist/index.cjs':'module.exports = {};'});
    await fs.rm(path.join(dir, 'index.ts'));
    await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({...metadata, main:'dist/index.cjs'}));
    const snapshot = await inspectPluginFolder(dir);
    expect(snapshot.sourceEntry).toBeNull(); expect(snapshot.hasCompiled).toBe(true);
    expect((await getIgnoreInstance(dir, [], {includeDist:true})).ignores('dist/index.cjs')).toBe(false);
    await fs.writeFile(path.join(dir, '.fdoignore'), 'dist/\n');
    expect((await getIgnoreInstance(dir, [], {includeDist:true})).ignores('dist/index.cjs')).toBe(true);
});
test('rechecks installed IDs after compilation and cleans up instead of replacing them', async () => {
    const snapshot = await inspectPluginFolder(await fixture()); const config = options();
    config.build.mockImplementation(async () => {
        config.registry.isInstalled.mockReturnValue(true);
        return {outputFiles:[{path:'/index.cjs',text:'compiled bundle'}]};
    });
    await expect(installPluginFolder(snapshot, config)).rejects.toThrow('Another import');
    expect(config.registry.addPlugin).not.toHaveBeenCalled();
    expect(await fs.readdir(config.pluginsDir)).toEqual([]);
});
test('parses bundles without executing them and allows rebuilding invalid bundles from included source', async () => {
    const dir = await fixture({'dist/index.cjs':'throw new Error("must never execute while importing");'});
    expect((await inspectPluginFolder(dir)).bundleError).toBe('');
    await fs.writeFile(path.join(dir, 'dist/index.cjs'), 'export const invalidCommonJS = true;');
    const snapshot = await inspectPluginFolder(dir);
    expect(snapshot.bundleError).toContain('not valid CommonJS');
    const config = {...options(), mode:'bundle'};
    await expect(installPluginFolder(snapshot, config)).rejects.toThrow('not valid CommonJS');
    config.mode = 'build';
    await expect(installPluginFolder(snapshot, config)).resolves.toMatchObject({success:true});
});

async function replacementFixture(extra = {}) {
    const config = options();
    const store = createRegistryInstallStore(path.join(root, 'plugins.json'));
    const previous = {id:config.id, home:path.join(config.pluginsDir, 'old'), metadata, entry:'original.js',
        capabilities:['secrets.get'], customProcessScopes:[{id:'sstpc'}], customFilesystemScopes:[{id:'files'}], ...extra};
    await fs.mkdir(previous.home, {recursive:true});
    await fs.writeFile(path.join(previous.home, previous.entry), 'old');
    store.commit(config.id, null, previous);
    const runtime = {getLoadedPlugin:jest.fn(() => null), unLoadPlugin:jest.fn(), loadPlugin:jest.fn()};
    config.replacement = {previous, store, runtime};
    return {config, previous, store, runtime, snapshot:await inspectPluginFolder(await fixture())};
}

test('replaces code while retaining ID, grants and both types of scope', async () => {
    const {config, previous, store, snapshot} = await replacementFixture();
    expect(await installPluginFolder(snapshot, config)).toMatchObject({replaced:true});
    const current = store.get(config.id);
    expect(current).toMatchObject({...previous, metadata:snapshot.sourceMetadata, home:expect.any(String), entry:'dist/index.cjs'});
    expect(await fs.readFile(path.join(current.home,current.entry),'utf8')).toBe('compiled bundle');
});

test('a failed signature, stale approval or managed installation cannot replace existing code', async () => {
    const {config, previous, store, snapshot, runtime} = await replacementFixture();
    config.verify.mockResolvedValue({success:false,error:'invalid'});
    await expect(installPluginFolder(snapshot, config)).rejects.toThrow('verification failed');
    expect(store.get(config.id)).toEqual(previous);
    const updated = {...previous,gitops:{paused:true}};
    store.commit(config.id,previous,updated);
    await expect(installPluginFolder(snapshot,config)).rejects.toThrow('installation changed');
    config.replacement.previous = updated;
    await expect(installPluginFolder(snapshot,config)).rejects.toThrow('managed');
    expect(runtime.unLoadPlugin).not.toHaveBeenCalled();
    expect(await fs.readdir(config.pluginsDir)).toEqual(['old']);
});

test('a failed restart restores the previous installation and restarts the old worker', async () => {
    const {config, previous, store, snapshot, runtime} = await replacementFixture();
    runtime.getLoadedPlugin.mockReturnValueOnce({});
    runtime.loadPlugin.mockResolvedValueOnce({success:false,error:'startup failed'}).mockResolvedValue({success:true});
    await expect(installPluginFolder(snapshot, config)).rejects.toThrow('startup failed');
    expect(runtime.loadPlugin).toHaveBeenCalledTimes(2);
    expect(store.get(config.id)).toEqual(previous);
    expect(await fs.readdir(config.pluginsDir)).toEqual(['old']);
});

test('waits for Electron spawn before checking readiness of a running replacement', async () => {
    const {config, snapshot, runtime} = await replacementFixture();
    runtime.getLoadedPlugin.mockReturnValueOnce({});
    runtime.loadingPlugins = {};
    runtime.getLoadedPluginReady = jest.fn().mockReturnValueOnce(false).mockReturnValue(true);
    runtime.loadPlugin.mockImplementation(async id => {
        runtime.loadingPlugins[id] = true;
        return {success:true};
    });
    expect(await installPluginFolder(snapshot,config)).toMatchObject({replaced:true});
    expect(runtime.loadPlugin).toHaveBeenCalledTimes(1);
});

const paused = {sourceId:'source',declaredId:'folder-tools',paused:true,commit:'test-base'};
const managedId = 'gitops_source_folder-tools';
async function managedFixture(gitops = paused) {
    const fixture = await replacementFixture();
    const {store,config,previous} = fixture;
    const installed = {...previous, id:managedId, gitops};
    store.commit(previous.id, previous, null);
    store.commit(managedId, null, installed);
    config.replacement.previous = installed;
    return {...fixture,previous:installed};
}

test('uses the reviewed scoped ID for a paused replacement, including runtime restart and scopes', async () => {
    const {config, snapshot, store, runtime, previous} = await managedFixture();
    runtime.getLoadedPlugin.mockReturnValueOnce({ready:true});
    runtime.loadPlugin.mockResolvedValue({success:true});
    runtime.getLoadedPluginReady = jest.fn(() => true);
    expect(await installPluginFolder(snapshot,config)).toMatchObject({replaced:true,id:managedId});
    expect(runtime.unLoadPlugin).toHaveBeenCalledWith(managedId,expect.anything());
    expect(runtime.loadPlugin).toHaveBeenCalledWith(managedId);
    expect(store.get(managedId)).toMatchObject({...previous,metadata:snapshot.sourceMetadata,home:expect.any(String),entry:'dist/index.cjs',gitops:{...paused,localOverride:true}});
    expect(store.get(config.id)).toBeNull();
});
test.each([{...paused,paused:false},{...paused,pendingUpdate:{}},{...paused,sourceId:'other'}])(
    'blocks active, pending or mismatched GitOps targets before building', async source => {
        const {config, snapshot} = await managedFixture(source);
        await expect(installPluginFolder(snapshot,config)).rejects.toThrow(/Pause GitOps|pending GitOps|installation changed/);
        expect(config.build).not.toHaveBeenCalled();
    });
test('a resume during build invalidates the approval before stopping the worker', async () => {
    const {config, snapshot, store, runtime, previous} = await managedFixture();
    config.build.mockImplementationOnce(async () => {
        store.commit(managedId,previous,{...previous,gitops:{...paused,paused:false}});
        return {outputFiles:[{path:'/index.cjs',text:'replacement'}]};
    });
    await expect(installPluginFolder(snapshot,config)).rejects.toThrow('installation changed');
    expect(store.get(managedId).home).toBe(previous.home);
    expect(runtime.unLoadPlugin).not.toHaveBeenCalled();
});
test('two repositories declaring the same plugin do not silently pick a replacement', async () => {
    const {config, snapshot, store, previous} = await managedFixture();
    const id = 'gitops_second_folder-tools';
    store.commit(id,null,{...previous,id,gitops:{...paused,sourceId:'second'}});
    await expect(installPluginFolder(snapshot,config)).rejects.toThrow('Multiple installations');
    expect(config.build).not.toHaveBeenCalled();
});

test('registry-managed plugins remain protected from folder replacement', async () => {
    const {config, snapshot} = await replacementFixture({registry:{pluginId:'folder-tools'}});
    await expect(installPluginFolder(snapshot,config)).rejects.toThrow('through its registry');
    expect(config.build).not.toHaveBeenCalled();
});
test('the short folder ID must match the GitOps declaration even if the display name matches', async () => {
    const {config, snapshot, store, previous} = await managedFixture();
    await expect(installPluginFolder(snapshot,{...config,id:'different-id'})).rejects.toThrow('installation changed');
    expect(store.get(previous.id)).toEqual(previous);
    expect(config.build).not.toHaveBeenCalled();
});
