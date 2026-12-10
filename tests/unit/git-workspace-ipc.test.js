/** @jest-environment node */
import { BrowserWindow, dialog, ipcMain } from 'electron';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { registerWorkspaceGit } from '../../src/ipc/workspaceGit';

jest.mock('electron', () => ({
    BrowserWindow: { fromWebContents: jest.fn() },
    ipcMain: { handle: jest.fn() },
    dialog: { showOpenDialog: jest.fn(), showMessageBox: jest.fn() },
}));

const entry = 'file:///FDO%20Desktop/index.html';
let tmp, src, win, event, invoke;
beforeEach(async () => {
    jest.clearAllMocks();
    tmp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'fdo-ipc-')));
    src = path.join(tmp, 'project');
    await fs.mkdir(src);
    const sender = Object.assign(new EventEmitter(), {
        mainFrame: { url: entry + '#/editor?data=x' },
        send: jest.fn(),
    });
    win = Object.assign(new EventEmitter(), {
        __fdoEditorWindow: true,
        webContents: sender,
        isDestroyed: () => false,
    });
    event = { sender, senderFrame: sender.mainFrame };
    BrowserWindow.fromWebContents.mockReturnValue(win);
    registerWorkspaceGit({ entry, protectedRoots: () => [path.join(tmp, 'installed')] });
    dialog.showOpenDialog.mockResolvedValue({ filePaths: [src] });
    invoke = (request) => ipcMain.handle.mock.calls.at(-1)[1](event, request);
});
afterEach(async () => {
    win.emit('closed');
    await fs.rm(tmp, { recursive: true, force: true });
});

test('only the top-level first-party editor can attach a source directory', async () => {
    event.senderFrame = { ...event.sender.mainFrame };
    expect(await invoke({ action: 'connect' })).toMatchObject({ code: 'DENIED' });
    event.senderFrame = event.sender.mainFrame;
    event.senderFrame.url = 'https://example.invalid/#/editor?data=x';
    expect(await invoke({ action: 'connect' })).toMatchObject({ code: 'DENIED' });
    event.senderFrame.url = entry + '#/editor?data=x';
    win.__fdoEditorWindow = false;
    expect(await invoke({ action: 'connect' })).toMatchObject({ code: 'DENIED' });
    expect(dialog.showOpenDialog).not.toHaveBeenCalled();
});
test('native choice binds the root, rejects signed or installed homes, and disconnect revokes access', async () => {
    await fs.mkdir(path.join(tmp, 'installed'));
    dialog.showOpenDialog.mockResolvedValueOnce({ filePaths: [path.join(tmp, 'installed')] });
    expect(await invoke({ action: 'connect' })).toMatchObject({ ok: false });
    await fs.writeFile(path.join(src, 'fdo.signature'), 'signed');
    expect(await invoke({ action: 'connect' })).toMatchObject({ ok: false });
    await fs.unlink(path.join(src, 'fdo.signature'));
    expect(await invoke({ action: 'connect', source: tmp })).toMatchObject({
        ok: true,
        value: { name: 'project' },
    });
    expect(
        await invoke({ action: 'save', name: '../outside.ts', expected: null, content: 'x' }),
    ).toMatchObject({ ok: false });
    await invoke({ action: 'disconnect' });
    expect(await invoke({ action: 'init' })).toMatchObject({ ok: false });
});
