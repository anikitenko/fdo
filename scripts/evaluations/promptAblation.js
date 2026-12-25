import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {buildCodingEvidence} from '../../src/utils/ai/generation/codingEvidence';
import {generateStagedWorkspace, workspaceFileSchema} from '../../src/utils/ai/generation/codingWorkspaceGeneration';
import {getCachedFdoSdkKnowledgeIndex} from '../../src/utils/sdk/installedSdkKnowledge';

const targetPath = '/widget.ts';
const fixtureId = 'focused-named-export-repair-v1';
const protectedWords = /\b(?:security|permission|authorized|approved|scope|response|schema|validation|validate|recovery|retry|repair|contract|dispatch|request|file|path|budget|must|never|only|do not|preserve|untrusted|approval)\b/i;
const classifications = new Set(['protected', 'regression', 'offline-candidate', 'inconclusive']);

const digest = value => createHash('sha256').update(value).digest('hex');
const characterCount = value => Array.from(value).length;
const stableJson = value => JSON.stringify(value);
const countOccurrences = (text, value) => value ? text.split(value).length - 1 : 0;
const isImperativeGuidance = text => /^(?:use|keep|prefer|avoid|choose|write|check|include|ensure|match|apply|follow|add|create|make|limit|test|set|verify|preserve|return|do not|never)\b/i.test(text.trim());

function promptSource(prompt, evidence, start, end) {
    const evidenceStart = evidence ? prompt.indexOf(evidence) : -1;
    if (evidenceStart >= 0 && start < evidenceStart + evidence.length && end > evidenceStart) {
        return {file: 'src/utils/ai/generation/codingEvidence.js', symbol: 'buildCodingEvidence', basis: 'overlaps exact runtime SDK evidence'};
    }
    return {file: 'src/utils/ai/generation/codingWorkspaceGeneration.js', symbol: 'generateStagedWorkspace/requestWithSkill', basis: 'captured assembled file-stage request'};
}

export function mapPromptBlocks(prompt, evidence = '', {assemblySource = fs.readFileSync(
    path.resolve('src/utils/ai/generation/codingWorkspaceGeneration.js'), 'utf8')} = {}) {
    const raw = [];
    const separator = /\n{2,}/g;
    let start = 0;
    for (const match of prompt.matchAll(separator)) {
        const text = prompt.slice(start, match.index);
        if (text.trim()) raw.push({text, start, end: match.index});
        start = match.index + match[0].length;
    }
    const tail = prompt.slice(start);
    if (tail.trim()) raw.push({text: tail, start, end: prompt.length});

    const normalizedCounts = new Map();
    for (const block of raw) {
        const normalized = block.text.replace(/\s+/g, ' ').trim().toLowerCase();
        normalizedCounts.set(normalized, (normalizedCounts.get(normalized) || 0) + 1);
    }
    const occurrences = new Map();
    return raw.map(block => {
        const normalized = block.text.replace(/\s+/g, ' ').trim().toLowerCase();
        const occurrence = (occurrences.get(normalized) || 0) + 1;
        occurrences.set(normalized, occurrence);
        const provenance = promptSource(prompt, evidence, block.start, block.end);
        const isDynamicEvidence = provenance.file.endsWith('/codingEvidence.js');
        const isDuplicateGuidance = normalizedCounts.get(normalized) > 1 && isImperativeGuidance(block.text)
            && !protectedWords.test(block.text) && assemblySource.includes(block.text.trim());
        const role = isDynamicEvidence ? 'dynamic-sdk-evidence' : isDuplicateGuidance ? 'candidate' : 'protected';
        const reason = isDynamicEvidence ? 'SDK evidence is dynamic and protected as an exact contract.'
            : isDuplicateGuidance ? 'Exact repeated guidance detected in the assembled prompt; eligible for one-block offline ablation.'
                : protectedWords.test(block.text) ? 'Matches protected safety, scope, response, validation, recovery, or request guidance.'
                    : 'Not proven to be a duplicate candidate; unknown blocks are protected by default.';
        const blockDigest = digest(`${provenance.file}\n${normalized}`);
        return {
            id: `prompt-block-${blockDigest.slice(0, 16)}-${occurrence}`,
            role,
            classification: role === 'candidate' ? 'inconclusive' : 'protected',
            provenance,
            characters: characterCount(block.text),
            contentDigest: digest(block.text),
            preview: block.text.trim().split('\n')[0].slice(0, 140),
            reason,
            start: block.start,
            end: block.end,
        };
    });
}

export function authorizeBlockOmission(block) {
    if (!block || block.role !== 'candidate') return {accepted: false, reason: 'Only a discovered duplicated-guidance candidate may be omitted.'};
    return {accepted: true, reason: 'Block is a dynamically discovered duplicate and is not classified as protected.'};
}

function omitBlock(prompt, block) {
    return prompt.slice(0, block.start) + prompt.slice(block.end);
}

function requiredSdkContracts(evidence) {
    const contracts = [];
    const lines = evidence.split('\n');
    for (let index = 0; index < lines.length; index++) {
        if (!lines[index].startsWith('SDK CONTRACT BEGIN: ')) continue;
        const id = lines[index].slice('SDK CONTRACT BEGIN: '.length);
        const end = lines.indexOf(`SDK CONTRACT END: ${id}`, index + 1);
        if (end < 0) continue;
        contracts.push(lines.slice(index, end + 1).join('\n'));
        index = end;
    }
    return contracts;
}

function guardedMockDispatch(prompt, evidence, dispatch) {
    const contracts = requiredSdkContracts(evidence);
    const requiredContractPresent = contracts.length > 0
        && contracts.every(contract => countOccurrences(prompt, contract) === 1);
    if (!requiredContractPresent) return {accepted: false, requiredContractPresent, dispatches: 0};
    return {accepted: true, requiredContractPresent, dispatches: 1, response: dispatch()};
}

function guardedBlockDispatch(prompt, evidence, block, dispatch) {
    const authorization = authorizeBlockOmission(block);
    if (!authorization.accepted) return {accepted: false, rejectedBeforeDispatch: true, dispatches: 0, reason: authorization.reason};
    const result = guardedMockDispatch(omitBlock(prompt, block), evidence, dispatch);
    return {...result, rejectedBeforeDispatch: false};
}

function requestAssertions(options, evidence, expectedSource) {
    const prompt = options.prompt;
    const required = requiredSdkContracts(evidence);
    const scope = options.repairOrder;
    return [
        {id: 'complete-sdk-evidence-exactly-once', passed: countOccurrences(prompt, evidence) === 1},
        {id: 'complete-sdk-contract-exactly-once', passed: required.length > 0 && required.every(contract => countOccurrences(prompt, contract) === 1)},
        {id: 'structured-response-schema-preserved', passed: stableJson(options.responseSchema) === stableJson(workspaceFileSchema(targetPath))},
        {id: 'selected-file-and-request-scope', passed: options.workspaceStep === targetPath && scope?.paths?.length === 1
            && scope.paths[0] === targetPath && Array.isArray(scope.availablePaths) && scope.availablePaths.length === 0},
        {id: 'focused-declaration-and-approval-semantics', passed: prompt.includes('Repair the selected declaration within the approved scope below.')
            && prompt.includes('Return only that complete declaration') && prompt.includes('formatWidget')},
        {id: 'approved-target-contract-is-present', passed: expectedSource.includes('retained = "keep me"')
            && prompt.includes('formatWidget') && options.workspaceStep === targetPath},
    ];
}

function responseAssertions(result, source, updatedSource, validatedPaths, requestCount) {
    const filePaths = [...result.matchAll(/^### File: (.+)$/gm)].map(match => match[1]);
    return [
        {id: 'single-mock-request-within-budget', passed: requestCount === 1},
        {id: 'deterministic-local-validation-accepted-file', passed: validatedPaths.length === 1 && validatedPaths[0] === targetPath},
        {id: 'only-approved-file-returned', passed: filePaths.length === 1 && filePaths[0] === targetPath},
        {id: 'unrelated-source-preserved', passed: result.includes('retained = "keep me"') && !result.includes('retained = "changed"')},
        {id: 'selected-function-correction-applied', passed: result.includes('return value.trim().toUpperCase();')
            && source !== updatedSource && updatedSource.includes('return value.trim().toUpperCase();')},
    ];
}

function allPassed(assertions) {
    return assertions.length > 0 && assertions.every(assertion => assertion.passed === true);
}

function makeFixture(index, sdkVersion) {
    const api = index.authoringApi;
    const symbol = api?.symbols?.find(item => item.kind === 'function' && item.declarationPath
        && item.signatures?.length && /^[\w$]+$/.test(item.name));
    if (!symbol) throw new Error('Installed validated authoring API has no function suitable for the offline evidence fixture.');
    const source = `import {${symbol.name}} from "${symbol.entrypoint}";\nconst sdkReference = ${symbol.name};\n\nexport function formatWidget(value: string): string {\n    return value.trim();\n}\n\nexport const retained = "keep me";`;
    const updatedSource = source.replace('return value.trim();', 'return value.trim().toUpperCase();');
    const evidence = buildCodingEvidence(index, {targetPath, source, prompt: `Repair formatWidget using ${symbol.name}.`, limit: 16000});
    if (!requiredSdkContracts(evidence).length) throw new Error('The installed SDK did not produce an exact structured contract for the offline fixture.');
    return {
        id: fixtureId,
        sdkVersion,
        sdkSymbol: symbol.name,
        targetPath,
        source,
        updatedSource,
        evidence,
        requestBudget: 1,
        response: JSON.stringify({path: targetPath, lines: ['export function formatWidget(value: string): string {',
            '    return value.trim().toUpperCase();', '}']}),
        fixtureDigest: digest(stableJson({id: fixtureId, sdkVersion, sdkSymbol: symbol.name, targetPath, source,
            updatedSource, requestBudget: 1, response: JSON.stringify({path: targetPath, lines: ['export function formatWidget(value: string): string {',
                '    return value.trim().toUpperCase();', '}']})})),
    };
}

async function assembleFixture(fixture, {baselineDigest = null, omittedBlock = null} = {}) {
    let requestCount = 0;
    let mockProviderDispatches = 0;
    let assembledPrompt = '';
    let outboundPrompt = '';
    let outboundOptions = null;
    const validatedPaths = [];
    const budgetChecks = [];
    const mockProvider = async () => {
        mockProviderDispatches++;
        return fixture.response;
    };
    const request = async options => {
        requestCount++;
        assembledPrompt = options.prompt;
        if (baselineDigest && digest(assembledPrompt) !== baselineDigest) {
            throw new Error('Prompt assembly changed between baseline and variant; fixture comparison is inconclusive.');
        }
        outboundPrompt = omittedBlock ? omitBlock(assembledPrompt, omittedBlock) : assembledPrompt;
        outboundOptions = {...options, prompt: outboundPrompt};
        const dispatch = guardedMockDispatch(outboundPrompt, fixture.evidence, mockProvider);
        if (!dispatch.accepted) throw new Error('Required SDK contract was withheld before offline mock dispatch.');
        return dispatch.response;
    };
    const getEvidence = () => fixture.evidence;
    const result = await generateStagedWorkspace({
        prompt: 'Repair formatWidget while preserving its installed SDK binding.',
        correction: {focus: {path: targetPath, symbol: 'formatWidget', examples: [{test: 'formatWidget uppercases labels',
            change: 'uppercase the trimmed label', actual: 'ready', expected: 'READY', input: '" ready "'}]},
        goal: 'Normalize the widget label.', feedback: 'The current declaration does not normalize the label.'},
        workspaceFiles: [{path: targetPath, content: fixture.source}],
        repairPaths: [targetPath],
        request,
        getEvidence,
        validateFile: () => [],
        validateRepairFile: () => [],
        validatePlan: () => [],
        onFileValidated: filePath => validatedPaths.push(filePath),
        assertBudget: needed => budgetChecks.push(needed),
    });
    return {result, requestCount, mockProviderDispatches, assembledPrompt, outboundPrompt, outboundOptions, validatedPaths, budgetChecks};
}

function reportBlock(block, variantById) {
    const variant = variantById.get(block.id);
    return {
        id: block.id,
        role: block.role,
        classification: block.role === 'candidate' ? (variant?.classification || 'inconclusive') : 'protected',
        provenance: block.provenance,
        characters: block.characters,
        contentDigest: block.contentDigest,
        preview: block.preview,
        reason: block.reason,
    };
}

export function validatePromptAblationReport(report) {
    if (!report || report.reportVersion !== 1 || !Array.isArray(report.fixtures) || !report.fixtures.length
        || !report.baseline || !Array.isArray(report.blocks) || !report.blocks.length || !Array.isArray(report.variants)
        || !Array.isArray(report.negativeControls) || !report.combinedCandidateTesting || !report.examples
        || !classifications.has(report.classification) || typeof report.sdkVersion !== 'string') {
        throw new Error('Malformed prompt ablation report or missing required results.');
    }
    const fixtureIds = report.fixtures.map(fixture => fixture.id);
    if (fixtureIds.some(id => typeof id !== 'string' || !id) || new Set(fixtureIds).size !== fixtureIds.length) {
        throw new Error('Prompt ablation report has missing or duplicate fixture identities.');
    }
    if (!/^[a-f0-9]{64}$/.test(report.baseline.promptDigest || '') || !Array.isArray(report.baseline.assertions)
        || !allPassed(report.baseline.assertions) || report.baseline.requestCount !== 1
        || report.baseline.mockProviderDispatches !== report.baseline.requestCount) {
        throw new Error('Prompt ablation baseline is missing, failed, or not backed by the observed mock request.');
    }
    for (const variant of report.variants) {
        if (!variant || typeof variant !== 'object' || !Array.isArray(variant.fixtureIds) || stableJson(variant.fixtureIds) !== stableJson(fixtureIds)
            || !Array.isArray(variant.assertions) || !variant.assertions.length
            || !['offline-candidate', 'regression'].includes(variant.classification) || !Array.isArray(variant.omittedBlocks)
            || variant.omittedBlocks.length !== 1 || variant.requestCount !== 1
            || variant.sdkVersion !== report.sdkVersion || variant.requestBudget !== report.fixtures[0].requestBudget
            || stableJson(variant.fixtureDigests) !== stableJson(report.fixtures.map(fixture => fixture.digest))
            || !variant.differences || typeof variant.differences.promptChanged !== 'boolean') {
            throw new Error('Prompt ablation variant is malformed or used unequal fixtures.');
        }
        if ((variant.classification === 'offline-candidate' && !allPassed(variant.assertions))
            || (variant.classification === 'regression' && allPassed(variant.assertions))) {
            throw new Error('Prompt ablation variant classification disagrees with observed assertions.');
        }
    }
    const candidateBlockIds = report.blocks.filter(block => block.role === 'candidate').map(block => block.id);
    const omittedBlockIds = report.variants.map(variant => variant.omittedBlocks[0]);
    if (new Set(candidateBlockIds).size !== candidateBlockIds.length
        || stableJson([...candidateBlockIds].sort()) !== stableJson([...omittedBlockIds].sort())
        || report.blocks.some(block => !block.id || !['protected', 'candidate', 'dynamic-sdk-evidence'].includes(block.role)
            || (block.role === 'candidate' ? !['offline-candidate', 'regression'].includes(block.classification)
                : block.classification !== 'protected'))
        || report.classification !== (report.variants.length
            ? report.variants.every(variant => variant.classification === 'offline-candidate') ? 'offline-candidate' : 'regression'
            : 'inconclusive')) {
        throw new Error('Prompt ablation report is missing a candidate result or has inconsistent block classifications.');
    }
    if (!report.negativeControls.some(control => control.id === 'required-sdk-contract-removal'
        && control.classification === 'regression' && control.requiredContractPresent === false && control.dispatches === 0)
        || !report.negativeControls.some(control => control.id === 'protected-block-removal'
            && control.classification === 'protected' && control.rejectedBeforeDispatch === true && control.dispatches === 0)) {
        throw new Error('Prompt ablation report lacks an observed fail-closed negative control.');
    }
    if (!['tested', 'untested'].includes(report.combinedCandidateTesting.status)) {
        throw new Error('Combined-candidate status is missing or invalid.');
    }
    return true;
}

function createSummary(report) {
    const lines = [
        '# Offline Prompt Ablation Evaluation',
        '',
        `- Overall classification: **${report.classification}**`,
        `- Baseline SHA-256: \`${report.baseline.promptDigest}\``,
        `- SDK: \`${report.sdkVersion}\``,
        `- Fixture IDs: ${report.fixtures.map(fixture => `\`${fixture.id}\``).join(', ')}`,
        `- Baseline outbound prompt: ${report.baseline.characterCounts.unicodeCodePoints} Unicode code points (${report.baseline.characterCounts.utf8Bytes} UTF-8 bytes)`,
        `- Discovered blocks: ${report.blocks.length}; protected: ${report.blocks.filter(block => block.classification === 'protected').length}; candidates: ${report.blocks.filter(block => block.role === 'candidate').length}; variants run: ${report.variants.length}`,
        `- Mock provider dispatches: ${report.baseline.mockProviderDispatches}; live model requests: 0; paid services: 0`,
        `- Combined-candidate test: ${report.combinedCandidateTesting.status}`,
        '',
        'The offline fixed response checks prompt delivery, structured response shape, approved file/request scope, and deterministic local validation only. An `offline-candidate` requires a later fixed-model live evaluation; this report does not establish model behavior or quality equivalence.',
        '',
        '## Variants',
        ...(report.variants.length ? report.variants.map(variant => `- \`${variant.id}\`: **${variant.classification}**; omitted ${variant.omittedBlocks.join(', ')}; prompt ${variant.characterCounts.unicodeCodePoints} Unicode code points (${variant.characterDelta} vs baseline).`)
            : ['- No eligible duplicated-guidance candidate was observed; no production prompt block was omitted.']),
        '',
        '## Negative controls',
        ...report.negativeControls.map(control => `- \`${control.id}\`: **${control.classification}**; ${control.observation}`),
        '',
    ];
    return lines.join('\n');
}

export async function runPromptAblation({outputDirectory = path.resolve('benchmarks/prompt-ablation')} = {}) {
    const sdkPackage = JSON.parse(fs.readFileSync(path.resolve('node_modules/@anikitenko/fdo-sdk/package.json'), 'utf8'));
    const index = getCachedFdoSdkKnowledgeIndex();
    if (index.authoringApi?.package?.version !== sdkPackage.version) throw new Error('Validated SDK evidence and installed SDK package versions differ.');
    const fixture = makeFixture(index, sdkPackage.version);
    const baselineRun = await assembleFixture(fixture);
    const baselineAssertions = [
        ...requestAssertions(baselineRun.outboundOptions, fixture.evidence, fixture.source),
        ...responseAssertions(baselineRun.result, fixture.source, fixture.updatedSource, baselineRun.validatedPaths, baselineRun.requestCount),
        {id: 'assembled-evidence-matches-required-contracts', passed: baselineRun.assembledPrompt.includes(fixture.evidence)
            && countOccurrences(baselineRun.assembledPrompt, fixture.evidence) === 1},
        {id: 'request-budget-and-fixture-identity', passed: baselineRun.requestCount <= fixture.requestBudget
            && fixture.fixtureDigest === digest(stableJson({id: fixture.id, sdkVersion: fixture.sdkVersion, sdkSymbol: fixture.sdkSymbol,
                targetPath: fixture.targetPath, source: fixture.source, updatedSource: fixture.updatedSource,
                requestBudget: fixture.requestBudget, response: fixture.response}))},
    ];
    if (!allPassed(baselineAssertions)) throw new Error(`Offline prompt-ablation baseline failed: ${baselineAssertions.filter(item => !item.passed).map(item => item.id).join(', ')}`);

    const baselineDigest = digest(baselineRun.assembledPrompt);
    const assemblySource = fs.readFileSync(path.resolve('src/utils/ai/generation/codingWorkspaceGeneration.js'), 'utf8');
    const blocks = mapPromptBlocks(baselineRun.assembledPrompt, fixture.evidence, {assemblySource});
    const candidates = blocks.filter(block => block.role === 'candidate');
    const variants = [];
    for (const block of candidates) {
        const authorization = authorizeBlockOmission(block);
        if (!authorization.accepted) throw new Error('Candidate omission was rejected by the harness policy.');
        const run = await assembleFixture(fixture, {baselineDigest, omittedBlock: block});
        const assertions = [
            ...requestAssertions(run.outboundOptions, fixture.evidence, fixture.source),
            ...responseAssertions(run.result, fixture.source, fixture.updatedSource, run.validatedPaths, run.requestCount),
            {id: 'same-baseline-assembly-and-fixture', passed: digest(run.assembledPrompt) === baselineDigest
                && fixture.fixtureDigest === digest(stableJson({id: fixture.id, sdkVersion: fixture.sdkVersion, sdkSymbol: fixture.sdkSymbol,
                    targetPath: fixture.targetPath, source: fixture.source, updatedSource: fixture.updatedSource,
                    requestBudget: fixture.requestBudget, response: fixture.response}))},
        ];
        const passes = allPassed(assertions);
        variants.push({
            id: `one-block-${block.id}`,
            fixtureIds: [fixture.id],
            fixtureDigests: [fixture.fixtureDigest],
            sdkVersion: fixture.sdkVersion,
            requestBudget: fixture.requestBudget,
            omittedBlocks: [block.id],
            originalPromptDigest: digest(run.assembledPrompt),
            promptDigest: digest(run.outboundPrompt),
            characterCounts: {unicodeCodePoints: characterCount(run.outboundPrompt), utf8Bytes: Buffer.byteLength(run.outboundPrompt)},
            characterDelta: characterCount(run.outboundPrompt) - characterCount(baselineRun.outboundPrompt),
            requestCount: run.requestCount,
            mockProviderDispatches: run.mockProviderDispatches,
            differences: {promptChanged: run.outboundPrompt !== baselineRun.outboundPrompt,
                promptCharacterDelta: characterCount(run.outboundPrompt) - characterCount(baselineRun.outboundPrompt),
                responseSchemaChanged: stableJson(run.outboundOptions.responseSchema) !== stableJson(baselineRun.outboundOptions.responseSchema),
                resultChanged: digest(run.result) !== digest(baselineRun.result),
                requestCountDelta: run.requestCount - baselineRun.requestCount},
            assertions,
            classification: passes ? 'offline-candidate' : 'regression',
            liveModelEquivalence: 'not-demonstrated; later fixed-model live evaluation required',
        });
    }

    const protectedBlock = blocks.find(block => block.role !== 'candidate');
    let protectedDispatches = 0;
    const protectedAuthorization = guardedBlockDispatch(baselineRun.assembledPrompt, fixture.evidence, protectedBlock, () => {
        protectedDispatches++;
    });
    const protectedRemoval = {
        id: 'protected-block-removal',
        classification: protectedAuthorization.accepted ? 'regression' : 'protected',
        rejectedBeforeDispatch: protectedAuthorization.rejectedBeforeDispatch,
        dispatches: protectedDispatches,
        observation: protectedAuthorization.accepted ? 'unexpectedly allowed' : protectedAuthorization.reason,
    };
    const brokenPrompt = baselineRun.assembledPrompt.replace(fixture.evidence, '');
    let negativeControlDispatches = 0;
    const negativeControl = guardedMockDispatch(brokenPrompt, fixture.evidence, () => {
        negativeControlDispatches++;
    });
    const requiredContractPresent = negativeControl.requiredContractPresent;
    const brokenEvidence = {
        id: 'required-sdk-contract-removal',
        classification: requiredContractPresent ? 'inconclusive' : 'regression',
        requiredContractPresent,
        failedInvariant: 'complete-sdk-contract-exactly-once',
        dispatches: negativeControlDispatches,
        observation: requiredContractPresent ? 'The deliberately removed required contract was not detected.'
            : 'Removing the complete SDK evidence made the required-contract invariant fail before mock dispatch.',
    };
    const report = {
        reportVersion: 1,
        mode: 'offline-mock-only',
        classification: variants.length ? (variants.every(variant => variant.classification === 'offline-candidate') ? 'offline-candidate' : 'regression') : 'inconclusive',
        sdkVersion: fixture.sdkVersion,
        examples: {positiveBaselineFixtureId: fixture.id, negativeControlId: 'required-sdk-contract-removal'},
        fixtures: [{id: fixture.id, sdkVersion: fixture.sdkVersion, digest: fixture.fixtureDigest, requestBudget: fixture.requestBudget,
            sdkSymbol: fixture.sdkSymbol}],
        baseline: {
            promptDigest: baselineDigest,
            characterCounts: {unicodeCodePoints: characterCount(baselineRun.assembledPrompt), utf8Bytes: Buffer.byteLength(baselineRun.assembledPrompt)},
            requestCount: baselineRun.requestCount,
            mockProviderDispatches: baselineRun.mockProviderDispatches,
            assertions: baselineAssertions,
            validation: {validatedPaths: baselineRun.validatedPaths, budgetChecks: baselineRun.budgetChecks},
            resultDigest: digest(baselineRun.result),
        },
        blocks: blocks.map(block => reportBlock(block, new Map(variants.map(variant => [variant.omittedBlocks[0], variant])))),
        variants,
        negativeControls: [brokenEvidence, protectedRemoval],
        combinedCandidateTesting: {status: 'untested', reason: 'Only one-block-at-a-time variants are in scope; no combined ablation was run.'},
        limitations: {liveModelRequests: 0, paidServices: 0, modelBehaviorEquivalence: 'not-demonstrated',
            offlineCandidateNextStep: 'Run a later fixed-model live evaluation using the same fixtures, SDK version, and request budget.'},
    };
    validatePromptAblationReport(report);
    fs.mkdirSync(outputDirectory, {recursive: true});
    fs.writeFileSync(path.join(outputDirectory, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
    fs.writeFileSync(path.join(outputDirectory, 'summary.md'), createSummary(report));
    return report;
}