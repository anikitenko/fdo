import {createHash} from 'node:crypto';
import {z} from 'zod';
import {parseCodexSkill} from '../codex/codexSkills';
import {readSkillFingerprint} from '../../sdk/pluginGuideFingerprint';
import {readPluginAcceptanceCriteria, validatePluginAcceptanceCriteria} from '../../plugins/authoring/pluginAcceptanceCriteria';
import {evidenceGraph} from '../../persistence/evidenceLineage';
import {dependencyIndex} from '../../persistence/memoryDependencies';
import {registryPolicyRevision} from '../../persistence/repairOutcomes';
import {workspaceRevision} from './coreTasks';
import {shortcutLabels} from './decisionMemory';
import {shortcutInstruction, agentsScope} from './codingReferences';

class GuidanceError extends Error {
    name = 'GuidanceError';
}

const command = z.strictObject({
    op: z.literal('guidance'), token: z.uuid(), id: z.uuid().optional(), assistantId: z.string().max(256).optional(),
    files: z.array(z.strictObject({path: z.string().startsWith('/').max(4096), content: z.string()})).max(4096),
    destination: z.enum(['workspace', 'plugin', 'skill']), reverse: z.boolean(), detailed: z.boolean(),
});
const paths = {workspace: '/AGENTS.md', plugin: '/SKILL.md', skill: 'fdo-publishing-check/SKILL.md'};
const digest = (before, rule) => createHash('sha256').update(JSON.stringify([before, rule])).digest('hex');
const current = entry => entry.history.at(-1);
const stale = 'Evidence or destination changed. Review the current workspace again.';
const unavailable = 'Current verified evidence is required. Keep this lesson private until it is checked again.';
const publishing = 'Run fdo validate . --publishing --json before publishing.';

// Only closed, editable choices reach a diff. Never interpolate private notes,
// diagnostic strings, task identifiers, provider settings or old approvals.
function instruction(shortcut, detailed) {
    const rule = shortcut ? shortcutLabels[shortcut] + ' for keyboard shortcuts.' : publishing;
    if (!detailed) return rule;
    return rule + (shortcut ? ' Verify the visible labels in the plugin tests.' :
        ' Resolve remaining registry findings and rerun the check before release.');
}

function skillDraft(rule) {
    return parseCodexSkill(['---', 'name: fdo-publishing-check',
        'description: Verify local FDO plugin registry source rules before publishing.', '---', '',
        rule, 'Report the result locally. Signing and uploading require separate authorization.', ''].join('\n')).content;
}

// The project records the exact approved addition. The digest binds reversal
// to the previous file. A marker grants no rights and supplies no evidence.
function addition(before, rule) {
    const newline = before.includes('\r\n') ? '\r\n' : '\n';
    return ['', '', '<!-- fdo-guidance-v1 ' + digest(before, rule) + ' -->', '- ' + rule, ''].join(newline);
}

function reversal(content, destination) {
    const options = destination === 'plugin' ? Object.keys(shortcutLabels) : [null];
    for (const shortcut of options) {
        for (const detail of [false, true]) {
            const rule = instruction(shortcut, detail);
            const before = content.slice(0, -addition(content.includes('\r\n') ? '\r\n' : '', rule).length);
            const delta = addition(before, rule);
            if (before + delta === content) return delta;
        }
    }
    throw new GuidanceError('No unchanged reviewed addition at the end of this file.');
}

function existingRule(files, shortcut) {
    const matches = [];
    for (const file of files) {
        const nested = ![paths.workspace, paths.plugin].includes(file.path);
        if (nested && !agentsScope(file.path, [file.path])) continue;
        for (const [index, line] of file.content.split('\n').entries()) {
            const label = shortcutInstruction(line);
            const check = /\bfdo\s+validate\b.*--publishing\b|\b(?:run|require|skip|avoid)\b.*\b(?:publishing|registry source) check\b/i.test(line);
            if (shortcut ? !label : !check) continue;
            const conflict = /\b(?:never|skip|avoid|do not|don't)\b/i.test(line) || !!shortcut && label !== shortcut;
            // Display a normalized rule and local location, never arbitrary line text.
            if (nested && !conflict) continue;
            matches.push({conflict, location: (nested ? 'Nested AGENTS.md' : file.path) + ' line ' + (index + 1),
                rule: shortcut ? shortcutLabels[label] : publishing});
        }
    }
    return matches.find(item => item.conflict) || matches[0];
}

function evidenceFor(entry, state, files, services, capabilities, assistantId) {
    const last = current(entry);
    const {outcome, decision, constraints} = last;
    const host = services.host();
    const sdk = capabilities.fingerprint;
    const skills = assistantId && outcome ? services.skills(assistantId) : [];
    if (outcome?.lineage?.external || !skills || !sdk || last.status !== 'curated') throw new GuidanceError(unavailable);
    const index = dependencyIndex({files, targets: [], skills, capabilities});
    const compatible = record => record?.sdk === sdk && record.host === host && record.policy === registryPolicyRevision;
    const evidence = {host, sdk, policy: registryPolicyRevision, revision: last.revision,
        successes: [], exceptions: [], failed: 0};
    if (decision?.kind === 'decision' && decision.shortcut) {
        if (!compatible(constraints) || index.check(constraints.dependencies, true) ||
            entry.links.some(link => link.relation === 'contradicts')) throw new GuidanceError(unavailable);
        return {...evidence, shortcut: decision.shortcut};
    }
    const candidate = workspaceRevision(files);
    const graph = evidenceGraph(state.entries, {capacity: state.capacity});
    function verified(item) {
        const {outcome: result, status} = current(item);
        if (result?.lineage?.external || status !== 'curated' || result?.claim !== 'local source pass' || !result.checked || !result.applied ||
            result.rejected || result.reversal || result.initial <= 0 || result.remaining !== 0 ||
            result.checks.publishing !== 'passed' || Object.values(result.checks).includes('failed') ||
            result.candidate !== candidate || !compatible(result)) return false;
        // Phase 14 matches the original failing files for retrieval. Promotion
        // requires the exact applied workspace instead, including tests and guides.
        return graph.available(item) && !index.checkSdk(result.dependencies) &&
            index.sameSkills(result.dependencies.skills);
    }
    if (!verified(entry) || !services.publish(files).valid) throw new GuidanceError(unavailable);
    const candidates = [];
    for (const item of state.entries) {
        const {outcome: result, revision, status} = current(item);
        if (!result || status !== 'curated') continue;
        const ref = item.id.slice(0, 8) + ' v' + revision;
        if (result.task === outcome.task && (result.rejected || Object.values(result.checks).includes('failed'))) {
            evidence.failed++;
            evidence.exceptions.push(ref + ' · failed or rejected');
            continue;
        }
        if (result.change !== outcome.change || result.sourceRevision !== outcome.sourceRevision) continue;
        if (!verified(item)) evidence.exceptions.push(ref + ' · excluded from confirmation');
        else candidates.push(item);
    }
    const summary = graph.summary(candidates);
    evidence.successes = summary.roots.map(ref => ref.id.slice(0, 8) + ' v' + ref.revision);
    evidence.uses = summary.uses;
    evidence.validations = summary.validations.length;
    for (const ref of summary.unresolved) {
        evidence.exceptions.push(ref.id.slice(0, 8) + ' v' + ref.revision + ' · no qualifying origin');
    }
    return evidence;
}

export function proposeGuidance(input, state, services) {
    const parsed = command.safeParse(input);
    if (!parsed.success || !state?.enabled || state.error || state.token !== input.token) throw new GuidanceError(stale);
    const {files, destination, id, detailed, reverse, assistantId} = parsed.data;
    if (new Set(files.map(file => file.path)).size !== files.length) throw new GuidanceError(stale);
    const validator = services.validator(files);
    const path = paths[destination];
    const target = files.find(file => file.path === path);
    if (files.some(file => file.path !== path && file.path.toLowerCase() === path.toLowerCase())) throw new GuidanceError(stale);
    const base = {path, destination, reverse, workspace: workspaceRevision(files), sdk: validator.capabilities.fingerprint};
    let delta, evidence;
    if (reverse) {
        if (!target || destination === 'skill') throw new GuidanceError(stale);
        delta = reversal(target.content, destination);
    } else {
        const entry = state.entries.find(item => item.id === id);
        if (!entry) throw new GuidanceError(stale);
        evidence = evidenceFor(entry, state, files, services, validator.capabilities, assistantId);
        const shortcut = evidence.shortcut;
        if (shortcut ? destination !== 'plugin' : destination === 'plugin') throw new GuidanceError(unavailable);
        const rule = instruction(shortcut, detailed);
        if (destination === 'skill') {
            const draft = skillDraft(rule);
            if (validator({path: '/SKILL.md', content: draft}).length) throw new GuidanceError(unavailable);
            return {...base, evidence, delta: draft, draftOnly: true};
        }
        const existing = existingRule(files, shortcut);
        if (existing) return {...base, evidence, existing};
        delta = addition(target?.content || '', rule);
    }
    const result = {...base, evidence, delta};
    if (!target) return {...result, draftOnly: true};
    const content = reverse ? target.content.slice(0, -delta.length) : target.content + delta;
    const candidate = files.map(file => file === target ? {path, content} : file);
    const guide = candidate.find(file => file.path === paths.plugin);
    if (guide) {
        const stamp = readSkillFingerprint(guide.content);
        if (validator(guide).length || (guide.content.includes('fdo-sdk-fingerprint') && stamp !== base.sdk) || validatePluginAcceptanceCriteria(candidate).length) {
            throw new GuidanceError('Review the plugin guide and its installed SDK compatibility before continuing.');
        }
        if (destination === 'plugin') {
            const criteria = readPluginAcceptanceCriteria(guide.content);
            if (!criteria.length || stamp !== base.sdk) return {...result, draftOnly: true};
            if (JSON.stringify(criteria) !== JSON.stringify(readPluginAcceptanceCriteria(target.content))) throw new GuidanceError(stale);
            result.criteria = criteria.length;
        }
    }
    return {...result, draftOnly: false};
}
