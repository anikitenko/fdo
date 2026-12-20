// Host-owned draft generations for plugin issue and evidence stores.
// A reusable draft name is not a store key. Safe release ID archives the
// renderer workspace only, so a later draft with the same name must receive
// a new persisted generation. Resume without a template keeps the current one.

import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {writeAtomicJson} from './atomicJsonFile.js';
import {PLUGIN_ISSUE_STORE_DIRNAME, pluginIssueDraftId} from './pluginIssueContract.js';

const GENERATIONS_FILE = 'draft-generations.json';

function generationsPath(userDataRoot) {
    return path.join(userDataRoot, PLUGIN_ISSUE_STORE_DIRNAME, GENERATIONS_FILE);
}

function readGenerations(userDataRoot) {
    try {
        const parsed = JSON.parse(fs.readFileSync(generationsPath(userDataRoot), 'utf8'));
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
        return {};
    }
}

export function resolvePluginIssueDraftGeneration(userDataRoot, draftName, fresh = false) {
    const id = pluginIssueDraftId(draftName);
    if (!id || typeof userDataRoot !== 'string' || !userDataRoot.trim()) return null;
    const generations = readGenerations(userDataRoot);
    const existing = typeof generations[id] === 'string' ? generations[id].trim() : '';
    if (existing && !fresh) return existing;
    const generation = randomUUID();
    generations[id] = generation;
    writeAtomicJson(generationsPath(userDataRoot), generations);
    return generation;
}
