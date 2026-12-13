import {scopedReadinessIssues} from '../../src/utils/plugins/validation/scopedProcessReadiness';

const check = (expression, answer = 'Connected only on a complete line "Connection Established"') =>
    scopedReadinessIssues([{path:'/session.ts', content:
        'const marker = "Connection Established"; export const ready = (text:string) => ' + expression}], [answer]);

test('exact readiness decisions reject substring matches, including aliased strings', () => {
    expect(check('text.includes(marker)')).toHaveLength(1);
    expect(check('text.endsWith("Connection Established")')).toHaveLength(1);
    expect(check('text === marker')).toEqual([]);
    expect(check('text.split("\\n").includes(marker)')).toEqual([]);
    expect(check('text.includes("unrelated")')).toEqual([]);
    expect(check('text.includes(marker)', 'Look for the substring "Connection Established"')).toEqual([]);
});
