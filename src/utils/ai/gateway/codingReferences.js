import {stripLessons} from '../../persistence/lessonText';
import {evidenceGraph, sameClaim} from '../../persistence/evidenceLineage';
import {stripStrategies} from './repairStrategies';
import {dependencyIndex} from '../../persistence/memoryDependencies';
import {shortcutLabels} from './decisionMemory';
import {buildSemanticEmbedding, cosineSimilarity} from '../../../ipc/ai/tools/fdo_semantic';
import {publishingIntent, publishingOwner} from '../../../components/editor/utils/publishingIntent';
import {registryPolicyRevision, sourceRevision} from '../../persistence/repairOutcomes';
import {workspaceRevision} from './coreTasks';

// No persisted vectors or shared search index. A change of method rebuilds
// every vector from current eligible records on the next lookup.
export const embeddingVersion = 'fdo-token-trigram-64-v1';
const words = text => new Set(text.toLowerCase().match(/[a-z0-9_]+/g) || []);
const codes = ['DANGEROUS_RUNTIME_API', 'MISSING_FEATURE', 'MISPLACED_FEATURES', 'UNKNOWN_FEATURE', 'INVALID_FEATURES'];
const resolutions = ['window references', 'navigator references', 'feature declarations'];
const day = 86400000;

// Strip a quoted reference before handling another provider turn, even when
// embedded in a previous response, a draft, or JSON-encoded conversation.
export function withoutRepairReferences(value) {
    return stripStrategies(stripLessons(value)).replace(/Prior workspace choice v\d+ · (?:Show Ctrl and Cmd together|Show only the shortcut for the current platform|Use a platform-neutral shortcut label)\.(?: Cite this choice if relevant\. Current requirements and permissions take precedence\.)?/g,
        '[prior choice withheld]').replace(/Prior local registry source check for [A-Z_, ]{1,180} went from \d+ findings to zero\.(?: Findings cleared for [a-z, ]{1,100}\.)?(?: Signing, upload and runtime behavior remain unverified\.)?/g,
        '[prior reference withheld]');
}

export function retrieveRepairs({state, files, intent, targets, host, sdk, publish, now = Date.now(), semantic = true, onMiss,
    capabilities, skills, onCheck}) {
    // Local diagnostics only. Report opaque revision IDs and closed reasons without source or private notes.
    const miss = reason => {
        onMiss?.(reason);
        return [];
    };
    if (!state || state.error) return miss('memory unavailable');
    if (!state.enabled) return miss('memory disabled');
    if (!sdk) return miss('SDK unavailable');
    if (!publishingIntent(intent)) return miss('not a publishing request');
    const dependencies = dependencyIndex({files, targets, skills, capabilities});
    const graph = evidenceGraph(state.entries, {capacity: state.capacity, now});
    const eligible = state.entries.filter(entry => {
        const {outcome: prior, status} = entry.history.at(-1);
        return status === 'curated' && !prior?.lineage?.external && prior?.claim === 'local source pass' && prior.applied && prior.checked
            && prior.initial > 0 && prior.remaining === 0 && prior.checks.publishing === 'passed'
            && !prior.rejected && !prior.reversal;
    });
    if (!eligible.length) return miss('no verified repair');
    const scoped = eligible.filter(entry => dependencies.relevant(entry.history.at(-1).outcome.dependencies));
    if (!scoped.length) return miss('no in-scope registry findings');
    const check = (entry, status, reason) => onCheck?.({id: entry.id,
        revision: entry.history.at(-1).revision, status, reason});
    let withheld = 'SDK, host or policy mismatch';
    const compatible = scoped.filter(entry => {
        const {outcome} = entry.history.at(-1);
        const reason = graph.exclusion(entry) === 'contradicted' ? 'conflicting evidence' :
            !graph.available(entry) ? 'evidence unavailable' :
            dependencies.check(outcome.dependencies) ||
            (outcome.evolution?.assistant && !dependencies.sameSkills(outcome.dependencies.skills) && 'assigned skills changed');
        if (!reason && outcome.host === host && outcome.sdk === sdk && outcome.policy === registryPolicyRevision) return true;
        withheld = reason || 'SDK, host or policy mismatch';
        check(entry, reason === 'SDK export removed' ? 'disproved' : 'unresolved', withheld);
        return false;
    });
    if (!compatible.length) return miss(withheld);

    const snapshot = workspaceRevision(files);
    const source = sourceRevision(files);
    const findings = publish(files).errors.flatMap(error => {
        const path = publishingOwner(error);
        const code = codes.find(value => error.startsWith(value + ':'));
        if (!path || !code || (targets.length && !targets.includes(path))) return [];
        const symbol = /Reference to (window|navigator) is forbidden\.$/.exec(error)?.[1];
        if (!files.some(file => file.path === path && (!symbol || file.content.includes(symbol)))) return [];
        return [{path, code, symbol}];
    });
    if (!findings.length) {
        for (const entry of compatible) check(entry, 'unresolved', 'no in-scope registry findings');
        return miss('no in-scope registry findings');
    }
    const explicit = codes.filter(code => intent.toUpperCase().includes(code));
    const tokens = words(intent);
    const query = semantic && buildSemanticEmbedding(intent);
    const ranked = [];
    let sourceMatched = false;
    for (const entry of compatible) {
        const {revision, updated, outcome} = entry.history.at(-1);
        if (outcome.before !== snapshot && outcome.sourceRevision !== source) {
            check(entry, 'unresolved', 'source changed');
            continue;
        }
        sourceMatched = true;
        const matches = findings.filter(({code, symbol}) => outcome.symptoms.includes(code)
            && (!explicit.length || explicit.includes(code))
            && (!symbol || outcome.resolved.includes(symbol + ' references')));
        if (!matches.length) {
            check(entry, 'unresolved', 'diagnostics changed');
            continue;
        }
        check(entry, 'confirmed', 'matching registry findings and verified source');
        const diagnostics = [...new Set(matches.map(item => item.code))];
        const resolved = resolutions.filter(item => outcome.resolved.includes(item)
            && matches.some(m => m.symbol ? item === m.symbol + ' references' : item === 'feature declarations'));
        const reasons = ['current registry findings', 'matching source, SDK and policy'];
        let exact = 0;
        for (const [kind, matched] of [
            ['diagnostic', explicit.length > 0],
            ['path', matches.some(item => intent.includes(item.path.slice(1)))],
            ['symbol', matches.some(item => item.symbol && tokens.has(item.symbol))],
        ]) {
            if (matched) { exact++; reasons.push(kind); }
        }
        // Construct the only exportable excerpt from closed categories and
        // counts. Never interpolate notes, feedback, paths or diagnostic text.
        const text = 'Prior local registry source check for ' + diagnostics.join(', ') +
            ' went from ' + outcome.initial + ' findings to zero.' +
            (resolved.length ? ' Findings cleared for ' + resolved.join(', ') + '.' : '') +
            ' Signing, upload and runtime behavior remain unverified.';
        const description = text + ' publishing ZIP export archive';
        const lexical = [...words(description)].filter(word => tokens.has(word)).length / Math.max(1, tokens.size);
        const similarity = semantic ? Math.max(0, cosineSimilarity(query, buildSemanticEmbedding(description))) : 0;
        const freshness = 1 / (1 + Math.max(0, now - updated) / day);
        const peers = compatible.filter(e => sameClaim(e.history.at(-1).outcome, outcome));
        const reuse = Math.min(5, graph.summary(peers).roots.length);
        const score = exact * 10 + lexical + similarity + freshness + reuse / 5;
        ranked.push({source: 'repair', scope: 'workspace', revision: entry.id + '/' + revision,
            use: 'historical evidence', priority: 10, sharing: 'ask', text, bytes: Buffer.byteLength(text),
            validation: diagnostics, relevance: reasons.join(', '), score, method: semantic ? embeddingVersion : 'lexical'});
    }
    if (!ranked.length) return miss(sourceMatched ? 'diagnostics changed' : 'source changed');
    return ranked.sort((a, b) => b.score - a.score || a.revision.localeCompare(b.revision)).slice(0, 1);
}

const shortcutTopic = /\b(?:shortcuts?|hotkeys?|ctrl|cmd|keybindings?)\b/i;
function requestedLabel(text) {
    if (/\b(?:platform[- ]neutral|no modifier|omit (?:ctrl|cmd))\b/i.test(text)) return 'neutral';
    if (/\b(?:platform[- ]specific|os[- ]specific|only (?:ctrl|cmd)|(?:cmd|ctrl) only|detect (?:the )?(?:os|platform)|current platform|native (?:keyboard )?shortcuts?)\b/i.test(text)
        && !/\b(?:without|avoid|never|do not|don't) (?:using )?(?:platform detection|detect)/i.test(text)) return 'platform';
    if (/\b(?:ctrl\s*(?:and|\/|\+|or)\s*cmd|cmd\s*(?:and|\/|\+|or)\s*ctrl|both (?:shortcut )?(?:labels|modifiers))\b/i.test(text)) return 'both';
}

// Keep directory selection identical for prompt assembly and decision review.
export function agentsScope(path, targets) {
    if (!/^\/(?:[^/]+\/)*AGENTS\.md$/.test(path)) return;
    const scope = path.slice(0, -'AGENTS.md'.length);
    if (/(?:^|\/)(?:\.{1,2}|node_modules|dist|\.git)\//.test(scope)) return;
    if (scope === '/' || targets.some(target => target.startsWith(scope))) return scope;
}

export function shortcutInstruction(content) {
    return shortcutTopic.test(content) ? requestedLabel(content) : undefined;
}

function effectiveShortcutLabels(files, targets) {
    const rules = [];
    for (const file of files) {
        const scope = agentsScope(file.path, targets);
        if (!scope) continue;
        const label = shortcutInstruction(file.content);
        if (label) rules.push({scope, label});
    }
    // A closer file overrides only topics it actually addresses. Each target
    // inherits separately, including when siblings are edited together.
    rules.sort((a, b) => b.scope.length - a.scope.length);
    return (targets.length ? targets : ['/']).map(target =>
        rules.find(rule => target.startsWith(rule.scope))?.label).filter(Boolean);
}

const terms = value => new Set(value.toLowerCase().match(/[\p{L}\p{N}_-]{4,}/gu)?.filter(word =>
    !/^(?:this|that|when|with|from|only|using|show|should|change|changes|please|prefer|project|update|explain|make|have|about|what|workspace|plugin)$/.test(word)));

// Cite only live reviewed revisions. Private prose is resolved by the editor,
// never interpolated into a prompt, tool invocation, task answer or trace.
export function decisionReferences({state, intent, host, sdk, files = [], targets = [], skills = []}) {
    if (!state?.enabled || state.error || !intent || /\b(?:logs?|stdout|stderr|trace)\b/i.test(intent)) return [];
    const dependencies = dependencyIndex({files, targets, skills});
    const query = terms(intent);
    const overlap = value => [...terms(value)].filter(term => query.has(term)).length;
    const shortcutRequest = shortcutTopic.test(intent);
    const labels = shortcutRequest ? effectiveShortcutLabels(files, targets) : [];
    const matches = [];
    for (const entry of state.entries) {
        const {status, revision, decision, constraints, updated} = entry.history.at(-1);
        if (status !== 'curated' || !decision) continue;
        const {shortcut, text, context, applies, reconsider} = decision;
        const subject = [text, context, applies].join(' ');
        const related = shortcutRequest && (shortcut || shortcutTopic.test(subject));
        const score = related ? (shortcut ? 100 : 50) : overlap(subject);
        if (!score || (score === 1 && !intent.toLowerCase().includes(text.toLowerCase()))) continue;
        const changes = [];
        const dependency = dependencies.check(constraints?.dependencies, true);
        if (dependency) changes.push(dependency);
        if (related && shortcut && labels.some(label => label !== shortcut)) {
            changes.push('Applicable guidance conflicts with the saved shortcut');
        }
        const requested = related && requestedLabel(intent);
        const previous = shortcut || requestedLabel(text);
        if (requested && previous && requested !== previous) changes.push('Current request · ' + shortcutLabels[requested]);
        if (related && previous && /\b(?:do not|don't|stop|no longer|never|instead of)\s+(?:show(?:ing)? |use |using )?(?:both|ctrl|cmd|platform[- ]specific|platform[- ]neutral)/i.test(intent)) {
            changes.push('Request excludes a shortcut style');
        }
        if (constraints?.sdk === null || (constraints?.sdk && constraints.sdk !== sdk)) changes.push('SDK or host contract changed or unavailable');
        if (constraints?.host && constraints.host !== host) changes.push('FDO version changed');
        if (constraints?.policy && constraints.policy !== registryPolicyRevision) changes.push('Registry policy changed');
        if (overlap(reconsider) >= 2 && !requested) changes.push('Request matches the saved reconsideration criteria');
        // Inferring a match from prose never opts the entry into sharing.
        matches.push({id: entry.id, revision, score, updated, shortcut: related ? shortcut : undefined, changes});
    }
    const ranked = matches.sort((a, b) => b.score - a.score || b.updated - a.updated);
    if (ranked[0]?.shortcut && ranked.some(item => item.shortcut && item.shortcut !== ranked[0].shortcut)) {
        ranked[0].changes.push('Saved shortcut preferences disagree');
    }
    return ranked.slice(0, 3);
}

export function shortcutReference({shortcut, revision, id}) {
    const text = 'Prior workspace choice v' + revision + ' · ' + shortcutLabels[shortcut] +
        '. Cite this choice if relevant. Current requirements and permissions take precedence.';
    return {source: 'shortcut preference', scope: 'workspace', revision: id + '/' + revision,
        use: 'reviewed choice', priority: 20, sharing: 'ask', text, bytes: Buffer.byteLength(text),
        relevance: 'keyboard shortcut labels'};
}
