jest.mock('electron', () => ({
    contextBridge: {exposeInMainWorld: jest.fn()},
    ipcRenderer: {on: jest.fn(), removeListener: jest.fn(), invoke: jest.fn()}
}));
import {contextBridge, ipcRenderer} from 'electron';
import {AiCodingAgentChannels} from '../../src/ipc/channels';
import '../../src/preload';

test('the coding assistant receives a theme value only and removes only its own listener', async () => {
    const bridge = contextBridge.exposeInMainWorld.mock.calls.find(([name]) => name === 'electron')[1];
    const {getNativeTheme, onNativeThemeChanged} = bridge.aiCodingAgent;
    ipcRenderer.invoke.mockResolvedValueOnce('light');
    await expect(getNativeTheme()).resolves.toBe('light');
    expect(ipcRenderer.invoke).toHaveBeenCalledWith(AiCodingAgentChannels.GET_NATIVE_THEME);
    const callback = jest.fn();
    const dispose = onNativeThemeChanged(callback);
    const [channel, listener] = ipcRenderer.on.mock.calls.find(([name]) => name === AiCodingAgentChannels.NATIVE_THEME_CHANGED);
    listener({sender: {}}, 'dark', 'extra');
    listener({}, 'system');
    listener({}, {theme: 'dark'});
    listener({}, 'light');
    expect(callback.mock.calls).toEqual([['dark'], ['light']]);
    dispose();
    expect(ipcRenderer.removeListener).toHaveBeenCalledWith(channel, listener);
});
