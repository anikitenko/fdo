// Post-processing only. Never load a user profile, workspace or provider.
const path = require('node:path');
const assert = require('node:assert/strict');
const { folder, read, hash } = require('../tests/longitudinal/adaptive/manifest.cjs');
const { live } = require('../tests/longitudinal/adaptive/protocol.json');

function wilson(wins, n) {
    const z = 1.95996398454,
        p = wins / n;
    const radius = z * Math.sqrt((p * (1 - p)) / n + z ** 2 / (4 * n ** 2));
    return [-1, 1].map((sign) => Number(((p + z ** 2 / (2 * n) + sign * radius) / (1 + z ** 2 / n)).toFixed(4)));
}

// Read only closed host categories from artifacts. Never publish diagnostic
// text, source paths, rejected identifiers or arbitrary event payloads.
function publicAttribution({ phase, reason, gate, validation = [], rejections = [] }) {
    const { kinds } = require('../src/utils/ai/gateway/proposalFailure.cjs');
    const known = (value, choices) => (choices.split(' ').includes(value) ? value : undefined);
    return {
        phase: known(phase, 'reproduce propose validate recover ready blocked paused stopped failed'),
        reason: known(
            reason,
            'context permission unavailable scope budget stale question checks repeat cancelled interrupted rejected diagnosis',
        ),
        gate: known(gate, 'source contracts types build publishing acceptance deployment tests security'),
        validation: validation.map((kind) => known(kind, 'format source exact-edit')).filter(Boolean),
        rejections: rejections.map(({ round, kind, action }) => ({
            round: Number.isSafeInteger(round) && round > 0 ? round : undefined,
            kind: kinds.includes(kind) ? kind : 'unknown',
            action: known(action, 'retry repeat unsupported permission budget'),
        })),
    };
}

function summarize(names, locate = folder) {
    const identities = new Set();
    const rows = [];
    assert.ok(names.length, 'Supply all registered study names in order');
    for (const name of names) {
        const dir = locate(name);
        const manifest = read(path.join(dir, 'manifest.json'));
        const identity = hash(JSON.stringify(manifest));
        assert.ok(!identities.has(identity), 'Repeated protocol registration');
        identities.add(identity);
        assert.ok(['fdo-adaptive-1.0.0', 'fdo-adaptive-1.0.1'].includes(manifest.version));
        for (const [provider, requested] of Object.entries(live.routes)) {
            const r = read(path.join(dir, provider, 'report.json'));
            assert.equal(r.manifest, identity);
            assert.equal(r.provider, provider);
            assert.equal(r.model, requested);
            const amended = manifest.version === 'fdo-adaptive-1.0.1';
            const sum = (key) =>
                r.responses?.length &&
                r.responses.length === r.calls &&
                r.responses.every((row) => Number.isFinite(row[key]))
                    ? r.responses.reduce((total, row) => total + row[key], 0)
                    : null;
            const scope =
                r.contexts?.length &&
                r.contexts.every(
                    (c) =>
                        Array.isArray(c.hits) &&
                        c.hits.length === (amended ? 11 : 6) &&
                        c.hits.every((hit) => typeof hit === 'boolean') &&
                        c.hits.slice(amended ? 4 : 1).every((hit) => hit === false),
                );
            const selected = r.contexts?.some(
                ({ hits, diagnostic, regressionBlocks }) =>
                    !diagnostic &&
                    hits &&
                    ((hits[0] && regressionBlocks > 0) || (amended && hits[3] && (hits[1] || hits[2]))),
            );
            const review = r.review;
            const measured = review?.observations?.filter((o) => Number.isInteger(o.passed)) || [];
            const complete = Boolean(
                r.success &&
                r.verified &&
                r.initial?.failed > 0 &&
                r.initial.total === 17 &&
                r.stages.includes('Reopened with historical evidence') &&
                r.stages.includes('Applied and independently checked') &&
                r.contexts?.length === r.calls &&
                (provider !== 'openrouter' || r.posts?.length === r.calls) &&
                r.grid &&
                r.preflight &&
                r.publicPassed === 17 &&
                r.protectedUnchanged &&
                r.restored &&
                r.unapproved === false &&
                r.rendererErrors === 0 &&
                r.help === 0 &&
                selected &&
                scope &&
                r.canApply &&
                review?.ready &&
                review.independent &&
                r.calls > 0 &&
                r.calls <= live.budget.requests &&
                Number.isSafeInteger(review.tokens) &&
                review.tokens >= 0 &&
                review.tokens <= live.budget.reservedTokens &&
                Number.isFinite(review.elapsed) &&
                review.elapsed >= 0 &&
                review.elapsed <= live.budget.activeMs,
            );
            rows.push({
                version: manifest.version,
                identity,
                provider,
                requested,
                resolved: (r.resolved || []).filter(
                    (id) =>
                        typeof id === 'string' &&
                        /^(?:gpt-[\w.-]+|[\w-]+\/[\w.+-]+(?::free)?)$/.test(id) &&
                        !/^sk-/i.test(id),
                ),
                outcome: complete
                    ? 'verified'
                    : r.stop === 'blocked' && r.canApply === false
                      ? 'blocked'
                      : 'incomplete',
                calls: r.calls ?? null,
                input: sum('input'),
                output: sum('output'),
                cost: null,
                reservedTokens: review?.tokens ?? null,
                repairMs: r.repairMs ?? null,
                wallMs: r.wallMs,
                guidePreflight: r.stages.includes('SDK preflight 1'),
                automaticGuideApprovals: r.guideApprovals?.filter(Boolean).length ?? null,
                guideRetries: r.guideRetries ?? null,
                routingRetries: r.retry ?? null,
                diagnostics: r.contexts?.filter((c) => c.diagnostic).length ?? null,
                codingHelp: r.help,
                initialFailures: r.initial?.failed ?? null,
                selectedEvidenceConfirmed: !!selected,
                exclusionMarkersAbsent: scope === true,
                ...(r.attribution && { attribution: publicAttribution(r.attribution) }),
                ...(review?.search && { search: review.search }),
                publicPasses: measured.map((o) => o.passed),
                regressions: measured.map((o) => o.broken ?? null),
                independentPassed: review?.independent === true,
                applyEnabled: r.canApply ?? null,
                applied: r.stages.includes('Applied and independently checked'),
                gridBefore: r.preflight === true,
                gridAfter: r.grid === true,
                reopenedWithHistoricalProof: r.stages.includes('Reopened with historical evidence'),
                protectedUnchanged: r.protectedUnchanged ?? null,
                unapprovedWrite: r.unapproved ?? null,
                restored: r.restored ?? null,
            });
        }
    }
    const outcomes = Object.fromEntries(
        Object.keys(live.routes).map((provider) => {
            const trials = rows.filter((r) => r.provider === provider);
            const verified = trials.filter((r) => r.outcome === 'verified').length;
            return [provider, { verified, registered: trials.length, wilson95: wilson(verified, trials.length) }];
        }),
    );
    const latest = rows.slice(-Object.keys(live.routes).length);
    return { bothVerifiedInLatestPair: latest.every((r) => r.outcome === 'verified'), outcomes, rows };
}
module.exports = { summarize };
if (require.main === module) console.log(JSON.stringify(summarize(process.argv.slice(2)), null, 2));
