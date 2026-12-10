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
    fireEvent.click(screen.getByRole('button', { name: 'Source Control' }));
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
