import { BrowserWindow } from 'electron';
import { randomUUID } from 'node:crypto';
import { engineName, targetPage } from './isolatedBrowser';

const form = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'">
<title>FDO · Approve browser access</title>
<style>
*{box-sizing:border-box}body{background:#141925;color:#f4f5ff;font:14px/1.5 system-ui;margin:28px}
h1{font-size:22px;margin:4px 0 12px}p{color:#c3c9da}small{color:#8ce5cf;font-weight:650;letter-spacing:1px}
input,button{color:inherit;border:1px solid #515970;border-radius:9px;background:#22293a;padding:11px 14px;font:inherit}
input{width:100%;margin:6px 0}label,button{font-weight:600}button{cursor:pointer}button[type=submit]{background:#a7eddd;color:#132828}
:focus-visible{outline:2px solid #9cafff;outline-offset:3px}footer{display:flex;justify-content:flex-end;gap:10px;margin-top:18px}
#origin{color:#a7eddd;overflow-wrap:anywhere}#who,#details{overflow-wrap:anywhere}
</style><small>FDO · TEMPORARY SESSION</small><h1 id="title"></h1><div id="who"></div>
<p id="details"></p>
<form autocomplete="off"><label for="target">Page to open</label>
<input type="url" required maxlength="4096" id="target" spellcheck="false" placeholder="https://example.org/">
<div id="origin" role="status">Enter an HTTP or HTTPS address without credentials.</div>
<footer><button type="button" id="cancel">Cancel</button><button type="submit" id="approve">Approve and open</button></footer></form></html>`;

// No plugin IPC, preload or external content. Only the host receives the full address.
export async function approveBrowserPage(pluginId, { selection, access, engine, signal }) {
    const data = {
        title: 'Open a page in isolated ' + engineName(engine) + '?',
        who: pluginId + ' · ' + selection.assistant.name + ' · ' + selection.assistant.model,
        details:
            (engine === 'webkit' ? 'WebKit is separate from Safari. ' : '') +
            'This window starts with a fresh profile. The plugin sees the site origin. Analysis shares the origin, page structure, page metrics and control labels with the assistant until you disconnect. ' +
            (access === 'interact' ? 'Each requested click needs approval.' : 'Read-only access.'),
    };
    const value = await promptBrowser(data, signal);
    return targetPage(value)?.href ?? null;
}

export function approveScriptTest(pluginId, { engines, source, html, selector, click, href }, signal) {
    return promptBrowser(
        {
            title: href ? 'Preview this draft on a fresh copy?' : 'Run this draft in temporary browsers?',
            who:
                pluginId +
                ' · ' +
                engines.map((name) => (name === 'chromium' ? 'Chromium' : engineName(name))).join(', '),
            details: href
                ? 'Load ' +
                  href +
                  ' in a fresh profile without your login, then go offline and run the draft below once. Before and after screenshots and counts return to ' +
                  pluginId +
                  '. The original window stays unchanged.'
                : 'FDO will run this script once per engine on ' +
                  (html ? 'your local HTML' : 'the sample page') +
                  '. Screenshots and test results return to the plugin. No installation or shared tabs.' +
                  (click ? ' Click once on ' + click + '.' : '') +
                  (selector ? ' Check for a visible element matching ' + selector + '.' : ''),
            source,
        },
        signal,
    );
}

async function promptBrowser(data, signal) {
    if (signal.aborted) return null;
    const parent = BrowserWindow.getFocusedWindow();
    const view = new BrowserWindow({
        width: 570,
        height: data.source ? 630 : 490,
        minWidth: 480,
        minHeight: 420,
        show: false,
        ...(parent ? { parent, modal: true } : {}),
        backgroundColor: '#141925',
        autoHideMenuBar: true,
        webPreferences: {
            partition: 'browser-approval-' + randomUUID(),
            sandbox: true,
            contextIsolation: true,
            nodeIntegration: false,
            webviewTag: false,
            devTools: false,
            disableDialogs: true,
        },
    });
    const close = () => {
        if (!view.isDestroyed()) view.destroy();
    };
    signal.addEventListener('abort', close, { once: true });
    try {
        const wc = view.webContents;
        wc.setWindowOpenHandler(() => ({ action: 'deny' }));
        wc.on('will-navigate', (event) => event.preventDefault());
        const closed = new Promise((resolve) => view.once('closed', () => resolve(null)));
        await view.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(form));
        const submitted = wc.executeJavaScript(`new Promise(resolve => {
            const fields = ${JSON.stringify(data)};
            for (const key of ['title', 'who', 'details']) document.getElementById(key).textContent = fields[key];
            document.getElementById('cancel').onclick = () => resolve(null);
            document.addEventListener('keydown', e => { if (e.key === 'Escape') resolve(null); });
            if (fields.source) {
                const code = document.createElement('pre');
                code.style.cssText = 'height:240px;overflow:auto;padding:12px;background:#0b101b;border-radius:8px;white-space:pre-wrap;overflow-wrap:anywhere';
                code.textContent = fields.source;
                const form = document.querySelector('form');
                form.replaceChildren(code, form.querySelector('footer'));
                document.getElementById('approve').textContent = 'Run tests';
                form.onsubmit = event => {event.preventDefault(); resolve(true);};
                document.getElementById('cancel').focus();
                return;
            }
            const input = document.getElementById('target');
            const hint = document.getElementById('origin');
            const invalid = hint.textContent;
            function validate() {
                let url;
                try { url = new URL(input.value); } catch {}
                const valid = url && /^https?:$/.test(url.protocol) && !url.username && !url.password;
                input.setCustomValidity(valid ? '' : invalid);
                hint.textContent = valid ? 'Site to approve · ' + url.origin : invalid;
            }
            input.oninput = validate;
            document.querySelector('form').onsubmit = event => {
                event.preventDefault();
                validate();
                if (input.reportValidity()) resolve(input.value);
            };
            input.focus();
        })`);
        view.show();
        const value = await Promise.race([submitted, closed]);
        return signal.aborted ? null : value;
    } finally {
        signal.removeEventListener('abort', close);
        close();
    }
}
