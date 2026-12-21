// Capture helpers for #122. Prefill, source identity, redaction and session
// restore live here. Saving never sends a provider request, never writes
// plugin source, and never grants apply, write or approval authority.

import {safeBriefText} from '../../../utils/persistence/pluginIssueRedaction';
import {
    defaultPluginIssueEvidenceClient,
    defaultPluginIssuesClient,
    isPluginIssueRelativePath,
    newPluginIssueCommandId,
    pluginIssueCreatePayload,
    pluginIssueSourceLabel,
    readPluginIssuesUi,
    writePluginIssuesUi,
} from './pluginIssuesWorkspace';

export const PLUGIN_ISSUE_CAPTURE_PREFIX = 'fdo.pluginIssues.capture.';
export const PLUGIN_ISSUE_OPEN_EVENT = 'fdo-plugin-issue-open';
export const PLUGIN_ISSUE_CAPTURE_SOURCES = Object.freeze([
    'manual', 'preview', 'build', 'test', 'conversation', 'review', 'screenshot',
]);

export function pluginIssueCaptureKey(workspace) {
    return PLUGIN_ISSUE_CAPTURE_PREFIX + String(workspace || 'workspace');
}

export function pluginIssueCaptureSourceKey(seed = {}) {
    const source = PLUGIN_ISSUE_CAPTURE_SOURCES.includes(seed.source) ? seed.source : 'manual';
    const origin = String(seed.originId || seed.sourceKey || '').trim();
    return origin ? source + ':' + origin : source + ':manual';
}

export function pluginIssueCaptureSourceLabel(source) {
    return pluginIssueSourceLabel(source);
}

export const PLUGIN_ISSUE_CAPTURE_EVIDENCE_LIMITS = Object.freeze({
    excerpt: 8000,
    description: 500,
    source: 200,
    commandId: 64,
});

export function clipCaptureText(value, limit = PLUGIN_ISSUE_CAPTURE_EVIDENCE_LIMITS.excerpt) {
    const text = String(value || '');
    return text.length > limit ? text.slice(0, limit) : text;
}

function clipOptionalCaptureText(value, limit = PLUGIN_ISSUE_CAPTURE_EVIDENCE_LIMITS.excerpt) {
    if (value == null || value === '') return value;
    return clipCaptureText(value, limit);
}

export function evidenceCaptureCommandId(captureCommandId, item, index = 0) {
    const itemId = String(item?.id || '').trim();
    if (itemId && itemId.length <= PLUGIN_ISSUE_CAPTURE_EVIDENCE_LIMITS.commandId) return itemId;
    return clipCaptureText(String(captureCommandId || 'capture') + '-' + index, PLUGIN_ISSUE_CAPTURE_EVIDENCE_LIMITS.commandId);
}

export function meaningfulCaptureTitle(seed = {}) {
    if (['test', 'build'].includes(seed.source)) {
        const target = String(seed.file || seed.relativePath || '').split(/[\\/]/).pop();
        const code = String(seed.excerpt || seed.title || '').match(/\bTS\d{4,5}\b/)?.[0];
        return [seed.source === 'test' ? 'Test failed' : 'Build failed', target, code].filter(Boolean).join(' · ');
    }
    const explicit = safeBriefText(String(seed.title || '').trim());
    if (explicit) return clipCaptureText(explicit, 200);
    const excerpt = String(seed.excerpt || seed.observed || seed.message || '').replace(/\s+/g, ' ').trim();
    if (excerpt && !seed.source) return clipCaptureText(safeBriefText(excerpt), 80);
    const file = String(seed.file || seed.relativePath || '').trim();
    if (file) return clipCaptureText('Problem in ' + file, 200);
    if (seed.source === 'preview') return 'Problem in plugin preview';
    if (seed.source === 'build') return 'Build failed';
    if (seed.source === 'test') return 'Test failed';
    if (seed.source === 'conversation') return 'Problem from conversation';
    if (seed.source === 'review') return 'Review finding';
    if (seed.source === 'screenshot') return 'Screenshot note';
    return '';
}

export function redactCaptureText(value) {
    return safeBriefText(String(value || ''))
        .replaceAll('[FDO_REDACTED]', '[redacted]')
        .replaceAll('[FDO_PATH]', '[local path]');
}

export function emptyCaptureEvidence(overrides = {}) {
    const excerpt = clipCaptureText(overrides.excerpt || '');
    return {
        id: overrides.id || newPluginIssueCommandId(),
        kind: overrides.kind || 'manual',
        source: clipCaptureText(overrides.source || 'manual', PLUGIN_ISSUE_CAPTURE_EVIDENCE_LIMITS.source),
        excerpt,
        text: clipCaptureText(overrides.text || excerpt),
        description: clipCaptureText(overrides.description || '', PLUGIN_ISSUE_CAPTURE_EVIDENCE_LIMITS.description),
        relativePath: overrides.relativePath || '',
        startLine: overrides.startLine,
        endLine: overrides.endLine,
        input: clipOptionalCaptureText(overrides.input),
        observed: clipOptionalCaptureText(overrides.observed),
        expected: clipOptionalCaptureText(overrides.expected),
        mediaType: overrides.mediaType || 'text/plain',
        bytesBase64: overrides.bytesBase64 || '',
        previewUrl: overrides.previewUrl || '',
        snapshot: overrides.snapshot !== false,
        selected: overrides.selected !== false,
        redact: overrides.redact !== false,
        removed: false,
        expired: !!overrides.expired,
        revisionAtCapture: overrides.revisionAtCapture,
    };
}

export function proposedCaptureEvidence(seed = {}) {
    if (Array.isArray(seed.evidence) && seed.evidence.length) {
        return seed.evidence.map(item => emptyCaptureEvidence(item));
    }
    const excerpt = clipCaptureText(seed.excerpt || seed.message || seed.observed || '');
    if (!excerpt && !seed.bytesBase64 && !seed.relativePath) return [];
    const kind = seed.kind || (
        seed.source === 'conversation' ? 'message' :
        seed.source === 'review' ? 'review_excerpt' :
        seed.source === 'test' ? 'test_result' :
        seed.source === 'build' ? 'diagnostic' :
        seed.source === 'preview' ? 'diagnostic' :
        seed.source === 'screenshot' ? 'screenshot' : 'manual'
    );
    return [emptyCaptureEvidence({
        kind,
        source: pluginIssueCaptureSourceKey(seed),
        excerpt,
        text: excerpt,
        description: seed.description || meaningfulCaptureTitle(seed),
        relativePath: seed.file || seed.relativePath || '',
        startLine: seed.startLine,
        endLine: seed.endLine,
        input: seed.input,
        observed: seed.observed || excerpt,
        expected: seed.expected,
        mediaType: seed.mediaType,
        bytesBase64: seed.bytesBase64,
        previewUrl: seed.previewUrl,
        snapshot: seed.snapshot,
        revisionAtCapture: seed.revisionAtCapture,
    })];
}

export function draftFromCaptureSeed(seed = {}) {
    const file = String(seed.file || seed.relativePath || '').replace(/^\//, '');
    const path = file && isPluginIssueRelativePath(file) ? file : '';
    return {
        title: meaningfulCaptureTitle(seed),
        observed: ['test', 'build', 'conversation'].includes(seed.source) ? ''
            : safeBriefText(clipCaptureText(seed.observed || seed.excerpt || seed.message || '')),
        expected: clipCaptureText(seed.expected || ''),
        priority: seed.priority || 'normal',
        paths: path,
        dirty: false,
        commandId: null,
        expectedRevision: null,
        source: PLUGIN_ISSUE_CAPTURE_SOURCES.includes(seed.source) ? seed.source : 'manual',
    };
}

export function captureEvidencePreview(item) {
    if (!item || item.removed) return '';
    const raw = item.kind === 'screenshot'
        ? (item.description || 'Screenshot evidence')
        : (item.excerpt || item.text || '');
    return item.redact ? redactCaptureText(raw) : raw;
}

export function readPluginIssueCaptureIndex(workspace, storage = globalThis.localStorage) {
    try {
        const raw = storage?.getItem?.(pluginIssueCaptureKey(workspace));
        const parsed = raw ? JSON.parse(raw) : {};
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
}

export function writePluginIssueCaptureIndex(workspace, index, storage = globalThis.localStorage) {
    try {
        storage?.setItem?.(pluginIssueCaptureKey(workspace), JSON.stringify(index || {}));
    } catch { /* Capture links are local UI state and never store evidence bytes. */ }
}

export function linkedCaptureIssue(workspace, sourceKey, issues = [], storage = globalThis.localStorage) {
    const index = readPluginIssueCaptureIndex(workspace, storage);
    const linkedId = index[sourceKey]?.issueId;
    if (linkedId) {
        const found = issues.find(issue => issue.id === linkedId);
        if (found) return found;
    }
    return issues.find(issue => (issue.evidenceRefs || []).some(ref => ref.sourceKey === sourceKey)) || null;
}

export function rememberCaptureLink(workspace, sourceKey, issue, storage = globalThis.localStorage) {
    if (!sourceKey || !issue?.id) return;
    const index = readPluginIssueCaptureIndex(workspace, storage);
    index[sourceKey] = {issueId: issue.id, number: issue.number, title: issue.title};
    writePluginIssueCaptureIndex(workspace, index, storage);
}

export function captureReturnSnapshot(doc = globalThis.document) {
    const active = doc?.activeElement;
    const prompt = doc?.getElementById?.('prompt-input');
    const scroller = doc?.querySelector?.('[data-assistant-thread], [aria-label="Conversation history"], [aria-label="Plugin test output"], [aria-label="Plugin build output"]');
    return {
        active,
        prompt: prompt ? {value: prompt.value, start: prompt.selectionStart, end: prompt.selectionEnd} : null,
        scrollTop: scroller ? scroller.scrollTop : 0,
        scroller,
    };
}

export function requestOpenPluginIssue(workspace, issue, storage = globalThis.localStorage) {
    if (!workspace || !issue?.id) return;
    const current = readPluginIssuesUi(workspace, storage);
    writePluginIssuesUi(workspace, {
        ...current,
        surface: 'issues',
        selectedId: issue.id,
        pane: 'detail',
        composing: false,
        editing: false,
    }, storage);
    globalThis.dispatchEvent?.(new CustomEvent(PLUGIN_ISSUE_OPEN_EVENT, {
        detail: {workspace, issueId: issue.id},
    }));
}

export function restoreCaptureReturn(snapshot, doc = globalThis.document) {
    if (!snapshot) return;
    const prompt = doc?.getElementById?.('prompt-input');
    if (prompt && snapshot.prompt) {
        prompt.value = snapshot.prompt.value;
        prompt.dispatchEvent?.(new Event('input', {bubbles: true}));
        try { prompt.setSelectionRange(snapshot.prompt.start, snapshot.prompt.end); } catch { /* ignore */ }
    }
    if (snapshot.scroller) snapshot.scroller.scrollTop = snapshot.scrollTop || 0;
    snapshot.active?.focus?.({preventScroll: true});
}

export function pluginIssueCaptureCreatePayload(draft, commandId) {
    const payload = pluginIssueCreatePayload(draft, commandId);
    if (!payload.ok) return payload;
    if (draft.source && draft.source !== 'manual') payload.payload.source = draft.source;
    return payload;
}

export async function savePluginIssueCapture({
    draft, evidence = [], commandId, issueClient, evidenceClient, existingIssue, addEvidenceOnly,
}) {
    const issues = issueClient || defaultPluginIssuesClient();
    const evidenceApi = evidenceClient || defaultPluginIssueEvidenceClient();
    let issue = existingIssue || null;
    if (!addEvidenceOnly) {
        // A selected excerpt belongs to the attachment. Never duplicate it
        // in a shareable field when the developer omits or unlinks evidence.
        const derived = evidence.some(item => item && [item.observed, item.text, item.excerpt]
            .some(value => value && safeBriefText(value) === draft.observed));
        const payload = pluginIssueCaptureCreatePayload(derived ? {...draft, observed: ''} : draft, commandId);
        if (!payload.ok) return payload;
        const created = await issues.command(payload.payload);
        if (!created || created.ok === false) {
            return {ok: false, code: created?.code, error: created?.error || 'The issue could not be saved.', draft: true};
        }
        issue = created.issue;
    }
    if (!issue) return {ok: false, error: 'The issue could not be saved.', draft: true};
    const refreshed = await issues.command({op: 'get', id: issue.id});
    if (refreshed?.ok) issue = refreshed.issue;
    const kept = evidence.filter(item => item && !item.removed && item.selected !== false);
    for (const [index, item] of kept.entries()) {
        const text = item.redact ? redactCaptureText(item.text || item.excerpt || '') : (item.text || item.excerpt || '');
        const capture = {
            op: 'capture',
            commandId: evidenceCaptureCommandId(commandId, item, index),
            kind: item.kind,
            source: clipCaptureText(item.source || draft.source || 'manual', PLUGIN_ISSUE_CAPTURE_EVIDENCE_LIMITS.source),
            snapshot: item.snapshot !== false,
            issueId: issue.id,
            expectedRevision: issue.revision,
            description: item.description
                ? clipCaptureText(item.description, PLUGIN_ISSUE_CAPTURE_EVIDENCE_LIMITS.description)
                : undefined,
            excerpt: text ? clipCaptureText(text) : undefined,
            text: item.kind === 'screenshot' ? undefined : (text ? clipCaptureText(text) : undefined),
            bytesBase64: item.bytesBase64 || undefined,
            mediaType: item.mediaType || undefined,
            // Selected excerpts are snapshots, including unsaved editor findings.
            // A relativePath asks the host to read a file from disk instead.
            relativePath: (!text || item.snapshot === false) && item.relativePath &&
                isPluginIssueRelativePath(item.relativePath) ? item.relativePath : undefined,
            startLine: item.startLine,
            endLine: item.endLine,
            input: clipOptionalCaptureText(item.input),
            observed: clipOptionalCaptureText(item.observed),
            expected: clipOptionalCaptureText(item.expected),
            revisionAtCapture: item.revisionAtCapture,
        };
        const saved = await evidenceApi.command(capture);
        if (!saved || saved.ok === false) {
            return {
                ok: false,
                code: saved?.code,
                error: saved?.error || 'Evidence could not be saved. The draft is still here.',
                issue,
                draft: true,
            };
        }
        if (saved.issue) issue = saved.issue;
        else {
            const latest = await issues.command({op: 'get', id: issue.id});
            if (latest?.ok) issue = latest.issue;
        }
    }
    return {ok: true, issue, providerRequest: false, writeAuthority: false};
}

const captureListeners = new Set();
let captureRequest = null;

export function openPluginIssueCapture(seed) {
    captureRequest = {...seed, openedAt: Date.now()};
    for (const listener of captureListeners) listener(captureRequest);
    return captureRequest;
}

export function subscribePluginIssueCapture(callback) {
    captureListeners.add(callback);
    if (captureRequest) callback(captureRequest);
    return () => captureListeners.delete(callback);
}

export function currentPluginIssueCapture() {
    return captureRequest;
}

export function clearPluginIssueCapture() {
    captureRequest = null;
}
