import {destination, modelKey, providerProfile, fitsStep} from './providerProfile';
import {evaluateCandidates} from './candidateReview';
import {renderFiles} from './fileActions';
import {parseAiWorkspacePlanResponse} from '../../../components/editor/utils/aiCodingAgentPlanResponse';

const label = a => (a.name || a.provider) + ' (' + a.provider + ' · ' + a.model + ')';

export function reviewPolicy(primary) {
    const policy = primary.routing;
    if (policy?.enabled !== true || !policy.mode || policy.mode === 'fallback') return null;
    const limit = {reviewer: 1, consensus: 2}[policy.mode];
    if (!Number.isInteger(limit) || policy.primary !== destination(primary) ||
        !Array.isArray(policy.chain) || !policy.chain.length || policy.chain.length > limit) {
        throw new Error('Select and approve the review providers again.');
    }
    return policy;
}

// Re-read effective permissions at dispatch, after preflight and before release.
// Only the main process resolves credentials. Renderer data merely pins records.
export function authorizedPeers({primary, policy, configured, resolve, restricted, localOnly, assertActive}) {
    const used = new Set([modelKey(primary)]);
    return policy.chain.map((id, index) => {
        function check(requirements) {
            assertActive();
            const list = configured();
            const owner = list.find(a => destination(a) === policy.primary);
            const record = list.find(a => destination(a) === id);
            const local = localOnly() || policy.localOnly || owner?.localOnly;
            if (!owner || owner.disabled || owner.enabled === false || restricted(owner) ||
                (local && !providerProfile(owner).local) || !record || restricted(record) ||
                !fitsStep(providerProfile(record), {...requirements, localOnly: local})) {
                throw new Error('The approved review destination is unavailable or incompatible. Check sharing settings and context limits.');
            }
            return record;
        }
        const minimal = {outputTokens: 1, inputBytes: 0};
        const record = check(minimal);
        if (used.has(modelKey(record))) throw new Error('Choose distinct models for independent review.');
        used.add(modelKey(record));
        return {name: (policy.mode === 'reviewer' ? 'Reviewer' : 'Candidate ' + (index + 2)) + ' · ' + label(record),
            verify: (requirements = minimal) => check(requirements),
            resolve: requirements => {
                const assistant = resolve(check(requirements));
                if (!assistant || destination(assistant) !== id || !fitsStep(providerProfile(assistant), requirements)) {
                    throw new Error('Review provider configuration changed.');
                }
                return assistant;
            }};
    });
}

// Selection-based comparison must reconstruct a single full file. Use
// the same precondition at admission and when assembling peer candidates.
export function reviewSelectionIndex(original, source) {
    const index = original?.indexOf(source);
    if (!source || index == null || index < 0 || original.lastIndexOf(source) !== index)
        throw new Error('Select a unique range or the complete file for independent review.');
    return index;
}

export async function reviewResponse({primary, policy, mode, target, source, workspace, content, direct, scope, ...options}) {
    const parsed = direct ? {files: [direct]} : parseAiWorkspacePlanResponse(content);
    if (parsed.invalidPaths?.length || !parsed.files.length) {
        if (!target && !scope && !parsed.invalidPaths?.length) return {content};
        throw new Error('No complete candidate was available for review. No changes were applied.');
    }
    const sources = new Map(workspace.map(f => [f.path, f.content]));
    const paths = parsed.files.map(file => file.path);
    if (new Set(paths).size !== paths.length || (target && (paths.length !== 1 || paths[0] !== target)) ||
        scope && paths.some(path => !scope.includes(path))) throw new Error('Candidate is outside the task scope.');
    let prefix = '', suffix = '';
    if (mode === 'selection') {
        const original = sources.get(target);
        const index = reviewSelectionIndex(original, source);
        prefix = original.slice(0, index);
        suffix = original.slice(index + source.length);
    }
    const fixedPaths = paths.filter(path => /\/SKILL\.md$/i.test(path));
    const files = parsed.files.map(({path, content}) => ({path, content: prefix + content + suffix}));
    const result = await evaluateCandidates({...options, mode: policy.mode, workspace, allowedPaths: paths, fixedPaths,
        primary: {name: 'Primary · ' + label(primary), files},
        validate: candidate => {
            if (mode === 'selection' && candidate.some(f => !f.content.startsWith(prefix) || !f.content.endsWith(suffix) ||
                f.content.length <= prefix.length + suffix.length)) {
                return {checks: [], errors: ['Changes exceed the original selection.']};
            }
            return options.validate(candidate);
        }});
    for (const peer of options.peers) peer.verify();
    const output = mode === 'selection' ? result.map(f => ({...f,
        content: f.content.slice(prefix.length, f.content.length - suffix.length)})) : result;
    return {files: result, content: renderFiles(output, {mode, sources: new Map([[target, source]])})};
}
