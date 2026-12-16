import {BrowserWindow, ipcMain} from 'electron';
import {createHash} from 'node:crypto';
import {AiCodingAgentChannels} from './channels';
import {editorSender} from './workspaceGit';
import {draftMemoryScope, openCodingMemory} from '../utils/persistence/codingMemory';

const owners = new WeakMap();

// Bind once at window creation. The renderer cannot select a plugin by
// supplying a different name, navigating its hash or passing a workspace ID.
export function bindCodingMemory(win, url, plugin, fresh = false) {
    const identity = plugin ? ['installed', plugin.id, plugin.home] : ['sandbox', win.__fdoPluginId];
    if (identity.some(value => !value || typeof value !== 'string')) return;
    const scope = createHash('sha256').update(JSON.stringify(identity)).digest('hex');
    owners.set(win, {scope: plugin ? scope : draftMemoryScope(scope, fresh), url: new URL(url).href});
}

export function registerCodingMemory(entry, directory) {
    const memory = openCodingMemory(directory);
    ipcMain.handle(AiCodingAgentChannels.MEMORY, async (event, command) => {
        const win = BrowserWindow.fromWebContents(event.sender);
        const owner = owners.get(win);
        const allowed = () => owner && !win.isDestroyed() && editorSender(event, win, entry)
            && event.senderFrame.url === owner.url;
        const denied = {error: 'Open this workspace in its desktop editor to manage memory.'};
        if (!allowed()) return denied;
        const scope = await owner.scope;
        if (!scope) return {error: 'Local memory is unavailable. Reopen the editor to retry.'};
        if (!allowed()) return denied;
        const result = await memory(scope, command);
        if (command?.op !== 'read' && result.token && result.token !== command?.token) {
            // Invalidate other open views without broadcasting IDs, notes or evidence.
            for (const other of BrowserWindow.getAllWindows()) {
                const peer = owners.get(other);
                if (other === win || !peer || await peer.scope !== scope || other.isDestroyed()) continue;
                if (other.webContents.getURL() === peer.url) other.webContents.send(AiCodingAgentChannels.MEMORY_CHANGED);
            }
        }
        return allowed() ? result : denied;
    });
}
