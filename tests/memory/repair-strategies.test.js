/** @jest-environment node */
import {createCodingContext} from '../../src/utils/ai/gateway/codingContext';
import {withoutRepairReferences} from '../../src/utils/ai/gateway/codingReferences';
import {retrieveStrategies} from '../../src/utils/ai/gateway/repairStrategies';
import {repairRetry} from '../../src/utils/ai/gateway/repairRetry';
import {currentPatterns, learnedPatterns} from '../../src/utils/persistence/repairPatterns';
import {captureDependencies} from '../../src/utils/persistence/memoryDependencies';
import {outcomeSchema} from '../../src/utils/persistence/repairOutcomes';
import {repairContextFixture} from '../unit/fixtures/repairContext';

const prior = (ctx) => ctx.state.entries[0].history.at(-1).outcome;
const owner = (ctx) => ctx.files.find((f) => f.path === ctx.targets[0]);

function moved() {
    const ctx = repairContextFixture();
    ctx.state.entries.shift();
    Object.assign(prior(ctx).checks, {types: 'passed', tests: 'passed'});
    Object.assign(owner(ctx), {
        path: '/src/lib/cleanup.ts',
        content: 'export function cleanup(k:number){window.clearTimeout(k)}',
    });
    ctx.targets = ['/src/lib/cleanup.ts'];
    return ctx;
}

test('structural evidence is optional in old envelopes and contains no source, addresses or literals', () => {
    const outcome = prior(moved());
    expect(outcomeSchema.parse(outcome).patterns[0].kind).toBe('timer');
    expect(JSON.stringify(outcome.patterns)).not.toMatch(/clearTimeout|window|view|src|\.ts/);
    expect(outcomeSchema.safeParse({...outcome, patterns: [{...outcome.patterns[0], code: 'raw'}]}).success).toBe(
        false,
    );
    delete outcome.patterns;
    expect(outcomeSchema.safeParse(outcome).success).toBe(true);
});

test.each([
    [
        'unverified check',
        (c) => {
            prior(c).checks.tests = 'not-run';
        },
    ],
    [
        'failed check',
        (c) => {
            prior(c).checks.build = 'failed';
        },
    ],
    [
        'unapplied',
        (c) => {
            prior(c).applied = false;
        },
    ],
    [
        'expired verdict',
        (c) => {
            prior(c).claim = 'stale';
        },
    ],
    [
        'disabled',
        (c) => {
            c.state.entries[0].history.at(-1).status = 'disabled';
        },
    ],
    [
        'memory off',
        (c) => {
            c.state.enabled = false;
        },
    ],
    [
        'comment only',
        (c) => {
            owner(c).content = '// window.clearTimeout(11)';
        },
    ],
    [
        'shadowed global',
        (c) => {
            owner(c).content = 'function f(window:any){window.clearTimeout(1)}';
        },
    ],
    [
        'shadowed argument',
        (c) => {
            owner(c).content = 'function f(){clearTimeout(1)}';
        },
    ],
    [
        'missing owner',
        (c) => {
            c.targets = ['/missing.ts'];
        },
    ],
    [
        'log request',
        (c) => {
            c.intent = 'Read logs of a failed registry export';
        },
    ],
    [
        'changed policy',
        (c) => {
            prior(c).policy = 'f'.repeat(64);
        },
    ],
    [
        'changed SDK',
        (c) => {
            c.sdk = 'e'.repeat(64);
        },
    ],
    [
        'changed lock',
        (c) => {
            c.files.push({path: '/yarn.lock', content: 'changed'});
        },
    ],
    [
        'changed skill',
        (c) => {
            prior(c).dependencies.skills = ['f'.repeat(64)];
        },
    ],
    [
        'new guidance',
        (c) => {
            c.files.push({path: '/src/lib/AGENTS.md', content: 'Keep all timers'});
        },
    ],
    [
        'new tests',
        (c) => {
            c.files.push({path: '/lib/test/t.ts', content: 'export {}'});
        },
    ],
    [
        'duplicate path',
        (c) => {
            c.files.push(owner(c));
        },
    ],
])('abstains on %s', (_, change) => {
    const ctx = moved();
    expect(retrieveStrategies(ctx)[0].text).toMatch(/timer/);
    change(ctx);
    expect(retrieveStrategies(ctx)).toEqual([]);
});

test.each([{reversal: 'tests'}, {rejected: true}, {feedback: 'wrong', claim: 'stale', correction: 'PRIVATE'}])(
    'contrary evidence vetoes the same approach even with independent successes %p',
    (other) => {
        const ctx = moved();
        const add = (id, changes) => {
            const copy = structuredClone(ctx.state.entries[0]);
            copy.id = id;
            Object.assign(copy.history.at(-1).outcome, changes);
            ctx.state.entries.push(copy);
        };
        add('confirm', {task: 'c'.repeat(64)});
        add('contrary', other);
        const onMiss = jest.fn();
        expect(retrieveStrategies({...ctx, onMiss})).toEqual([]);
        expect(onMiss).toHaveBeenCalledWith('conflicting evidence');
        ctx.state.entries.pop();
        expect(retrieveStrategies(ctx)).toHaveLength(1);
    },
);

test('rechecks local declarations and follows aliases without treating string matches as calls', () => {
    const path = '/consumer.ts';
    const sdk = {
        path: '/lib.d.ts',
        content: 'export declare function emit(o:{a:string,b:string}):Promise<{value:string}>',
    };
    const files = (source) => [sdk, {path, content: "import {emit as push} from './lib'; " + source}];
    const before = files("push('a','b')");
    const after = files("push({a:'a',b:'b'})");
    expect(learnedPatterns(before, after, [path]).map((item) => item.kind)).toEqual(['object']);
    expect(learnedPatterns(before, files(''), [path])).toEqual([]);
    expect(currentPatterns(files("function f(push:any){push('a','b')}"), [path])).toEqual([]);
    sdk.content = 'export declare function emit(a:string,b:string):Promise<string>';
    expect(currentPatterns(before, [path])).toEqual([]);
});

test('an assigned skill remains required if a file moves', () => {
    const ctx = moved();
    const skills = [{name: 'export', content: 'Reviewed policy'}];
    prior(ctx).dependencies = captureDependencies(ctx.files, ctx.targets, skills);
    expect(retrieveStrategies({...ctx, skills})).toHaveLength(1);
    expect(retrieveStrategies(ctx)).toEqual([]);
});

test('the retry budget and remaining finding are closed to arbitrary text', () => {
    const next = (outcomes) => repairRetry({outcomes, remainingCalls: 1});
    expect(next(['types-2305-2554'])).toContain('TS2305, TS2554');
    for (const issue of ['types-1-inject', 'PRIVATE', 'question', 'passed', 'toString'])
        expect(next([issue])).toBeUndefined();
    expect(next(['registry', 'scope'])).toBeUndefined();
    expect(repairRetry({outcomes: ['registry', 'registry'], maxAttempts: 4, remainingCalls: 2})).toBeUndefined();
    expect(repairRetry({outcomes: ['scope'], remainingCalls: 0})).toBeUndefined();
});

test('a fresh grant is needed after switching between CLI and API. A shared draft gets no strategy', async () => {
    const ctx = moved();
    const ask = jest.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const excerpt = retrieveStrategies(ctx)[0].text;
    for (const provider of ['codex-cli', 'openai']) {
        const primary = {provider, id: provider, model: 'fixture', contextLength: 32000};
        const dispatch = createCodingContext({
            ...ctx,
            primary,
            configured: () => primary,
            localOnly: () => false,
            ask,
            inspect: jest.fn(),
        });
        const input = {assistant: primary, prompt: 'Repair export', outputTokens: 500};
        const result = await dispatch(input);
        expect(result.prompt.includes(excerpt)).toBe(provider === 'codex-cli');
        result.verify(Buffer.byteLength(result.prompt));
        expect(
            (await dispatch({...input, routed: true, prompt: JSON.stringify({draft: excerpt})})).prompt,
        ).not.toContain(excerpt);
    }
    expect(ask).toHaveBeenCalledTimes(2);
    expect(ask.mock.calls[0][0].destination).not.toBe(ask.mock.calls[1][0].destination);
    expect(withoutRepairReferences(excerpt)).not.toContain(excerpt);
});

test.each(['revoked', 'expired', 'additional skill'])('structural advice is withheld for %s evidence', (change) => {
    const ctx = moved();
    const entry = ctx.state.entries[0];
    if (change === 'revoked')
        prior(ctx).lineage = {
            version: 1,
            origin: 'origin',
            complete: true,
            edges: [{id: 'removed', revision: 1, kind: 'guidance', stages: ['included']}],
        };
    if (change === 'expired') ctx.state.capacity = {records: [{id: entry.id, expires: 1}]};
    if (change === 'additional skill') ctx.skills = [{name: 'changed', content: 'new'}];
    expect(retrieveStrategies(ctx)).toEqual([]);
});

test('Patch B structural strategies distinguish package inputs from ordinary source files', () => {
    const ctx = moved();
    ctx.files.push({path:'/clock.ts', content:'export const tick = 1'}, {path:'/blocked.ts', content:'export const done = true'});
    expect(retrieveStrategies(ctx)).toHaveLength(1);
    expect(retrieveStrategies({...ctx, files:[...ctx.files, {path:'/package-lock.json', content:'{}'}]})).toEqual([]);
    const manifest = ctx.files.find(f=>f.path==='/package.json');
    const value = JSON.parse(manifest.content);
    value.dependencies['test-module'] = '1.0.0';
    manifest.content = JSON.stringify(value);
    expect(retrieveStrategies(ctx)).toEqual([]);
});
