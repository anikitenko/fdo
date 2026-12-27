/** @jest-environment node */
import { parse } from '@babel/parser';
import { analyzeBindings } from '../../src/utils/ai/gateway/bindingEvidence.cjs';
import { numericContract } from '../../src/utils/ai/gateway/numericContract';
import { correctionPrompt, focusedFailure, publicControls } from '../../src/utils/ai/gateway/repairExamples';
import { workspaceRepairContext } from '../../src/utils/plugins/validation/workspaceRepairContext';

const field = 'export interface Row { /** date with offset */ stamp:string }';
const project = '/** calendar day */ export function local(s:string){return s.slice(0,10)}';
const utc = '/** UTC day */ export function utc(s:string){return new Date(s).toISOString().slice(0,10)}';
const goal = 'Preserve the calendar date';
test('public projections separate instant from wall date without loading a workspace module', () => {
    const port = project + '\n' + utc;
    const { counterfactual } = analyzeBindings([field, port], goal);
    expect(counterfactual.observations).toEqual([
        {
            operation: 'local',
            sameWallClockUnchanged: true,
            sameInstantUnchanged: false,
            representation: 'civil day',
        },
        { operation: 'utc', sameWallClockUnchanged: false, sameInstantUnchanged: true, representation: 'UTC day' },
    ]);
    const target = {
        path: '/main.ts',
        content:
            "import {Row} from './row'; import {local,utc} from './port'; export function run(r:Row){return local(r.stamp)}",
    };
    const files = [target, { path: '/row.ts', content: field }, { path: '/port.ts', content: port }];
    expect(workspaceRepairContext(target.path, files, [], { goal })).toContain('Conditional contract checks');
    expect(workspaceRepairContext(target.path, files, [], { goal, compact: true })).not.toContain(
        'Conditional contract checks',
    );
});
test.each([
    [project.replace('local', 'other')],
    [utc.replace('new Date(s)', 'globalThis.sideEffect(s)')],
    ['const Date=mock;' + utc],
    [utc.replace('s:string', 's:string,Date:any')],
])('unsupported, tied or shadowed projections abstain (%s)', (other) => {
    expect(analyzeBindings([field, project, other], goal).counterfactual).toBeUndefined();
});
test('lookup alternatives model falsy, missing and present values without copying a fallback string', () => {
    const source = ['|| "do not echo"', '?? "do not echo"', '']
        .map(
            (op, i) =>
                '/** fallback */ export function read' + i + '(key:string){return catalogue[key] ' + op + ';}',
        )
        .join('\n');
    const { counterfactual } = analyzeBindings([field, source], 'Handle a missing fallback and an empty override');
    expect(counterfactual.observations.map((o) => o.lookup)).toEqual([
        { preservesEmpty: false, suppliesMissing: true },
        { preservesEmpty: true, suppliesMissing: true },
        { preservesEmpty: true, suppliesMissing: false },
    ]);
    expect(JSON.stringify(counterfactual)).not.toContain('do not echo');
});
test('case collisions are visible while synthetic values and prefixes stay local', () => {
    const source =
        '/** account key */ export function route(x:string){return "sensitive/"+x}\n' +
        '/** account key */ export function fold(x:string){return x.toUpperCase()}';
    const { counterfactual } = analyzeBindings([field, source], 'Use the account key');
    expect(counterfactual.observations.map((x) => x.identity)).toEqual(['collision', 'qualified']);
    expect(JSON.stringify(counterfactual)).not.toMatch(/sensitive|007/);
});
const fn = (expr) => parse('function f(a,b){return ' + expr + '}').program.body[0];
const failure = { verified: true, input: '[0.1,0.2]', actual: '0.30000000000000004', expected: '0.3' };
const controls = [
    ['[1,0]', '1'],
    ['[0,1]', '1'],
    ['[-0,-0]', '-0'],
];
test('challenge the declaration outside the fitting set, preserving signed zero', () => {
    const contract = numericContract(fn('a+b'), [failure], controls);
    expect(contract).toMatchObject({
        samples: 4,
        compatible: ['decimal sum'],
        contrast: {
            from: failure.input,
            input: '[0.4,0.2]',
            predicted: '0.6',
            observed: '0.6000000000000001',
        },
    });
    expect(numericContract(fn('a+b'), [failure], [...controls, ['[-0,-0]', '0']])).toBeUndefined();
});
test('counterfactuals require fresh measurements, enough independent rows and consistent controls', () => {
    for (const row of [
        { ...failure, verified: false },
        { ...failure, actual: '0.31' },
        { ...failure, expected: '90' },
    ]) {
        expect(numericContract(fn('a+b'), [row], controls)).toBeUndefined();
    }
    expect(numericContract(fn('a+b'), [failure], [controls[0], controls[0]])).toBeUndefined();
    expect(numericContract(fn('unknown(a,b)'), [failure], controls)).toBeUndefined();
    expect(numericContract(fn('a+b'), [failure], [...controls, [failure.input, failure.actual]])).toBeUndefined();
});
test('a public failure can inform a correction without changing checks or reviving evidence on a private failure', () => {
    const file = { path: '/f.ts', content: 'export function combine(x:number,y:number){return x-y;}' };
    const cases = [
        [2, 3, 5],
        [5, 0, 5],
        [1, 0, 1],
    ];
    const spec = {
        path: '/f.test.ts',
        content:
            "import {test} from 'node:test'; import assert from 'node:assert/strict';import {combine} from './f';" +
            cases
                .map(
                    ([x, y, z], i) =>
                        "test('case" + i + "',()=>assert.equal(combine(" + x + ',' + y + '),' + z + '));',
                )
                .join('\n'),
    };
    const results = cases.map((_, i) => ({
        name: 'case' + i,
        file: spec.path,
        passed: i > 0,
        ...(!i && { failureKind: 'assertion', comparison: { expected: '5', actual: '-1' } }),
    }));
    const focus = focusedFailure({ workspace: [file, spec], files: [file], results });
    expect(focus.contract).toMatchObject({
        samples: 3,
        compatible: ['sum', 'decimal sum'],
        contrast: { input: '[-2,3]', predicted: '1', observed: '-5' },
    });
    const prompt = (f, budget = 10000) => correctionPrompt({ focus: f, source: file.content, budget }).text;
    expect(prompt(focus)).toContain('inferredContract');
    const original = prompt({ ...focus, contract: undefined });
    expect(prompt(focus, Buffer.byteLength(JSON.stringify(original)))).toEqual(original);
    expect(prompt(publicControls(focus, [file]))).not.toContain('inferredContract');
    expect(
        focusedFailure({ workspace: [file, spec], files: [file], results, selection: [] }).contract,
    ).toBeUndefined();
});
