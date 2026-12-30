import {BrowserWindow, ipcMain} from 'electron';
import {AiCodingAgentChannels} from './channels';
import {editorSender} from './workspaceGit';
import {assistantCompanionWindow} from '../utils/desktop/assistantWindowPolicy';
import {pluginIssueEditorIdentity, pluginIssueStoreKeyParts} from '../utils/persistence/pluginIssueContract';
import {
    PLUGIN_ISSUE_EVIDENCE_ERROR,
    isPluginIssueEvidenceRelativePath,
    pluginIssueEvidenceCommandSchema,
} from '../utils/persistence/pluginIssueEvidenceContract';
import {openPluginIssueEvidenceStore} from '../utils/persistence/pluginIssueEvidenceStore';
import {resolvePluginIssueDraftGeneration} from '../utils/persistence/pluginIssueDraftGeneration';

const owners = new WeakMap();
const stores = new Map();
const FORBIDDEN_AUTHORITY_KEYS = Object.freeze([
    'pluginId', 'plugin', 'storeKey', 'scope', 'home', 'directory',
    'path', 'absolutePath', 'filePath', 'userData', 'workspaceId', 'editorWorkspaceId',
]);

let editorEntry;
let userDataRoot;
let registered = false;

const fail = (code, error, extra = {}) => ({ok: false, code, error, ...extra});
const denied = () => fail(PLUGIN_ISSUE_EVIDENCE_ERROR.DENIED,
    'Open this plugin in its desktop editor to manage evidence.');

function storeKeyFor(plugin) {
    return pluginIssueStoreKeyParts({
        pluginId: plugin?.id,
        editorWorkspaceId: plugin?.editorWorkspaceId,
        home: plugin?.home,
    });
}

function cacheKey(storeKey) {
    return JSON.stringify(storeKey);
}

export function bindPluginIssueEvidence(win, url, plugin, draftName, draftGeneration) {
    const generation = draftGeneration || (!(plugin?.id && plugin.home)
        ? resolvePluginIssueDraftGeneration(userDataRoot, draftName || plugin?.id, false)
        : undefined);
    const identity = pluginIssueEditorIdentity(plugin, draftName, generation);
    if (!win || !identity?.id || !identity.home) return;
    const storeKey = storeKeyFor(identity);
    if (!storeKey) return;
    owners.set(win, {
        pluginId: identity.id,
        home: identity.home,
        editorWorkspaceId: identity.editorWorkspaceId,
        storeKey,
        url: new URL(url).href,
    });
}

function allowedSender(event, win, owner) {
    return !!owner && !!win && !win.isDestroyed()
        && editorSender(event, win, editorEntry)
        && event.senderFrame?.url === owner.url;
}

function hasForgedAuthority(command) {
    if (!command || typeof command !== 'object' || Array.isArray(command)) return false;
    return FORBIDDEN_AUTHORITY_KEYS.some(key => Object.hasOwn(command, key));
}

function invalidPaths(command) {
    if (command?.relativePath && !isPluginIssueEvidenceRelativePath(command.relativePath)) return true;
    return false;
}

function storeFor(owner) {
    const key = cacheKey(owner.storeKey);
    if (!stores.has(key)) {
        stores.set(key, openPluginIssueEvidenceStore({
            pluginId: owner.pluginId,
            editorWorkspaceId: owner.editorWorkspaceId,
            home: owner.home,
        }, {userDataRoot, pluginHome: owner.home, pluginId: owner.pluginId}));
    }
    return stores.get(key);
}

// A memory lookup can see availability and revision only, never the blob.
export function boundEvidenceRevision(win, id) {
    const owner = owners.get(win);
    if (!owner || win.isDestroyed() || win.webContents.getURL() !== owner.url) return;
    const item = storeFor(owner).inspect(id);
    if (item.ok && item.evidence.status === 'available' && item.preview) {
        return [item.evidence.contentHash, item.evidence.revision];
    }
}

function notifyWindow(win, payload, seen) {
    if (!win || win.isDestroyed() || seen.has(win)) return;
    seen.add(win);
    win.webContents.send(AiCodingAgentChannels.PLUGIN_ISSUE_EVIDENCE_CHANGED, payload);
}

function notifyBoundWindows(storeKey, revision) {
    const payload = Number.isInteger(revision) ? {revision} : undefined;
    const seen = new Set();
    const key = cacheKey(storeKey);
    for (const win of BrowserWindow.getAllWindows()) {
        const peer = owners.get(win);
        if (!peer || cacheKey(peer.storeKey) !== key || win.isDestroyed()) continue;
        if (win.webContents.getURL() !== peer.url) continue;
        // Host only. Retire in-flight memory inspections of this bound store.
        win.emit?.('fdo-memory-evidence-changed');
        notifyWindow(win, payload, seen);
        notifyWindow(assistantCompanionWindow(win), payload, seen);
    }
}

export function registerPluginIssueEvidence(entry, directory) {
    editorEntry = entry;
    if (userDataRoot !== directory) stores.clear();
    userDataRoot = directory;
    if (registered) return;
    registered = true;
    ipcMain.handle(AiCodingAgentChannels.PLUGIN_ISSUE_EVIDENCE, async (event, command) => {
        const win = BrowserWindow.fromWebContents(event.sender);
        const owner = owners.get(win);
        if (!allowedSender(event, win, owner)) return denied();
        if (hasForgedAuthority(command)) return denied();

        const parsed = pluginIssueEvidenceCommandSchema.safeParse(command);
        if (!parsed.success) return fail(PLUGIN_ISSUE_EVIDENCE_ERROR.INVALID, 'Invalid plugin issue evidence command.');
        const data = parsed.data;
        if (invalidPaths(data)) {
            return fail(PLUGIN_ISSUE_EVIDENCE_ERROR.DENIED, 'Evidence paths must stay inside the bound plugin workspace.');
        }
        if (!allowedSender(event, win, owner)) return denied();

        try {
            const store = storeFor(owner);
            const mutating = !['list', 'get', 'inspect', 'sharePreview'].includes(data.op);
            const result = store.apply(data);
            if (!allowedSender(event, win, owner)) return denied();
            if (result?.ok === false) {
                return fail(result.code || PLUGIN_ISSUE_EVIDENCE_ERROR.IO_FAILED,
                    result.error || 'Plugin issue evidence could not be saved.',
                    result.current ? {current: result.current} : {});
            }
            // Inspecting or previewing evidence never starts a provider request.
            if (mutating && !result?.replayed) {
                notifyBoundWindows(owner.storeKey, result.revision);
            }
            return result;
        } catch {
            return fail(PLUGIN_ISSUE_EVIDENCE_ERROR.IO_FAILED,
                'Plugin issue evidence could not be saved. The editable report is unchanged.');
        }
    });
}
