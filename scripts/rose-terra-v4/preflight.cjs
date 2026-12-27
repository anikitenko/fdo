'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const sha = '2744694d11d8960f773a57f3e78b963effb837ad';
const digest = (value) => createHash('sha256').update(value).digest('hex');

const node = '/Users/alexvwan/.nvm/versions/node/v24.22.3/bin/node';
function runtime() {
    assert.equal(process.execPath, node);
    assert.equal(process.version, 'v24.22.3');
    assert.equal(process.env.PATH.split(':')[0], path.dirname(node));
    assert.equal(process.arch, 'arm64');
    assert.equal(process.platform, 'darwin');
}
function dependencies(root) {
    runtime();
    const { execFileSync } = require('node:child_process');
    const npm = path.resolve(path.dirname(node), '../lib/node_modules/npm/bin/npm-cli.js');
    const version = execFileSync(node, [npm, '--version'], { encoding: 'utf8' }).trim();
    assert.equal(version, '11.19.1');
    const trees = [];
    for (const dir of [root, path.join(root, 'packages/registry-typescript')]) {
        execFileSync(node, [npm, 'ls', '--all', '--offline', '--logs-max=0'], { cwd: dir, stdio: 'ignore' });
        const lock = require(dir + '/package-lock.json').packages;
        const installed = require(dir + '/node_modules/.package-lock.json').packages;
        const manifests = [];
        for (const name of Object.keys(lock)) {
            if (name && !lock[name].optional) assert(installed[name], 'Missing locked dependency');
        }
        for (const name of Object.keys(installed).sort()) {
            const entry = installed[name],
                expected = lock[name];
            assert(expected);
            for (const field of ['version', 'integrity', 'resolved', 'link'])
                assert.equal(entry[field], expected[field]);
            const file = path.join(dir, name, 'package.json');
            if (entry.link)
                assert.equal(fs.realpathSync(path.join(dir, name)), path.join(dir, entry.resolved));
            else assert.equal(JSON.parse(fs.readFileSync(file)).version, entry.version);
            manifests.push([name, digest(fs.readFileSync(file))]);
        }
        trees.push({
            count: manifests.length,
            manifests: digest(JSON.stringify(manifests)),
            lock: digest(fs.readFileSync(dir + '/package-lock.json')),
        });
    }
    return { node: process.version, executable: digest(fs.readFileSync(node)), npm: version, trees };
}

function build(root) {
    const files = {};
    for (const name of [
        'main/index.js',
        'main/preload.js',
        'main/assistant-preload.js',
        'renderer/index.html',
    ]) {
        const file = path.join(root, 'dist', name);
        const stat = fs.lstatSync(file, { throwIfNoEntry: false });
        assert(stat?.isFile() && stat.size > 0, 'Missing or empty ' + name);
        files[name] = { bytes: stat.size, sha256: digest(fs.readFileSync(file)) };
    }
    const dist = path.join(root, 'dist');
    const assets = fs
        .readdirSync(dist, { recursive: true })
        .sort()
        .filter((n) => fs.statSync(path.join(dist, n)).isFile());
    assert(assets.some((n) => /^renderer\/.*\.js$/.test(n) && fs.statSync(path.join(dist, n)).size > 0));
    return {
        files,
        count: assets.length,
        tree: digest(JSON.stringify(assets.map((n) => [n, digest(fs.readFileSync(path.join(dist, n)))]))),
    };
}
async function homeRead(home) {
    assert(
        await home.evaluate(
            async () => (await window.electron?.settings?.ai?.getAssistants?.())?.length === 0,
        ),
        'Home read failed',
    );
}
async function smoke(root, broken) {
    const { launchElectronApp, closeElectronApp } = require(root + '/tests/e2e/helpers/electronApp');
    const app = await launchElectronApp(require(root + '/node_modules/playwright')._electron, {
        isolatedUserDataDir: true,
        offlineRegistry: true,
    });
    try {
        await app.evaluate(({ app }) => {
            globalThis.preloadErrors = 0;
            app.on('web-contents-created', (_, wc) =>
                wc.on('preload-error', () => globalThis.preloadErrors++),
            );
        });
        const home = await app.firstWindow();
        if (broken) {
            const pending = app.waitForEvent('window', { timeout: 10000 });
            await app.evaluate(async ({ BrowserWindow }, preload) => {
                globalThis.brokenProbe = new BrowserWindow({
                    show: false,
                    webPreferences: { preload, contextIsolation: true, sandbox: true },
                });
                await globalThis.brokenProbe.loadURL('about:blank');
            }, broken);
            await homeRead(await pending);
            throw Error('Unexpected bridge');
        }
        await homeRead(home);
        const open = app.waitForEvent('window', { timeout: 10000 });
        await home.evaluate(() =>
            window.electron.system.openEditorWindow({ name: 'Rose Calculator', template: 'utility' }),
        );
        const editor = await open;
        await editor.waitForFunction(
            () =>
                window.__editorTestApi?.getState().workspaceTreeIds.includes('/render.tsx') &&
                !window.__editorTestApi.getState().nodeModulesLoading,
        );
        const reads = await editor.evaluate(async () => {
            const api = window.electron.aiCodingAgent;
            const issues = await api.pluginIssues({ op: 'list' });
            const suites = await api.evaluations({ op: 'read' });
            const memory = await api.memory({ op: 'read' });
            return {
                assistants: 0,
                issues: issues.issues?.length,
                noSuite: !!suites && !suites.error && !suites.active,
                memory: !!memory && !memory.error && typeof memory.enabled === 'boolean',
                workspace: !!window.__editorTestApi.getFileContent('/logic.ts'),
                testBridge: typeof window.electron.plugin.runTests === 'function',
            };
        });
        assert.deepEqual(reads, {
            assistants: 0,
            issues: 0,
            noSuite: true,
            memory: true,
            workspace: true,
            testBridge: true,
        });
        const child = app.waitForEvent('window', { timeout: 10000 });
        await editor.evaluate(() => {
            window.open('about:blank', 'fdo-ai-assistant');
        });
        const assistant = await child;
        assert(await assistant.evaluate(() => !window.electron && !window.require && !window.process));
        const prefs = await app.evaluate(({ BrowserWindow }) => ({
            errors: globalThis.preloadErrors,
            windows: BrowserWindow.getAllWindows().map((win) => {
                const p = win.webContents.getLastWebPreferences();
                return {
                    blank: win.webContents.getURL() === 'about:blank',
                    sandbox: p.sandbox,
                    isolated: p.contextIsolation,
                };
            }),
        }));
        assert.equal(prefs.errors, 0);
        assert(prefs.windows.some((w) => w.blank && w.sandbox && w.isolated));
        return { ...reads, assistant: 'sandboxed API-free', preloadErrors: prefs.errors };
    } finally {
        await closeElectronApp(app);
    }
}
function claim(parent, identity) {
    fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
    const dir = path.join(parent, 'rose-terra-v4-' + sha);
    fs.mkdirSync(dir, { mode: 0o700 });
    fs.writeFileSync(
        path.join(dir, 'attempt.json'),
        JSON.stringify({ identity, claimedAt: new Date().toISOString() }),
        { mode: 0o600, flag: 'wx', flush: true },
    );
    return dir;
}
module.exports = { runtime, dependencies, sha, digest, build, smoke, homeRead, claim };
