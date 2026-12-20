// Host-owned plugin issue evidence store. Blobs live under
// userData/plugin-issues/<store-key>/evidence and never enter plugin source,
// Git, analytics, memory or provider requests. Restore never grants write
// authority and never treats evidence as instructions.

import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {writeAtomicJson} from './atomicJsonFile.js';
import {openPluginIssueStore, pluginIssueStoreDirectory, resolvePluginIssueStoreKey, resolvePluginIssueUserDataRoot} from './pluginIssueStore.js';
import {
    PLUGIN_ISSUE_EVIDENCE_DIRNAME,
    PLUGIN_ISSUE_EVIDENCE_ERROR,
    PLUGIN_ISSUE_EVIDENCE_LIMITS,
    pluginIssueEvidenceCommandSchema,
    pluginIssueEvidenceIsUntrusted,
    toPluginIssueEvidenceRef,
} from './pluginIssueEvidenceContract.js';
import {
    checksumPluginIssueEvidenceEnvelope,
    emptyPluginIssueEvidenceEnvelope,
    validatePluginIssueEvidenceEnvelope,
    validatePluginIssueEvidenceRecord,
} from './pluginIssueEvidenceSchema.js';
import {
    EVIDENCE_IMAGE_BYTE_LIMIT,
    EVIDENCE_TEXT_BYTE_LIMIT,
    buildSharePreviewItem,
    clipEvidenceText,
    decodeEvidenceBase64,
    detectEvidenceMediaType,
    extractImageMetadataText,
    hashEvidenceBytes,
    inspectLiveEvidenceSource,
    readWorkspaceEvidenceFile,
    sliceFileRange,
} from './pluginIssueEvidenceHost.js';

const fail = (code, error, extra = {}) => ({ok: false, code, error, ...extra});

function clone(value) {
    return JSON.parse(JSON.stringify(value));
}

function omitUndefined(record) {
    return Object.fromEntries(Object.entries(record).filter(([, value]) => value !== undefined));
}

export function pluginIssueEvidenceDirectory(userDataRoot, storeKey) {
    return path.join(pluginIssueStoreDirectory(userDataRoot, storeKey), PLUGIN_ISSUE_EVIDENCE_DIRNAME);
}

function writeAtomicBytes(file, bytes) {
    const directory = path.dirname(file);
    fs.mkdirSync(directory, {recursive: true, mode: 0o700});
    const temporary = `${file}.${randomUUID()}.tmp`;
    let replaced = false;
    try {
        fs.writeFileSync(temporary, bytes, {flag: 'wx', mode: 0o600});
        fs.renameSync(temporary, file);
        replaced = true;
    } finally {
        if (!replaced) fs.rmSync(temporary, {force: true});
    }
}

export function openPluginIssueEvidenceStore(storeKey, options = {}) {
    const resolvedKey = resolvePluginIssueStoreKey(storeKey);
    const identity = storeKey && typeof storeKey === 'object' && !Array.isArray(storeKey) ? storeKey : null;
    if (!resolvedKey) {
        return {
            list: () => fail(PLUGIN_ISSUE_EVIDENCE_ERROR.INVALID, 'Open plugin issue evidence with a host store key.'),
            get: () => fail(PLUGIN_ISSUE_EVIDENCE_ERROR.INVALID, 'Open plugin issue evidence with a host store key.'),
            inspect: () => fail(PLUGIN_ISSUE_EVIDENCE_ERROR.INVALID, 'Open plugin issue evidence with a host store key.'),
            apply: () => fail(PLUGIN_ISSUE_EVIDENCE_ERROR.INVALID, 'Open plugin issue evidence with a host store key.'),
        };
    }

    const now = typeof options.now === 'function' ? options.now : Date.now;
    const userDataRoot = resolvePluginIssueUserDataRoot(options.userDataRoot);
    const pluginHome = typeof options.pluginHome === 'string' ? options.pluginHome : identity?.home;
    const pluginId = typeof options.pluginId === 'string' ? options.pluginId : identity?.pluginId || resolvedKey[1];
    const directory = pluginIssueEvidenceDirectory(userDataRoot, resolvedKey);
    const indexFile = path.join(directory, 'index.json');
    const blobDir = path.join(directory, 'blobs');
    const writeJson = typeof options.writeAtomicJson === 'function' ? options.writeAtomicJson : writeAtomicJson;
    const writeBytes = typeof options.writeAtomicBytes === 'function' ? options.writeAtomicBytes : writeAtomicBytes;
    const issueStore = options.issueStore || openPluginIssueStore(storeKey, {userDataRoot, now});

    function blobPath(hash) {
        return path.join(blobDir, hash);
    }

    function readEnvelope() {
        if (!fs.existsSync(indexFile)) return {ok: true, envelope: emptyPluginIssueEvidenceEnvelope(resolvedKey)};
        try {
            const disk = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
            if (disk?.checksum !== checksumPluginIssueEvidenceEnvelope(disk.data)) {
                return fail(PLUGIN_ISSUE_EVIDENCE_ERROR.IO_FAILED, 'Evidence storage could not be read. Previous data was kept.');
            }
            const envelope = validatePluginIssueEvidenceEnvelope(disk.data, resolvedKey);
            if (!envelope) {
                return fail(PLUGIN_ISSUE_EVIDENCE_ERROR.IO_FAILED, 'Evidence storage could not be read. Previous data was kept.');
            }
            return {ok: true, envelope};
        } catch {
            return fail(PLUGIN_ISSUE_EVIDENCE_ERROR.IO_FAILED, 'Evidence storage could not be read. Previous data was kept.');
        }
    }

    function persist(envelope) {
        try {
            fs.mkdirSync(directory, {recursive: true, mode: 0o700});
            writeJson(indexFile, {data: envelope, checksum: checksumPluginIssueEvidenceEnvelope(envelope)});
            return {ok: true};
        } catch {
            return fail(PLUGIN_ISSUE_EVIDENCE_ERROR.IO_FAILED,
                'The evidence could not be saved. Previous data was kept and the editable report is unchanged.');
        }
    }

    function readBlob(hash) {
        const file = blobPath(hash);
        if (!fs.existsSync(file)) return null;
        return fs.readFileSync(file);
    }

    function referencedHashes(envelope, extra = []) {
        return new Set([...envelope.items.map(item => item.contentHash), ...extra]);
    }

    function collectIssueEvidenceIds() {
        const listed = issueStore.list();
        if (!listed?.ok) return listed;
        const ids = new Set();
        for (const issue of listed.issues || []) {
            for (const ref of issue.evidenceRefs || []) ids.add(ref.id);
        }
        return {ok: true, ids, issues: listed.issues};
    }

    function gc(envelope, keepHashes = []) {
        const keep = referencedHashes(envelope, keepHashes);
        if (fs.existsSync(blobDir)) {
            for (const name of fs.readdirSync(blobDir)) {
                if (name.endsWith('.tmp')) {
                    fs.rmSync(path.join(blobDir, name), {force: true});
                    continue;
                }
                if (!keep.has(name)) fs.rmSync(path.join(blobDir, name), {force: true});
            }
        }
        const staging = path.join(directory, 'staging');
        if (fs.existsSync(staging)) fs.rmSync(staging, {recursive: true, force: true});
    }

    function replay(envelope, command) {
        if (!command.commandId) return null;
        const receipt = envelope.receipts[command.commandId];
        if (!receipt) return null;
        if (receipt.op !== command.op) {
            return fail(PLUGIN_ISSUE_EVIDENCE_ERROR.INVALID, 'That command id was already used for a different operation.');
        }
        if (!receipt.evidenceId) return {ok: true, replayed: true, revision: envelope.revision};
        const item = envelope.items.find(entry => entry.id === receipt.evidenceId);
        if (!item && command.op !== 'remove' && command.op !== 'omit') {
            return fail(PLUGIN_ISSUE_EVIDENCE_ERROR.NOT_FOUND, 'That evidence was not found.');
        }
        return {
            ok: true,
            replayed: true,
            evidence: item ? clone(item) : undefined,
            evidenceRef: item ? toPluginIssueEvidenceRef(item) : undefined,
            revision: envelope.revision,
            issueRevision: receipt.issueRevision,
        };
    }

    function remember(envelope, command, item, extra = {}) {
        envelope.receipts[command.commandId] = omitUndefined({
            op: command.op,
            evidenceId: item?.id,
            revision: item?.revision,
            issueId: extra.issueId,
            issueRevision: extra.issueRevision,
        });
    }

    function payloadBytes(command) {
        if (command.relativePath) {
            const read = readWorkspaceEvidenceFile(pluginHome, command.relativePath);
            if (!read.ok) {
                if (read.limit) return fail(PLUGIN_ISSUE_EVIDENCE_ERROR.LIMIT, read.error);
                if (read.missing) return fail(PLUGIN_ISSUE_EVIDENCE_ERROR.NOT_FOUND, read.error);
                if (read.unavailable) return fail(PLUGIN_ISSUE_EVIDENCE_ERROR.IO_FAILED, read.error);
                return fail(PLUGIN_ISSUE_EVIDENCE_ERROR.DENIED, read.error);
            }
            return {ok: true, bytes: read.bytes, fromFile: true};
        }
        if (typeof command.text === 'string') {
            return {ok: true, bytes: Buffer.from(command.text, 'utf8'), fromFile: false};
        }
        if (command.bytesBase64) {
            const bytes = decodeEvidenceBase64(command.bytesBase64);
            if (!bytes) return fail(PLUGIN_ISSUE_EVIDENCE_ERROR.INVALID, 'Evidence bytes could not be read.');
            return {ok: true, bytes, fromFile: false};
        }
        return fail(PLUGIN_ISSUE_EVIDENCE_ERROR.INVALID, 'Provide evidence text, image bytes or a workspace file.');
    }

    function normalizeCapture(command, existing) {
        const loaded = payloadBytes(command);
        if (!loaded.ok) return loaded;
        let bytes = loaded.bytes;
        const fileName = command.relativePath;
        const detected = detectEvidenceMediaType(bytes, command.mediaType, fileName);
        if (detected.limit) {
            return fail(PLUGIN_ISSUE_EVIDENCE_ERROR.LIMIT, detected.error);
        }
        if (!detected.ok) {
            return fail(detected.unsupported ? PLUGIN_ISSUE_EVIDENCE_ERROR.UNSUPPORTED : PLUGIN_ISSUE_EVIDENCE_ERROR.INVALID,
                detected.error);
        }
        if (detected.family === 'image' && bytes.length > EVIDENCE_IMAGE_BYTE_LIMIT) {
            return fail(PLUGIN_ISSUE_EVIDENCE_ERROR.LIMIT, 'That image exceeds the 5 MB evidence limit.');
        }
        if (detected.family === 'text' && bytes.length > EVIDENCE_TEXT_BYTE_LIMIT) {
            return fail(PLUGIN_ISSUE_EVIDENCE_ERROR.LIMIT, 'That text evidence exceeds the 256 KB limit.');
        }
        if (command.kind === 'screenshot' && detected.family !== 'image') {
            return fail(PLUGIN_ISSUE_EVIDENCE_ERROR.UNSUPPORTED, 'A screenshot must be a supported image.');
        }
        if (command.kind !== 'screenshot' && detected.family === 'image' && command.kind !== 'manual') {
            return fail(PLUGIN_ISSUE_EVIDENCE_ERROR.INVALID, 'Use a screenshot or manual reproduction for image evidence.');
        }
        let text = detected.family === 'text' ? detected.text : undefined;
        if (detected.family === 'text' && (command.startLine || command.endLine || command.kind === 'file_range')) {
            text = sliceFileRange(text, command.startLine, command.endLine);
            bytes = Buffer.from(text, 'utf8');
        }
        const snapshot = command.snapshot !== false;
        if (!snapshot && !command.relativePath && !existing?.relativePath) {
            return fail(PLUGIN_ISSUE_EVIDENCE_ERROR.INVALID, 'A live reference needs a workspace-relative path.');
        }
        const hash = hashEvidenceBytes(bytes);
        const metadataText = detected.family === 'image' ? extractImageMetadataText(bytes, detected.mediaType) : undefined;
        const excerpt = clipEvidenceText(command.excerpt || (detected.family === 'text' ? text : undefined));
        return {
            ok: true,
            bytes,
            hash,
            mediaType: detected.mediaType,
            family: detected.family,
            snapshot,
            text,
            metadataText,
            excerpt,
        };
    }

    function writeBlob(hash, bytes) {
        const file = blobPath(hash);
        if (fs.existsSync(file)) return {ok: true, created: false};
        try {
            fs.mkdirSync(blobDir, {recursive: true, mode: 0o700});
            writeBytes(file, bytes);
            return {ok: true, created: true};
        } catch {
            fs.rmSync(file, {force: true});
            return fail(PLUGIN_ISSUE_EVIDENCE_ERROR.IO_FAILED,
                'The evidence could not be saved. Previous data was kept and the editable report is unchanged.');
        }
    }

    function rollbackBlob(hash, created, envelope) {
        if (!created) return;
        if (envelope.items.some(item => item.contentHash === hash)) return;
        fs.rmSync(blobPath(hash), {force: true});
    }

    function linkIssue(command, record) {
        if (!command.issueId) return {ok: true};
        if (!Number.isInteger(command.expectedRevision) && !Number.isInteger(command.issueExpectedRevision)) {
            return fail(PLUGIN_ISSUE_EVIDENCE_ERROR.INVALID, 'Linking evidence to an issue needs the current issue revision.');
        }
        const expectedRevision = command.issueExpectedRevision || command.expectedRevision;
        const linked = issueStore.apply({
            op: 'linkEvidence',
            commandId: command.commandId,
            id: command.issueId,
            expectedRevision,
            evidence: toPluginIssueEvidenceRef(record),
        });
        if (!linked?.ok) {
            return fail(linked?.code || PLUGIN_ISSUE_EVIDENCE_ERROR.IO_FAILED,
                linked?.error || 'The evidence could not be linked. The editable report is unchanged.',
                linked?.current ? {current: linked.current} : {});
        }
        return {ok: true, issue: linked.issue, replayed: linked.replayed};
    }

    function unlinkIssue(command) {
        if (!command.issueId) return {ok: true};
        if (!Number.isInteger(command.expectedRevision)) {
            return fail(PLUGIN_ISSUE_EVIDENCE_ERROR.INVALID, 'Removing evidence from an issue needs the current issue revision.');
        }
        const unlinked = issueStore.apply({
            op: 'unlinkEvidence',
            commandId: command.commandId,
            id: command.issueId,
            expectedRevision: command.expectedRevision,
            evidenceId: command.id,
        });
        if (!unlinked?.ok) {
            return fail(unlinked?.code || PLUGIN_ISSUE_EVIDENCE_ERROR.IO_FAILED,
                unlinked?.error || 'The evidence could not be removed. The editable report is unchanged.',
                unlinked?.current ? {current: unlinked.current} : {});
        }
        return {ok: true, issue: unlinked.issue};
    }

    function previewOf(record, bytes) {
        if (!record || !bytes) return null;
        if (record.mediaType.startsWith('image/')) {
            return {
                mediaType: record.mediaType,
                imageBase64: bytes.toString('base64'),
                description: record.description || 'Screenshot evidence',
                metadataText: record.metadataText,
                accessibleText: record.description || 'Screenshot evidence',
            };
        }
        const text = bytes.toString('utf8');
        return {
            mediaType: record.mediaType,
            text,
            excerpt: record.excerpt || clipEvidenceText(text),
            description: record.description,
            accessibleText: record.description || record.excerpt || clipEvidenceText(text, 200) || 'Text evidence',
        };
    }

    function withLiveStatus(record) {
        const live = inspectLiveEvidenceSource(pluginHome, record);
        const status = record.omitted ? 'omitted' : live.status;
        return {record: {...record, status}, live};
    }

    function list(issueId) {
        const loaded = readEnvelope();
        if (!loaded.ok) return loaded;
        let items = loaded.envelope.items.map(item => withLiveStatus(item).record);
        if (issueId) {
            const issue = issueStore.get({id: issueId});
            if (!issue?.ok) return fail(issue?.code || PLUGIN_ISSUE_EVIDENCE_ERROR.NOT_FOUND, issue?.error || 'That plugin issue was not found.');
            const ids = new Set((issue.issue.evidenceRefs || []).map(ref => ref.id));
            items = items.filter(item => ids.has(item.id));
        }
        return {ok: true, evidence: clone(items), revision: loaded.envelope.revision, ...pluginIssueEvidenceIsUntrusted()};
    }

    function get(id) {
        const loaded = readEnvelope();
        if (!loaded.ok) return loaded;
        const item = loaded.envelope.items.find(entry => entry.id === id);
        if (!item) return fail(PLUGIN_ISSUE_EVIDENCE_ERROR.NOT_FOUND, 'That evidence was not found.');
        return {ok: true, evidence: clone(withLiveStatus(item).record), revision: loaded.envelope.revision, ...pluginIssueEvidenceIsUntrusted()};
    }

    function inspect(id) {
        const loaded = readEnvelope();
        if (!loaded.ok) return loaded;
        const item = loaded.envelope.items.find(entry => entry.id === id);
        if (!item) return fail(PLUGIN_ISSUE_EVIDENCE_ERROR.NOT_FOUND, 'That evidence was not found.');
        const bytes = readBlob(item.contentHash);
        if (!bytes) {
            return {
                ok: true,
                evidence: clone({...item, status: 'unavailable'}),
                preview: null,
                live: {status: 'unavailable'},
                revision: loaded.envelope.revision,
                ...pluginIssueEvidenceIsUntrusted(),
            };
        }
        const live = withLiveStatus(item);
        const preview = previewOf(live.record, bytes);
        const result = {
            ok: true,
            evidence: clone(live.record),
            preview,
            live: {
                status: live.live.status,
                error: live.live.error,
                currentHash: live.live.currentHash,
            },
            comparison: {
                input: item.input,
                observed: item.observed,
                expected: item.expected,
            },
            revision: loaded.envelope.revision,
            ...pluginIssueEvidenceIsUntrusted(),
        };
        if (live.live.status === 'changed' && live.live.currentBytes) {
            const detected = detectEvidenceMediaType(live.live.currentBytes, item.mediaType, item.relativePath);
            result.live.newerPreview = detected.ok && detected.family === 'text'
                ? {text: clipEvidenceText(detected.text), mediaType: detected.mediaType}
                : detected.ok ? {mediaType: detected.mediaType, description: 'Newer live source'} : null;
        }
        return result;
    }

    function sharePreview(command) {
        const loaded = readEnvelope();
        if (!loaded.ok) return loaded;
        let items = loaded.envelope.items;
        if (command.issueId) {
            const listed = list(command.issueId);
            if (!listed.ok) return listed;
            const ids = new Set(listed.evidence.map(item => item.id));
            items = items.filter(item => ids.has(item.id));
        }
        if (Array.isArray(command.ids)) {
            const ids = new Set(command.ids);
            items = items.filter(item => ids.has(item.id));
        }
        const preview = items.map(item => {
            const bytes = readBlob(item.contentHash);
            const text = item.mediaType.startsWith('image/')
                ? (item.description || '') + (item.metadataText ? '\n' + item.metadataText : '')
                : (bytes ? bytes.toString('utf8') : '');
            return buildSharePreviewItem(item, bytes, text);
        });
        return {
            ok: true,
            preview,
            localOnly: preview.every(item => item.localOnly),
            providerRequest: false,
            analytics: false,
            memory: false,
            revision: loaded.envelope.revision,
            ...pluginIssueEvidenceIsUntrusted(),
        };
    }

    function applyCapture(envelope, command) {
        if (envelope.items.length >= PLUGIN_ISSUE_EVIDENCE_LIMITS.items) {
            return fail(PLUGIN_ISSUE_EVIDENCE_ERROR.LIMIT, 'This plugin already has the maximum number of evidence items.');
        }
        const normalized = normalizeCapture(command);
        if (!normalized.ok) return normalized;
        const at = now();
        const record = omitUndefined(validatePluginIssueEvidenceRecord({
            schema: 1,
            id: randomUUID(),
            kind: command.kind,
            source: command.source.trim(),
            capturedAt: at,
            pluginId,
            snapshot: normalized.snapshot,
            revisionAtCapture: command.revisionAtCapture,
            revision: 1,
            mediaType: normalized.mediaType,
            byteLength: normalized.bytes.length,
            contentHash: normalized.hash,
            relativePath: command.relativePath,
            originalRelativePath: command.relativePath,
            startLine: command.startLine,
            endLine: command.endLine,
            description: command.description,
            input: command.input,
            observed: command.observed,
            expected: command.expected,
            excerpt: normalized.excerpt,
            metadataText: normalized.metadataText,
            status: 'available',
            shareIncluded: false,
            shareRedact: true,
            omitted: false,
            updatedAt: at,
        }));
        if (!record) return fail(PLUGIN_ISSUE_EVIDENCE_ERROR.INVALID, 'The new evidence record is invalid.');
        const blob = writeBlob(normalized.hash, normalized.bytes);
        if (!blob.ok) return blob;
        envelope.items.push(record);
        envelope.revision += 1;
        remember(envelope, command, record);
        return {ok: true, evidence: record, blobCreated: blob.created, hash: normalized.hash};
    }

    function requireItem(envelope, command) {
        const item = envelope.items.find(entry => entry.id === command.id);
        if (!item) return fail(PLUGIN_ISSUE_EVIDENCE_ERROR.NOT_FOUND, 'That evidence was not found.');
        if (command.expectedRevision && item.revision !== command.expectedRevision && command.op !== 'remove' && command.op !== 'omit') {
            return fail(PLUGIN_ISSUE_EVIDENCE_ERROR.CONFLICT, 'The evidence changed. Reload before editing.', {current: clone(item)});
        }
        return {ok: true, item};
    }

    function applyReplace(envelope, command) {
        const current = requireItem(envelope, command);
        if (!current.ok) return current;
        const live = inspectLiveEvidenceSource(pluginHome, current.item);
        if (live.status === 'changed' && command.acceptNewer !== true && !command.bytesBase64 && command.text === undefined && !command.relativePath) {
            return fail(PLUGIN_ISSUE_EVIDENCE_ERROR.CONFLICT,
                'The live source changed. Choose the newer content before replacing the stored snapshot.',
                {current: clone(current.item)});
        }
        const nextCommand = {
            ...command,
            kind: current.item.kind,
            source: command.source || current.item.source,
            snapshot: command.snapshot ?? current.item.snapshot,
            relativePath: command.relativePath || (command.acceptNewer ? current.item.relativePath : undefined),
            startLine: command.startLine ?? current.item.startLine,
            endLine: command.endLine ?? current.item.endLine,
            mediaType: command.mediaType || current.item.mediaType,
        };
        if (command.acceptNewer && current.item.relativePath) {
            nextCommand.relativePath = current.item.relativePath;
        }
        const hasNewPayload = nextCommand.relativePath || typeof command.text === 'string' || command.bytesBase64;
        let normalized;
        if (hasNewPayload) {
            normalized = normalizeCapture(nextCommand, current.item);
            if (!normalized.ok) return normalized;
        } else {
            const bytes = readBlob(current.item.contentHash);
            if (!bytes) return fail(PLUGIN_ISSUE_EVIDENCE_ERROR.IO_FAILED, 'The stored evidence is unavailable.');
            normalized = {
                ok: true,
                bytes,
                hash: current.item.contentHash,
                mediaType: current.item.mediaType,
                snapshot: nextCommand.snapshot,
                excerpt: command.excerpt ?? current.item.excerpt,
                metadataText: current.item.metadataText,
            };
        }
        const blob = writeBlob(normalized.hash, normalized.bytes);
        if (!blob.ok) return blob;
        const at = now();
        const next = omitUndefined(validatePluginIssueEvidenceRecord({
            ...current.item,
            source: nextCommand.source,
            snapshot: normalized.snapshot,
            revision: current.item.revision + 1,
            mediaType: normalized.mediaType,
            byteLength: normalized.bytes.length,
            contentHash: normalized.hash,
            relativePath: nextCommand.relativePath || current.item.relativePath,
            startLine: nextCommand.startLine,
            endLine: nextCommand.endLine,
            description: command.description ?? current.item.description,
            input: command.input ?? current.item.input,
            observed: command.observed ?? current.item.observed,
            expected: command.expected ?? current.item.expected,
            excerpt: normalized.excerpt ?? current.item.excerpt,
            metadataText: normalized.metadataText,
            status: 'available',
            omitted: false,
            updatedAt: at,
        }));
        if (!next) {
            rollbackBlob(normalized.hash, blob.created, envelope);
            return fail(PLUGIN_ISSUE_EVIDENCE_ERROR.INVALID, 'The replacement evidence is invalid.');
        }
        envelope.items = envelope.items.map(item => item.id === next.id ? next : item);
        envelope.revision += 1;
        remember(envelope, command, next);
        return {ok: true, evidence: next, blobCreated: blob.created, hash: normalized.hash, previousHash: current.item.contentHash};
    }

    function applyRelink(envelope, command) {
        const current = requireItem(envelope, command);
        if (!current.ok) return current;
        const read = readWorkspaceEvidenceFile(pluginHome, command.relativePath);
        if (!read.ok) {
            if (read.missing) return fail(PLUGIN_ISSUE_EVIDENCE_ERROR.NOT_FOUND, read.error);
            return fail(PLUGIN_ISSUE_EVIDENCE_ERROR.DENIED, read.error);
        }
        const at = now();
        const next = validatePluginIssueEvidenceRecord({
            ...current.item,
            relativePath: command.relativePath,
            revision: current.item.revision + 1,
            status: 'available',
            updatedAt: at,
        });
        if (!next) return fail(PLUGIN_ISSUE_EVIDENCE_ERROR.INVALID, 'The relinked evidence is invalid.');
        envelope.items = envelope.items.map(item => item.id === next.id ? next : item);
        envelope.revision += 1;
        remember(envelope, command, next);
        return {ok: true, evidence: next};
    }

    function applyShare(envelope, command) {
        const current = requireItem(envelope, command);
        if (!current.ok) return current;
        const at = now();
        const next = validatePluginIssueEvidenceRecord({
            ...current.item,
            shareIncluded: command.included ?? current.item.shareIncluded,
            shareRedact: command.redact ?? current.item.shareRedact,
            revision: current.item.revision + 1,
            updatedAt: at,
        });
        if (!next) return fail(PLUGIN_ISSUE_EVIDENCE_ERROR.INVALID, 'The sharing choice is invalid.');
        envelope.items = envelope.items.map(item => item.id === next.id ? next : item);
        envelope.revision += 1;
        remember(envelope, command, next);
        return {ok: true, evidence: next};
    }

    function dropUnreferenced(envelope, evidenceId) {
        const refs = collectIssueEvidenceIds();
        if (!refs.ok) return refs;
        if (refs.ids.has(evidenceId)) return {ok: true, envelope, removed: false};
        const item = envelope.items.find(entry => entry.id === evidenceId);
        envelope.items = envelope.items.filter(entry => entry.id !== evidenceId);
        return {ok: true, envelope, removed: true, hash: item?.contentHash};
    }

    function apply(command) {
        const parsed = pluginIssueEvidenceCommandSchema.safeParse(command);
        if (!parsed.success) return fail(PLUGIN_ISSUE_EVIDENCE_ERROR.INVALID, 'The evidence command is invalid.');
        const data = parsed.data;
        if (data.op === 'list') return list(data.issueId);
        if (data.op === 'get') return get(data.id);
        if (data.op === 'inspect') return inspect(data.id);
        if (data.op === 'sharePreview') return sharePreview(data);

        const loaded = readEnvelope();
        if (!loaded.ok) return loaded;
        const replayed = replay(loaded.envelope, data);
        if (replayed) return replayed;

        const envelope = clone(loaded.envelope);
        let result;
        if (data.op === 'capture') result = applyCapture(envelope, data);
        else if (data.op === 'replace') result = applyReplace(envelope, data);
        else if (data.op === 'relink') result = applyRelink(envelope, data);
        else if (data.op === 'setShare') result = applyShare(envelope, data);
        else if (data.op === 'remove' || data.op === 'omit') {
            const current = envelope.items.find(entry => entry.id === data.id);
            if (!current && data.op === 'remove') {
                return fail(PLUGIN_ISSUE_EVIDENCE_ERROR.NOT_FOUND, 'That evidence was not found.');
            }
            result = {ok: true, evidence: current, pendingRemove: true};
        } else result = fail(PLUGIN_ISSUE_EVIDENCE_ERROR.INVALID, 'The evidence command is invalid.');
        if (!result.ok) return result;

        if (data.op === 'capture' || data.op === 'replace' || data.op === 'relink' || data.op === 'setShare') {
            const saved = persist(envelope);
            if (!saved.ok) {
                if (result.hash) rollbackBlob(result.hash, result.blobCreated, loaded.envelope);
                gc(loaded.envelope);
                return saved;
            }
        }

        let issueResult = {ok: true};
        if (data.op === 'capture' && data.issueId) {
            issueResult = linkIssue(data, result.evidence);
            if (!issueResult.ok) {
                const rolled = clone(loaded.envelope);
                persist(rolled);
                if (result.hash) rollbackBlob(result.hash, result.blobCreated, rolled);
                gc(rolled);
                return issueResult;
            }
            envelope.receipts[data.commandId].issueId = data.issueId;
            envelope.receipts[data.commandId].issueRevision = issueResult.issue?.revision;
            persist(envelope);
        }

        if (data.op === 'remove' || data.op === 'omit') {
            if (data.issueId) {
                issueResult = unlinkIssue(data);
                if (!issueResult.ok) return issueResult;
            }
            const dropped = dropUnreferenced(envelope, data.id);
            if (!dropped.ok) return dropped;
            if (data.op === 'omit' && !dropped.removed) {
                const item = envelope.items.find(entry => entry.id === data.id);
                if (item) {
                    const next = validatePluginIssueEvidenceRecord({
                        ...item,
                        omitted: true,
                        status: 'omitted',
                        revision: item.revision + 1,
                        updatedAt: now(),
                    });
                    envelope.items = envelope.items.map(entry => entry.id === data.id ? next : entry);
                    result.evidence = next;
                }
            }
            envelope.revision += 1;
            remember(envelope, data, result.evidence, {
                issueId: data.issueId,
                issueRevision: issueResult.issue?.revision,
            });
            const saved = persist(envelope);
            if (!saved.ok) return saved;
            gc(envelope);
            result = {
                ok: true,
                evidence: dropped.removed ? undefined : result.evidence,
                removed: dropped.removed,
                issue: issueResult.issue,
                revision: envelope.revision,
            };
        } else if (data.op === 'replace' && result.previousHash && result.previousHash !== result.hash) {
            gc(envelope);
        }

        return {
            ok: true,
            evidence: result.evidence ? clone(result.evidence) : undefined,
            evidenceRef: result.evidence ? toPluginIssueEvidenceRef(result.evidence) : undefined,
            issue: issueResult.issue,
            revision: envelope.revision,
            removed: result.removed,
            ...pluginIssueEvidenceIsUntrusted(),
        };
    }

    return {
        storeKey: resolvedKey,
        directory,
        list,
        get,
        inspect,
        apply,
        sharePreview,
    };
}
