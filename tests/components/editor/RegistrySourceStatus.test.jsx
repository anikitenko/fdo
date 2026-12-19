import React from 'react';
import {render, screen, act, fireEvent} from '@testing-library/react';
import RegistrySourceStatus from '../../../src/components/editor/RegistrySourceStatus';
import virtualFS from '../../../src/components/editor/utils/VirtualFS';

jest.mock('../../../src/components/editor/utils/VirtualFS', () => ({
    notifications: {subscribe: jest.fn(), addToQueue: jest.fn()},
    getLatestContent: jest.fn(), revealPath: jest.fn(), setTreeObjectItemBool: jest.fn(),
    getTreeObjectItemById: () => ({id: '/view.ts'}),
}));

test('external edits invalidate results, ignore old replies and expose current diagnostics', async () => {
    jest.useFakeTimers();
    const listeners = {};
    virtualFS.notifications.subscribe.mockImplementation((name, handler) => {
        listeners[name] = handler;
        return () => delete listeners[name];
    });
    virtualFS.getLatestContent.mockReturnValue({'/view.ts': 'export {}'});
    let resolveOld;
    const error = 'DANGEROUS_RUNTIME_API: view.ts:3:5: Reference to window is forbidden.';
    window.electron.plugin.checkPublishing = jest.fn()
        .mockImplementationOnce(() => new Promise(resolve => {resolveOld = resolve;}))
        .mockResolvedValueOnce({valid: false, errors: [error]})
        .mockResolvedValue({valid: true, errors: []});
    const mounted = render(<RegistrySourceStatus/>);
    try {
        await act(async () => {jest.advanceTimersByTime(650);});
        virtualFS.getLatestContent.mockReturnValue({'/view.ts': 'window;'});
        act(() => {listeners.fileContentChanged(); listeners.fileContentChanged();});
        await act(async () => {jest.advanceTimersByTime(650);});
        await act(async () => resolveOld({valid: true, errors: []}));
        expect(window.electron.plugin.checkPublishing).toHaveBeenCalledTimes(2);
        expect(window.electron.plugin.checkPublishing).toHaveBeenLastCalledWith([{path: '/view.ts', content: 'window;'}]);
        const failed = screen.getByRole('button', {name: 'Registry publishing check failed'});
        expect(failed).toHaveTextContent('1');
        expect(failed).toHaveAttribute('aria-description', '1 issue');
        fireEvent.click(failed);
        expect(screen.getByText(error)).toBeInTheDocument();
        fireEvent.click(screen.getByLabelText('Go to /view.ts line 3'));
        expect(virtualFS.notifications.addToQueue).toHaveBeenCalledWith('revealLocation', expect.objectContaining({id: '/view.ts'}));
        act(() => listeners.snapshotSwitched());
        expect(screen.getByLabelText('Checking registry source…')).toBeInTheDocument();
        await act(async () => {jest.advanceTimersByTime(650);});
        expect(screen.getByLabelText('Registry source check passed')).toBeInTheDocument();
    } finally {
        mounted.unmount();
        jest.useRealTimers();
    }
    expect(listeners).toEqual({});
});
