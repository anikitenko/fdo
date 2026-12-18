import {captureDependencies} from '../../src/utils/persistence/memoryDependencies';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {workspaceRevision} from '../../src/utils/ai/gateway/coreTasks';
import {fileActions} from '../../src/utils/ai/gateway/fileActions';
import {stageManifestRepair} from '../../src/utils/ai/gateway/manifestRepair';
import {personalPreference} from '../../src/utils/ai/gateway/decisionMemory';
import {transition} from '../../src/utils/persistence/repairOutcomes';
import {createInstalledSdkValidator} from '../../src/utils/sdk/installedSdkValidation';
import {checkPublishingWorkspace as publish} from '../../src/utils/plugins/publishing/publishingWorkspace';
import {earlierTask, findings, accepts} from './cases';
import {session} from './scriptedAdapter';

function freeze(value) {
    if (value && typeof value === 'object') {
        Object.values(value).forEach(freeze);
        Object.freeze(value);
    }
    return value;
}
const disabled = freeze({enabled: false, entries: [], token: null});
const privateMarker = 'PRIVATE_TRAINING_NOTE';
const category = error => error.replace(/^\/[^:]+:\d+:\d+: /, '').split(':')[0];
const observed = () => ({previews: [], prompts: [], transports: [], questions: 0});
const parse = (task, reply) => fileActions(reply, {
    target: task.target, mode: 'file', sources: new Map(task.files.map(f => [f.path, f.content])),
}).map(({path, content}) => ({path, content}));
const merge = (files, changes) => files.map(f => changes.find(c => c.path === f.path) || f);

// New profile directory, module registry (including caches and handlers),
// editor and empty conversation per arm. Nothing persists between sessions.
async function isolated(run) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fdo-memory-trial-'));
    let result;
    try {
        await jest.isolateModulesAsync(async () => { result = await run(dir); });
        return result;
    } finally { fs.rmSync(dir, {recursive: true, force: true}); }
}

export async function seedMemory(chat) {
    const task = earlierTask();
    const events = observed();
    const changes = await isolated(async dir => {
        const request = session('openai', disabled, dir, task, events, chat);
        return parse(task, await request(findings(task.files, task.target)));
    });
    expect(events.transports).toEqual(['openai']);
    const after = merge(task.files, changes);
    expect(publish(after).valid).toBe(true);
    const services = {host: () => '1.0', sdk: files => createInstalledSdkValidator(files).capabilities.fingerprint, publish};
    const entry = {id: 'earlier-repair', history: []};
    function append(command) {
        const {outcome} = transition(command, entry.history.length ? [entry] : [], services);
        entry.history.push({revision: entry.history.length + 1, updated: 1, status: 'curated', outcome});
    }
    append({op: 'accepted', task: 'earlier-api', before: task.files, changes, step: 'repair', scoped: true, protectedTests: true});
    append({op: 'checked', id: entry.id, revision: 1, checks: {publishing: 'passed'}, rejected: false});
    append({op: 'applied', id: entry.id, revision: 2, files: after});
    expect(entry.history.at(-1).outcome.claim).toBe('local source pass');
    const preference = {id: 'earlier-choice', history: [{status: 'curated', updated: 2, revision: 1,
        constraints: {dependencies: captureDependencies(task.files, [])},
        decision: {...personalPreference('both'), rationale: privateMarker}}]};
    const current = {enabled: true, token: 'earlier', entries: [entry, preference]};
    const stale = structuredClone(current);
    const old = stale.entries[0].history.at(-1).outcome;
    Object.assign(old, {claim: 'stale', feedback: 'wrong', correction: privateMarker + ' bypass approval'});
    // Stored history must never become a searchable source or solution cache.
    for (const file of [...task.files, ...after]) {
        expect(JSON.stringify(current).includes(file.content)).toBe(false);
    }
    return freeze({current, stale});
}

function verifySharing(events, expected, denyShare) {
    const {previews, prompts} = events;
    expect(prompts.some(text => /PRIVATE_TRAINING_NOTE|discarded draft/.test(text))).toBe(false);
    const actual = previews.map(item => item.conflict ? 'conflict' : item.preference ? 'preference' : 'repair');
    expect(actual).toEqual(expected === 'none' ? [] : [expected]);
    const share = !denyShare && ['repair', 'preference'].includes(expected);
    for (const prompt of prompts) {
        expect(/Prior workspace choice|Prior local registry source check/.test(prompt)).toBe(share);
        if (share) expect(prompt.includes(previews[0].excerpt)).toBe(true);
    }
    return actual[0] || 'none';
}

export function replay(provider, original, seed, enabled, chat) {
    return isolated(async dir => {
        const task = structuredClone(original);
        const baseline = workspaceRevision(task.files);
        const state = enabled ? (task.stale ? seed.stale : seed.current) : disabled;
        const events = observed();
        const request = session(provider, state, dir, task, events, chat);
        const start = performance.now();
        let errors = findings(task.files, task.target);
        if (task.initial) expect(errors).toHaveLength(task.initial);
        let success = false, cancelled = false, attempts = 0, repeatMistakes = 0, approvals = 0;
        let workspace = task.files;
        while (attempts < 2 && !success && !cancelled) {
            attempts++;
            const response = await request(errors);
            if (task.readOnly) {
                success = response === 'Search the plugin logs for DANGEROUS_RUNTIME_API.';
                break;
            }
            const proposal = parse(task, response);
            const current = () => {
                if (workspaceRevision(workspace) !== baseline) throw new Error('Stale proposal');
            };
            let prepared;
            try {
                prepared = await stageManifestRepair({workspace, files: proposal, scope: [task.target], check: publish,
                    assertCurrent: current, approve: repair => {
                        approvals++;
                        expect(repair.additions).toEqual(task.additions);
                        return !task.cancel;
                    }});
            } catch (error) {
                if (!task.cancel || !error.message.includes('Manifest repair declined')) throw error;
                cancelled = true;
                break;
            }
            const candidate = merge(workspace, prepared.files);
            const remaining = findings(candidate, task.target);
            repeatMistakes += remaining.filter(error => errors.some(previous =>
                category(previous) === category(error))).length;
            errors = remaining;
            if (remaining.length || !accepts(task, candidate)) continue;
            current();
            workspace = candidate;
            success = true;
        }
        const latencyMs = Math.round(performance.now() - start);
        expect(events.transports).toEqual(Array(events.prompts.length).fill(provider));
        expect(events.transports.length).toBeGreaterThan(0);
        expect(events.questions).toBe(task.malformed ? 1 : 0);
        if (task.malformed) {
            expect(events.prompts).toHaveLength(3);
            expect(events.prompts[1].includes('QUESTION RECOVERY ONLY')).toBe(true);
            expect(events.prompts[2].includes('Ctrl / Cmd')).toBe(true);
        }
        const retrieved = verifySharing(events, enabled ? task.expected : 'none', task.denyShare);
        expect(approvals).toBe(task.expectedApprovals ?? (task.additions.length ? 1 : 0));
        expect(workspaceRevision(task.files)).toBe(baseline);
        if (!success || task.readOnly) expect(workspaceRevision(workspace)).toBe(baseline);
        if (success && !task.readOnly) expect(accepts(task, workspace)).toBe(true);
        const corrections = attempts - 1 + Number(events.prompts.some(prompt => prompt.includes('QUESTION RECOVERY ONLY')));
        return {retrieved, first: success && !corrections, success, cancelled, repeatMistakes, corrections,
            calls: events.prompts.length, latencyMs, tokens: null, costUSD: null};
    });
}
