import fs from 'node:fs';
import path from 'node:path';
import {mapPromptBlocks, authorizeBlockOmission, runPromptAblation, validatePromptAblationReport} from '../../scripts/evaluations/promptAblation';

test('discovers only repeated benign guidance and protects unknown and dynamic SDK blocks', () => {
    const prompt = ['Use concise prose.', 'Use concise prose.', 'Use an undiscovered instruction.', 'Use an undiscovered instruction.',
        'SDK CONTRACT BEGIN: sentinel\nexport declare function required(): void;\nSDK CONTRACT END: sentinel'].join('\n\n');
    const sourceAnchor = 'Use concise prose.\nUse concise prose.';
    const blocks = mapPromptBlocks(prompt, 'SDK CONTRACT BEGIN: sentinel\nexport declare function required(): void;\nSDK CONTRACT END: sentinel',
        {assemblySource: sourceAnchor});
    expect(blocks.filter(block => block.role === 'candidate')).toHaveLength(2);
    expect(blocks.filter(block => block.preview === 'Use an undiscovered instruction.').every(block => block.role === 'protected')).toBe(true);
    expect(blocks.find(block => block.role === 'dynamic-sdk-evidence').classification).toBe('protected');
    expect(authorizeBlockOmission(blocks.find(block => block.role === 'protected')).accepted).toBe(false);
});

test('runs actual focused prompt assembly offline and writes computed fail-closed artifacts', async () => {
    const outputDirectory = path.resolve('benchmarks/prompt-ablation');
    const report = await runPromptAblation({outputDirectory});
    expect(validatePromptAblationReport(report)).toBe(true);
    expect(report.mode).toBe('offline-mock-only');
    expect(report.baseline.assertions.every(assertion => assertion.passed)).toBe(true);
    expect(report.negativeControls.find(control => control.id === 'required-sdk-contract-removal')).toMatchObject({
        classification: 'regression', requiredContractPresent: false, dispatches: 0,
    });
    expect(report.negativeControls.find(control => control.id === 'protected-block-removal')).toMatchObject({
        classification: 'protected', rejectedBeforeDispatch: true, dispatches: 0,
    });
    expect(report.combinedCandidateTesting.status).toBe('untested');
    expect(report.limitations.modelBehaviorEquivalence).toBe('not-demonstrated');
    expect(report.examples).toEqual({positiveBaselineFixtureId: report.fixtures[0].id,
        negativeControlId: 'required-sdk-contract-removal'});
    expect(JSON.parse(fs.readFileSync(path.join(outputDirectory, 'report.json'), 'utf8'))).toEqual(report);
    expect(fs.readFileSync(path.join(outputDirectory, 'summary.md'), 'utf8')).toContain('does not establish model behavior or quality equivalence');
});

test('rejects malformed, failing-baseline, and unequal-fixture reports', async () => {
    const report = await runPromptAblation({outputDirectory: path.resolve('benchmarks/prompt-ablation')});
    expect(() => validatePromptAblationReport({...report, variants: [null]})).toThrow('variant is malformed or used unequal fixtures');
    expect(() => validatePromptAblationReport({...report, baseline: {...report.baseline, assertions: []}})).toThrow('baseline is missing, failed');
    expect(() => validatePromptAblationReport({...report, fixtures: []})).toThrow('missing required results');
    expect(() => validatePromptAblationReport({...report, variants: [{id: 'unequal-fixture', fixtureIds: ['different-fixture'],
        assertions: [{id: 'observed', passed: true}], classification: 'offline-candidate', omittedBlocks: ['candidate'], requestCount: 1}]}))
        .toThrow('variant is malformed or used unequal fixtures');
    expect(() => validatePromptAblationReport({...report, blocks: [...report.blocks, {...report.blocks[0],
        id: 'unmeasured-candidate', role: 'candidate', classification: 'inconclusive'}]}))
        .toThrow('missing a candidate result or has inconsistent block classifications');
    if (report.variants.length) {
        expect(() => validatePromptAblationReport({...report, variants: [{...report.variants[0], fixtureDigests: ['different-digest']}]}))
            .toThrow('variant is malformed or used unequal fixtures');
    }
});