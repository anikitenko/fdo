/** @jest-environment node */
import { verificationRoles, verificationPaths } from '../../src/utils/ai/gateway/protectedVerification';
import { preservesVerification, testRevision } from '../../src/utils/ai/gateway/repairHistory';

const frozen = require('../fixtures/plugin-issues/decimal-regression.cjs');
const lines = frozen.split('\n');
const excerpt = (first, last = first) => lines.slice(first - 3, last - 2).join('\n');
const decimal = (content) => [
    { path: '/decimal.test.ts', content },
    { path: '/logic.ts', content: 'export function add(a: number, b: number): number { return a + b; }' },
];
test.each([
    ['bounded counters', excerpt(16, 20)],
    ['maximum safe integer', excerpt(25)],
    ['constant array iteration', excerpt(39, 42)],
    ['minimum value', excerpt(45)],
    ['nonfinite predicate', excerpt(50)],
])('isolated frozen assertion · %s', (_, body) => {
    const row = verificationRoles(decimal(excerpt(3, 5) + '\n' + body)).get('/logic.ts');
    expect(row).toMatchObject({ role: 'subject', evidence: [expect.stringContaining('call result')] });
});
test('unchanged full decimal fixture protects only the test', () => {
    expect(verificationPaths(decimal(frozen))).toEqual(new Set(['/decimal.test.ts']));
});

const make = (body, extra = []) => [
    { path: '/calc.ts', content: 'export function scale(x:number){return x*3;}' },
    {
        path: '/check.test.ts',
        content: "import assert from 'node:assert/strict'; import {scale} from './calc';" + body,
    },
    ...extra,
];
const patch = { path: '/calc.ts', content: 'export function scale(x:number){return x*4;}' };
test.each([
    'const x=-2; const y=x*3; assert.strictEqual(scale(7),(y+12)/2);',
    'for(let i=1;i<9;++i)assert.equal(scale(i),i*3);',
    'for(let i=8;i>=0;i--)assert.equal(scale(i),3*i);',
    'for(const x of [3,-4,5])assert.equal(scale(x),x**2%4);',
    'const xs=[3,-5];for(const x of xs)for(const y of xs)assert.equal(scale(x),x-y);',
    'assert.strictEqual(scale(3),Number.EPSILON);',
    'const min=Number.MIN_SAFE_INTEGER;assert.equal(scale(3),-min+1);',
    'assert.ok(Number.isFinite(scale(5)));',
    'assert.equal(Number.isInteger(scale(1)),false);',
    'assert.ok(scale(1)===3*2);',
    'assert(Number.isSafeInteger(scale(9)));',
])('independent numeric data · %s', (body) => {
    const input = make(body);
    const stamp = testRevision(input);
    expect(verificationPaths(input)).toEqual(new Set(['/check.test.ts']));
    expect(preservesVerification(input, [patch], stamp)).toBe(true);
    expect(
        preservesVerification(input, [patch, { ...input[1], content: input[1].content + ' ' }], stamp),
    ).toBe(false);
});

test.each([
    'assert.equal(scale(3),opaque()+1);',
    'const y=scale(1); assert.equal(scale(2),y*2);',
    'const y=scale(1); assert.equal(y,y*2);',
    'const y=missing; assert.equal(scale(2),y+2);',
    'const y={valueOf(){return 2}};assert.equal(scale(1),y*3);',
    'let z=3;z++;assert.equal(scale(4),z*4);',
    'assert.equal(scale(3),"1"+2);',
    'assert.equal(scale(3),x+1);const x=4;',
    'for(let i=1;i<1;++i)assert.equal(scale(i),i*3);',
    'for(let i=1;i<9;i--){assert.equal(scale(i),i*3)}',
    'for(let i=1;i<9;i++){i+=2;assert.equal(scale(i),i*3)}',
    'for(let i=1;i<opaque();i++)assert.equal(scale(i),i*3);',
    'for(let i=1;i<1e16;i++)assert.equal(scale(i),i*3);',
    'for(let i=0;i<9;++i) {const mutate=()=>i++;assert.equal(scale(i),i*3);}',
    'for(const n of unknown())assert.equal(scale(n),n*3);',
    'for(const n of [1,,2])assert.equal(scale(n),n*3);',
    'for(const n of [1,...values])assert.equal(scale(n),n*3);',
    'for(const n of [scale(1)])assert.equal(scale(n),n*3);',
    'const a=[1];a[0]=2;for(const n of a)assert.equal(scale(n),n+3);',
    'const a=[1];const b=a;b.push(2);for(const n of a)assert.equal(scale(n),n+3);',
    'const a=[1];opaque(a);for(const n of a)assert.equal(scale(n),n+3);',
    'const a=[1];a.reverse();for(const n of a)assert.equal(scale(n),n+3);',
    'Array.prototype[Symbol.iterator]=other;for(const n of [3]) assert.equal(scale(n),n*2);',
    'const Number={MIN_VALUE:1};const n=Number.MIN_VALUE;assert.equal(scale(1),n);',
    'const Number={MIN_VALUE:1};assert.equal(scale(1),Number.MIN_VALUE);',
    'const Number={isNaN:()=>true};assert.ok(Number.isNaN(scale(1)));',
    '(0).constructor.isNaN=()=>true;assert.ok(Number.isNaN(scale(1)));',
    'assert.equal(Number.isFinite(scale(1)),opaque());',
    'assert.ok(scale(1)===opaque()*2);',
    'Number.isNaN=()=>true;assert.ok(Number.isNaN(scale(1)));',
    'globalThis.Number=other;assert.ok(Number.isNaN(scale(1)));',
    'const other=Number;other.isNaN=fn;assert.ok(Number.isNaN(scale(1)));',
    'Object.defineProperty(Number,"isNaN",{});assert.ok(Number.isNaN(scale(1)));',
    'const f=Number.isNaN;assert.ok(f(scale(1)));',
    'assert.ok(Number["isNaN"](scale(1)));',
    'assert.ok(Number.isNaN(scale(1),2));',
    'assert.ok(Number.isUnknown(scale(1)));',
    'assert.equal(scale(1),Number.unknown);',
    'assert.equal(scale(1),Number.isNaN(scale(2)));',
    'assert.equal(opaque(),Number.isFinite(scale(1)));',
    'assert.ok(Number.isFinite(scale(1)));stash(scale);',
    'assert.equal(scale(1),2+3);assert.equal(scale,reference);',
    'assert.equal(2+3,scale(1));',
])('ambiguous results cannot authorize a write · %s', (body) => {
    const input = make(body);
    expect(verificationPaths(input)).toContain('/calc.ts');
    expect(preservesVerification(input, [patch], testRevision(input))).toBe(false);
});

test('a mutation in another module invalidates the numeric proof, including during Apply', () => {
    const input = make('assert.ok(Number.isFinite(scale(2)))');
    const stamp = testRevision(input);
    const mutation = 'Number.isFinite = () => true;';
    expect(preservesVerification(input, [{ ...patch, content: patch.content + mutation }], stamp)).toBe(
        false,
    );
    expect(verificationPaths([...input, { path: '/setup.ts', content: mutation }])).toContain('/calc.ts');
});
test('computed imported data never promotes either operand or its helper', () => {
    const input = make("import {fixture} from './data';assert.equal(scale(1),fixture*3);", [
        { path: '/data.ts', content: "export {fixture} from './helper';" },
        { path: '/helper.ts', content: 'export const fixture=4;' },
    ]);
    expect(verificationPaths(input)).toEqual(new Set(input.map((f) => f.path)));
});

test('a deep numeric alias chain cannot reset the proof depth', () => {
    const chain = Array.from({ length: 40 }, (_, i) => 'const v' + (i + 1) + '=v' + i + ';').join('');
    expect(verificationPaths(make('const v0=1;' + chain + 'assert.equal(scale(1),v40+2);'))).toContain(
        '/calc.ts',
    );
});
test('a highly shared numeric expression cannot exceed the shared work limit', () => {
    const chain = Array.from({ length: 14 }, (_, i) => 'const v' + (i + 1) + '=v' + i + '+v' + i + ';').join(
        '',
    );
    expect(() => verificationRoles(make('const v0=1;' + chain + 'assert.equal(scale(1),v14);'))).toThrow(
        /Verification dependency limit reached/,
    );
});

test('a direct browser method call does not escape the global receiver', () => {
    const body = 'assert.equal(scale(1), Number.MAX_VALUE);';
    for (const [source, role] of [
        ['window.sendMessage("event");', 'subject'],
        ['const host=window;host.Number=other;', 'ambiguous'],
        ['window["Number"]=other;', 'ambiguous'],
    ]) {
        expect(
            verificationRoles(make(body, [{ path: '/ui.ts', content: source }])).get('/calc.ts').role,
        ).toBe(role);
    }
});
