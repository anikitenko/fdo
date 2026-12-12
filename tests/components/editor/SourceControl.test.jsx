import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import SourceControl from '../../../src/components/editor/SourceControl';
import { reconcileSource } from '../../../src/components/editor/utils/gitWorkspaceSync';
import virtualFS from '../../../src/components/editor/utils/VirtualFS';
import WorkspaceDiff from '../../../src/components/editor/WorkspaceDiff';
import * as monaco from 'monaco-editor';

jest.mock('../../../src/components/editor/utils/VirtualFS', () => ({
    files: {},
    sandboxName: 'example',
    notifications: { addToQueue: jest.fn(), subscribe: jest.fn() },
}));
jest.mock('@blueprintjs/core', () => ({
    ...jest.requireActual('@blueprintjs/core'),
    Button: ({ text, onClick, disabled }) => (
        <button disabled={disabled} onClick={onClick}>
            {text}
        </button>
    ),
    Callout: ({ children }) => <div>{children}</div>,
    Dialog: ({ isOpen, children }) => (isOpen ? <div>{children}</div> : null),
    DialogBody: ({ children }) => <div>{children}</div>,
}));
jest.mock('monaco-editor', () => ({ editor: { createModel: jest.fn(), createDiffEditor: jest.fn() } }));

test('unsaved content survives an external rename, refresh and initial attachment', () => {
    const values = new Map([
        ['old.ts', 'local'],
        ['existing.ts', 'draft'],
    ]);
    const models = {
        read: (n) => values.get(n),
        write: (n, v) => values.set(n, v),
        remove: (n) => values.delete(n),
    };
    const incoming = [
        { name: 'new.ts', content: 'disk' },
        { name: 'existing.ts', content: 'external' },
    ];
    let result = reconcileSource(new Map([['old.ts', 'disk']]), incoming, models);
    expect(result.conflicts).toEqual(new Set(['old.ts', 'existing.ts']));
    result = reconcileSource(result.disk, incoming, models, result.conflicts);
    expect(result.conflicts.size).toBe(2);
    expect(Object.fromEntries(values)).toEqual({
        'old.ts': 'local',
        'existing.ts': 'draft',
        'new.ts': 'disk',
    });
});
test('requests scoped staged context for a draft and unsubscribes when the panel closes', async () => {
    const responses = {
        connect: { name: 'sample', files: [] },
        status: { repository: true, branch: 'topic', files: [{ name: 'a.ts', index: 'M', worktree: '.' }] },
        branches: ['topic'],
        history: [],
        context: { branch: 'topic', stagedDiff: 'sample diff' },
    };
    const unsubscribe = jest.fn();
    const request = jest.fn(async ({ action }) => ({ ok: true, value: responses[action] }));
    window.electron.workspaceGit = { request, onChanged: () => unsubscribe };
    const panel = render(<SourceControl />);
    const sourceToggle = screen.getByRole('button', { name: 'Source Control' });
    const explorerToggle = screen.getByRole('button', { name: /Project Explorer/ });
    fireEvent.click(explorerToggle);
    fireEvent.click(sourceToggle);
    expect(sourceToggle).toHaveAttribute('aria-expanded', 'true');
    expect(explorerToggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(screen.getByText('Connect source folder…'));
    const suggest = await screen.findByRole('button', { name: 'Generate' });
    await waitFor(() => expect(suggest).toBeEnabled());
    fireEvent.click(suggest);
    await waitFor(() =>
        expect(virtualFS.notifications.addToQueue).toHaveBeenCalledWith(
            'workspaceGitPrompt',
            expect.objectContaining({
                workspaceId: 'example',
                prompt: expect.stringContaining('sample diff'),
            }),
        ),
    );
    expect(request.mock.calls.map(([r]) => r.action)).not.toContain('commit');
    panel.unmount();
    expect(unsubscribe).toHaveBeenCalled();
});
test('diff models and editor are disposed on close', () => {
    const first = { dispose: jest.fn() },
        second = { dispose: jest.fn() },
        editor = { setModel: jest.fn(), dispose: jest.fn() };
    monaco.editor.createModel.mockReturnValueOnce(first).mockReturnValueOnce(second);
    monaco.editor.createDiffEditor.mockReturnValue(editor);
    const panel = render(<WorkspaceDiff diff={{ name: 'a.ts', before: 'index', after: 'worktree' }} />);
    expect(editor.setModel).toHaveBeenCalledWith({ original: first, modified: second });
    panel.rerender(<WorkspaceDiff diff={null} />);
    for (const item of [first, second, editor]) expect(item.dispose).toHaveBeenCalledTimes(1);
});

test('save all retains failed buffers and continues saving through the source API', async () => {
    localStorage.setItem('ui.git.panel.open', 'true');
    virtualFS.files = {
        '/unchanged.ts': { content: 'same' },
        '/blocked.ts': { content: 'local' },
        '/new.ts': { content: 'new' },
    };
    virtualFS.getFileContent = (path) => virtualFS.files[path]?.content;
    const files = [{ name: 'unchanged.ts', content: 'same' }];
    const request = jest.fn(async ({ action, name, content, expected }) => {
        if (action === 'connect' || action === 'snapshot')
            return { ok: true, value: { name: 'plugin', files } };
        if (action === 'status') return { ok: true, value: { repository: false, files: [] } };
        if (action === 'save') {
            expect(expected).toBeNull();
            if (name === 'blocked.ts') return { ok: false, error: 'Disk changed' };
            files.push({ name, content });
        }
        return { ok: true };
    });
    window.electron.workspaceGit = { request, onChanged: () => () => {} };
    render(<SourceControl />);
    fireEvent.click(screen.getByText('Connect source folder…'));
    await screen.findByText('Folder has no Git repository');
    fireEvent.click(screen.getByRole('button', { name: 'Unsaved files' }));
    expect(screen.queryByRole('button', { name: 'Save unchanged.ts' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save all' }));
    await screen.findByText(/Saved 1 of 2.*blocked.ts.*Disk changed/);
    expect(screen.getByRole('button', { name: 'Save blocked.ts' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Save new.ts' })).toBeNull();
    expect(request.mock.calls.map(([r]) => r.action)).not.toContain('stage');
});

test('shows a pending or failed history request without labeling the repository empty', async () => {
    localStorage.setItem('ui.git.panel.open', 'true');
    let finishHistory;
    const pending = new Promise((resolve) => {
        finishHistory = resolve;
    });
    const values = {
        connect: { name: 'repo', files: [] },
        status: { repository: true, branch: 'topic', files: [] },
        branches: ['topic'],
    };
    window.electron.workspaceGit = {
        onChanged: () => () => {},
        request: async ({ action }) => (action === 'history' ? pending : { ok: true, value: values[action] }),
    };
    render(<SourceControl />);
    fireEvent.click(screen.getByText('Connect source folder…'));
    fireEvent.click(await screen.findByText('Commit history'));
    expect(screen.getByText('Loading history…')).toBeVisible();
    finishHistory({ ok: false, error: 'History unavailable' });
    expect(await screen.findByText(/Could not load history.*History unavailable/)).toBeVisible();
    expect(screen.queryByText('No commits yet')).toBeNull();
    expect(screen.getByRole('button', { name: 'Branch actions' })).toBeEnabled();
});

test('cancelling Save all stops queued writes and keeps the skipped buffers', async () => {
    localStorage.setItem('ui.git.panel.open', 'true');
    virtualFS.files = { '/first.ts': { content: 'one' }, '/second.ts': { content: 'two' } };
    virtualFS.getFileContent = (path) => virtualFS.files[path]?.content;
    let finishSave;
    const pendingSave = new Promise((resolve) => {
        finishSave = resolve;
    });
    const writes = [];
    window.electron.workspaceGit = {
        onChanged: () => () => {},
        request: async ({ action, name }) => {
            if (action === 'connect' || action === 'snapshot')
                return { ok: true, value: { name: 'repo', files: [] } };
            if (action === 'status') return { ok: true, value: { repository: false, files: [] } };
            if (action === 'save') {
                writes.push(name);
                return pendingSave;
            }
            if (action === 'cancel') finishSave({ ok: true, cancelled: true });
            return { ok: true };
        },
    };
    render(<SourceControl />);
    fireEvent.click(screen.getByText('Connect source folder…'));
    await screen.findByText('Folder has no Git repository');
    fireEvent.click(screen.getByRole('button', { name: 'Save all' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    await screen.findByText(/Saved 0 of 2.*1 skipped after cancellation/);
    expect(writes).toEqual(['first.ts']);
    fireEvent.click(screen.getByRole('button', { name: 'Unsaved files' }));
    expect(screen.getByRole('button', { name: 'Save second.ts' })).toBeEnabled();
});

test('Save all skips a buffer removed while the previous file was saving', async () => {
    localStorage.setItem('ui.git.panel.open', 'true');
    virtualFS.files = { '/first.ts': { content: 'one' }, '/second.ts': { content: 'two' } };
    virtualFS.getFileContent = (path) => virtualFS.files[path]?.content;
    const writes = [];
    const files = [];
    window.electron.workspaceGit = {
        onChanged: () => () => {},
        request: async ({ action, name, content }) => {
            if (action === 'connect' || action === 'snapshot')
                return { ok: true, value: { name: 'plugin', files } };
            if (action === 'status') return { ok: true, value: { repository: false, files: [] } };
            if (action === 'save') {
                writes.push(name);
                files.push({ name, content });
                delete virtualFS.files['/second.ts'];
            }
            return { ok: true };
        },
    };
    render(<SourceControl />);
    fireEvent.click(screen.getByText('Connect source folder…'));
    await screen.findByText('Folder has no Git repository');
    fireEvent.click(screen.getByRole('button', { name: 'Save all' }));
    await screen.findByText(/Saved 1 of 2.*second.ts.*editor file changed/);
    expect(writes).toEqual(['first.ts']);
});
