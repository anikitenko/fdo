/** @jest-environment node */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {BrowserWindow, ipcMain} from 'electron';
import {PLUGIN_ISSUE_EVIDENCE_ERROR, PLUGIN_ISSUE_EVIDENCE_IPC} from '../../src/utils/persistence/pluginIssueEvidenceContract';
import {bindPluginIssueEvidence, registerPluginIssueEvidence} from '../../src/ipc/pluginIssueEvidence';
import {bindPluginIssues, registerPluginIssues} from '../../src/ipc/pluginIssues';
import {PLUGIN_ISSUE_IPC, pluginIssueEditorIdentity} from '../../src/utils/persistence/pluginIssueContract';
import {resolvePluginIssueDraftGeneration} from '../../src/utils/persistence/pluginIssueDraftGeneration';

jest.mock('electron', () => ({
    BrowserWindow: {fromWebContents: jest.fn(), getAllWindows: jest.fn(() => [])},
    ipcMain: {handle: jest.fn()},
    dialog: {},
    screen: {},
    shell: {},
}));

const PNG_1X1 = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
);

const entry = 'file:///FDO%20Desktop/index.html';
let dir;
let home;

function bindWindow(pluginHome, pluginId = 'rose') {
    const url = entry + '#/editor?data=' + pluginId;
    const sender = {mainFrame: {url}, getURL: () => url, send: jest.fn()};
    const win = {__fdoEditorWindow: true, __fdoPluginId: pluginId, webContents: sender, isDestroyed: () => false};
    const plugin = pluginHome ? {id: pluginId, home: pluginHome, metadata: {name: 'Rose Calculator'}} : null;
    bindPluginIssues(win, url, plugin);
    bindPluginIssueEvidence(win, url, plugin);
    return {sender, senderFrame: sender.mainFrame, win};
}

function handlerFor(ipcName, shortName) {
    const channel = `ai-coding-agent:${ipcName}`;
    const call = [...ipcMain.handle.mock.calls].reverse().find(([name]) => name === channel || name === shortName);
    if (!call) throw new Error(`Missing ipcMain.handle for ${channel}`);
    return call[1];
}

beforeEach(() => {
    BrowserWindow.fromWebContents.mockReset();
    BrowserWindow.getAllWindows.mockReset();
    BrowserWindow.getAllWindows.mockReturnValue([]);
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fdo-plugin-issue-evidence-ipc-'));
    home = path.join(dir, 'plugin');
    fs.mkdirSync(home, {recursive: true});
    registerPluginIssues(entry, dir);
    registerPluginIssueEvidence(entry, dir);
});

afterEach(() => {
    fs.rmSync(dir, {recursive: true, force: true});
});

test('only the bound editor frame can inspect evidence and forged authority is denied', async () => {
    const invoke = handlerFor(PLUGIN_ISSUE_EVIDENCE_IPC.COMMAND, PLUGIN_ISSUE_EVIDENCE_IPC.COMMAND);
    const a = bindWindow(home, 'rose');
    BrowserWindow.fromWebContents.mockReturnValue(a.win);
    const captured = await invoke(a, {
        op: 'capture', commandId: 'cap-1', kind: 'screenshot', source: 'preview',
        bytesBase64: PNG_1X1.toString('base64'), description: 'local shot',
    });
    expect(captured.ok).toBe(true);

    BrowserWindow.fromWebContents.mockReturnValue(null);
    expect(await invoke({sender: a.sender, senderFrame: a.senderFrame}, {op: 'list'}))
        .toMatchObject({ok: false, code: PLUGIN_ISSUE_EVIDENCE_ERROR.DENIED});

    BrowserWindow.fromWebContents.mockReturnValue(a.win);
    expect(await invoke(a, {op: 'list', pluginId: 'rose', home, path: dir}))
        .toMatchObject({ok: false, code: PLUGIN_ISSUE_EVIDENCE_ERROR.DENIED});
    expect(await invoke(a, {
        op: 'capture', commandId: 'bad-path', kind: 'file_range', source: 'file',
        relativePath: '../outside.txt',
    })).toMatchObject({ok: false});
});

test('local inspect and share preview make zero provider calls', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(() => {
        throw new Error('provider call');
    });
    const invoke = handlerFor(PLUGIN_ISSUE_EVIDENCE_IPC.COMMAND, PLUGIN_ISSUE_EVIDENCE_IPC.COMMAND);
    const issues = handlerFor(PLUGIN_ISSUE_IPC.COMMAND, PLUGIN_ISSUE_IPC.COMMAND);
    const a = bindWindow(home, 'rose');
    BrowserWindow.fromWebContents.mockReturnValue(a.win);
    const created = await issues(a, {op: 'create', commandId: 'c1', title: 'preview locally'});
    const captured = await invoke(a, {
        op: 'capture', commandId: 'cap-1', kind: 'screenshot', source: 'preview',
        bytesBase64: PNG_1X1.toString('base64'), description: 'Rose 0.1+0.2',
        issueId: created.issue.id, expectedRevision: created.issue.revision,
    });
    const inspected = await invoke(a, {op: 'inspect', id: captured.evidence.id});
    const preview = await invoke(a, {op: 'sharePreview', issueId: created.issue.id});
    expect(inspected.ok).toBe(true);
    expect(inspected.preview.accessibleText).toBe('Rose 0.1+0.2');
    expect(preview.providerRequest).toBe(false);
    expect(preview.preview[0].included).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
});

test('a draft editor window can capture local evidence without an installed plugin', async () => {
    const invoke = handlerFor(PLUGIN_ISSUE_EVIDENCE_IPC.COMMAND, PLUGIN_ISSUE_EVIDENCE_IPC.COMMAND);
    const generation = resolvePluginIssueDraftGeneration(dir, 'Rose Calculator', true);
    const identity = pluginIssueEditorIdentity(null, 'Rose Calculator', generation);
    const url = entry + '#/editor?data=Rose%20Calculator';
    const sender = {mainFrame: {url}, getURL: () => url, send: jest.fn()};
    const win = {__fdoEditorWindow: true, __fdoPluginId: identity.id, webContents: sender, isDestroyed: () => false};
    bindPluginIssues(win, url, null, 'Rose Calculator', generation);
    bindPluginIssueEvidence(win, url, null, 'Rose Calculator', generation);
    const event = {sender, senderFrame: sender.mainFrame, win};
    BrowserWindow.fromWebContents.mockReturnValue(win);
    const captured = await invoke(event, {
        op: 'capture', commandId: 'draft-cap', kind: 'screenshot', source: 'preview',
        bytesBase64: PNG_1X1.toString('base64'), description: 'draft shot',
    });
    expect(captured.ok).toBe(true);
    expect(captured).toMatchObject({writeAuthority: false, approvalAuthority: false, providerRequest: false});
    const listed = await invoke(event, {op: 'list'});
    expect(listed).toMatchObject({
        ok: true, writeAuthority: false, approvalAuthority: false, providerRequest: false,
    });
    const inspected = await invoke(event, {op: 'inspect', id: captured.evidence.id});
    expect(inspected.ok).toBe(true);
    expect(inspected).toMatchObject({writeAuthority: false, providerRequest: false});
    expect(JSON.stringify(captured)).not.toMatch(/dispatch/i);
});

test('a fresh draft with the same name cannot reopen the previous draft evidence store', async () => {
    const invoke = handlerFor(PLUGIN_ISSUE_EVIDENCE_IPC.COMMAND, PLUGIN_ISSUE_EVIDENCE_IPC.COMMAND);
    const openDraft = generation => {
        const url = entry + '#/editor?data=Rose%20Calculator';
        const sender = {mainFrame: {url}, getURL: () => url, send: jest.fn()};
        const win = {__fdoEditorWindow: true, __fdoPluginId: 'rose-calculator', webContents: sender, isDestroyed: () => false};
        bindPluginIssues(win, url, null, 'Rose Calculator', generation);
        bindPluginIssueEvidence(win, url, null, 'Rose Calculator', generation);
        return {sender, senderFrame: sender.mainFrame, win};
    };

    const first = openDraft(resolvePluginIssueDraftGeneration(dir, 'Rose Calculator', true));
    BrowserWindow.fromWebContents.mockReturnValue(first.win);
    const captured = await invoke(first, {
        op: 'capture', commandId: 'draft-cap', kind: 'message', source: 'conversation', text: 'archived draft evidence',
    });
    expect(captured.ok).toBe(true);

    const fresh = openDraft(resolvePluginIssueDraftGeneration(dir, 'Rose Calculator', true));
    BrowserWindow.fromWebContents.mockReturnValue(fresh.win);
    expect((await invoke(fresh, {op: 'list'})).evidence).toEqual([]);
    expect(await invoke(fresh, {op: 'get', id: captured.evidence.id}))
        .toMatchObject({ok: false, code: PLUGIN_ISSUE_EVIDENCE_ERROR.NOT_FOUND});
    expect(await invoke(fresh, {op: 'inspect', id: captured.evidence.id}))
        .toMatchObject({ok: false});

    BrowserWindow.fromWebContents.mockReturnValue(first.win);
    expect((await invoke(first, {op: 'inspect', id: captured.evidence.id})).ok).toBe(true);
});

test('same display names stay isolated', async () => {
    const invoke = handlerFor(PLUGIN_ISSUE_EVIDENCE_IPC.COMMAND, PLUGIN_ISSUE_EVIDENCE_IPC.COMMAND);
    const homeB = path.join(dir, 'plugin-b');
    fs.mkdirSync(homeB, {recursive: true});
    const a = bindWindow(home, 'rose');
    const b = bindWindow(homeB, 'rose-copy');
    BrowserWindow.fromWebContents.mockReturnValue(a.win);
    const captured = await invoke(a, {
        op: 'capture', commandId: 'cap-1', kind: 'message', source: 'conversation', text: 'private',
    });
    BrowserWindow.fromWebContents.mockReturnValue(b.win);
    const listed = await invoke(b, {op: 'list'});
    expect(listed.evidence).toEqual([]);
    expect(await invoke(b, {op: 'get', id: captured.evidence.id}))
        .toMatchObject({ok: false, code: PLUGIN_ISSUE_EVIDENCE_ERROR.NOT_FOUND});
});
