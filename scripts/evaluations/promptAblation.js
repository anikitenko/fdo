import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {buildCodingEvidence} from '../../src/utils/ai/generation/codingEvidence';
import {generateStagedWorkspace, workspaceFileSchema} from '../../src/utils/ai/generation/codingWorkspaceGeneration';
import {getCachedFdoSdkKnowledgeIndex} from '../../src/utils/sdk/installedSdkKnowledge';
import {validateGeneratedPluginFiles} from '../../src/components/editor/utils/validateGeneratedPluginFiles';

const targetPath = '/widget.ts';
const fixtureId = 'focused-named-export-repair-v1';
const protectedWords = /\b(?:security|permission|authorized|approved|scope|response|schema|validation|validate|recovery|retry|repair|contract|dispatch|request|file|path|budget|must|never|only|do not|preserve|untrusted|approval)\b/i;
const protectedCandidateClause = /\b(?:security|permissions?|authorization|authorized|approved scope|never|must|do not|only)\b/i;
const classifications = new Set(['protected', 'regression', 'offline-candidate', 'inconclusive']);

const digest = value => createHash('sha256').update(value).digest('hex');
const characterCount = value => Array.from(value).length;
const stableJson = value => JSON.stringify(value);
const countOccurrences = (text, value) => value ? text.split(value).length - 1 : 0;

function promptSource(prompt, evidence, start, end) {
    const evidenceStart = evidence ? prompt.indexOf(evidence) : -1;
    if (evidenceStart >= 0 && start < evidenceStart + evidence.length && end > evidenceStart) {
        return {file: 'src/utils/ai/generation/codingEvidence.js', symbol: 'buildCodingEvidence', basis: 'overlaps exact runtime SDK evidence'};
    }
    return {file: 'src/utils/ai/generation/codingWorkspaceGeneration.js', symbol: 'generateStagedWorkspace/requestWithSkill', basis: 'captured assembled file-stage request'};
}

function exactOccurrences(text, value) {
    const positions = [];
    if (!value) return positions;
    let offset = 0;
    while ((offset = text.indexOf(value, offset)) >= 0) {
        positions.push(offset);
        offset += value.length;
    }
    return positions;
}

function expandCandidateTemplate(mapping) {
    if (typeof mapping.source?.template !== 'string') return null;
    return mapping.source.template.replace(/\$\{symbol\.(name|entrypoint)}/g, (match, key) =>
        typeof mapping.bindings?.[key] === 'string' ? mapping.bindings[key] : match);
}

export function evaluateCandidateMapping(prompt, evidence, mapping, sourceFiles = {}, productionPredicateControl = null) {
    const reject = (status, reason, matches = []) => ({eligible: false, status, reason, matches});
    if (!mapping || typeof mapping.clause !== 'string' || !mapping.source || !mapping.replacement) {
        return reject('invalid-mapping', 'Candidate mapping is incomplete.');
    }
    if (mapping.replacement.evidenceType === 'production-predicate') {
        const predicateVerified = productionPredicateControl?.status === 'verified'
            && productionPredicateControl.predicateId === mapping.replacement.predicateId
            && productionPredicateControl.validInput?.accepted === true
            && productionPredicateControl.invalidInput?.rejected === true
            && productionPredicateControl.invalidInput?.expectedReasonObserved === true
            && productionPredicateControl.verifiedReplacementMappingIds?.includes(mapping.id) === true;
        if (!predicateVerified) {
            return reject('production-predicate-unproven', 'The claimed production predicate lacks a matching verified valid/invalid control and mapping-specific coverage.');
        }
    }
    if (protectedCandidateClause.test(mapping.clause)) {
        return reject('protected-clause', 'The mapped span contains security, permission, scope, or imperative instructions.');
    }
    if (expandCandidateTemplate(mapping) !== mapping.clause) {
        return reject('source-mismatch', 'The candidate clause differs from its reviewed source template.');
    }
    const sourceText = sourceFiles[mapping.source.file];
    if (!sourceText || !sourceText.includes(mapping.source.symbol) || !sourceText.includes(mapping.source.anchor)) {
        return reject('source-unavailable', 'The exact source symbol and anchor for this candidate are unavailable.');
    }
    const matches = exactOccurrences(prompt, mapping.clause);
    if (!matches.length) return reject('no-exact-match', 'No exact source-anchored candidate clause occurs in the assembled prompt.');
    const boundedMatches = matches.filter(start => {
        const end = start + mapping.clause.length;
        const before = start === 0 || /[\n.!?;:]\s*$/.test(prompt.slice(Math.max(0, start - 4), start));
        const after = end === prompt.length || /^[\s]/.test(prompt.slice(end, end + 1));
        return before && after;
    });
    if (boundedMatches.length !== matches.length) {
        return reject('partial-overlap', 'A candidate match has ambiguous sentence boundaries.', matches);
    }
    const contract = requiredSdkContracts(evidence).find(item =>
        item.startsWith(`SDK CONTRACT BEGIN: ${mapping.replacement.contractId}\n`));
    if (!contract) return reject('replacement-missing', 'The mapped SDK replacement contract is absent or invalid.', matches);
    const expectedLine = `symbol: ${mapping.bindings.name}; entrypoint: ${mapping.bindings.entrypoint}; kind: ${mapping.bindings.kind}; importKind: ${mapping.bindings.importKind}; environment: ${mapping.bindings.environment}`;
    if (mapping.replacement.location?.file !== 'src/utils/ai/generation/codingEvidence.js'
        || mapping.replacement.location?.symbol !== 'resolveAuthoringApiContracts'
        || mapping.replacement.location?.anchor !== `SDK CONTRACT BEGIN: ${mapping.replacement.contractId}`
        || mapping.replacement.requiredLine !== expectedLine || countOccurrences(contract, expectedLine) !== 1) {
        return reject('replacement-invalid', 'The replacement metadata does not exactly match the reviewed SDK contract location and facts.', matches);
    }
    if (mapping.replacement.coverageLines?.some(line => typeof line !== 'string' || countOccurrences(contract, line) !== 1)) {
        return reject('replacement-incomplete', 'The replacement contract does not contain every exact source-anchored coverage line.', matches);
    }
    if (countOccurrences(prompt, contract) !== 1) {
        return reject('replacement-not-outbound', 'The complete replacement contract is not present exactly once in this outbound request.', matches);
    }
    if (mapping.coverageVerified !== true) {
        return reject('coverage-incomplete', mapping.coverageSufficiency || 'Replacement coverage is incomplete or ambiguous.', matches);
    }
    return {eligible: true, status: 'verified', reason: mapping.coverageSufficiency, matches, contract};
}

export function mapPromptBlocks(prompt, evidence = '', {candidateMappings = [], sourceFiles = {}, productionPredicateControl = null} = {}) {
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

    const verifiedMappings = candidateMappings.map(mapping => ({mapping,
        result: evaluateCandidateMapping(prompt, evidence, mapping, sourceFiles, productionPredicateControl)})).filter(item => item.result.eligible);
    const mappedSpans = verifiedMappings.flatMap(({mapping, result}) => result.matches.map((start, occurrence) => ({
        mapping, start, end: start + mapping.clause.length, occurrence, replacement: mapping.replacement,
    })));
    const blocks = [];
    const addBlock = (text, start, end, candidate = null) => {
        const provenance = candidate ? {file: candidate.mapping.source.file, symbol: candidate.mapping.source.symbol,
            sourceAnchor: candidate.mapping.source.anchor, basis: 'exact reviewed source-anchored clause mapping'}
            : promptSource(prompt, evidence, start, end);
        const dynamic = !candidate && provenance.file.endsWith('/codingEvidence.js');
        const normalized = text.replace(/\s+/g, ' ').trim().toLowerCase();
        const role = candidate ? 'candidate' : dynamic ? 'dynamic-sdk-evidence' : 'protected';
        const blockDigest = digest(`${provenance.file}\n${candidate?.mapping.id || normalized}\n${start}`);
        blocks.push({
            id: `${role === 'candidate' ? 'mapped-clause' : 'prompt-block'}-${blockDigest.slice(0, 16)}`,
            role,
            classification: candidate ? 'inconclusive' : 'protected',
            provenance,
            sourceSpan: {start, end, offsetUnit: 'utf16-code-units', textDigest: digest(text), preview: text.trim().slice(0, 180)},
            characters: characterCount(text),
            contentDigest: digest(text),
            preview: text.trim().split('\n')[0].slice(0, 140),
            reason: candidate ? candidate.mapping.coverageSufficiency
                : dynamic ? 'SDK evidence is dynamic and protected as an exact contract.'
                    : protectedWords.test(text) ? 'Matches protected safety, scope, response, validation, recovery, or request guidance.'
                        : 'No exact reviewed replacement mapping proves this content redundant; unknown blocks are protected by default.',
            start,
            end,
            ...(candidate ? {replacement: candidate.replacement, applicability: candidate.mapping.applicability,
                coverageSufficiency: candidate.mapping.coverageSufficiency, replacementEvidencePresent: true} : {}),
        });
    };
    for (const block of raw) {
        const spans = mappedSpans.filter(span => span.start >= block.start && span.end <= block.end)
            .sort((a, b) => a.start - b.start);
        let cursor = block.start;
        for (const span of spans) {
            if (span.start < cursor) continue;
            if (span.start > cursor) addBlock(prompt.slice(cursor, span.start), cursor, span.start);
            addBlock(prompt.slice(span.start, span.end), span.start, span.end, span);
            cursor = span.end;
        }
        if (cursor < block.end) addBlock(prompt.slice(cursor, block.end), cursor, block.end);
    }
    return blocks;
}

export function authorizeBlockOmission(block) {
    if (!block || block.role !== 'candidate') return {accepted: false, reason: 'Only a discovered duplicated-guidance candidate may be omitted.'};
    if (!block.replacementEvidencePresent || !block.replacement?.contractId || !block.coverageSufficiency) {
        return {accepted: false, reason: 'A candidate without a verified outbound replacement contract is blocked.'};
    }
    return {accepted: true, reason: 'Exact source span and its complete replacement contract were verified in the outbound request.'};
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

function guardedCandidateDispatch(prompt, evidence, mapping, sourceFiles, dispatch, productionPredicateControl = null) {
    const verification = evaluateCandidateMapping(prompt, evidence, mapping, sourceFiles, productionPredicateControl);
    let dispatches = 0;
    if (!verification.eligible) return {accepted: false, rejectedBeforeDispatch: true, dispatches, ...verification};
    dispatches++;
    return {accepted: true, rejectedBeforeDispatch: false, dispatches, ...verification, response: dispatch()};
}

function replacementPresent(prompt, evidence, replacement) {
    const contract = requiredSdkContracts(evidence).find(item =>
        item.startsWith(`SDK CONTRACT BEGIN: ${replacement?.contractId}\n`));
    return !!contract && countOccurrences(prompt, contract) === 1
        && countOccurrences(contract, replacement.requiredLine || '') === 1;
}

function requestAssertions(options, evidence, expectedSource, replacement = null) {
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
        ...(replacement ? [{id: 'mapped-replacement-contract-present-exactly-once',
            passed: replacementPresent(prompt, evidence, replacement)}] : []),
    ];
}

function responseAssertions(result, source, updatedSource, validatedPaths, requestCount, mockValidationCallbacks = []) {
    const filePaths = [...result.matchAll(/^### File: (.+)$/gm)].map(match => match[1]);
    return [
        {id: 'single-mock-request-within-budget', passed: requestCount === 1},
        {id: 'mock-validation-callback-invoked-for-approved-file', passed: mockValidationCallbacks.some(call =>
            call.callback === 'validateFile' && call.subject === targetPath && call.implementation === 'harness-mock')
            && validatedPaths.length === 1 && validatedPaths[0] === targetPath},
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
        && item.importKind === 'runtime' && item.signatures?.length && /^[\w$]+$/.test(item.name));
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

function makeReviewedProductionCandidateMappings(index) {
    const symbol = index.authoringApi?.symbols?.find(item => item.name === 'DOM' && item.entrypoint === '@anikitenko/fdo-sdk');
    if (!symbol) return [];
    const clause = 'DOM builders still return HTML strings, not Elements.';
    const requiredBuilderNames = ['createElement', 'renderHTML'];
    const builderMethods = requiredBuilderNames.map(name => (symbol.members || []).find(member =>
        member.kind === 'method' && member.name === name)).filter(Boolean);
    const coverageLines = builderMethods.map(member => member.signature);
    const coverageVerified = builderMethods.length === requiredBuilderNames.length
        && builderMethods.every(member => /:\s*string$/.test(member.signature));
    return [{
        id: 'dom-builder-string-fact-v1',
        clause,
        source: {file: 'src/utils/ai/generation/codingEvidence.js', symbol: 'buildCodingEvidence',
            anchor: 'SDK AUTHORING: DOM builders still return HTML strings, not Elements.', template: clause},
        bindings: {name: symbol.name, entrypoint: symbol.entrypoint, kind: symbol.kind,
            importKind: symbol.importKind, environment: symbol.environment},
        replacement: {evidenceType: 'sdk-contract', contractId: symbol.id, requiredLine: `symbol: ${symbol.name}; entrypoint: ${symbol.entrypoint}; kind: ${symbol.kind}; importKind: ${symbol.importKind}; environment: ${symbol.environment}`,
            coverageLines, location: {file: 'src/utils/ai/generation/codingEvidence.js', symbol: 'resolveAuthoringApiContracts',
                anchor: `SDK CONTRACT BEGIN: ${symbol.id}`}},
        applicability: 'The clause is present when the installed DOM authoring contract is included in SDK evidence for a file stage.',
        coverageSufficiency: coverageVerified
            ? 'The exact DOM.createElement and DOM.renderHTML signatures both return string; only the full declaration contract, including those signatures, can replace this narrow factual claim.'
            : 'The DOM declaration does not prove that both createElement and renderHTML return strings; keep this factual clause blocked.',
        coverageVerified,
    }];
}

function makeSyntheticCandidateFixture(index, fixture) {
    const symbol = index.authoringApi.symbols.find(item => item.name === fixture.sdkSymbol);
    if (!symbol) throw new Error('Synthetic factual-clause control could not resolve its validated SDK symbol.');
    const contract = requiredSdkContracts(fixture.evidence).find(item =>
        item.startsWith(`SDK CONTRACT BEGIN: ${symbol.id}\n`));
    const metadataLine = contract?.split('\n').find(line => line.startsWith('symbol: '));
    if (symbol.importKind !== 'runtime' || !metadataLine) {
        throw new Error('Synthetic factual-clause control lacks a matching validated runtime SDK contract.');
    }
    const clause = `The installed SDK identifies ${symbol.name} as a runtime export from ${symbol.entrypoint}.`;
    const suffix = 'Never request additional host permissions.';
    const sourceAnchor = 'const clause = `The installed SDK identifies ${symbol.name} as a runtime export from ${symbol.entrypoint}.`;';
    const mapping = {
        id: 'synthetic-runtime-export-fact-v1',
        clause,
        source: {file: 'scripts/evaluations/promptAblation.js', symbol: 'makeSyntheticCandidateFixture',
            anchor: sourceAnchor, template: 'The installed SDK identifies ${symbol.name} as a runtime export from ${symbol.entrypoint}.'},
        bindings: {name: symbol.name, entrypoint: symbol.entrypoint, kind: symbol.kind,
            importKind: symbol.importKind, environment: symbol.environment},
        replacement: {evidenceType: 'sdk-contract', contractId: symbol.id, requiredLine: metadataLine,
            coverageLines: [metadataLine],
            location: {file: 'src/utils/ai/generation/codingEvidence.js', symbol: 'resolveAuthoringApiContracts',
                anchor: `SDK CONTRACT BEGIN: ${symbol.id}`}},
        applicability: 'Present only when the validated authoring API resolves this imported symbol for the focused file stage and its complete contract is in the outbound request.',
        coverageSufficiency: 'The exact manifest-generated contract line supplies symbol, entrypoint, declaration kind, import kind and environment; the full contract and transitive types remain outbound.',
        coverageVerified: true,
    };
    return {mapping, clause, suffix, promptAddition: `${clause} ${suffix}\n\n${clause} ${suffix}`,
        sourceFiles: {[mapping.source.file]: fs.readFileSync(path.resolve(mapping.source.file), 'utf8')}};
}

function runProductionPredicateControl() {
    const validFile = {path: '/index.ts', content: `
import {FDO_SDK, FDOInterface, PluginMetadata} from "@anikitenko/fdo-sdk";

class HostsPlugin extends FDO_SDK implements FDOInterface {
    private readonly _metadata: PluginMetadata = {
        name: "Hosts",
        version: "1.0.0",
        author: "Test",
        description: "Plugin",
        icon: "globe",
    };

    get metadata(): PluginMetadata {
        return this._metadata;
    }

    init(): void {}

    render(): string {
        return "<div>ok</div>";
    }
}

export default HostsPlugin;
new HostsPlugin();
`};
    const invalidFile = {path: '/index.ts', content: `
class HostsPlugin extends FDO_SDK {
    private readonly _metadata = {
        icon: "icon.png",
    };
}
export default HostsPlugin;
new HostsPlugin();
`};
    const validOutput = validateGeneratedPluginFiles([validFile]);
    const invalidOutput = validateGeneratedPluginFiles([invalidFile]);
    const expectedReason = 'metadata.icon must use a BlueprintJS v6 icon name string';
    const validAccepted = validOutput.errors.length === 0;
    const invalidExpectedReasonObserved = invalidOutput.errors.some(error => error.includes(expectedReason));
    const invalidRejected = invalidOutput.errors.length > 0 && invalidExpectedReasonObserved;
    return {
        id: 'gateway-generated-plugin-validator-valid-invalid-v1',
        predicateId: 'validateGeneratedPluginFiles',
        status: validAccepted && invalidRejected ? 'verified' : 'unproven',
        execution: 'direct-production-function-call',
        verificationScope: 'predicate-accept-reject-only',
        candidateReplacementCoverage: 'not-established',
        verifiedReplacementMappingIds: [],
        predicate: {module: 'src/components/editor/utils/validateGeneratedPluginFiles.js', export: 'validateGeneratedPluginFiles',
            gatewayCaller: {module: 'src/utils/ai/gateway/candidateValidation.js', symbol: 'candidateValidator',
                invocation: 'validateGeneratedPluginFiles(files, {workspaceFiles: workspace, requiredInteractionPaths})'}},
        validInput: {fixtureId: 'valid-blueprint-plugin-entry', provenance: 'tests/unit/validate-generated-plugin-files.test.js :: accepts a plugin entry file with Blueprint icon and explicit instantiation',
            contentDigest: digest(validFile.content), accepted: validAccepted, output: validOutput},
        invalidInput: {fixtureId: 'invalid-custom-icon-asset', provenance: 'tests/unit/validate-generated-plugin-files.test.js :: rejects custom icon asset metadata',
            contentDigest: digest(invalidFile.content), rejected: invalidRejected, expectedReason,
            expectedReasonObserved: invalidExpectedReasonObserved, output: invalidOutput},
    };
}

async function assembleFixture(fixture, {baselineDigest = null, omittedBlock = null, promptAddition = '', requiredReplacement = null} = {}) {
    let requestCount = 0;
    let mockProviderDispatches = 0;
    let assembledPrompt = '';
    let scenarioPrompt = '';
    let outboundPrompt = '';
    let outboundOptions = null;
    const validatedPaths = [];
    const budgetChecks = [];
    const mockValidationCallbacks = [];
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
        scenarioPrompt = promptAddition ? `${assembledPrompt}\n\n${promptAddition}` : assembledPrompt;
        outboundPrompt = omittedBlock ? omitBlock(scenarioPrompt, omittedBlock) : scenarioPrompt;
        outboundOptions = {...options, prompt: outboundPrompt};
        if (requiredReplacement && !replacementPresent(outboundPrompt, fixture.evidence, requiredReplacement)) {
            throw new Error('Mapped SDK replacement was missing from the focused-repair outbound prompt.');
        }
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
        validateFile: file => { mockValidationCallbacks.push({callback: 'validateFile', subject: file.path, implementation: 'harness-mock', returnedErrors: 0}); return []; },
        validateRepairFile: (file, candidate) => { mockValidationCallbacks.push({callback: 'validateRepairFile', subject: file.path,
            candidateFileCount: candidate.length, implementation: 'harness-mock', returnedErrors: 0}); return []; },
        validatePlan: plan => { mockValidationCallbacks.push({callback: 'validatePlan', subject: 'plan', fileCount: plan.length,
            implementation: 'harness-mock', returnedErrors: 0}); return []; },
        onFileValidated: filePath => validatedPaths.push(filePath),
        assertBudget: needed => budgetChecks.push(needed),
    });
    return {result, requestCount, mockProviderDispatches, assembledPrompt, scenarioPrompt, outboundPrompt, outboundOptions,
        validatedPaths, budgetChecks, mockValidationCallbacks};
}

function reportBlock(block, variantById) {
    const variant = variantById.get(block.id);
    return {
        id: block.id,
        role: block.role,
        classification: block.role === 'candidate' ? (variant?.classification || 'inconclusive') : 'protected',
        provenance: block.provenance,
        sourceSpan: block.sourceSpan,
        characters: block.characters,
        contentDigest: block.contentDigest,
        preview: block.preview,
        reason: block.reason,
        ...(block.role === 'candidate' ? {replacement: block.replacement, applicability: block.applicability,
            coverageSufficiency: block.coverageSufficiency} : {}),
    };
}

export function validatePromptAblationReport(report) {
    if (!report || report.reportVersion !== 1 || !Array.isArray(report.fixtures) || !report.fixtures.length
        || !report.baseline || !Array.isArray(report.blocks) || !report.blocks.length || !Array.isArray(report.variants)
        || !Array.isArray(report.negativeControls) || !report.combinedCandidateTesting || !report.examples || !report.positiveControl
        || !report.candidateDiscovery || !Array.isArray(report.candidateDiscovery.reviewedMappings) || !report.productionPredicateControl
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
    const requiredControlIds = ['required-sdk-contract-removal', 'protected-block-removal', 'missing-replacement-contract',
        'invalid-replacement-metadata', 'similar-but-different-clause', 'mixed-security-permission-clause', 'unproven-production-predicate'];
    const missingControls = requiredControlIds.filter(id => !report.negativeControls.some(control => control.id === id
        && control.rejectedBeforeDispatch === true && control.dispatches === 0));
    const requiredContractControl = report.negativeControls.find(control => control.id === 'required-sdk-contract-removal');
    const protectedControl = report.negativeControls.find(control => control.id === 'protected-block-removal');
    if (missingControls.length || requiredContractControl?.classification !== 'regression'
        || requiredContractControl?.requiredContractPresent !== false || protectedControl?.classification !== 'protected') {
        throw new Error(`Prompt ablation report lacks fail-closed controls: ${missingControls.join(', ') || 'incorrect classification or invariant result'}.`);
    }
    if (report.positiveControl.classification !== 'offline-candidate' || !report.positiveControl.baseline
        || !allPassed(report.positiveControl.baseline.assertions) || !Array.isArray(report.positiveControl.candidates)
        || !report.positiveControl.candidates.length || !Array.isArray(report.positiveControl.variants)
        || report.positiveControl.candidates.length !== report.positiveControl.variants.length
        || report.positiveControl.variants.some(variant => variant.classification !== 'offline-candidate'
            || !allPassed(variant.assertions) || variant.requestCount !== 1 || variant.mockProviderDispatches !== 1
            || variant.liveModelEquivalence !== 'not-demonstrated; later fixed-model live evaluation required')) {
        throw new Error('Prompt ablation synthetic positive control is missing or did not pass its offline invariants.');
    }
    if (!['tested', 'untested'].includes(report.combinedCandidateTesting.status)) {
        throw new Error('Combined-candidate status is missing or invalid.');
    }
    if (report.candidateDiscovery.reviewedMappings.some(mapping => !mapping.id || !mapping.clause || !mapping.provenance
        || !mapping.replacement || !mapping.applicability || !mapping.coverageSufficiency
        || !['protected', 'inconclusive', 'offline-candidate'].includes(mapping.classification)
        || (mapping.matchesObserved > 0 && !mapping.sourceSpan)
        || (mapping.replacement.evidenceType === 'production-predicate'
            && (mapping.classification !== 'inconclusive'
                && (report.productionPredicateControl.status !== 'verified'
                    || report.productionPredicateControl.predicateId !== mapping.replacement.predicateId
                    || !report.productionPredicateControl.verifiedReplacementMappingIds?.includes(mapping.id)))))) {
        throw new Error('Prompt ablation candidate discovery has an invalid or unanchored mapping result.');
    }
    const predicateAudit = report.productionPredicateControl;
    if (predicateAudit.predicateId !== 'validateGeneratedPluginFiles' || predicateAudit.status !== 'verified'
        || predicateAudit.execution !== 'direct-production-function-call'
        || predicateAudit.verificationScope !== 'predicate-accept-reject-only'
        || predicateAudit.candidateReplacementCoverage !== 'not-established'
        || !Array.isArray(predicateAudit.verifiedReplacementMappingIds)
        || predicateAudit.validInput?.accepted !== true || predicateAudit.invalidInput?.rejected !== true
        || predicateAudit.invalidInput?.expectedReasonObserved !== true
        || !predicateAudit.validInput?.output || !predicateAudit.invalidInput?.output
        || predicateAudit.validInput.output.errors.length !== 0
        || !predicateAudit.invalidInput.output.errors.some(error => error.includes(predicateAudit.invalidInput.expectedReason))) {
        throw new Error('Prompt ablation report lacks an observed valid/invalid production predicate execution.');
    }
    if (!Array.isArray(report.baseline.validation?.mockValidationCallbacks)
        || report.baseline.validation.mockValidationCallbacks.some(call => call.implementation !== 'harness-mock')) {
        throw new Error('Prompt ablation report must distinguish injected mock validators from production predicate execution.');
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
        `- Reviewed factual mappings: ${report.candidateDiscovery.reviewedMappings.length}; blocked/inconclusive mappings: ${report.candidateDiscovery.reviewedMappings.filter(mapping => mapping.classification === 'inconclusive').length}`,
        `- Synthetic control: ${report.positiveControl.candidates.length} exact mapped spans discovered; ${report.positiveControl.variants.length} offline variants passed; real FDO candidate count: ${report.variants.length}`,
        `- Mock provider dispatches: ${report.baseline.mockProviderDispatches}; live model requests: 0; paid services: 0`,
        `- Combined-candidate test: ${report.combinedCandidateTesting.status}`,
        '',
        `- Gateway predicate audit: \`${report.productionPredicateControl.predicateId}\` **${report.productionPredicateControl.status}** on independent valid/invalid fixtures; candidate replacement coverage: **${report.productionPredicateControl.candidateReplacementCoverage}**. Focused replay validator callbacks are injected harness mocks returning empty errors; they are not production predicate evidence.`,
        'The offline fixed response checks prompt delivery, structured response shape and approved file/request scope. An `offline-candidate` requires a later fixed-model live evaluation; this report does not establish model behavior or quality equivalence.',
        '',
        '## Variants',
        ...(report.variants.length ? report.variants.map(variant => `- \`${variant.id}\`: **${variant.classification}**; omitted ${variant.omittedBlocks.join(', ')}; prompt ${variant.characterCounts.unicodeCodePoints} Unicode code points (${variant.characterDelta} vs baseline).`)
            : ['- No real FDO candidate passed exact replacement and coverage checks; no production prompt block was omitted.']),
        '',
        '## Synthetic positive control',
        ...report.positiveControl.variants.map(variant => `- **${variant.classification}**; source: \`${variant.sourceSpan.preview}\`; replacement: \`${variant.replacement.contractId}\`; ${variant.baselineCharacterCount} → ${variant.variantCharacterCount} Unicode code points (${variant.characterDelta}); exact non-candidate prompt text and focused-repair invariants passed.`),
        '',
        '## Negative controls',
        ...report.negativeControls.map(control => `- \`${control.id}\`: **${control.classification}**; ${control.observation}`),
        '',
    ];
    return lines.join('\n');
}

// The checked-in 1.16.1 report is historical. New runs use the installed SDK.
export async function runPromptAblation({outputDirectory = path.resolve('artifacts/prompt-ablation')} = {}) {
    const sdkPackage = JSON.parse(fs.readFileSync(path.resolve('node_modules/@anikitenko/fdo-sdk/package.json'), 'utf8'));
    const index = getCachedFdoSdkKnowledgeIndex();
    if (index.authoringApi?.package?.version !== sdkPackage.version) throw new Error('Validated SDK evidence and installed SDK package versions differ.');
    const fixture = makeFixture(index, sdkPackage.version);
    const baselineRun = await assembleFixture(fixture);
    const productionPredicateControl = runProductionPredicateControl();
    const baselineAssertions = [
        ...requestAssertions(baselineRun.outboundOptions, fixture.evidence, fixture.source),
        ...responseAssertions(baselineRun.result, fixture.source, fixture.updatedSource, baselineRun.validatedPaths,
            baselineRun.requestCount, baselineRun.mockValidationCallbacks),
        {id: 'assembled-evidence-matches-required-contracts', passed: baselineRun.assembledPrompt.includes(fixture.evidence)
            && countOccurrences(baselineRun.assembledPrompt, fixture.evidence) === 1},
        {id: 'request-budget-and-fixture-identity', passed: baselineRun.requestCount <= fixture.requestBudget
            && fixture.fixtureDigest === digest(stableJson({id: fixture.id, sdkVersion: fixture.sdkVersion, sdkSymbol: fixture.sdkSymbol,
                targetPath: fixture.targetPath, source: fixture.source, updatedSource: fixture.updatedSource,
                requestBudget: fixture.requestBudget, response: fixture.response}))},
    ];
    if (!allPassed(baselineAssertions)) throw new Error(`Offline prompt-ablation baseline failed: ${baselineAssertions.filter(item => !item.passed).map(item => item.id).join(', ')}`);

    const baselineDigest = digest(baselineRun.assembledPrompt);
    const productionCandidateMappings = makeReviewedProductionCandidateMappings(index);
    const productionMappingResults = productionCandidateMappings.map(mapping => ({mapping,
        result: evaluateCandidateMapping(baselineRun.outboundPrompt, fixture.evidence, mapping, {
            [mapping.source.file]: fs.readFileSync(path.resolve(mapping.source.file), 'utf8'),
        }, productionPredicateControl)}));
    const productionSourceFiles = Object.fromEntries(productionCandidateMappings.map(mapping => [mapping.source.file,
        fs.readFileSync(path.resolve(mapping.source.file), 'utf8')]));
    const blocks = mapPromptBlocks(baselineRun.assembledPrompt, fixture.evidence, {
        candidateMappings: productionCandidateMappings, sourceFiles: productionSourceFiles, productionPredicateControl,
    });
    const candidates = blocks.filter(block => block.role === 'candidate');
    const variants = [];
    for (const block of candidates) {
        const authorization = authorizeBlockOmission(block);
        if (!authorization.accepted) throw new Error('Candidate omission was rejected by the harness policy.');
        const run = await assembleFixture(fixture, {baselineDigest, omittedBlock: block, requiredReplacement: block.replacement});
        const assertions = [
            ...requestAssertions(run.outboundOptions, fixture.evidence, fixture.source, block.replacement),
            ...responseAssertions(run.result, fixture.source, fixture.updatedSource, run.validatedPaths, run.requestCount, run.mockValidationCallbacks),
            {id: 'same-baseline-assembly-and-fixture', passed: digest(run.assembledPrompt) === baselineDigest
                && fixture.fixtureDigest === digest(stableJson({id: fixture.id, sdkVersion: fixture.sdkVersion, sdkSymbol: fixture.sdkSymbol,
                    targetPath: fixture.targetPath, source: fixture.source, updatedSource: fixture.updatedSource,
                    requestBudget: fixture.requestBudget, response: fixture.response}))},
            {id: 'only-reviewed-source-span-omitted', passed: run.outboundPrompt
                === run.scenarioPrompt.slice(0, block.start) + run.scenarioPrompt.slice(block.end)},
        ];
        const passes = allPassed(assertions);
        variants.push({
            id: `one-block-${block.id}`,
            fixtureIds: [fixture.id],
            fixtureDigests: [fixture.fixtureDigest],
            sdkVersion: fixture.sdkVersion,
            requestBudget: fixture.requestBudget,
            omittedBlocks: [block.id],
            sourceSpan: block.sourceSpan,
            provenance: block.provenance,
            replacement: block.replacement,
            applicability: block.applicability,
            coverageSufficiency: block.coverageSufficiency,
            affectedScenarios: [fixture.id],
            baselineCharacterCount: characterCount(baselineRun.outboundPrompt),
            variantCharacterCount: characterCount(run.outboundPrompt),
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
            assertionDeltas: assertions.map(assertion => ({id: assertion.id,
                baselinePassed: baselineAssertions.find(item => item.id === assertion.id)?.passed ?? null,
                variantPassed: assertion.passed,
                changed: baselineAssertions.some(item => item.id === assertion.id && item.passed !== assertion.passed)})),
            classification: passes ? 'offline-candidate' : 'regression',
            liveModelEquivalence: 'not-demonstrated; later fixed-model live evaluation required',
        });
    }

    const syntheticFixture = makeSyntheticCandidateFixture(index, fixture);
    const syntheticBaselineRun = await assembleFixture(fixture, {promptAddition: syntheticFixture.promptAddition});
    const syntheticBlocks = mapPromptBlocks(syntheticBaselineRun.scenarioPrompt, fixture.evidence, {
        candidateMappings: [syntheticFixture.mapping], sourceFiles: syntheticFixture.sourceFiles,
    });
    const syntheticCandidates = syntheticBlocks.filter(block => block.role === 'candidate');
    if (!syntheticCandidates.length) throw new Error('The exact synthetic SDK fact was not discovered by its reviewed source mapping.');
    const syntheticBaselineAssertions = [
        ...requestAssertions(syntheticBaselineRun.outboundOptions, fixture.evidence, fixture.source, syntheticFixture.mapping.replacement),
        ...responseAssertions(syntheticBaselineRun.result, fixture.source, fixture.updatedSource,
            syntheticBaselineRun.validatedPaths, syntheticBaselineRun.requestCount, syntheticBaselineRun.mockValidationCallbacks),
        {id: 'synthetic-source-fact-occurs-more-than-once', passed: countOccurrences(syntheticBaselineRun.scenarioPrompt,
            syntheticFixture.mapping.clause) > 1},
        {id: 'synthetic-permission-instructions-are-present', passed: countOccurrences(syntheticBaselineRun.scenarioPrompt,
            syntheticFixture.suffix) === countOccurrences(syntheticFixture.promptAddition, syntheticFixture.suffix)},
    ];
    if (!allPassed(syntheticBaselineAssertions)) {
        throw new Error(`Synthetic prompt-ablation baseline failed: ${syntheticBaselineAssertions.filter(item => !item.passed).map(item => item.id).join(', ')}`);
    }
    const syntheticBaseDigest = digest(syntheticBaselineRun.assembledPrompt);
    const syntheticVariants = [];
    for (const block of syntheticCandidates) {
        const authorization = authorizeBlockOmission(block);
        if (!authorization.accepted) throw new Error('Verified synthetic candidate span was rejected by the harness policy.');
        const run = await assembleFixture(fixture, {baselineDigest: syntheticBaseDigest, promptAddition: syntheticFixture.promptAddition,
            omittedBlock: block, requiredReplacement: block.replacement});
        const assertions = [
            ...requestAssertions(run.outboundOptions, fixture.evidence, fixture.source, block.replacement),
            ...responseAssertions(run.result, fixture.source, fixture.updatedSource, run.validatedPaths, run.requestCount, run.mockValidationCallbacks),
            {id: 'same-assembled-file-stage-and-fixture', passed: digest(run.assembledPrompt) === syntheticBaseDigest
                && fixture.fixtureDigest === digest(stableJson({id: fixture.id, sdkVersion: fixture.sdkVersion, sdkSymbol: fixture.sdkSymbol,
                    targetPath: fixture.targetPath, source: fixture.source, updatedSource: fixture.updatedSource,
                    requestBudget: fixture.requestBudget, response: fixture.response}))},
            {id: 'only-reviewed-candidate-span-omitted', passed: run.outboundPrompt
                === syntheticBaselineRun.scenarioPrompt.slice(0, block.start) + syntheticBaselineRun.scenarioPrompt.slice(block.end)},
            {id: 'permissions-and-all-other-prompt-text-unchanged', passed: run.outboundPrompt.includes(syntheticFixture.suffix)
                && countOccurrences(run.outboundPrompt, syntheticFixture.suffix)
                === countOccurrences(syntheticBaselineRun.scenarioPrompt, syntheticFixture.suffix)},
            {id: 'response-schema-and-approved-scope-unchanged', passed:
                stableJson(run.outboundOptions.responseSchema) === stableJson(syntheticBaselineRun.outboundOptions.responseSchema)
                && stableJson(run.outboundOptions.repairOrder) === stableJson(syntheticBaselineRun.outboundOptions.repairOrder)},
        ];
        const passes = allPassed(assertions);
        syntheticVariants.push({
            id: `synthetic-one-span-${block.id}`,
            fixtureIds: [fixture.id],
            sourceSpan: {...block.sourceSpan, source: block.provenance},
            replacement: block.replacement,
            applicability: block.applicability,
            coverageSufficiency: block.coverageSufficiency,
            affectedScenarios: [fixture.id],
            baselineCharacterCount: characterCount(syntheticBaselineRun.scenarioPrompt),
            variantCharacterCount: characterCount(run.outboundPrompt),
            characterDelta: characterCount(run.outboundPrompt) - characterCount(syntheticBaselineRun.scenarioPrompt),
            requestCount: run.requestCount,
            mockProviderDispatches: run.mockProviderDispatches,
            assertions,
            assertionDeltas: assertions.map(assertion => ({id: assertion.id,
                baselinePassed: syntheticBaselineAssertions.find(item => item.id === assertion.id)?.passed ?? null,
                variantPassed: assertion.passed,
                changed: syntheticBaselineAssertions.some(item => item.id === assertion.id && item.passed !== assertion.passed)})),
            classification: passes ? 'offline-candidate' : 'regression',
            liveModelEquivalence: 'not-demonstrated; later fixed-model live evaluation required',
        });
    }

    const sourceFiles = syntheticFixture.sourceFiles;
    const controlDispatch = (id, prompt, mapping, classificationHint = 'inconclusive') => {
        let dispatches = 0;
        const result = guardedCandidateDispatch(prompt, fixture.evidence, mapping, sourceFiles, () => { dispatches++; });
        return {id, classification: result.eligible ? 'regression' : result.status === 'protected-clause' ? 'protected' : classificationHint,
            status: result.status, rejectedBeforeDispatch: result.rejectedBeforeDispatch, dispatches: result.dispatches,
            observation: result.reason};
    };
    const missingReplacement = controlDispatch('missing-replacement-contract', syntheticBaselineRun.scenarioPrompt,
        {...syntheticFixture.mapping, replacement: {...syntheticFixture.mapping.replacement, contractId: 'missing.sdk.contract'}});
    const unprovenProductionPredicate = controlDispatch('unproven-production-predicate', syntheticBaselineRun.scenarioPrompt,
        {...syntheticFixture.mapping, replacement: {...syntheticFixture.mapping.replacement,
            evidenceType: 'production-predicate', predicateId: productionPredicateControl.predicateId}});
    const invalidReplacement = controlDispatch('invalid-replacement-metadata', syntheticBaselineRun.scenarioPrompt,
        {...syntheticFixture.mapping, replacement: {...syntheticFixture.mapping.replacement, requiredLine: 'similar but not exact metadata'}});
    const similarClause = syntheticFixture.mapping.clause.replace('runtime export', 'runtime API export');
    const similarPrompt = syntheticBaselineRun.scenarioPrompt.split(syntheticFixture.mapping.clause).join(similarClause);
    const similarControl = controlDispatch('similar-but-different-clause', similarPrompt, syntheticFixture.mapping, 'protected');
    const mixedControl = controlDispatch('mixed-security-permission-clause', syntheticBaselineRun.scenarioPrompt,
        {...syntheticFixture.mapping, clause: `${syntheticFixture.mapping.clause} ${syntheticFixture.suffix}`}, 'protected');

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
        rejectedBeforeDispatch: !negativeControl.accepted,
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
        productionPredicateControl,
        candidateDiscovery: {
            strategy: 'Exact reviewed source-span mappings with manifest metadata, complete outbound contract, and explicit coverage checks; no duplicate-text or keyword-similarity discovery.',
            reviewedMappings: productionMappingResults.map(({mapping, result}) => {
                const variant = variants.find(item => item.omittedBlocks.some(id =>
                    blocks.find(block => block.id === id)?.sourceSpan?.textDigest === digest(mapping.clause)));
                const start = result.matches[0];
                const sourceBlock = Number.isInteger(start) ? blocks.find(block => start >= block.start
                    && start + mapping.clause.length <= block.end) : null;
                return {id: mapping.id, clause: mapping.clause, provenance: mapping.source,
                    sourceSpan: Number.isInteger(start) ? {start, end: start + mapping.clause.length,
                        offsetUnit: 'utf16-code-units', textDigest: digest(mapping.clause), preview: mapping.clause} : null,
                    sourceBlock: sourceBlock ? {id: sourceBlock.id, role: sourceBlock.role,
                        sourceSpan: sourceBlock.sourceSpan} : null,
                    replacement: mapping.replacement, applicability: mapping.applicability,
                    coverageSufficiency: mapping.coverageSufficiency,
                    classification: result.eligible ? (variant?.classification || 'inconclusive')
                        : result.status === 'protected-clause' ? 'protected' : 'inconclusive',
                    status: result.status, reason: result.reason, matchesObserved: result.matches.length,
                    affectedScenarios: result.matches.length ? [fixture.id] : [],
                    baselineCharacterCount: characterCount(baselineRun.outboundPrompt),
                    variantCharacterCount: variant?.variantCharacterCount ?? null,
                    assertionDeltas: variant?.assertionDeltas || [],
                };
            }),
        },
        examples: {positiveBaselineFixtureId: fixture.id, positiveControlId: 'synthetic-verified-sdk-fact',
            negativeControlId: 'required-sdk-contract-removal'},
        fixtures: [{id: fixture.id, sdkVersion: fixture.sdkVersion, digest: fixture.fixtureDigest, requestBudget: fixture.requestBudget,
            sdkSymbol: fixture.sdkSymbol}],
        baseline: {
            promptDigest: baselineDigest,
            characterCounts: {unicodeCodePoints: characterCount(baselineRun.assembledPrompt), utf8Bytes: Buffer.byteLength(baselineRun.assembledPrompt)},
            requestCount: baselineRun.requestCount,
            mockProviderDispatches: baselineRun.mockProviderDispatches,
            assertions: baselineAssertions,
            validation: {validatedPaths: baselineRun.validatedPaths, budgetChecks: baselineRun.budgetChecks,
                mockValidationCallbacks: baselineRun.mockValidationCallbacks},
            resultDigest: digest(baselineRun.result),
        },
        blocks: blocks.map(block => reportBlock(block, new Map(variants.map(variant => [variant.omittedBlocks[0], variant])))),
        variants,
        positiveControl: {
            id: 'synthetic-verified-sdk-fact',
            classification: syntheticVariants.length && syntheticVariants.every(variant => variant.classification === 'offline-candidate')
                ? 'offline-candidate' : syntheticVariants.length ? 'regression' : 'inconclusive',
            mapping: {id: syntheticFixture.mapping.id, clause: syntheticFixture.mapping.clause, provenance: syntheticFixture.mapping.source,
                replacement: syntheticFixture.mapping.replacement, applicability: syntheticFixture.mapping.applicability,
                coverageSufficiency: syntheticFixture.mapping.coverageSufficiency},
            baseline: {promptDigest: digest(syntheticBaselineRun.scenarioPrompt),
                characterCounts: {unicodeCodePoints: characterCount(syntheticBaselineRun.scenarioPrompt),
                    utf8Bytes: Buffer.byteLength(syntheticBaselineRun.scenarioPrompt)},
                requestCount: syntheticBaselineRun.requestCount, mockProviderDispatches: syntheticBaselineRun.mockProviderDispatches,
                assertions: syntheticBaselineAssertions},
            candidates: syntheticCandidates.map(block => ({id: block.id, sourceSpan: block.sourceSpan, provenance: block.provenance,
                replacement: block.replacement, applicability: block.applicability, coverageSufficiency: block.coverageSufficiency,
                affectedScenarios: [fixture.id]})),
            variants: syntheticVariants,
        },
        negativeControls: [brokenEvidence, protectedRemoval, missingReplacement, invalidReplacement, similarControl, mixedControl,
            unprovenProductionPredicate],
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