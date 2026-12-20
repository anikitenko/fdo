// Load and migrate plugin-issue store files. A failed migration leaves the
// previous bytes untouched and never reports a successful save.

import fs from 'node:fs';
import {
    PLUGIN_ISSUE_SCHEMA_VERSION,
} from './pluginIssueContract.js';
import {
    checksumPluginIssueEnvelope,
    emptyPluginIssueEnvelope,
    validatePluginIssueEnvelope,
} from './pluginIssueSchema.js';

function fail(error) {
    return {ok: false, error};
}

function readJson(file) {
    const raw = fs.readFileSync(file, 'utf8');
    return JSON.parse(raw);
}

function migrateLegacyEnvelope(raw, storeKey) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    if (raw.schema !== undefined && raw.schema !== PLUGIN_ISSUE_SCHEMA_VERSION) return null;
    const candidate = {
        schema: PLUGIN_ISSUE_SCHEMA_VERSION,
        storeKey,
        nextNumber: raw.nextNumber,
        issues: raw.issues,
        receipts: raw.receipts && typeof raw.receipts === 'object' ? raw.receipts : {},
    };
    return validatePluginIssueEnvelope(candidate, storeKey);
}

export function loadPluginIssueEnvelope(file, storeKey) {
    if (!fs.existsSync(file)) {
        return {ok: true, envelope: emptyPluginIssueEnvelope(storeKey), migrated: false, created: true};
    }
    let raw;
    try {
        raw = readJson(file);
    } catch {
        return fail('The saved plugin issues could not be read. Previous data was kept.');
    }

    if (raw && typeof raw === 'object' && raw.data && raw.checksum) {
        if (raw.checksum !== checksumPluginIssueEnvelope(raw.data)) {
            return fail('The saved plugin issues failed an integrity check. Previous data was kept.');
        }
        const current = validatePluginIssueEnvelope(raw.data, storeKey);
        if (current) return {ok: true, envelope: current, migrated: false, created: false};
        if (raw.data?.schema === PLUGIN_ISSUE_SCHEMA_VERSION) {
            return fail('The saved plugin issues are invalid. Previous data was kept.');
        }
    }

    const migrated = migrateLegacyEnvelope(raw?.data || raw, storeKey);
    if (!migrated) {
        return fail('The saved plugin issues could not be migrated. Previous data was kept.');
    }
    return {ok: true, envelope: migrated, migrated: true, created: false};
}
