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
    return value.replace(/Prior local registry source check for [A-Z_, ]{1,180} went from \d+ findings to zero\.(?: Findings cleared for [a-z, ]{1,100}\.)?(?: Signing, upload and runtime behavior remain unverified\.)?/g,
        '[prior reference withheld]');
}

export function retrieveRepairs({state, files, intent, targets, host, sdk, publish, now = Date.now(), semantic = true}) {
    if (!state?.enabled || state.error || !sdk || !publishingIntent(intent)) return [];
    const eligible = state.entries.filter(entry => {
        const {outcome: prior, status} = entry.history.at(-1);
        return status === 'curated' && prior?.claim === 'local source pass' && prior.applied && prior.checked
            && prior.initial > 0 && prior.remaining === 0 && prior.checks.publishing === 'passed'
            && !prior.rejected && !prior.reversal && prior.host === host && prior.sdk === sdk
            && prior.policy === registryPolicyRevision;
    });
    if (!eligible.length) return [];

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
    if (!findings.length) return [];
    const explicit = codes.filter(code => intent.toUpperCase().includes(code));
    const tokens = words(intent);
    const query = semantic && buildSemanticEmbedding(intent);
    const ranked = [];
    for (const entry of eligible) {
        const {revision, updated, outcome} = entry.history.at(-1);
        if (outcome.before !== snapshot && outcome.sourceRevision !== source) continue;
        const matches = findings.filter(({code, symbol}) => outcome.symptoms.includes(code)
            && (!explicit.length || explicit.includes(code))
            && (!symbol || outcome.resolved.includes(symbol + ' references')));
        if (!matches.length) continue;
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
        const reuse = Math.min(5, entry.confirmations || 1);
        const score = exact * 10 + lexical + similarity + freshness + reuse / 5;
        ranked.push({source: 'repair', scope: 'workspace', revision: entry.id + '/' + revision,
            use: 'historical evidence', priority: 10, sharing: 'ask', text, bytes: Buffer.byteLength(text),
            validation: diagnostics, relevance: reasons.join(', '), score, method: semantic ? embeddingVersion : 'lexical'});
    }
    return ranked.sort((a, b) => b.score - a.score || a.revision.localeCompare(b.revision)).slice(0, 1);
}
