import {readTarget, verifiedRead} from '../../persistence/readContracts';
import {paginationIntent, pageContract} from '../../persistence/pageContract';
import {lessonText} from '../../persistence/lessonText';
import {evidenceGraph} from '../../persistence/evidenceLineage';
import {dependencyIndex, manifestKey} from '../../persistence/memoryDependencies';
import {currentPatterns} from '../../persistence/repairPatterns';
import {registryPolicyRevision} from '../../persistence/repairOutcomes';
import {publishingIntent} from '../../../components/editor/utils/publishingIntent';

// The only transferable content. Neither the original patch nor feedback prose,
// diagnostic text, source identifiers or partial submissions enter the prompt.
const advice = {
    timer: 'A previous registry repair used a permitted global timer function in place of a forbidden browser member. Preserve call order and arguments.',
    feature:
        'A previous registry repair removed browser globals and declared a missing capability. Check the current feature list and request separate permission for any manifest edit.',
    object: 'A checked migration mapped positional values to the declared object fields and extracted the result required by the caller. Check aliases and current field names independently.',
    binding:
        'A checked repair resolved an unbound constructor from the local exports and then reconciled each call with its own declaration.',
    array: 'A checked repair supplied a collection to a declared array parameter. Verify the installed signature first.',
    cache: 'Local tests rejected a delimiter-based map key with cached promises. Check ambiguous keys and what remains cached after a rejection.',
};
export function stripStrategies(text) {
    for (const message of Object.values(advice)) text = text.replaceAll(message, '[prior reference withheld]');
    return text;
}

function similarity(current, prior) {
    return Number(current.symbol === prior.symbol) * 4 + Number(current.path === prior.path) * 2;
}

function verified(outcome) {
    const {checks, applied, rejected, reversal, claim} = outcome;
    return (
        applied &&
        !rejected &&
        !reversal &&
        claim !== 'stale' &&
        checks.tests === 'passed' &&
        checks.types === 'passed' &&
        !Object.values(checks).some((status) => ['failed', 'blocked'].includes(status))
    );
}

export function retrieveStrategies({
    state,
    files,
    targets,
    intent,
    host,
    sdk,
    skills,
    capabilities,
    publish,
    now = Date.now(),
    onMiss,
    onCheck,
}) {
    if (
        !state?.enabled ||
        state.error ||
        !sdk ||
        !targets?.length ||
        targets.some(target => !files.some(file => file.path === target)) ||
        !intent ||
        /\b(logs?|stdout|stderr|read.only|explain only|do not edit)\b/i.test(intent)
    )
        return [];
    const dependencies = dependencyIndex({files, targets, skills, capabilities});
    const graph = evidenceGraph(state.entries, {capacity: state.capacity, now});
    const read = readTarget(files, targets, sdk, intent);
    const pagination = targets.length === 1 && paginationIntent(intent) && pageContract(files.find(f => f.path === targets[0]));
    if (read || pagination) {
        const kind = read?.kind || 'pagination';
        const related = state.entries.filter(e => {
            const item = e.history.at(-1);
            return item.status === 'curated' && (read ? item.outcome?.readRepair?.kind === kind : item.outcome?.pagination);
        });
        if (related.some(e => e.history.at(-1).outcome.claim === 'stale' || e.history.at(-1).outcome.rejected)) return [];
        for (const entry of related) {
            const {revision, outcome} = entry.history.at(-1);
            const refs = outcome.dependencies;
            if (read && (verifiedRead(outcome) !== kind || read.environment !== outcome.readRepair.environment)) continue;
            if (!graph.available(entry) || !verified(outcome) || outcome.lineage?.external || entry.strategy?.status !== 'reviewed' ||
                entry.strategy.technique !== kind || entry.strategy.caseRevision !== revision ||
                outcome.sdk !== sdk || outcome.host !== host || outcome.policy !== registryPolicyRevision ||
                !refs?.complete || !dependencies.sameSkills(refs.skills) || !dependencies.relevant(refs) ||
                dependencies.check(refs)) continue;
            const text = lessonText(kind, true);
            const relevance = 'reviewed workspace ' + kind + ' contract and matching dependencies';
            onCheck?.({id: entry.id, revision, status: 'confirmed', reason: relevance});
            return [{source: 'repair', scope: 'workspace', revision: entry.id + '/' + revision, use: 'historical evidence',
                priority: 10, sharing: 'ask', text, bytes: Buffer.byteLength(text), relevance}];
        }
    }
    const entries = state.entries.filter((entry) => {
        const {status, outcome} = entry.history.at(-1);
        return status === 'curated' && !outcome?.lineage?.external && outcome?.checked && outcome.patterns?.length;
    });
    if (!entries.length) return [];
    const live = currentPatterns(files, targets);
    const candidates = [];
    const veto = new Set();
    let registry;
    for (const entry of entries) {
        const {revision, updated, outcome} = entry.history.at(-1);
        const report = (status, reason) => onCheck?.({id: entry.id, revision, status, reason});
        let reason = 'diagnostics changed';
        const refs = outcome.dependencies;
        for (const prior of outcome.patterns) {
            const match = live
                .filter(
                    (item) =>
                        item.kind === prior.kind &&
                        item.contract === prior.contract &&
                        item.environment === prior.environment,
                )
                .sort((a, b) => similarity(b, prior) - similarity(a, prior))[0];
            if (!match) continue;
            if (outcome.host !== host || outcome.sdk !== sdk || outcome.policy !== registryPolicyRevision) {
                reason = 'SDK, host or policy mismatch';
                break;
            }
            // A structural match replaces only the old diagnostic owner's bytes.
            // Every other captured source, guide, test, skill and SDK dependency
            // remains pinned, except an independently rechecked feature omission.
            const timer = prior.kind === 'timer';
            const feature =
                timer &&
                outcome.approach === 'source and manifest' &&
                outcome.resolved.includes('feature declarations');
            if (timer) {
                if (!publishingIntent(intent) && !/\brejected plugin export\b/i.test(intent)) continue;
                if (!outcome.resolved.includes('window references')) continue;
                if (feature) {
                    registry ??= publish(files);
                    if (!registry.errors.some((e) => e.startsWith('MISSING_FEATURE:'))) continue;
                }
            }
            const other = refs?.sources.filter(
                (item) => item.key !== prior.path && !(feature && item.key === manifestKey),
            );
            const pinned = refs && {...refs, sources: other};
            const conflict = dependencies.check(pinned) ||
                (!dependencies.sameSkills(refs.skills) && 'assigned skills changed');
            const warning = prior.kind === 'cache';
            const key = [prior.kind, prior.contract, prior.environment].join('/');
            if (
                warning
                    ? !(outcome.rejected && outcome.checks.tests === 'failed' && outcome.claim !== 'stale')
                    : !verified(outcome) || (timer && outcome.claim !== 'local source pass')
            ) {
                const contrary = outcome.rejected || outcome.reversal || outcome.claim === 'stale';
                if (contrary && graph.availableCounterexample(entry) &&
                    (!conflict || dependencies.matchesLegacyVeto(pinned))) veto.add(key);
                reason = conflict || 'no verified repair';
                continue;
            }
            if (conflict) {
                reason = conflict;
                continue;
            }
            // Only the counterexample's own applicable pattern can veto the
            // whole key. A link on this positive case can only withhold it.
            if (!graph.available(entry)) {
                reason = 'evidence unavailable';
                continue;
            }
            const score = similarity(match, prior) + Number(feature) + 1 / (1 + Math.max(0, now - updated) / 86400000);
            candidates.push({
                key,
                entry,
                score,
                report,
                revision: entry.id + '/' + revision,
                text: advice[feature ? 'feature' : prior.kind],
                warning,
            });
            reason = null;
            break;
        }
        if (reason) {
            report('unresolved', reason);
            onMiss?.(reason);
        }
    }
    const ranked = candidates.filter((item) => {
        if (!veto.has(item.key)) return true;
        item.report('unresolved', 'conflicting evidence');
        onMiss?.('conflicting evidence');
        return false;
    });
    for (const item of ranked) {
        const candidates = ranked.filter(c => c.text === item.text && c.key === item.key).map(c => c.entry);
        const independent = graph.summary(candidates).roots.length;
        item.score += Math.min(4, independent) / 4;
    }
    const best = ranked.sort((a, b) => b.score - a.score || a.revision.localeCompare(b.revision))[0];
    if (!best) return [];
    const relevance = best.warning ? 'matching rejected approach' : 'matching diagnostics and source structure';
    best.report('confirmed', relevance);
    return [
        {
            source: 'repair',
            scope: 'workspace',
            revision: best.revision,
            use: 'historical evidence',
            priority: 10,
            sharing: 'ask',
            text: best.text,
            bytes: Buffer.byteLength(best.text),
            relevance,
        },
    ];
}
