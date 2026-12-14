const { BrowserWindow, dialog, globalShortcut } = require('electron');
const { randomUUID } = require('node:crypto');

const page = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>FDO · Desktop Studio</title>
<style>
*{box-sizing:border-box}body{background:#141925;color:#f4f5ff;font:14px/1.45 system-ui;margin:0;padding:22px;display:flex;flex-direction:column;height:100vh}
small{color:#8ce5cf;font-weight:650;letter-spacing:1px}h1{font-size:20px;margin:6px 0 12px;overflow-wrap:anywhere}
pre{font:13px/1.5 system-ui;white-space:pre-wrap;overflow-wrap:anywhere;overflow:auto;margin:0;padding:14px;background:#0b101b;border-radius:8px}
#scope{font-size:13px;color:#ffdfaa;margin-top:12px}#session{margin-right:auto;border-color:#ab936c}
footer{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:10px;padding-top:18px}
button{color:inherit;border:1px solid #515970;border-radius:9px;background:#22293a;padding:10px 16px;font:inherit;font-weight:600;cursor:pointer}
#allow{background:#a7eddd;color:#132828}button:hover{filter:brightness(115%)}
</style><small>FDO · DESKTOP STUDIO</small><h1></h1><pre></pre>
<div id="scope"></div>
<div id="keys" style="margin-top:12px;color:#a7eddd"></div><footer><button id="session">Always allow for this session</button><button id="cancel">Cancel</button><button id="allow">Allow once</button></footer></html>`;

// A modal native alert can activate FDO and dismiss the target app's menus
// or sheets. Keep input approvals separate from the plugin and off the
// keyboard focus path. Destroy the panel before the bridge rechecks the target.
async function confirmDesktopAction(options, tool) {
    const { signal, message, detail, scope, ...nativeOptions } = options;
    if (signal.aborted) return false;
    if (!tool) {
        const { response } = await dialog.showMessageBox({ ...nativeOptions, signal, message, detail });
        if (signal.aborted) return false;
        return response === 2 ? 'session' : response === 1;
    }
    const panel = new BrowserWindow({
        width: 590,
        height: 620,
        show: false,
        focusable: false,
        alwaysOnTop: true,
        skipTaskbar: true,
        resizable: false,
        minimizable: false,
        fullscreenable: false,
        autoHideMenuBar: true,
        ...(process.platform === 'darwin' ? { type: 'panel', acceptFirstMouse: true } : {}),
        backgroundColor: '#141925',
        webPreferences: {
            partition: 'desktop-approval-' + randomUUID(),
            sandbox: true,
            contextIsolation: true,
            nodeIntegration: false,
            devTools: false,
            disableDialogs: true,
        },
    });
    const close = () => {
        if (!panel.isDestroyed()) panel.destroy();
    };
    signal.addEventListener('abort', close, { once: true });
    let accelerator;
    try {
        const wc = panel.webContents;
        wc.setWindowOpenHandler(() => ({ action: 'deny' }));
        wc.on('will-navigate', (event) => event.preventDefault());
        const closed = new Promise((resolve) => panel.once('closed', () => resolve(false)));
        await panel.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(page));
        if (signal.aborted || panel.isDestroyed()) return false;
        await wc.executeJavaScript(`{
            document.querySelector('h1').textContent = ${JSON.stringify(message)};
            document.getElementById('scope').textContent = ${JSON.stringify(scope)};
            document.querySelector('pre').textContent = ${JSON.stringify(detail)};
        }`);
        // Clicking *any* other window can close a native menu. Reserve a
        // shortcut only while this exact review is visible, never globally
        // between approvals. Do not replace another shortcut on collision.
        if (signal.aborted || panel.isDestroyed()) return false;
        const choice = wc.executeJavaScript(`new Promise(resolve => {
            document.getElementById('cancel').onclick = () => resolve(false);
            document.getElementById('allow').onclick = () => resolve(true);
            document.getElementById('session').onclick = () => resolve('session');
        })`);
        panel.showInactive();
        let accept;
        const keyboard = new Promise((resolve) => {
            accept = resolve;
        });
        let hint = 'Keyboard approval unavailable. Check the target after clicking.';
        for (const key of ['Y', 'K']) {
            const candidate = 'CommandOrControl+Shift+' + key;
            try {
                if (globalShortcut.isRegistered(candidate)) continue;
                if (
                    globalShortcut.register(candidate, () => {
                        if (!signal.aborted && !panel.isDestroyed() && panel.isVisible()) accept('shortcut');
                    })
                ) {
                    accelerator = candidate;
                    const chord = (process.platform === 'darwin' ? '⌘ Shift ' : 'Ctrl + Shift + ') + key;
                    hint = 'Press ' + chord + ' to allow once without moving the pointer.';
                    break;
                }
            } catch {
                /* Some desktops do not support global shortcuts. */
            }
        }
        void wc
            .executeJavaScript(`document.getElementById('keys').textContent = ${JSON.stringify(hint)}`)
            .catch(close);
        const approved = await Promise.race([closed, choice, keyboard]);
        if (signal.aborted) return false;
        return approved === 'shortcut' || approved === 'session' ? approved : approved === true;
    } finally {
        if (accelerator) globalShortcut.unregister(accelerator);
        signal.removeEventListener('abort', close);
        close();
    }
}

module.exports = { confirmDesktopAction };
