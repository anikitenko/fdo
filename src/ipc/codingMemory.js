import {app, BrowserWindow, ipcMain} from 'electron';
import {createHash} from 'node:crypto';
import {AiCodingAgentChannels} from './channels';
import {editorSender} from './workspaceGit';
import {draftMemoryScope, openCodingMemory} from '../utils/persistence/codingMemory';
import {checkPublishingWorkspace} from '../utils/plugins/publishing/publishingWorkspace';
import {proposeGuidance} from '../utils/ai/gateway/guidanceProposals';
import {selectedCodexSkills} from '../utils/ai/codex/codexSkills';
import {createInstalledSdkValidator} from '../utils/sdk/installedSdkValidation';

const owners = new WeakMap();
let memory, editorEntry;

// Resolve the same frame-bound scope for the gateway and the memory panel.
// A renderer-supplied workspace name is never a read capability.
export function editorContextAccess(event) {
    if (!memory || !event.senderFrame) return;
    const win = BrowserWindow.fromWebContents(event.sender);
    const owner = owners.get(win);
    const version = owner?.version;
    const current = () => !!owner && !win.isDestroyed() && owner.version === version
        && editorSender(event, win, editorEntry) && event.senderFrame.url === owner.url;
    if (!current()) return;
    return {owner, current, async read() {
        const scope = await owner.scope;
        if (!scope || !current()) return;
        const state = await memory(scope, {op: 'read'});
        if (current()) return state;
    }};
}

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
    owners.set(win, {id, generation, scope, version: 0, url: new URL(url).href});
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
    editorEntry = entry;
    const services = {
        validator: createInstalledSdkValidator,
        publish: checkPublishingWorkspace,
        host: () => app.getVersion(),
        skills: assistantId => {
            try {
                const {settings} = require('../utils/persistence/store');
                return selectedCodexSkills(settings.get('ai.codexSkills', []), assistantId);
            } catch { return null; }
        },
        sdk: files => {
            try { return createInstalledSdkValidator(files).capabilities.fingerprint; }
            catch { return null; }
        },
    };
    memory = openCodingMemory(directory, services);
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
        if (command?.op === 'sourceChanged') {
            owner.version++;
            return {};
        }
        if (command?.op === 'guidance') {
            const access = editorContextAccess(event);
            const state = await access?.read();
            if (!state || !access.current()) return denied;
            try {
                return {proposal: proposeGuidance(command, state, services)};
            } catch (error) {
                return {error: error.name === 'GuidanceError' ? error.message :
                    'Cannot verify the current workspace, SDK or guidance. No changes were made.'};
            }
        }
        const result = await memory(scope, command);
        if (result.changed || (command?.op !== 'read' && result.token && result.token !== command?.token)) {
            // Invalidate other open views without broadcasting IDs, notes or evidence.
            for (const other of BrowserWindow.getAllWindows()) {
                const peer = owners.get(other);
                if (!peer || await peer.scope !== scope || other.isDestroyed()) continue;
                peer.version++;
                if (other === win && !result.changed) continue;
                if (other.webContents.getURL() === peer.url) other.webContents.send(AiCodingAgentChannels.MEMORY_CHANGED);
            }
        }
        return allowed() ? result : denied;
    });
}
