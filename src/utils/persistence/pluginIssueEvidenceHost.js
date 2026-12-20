// Host checks for plugin-issue evidence. Paths stay inside the bound plugin
// workspace. Copied text and image metadata stay evidence, never instructions.

import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {maskPromptSecrets} from '../ai/gateway/promptSecrets.js';
import {MAX_IMAGE_BYTES, MAX_REFERENCE_BYTES, textExtensions} from '../ai/gateway/messageContext.js';
import {
    PLUGIN_ISSUE_EVIDENCE_IMAGE_TYPES,
    PLUGIN_ISSUE_EVIDENCE_LIMITS,
    isPluginIssueEvidenceRelativePath,
} from './pluginIssueEvidenceContract.js';

const TEXT_EXTENSIONS = new Set(textExtensions.split(',').map(item => item.trim().toLowerCase()).filter(Boolean));
const ABSOLUTE_PATH = /(?:^|[\s"'`=(])(?:\/(?:home|Users|usr|var|tmp|opt|private|etc)\/[^\s"'`]+|[A-Za-z]:\\[^\s"'`]+|\\\\[^\s"'`]+)/g;

export const EVIDENCE_IMAGE_BYTE_LIMIT = Math.min(MAX_IMAGE_BYTES, PLUGIN_ISSUE_EVIDENCE_LIMITS.imageBytes);
export const EVIDENCE_TEXT_BYTE_LIMIT = Math.min(MAX_REFERENCE_BYTES, PLUGIN_ISSUE_EVIDENCE_LIMITS.textBytes);

export function hashEvidenceBytes(bytes) {
    return createHash('sha256').update(bytes).digest('hex');
}

export function decodeEvidenceBase64(value) {
    if (typeof value !== 'string' || !value) return null;
    try {
        const bytes = Buffer.from(value, 'base64');
        if (!bytes.length) return null;
        return bytes;
    } catch {
        return null;
    }
}

function startsWith(bytes, signature) {
    if (bytes.length < signature.length) return false;
    return signature.every((value, index) => bytes[index] === value);
}

export function detectEvidenceMediaType(bytes, hintedType, fileName) {
    if (!bytes || !bytes.length) return {ok: false, error: 'Evidence content is empty.'};
    if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
        if (bytes.length > EVIDENCE_IMAGE_BYTE_LIMIT) {
            return {ok: false, limit: true, error: 'That image exceeds the 5 MB evidence limit.'};
        }
        return {ok: true, mediaType: 'image/png', family: 'image'};
    }
    const imageType = startsWith(bytes, [0xff, 0xd8, 0xff]) ? 'image/jpeg'
        : startsWith(bytes, [0x47, 0x49, 0x46, 0x38]) ? 'image/gif'
            : (bytes.length >= 12 && startsWith(bytes, [0x52, 0x49, 0x46, 0x46])
                && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50)
                ? 'image/webp' : null;
    if (imageType) {
        if (bytes.length > EVIDENCE_IMAGE_BYTE_LIMIT) {
            return {ok: false, limit: true, error: 'That image exceeds the 5 MB evidence limit.'};
        }
        return {ok: true, mediaType: imageType, family: 'image'};
    }
    const head = bytes.subarray(0, Math.min(bytes.length, 256)).toString('utf8').trimStart().toLowerCase();
    if (head.startsWith('<svg') || head.startsWith('<?xml') && head.includes('<svg')
        || hintedType === 'image/svg+xml' || String(fileName || '').toLowerCase().endsWith('.svg')) {
        return {ok: false, unsupported: true, error: 'SVG and other scriptable images are not supported as evidence.'};
    }
    if (typeof hintedType === 'string' && hintedType.startsWith('image/')
        && !PLUGIN_ISSUE_EVIDENCE_IMAGE_TYPES.includes(hintedType)) {
        return {ok: false, unsupported: true, error: 'That image type is not supported as evidence.'};
    }
    if (bytes.length > EVIDENCE_TEXT_BYTE_LIMIT) {
        return {ok: false, limit: true, error: 'That text evidence exceeds the 256 KB limit.'};
    }
    if (bytes.includes(0)) {
        return {ok: false, unsupported: true, error: 'Binary evidence must be a supported image.'};
    }
    const text = bytes.toString('utf8');
    if (Buffer.byteLength(text, 'utf8') !== bytes.length) {
        return {ok: false, error: 'Text evidence must be valid UTF-8.'};
    }
    if (fileName) {
        const lower = String(fileName).toLowerCase();
        const allowed = [...TEXT_EXTENSIONS].some(ext => lower.endsWith(ext));
        if (!allowed) return {ok: false, unsupported: true, error: 'Choose a UTF-8 text, code, log or Markdown file.'};
    }
    return {ok: true, mediaType: hintedType && hintedType.startsWith('text/') ? hintedType : 'text/plain', family: 'text', text};
}

export function extractImageMetadataText(bytes, mediaType) {
    if (!bytes || mediaType !== 'image/png' || bytes.length < 16) return undefined;
    const chunks = [];
    let offset = 8;
    while (offset + 12 <= bytes.length) {
        const length = bytes.readUInt32BE(offset);
        const type = bytes.subarray(offset + 4, offset + 8).toString('latin1');
        const dataStart = offset + 8;
        const dataEnd = dataStart + length;
        if (dataEnd + 4 > bytes.length) break;
        if (type === 'tEXt' || type === 'iTXt' || type === 'zTXt') {
            const raw = bytes.subarray(dataStart, dataEnd).toString('latin1').replace(/\0/g, ' ').trim();
            if (raw) chunks.push(raw);
        }
        if (type === 'IEND') break;
        offset = dataEnd + 4;
    }
    if (!chunks.length) return undefined;
    return chunks.join('\n').slice(0, PLUGIN_ISSUE_EVIDENCE_LIMITS.metadata);
}

function inside(root, target) {
    const relative = path.relative(root, target);
    return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

export function resolveWorkspaceEvidencePath(home, relativePath) {
    if (typeof home !== 'string' || !home.trim()) {
        return {ok: false, error: 'Open this plugin in its desktop editor to manage evidence.'};
    }
    if (!isPluginIssueEvidenceRelativePath(relativePath)) {
        return {ok: false, error: 'Evidence paths must stay inside the bound plugin workspace.'};
    }
    let root;
    try {
        root = fs.realpathSync(home);
    } catch {
        return {ok: false, missing: true, error: 'The plugin workspace is unavailable.'};
    }
    const destination = path.resolve(root, relativePath);
    if (!inside(root, destination)) {
        return {ok: false, error: 'Evidence paths must stay inside the bound plugin workspace.'};
    }
    let component = root;
    for (const part of relativePath.split(/[\\/]/)) {
        component = path.join(component, part);
        if (!fs.existsSync(component)) {
            return {ok: false, missing: true, relativePath, error: 'That evidence source is missing.'};
        }
        let stat;
        try {
            stat = fs.lstatSync(component);
        } catch {
            return {ok: false, unavailable: true, error: 'That evidence source is unavailable.'};
        }
        if (stat.isSymbolicLink()) {
            return {ok: false, error: 'Evidence paths cannot follow symbolic links.'};
        }
    }
    let real;
    try {
        real = fs.realpathSync(destination);
    } catch {
        return {ok: false, unavailable: true, error: 'That evidence source is unavailable.'};
    }
    if (!inside(root, real)) {
        return {ok: false, error: 'Evidence paths must stay inside the bound plugin workspace.'};
    }
    let stat;
    try {
        stat = fs.lstatSync(real);
    } catch {
        return {ok: false, unavailable: true, error: 'That evidence source is unavailable.'};
    }
    if (!stat.isFile()) {
        return {ok: false, error: 'Evidence sources must be regular files.'};
    }
    return {ok: true, absolutePath: real, relativePath, size: stat.size};
}

export function readWorkspaceEvidenceFile(home, relativePath) {
    const resolved = resolveWorkspaceEvidencePath(home, relativePath);
    if (!resolved.ok) return resolved;
    if (resolved.size > Math.max(EVIDENCE_IMAGE_BYTE_LIMIT, EVIDENCE_TEXT_BYTE_LIMIT)) {
        return {ok: false, limit: true, error: 'That evidence file exceeds the host size limit.'};
    }
    try {
        const bytes = fs.readFileSync(resolved.absolutePath);
        return {ok: true, bytes, relativePath: resolved.relativePath, size: bytes.length};
    } catch {
        return {ok: false, unavailable: true, error: 'That evidence source is unavailable.'};
    }
}

export function sliceFileRange(text, startLine, endLine) {
    if (!startLine && !endLine) return text;
    const lines = String(text).split(/\n/);
    const start = Math.max(1, startLine || 1);
    const end = Math.min(lines.length, endLine || lines.length);
    if (start > end) return '';
    return lines.slice(start - 1, end).join('\n');
}

export function clipEvidenceText(text, limit = PLUGIN_ISSUE_EVIDENCE_LIMITS.excerpt) {
    if (typeof text !== 'string') return undefined;
    if (text.length <= limit) return text;
    return text.slice(0, limit);
}

export function stripAbsoluteDevicePaths(text) {
    if (typeof text !== 'string' || !text) return text;
    return text.replace(ABSOLUTE_PATH, match => match.replace(/[^\s"'`=(]+$/, '[FDO_PATH]'));
}

export function redactEvidenceText(text, {fullLogs = false} = {}) {
    if (typeof text !== 'string') return text;
    let next = maskPromptSecrets(text);
    next = stripAbsoluteDevicePaths(next);
    const limit = fullLogs ? PLUGIN_ISSUE_EVIDENCE_LIMITS.excerpt : PLUGIN_ISSUE_EVIDENCE_LIMITS.shareExcerpt;
    if (next.length > limit) {
        next = next.slice(0, limit) + '\n[FDO_TRUNCATED]';
    }
    return next;
}

export function inspectLiveEvidenceSource(home, record) {
    if (!record || record.snapshot || !record.relativePath) {
        return {status: record?.omitted ? 'omitted' : 'available'};
    }
    const resolved = resolveWorkspaceEvidencePath(home, record.relativePath);
    if (!resolved.ok) {
        if (resolved.missing) return {status: 'moved', error: resolved.error};
        if (resolved.unavailable) return {status: 'unavailable', error: resolved.error};
        return {status: 'unsupported', error: resolved.error};
    }
    if (resolved.size > Math.max(EVIDENCE_IMAGE_BYTE_LIMIT, EVIDENCE_TEXT_BYTE_LIMIT)) {
        return {status: 'unavailable', error: 'That evidence file exceeds the host size limit.'};
    }
    let bytes;
    try {
        bytes = fs.readFileSync(resolved.absolutePath);
    } catch {
        return {status: 'unavailable', error: 'That evidence source is unavailable.'};
    }
    const detected = detectEvidenceMediaType(bytes, record.mediaType, record.relativePath);
    if (!detected.ok) {
        return {status: detected.unsupported ? 'unsupported' : 'unavailable', error: detected.error};
    }
    let currentBytes = bytes;
    if (detected.family === 'text' && (record.startLine || record.endLine || record.kind === 'file_range')) {
        currentBytes = Buffer.from(sliceFileRange(detected.text, record.startLine, record.endLine), 'utf8');
    }
    const currentHash = hashEvidenceBytes(currentBytes);
    if (currentHash !== record.contentHash) {
        return {
            status: 'changed',
            currentHash,
            currentBytes,
            error: 'The live source changed. Choose whether to keep the stored snapshot or replace it.',
        };
    }
    return {status: 'available', currentHash};
}

export function buildSharePreviewItem(record, bytes, previewText) {
    const included = record.shareIncluded === true;
    const redact = record.shareRedact !== false;
    const rawText = typeof previewText === 'string' ? previewText : '';
    const redactedText = redact ? redactEvidenceText(rawText) : clipEvidenceText(rawText, PLUGIN_ISSUE_EVIDENCE_LIMITS.shareExcerpt);
    return {
        id: record.id,
        kind: record.kind,
        included,
        redact,
        localOnly: !included,
        mediaType: record.mediaType,
        description: record.description,
        text: included ? redactedText : undefined,
        omittedFields: included ? [] : ['bytes', 'text', 'metadata', 'paths'],
        redactions: included && redact ? ['credentials', 'absolute device paths', 'full logs'] : [],
        byteLength: included && bytes ? bytes.length : 0,
        ...{
            instructions: false,
            writeAuthority: false,
            providerRequest: false,
        },
    };
}
