import {app, BrowserWindow, ipcMain, nativeTheme} from 'electron';
import {AiCodingAgentChannels} from './channels';

const {GET_NATIVE_THEME, NATIVE_THEME_CHANGED} = AiCodingAgentChannels;

function documentUrl(url) {
    const parsed = new URL(url);
    parsed.hash = '';
    parsed.search = '';
    return parsed.href;
}

export function registerAiCodingThemeHandlers({rendererUrl}) {
    const expected = documentUrl(rendererUrl);
    const readTheme = () => nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
    let lastTheme = readTheme();

    // The detached UI is a portal. Only its owning editor needs IPC.
    function isEditor(contents) {
        if (!contents || contents.isDestroyed()) return false;
        try {
            const url = new URL(contents.getURL());
            return url.hash.split('?')[0] === '#/editor' && documentUrl(url) === expected;
        } catch {
            return false;
        }
    }

    ipcMain.handle(GET_NATIVE_THEME, ({sender, senderFrame}) => {
        if (!senderFrame || !isEditor(sender) || senderFrame !== sender.mainFrame ||
            !BrowserWindow.fromWebContents(sender)) return null;
        return readTheme();
    });

    function onUpdated() {
        const theme = readTheme();
        if (theme === lastTheme) return;
        lastTheme = theme;
        for (const win of BrowserWindow.getAllWindows()) {
            if (win.isDestroyed()) continue;
            const contents = win.webContents;
            if (isEditor(contents)) contents.send(NATIVE_THEME_CHANGED, theme);
        }
    }

    nativeTheme.on('updated', onUpdated);
    app.once('before-quit', () => {
        nativeTheme.removeListener('updated', onUpdated);
        ipcMain.removeHandler(GET_NATIVE_THEME);
    });
}
