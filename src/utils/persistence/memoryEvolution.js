import {lessonDetails} from './lessonText';
import {createHash} from 'node:crypto';
import {issueLearning, memoryLookup} from './pluginIssueLearning';
import {revisionLinks} from './memoryDependencies';
import {evidenceGraph} from './evidenceLineage';
import {environment, failureGroups} from './failureGroups';

const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const last = (e) => e.history.at(-1);
const outcome = (e) => last(e).outcome;
const ref = (e) => ({id: e.id, revision: last(e).revision});
const result = (applicability, revalidation, reason) => ({version: 1, applicability, revalidation, reason});
const unknown = (reason) => result('unknown', 'unresolved', reason);
const changed = (reason) => result('changed', 'required', reason);

// An exact applied snapshot is mandatory for issue receipts. A registry
// observation describes the failing baseline and its scoped dependencies.
export function classifyDependencyChange(o, current) {
    const {host, sdk, policy, index, manifest, environment, snapshot, paths} = current;
    const d = o.dependencies;
    if (o.evolution?.version !== 1 || d?.version !== 2 || !d.complete || !d.targets.length)
        return unknown('dependencies unverified');
    if (!o.host || !host || !sdk || !o.sdk || !policy || !index) return unknown('environment unavailable');
    if (o.host !== host) return changed('host changed');
    if (o.sdk !== sdk) return changed('SDK changed');
    if (o.policy !== policy) return changed('policy changed');
    if (!index.sameSkills(d.skills)) return changed('assigned skills changed');
    if (o.issue) {
        if (!snapshot) return unknown('workspace unavailable');
        if (o.candidate !== snapshot) return changed('applied workspace changed');
    } else {
        if (o.evolution.environment !== environment || o.evolution.manifest !== manifest)
            return changed('environment changed');
        if (d.targets.some((key) => paths.has(key) && !d.sources.some((source) => source.key === key)))
            return changed('new target exists');
    }
    const reason = o.issue ? index.checkSdk(d) : index.check(d);
    if (reason) return /unavailable|ambiguous|unverified/.test(reason) ? unknown(reason) : changed(reason);
    return result('matching', 'historical', 'retained observation only');
}

function evaluate(entry, current, graph, lesson) {
    const o = outcome(entry);
    const exclusion = graph.exclusion(entry);
    if (exclusion) return result('unknown', exclusion, exclusion);
    if (o.evolution?.assistant && (!current.assistant || hash(current.assistant) !== o.evolution.assistant))
        return unknown('assignment unavailable');
    if (!o.checked || (!o.applied && !o.rejected)) return unknown('incomplete observation');
    const assessment = classifyDependencyChange(o, current);
    if (assessment.applicability !== 'matching') return assessment;
    if (!graph.available(entry)) return unknown('unresolved ancestry');
    if (!o.issue) return assessment;
    if (!lesson?.verified || !lesson.engineering)
        return unknown(lesson?.reason || 'independent evidence unavailable');
    if (['restricted', 'rejected'].includes(lesson.engineering.decision))
        return result('matching', 'withdrawn', 'lesson review');
    return result('matching', 'confirmed', 'current independent receipt');
}

// The family seed distinguishes closed operations and contracts, never
// messages or counts. A review may bridge versions, never different seeds.
function familySeed(entry, group) {
    const o = outcome(entry),
        d = o.dependencies,
        proof = o.verifiedRepair;
    const identity = group
        ? ['registry', group.kind, group.operation]
        : ['independent', proof.kind, proof.contract, proof.scope, proof.evidence];
    const seed = hash([1, entry.scope, identity, entry.attribution === 'split' ? entry.id : null]);
    const key = hash([
        'variant',
        seed,
        o.host,
        o.sdk,
        o.policy,
        proof?.policy,
        proof?.tests,
        o.observation?.environment,
        o.evolution?.manifest,
        o.evolution?.environment,
        d.tests,
        d.skills,
        [...d.targets].sort(),
        [...d.sdkImports].sort(),
        [...d.sdkTypes].sort(),
        d.guidance
            .filter((g) => d.guideScope.includes(g.key))
            .map((g) => g.key + g.revision)
            .sort(),
    ]);
    return {seed, key};
}

function variants(entries) {
    const buckets = new Map();
    const byId = new Map(entries.map((e) => [e.id, e]));
    function add(entry, group) {
        const o = outcome(entry);
        const {seed, key} = familySeed(entry, group);
        if (!buckets.has(key))
            buckets.set(key, {
                key,
                seed,
                host: o.host,
                sdk: o.sdk,
                sdkVersion: o.evolution?.sdkVersion ?? null,
                model: null,
                diagnostic: group?.diagnostic,
                operation: group?.operation || o.verifiedRepair.kind,
                members: [],
                contrary: group?.counterexamples || [],
            });
        buckets.get(key).members.push(entry);
    }
    for (const group of failureGroups(entries)) {
        for (const row of group.cases) {
            const entry = byId.get(row.id);
            if (!outcome(entry).issue) add(entry, group);
        }
    }
    for (const entry of entries) {
        const o = outcome(entry);
        if (o?.issue && o.verifiedRepair && o.dependencies?.complete && o.sdk) add(entry);
    }
    return [...buckets.values()].sort((a, b) => a.key.localeCompare(b.key));
}

// Trusted local review input only. Never accept equivalence from IPC, a
// provider or a report. Ambiguous, partial and stale reviews have no effect.
function families(variants, reviews) {
    const byKey = new Map(variants.map((v) => [v.key, v]));
    const reviewed = new Map();
    for (const review of reviews) {
        const keys = review?.variants;
        if (
            review?.version !== 1 ||
            review.decision !== 'equivalent' ||
            !Array.isArray(keys) ||
            keys.length < 2 ||
            new Set(keys).size !== keys.length ||
            !keys.every((k) => byKey.has(k)) ||
            !keys.every((k) => byKey.get(k).seed === byKey.get(keys[0]).seed) ||
            keys.some((k) =>
                reviews.some(
                    (other) => other !== review && Array.isArray(other?.variants) && other.variants.includes(k),
                ),
            )
        )
            continue;
        const anchor = [...keys].sort()[0];
        for (const k of keys) reviewed.set(k, anchor);
    }
    const groups = new Map();
    for (const v of variants) {
        const id = hash(['local-family', 1, reviewed.get(v.key) || v.key]);
        if (!groups.has(id)) groups.set(id, []);
        groups.get(id).push(v);
    }
    return groups;
}

function projectCandidates(entries, assessments, threshold, reviews, state) {
    const eligible = entries.filter((e) => ['confirmed', 'historical'].includes(assessments.get(e.id)?.revalidation));
    const active = new Set(eligible.map((e) => e.id));
    const graph = evidenceGraph(entries, {active});
    const candidates = [];
    const deadlines = new Map(state.capacity?.records.map(r => [r.id,r.expires]));
    // Pruning any retained record rotates this workspace's capture. Include
    // outside-family parents and aliases in the export deadline as well.
    const expiry = Math.min(Number.MAX_SAFE_INTEGER, ...deadlines.values());
    const inventory = variants(entries);
    const pins = new Map(entries.map(e => [e.id,hash([last(e),e.attribution,e.strategy,e.lessonReview,
        e.guides,assessments.get(e.id),deadlines.get(e.id)])]));
    // A replay outside the family can still join two discoveries. Bind the
    // review to the complete retained identity components before filtering.
    const aliases = new Map();
    for (const e of entries) {
        const key = graph.component(e);
        if (!aliases.has(key)) aliases.set(key, []);
        aliases.get(key).push(e.id);
    }
    const component = new Map(entries.map(e => [e.id,hash(aliases.get(graph.component(e)).sort())]));
    for (const variant of inventory) {
        const ids = [...variant.members,...variant.contrary].map(e => e.id).sort();
        variant.stamp = hash([variant.key,ids.map(id => [id,pins.get(id),component.get(id)])]);
    }
    const decisions = (state.discovery?.decisions || []).filter(d => d.variants.every((key,i) =>
        inventory.some(v => v.key === key && v.stamp === d.stamps[i])));
    const bridges = decisions.filter(d => d.variants.length > 1)
        .map(d => ({...d,decision:'equivalent'}));
    for (const [id, versions] of families(inventory, [...reviews,...bridges])) {
        const local = decisions.find(d => d.variants.length === versions.length &&
            versions.every(v => d.variants.includes(v.key)));
        const members = versions.flatMap((v) => v.members);
        const cases = members.map(ref);
        const supporting = members.filter((e) => active.has(e.id) && !outcome(e).verifiedRepair?.assisted);
        const summary = graph.summary(supporting);
        const unresolved = [
            ...summary.unresolved.map((r) => ({...r, reason: 'no qualifying origin'})),
            ...members
                .filter((e) => !supporting.includes(e))
                .map((e) => ({...ref(e), reason: active.has(e.id) ? 'assisted' : assessments.get(e.id).reason})),
        ];
        // A success can match one member of a reviewed bridge and be
        // historical context only for its other versions.
        const successes = new Map();
        for (const row of versions.flatMap(v => v.contrary)) {
            if (!row.changed || !successes.has(row.id)) successes.set(row.id, row);
        }
        const contrary = [...successes.values()].map(
            (r) => ({...r, revalidation: assessments.get(r.id)?.revalidation}),
        );
        const validations = new Set(
            supporting.flatMap((e) => {
                const proof = outcome(e).verifiedRepair;
                return proof && !unresolved.some((r) => r.id === e.id)
                    ? [hash([proof.contract, proof.evidence, proof.tests])]
                    : [];
            }),
        );
        const controls = contrary.filter(r => !r.changed && active.has(r.id) && graph.resolve(graph.live.get(r.id))?.size)
            .map(r => graph.live.get(r.id));
        const verified = supporting.filter(e => outcome(e).verifiedRepair && !unresolved.some(r => r.id === e.id));
        const recoveries = [...new Map([...controls,...verified].map(e => [graph.component(e),ref(e)])).values()];
        // A passing control may supply a distinct named check, never a discovery.
        for (const v of [...summary.validations, ...graph.summary(controls).validations])
            validations.add(hash(['behavior',v.claim,v.test]));
        const included = summary.roots.length >= threshold;
        candidates.push({
            version: 1,
            id,
            operation: versions[0].operation,
            seed: versions[0].seed,
            diagnostic: versions[0].diagnostic,
            reviewed: local?.reviewed ?? false,
            cause: local?.cause ?? 'unknown',
            severity: local?.severity ?? 'unknown',
            dismissed: local?.dismissed ?? false,
            snoozeUntil: local?.snoozeUntil || 0,
            expiry,
            recoveries,
            ...(verified.length && {workaround:lessonDetails(versions[0].operation).technique}),
            threshold,
            included,
            versions: versions.map(({key, stamp, host, sdk, sdkVersion, model, members}) =>
                ({key, stamp, host, sdk, sdkVersion, model, cases:members.map(ref)})),
            occurrences: new Set(members.map((e) => outcome(e).task)).size,
            cases,
            roots: summary.roots,
            rootChecks: Object.fromEntries(summary.roots.map(({id}) => {
                const proof = outcome(graph.live.get(id)).verifiedRepair;
                return [id,proof ? [hash([proof.contract,proof.evidence,proof.tests])] : []];
            })),
            validations: [...validations],
            contrary,
            unresolved,
            reasons: [
                included ? 'threshold met' : 'below threshold',
                ...(contrary.length ? ['counterexamples present'] : []),
            ],
        });
    }
    return candidates;
}

// Only ephemeral copies acquire links, failure annotations.
// Never observe a library grant, run a check, or write from this projection.
export function memoryEvolution(state, context, reviews = []) {
    if (!state.enabled || !state.capture || state.error)
        return {version: 1, evaluations: [], candidates: [], reason: 'learning unavailable'};
    const {files, services, policy, assistantId, threshold = 3, now} = context;
    const links = revisionLinks(state.entries);
    const entries = state.entries.filter((e) => outcome(e)).map((e) => ({...e, links: links.get(e.id) || []}));
    if (!entries.length) return {version: 1, evaluations: [], candidates: []};
    const lookup = memoryLookup(context);
    const learning = issueLearning(state, {...context, lookup});
    const lessons = new Map(learning.lessons?.map((row) => [row.entryId, row]));
    const current = {
        host: services.host(),
        sdk: lookup.sdk,
        policy,
        snapshot: lookup.revision,
        environment: environment(files),
        paths: new Set(files.map((f) => hash(f.path))),
        manifest: hash(files.find((f) => f.path === '/package.json')?.content ?? null),
    };
    const graph = evidenceGraph(entries, {capacity: state.capacity, now, currentIssue(parent) {
        const lesson = lessons.get(parent.id);
        return lesson?.verified && !['restricted', 'rejected'].includes(lesson.engineering?.decision);
    }});
    const assessments = new Map();
    for (const entry of entries) {
        const assistant = outcome(entry).issue?.assistant || assistantId;
        const scope = {...current, assistant, index: lookup.skills(assistant)};
        assessments.set(entry.id, evaluate(entry, scope, graph, lessons.get(entry.id)));
    }
    const evaluations = entries.map((e) => {
        const o = outcome(e);
        const applicabilityKey =
            o.evolution && o.dependencies?.complete && o.sdk
                ? hash([
                      1,
                      o.host,
                      o.sdk,
                      o.policy,
                      o.dependencies,
                      o.evolution.environment,
                      o.evolution.manifest,
                      o.issue && o.candidate,
                      o.verifiedRepair?.contract,
                      o.verifiedRepair?.tests,
                      o.verifiedRepair?.policy,
                  ])
                : null;
        return {...ref(e), applicabilityKey, ...assessments.get(e.id)};
    });
    return {version: 1, evaluations, candidates: projectCandidates(entries, assessments, threshold, reviews, state)};
}
