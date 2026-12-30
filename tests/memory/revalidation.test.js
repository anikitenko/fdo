/** @jest-environment node */
import {randomUUID} from 'node:crypto';
import {releaseAssessment} from '../../src/utils/persistence/revalidation';
import {revisionOf} from '../../src/utils/ai/gateway/repairHistory';

// Synthetic host state. No new experiment, provider or publication.
const source = revisionOf('original without workaround');
const verification = revisionOf('same independent suite');
const environment = revisionOf('released build');
const original = {
    version: 1,
    kind: 'normalization',
    before: source,
    after: revisionOf('workaround'),
    contract: verification,
    criteria: 1,
    repaired: 1,
    policy: revisionOf('policy'),
    scope: revisionOf('scope'),
    tests: revisionOf('tests'),
    evidence: revisionOf('assertion'),
    lineage: revisionOf('lineage'),
    wording: revisionOf('local'),
    generation: {
        skills: revisionOf([]),
        dispatch: randomUUID(),
        candidate: revisionOf('candidate'),
        review: revisionOf('review'),
    },
    failures: [],
    assisted: false,
};
const ticket = {
    version: 1,
    id: randomUUID(),
    revision: 2,
    token: randomUUID(),
    capture: randomUUID(),
    request: randomUUID(),
    source,
    verification,
    environment,
    evidence: revisionOf(original),
    expires: 500,
    permission: revisionOf('approved'),
};
const measured = {
    status: 'passed',
    reason: 'measured',
    revision: verification,
    baseline: source,
    staged: source,
    environment,
    criteria: [{name: 'control', kind: 'boundary', count: 1, baseline: 'passed', status: 'passed'}],
};
const input = {ticket, current: {...ticket}, original, report: measured, now: 100, released: true};

test('only a linked build independently passing the original unmodified control can retire a workaround', () => {
    expect(releaseAssessment(input)).toBe('retired');
    for (const update of [
        {report: undefined},
        {released: false},
        {now: 500},
        {current: null},
        {original: null},
        {original: {...original, tests: revisionOf('altered tests')}},
        {original: {...original, generation: undefined}},
        {original: {...original, before: revisionOf('unrelated edit')}},
        {report: {...measured, status: 'inconclusive'}},
        {report: {...measured, staged: original.after}},
        {report: {...measured, criteria: []}},
        {report: {...measured, criteria: [{...measured.criteria[0], baseline: 'failed'}]}},
        {report: {...measured, revision: revisionOf('different suite')}},
    ])
        expect(releaseAssessment({...input, ...update})).not.toBe('retired');
});

test.each(Object.keys(ticket))('a changed %s discards a delayed result', (key) => {
    const value = ticket[key];
    const next = typeof value === 'number' ? value + 1 : value.length === 64 ? revisionOf('changed') : randomUUID();
    expect(releaseAssessment({...input, current: {...ticket, [key]: next}})).toBe('discarded');
});
