import React, {useState} from 'react';
import {act, fireEvent, render, screen, within, waitFor} from '@testing-library/react';
import {Dialog} from '@blueprintjs/core';
import AiAssistantWindow from '../../../src/components/editor/AiAssistantWindow';
import {captureAssistantScroll} from '../../../src/components/editor/utils/assistantScroll';
let popup;
function Panel({eventDocument}) {
    const [draft, setDraft] = useState('Keep my draft');
    const [review, setReview] = useState(false);
    return <div><input aria-label="Draft" value={draft} onChange={event => setDraft(event.target.value)}/>
        <button onClick={() => setReview(true)}>Review guide</button>
        <span>{eventDocument === document ? 'Docked' : 'Detached'}</span>
        <Dialog isOpen={review} title="Guide approval" onClose={() => setReview(false)}>Approve this guide</Dialog></div>;
}
beforeEach(() => {
    window.electron.system.focusEditorWindow = jest.fn().mockResolvedValue({success: true});
    window.electron.system.focusAssistantWindow = jest.fn().mockResolvedValue({success: true});
    const doc = document.implementation.createHTMLDocument('Assistant');
    Object.defineProperty(doc, 'defaultView', {value: window});
    const handlers = {};
    popup = {document: doc, closed: false, focus: jest.fn(),
        addEventListener: jest.fn((name, handler) => {handlers[name] = handler;}),
        removeEventListener: jest.fn(name => {delete handlers[name];}),
        close: jest.fn(() => {popup.closed = true; handlers.beforeunload?.();}),
        nativeClose: () => {handlers.beforeunload?.(); popup.closed = true;}};
    jest.spyOn(window, 'open').mockReturnValue(popup);
    jest.spyOn(window, 'focus').mockImplementation(() => {});
});
test('Show assistant window uses the native focus bridge without opening a new popup', async () => {
    render(layout(true));
    fireEvent.click(screen.getByRole('button', {name: 'Open assistant window'}));
    fireEvent.click(screen.getByRole('button', {name: 'Show assistant window'}));
    await waitFor(() => expect(window.electron.system.focusAssistantWindow).toHaveBeenCalledTimes(1));
    expect(window.open).toHaveBeenCalledTimes(1);
});
test('Show IDE uses the native focus bridge and reports failure in the companion', async () => {
    render(layout(true));
    fireEvent.click(screen.getByRole('button', {name: 'Open assistant window'}));
    const floating = within(popup.document.body);
    fireEvent.click(floating.getByRole('button', {name: 'Show IDE'}));
    await waitFor(() => expect(window.electron.system.focusEditorWindow).toHaveBeenCalledTimes(1));
    window.electron.system.focusEditorWindow.mockResolvedValueOnce({success: false, error: 'The IDE window is no longer available.'});
    fireEvent.click(floating.getByRole('button', {name: 'Show IDE'}));
    expect(await floating.findByText('The IDE window is no longer available.')).toBeVisible();
});
afterEach(() => {jest.restoreAllMocks();});
const layout = visible => <AiAssistantWindow visible={visible}>{props => <Panel {...props}/>}</AiAssistantWindow>;
describe('assistant appearance', () => {
    const key = 'fdo.aiCodingAgent.appearance';
    const label = 'AI Coding Assistant appearance';
    const oldBridge = window.electron.aiCodingAgent;
    afterEach(() => {
        window.electron.aiCodingAgent = oldBridge;
        window.localStorage.removeItem(key);
    });

    test('native changes beat late snapshots and follow the mounted assistant across documents', async () => {
        let resolveSnapshot, notify;
        const unsubscribe = jest.fn();
        const bridge = {
            getNativeTheme: () => new Promise(resolve => {resolveSnapshot = resolve;}),
            onNativeThemeChanged: jest.fn(callback => {notify = callback; return unsubscribe;})
        };
        window.electron.aiCodingAgent = bridge;
        const editorDark = document.body.classList.contains('bp6-dark');
        const {unmount} = render(layout(true));
        const input = screen.getByLabelText('Draft');
        const surface = input.closest('[data-bp-color-scheme]');
        expect(screen.getByLabelText(label)).toHaveValue('system');
        act(() => notify('dark'));
        await act(async () => resolveSnapshot('light'));
        expect(surface.dataset.bpColorScheme).toBe('dark');
        fireEvent.change(screen.getByLabelText(label), {target: {value: 'light'}});
        expect(surface.dataset.bpColorScheme).toBe('light');
        fireEvent.click(screen.getByRole('button', {name: 'Open assistant window'}));
        const floating = within(popup.document.body);
        const selector = floating.getByLabelText(label);
        expect(selector).toHaveValue('light');
        act(() => {notify('light'); notify('dark');});
        expect(surface.dataset.bpColorScheme).toBe('light');
        fireEvent.change(selector, {target: {value: 'system'}});
        expect(surface.dataset.bpColorScheme).toBe('dark');
        expect(popup.document.body).toHaveClass('bp6-dark');
        fireEvent.click(floating.getByRole('button', {name: 'Review guide'}));
        const dialog = await floating.findByRole('dialog');
        act(() => notify('light'));
        expect(dialog.closest('[data-bp-color-scheme]').dataset.bpColorScheme).toBe('light');
        expect(popup.document.body).not.toHaveClass('bp6-dark');
        act(() => popup.nativeClose());
        expect(screen.getByLabelText('Draft')).toBe(input);
        expect(document.body.classList.contains('bp6-dark')).toBe(editorDark);
        expect(document.body).not.toHaveAttribute('data-bp-color-scheme');
        expect(bridge.onNativeThemeChanged).toHaveBeenCalledTimes(1);
        unmount();
        expect(unsubscribe).toHaveBeenCalledTimes(1);
    });

    test('invalid values fall back to System and explicit preferences survive remount', async () => {
        window.localStorage.setItem(key, 'unexpected');
        window.electron.aiCodingAgent = {getNativeTheme: jest.fn().mockRejectedValue(new Error('unavailable'))};
        const mount = render(layout(true));
        expect(screen.getByLabelText(label)).toHaveValue('system');
        fireEvent.change(screen.getByLabelText(label), {target: {value: 'dark'}});
        mount.unmount();
        render(layout(true));
        expect(screen.getByLabelText(label)).toHaveValue('dark');
        expect(screen.getByLabelText('Draft').closest('[data-bp-color-scheme]').dataset.bpColorScheme).toBe('dark');
    });

    test('preferences sync across editors without overriding the native signal', async () => {
        window.electron.aiCodingAgent = {getNativeTheme: jest.fn().mockResolvedValue('dark')};
        render(layout(true));
        const surface = screen.getByLabelText('Draft').closest('[data-bp-color-scheme]');
        await waitFor(() => expect(surface.dataset.bpColorScheme).toBe('dark'));
        act(() => window.dispatchEvent(new StorageEvent('storage', {key, newValue: 'light'})));
        expect(surface.dataset.bpColorScheme).toBe('light');
        act(() => window.dispatchEvent(new StorageEvent('storage', {key, newValue: 'system'})));
        expect(surface.dataset.bpColorScheme).toBe('dark');
        expect(window.electron.aiCodingAgent.getNativeTheme).toHaveBeenCalledTimes(1);
    });
});
test('the floating assistant retains its mounted draft and routes dialogs into its own document', async () => {
    const {rerender} = render(layout(true));
    const input = screen.getByLabelText('Draft');
    fireEvent.change(input, {target: {value: 'Current request'}});
    fireEvent.click(screen.getByRole('button', {name: 'Open assistant window'}));
    expect(window.open).toHaveBeenCalledWith('about:blank', 'fdo-ai-assistant', expect.any(String));
    const floating = within(popup.document.body);
    expect(floating.getByLabelText('Draft')).toBe(input);
    expect(input).toHaveValue('Current request');
    fireEvent.click(floating.getByRole('button', {name: 'Review guide'}));
    expect(await floating.findByRole('dialog', {name: 'Guide approval'})).toHaveTextContent('Approve this guide');
    expect(screen.queryByRole('dialog', {name: 'Guide approval'})).toBeNull();
    rerender(layout(false));
    expect(floating.getByLabelText('Draft')).toBe(input);
    fireEvent.click(floating.getByRole('button', {name: 'Return to editor'}));
    expect(screen.getByLabelText('Draft', {selector: 'input'})).toBe(input);
    expect(input).toHaveValue('Current request');
    expect(await screen.findByRole('dialog', {name: 'Guide approval'})).toBeTruthy();
});
test('closing the native window redocks without losing the request draft', () => {
    render(layout(true));
    fireEvent.click(screen.getByRole('button', {name: 'Open assistant window'}));
    act(() => popup.nativeClose());
    expect(screen.getByLabelText('Draft')).toHaveValue('Keep my draft');
    expect(screen.getByRole('button', {name: 'Open assistant window'})).toBeTruthy();
});
test('clicking the editor notice redocks the same assistant', () => {
    const onReturnToTab = jest.fn();
    render(<AiAssistantWindow visible onReturnToTab={onReturnToTab}>{props => <Panel {...props}/>}</AiAssistantWindow>);
    const input = screen.getByLabelText('Draft');
    fireEvent.click(screen.getByRole('button', {name: 'Open assistant window'}));
    expect(screen.queryByRole('button', {name: 'Return to tab'})).toBeNull();
    fireEvent.click(screen.getByRole('button', {name: /Return the assistant to the editor/}));
    expect(screen.getByLabelText('Draft')).toBe(input);
    expect(popup.close).toHaveBeenCalledTimes(1);
    expect(onReturnToTab).toHaveBeenCalledTimes(1);
});
test('a blocked popup leaves the assistant usable in its original tab', () => {
    window.open.mockReturnValue(null);
    render(layout(true));
    fireEvent.click(screen.getByRole('button', {name: 'Open assistant window'}));
    expect(screen.getByText(/could not open/)).toBeVisible();
    expect(screen.getByLabelText('Draft')).toHaveValue('Keep my draft');
});
test('unmount closes the floating window and does not keep polling', () => {
    jest.useFakeTimers();
    const {unmount} = render(layout(true));
    fireEvent.click(screen.getByRole('button', {name: 'Open assistant window'}));
    unmount();
    expect(popup.close).toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
    jest.useRealTimers();
});

test.each([[0, 600, 400], [120, 480, 400], [102, 480, 400], [60, 480, 60]])(
    'docking a conversation at offset %i with height %i preserves the end or the reading position',
    (top, height, expected) => {
        const root = document.createElement('div');
        const thread = root.appendChild(document.createElement('div'));
        thread.dataset.assistantThread = '';
        Object.defineProperty(thread, 'scrollHeight', {value: 600});
        Object.defineProperty(thread, 'clientHeight', {value: height, configurable: true});
        thread.scrollTop = top;
        const restore = captureAssistantScroll(root);
        thread.scrollTop = 0;
        Object.defineProperty(thread, 'clientHeight', {value: 200});
        restore();
        expect(thread.scrollTop).toBe(expected);
    }
);

test('moving between documents restores scroll positions after Chromium removes the scroll boxes', () => {
    const {rerender} = render(layout(true));
    const input = screen.getByLabelText('Draft');
    const append = jest.spyOn(popup.document.body, 'appendChild');
    append.mockImplementation(function(node) {
        const result = Node.prototype.appendChild.call(this, node);
        if (node.contains(input)) input.scrollTop = input.scrollLeft = 0;
        return result;
    });
    input.scrollTop = 80;
    input.scrollLeft = 25;
    fireEvent.click(screen.getByRole('button', {name: 'Open assistant window'}));
    expect(input.scrollTop).toBe(80);
    expect(input.scrollLeft).toBe(25);
    input.scrollTop = 174;
    rerender(layout(false));
    act(() => popup.nativeClose());
    input.scrollTop = 0;
    rerender(layout(true));
    expect(input.scrollTop).toBe(174);
    append.mockRestore();
});

test('detaching and docking keeps the last workspace control focused across toolbar actions', () => {
    // createHTMLDocument has no browsing context and cannot receive focus.
    const frame = document.body.appendChild(document.createElement('iframe'));
    popup.document = frame.contentDocument;
    render(layout(true));
    const draft = screen.getByLabelText('Draft');
    draft.focus();
    const open = screen.getByRole('button',{name:'Open assistant window'});
    open.focus();
    fireEvent.click(open);
    expect(popup.document.activeElement).toBe(draft);
    const floating = within(popup.document.body);
    const action = floating.getByRole('button',{name:'Review guide'});
    action.focus();
    const dock = floating.getByRole('button',{name:'Return to editor'});
    dock.focus();
    fireEvent.click(dock);
    expect(document.activeElement).toBe(action);
    frame.remove();
});
