jest.mock('electron', () => ({
    app: {once: jest.fn()},
    BrowserWindow: {fromWebContents: jest.fn(), getAllWindows: jest.fn()},
    ipcMain: {handle: jest.fn(), removeHandler: jest.fn()},
    nativeTheme: {on: jest.fn(), removeListener: jest.fn(), themeSource: 'system', shouldUseDarkColors: false}
}));
import {app, BrowserWindow, ipcMain, nativeTheme} from 'electron';
import {registerAiCodingThemeHandlers} from '../../src/ipc/ai_coding_theme';
import {AiCodingAgentChannels as channels} from '../../src/ipc/channels';

const rendererUrl = 'file:///app/index.html';
function makeWindow(url = rendererUrl + '#/editor?data=basic') {
    const webContents = {mainFrame: {}, isDestroyed: () => false, getURL: () => url, send: jest.fn()};
    return {webContents, isDestroyed: () => false};
}

test('a snapshot is available only to an editor main frame', () => {
    registerAiCodingThemeHandlers({rendererUrl});
    const snapshot = ipcMain.handle.mock.calls.find(([name]) => name === channels.GET_NATIVE_THEME)[1];
    const editor = makeWindow();
    BrowserWindow.fromWebContents.mockReturnValue(editor);
    const sender = editor.webContents;
    expect(snapshot({sender, senderFrame: sender.mainFrame})).toBe('light');
    expect(snapshot({sender, senderFrame: {}})).toBeNull();
    for (const url of [rendererUrl, rendererUrl + '#/home', 'file:///other.html#/editor', 'about:blank', 'bad url']) {
        const other = makeWindow(url).webContents;
        expect(snapshot({sender: other, senderFrame: other.mainFrame})).toBeNull();
    }
    BrowserWindow.fromWebContents.mockReturnValue(null);
    expect(snapshot({sender, senderFrame: sender.mainFrame})).toBeNull();
});

test('native changes reach only live editors, once per transition, and release subscriptions', () => {
    jest.clearAllMocks();
    registerAiCodingThemeHandlers({rendererUrl});
    const update = nativeTheme.on.mock.calls.find(([name]) => name === 'updated')[1];
    const editor = makeWindow();
    const second = makeWindow(rendererUrl + '?test=1#/editor');
    const closed = makeWindow();
    closed.isDestroyed = () => true;
    const destroyed = makeWindow();
    destroyed.webContents.isDestroyed = () => true;
    const unrelated = [closed, destroyed, makeWindow('about:blank'), makeWindow(rendererUrl + '#/home'),
        makeWindow('https://example.com/#/editor')];
    BrowserWindow.getAllWindows.mockReturnValue([editor, second, ...unrelated]);
    update();
    nativeTheme.shouldUseDarkColors = true;
    update();
    update();
    second.webContents.getURL = () => rendererUrl + '#/home';
    nativeTheme.shouldUseDarkColors = false;
    update();
    expect(editor.webContents.send.mock.calls).toEqual([
        [channels.NATIVE_THEME_CHANGED, 'dark'], [channels.NATIVE_THEME_CHANGED, 'light']
    ]);
    expect(second.webContents.send).toHaveBeenCalledTimes(1);
    unrelated.forEach(win => expect(win.webContents.send).not.toHaveBeenCalled());
    expect(nativeTheme.themeSource).toBe('system');
    app.once.mock.calls.find(([name]) => name === 'before-quit')[1]();
    expect(nativeTheme.removeListener).toHaveBeenCalledWith('updated', update);
    expect(ipcMain.removeHandler).toHaveBeenCalledWith(channels.GET_NATIVE_THEME);
});
