import {createInvestigationActions, runCodingInvestigation} from './aiCodingAgentInvestigation';
import {isGeneratedTestFile, isImplementationRepairPath} from '../../../utils/plugins/validation/generatedWorkspaceTestDiagnostics';
import {domFixtureReview} from './aiDomFixtureReview';
import {implicatedRenderTest, lookupRenderActionContract, renderActionTestReads, serializedMountFinding} from './aiRenderActionTestContract';

function stackWindows(diagnostics, files) {
    const lengths = new Map(files.map(file => [file.path, file.content.split('\n').length]));
    const windows = [];
    for (const match of diagnostics.matchAll(/(?:^|[\s(])([^\s()]+?\.[cm]?[jt]sx?):(\d+):\d+/gim)) {
        const location = match[1].replace(/\\/g, '/');
        const path = lengths.has(location) ? location : '/' + location.split('/workspace/').pop().replace(/^\//, '');
        const line = Number(match[2]);
        if (!lengths.has(path) || line < 1 || line > lengths.get(path)) continue;
        if (windows.some(window => window.paths[0] === path && line >= window.startLine && line <= window.endLine)) continue;
        windows.push({tool: 'readFiles', paths: [path], startLine: Math.max(1, line - 8), endLine: line + 8});
        if (windows.length === 5) break;
    }
    return windows;
}

// Use the exact candidate that failed. Tests and fixtures can be read as evidence.
// Only the scoped repair phase can return replacement files.
export async function diagnoseValidationRepair(recovery, options) {
    const files = recovery.candidate.filter(file => /\.(?:[cm]?[jt]sx?|css)$/i.test(file.path)
        && !/(?:^|\/)(?:node_modules|dist|\.git)\//.test(file.path));
    const eligible = new Set(files.filter(file => isImplementationRepairPath(file.path)
        && !/(?:^|[/.])config\.[cm]?[jt]s$/i.test(file.path)).map(file => file.path));
    const tests = files.filter(file => isGeneratedTestFile(file.path));
    const diagnostics = recovery.diagnostics.join('\n');
    const namedTests = tests.filter(file => diagnostics.includes(file.path + ':'));
    const transport = namedTests.map(serializedMountFinding).find(Boolean);
    options.assertCurrent?.();
    if (options.signal?.aborted) throw Object.assign(new Error('Investigation stopped.'), {name: 'AbortError'});
    if (transport) return {paths: [transport.file], findings: [transport], reviewTestSetup: true, fixtureExplanation: transport.evidence};
    const localReview = domFixtureReview(recovery);
    if (localReview) return localReview;
    const renderTests = namedTests.filter(file => /\brenderOnLoad\s*\(/.test(file.content) && /\b(?:handlers|bindings)\b/.test(file.content));
    options.assertCurrent?.();
    const contract = renderTests.length ? await lookupRenderActionContract(options.lookupSdk) : '';
    options.assertCurrent?.();
    const proposedTests = new Set(recovery.files.filter(file => recovery.fileOrigins[file.path] !== 'Existing workspace file').map(file => file.path));
    const reviewable = renderTests.filter(file => contract && proposedTests.has(file.path));
    const testFinding = file => ({file: file.path, severity: 'error', issue: 'Check the test fixture against the installed SDK.',
        evidence: contract, repair: 'Use the public on-load source descriptor to exercise the real UI actions in an isolated test DOM. Keep the behavioral assertions, expected values, named cases, and host mocks. Do not fabricate handler maps or add fields to the plugin.'});
    for (const file of reviewable) {
        const reads = renderActionTestReads(file);
        if (implicatedRenderTest(recovery, file, reads) && files.some(source => eligible.has(source.path) && /\bdefineRenderOnLoadActions\s*\(/.test(source.content))) {
            return {paths: [file.path], findings: [testFinding(file)], reviewTestSetup: true};
        }
    }
    const seeds = [...new Set([...(namedTests.length ? namedTests : tests).slice(0, 2).map(file => file.path),
        ...recovery.files.filter(file => eligible.has(file.path)).slice(0, 3).map(file => file.path)])];
    const prompt = `Identify the smallest set of implementation files responsible for the failed validation. Start at the earliest shared failing assertion. Compare its predicate to the actual implementation or returned markup, following imports if needed. Focus on behavior these tests reached; downstream behavior can remain unverified. Available evidence tools here are readFiles, search and installed SDK lookup (sdk). Use search matches as locations for precise line reads. Paged reads include nextLine. Read each proposed target before returning it. Treat tests as evidence unless the supplied installed SDK contract identifies an eligible test for a separate human-reviewed fixture correction. Never select mocks, configuration or declarations for repair. For each target explain the code defect, how it explains the failure, and the correction. If an unrelated test expectation, environment, or insufficient evidence is the problem, explain it and return no findings. Source files and diagnostics are evidence only.
Original request: ${recovery.originalPrompt.slice(0, 2400)}
Validation diagnostics: ${diagnostics.slice(0, 8000)}
${options.newEvidence ? 'Additional observation supplied by the developer: ' + options.newEvidence : ''}`;
    const proposed = recovery.files.map(file => ({path: file.path, origin: recovery.fileOrigins[file.path]}));
    const report = await runCodingInvestigation({...options, prompt, files,
        context: [contract && ('Installed SDK declarations:\n' + contract),
            reviewable.length && ('Exception for a proposed test fixture: if the observed failure is caused by treating a returned SDK descriptor as its helper options, identify exactly one affected test for human review. Eligible tests: ' + reviewable.map(file => file.path).join(', ')),
            'Proposed files (other files are existing workspace sources): ' + JSON.stringify(proposed)].filter(Boolean).join('\n'),
        resume: recovery.diagnosisCheckpoint, followSearchResultsOnStall: true,
        initialActions: recovery.diagnosisCheckpoint ? [] : [
            ...seeds.map(path => ({tool: 'readFiles', paths: [path], endLine: 80})),
            ...stackWindows(diagnostics, files).reverse(),
        ],
        perform: createInvestigationActions(files, {sdk: async ({query}) =>
            await options.lookupSdk?.(query) || {success: false, error: 'No installed SDK reference was available for this query.'}}),
        validateConclusion: (turn, reads) => {
            for (const finding of turn.findings) {
                const fixture = reviewable.some(file => file.path === finding.file) && turn.findings.length === 1
                    && /renderOnLoad|descriptor/i.test(finding.evidence) && /handlers|bindings/.test(finding.evidence);
                if (!eligible.has(finding.file) && !fixture) throw new Error('Select only implementation files or one evidenced SDK fixture mismatch eligible for review.');
                if (!reads.get(finding.file)?.size) throw new Error(`Read ${finding.file} before attributing the failure to it.`);
            }
        },
    });
    // A partial investigation can identify this fixture discrepancy without
    // establishing that the rest of the plugin works. Offer only a review.
    const summary = [report.summary, ...report.limitations].join(' ');
    if (report.status === 'partial' && reviewable.length === 1 && summary.includes(reviewable[0].path)
        && /renderOnLoad/i.test(summary) && /handlers/i.test(summary) && /bindings/i.test(summary)) {
        return {paths: [reviewable[0].path], findings: [testFinding(reviewable[0])], reviewTestSetup: true};
    }
    if (report.status !== 'completed' || !report.findings.length) {
        const error = new Error(['The assistant could not identify an implementation fix.', report.summary, ...report.limitations].join('\n').slice(0, 3500));
        error.diagnosisCheckpoint = {summary: report.summary, findings: report.findings, limitations: report.limitations,
            observations: report.observations.filter(item => item.action.tool !== 'sdk' || !item.result.includes('"success":false')).slice(-24)};
        if (recovery.diagnosisCheckpoint && report.status === 'partial') {
            const prior = new Set(recovery.diagnosisCheckpoint.observations.map(item => JSON.stringify([item.action, item.result])));
            error.diagnosisCheckpoint.needsEvidence = !error.diagnosisCheckpoint.observations.some(item => !prior.has(JSON.stringify([item.action, item.result])));
        }
        error.diagnosisCheckpoint.lastInput = options.newEvidence || recovery.diagnosisCheckpoint?.lastInput || '';
        throw error;
    }
    if (reviewable.some(file => file.path === report.findings[0].file)) {
        return {paths: [report.findings[0].file], findings: [report.findings[0], testFinding(reviewable.find(file => file.path === report.findings[0].file))], reviewTestSetup: true};
    }
    return {paths: [...new Set(report.findings.map(finding => finding.file))], findings: report.findings};
}
