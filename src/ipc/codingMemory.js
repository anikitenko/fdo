import {app, BrowserWindow, ipcMain} from 'electron';
import {createHash} from 'node:crypto';
import {AiCodingAgentChannels} from './channels';
import {editorSender} from './workspaceGit';
import {draftMemoryScope, openCodingMemory} from '../utils/persistence/codingMemory';
import {checkPublishingWorkspace} from '../utils/plugins/publishing/publishingWorkspace';
import {createInstalledSdkValidator} from '../utils/sdk/installedSdkValidation';

const owners = new WeakMap();

// Bind once at window creation. The renderer cannot select a plugin by
// supplying a different name, navigating its hash or passing a workspace ID.
export function bindCodingMemory(win, url, plugin, fresh = false) {
    const id = plugin ? plugin.id : win.__fdoPluginId;
    if (!id || typeof id !== 'string' || (plugin && !plugin.home)) return;
    const hash = parts => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
    const generation = plugin
        ? plugin.editorWorkspaceId || hash(['installed', id, plugin.home])
        : draftMemoryScope(hash(['sandbox', id]), fresh);
    const scope = Promise.resolve(generation).then(key => key && hash(['editor', id, key]));
    owners.set(win, {id, generation, scope, url: new URL(url).href});
}

// Only a bound editor can carry its opaque workspace ID into a host registration.
// Never take this ID from the submitted manifest, metadata or renderer payload.
export async function editorWorkspaceId(event, name) {
    if (!event.senderFrame || event.senderFrame !== event.sender?.mainFrame) return;
    const win = BrowserWindow.fromWebContents(event.sender);
    const owner = owners.get(win);
    if (owner && owner.id === name && win.webContents === event.sender && owner.url === event.senderFrame.url) {
        return owner.generation;
    }
}

export function registerCodingMemory(entry, directory) {
    const memory = openCodingMemory(directory, {
        publish: checkPublishingWorkspace,
        host: () => app.getVersion(),
        sdk: files => {
            try { return createInstalledSdkValidator(files).capabilities.fingerprint; }
            catch { return null; }
        },
    });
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
        if (result.changed || (command?.op !== 'read' && result.token && result.token !== command?.token)) {
            // Invalidate other open views without broadcasting IDs, notes or evidence.
            for (const other of BrowserWindow.getAllWindows()) {
                const peer = owners.get(other);
                if ((other === win && !result.changed) || !peer || await peer.scope !== scope || other.isDestroyed()) continue;
                if (other.webContents.getURL() === peer.url) other.webContents.send(AiCodingAgentChannels.MEMORY_CHANGED);
            }
        }
        return allowed() ? result : denied;
    });
}
