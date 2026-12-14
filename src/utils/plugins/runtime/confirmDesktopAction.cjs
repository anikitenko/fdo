const { BrowserWindow, dialog } = require('electron');
const { randomUUID } = require('node:crypto');

const page = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>FDO · Desktop Studio</title>
<style>
*{box-sizing:border-box}body{background:#141925;color:#f4f5ff;font:14px/1.45 system-ui;margin:0;padding:22px;display:flex;flex-direction:column;height:100vh}
small{color:#8ce5cf;font-weight:650;letter-spacing:1px}h1{font-size:20px;margin:6px 0 12px;overflow-wrap:anywhere}
pre{font:13px/1.5 system-ui;white-space:pre-wrap;overflow-wrap:anywhere;overflow:auto;margin:0;padding:14px;background:#0b101b;border-radius:8px}
footer{display:flex;justify-content:flex-end;gap:10px;padding-top:18px}
button{color:inherit;border:1px solid #515970;border-radius:9px;background:#22293a;padding:10px 16px;font:inherit;font-weight:600;cursor:pointer}
#allow{background:#a7eddd;color:#132828}button:hover{filter:brightness(115%)}
</style><small>FDO · DESKTOP STUDIO</small><h1></h1><pre></pre>
<footer><button id="cancel">Cancel</button><button id="allow">Allow once</button></footer></html>`;

// A modal native alert can activate FDO and dismiss the target app's menus
// or sheets. Keep input approvals separate from the plugin and off the
// keyboard focus path. Destroy the panel before the bridge rechecks the target.
async function confirmDesktopAction(options, tool) {
    const { signal, message, detail } = options;
    if (signal.aborted) return false;
    if (!['Click', 'Type', 'invoke_element_action', 'set_element_value'].includes(tool))
        return (await dialog.showMessageBox(options)).response === 1;
    const panel = new BrowserWindow({
        width: 510,
        height: 510,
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
    try {
        const wc = panel.webContents;
        wc.setWindowOpenHandler(() => ({ action: 'deny' }));
        wc.on('will-navigate', (event) => event.preventDefault());
        const closed = new Promise((resolve) => panel.once('closed', () => resolve(false)));
        await panel.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(page));
        if (signal.aborted || panel.isDestroyed()) return false;
        const choice = wc.executeJavaScript(`new Promise(resolve => {
            document.querySelector('h1').textContent = ${JSON.stringify(message)};
            document.querySelector('pre').textContent = ${JSON.stringify(detail)};
            document.getElementById('cancel').onclick = () => resolve(false);
            document.getElementById('allow').onclick = () => resolve(true);
        })`);
        panel.showInactive();
        const approved = await Promise.race([closed, choice]);
        return approved === true && !signal.aborted;
    } finally {
        signal.removeEventListener('abort', close);
        close();
    }
}

module.exports = { confirmDesktopAction };
