import {maskPromptSecrets} from '../ai/gateway/promptSecrets.js';
export const excerptLimits = Object.freeze({excerpt: 8000, shareExcerpt: 2000});

const ABSOLUTE_PATH = /(?:^|[\s"'`=(])(?:\/(?:home|Users|usr|var|tmp|opt|private|etc)\/[^\s"'`]+|[A-Za-z]:\\[^\s"'`]+|\\\\[^\s"'`]+)/g;

export function stripAbsoluteDevicePaths(text) {
    if (typeof text !== 'string' || !text) return text;
    return text.replace(ABSOLUTE_PATH, match => match.replace(/[^\s"'`=(]+$/, '[FDO_PATH]'));
}

export function redactEvidenceText(text, {fullLogs = false} = {}) {
    if (typeof text !== 'string') return text;
    let next = maskPromptSecrets(text);
    next = stripAbsoluteDevicePaths(next);
    const limit = fullLogs ? excerptLimits.excerpt : excerptLimits.shareExcerpt;
    if (next.length > limit) {
        next = next.slice(0, limit) + '\n[FDO_TRUNCATED]';
    }
    return next;
}

export function safeBriefText(text) {
    return stripAbsoluteDevicePaths(maskPromptSecrets(text));
}
