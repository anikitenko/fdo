/** @jest-environment node */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {BrowserWindow, ipcMain} from 'electron';
import {PLUGIN_ISSUE_ERROR, PLUGIN_ISSUE_IPC, pluginIssueEditorIdentity} from '../../src/utils/persistence/pluginIssueContract';
import {bindPluginIssues, registerPluginIssues} from '../../src/ipc/pluginIssues';

jest.mock('electron', () => ({
    BrowserWindow: {fromWebContents: jest.fn(), getAllWindows: jest.fn(() => [])},
    ipcMain: {handle: jest.fn()},
    dialog: {},
    screen: {},
    shell: {},
}));

const entry = 'file:///FDO%20Desktop/index.html';
const issueTitle = '0.1 + 0.2 shows 0.30000000000000004';

let dir;

function bindWindow(home, pluginId = 'rose') {
    const url = entry + '#/editor?data=' + pluginId;
    const sender = {mainFrame: {url}, getURL: () => url, send: jest.fn()};
    const win = {__fdoEditorWindow: true, __fdoPluginId: pluginId, webContents: sender, isDestroyed: () => false};
    bindPluginIssues(win, url, home ? {id: pluginId, home, metadata: {name: 'Rose Calculator'}} : null);
    return {sender, senderFrame: sender.mainFrame, win};
}

function registeredHandler() {
    const commandChannel = `ai-coding-agent:${PLUGIN_ISSUE_IPC.COMMAND}`;
    const call = [...ipcMain.handle.mock.calls].reverse().find(([channel]) =>
        channel === commandChannel || channel === PLUGIN_ISSUE_IPC.COMMAND);
    if (!call) {
        throw new Error(`Task B must register ipcMain.handle for ${commandChannel}.`);
    }
    return call[1];
}

function issueOf(result) {
    if (!result || result.ok === false) return result;
    return result.issue || result.record || result;
}

beforeEach(() => {
    BrowserWindow.fromWebContents.mockReset();
    BrowserWindow.getAllWindows.mockReset();
    BrowserWindow.getAllWindows.mockReturnValue([]);
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fdo-plugin-issue-ipc-'));
    registerPluginIssues(entry, dir);
});

afterEach(() => {
    fs.rmSync(dir, {recursive: true, force: true});
});

test('only the bound editor frame can read or write plugin issues', async () => {
    const invoke = registeredHandler();
    const a = bindWindow('/plugins/rose-a');
    BrowserWindow.fromWebContents.mockReturnValue(a.win);
    const created = await invoke(a, {op: 'create', commandId: 'create-1', title: issueTitle});
    expect(issueOf(created).title).toBe(issueTitle);

    for (const denied of [
        {...a, senderFrame: {...a.senderFrame}},
        {...a, win: null},
        {sender: a.sender, senderFrame: a.senderFrame, win: null},
    ]) {
        BrowserWindow.fromWebContents.mockReturnValue(denied.win);
        const result = await invoke(denied, {op: 'list'});
        expect(result).toMatchObject({ok: false, code: PLUGIN_ISSUE_ERROR.DENIED});
    }
});

test('renderer payload cannot choose another plugin, store path or foreign issue', async () => {
    const invoke = registeredHandler();
    const a = bindWindow('/plugins/rose-a', 'rose');
    const b = bindWindow('/plugins/rose-b', 'rose-copy');
    BrowserWindow.fromWebContents.mockReturnValue(a.win);
    const created = issueOf(await invoke(a, {op: 'create', commandId: 'create-1', title: issueTitle}));

    BrowserWindow.fromWebContents.mockReturnValue(b.win);
    const listed = await invoke(b, {op: 'list'});
    expect(listed.issues || listed.records || listed).toEqual([]);
    const stolen = await invoke(b, {op: 'get', id: created.id});
    expect(stolen).toMatchObject({ok: false, code: PLUGIN_ISSUE_ERROR.NOT_FOUND});
    const forged = await invoke(b, {op: 'list', pluginId: 'rose', home: '/plugins/rose-a', path: dir});
    expect(forged).toMatchObject({ok: false, code: PLUGIN_ISSUE_ERROR.DENIED});
});

test('get requires exactly one of id or number', async () => {
    const invoke = registeredHandler();
    const a = bindWindow('/plugins/rose-a');
    BrowserWindow.fromWebContents.mockReturnValue(a.win);
    const created = issueOf(await invoke(a, {op: 'create', commandId: 'create-1', title: issueTitle}));
    expect(await invoke(a, {op: 'get'})).toMatchObject({ok: false, code: PLUGIN_ISSUE_ERROR.INVALID});
    expect(await invoke(a, {op: 'get', id: created.id, number: created.number}))
        .toMatchObject({ok: false, code: PLUGIN_ISSUE_ERROR.INVALID});
    expect(issueOf(await invoke(a, {op: 'get', id: created.id})).id).toBe(created.id);
    expect(issueOf(await invoke(a, {op: 'get', number: created.number})).id).toBe(created.id);
});

test('same display names stay isolated and a successful commit notifies only matching windows', async () => {
    const invoke = registeredHandler();
    const a = bindWindow('/plugins/rose-a', 'rose');
    const same = bindWindow('/plugins/rose-a', 'rose');
    const b = bindWindow('/plugins/rose-b', 'rose-copy');
    BrowserWindow.getAllWindows.mockReturnValue([a.win, same.win, b.win]);
    BrowserWindow.fromWebContents.mockImplementation(sender =>
        [a, same, b].find(item => item.sender === sender)?.win || null);

    const created = await invoke(a, {op: 'create', commandId: 'create-1', title: issueTitle});
    expect(issueOf(created).number).toBe(1);
    expect(same.sender.send).toHaveBeenCalledWith(
        `ai-coding-agent:${PLUGIN_ISSUE_IPC.CHANGED}`,
        expect.anything(),
    );
    const payload = same.sender.send.mock.calls.find(([channel]) =>
        channel === `ai-coding-agent:${PLUGIN_ISSUE_IPC.CHANGED}`)?.[1];
    if (payload != null) {
        expect(payload).toEqual({revision: issueOf(created).revision});
        expect(JSON.stringify(payload)).not.toContain(issueTitle);
        expect(JSON.stringify(payload)).not.toContain('/plugins/');
    }
    expect(b.sender.send).not.toHaveBeenCalled();
    const other = await invoke(b, {op: 'list'});
    expect(other.issues || other.records || other).toEqual([]);
});

test('duplicate commands from two windows are idempotent and stale edits conflict', async () => {
    const invoke = registeredHandler();
    const a = bindWindow('/plugins/rose-a');
    const same = bindWindow('/plugins/rose-a');
    BrowserWindow.fromWebContents.mockImplementation(sender =>
        sender === a.sender ? a.win : same.win);

    const first = issueOf(await invoke(a, {op: 'create', commandId: 'shared-create', title: issueTitle}));
    const replay = issueOf(await invoke(same, {op: 'create', commandId: 'shared-create', title: issueTitle}));
    expect(replay.id).toBe(first.id);
    expect(replay.revision).toBe(first.revision);

    const edited = issueOf(await invoke(a, {
        op: 'edit', commandId: 'edit-a', id: first.id, expectedRevision: 1, title: 'Window A',
    }));
    const stale = await invoke(same, {
        op: 'edit', commandId: 'edit-b', id: first.id, expectedRevision: 1, title: 'Window B draft',
    });
    expect(stale).toMatchObject({ok: false, code: PLUGIN_ISSUE_ERROR.CONFLICT});
    expect(issueOf(await invoke(a, {op: 'get', id: first.id}))).toMatchObject({title: 'Window A', revision: edited.revision});
});

test('a draft editor binds a sandbox identity and can save a local issue', async () => {
    const invoke = registeredHandler();
    const identity = pluginIssueEditorIdentity(null, 'Rose Calculator');
    const url = entry + '#/editor?data=rose-calculator';
    const sender = {mainFrame: {url}, getURL: () => url, send: jest.fn()};
    const win = {__fdoEditorWindow: true, __fdoPluginId: identity.id, webContents: sender, isDestroyed: () => false};
    bindPluginIssues(win, url, identity);
    const event = {sender, senderFrame: sender.mainFrame, win};
    BrowserWindow.fromWebContents.mockReturnValue(win);
    const created = issueOf(await invoke(event, {op: 'create', commandId: 'draft-create', title: issueTitle}));
    expect(created.title).toBe(issueTitle);
    const listed = await invoke(event, {op: 'list'});
    expect(listed.issues || listed).toEqual(expect.arrayContaining([expect.objectContaining({title: issueTitle})]));
    expect(JSON.stringify(listed)).not.toMatch(/provider|dispatch|openai|codex/i);

    const unboundUrl = entry + '#/editor?data=unbound';
    const unboundSender = {mainFrame: {url: unboundUrl}, getURL: () => unboundUrl, send: jest.fn()};
    const unbound = {__fdoEditorWindow: true, __fdoPluginId: 'unbound', webContents: unboundSender, isDestroyed: () => false};
    bindPluginIssues(unbound, unboundUrl, pluginIssueEditorIdentity(null, ''));
    BrowserWindow.fromWebContents.mockReturnValue(unbound);
    expect(await invoke({sender: unboundSender, senderFrame: unboundSender.mainFrame, win: unbound}, {op: 'list'}))
        .toMatchObject({ok: false, code: PLUGIN_ISSUE_ERROR.DENIED});
});

test('reopening a bound plugin restores issues and never implies a provider request', async () => {
    const invoke = registeredHandler();
    const first = bindWindow('/plugins/rose-a');
    BrowserWindow.fromWebContents.mockReturnValue(first.win);
    const created = issueOf(await invoke(first, {op: 'create', commandId: 'create-1', title: issueTitle}));

    const reopened = bindWindow('/plugins/rose-a');
    BrowserWindow.fromWebContents.mockReturnValue(reopened.win);
    const listed = await invoke(reopened, {op: 'list'});
    const issues = listed.issues || listed;
    expect(issues).toEqual(expect.arrayContaining([expect.objectContaining({id: created.id, title: issueTitle})]));
    expect(JSON.stringify(listed)).not.toMatch(/provider|dispatch|openai|codex/i);
});
