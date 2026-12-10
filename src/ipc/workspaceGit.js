import { BrowserWindow, dialog, ipcMain, shell } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { lookpath } from 'lookpath';
import { discover, inside, reject, stat } from '../utils/git/workspace/repository.cjs';
import { workspaceGit, readText } from '../utils/git/workspace/service.cjs';
import { snapshot, save, watchWorkspace } from '../utils/git/workspace/source.cjs';
import { WorkspaceError } from '../utils/git/workspace/process.cjs';

export function editorSender(event, win, entry) {
    return (
        !!win?.__fdoEditorWindow &&
        win.webContents === event.sender &&
        event.senderFrame === event.sender.mainFrame &&
        event.senderFrame?.url?.startsWith(new URL(entry).href + '#/editor?')
    );
}

export function registerWorkspaceGit({ entry, protectedRoots }) {
    const sessions = new WeakMap();
    ipcMain.handle('workspace-git', async (event, request) => {
        const win = BrowserWindow.fromWebContents(event.sender);
        if (!editorSender(event, win, entry))
            return { ok: false, code: 'DENIED', error: 'Open the FDO plugin editor.' };
        let session = sessions.get(win);
        if (!session) {
            session = {};
            sessions.set(win, session);
            const close = () => {
                session.controller?.abort();
                session.watch?.close();
                session.source = null;
            };
            win.once('closed', close);
            event.sender.on('did-start-navigation', (_, url, inPlace, main) => {
                if (main && !inPlace) close();
            });
        }
        if (request?.action === 'cancel') {
            session.controller?.abort();
            return { ok: true };
        }
        if (request?.action === 'disconnect') {
            session.controller?.abort();
            session.watch?.close();
            session.source = null;
            return { ok: true };
        }
        if (session.controller)
            return { ok: false, code: 'BUSY', error: 'Another source control action is running.' };
        const controller = new AbortController();
        session.controller = controller;
        try {
            const connecting = request?.action === 'connect';
            let source = session.source;
            if (connecting) {
                const picked = await dialog.showOpenDialog(win, {
                    title: 'Connect editable plugin source',
                    properties: ['openDirectory', 'createDirectory'],
                });
                if (picked.canceled) return { ok: true, cancelled: true };
                source = await fs.realpath(picked.filePaths[0]);
                if (source.split(path.sep).some((segment) => segment.toLowerCase() === '.git'))
                    reject('Choose the working directory outside Git metadata.');
            }
            if (!source) reject('Connect an editable source folder first.');
            const repo = await discover(source);
            const root = repo?.root || source;
            for (const value of protectedRoots().filter(Boolean)) {
                const reserved = await fs.realpath(value).catch(() => path.resolve(value));
                for (const target of [root, repo?.common, repo?.gitDir].filter(Boolean))
                    if (inside(target, reserved) || inside(reserved, target))
                        reject('Select source outside installed plugins and FDO application data.');
            }
            for (let dir = source; ; dir = path.dirname(dir)) {
                if (await stat(path.join(dir, 'fdo.signature')))
                    reject('Select an unsigned source checkout.');
                if (dir === path.dirname(dir)) break;
            }
            if (!connecting && session.root !== root)
                reject('Repository root changed. Reconnect to authorize it.');
            if (connecting && root !== source) {
                const result = await dialog.showMessageBox(win, {
                    type: 'question',
                    buttons: ['Cancel', 'Connect repository'],
                    defaultId: 0,
                    message: 'Git operations affect the entire repository',
                    detail: root,
                });
                if (result.response !== 1) return { ok: true, cancelled: true };
            }
            controller.signal.throwIfAborted();
            const options = { signal: controller.signal };
            let value;
            if (connecting || request.action === 'snapshot') {
                const data = await snapshot(source, controller.signal);
                controller.signal.throwIfAborted();
                if (connecting) {
                    session.watch?.close();
                    session.watch = watchWorkspace((kinds) => {
                        if (!win.isDestroyed()) win.webContents.send('workspace-git-changed', kinds);
                    });
                    Object.assign(session, { source, root });
                }
                session.files = new Set(data.files.map((f) => f.name));
                session.watch.update(data.dirs, repo);
                value = { files: data.files, name: path.basename(source) };
            } else if (request.action === 'changedFiles') {
                if (!Array.isArray(request.names) || request.names.length > 16)
                    reject('Refresh the workspace.');
                value = [];
                for (const name of request.names) {
                    if (!session.files.has(name)) reject('Refresh the workspace.');
                    value.push({ name, content: await readText(source, name) });
                }
            } else if (request.action === 'save') {
                if (request.content === null) {
                    if (!session.files.has(request.name)) reject('Select an attached source file.');
                    const answer = await dialog.showMessageBox(win, {
                        type: 'warning',
                        buttons: ['Cancel', 'Delete disk file'],
                        defaultId: 0,
                        message: 'Apply the editor deletion to disk?',
                        detail: request.name,
                    });
                    if (answer.response !== 1) return { ok: true, cancelled: true };
                    controller.signal.throwIfAborted();
                }
                await save(source, request);
            } else if (request.action === 'pullRequests') {
                const url = await workspaceGit(source, root, { action: 'pullRequests' }, options);
                if (!url) reject('No supported review host is configured.');
                await shell.openExternal(url);
            } else if (request.action === 'open') {
                if (request.editor === 'folder') {
                    if (await shell.openPath(root)) reject('Could not open the repository folder.');
                } else {
                    if (!['webstorm', 'idea', 'code'].includes(request.editor)) reject('Unsupported editor.');
                    const executable = await lookpath(request.editor);
                    if (!executable || !path.isAbsolute(executable))
                        reject('Install the IDE command-line launcher first.');
                    await promisify(execFile)(executable, [root], {
                        timeout: 10000,
                        signal: controller.signal,
                    });
                }
            } else {
                if (request.action === 'discard') {
                    if (
                        !Array.isArray(request.files) ||
                        request.files.length !== 1 ||
                        typeof request.files[0] !== 'string'
                    )
                        reject('Select one tracked file.');
                    const result = await dialog.showMessageBox(win, {
                        type: 'warning',
                        buttons: ['Cancel', 'Discard disk changes'],
                        defaultId: 0,
                        message: 'Restore the staged version on disk?',
                        detail: request.files[0],
                    });
                    if (result.response !== 1) return { ok: true, cancelled: true };
                    request = { ...request, confirmed: true };
                }
                value = await workspaceGit(source, root, request, options);
                if (!['status', 'history', 'branches', 'diff', 'context', 'lines'].includes(request.action))
                    value = undefined;
            }
            return { ok: true, value };
        } catch (e) {
            return {
                ok: false,
                code: e instanceof WorkspaceError ? e.code : 'WORKSPACE_ERROR',
                error:
                    e instanceof WorkspaceError
                        ? e.message
                        : 'Workspace operation failed. Check the folder and refresh.',
            };
        } finally {
            session.controller = null;
        }
    });
}
