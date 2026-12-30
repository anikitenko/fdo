import {BrowserWindow, ipcMain} from 'electron';
import {createHash} from 'node:crypto';
import {AiCodingAgentChannels} from './channels';
import {editorSender} from './workspaceGit';
import {assistantCompanionWindow} from '../utils/desktop/assistantWindowPolicy';
import {
    PLUGIN_ISSUE_ERROR,
    isPluginIssueGetTarget,
    isPluginIssueRelativePath,
    pluginIssueCommandSchema,
    pluginIssueEditorIdentity,
    pluginIssueStoreKeyParts,
} from '../utils/persistence/pluginIssueContract';
import {openPluginIssueStore} from '../utils/persistence/pluginIssueStore';
import {resolvePluginIssueDraftGeneration} from '../utils/persistence/pluginIssueDraftGeneration';

const owners = new WeakMap();
const stores = new Map();
const FORBIDDEN_AUTHORITY_KEYS = Object.freeze([
    'pluginId', 'plugin', 'storeKey', 'scope', 'home', 'directory',
    'path', 'userData', 'workspaceId', 'editorWorkspaceId',
]);

let editorEntry;
let userDataRoot;
let registered = false;

const fail = (code, error, extra = {}) => ({ok: false, code, error, ...extra});
const denied = () => fail(PLUGIN_ISSUE_ERROR.DENIED,
    'Open this plugin in its desktop editor to manage issues.');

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

// Bind once at editor creation. The renderer cannot select a plugin, store
// path or workspace by putting those values in an IPC payload.
export function bindPluginIssues(win, url, plugin, draftName, draftGeneration) {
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

// The detached assistant is an editor-owned portal. Both surfaces invoke
// IPC through the same bound main frame. Never select an owner by payload.
export function boundGatewayWorkspace(event, workspaceId, scaffold = false) {
    const win = BrowserWindow.fromWebContents(event.sender);
    const owner = owners.get(win);
    if (!allowedSender(event, win, owner) || typeof workspaceId !== 'string' ||
        (scaffold ? !/^sandbox_[a-z0-9-]+$/.test(workspaceId) : workspaceId !== 'sandbox_' + owner.pluginId)) {
        throw new Error('Open this workspace in its desktop editor to manage saved work.');
    }
    // New-plugin previews live under the initiating editor, never under
    // the target editor's generation, even when the target name matches.
    const key = scaffold && workspaceId !== 'sandbox_' + owner.pluginId ? [...owner.storeKey, 'scaffold', workspaceId] : owner.storeKey;
    return {
        generation: createHash('sha256').update(JSON.stringify(key)).digest('hex'),
        ownsAttempt: id => storeFor(owner).list().issues?.some(issue =>
            issue.attempts.some(attempt => attempt.id === id && attempt.taskLink === 'linked')),
    };
}

function hasForgedAuthority(command) {
    if (!command || typeof command !== 'object' || Array.isArray(command)) return false;
    return FORBIDDEN_AUTHORITY_KEYS.some(key => Object.hasOwn(command, key));
}

function invalidPaths(command) {
    return Array.isArray(command?.relativePaths)
        && command.relativePaths.some(path => !isPluginIssueRelativePath(path));
}

function storeFor(owner) {
    const key = cacheKey(owner.storeKey);
    if (!stores.has(key)) {
        stores.set(key, openPluginIssueStore({
            pluginId: owner.pluginId,
            editorWorkspaceId: owner.editorWorkspaceId,
            home: owner.home,
        }, {userDataRoot}));
    }
    return stores.get(key);
}

// Internal only. Resolve the same host-owned store as the calling editor.
export function boundPluginIssues(win) {
    const owner = owners.get(win);
    if (owner && !win.isDestroyed() && win.webContents.getURL() === owner.url) return storeFor(owner).list();
}

function committedRevision(result) {
    if (Number.isInteger(result?.issue?.revision)) return result.issue.revision;
    if (Number.isInteger(result?.revision)) return result.revision;
    return undefined;
}

function notifyWindow(win, payload, seen) {
    if (!win || win.isDestroyed() || seen.has(win)) return;
    seen.add(win);
    win.webContents.send(AiCodingAgentChannels.PLUGIN_ISSUES_CHANGED, payload);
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
        // The detached assistant is a companion of the bound editor. Coding
        // memory still authorizes only the editor frame; notify the companion
        // so both surfaces can refresh the same plugin store.
        notifyWindow(assistantCompanionWindow(win), payload, seen);
    }
}

function readStore(store, command) {
    if (command.op === 'list') return store.list();
    return store.get(command.id ? {id: command.id} : {number: command.number});
}

export function registerPluginIssues(entry, directory) {
    editorEntry = entry;
    if (userDataRoot !== directory) stores.clear();
    userDataRoot = directory;
    if (registered) return;
    registered = true;
    ipcMain.handle(AiCodingAgentChannels.PLUGIN_ISSUES, async (event, command) => {
        const win = BrowserWindow.fromWebContents(event.sender);
        const owner = owners.get(win);
        if (!allowedSender(event, win, owner)) return denied();
        if (hasForgedAuthority(command)) return denied();

        const parsed = pluginIssueCommandSchema.safeParse(command);
        if (!parsed.success) return fail(PLUGIN_ISSUE_ERROR.INVALID, 'Invalid plugin issue command.');
        const data = parsed.data;
        if (data.op === 'get' && !isPluginIssueGetTarget(data)) {
            return fail(PLUGIN_ISSUE_ERROR.INVALID, 'Identify one issue by id or number.');
        }
        if (invalidPaths(data)) {
            return fail(PLUGIN_ISSUE_ERROR.DENIED, 'Issue paths must stay inside the bound plugin workspace.');
        }
        if (!allowedSender(event, win, owner)) return denied();

        try {
            const store = storeFor(owner);
            const mutating = data.op !== 'list' && data.op !== 'get';
            const result = mutating ? store.apply(data) : readStore(store, data);
            if (!allowedSender(event, win, owner)) return denied();
            if (result?.ok === false) {
                return fail(result.code || PLUGIN_ISSUE_ERROR.IO_FAILED,
                    result.error || 'Plugin issues could not be saved.',
                    result.current ? {current: result.current} : {});
            }
            // Listing or restoring issues never starts or replays a provider request.
            if (mutating && !result?.replayed) {
                notifyBoundWindows(owner.storeKey, committedRevision(result));
            }
            return result;
        } catch {
            return fail(PLUGIN_ISSUE_ERROR.IO_FAILED, 'Plugin issues could not be saved.');
        }
    });
}
