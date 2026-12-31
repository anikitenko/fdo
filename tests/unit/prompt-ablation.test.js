import fs from 'node:fs';
import path from 'node:path';
import {mapPromptBlocks, authorizeBlockOmission, runPromptAblation, validatePromptAblationReport} from '../../scripts/evaluations/promptAblation';

test('does not promote repeated text without an exact reviewed replacement mapping', () => {
    const prompt = ['Use concise prose.', 'Use concise prose.', 'Use an undiscovered instruction.', 'Use an undiscovered instruction.',
        'SDK CONTRACT BEGIN: sentinel\nexport declare function required(): void;\nSDK CONTRACT END: sentinel'].join('\n\n');
    const blocks = mapPromptBlocks(prompt, 'SDK CONTRACT BEGIN: sentinel\nexport declare function required(): void;\nSDK CONTRACT END: sentinel');
    expect(blocks.filter(block => block.role === 'candidate')).toHaveLength(0);
    expect(blocks.filter(block => block.preview === 'Use concise prose.').every(block => block.role === 'protected')).toBe(true);
    expect(blocks.filter(block => block.preview === 'Use an undiscovered instruction.').every(block => block.role === 'protected')).toBe(true);
    expect(blocks.find(block => block.role === 'dynamic-sdk-evidence').classification).toBe('protected');
    expect(authorizeBlockOmission(blocks.find(block => block.role === 'protected')).accepted).toBe(false);
});

test('runs actual focused prompt assembly offline and writes computed fail-closed artifacts', async () => {
    const outputDirectory = path.resolve('artifacts/prompt-ablation');
    const report = await runPromptAblation();
    expect(report.sdkVersion).toBe(require('@anikitenko/fdo-sdk/package.json').version);
    expect(validatePromptAblationReport(report)).toBe(true);
    expect(report.mode).toBe('offline-mock-only');
    expect(report.baseline.assertions.every(assertion => assertion.passed)).toBe(true);
    expect(report.baseline.assertions.find(assertion => assertion.id === 'mock-validation-callback-invoked-for-approved-file')?.passed).toBe(true);
    expect(report.baseline.assertions.some(assertion => assertion.id === 'deterministic-local-validation-accepted-file')).toBe(false);
    expect(report.baseline.validation.mockValidationCallbacks.length).toBeGreaterThan(0);
    expect(report.baseline.validation.mockValidationCallbacks.every(call => call.implementation === 'harness-mock'
        && call.returnedErrors === 0)).toBe(true);
    expect(report.productionPredicateControl).toMatchObject({
        predicateId: 'validateGeneratedPluginFiles', status: 'verified', execution: 'direct-production-function-call',
        validInput: {accepted: true, output: {errors: []}},
        invalidInput: {rejected: true, expectedReasonObserved: true},
    });
    expect(report.productionPredicateControl.invalidInput.output.errors).toEqual(expect.arrayContaining([
        expect.stringContaining(report.productionPredicateControl.invalidInput.expectedReason),
    ]));
    expect(report.productionPredicateControl.predicate.gatewayCaller).toMatchObject({
        module: 'src/utils/ai/gateway/candidateValidation.js', symbol: 'candidateValidator',
    });
    expect(report.negativeControls.find(control => control.id === 'required-sdk-contract-removal')).toMatchObject({
        classification: 'regression', requiredContractPresent: false, dispatches: 0,
    });
    expect(report.negativeControls.find(control => control.id === 'protected-block-removal')).toMatchObject({
        classification: 'protected', rejectedBeforeDispatch: true, dispatches: 0,
    });
    expect(report.positiveControl.classification).toBe('offline-candidate');
    expect(report.positiveControl.candidates.length).toBeGreaterThan(0);
    expect(report.positiveControl.variants.length).toBe(report.positiveControl.candidates.length);
    expect(report.positiveControl.variants.every(variant => variant.classification === 'offline-candidate'
        && variant.assertions.every(assertion => assertion.passed))).toBe(true);
    expect(report.positiveControl.variants.every(variant => variant.assertions.some(assertion =>
        assertion.id === 'mapped-replacement-contract-present-exactly-once' && assertion.passed))).toBe(true);
    expect(report.positiveControl.variants.every(variant => variant.assertions.some(assertion =>
        assertion.id === 'permissions-and-all-other-prompt-text-unchanged' && assertion.passed))).toBe(true);
    const blockedDomFact = report.candidateDiscovery.reviewedMappings.find(mapping => mapping.id === 'dom-builder-string-fact-v1');
    expect(blockedDomFact).toMatchObject({classification: 'inconclusive', status: 'replacement-missing'});
    expect(blockedDomFact.sourceSpan.preview).toBe('DOM builders still return HTML strings, not Elements.');
    expect(blockedDomFact.matchesObserved).toBeGreaterThan(0);
    expect(blockedDomFact.variantCharacterCount).toBeNull();
    expect(report.negativeControls.find(control => control.id === 'missing-replacement-contract')).toMatchObject({
        classification: 'inconclusive', status: 'replacement-missing', rejectedBeforeDispatch: true, dispatches: 0,
    });
    expect(report.negativeControls.find(control => control.id === 'invalid-replacement-metadata')).toMatchObject({
        classification: 'inconclusive', status: 'replacement-invalid', rejectedBeforeDispatch: true, dispatches: 0,
    });
    expect(report.negativeControls.find(control => control.id === 'similar-but-different-clause')).toMatchObject({
        classification: 'protected', status: 'no-exact-match', rejectedBeforeDispatch: true, dispatches: 0,
    });
    expect(report.negativeControls.find(control => control.id === 'mixed-security-permission-clause')).toMatchObject({
        classification: 'protected', status: 'protected-clause', rejectedBeforeDispatch: true, dispatches: 0,
    });
    expect(report.negativeControls.find(control => control.id === 'unproven-production-predicate')).toMatchObject({
        classification: 'inconclusive', status: 'production-predicate-unproven', rejectedBeforeDispatch: true, dispatches: 0,
    });
    expect(blockedDomFact.replacement.evidenceType).toBe('sdk-contract');
    expect(report.blocks.filter(block => block.role === 'candidate').length).toBe(report.variants.length);
    expect(report.combinedCandidateTesting.status).toBe('untested');
    expect(report.limitations.modelBehaviorEquivalence).toBe('not-demonstrated');
    expect(report.examples).toEqual({positiveBaselineFixtureId: report.fixtures[0].id,
        positiveControlId: 'synthetic-verified-sdk-fact', negativeControlId: 'required-sdk-contract-removal'});
    expect(JSON.parse(fs.readFileSync(path.join(outputDirectory, 'report.json'), 'utf8'))).toEqual(report);
    const summary = fs.readFileSync(path.join(outputDirectory, 'summary.md'), 'utf8');
    expect(summary).toContain('does not establish model behavior or quality equivalence');
    expect(summary).toContain('Synthetic positive control');
    expect(summary).toContain('real FDO candidate count:');
    expect(summary).toContain('Reviewed factual mappings:');
    expect(summary).toContain('Gateway predicate audit: `validateGeneratedPluginFiles` **verified**');
    expect(summary).toContain('callbacks are injected harness mocks');
});

test('rejects malformed, failing-baseline, and unequal-fixture reports', async () => {
    const report = await runPromptAblation();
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