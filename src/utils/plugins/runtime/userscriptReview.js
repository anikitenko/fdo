import { BrowserWindow, session, dialog } from 'electron';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

export const TEST_SCRIPT = 'fdo.userscript.test.v1';
export const SAVE_SCRIPT = 'fdo.userscript.save.v1';
const pending = new Set();
const fixture = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'; frame-src 'none'; connect-src 'none'; worker-src 'none'">
<main><h1>Example workspace</h1><button>Expand</button><table><tr><th>Name</th></tr><tr><td>Sample</td></tr></table></main>`;

// No FDO preload, browser profile, external pages or plugin IPC in the disposable renderer.
export async function testUserscript(source) {
    const partition = session.fromPartition('script-test-' + randomUUID(), { cache: false });
    partition.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
    partition.setPermissionCheckHandler(() => false);
    partition.on('will-download', (event) => event.preventDefault());
    const url = 'data:text/html;charset=utf-8,' + encodeURIComponent(fixture);
    partition.webRequest.onBeforeRequest((details, respond) => respond({ cancel: details.url !== url }));
    const view = new BrowserWindow({
        show: false,
        webPreferences: {
            session: partition,
            sandbox: true,
            contextIsolation: true,
            nodeIntegration: false,
            webviewTag: false,
            webSecurity: true,
            devTools: false,
            disableDialogs: true,
            backgroundThrottling: false,
        },
    });
    let timer;
    try {
        const wc = view.webContents;
        wc.setWindowOpenHandler(() => ({ action: 'deny' }));
        wc.on('will-navigate', (event) => event.preventDefault());
        wc.on('will-attach-webview', (event) => event.preventDefault());
        const probe = async () => {
            await view.loadURL(url);
            await wc.executeJavaScript(`
                for (const name of ['RTCPeerConnection','webkitRTCPeerConnection','WebTransport']) {
                    Object.defineProperty(globalThis, name, {value:undefined, configurable:false});
                }
                globalThis.addEventListener('error', () => document.documentElement.dataset.failure = '1');
                globalThis.addEventListener('unhandledrejection', () => document.documentElement.dataset.failure = '1');
                void 0;
            `);
            // Avoid returning a script-controlled object through Electron's serialization boundary.
            await wc.executeJavaScript(source + '\n;void 0;');
            await new Promise((resolve) => setTimeout(resolve, 300));
            const result = await wc.executeJavaScriptInIsolatedWorld(997, [
                {
                    code: `
                document.documentElement.dataset.failure ? -1 : document.querySelectorAll('*').length
            `,
                },
            ]);
            return result < 0
                ? 'The script reported a runtime error.'
                : `Smoke test finished on a sample page with ${result} elements. Check site-specific behavior separately.`;
        };
        return await Promise.race([
            probe(),
            new Promise((resolve) => {
                timer = setTimeout(() => resolve('The isolated test exceeded five seconds.'), 5000);
            }),
        ]);
    } catch {
        return 'The script could not run on the sample page. Check syntax and dependencies.';
    } finally {
        clearTimeout(timer);
        if (!view.isDestroyed()) view.destroy();
        await partition.clearStorageData().catch(() => {});
    }
}

export async function reviewUserscript({ pluginId, handler, source, current }) {
    if (
        !current() ||
        pending.has(pluginId) ||
        typeof source !== 'string' ||
        source.length > 131072 ||
        !/^\/\/ ==UserScript==\r?\n/.test(source) ||
        !/^\/\/ ==\/UserScript==\r?$/m.test(source)
    ) {
        return { message: 'A complete userscript and an active plugin are required.' };
    }
    pending.add(pluginId);
    try {
        if (handler === SAVE_SCRIPT) {
            const choice = await dialog.showSaveDialog({
                title: `Save userscript from ${pluginId}`,
                defaultPath: 'automation.user.js',
                filters: [{ name: 'Tampermonkey userscript', extensions: ['js'] }],
            });
            if (choice.canceled || !choice.filePath || !current()) return { message: 'Export cancelled.' };
            if (!choice.filePath.endsWith('.user.js')) return { message: 'Choose a filename ending in .user.js.' };
            await writeFile(choice.filePath, source, { encoding: 'utf8', mode: 0o600 });
            return { message: 'Userscript exported.' };
        }
        if (handler !== TEST_SCRIPT) return { message: 'Unsupported request.' };
        const choice = await dialog.showMessageBox({
            type: 'warning',
            message: 'Run this userscript on a disposable sample page?',
            detail: `Plugin: ${pluginId}\nReview the code before running it. The sample page has no browser login or Tampermonkey APIs. No script is installed.`,
            buttons: ['Cancel', 'Run isolated test'],
            defaultId: 0,
            cancelId: 0,
            noLink: true,
        });
        if (choice.response !== 1 || !current()) return { message: 'Test cancelled.' };
        return { message: await testUserscript(source) };
    } catch {
        return { message: 'The userscript action could not be completed.' };
    } finally {
        pending.delete(pluginId);
    }
}
