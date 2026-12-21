// Host-owned plugin issue store. Records live under userData/plugin-issues and
// never enter plugin source, Git, or published artifacts. Restore never starts
// a provider request and never grants write or approval authority.

import {queueCommand, queueConflict, recordQueueChange, restoreQueue} from './pluginIssueQueueStore.js';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {writeAtomicJson} from './atomicJsonFile.js';
import {
    PLUGIN_ISSUE_DEFAULTS,
    PLUGIN_ISSUE_ERROR,
    PLUGIN_ISSUE_STORE_DIRNAME,
    canTransitionPluginIssue,
    isPluginIssueApprovalTransition,
    isPluginIssueGetTarget,
    isPluginIssueRelativePath,
    normalizePluginIssueOptionalText,
    pluginIssueCommandSchema,
    pluginIssueLegacyHomeStoreKey,
    pluginIssueStoreKeyParts,
} from './pluginIssueContract.js';
import {loadPluginIssueEnvelope} from './pluginIssueMigration.js';
import {
    checksumPluginIssueEnvelope,
    hashPluginIssueStoreKey,
    parsePluginIssueStoreKey,
    validatePluginIssueRecord,
} from './pluginIssueSchema.js';

const fail = (code, error, extra = {}) => ({ok: false, code, error, ...extra});

export function resolvePluginIssueUserDataRoot(explicitRoot) {
    if (typeof explicitRoot === 'string' && explicitRoot.trim()) return explicitRoot;
    if (process.env.FDO_E2E_USER_DATA_DIR) return process.env.FDO_E2E_USER_DATA_DIR;
    try {
        const electron = require('electron');
        const userData = electron?.app?.getPath?.('userData');
        if (userData) return userData;
    } catch {
        // Fall through to the isolated-root error below.
    }
    throw new Error('Plugin issue storage needs FDO_E2E_USER_DATA_DIR, an explicit root, or Electron userData.');
}

export function resolvePluginIssueStoreKey(storeKey) {
    if (Array.isArray(storeKey)) return parsePluginIssueStoreKey(storeKey);
    if (storeKey && typeof storeKey === 'object') return pluginIssueStoreKeyParts(storeKey);
    return null;
}

export function pluginIssueStoreDirectory(userDataRoot, storeKey) {
    return path.join(userDataRoot, PLUGIN_ISSUE_STORE_DIRNAME, hashPluginIssueStoreKey(storeKey));
}

function clone(value) {
    return JSON.parse(JSON.stringify(value));
}

function omitUndefined(record) {
    return Object.fromEntries(Object.entries(record).filter(([, value]) => value !== undefined));
}

function normalizePaths(paths) {
    if (paths === undefined) return [];
    if (!Array.isArray(paths) || paths.some(item => !isPluginIssueRelativePath(item))) return null;
    return paths.map(item => item.trim());
}

function nextActivity(issue, entry) {
    return [...issue.activity, {sequence: issue.activity.length + 1, ...entry}];
}

function commitIssue(issue, patch, activity) {
    const next = omitUndefined({
        ...issue,
        ...patch,
        revision: issue.revision + 1,
        updatedAt: activity.at,
        activity: nextActivity(issue, {...activity, revision: issue.revision + 1}),
    });
    return validatePluginIssueRecord(next);
}

function compactReceiptIssue(issue) {
    if (!issue || typeof issue !== 'object') return undefined;
    const {activity, ...fields} = issue;
    return fields;
}

function compactReceipts(envelope) {
    let changed = false;
    for (const [commandId, receipt] of Object.entries(envelope.receipts || {})) {
        if (!receipt?.issue?.activity) continue;
        envelope.receipts[commandId] = {
            op: receipt.op,
            issueId: receipt.issueId || receipt.issue.id,
            revision: receipt.revision || receipt.issue.revision,
            issue: compactReceiptIssue(receipt.issue),
        };
        changed = true;
    }
    return changed;
}

function replayIssue(envelope, receipt) {
    const issueId = receipt.issueId || receipt.issue?.id;
    const live = envelope.issues.find(issue => issue.id === issueId) || null;
    const revision = receipt.revision || receipt.issue?.revision;
    const fields = compactReceiptIssue(receipt.issue) || compactReceiptIssue(live);
    if (!fields) return null;
    const source = live?.activity || receipt.issue?.activity || [];
    const activity = Number.isInteger(revision)
        ? source.filter(row => row.revision <= revision)
        : source;
    return validatePluginIssueRecord({...fields, activity}) || (live ? clone(live) : null);
}

export function openPluginIssueStore(storeKey, options = {}) {
    const resolvedKey = resolvePluginIssueStoreKey(storeKey);
    const identity = storeKey && typeof storeKey === 'object' && !Array.isArray(storeKey) ? storeKey : null;
    if (!resolvedKey) {
        return {
            list: () => fail(PLUGIN_ISSUE_ERROR.INVALID, 'Open plugin issues with a host store key.'),
            get: () => fail(PLUGIN_ISSUE_ERROR.INVALID, 'Open plugin issues with a host store key.'),
            apply: () => fail(PLUGIN_ISSUE_ERROR.INVALID, 'Open plugin issues with a host store key.'),
        };
    }

    const now = typeof options.now === 'function' ? options.now : Date.now;
    const userDataRoot = resolvePluginIssueUserDataRoot(options.userDataRoot);
    const directory = pluginIssueStoreDirectory(userDataRoot, resolvedKey);
    const file = path.join(directory, 'store.json');
    const write = typeof options.writeAtomicJson === 'function' ? options.writeAtomicJson : writeAtomicJson;

    function readEnvelope() {
        return loadPluginIssueEnvelope(file, resolvedKey);
    }

    function persist(envelope) {
        try {
            fs.mkdirSync(directory, {recursive: true, mode: 0o700});
            write(file, {data: envelope, checksum: checksumPluginIssueEnvelope(envelope)});
            return {ok: true};
        } catch {
            return fail(PLUGIN_ISSUE_ERROR.IO_FAILED, 'The plugin issue could not be saved. Previous data was kept.');
        }
    }

    function migrateLegacyHomeStore() {
        if (fs.existsSync(file) || !identity) return {ok: true};
        const legacyKey = pluginIssueLegacyHomeStoreKey(identity);
        if (!legacyKey || JSON.stringify(legacyKey) === JSON.stringify(resolvedKey)) return {ok: true};
        const legacyFile = path.join(pluginIssueStoreDirectory(userDataRoot, legacyKey), 'store.json');
        if (!fs.existsSync(legacyFile)) return {ok: true};
        const loaded = loadPluginIssueEnvelope(legacyFile, legacyKey);
        if (!loaded.ok) return fail(PLUGIN_ISSUE_ERROR.IO_FAILED, loaded.error);
        const envelope = clone(loaded.envelope);
        envelope.storeKey = resolvedKey;
        compactReceipts(envelope);
        return persist(envelope);
    }

    function load() {
        const migratedHome = migrateLegacyHomeStore();
        if (!migratedHome.ok) return migratedHome;
        const loaded = readEnvelope();
        if (!loaded.ok) return fail(PLUGIN_ISSUE_ERROR.IO_FAILED, loaded.error);
        const envelope = loaded.envelope;
        const compacted = compactReceipts(envelope);
        const restored = restoreQueue(envelope.queue, options.session);
        if (loaded.migrated || compacted || restored) {
            const saved = persist(envelope);
            if (!saved.ok) return saved;
        }
        return {ok: true, envelope};
    }

    function findIssue(envelope, command) {
        if (command.id) return envelope.issues.find(issue => issue.id === command.id) || null;
        if (command.number) return envelope.issues.find(issue => issue.number === command.number) || null;
        return null;
    }

    function listing(envelope) {
        return {ok:true, issues:clone(envelope.issues).sort((a,b) => a.number - b.number),
            ...(envelope.queue && {queue:clone(envelope.queue)})};
    }

    function list() {
        const loaded = load();
        if (!loaded.ok) return loaded;
        return listing(loaded.envelope);
    }

    function get(target) {
        const command = typeof target === 'object' && target ? {op: 'get', ...target} : {op: 'get', id: target};
        return apply(command);
    }

    function replay(envelope, command) {
        if (!command.commandId) return null;
        const receipt = envelope.receipts[command.commandId];
        if (!receipt) return null;
        if (receipt.op !== command.op) {
            return fail(PLUGIN_ISSUE_ERROR.INVALID, 'That command id was already used for a different operation.');
        }
        const issue = replayIssue(envelope, receipt);
        if (!issue) return fail(PLUGIN_ISSUE_ERROR.NOT_FOUND, 'That plugin issue was not found.');
        return {ok: true, issue: clone(issue), replayed: true};
    }

    function remember(envelope, command, issue) {
        envelope.receipts[command.commandId] = {
            op: command.op,
            issueId: issue.id,
            revision: issue.revision,
            issue: compactReceiptIssue(issue),
        };
    }

    function applyCreate(envelope, command, actor, at) {
        const paths = normalizePaths(command.relativePaths);
        if (paths === null) return fail(PLUGIN_ISSUE_ERROR.INVALID, 'Use workspace-relative file paths.');
        const observed = normalizePluginIssueOptionalText(command.observed);
        const expected = normalizePluginIssueOptionalText(command.expected);
        if (observed !== undefined && typeof observed !== 'string') {
            return fail(PLUGIN_ISSUE_ERROR.INVALID, 'Observed behavior must be text.');
        }
        if (expected !== undefined && typeof expected !== 'string') {
            return fail(PLUGIN_ISSUE_ERROR.INVALID, 'Expected behavior must be text.');
        }
        const issue = omitUndefined({
            schema: 1,
            id: randomUUID(),
            number: envelope.nextNumber,
            title: command.title.trim(),
            observed,
            expected,
            priority: command.priority || PLUGIN_ISSUE_DEFAULTS.priority,
            source: command.source || PLUGIN_ISSUE_DEFAULTS.source,
            relativePaths: paths,
            status: PLUGIN_ISSUE_DEFAULTS.status,
            revision: 1,
            createdAt: at,
            updatedAt: at,
            evidenceRefs: [],
            attempts: [],
            activity: [{
                sequence: 1, at, actor, kind: 'created', revision: 1, toStatus: PLUGIN_ISSUE_DEFAULTS.status,
                commandId: command.commandId,
            }],
        });
        const valid = validatePluginIssueRecord(issue);
        if (!valid) return fail(PLUGIN_ISSUE_ERROR.INVALID, 'The new plugin issue is invalid.');
        envelope.issues.push(valid);
        envelope.nextNumber += 1;
        remember(envelope, command, valid);
        return {ok: true, issue: clone(valid)};
    }

    function requireCurrent(envelope, command) {
        const issue = findIssue(envelope, command);
        if (!issue) return fail(PLUGIN_ISSUE_ERROR.NOT_FOUND, 'That plugin issue was not found.');
        if (issue.revision !== command.expectedRevision) {
            return fail(PLUGIN_ISSUE_ERROR.CONFLICT, 'The plugin issue changed. Reload before editing.', {current: clone(issue)});
        }
        return {ok: true, issue};
    }

    function applyEdit(envelope, command, actor, at) {
        const current = requireCurrent(envelope, command);
        if (!current.ok) return current;
        const patch = {};
        if (command.title !== undefined) patch.title = command.title.trim();
        if (command.priority !== undefined) patch.priority = command.priority;
        if (command.source !== undefined) patch.source = command.source;
        if (command.relativePaths !== undefined) {
            const paths = normalizePaths(command.relativePaths);
            if (paths === null) return fail(PLUGIN_ISSUE_ERROR.INVALID, 'Use workspace-relative file paths.');
            patch.relativePaths = paths;
        }
        if (command.observed !== undefined) {
            const observed = normalizePluginIssueOptionalText(command.observed);
            if (observed === null) patch.observed = undefined;
            else if (typeof observed !== 'string') return fail(PLUGIN_ISSUE_ERROR.INVALID, 'Observed behavior must be text.');
            else patch.observed = observed;
        }
        if (command.expected !== undefined) {
            const expected = normalizePluginIssueOptionalText(command.expected);
            if (expected === null) patch.expected = undefined;
            else if (typeof expected !== 'string') return fail(PLUGIN_ISSUE_ERROR.INVALID, 'Expected behavior must be text.');
            else patch.expected = expected;
        }
        const next = commitIssue(current.issue, patch, {
            at, actor, kind: 'edited', commandId: command.commandId,
        });
        if (!next) return fail(PLUGIN_ISSUE_ERROR.INVALID, 'The edited plugin issue is invalid.');
        if (command.observed === null) delete next.observed;
        if (command.expected === null) delete next.expected;
        envelope.issues = envelope.issues.map(issue => issue.id === next.id ? next : issue);
        remember(envelope, command, next);
        return {ok: true, issue: clone(next)};
    }

    function applyTransition(envelope, command, actor, at) {
        const current = requireCurrent(envelope, command);
        if (!current.ok) return current;
        if (!canTransitionPluginIssue(current.issue.status, command.to)) {
            return fail(PLUGIN_ISSUE_ERROR.ILLEGAL_TRANSITION, 'That status change is not allowed.');
        }
        if (isPluginIssueApprovalTransition(current.issue.status, command.to)) {
            const latest = current.issue.attempts.at(-1);
            if (latest?.taskLink === 'linked' && (latest.status !== 'completed' ||
                command.attemptId !== latest.id || !command.workspaceRevision)) {
                return fail(PLUGIN_ISSUE_ERROR.STALE_APPROVAL, 'Verify the current completed repair and workspace first.');
            }
            if (command.verifiedRevision !== current.issue.revision) {
                return fail(PLUGIN_ISSUE_ERROR.STALE_APPROVAL, 'Verification must match the current issue revision.');
            }
        }
        const patch = {status: command.to};
        if (command.to === 'verified' || (command.to === 'closed' && current.issue.status === 'needs_review')) {
            patch.verifiedRevision = current.issue.revision;
        }
        if (command.to === 'open' && current.issue.status === 'closed') {
            patch.verifiedRevision = undefined;
        }
        const next = commitIssue(current.issue, patch, {
            at, actor, kind: 'transitioned', commandId: command.commandId,
            fromStatus: current.issue.status, toStatus: command.to,
            ...(command.to === 'in_progress' && ['verified', 'needs_review'].includes(current.issue.status) &&
                command.reason && {feedback: command.reason}),
            ...(command.to === 'closed' && command.attemptId && {
                attemptId: command.attemptId, workspaceRevision: command.workspaceRevision,
            }),
        });
        if (!next) return fail(PLUGIN_ISSUE_ERROR.INVALID, 'The status change could not be saved.');
        if (command.to === 'open' && current.issue.status === 'closed') delete next.verifiedRevision;
        envelope.issues = envelope.issues.map(issue => issue.id === next.id ? next : issue);
        remember(envelope, command, next);
        return {ok: true, issue: clone(next)};
    }

    function replaceIssue(envelope, next, command) {
        envelope.issues = envelope.issues.map(issue => issue.id === next.id ? next : issue);
        remember(envelope, command, next);
        return {ok: true, issue: clone(next)};
    }

    function applyEvidence(envelope, command, actor, at, unlink = false) {
        const current = requireCurrent(envelope, command);
        if (!current.ok) return current;
        let evidenceRefs = current.issue.evidenceRefs;
        if (unlink) {
            if (!evidenceRefs.some(item => item.id === command.evidenceId)) {
                return fail(PLUGIN_ISSUE_ERROR.NOT_FOUND, 'That evidence reference was not found.');
            }
            evidenceRefs = evidenceRefs.filter(item => item.id !== command.evidenceId);
        } else {
            if (evidenceRefs.some(item => item.id === command.evidence.id)) {
                return fail(PLUGIN_ISSUE_ERROR.INVALID, 'That evidence reference is already linked.');
            }
            evidenceRefs = [...evidenceRefs, command.evidence];
        }
        const next = commitIssue(current.issue, {evidenceRefs}, {
            at, actor, kind: unlink ? 'evidence_unlinked' : 'evidence_linked',
            commandId: command.commandId, evidenceId: unlink ? command.evidenceId : command.evidence.id,
        });
        if (!next) return fail(PLUGIN_ISSUE_ERROR.INVALID, 'The evidence reference could not be saved.');
        return replaceIssue(envelope, next, command);
    }

    // The store serializes commands for a plugin. Check ownership here, in
    // the same read/modify/write as the revision comparison, across windows.
    function conflictingAttempt(envelope, exceptId) {
        return envelope.issues.some(issue => issue.attempts.some(item =>
            item.id !== exceptId && item.taskLink === 'linked' &&
            ['pending', 'running', 'paused'].includes(item.status)));
    }

    function applyAttempt(envelope, command, actor, at) {
        const current = requireCurrent(envelope, command);
        if (!current.ok) return current;
        if (command.attempt.taskLink === 'linked' && conflictingAttempt(envelope)) {
            return fail(PLUGIN_ISSUE_ERROR.CONFLICT, 'Open the active plugin repair before starting another.');
        }
        if (current.issue.attempts.some(item => item.id === command.attempt.id)) {
            return fail(PLUGIN_ISSUE_ERROR.INVALID, 'That attempt is already linked.');
        }
        const next = commitIssue(current.issue, {attempts: [...current.issue.attempts, command.attempt]}, {
            at, actor, kind: 'attempt_linked', commandId: command.commandId, attemptId: command.attempt.id,
        });
        if (!next) return fail(PLUGIN_ISSUE_ERROR.INVALID, 'The attempt reference could not be saved.');
        return replaceIssue(envelope, next, command);
    }

    function applyAttemptUpdate(envelope, command, actor, at, clear = false) {
        const current = requireCurrent(envelope, command);
        if (!current.ok) return current;
        const attempt = current.issue.attempts.find(item => item.id === command.attemptId);
        if (!attempt) return fail(PLUGIN_ISSUE_ERROR.NOT_FOUND, 'That attempt was not found.');
        if (!clear && command.status === 'running' && (attempt.taskLink !== 'linked' ||
            attempt.status === 'completed' || current.issue.attempts.at(-1).id !== attempt.id ||
            conflictingAttempt(envelope, attempt.id))) {
            return fail(PLUGIN_ISSUE_ERROR.CONFLICT, 'The active plugin repair changed. Review the current attempt.');
        }
        const attempts = current.issue.attempts.map(item => item.id !== command.attemptId ? item : {
            ...item,
            status: clear ? item.status : command.status,
            taskLink: clear ? 'cleared' : item.taskLink,
            updatedAt: at,
        });
        const next = commitIssue(current.issue, {attempts}, {
            at, actor, kind: clear ? 'task_cleared' : 'attempt_updated',
            commandId: command.commandId, attemptId: command.attemptId,
        });
        if (!next) return fail(PLUGIN_ISSUE_ERROR.INVALID, 'The attempt update could not be saved.');
        return replaceIssue(envelope, next, command);
    }

    function apply(command, applyOptions = {}) {
        const parsed = pluginIssueCommandSchema.safeParse(command);
        if (!parsed.success) return fail(PLUGIN_ISSUE_ERROR.INVALID, 'The plugin issue command is invalid.');
        const data = parsed.data;
        if (data.op === 'get' && !isPluginIssueGetTarget(data)) {
            return fail(PLUGIN_ISSUE_ERROR.INVALID, 'Identify one issue by id or number.');
        }
        const loaded = load();
        if (!loaded.ok) return loaded;
        if (data.op === 'list') return listing(loaded.envelope);
        if (data.op === 'get') {
            const issue = findIssue(loaded.envelope, data);
            return issue ? {ok: true, issue: clone(issue)} : fail(PLUGIN_ISSUE_ERROR.NOT_FOUND, 'That plugin issue was not found.');
        }

        const replayed = replay(loaded.envelope, data);
        if (replayed) return replayed;

        const actor = applyOptions.actor === 'host' ? 'host' : 'developer';
        const at = now();
        const envelope = clone(loaded.envelope);
        const blocked = queueConflict(envelope.queue, data);
        if (blocked) return blocked;
        let result;
        if (data.op === 'queue') result = queueCommand(envelope, data, (issue, to) =>
            applyTransition(envelope, {op:'transition', commandId:randomUUID(), id:issue.id, expectedRevision:issue.revision, to},
                actor, at), options.session);
        else if (data.op === 'create') result = applyCreate(envelope, data, actor, at);
        else if (data.op === 'edit') result = applyEdit(envelope, data, actor, at);
        else if (data.op === 'transition') result = applyTransition(envelope, data, actor, at);
        else if (data.op === 'linkEvidence') result = applyEvidence(envelope, data, actor, at);
        else if (data.op === 'unlinkEvidence') result = applyEvidence(envelope, data, actor, at, true);
        else if (data.op === 'linkAttempt') result = applyAttempt(envelope, data, actor, at);
        else if (data.op === 'updateAttempt') result = applyAttemptUpdate(envelope, data, actor, at);
        else if (data.op === 'clearTaskLink') result = applyAttemptUpdate(envelope, data, actor, at, true);
        else result = fail(PLUGIN_ISSUE_ERROR.INVALID, 'The plugin issue command is invalid.');
        if (!result.ok) return result;

        if (result.issue) recordQueueChange(envelope.queue, result.issue, data);
        const saved = persist(envelope);
        if (!saved.ok) return saved;
        return result;
    }

    return {storeKey: resolvedKey, directory, list, get, apply};
}
