import {collectRepairObservations} from '../../../utils/ai/gateway/repairObservations';
import {validatePublishingChange} from './publishingValidation';
import {validateAiDeploymentChanges,workspaceDeployment} from '../../../utils/plugins/deployment/workspaceDeployment';
import {validatePluginAcceptanceCriteria, readPluginAcceptanceCriteria} from '../../../utils/plugins/authoring/pluginAcceptanceCriteria';
import {validateGeneratedCssCycles} from '../../../utils/plugins/validation/generatedCssCycles';
import {isGeneratedTestFile, generatedWorkspaceTestDiagnostics, isMissingTestSdk} from '../../../utils/plugins/validation/generatedWorkspaceTestDiagnostics';
import {validateGeneratedWorkspaceImports} from '../../../utils/plugins/validation/generatedWorkspaceImports';
import {validateGeneratedWorkspaceCalls} from '../../../utils/plugins/validation/generatedWorkspaceCalls';
import {validateGeneratedWorkspaceOptions} from '../../../utils/plugins/validation/generatedWorkspaceOptions';
import {validateAiPackageChanges} from '../../../utils/sdk/pluginAuthoringContract';
import {validateGeneratedInteractions} from '../../../utils/plugins/validation/generatedInteractions';

const fingerprint = files => JSON.stringify(files.map(({path, content}) => [path, content]).sort(([a], [b]) => a.localeCompare(b)));

// Compile a detached candidate, including retained dependencies. Never mutate
// editor models while awaiting a build, and never apply over concurrent edits.
export async function validateAiWorkspaceCandidate({files, workspaceFiles, readWorkspace, checkPublishing, publishingReport, newPlugin, build, typecheck, runTests, staticOnly = false, requireTestEvidence = false, requiredInteractionPaths = [], requiredTestRuns = [], onTypeFailure, onTestResults, onTestStart, onTestFailure, assertActive, checkpoint, onUnavailable, observation, onVerification = () => {}}) {
    const report = {
        changedPaths: files.map(file => file.path),
        checks: [
            {id: 'contracts', label: 'Workspace imports, calls and CSS dependencies', status: 'pending'},
            {id: 'publishing', label: 'Registry source check', status: 'pending'},
            {id: 'build', label: 'Candidate build and installed SDK checks', status: 'pending'},
            {id: 'tests', label: 'Candidate tests', status: 'pending'},
            {id: 'types', label: 'TypeScript check before application', status: 'pending'},
            {id: 'acceptance', label: 'Approved acceptance tests', status: 'pending'},
            {id:'deployment',label:'Deployment declaration (installation and login not executed)',status:'pending'},
            {id: 'security', label: 'Dedicated security audit', status: 'not-run', detail: 'Runtime restrictions do not constitute a completed security audit.'},
        ],
    };
    const emit = () => { try { onVerification(JSON.parse(JSON.stringify(report))); } catch { /* Observation cannot authorize or block application. */ } };
    let unavailable, missingRunner, tests, compiler, sdk, interrupted;
    const restoredChecks = [];
    const update = (id, status, detail = '') => {
        Object.assign(report.checks.find(check => check.id === id), {status, detail: String(detail).slice(0, 12000)});
        emit();
    };
    emit();
    // Validation failures intentionally share this boundary with operation failures.
    try {
        update('contracts', 'running');
        const before = fingerprint(workspaceFiles);
        const assertCurrent = () => {
            assertActive();
            if (fingerprint(readWorkspace()) !== before) {
                interrupted = {stage: report.checks.find(check => check.status === 'running')?.id, outcome:'stale'};
                throw new Error('Workspace changed during AI validation. No generated files were applied; retry using the current workspace.');
            }
        };
        assertCurrent();
        const paths = new Set();
        for (const file of files) {
            if (paths.has(file.path)) {
                const error = `Duplicate generated workspace path: ${file.path}. Return each changed file once.`;
                update('contracts', 'failed', error);
                return [error];
            }
            paths.add(file.path);
        }
        const merged = new Map(workspaceFiles.map(file => [file.path, file]));
        files.forEach(file => merged.set(file.path, file));
        const candidate = [...merged.values()];
        const errors = validateGeneratedWorkspaceImports(candidate);
        errors.push(...validateAiPackageChanges(workspaceFiles.find(file => file.path === '/package.json')?.content,
            candidate.find(file => file.path === '/package.json')?.content));
        errors.push(...validateGeneratedCssCycles(candidate));
        errors.push(...validateGeneratedWorkspaceCalls(candidate));
        errors.push(...validateGeneratedWorkspaceOptions(candidate));
        errors.push(...validateGeneratedInteractions(candidate,{baseline:workspaceFiles,requiredPaths:requiredInteractionPaths}));
        const deploymentErrors=validateAiDeploymentChanges(workspaceFiles,candidate);
        errors.push(...deploymentErrors);
        const deployment=workspaceDeployment(candidate);
        update('deployment',deploymentErrors.length?'failed':deployment.status==='declared'?'passed':'not-run',deploymentErrors.length?deploymentErrors.join('\n'):'Declaration checked against the host catalog. CLI installation, authentication and cloud authorization were not run. '+deployment.nextStep);
        update('contracts', errors.length ? 'failed' : 'passed', errors.join('\n'));
        update('publishing', 'running');
        const publishing = await validatePublishingChange(workspaceFiles, candidate, checkPublishing, newPlugin, publishingReport);
        assertCurrent();
        if (publishing.status === 'failed' && !publishing.errors.length) report.baselinePublishingFailure = true;
        update('publishing', publishing.status, publishing.detail);
        errors.push(...publishing.errors);
        update('acceptance', 'running');
        const acceptanceErrors = validatePluginAcceptanceCriteria(candidate);
        errors.push(...acceptanceErrors);
        const criteria = acceptanceErrors.length ? [] : readPluginAcceptanceCriteria(candidate.find(file => file.path === '/SKILL.md')?.content);
        if (acceptanceErrors.length) update('acceptance', 'failed', acceptanceErrors.join('\n'));
        else update('acceptance', criteria.length ? 'pending' : 'not-run', criteria.length ? 'Required test cases found; awaiting suite execution.' : 'No approved acceptance criteria in this workspace.');
        // Preserve concrete owner diagnostics when the typechecker is absent.
        // When available, still collect compiler owners in the same repair pass.
        if (errors.length && typeof typecheck !== 'function') return [...new Set(errors)];
        const passed = async step => {
            if (!checkpoint) return;
            await checkpoint.passed(step);
            assertCurrent();
        };
        const restored = step => {
            if (!checkpoint?.completed.includes(step)) return false;
            restoredChecks.push(step);
            return true;
        };
        if (restored('types')) update('types', 'passed', 'Verified on this saved proposal.');
        else {
            update('types', 'running');
            if (typeof typecheck !== 'function') {
                unavailable = 'types';
                //noinspection ExceptionCaughtLocallyJS
                throw new Error('Plugin TypeScript checker is unavailable. No generated files were applied.');
            }
            const types = await typecheck({latestContent: Object.fromEntries(candidate.map(file => [file.path, file.content]))});
            assertCurrent();
            sdk = types?.sdkFingerprint || types?.sdkVersion;
            if (types?.success !== true) {
                compiler = types?.diagnostics;
                if (!compiler?.length) missingRunner = 'types';
                const diagnostics = types?.diagnostics?.length ? types.diagnostics.map(item =>
                    `${item.path || 'TypeScript environment'}:${item.line}:${item.column}: TS${item.code}: ${item.message}`)
                    : [`TypeScript check failed: ${types?.error || 'No successful result returned.'}`];
                onTypeFailure?.(diagnostics, compiler);
                update('types', 'failed', diagnostics.join('\n'));
                errors.push(...diagnostics);
            } else {
                await passed('types');
                update('types', 'passed', types.compilerVersion ? `TypeScript ${types.compilerVersion}` : '');
            }
        }
        // Collect independent static diagnostics before choosing repair owners.
        // An import/acceptance failure must not hide compiler errors until the
        // single workspace repair allowance has already been consumed.
        if (errors.length || staticOnly) return [...new Set(errors)];
        if (restored('build')) update('build', 'passed', 'Verified on this saved proposal.');
        else {
            update('build', 'running');
            if (typeof build !== 'function') {
                unavailable = 'build';
                //noinspection ExceptionCaughtLocallyJS
                throw new Error('Plugin compiler is unavailable. No generated files were applied.');
            }
            const result = await build({latestContent: Object.fromEntries(candidate.map(file => [file.path, file.content]))});
            assertCurrent();
            if (result?.success !== true) {
                const error = `Candidate workspace build failed: ${String(result?.error || 'Compiler returned no successful result.').slice(0, 6000)}`;
                update('build', 'failed', error);
                // Preserve explicit compiler owners for scoped automatic repair.
                // A path mentioned in prose is not permission to edit that file.
                const owners = [...new Set([...String(result?.error || '').matchAll(/^(?:virtual(?:-fs)?:)?(\/[^:\n]+):\d+(?::\d+)?[:\s]/gm)].map(match => match[1]))];
                if (owners.length && owners.every(path => candidate.some(file => file.path === path))) {
                    return owners.map(path => `${path}: ${error}`);
                }
                return [error];
            }
            await passed('build');
            update('build', 'passed');
        }
        if (!requireTestEvidence && restored('tests')) {
            update('tests', candidate.some(file => isGeneratedTestFile(file.path)) ? 'passed' : 'not-run', 'Restored from this saved proposal.');
            if (criteria.length) update('acceptance', 'passed', 'Verified on this saved proposal.');
            return [];
        }
        if (candidate.some(file => isGeneratedTestFile(file.path))) {
            update('tests', 'running');
            onTestStart?.();
            let testResult;
            try {
                if (typeof runTests !== 'function') throw new Error('Plugin test runner is unavailable.');
                testResult = await runTests({latestContent: Object.fromEntries(candidate.map(file => [file.path, file.content]))});
            } catch (failure) {
                assertCurrent();
                const message = String(failure?.message || failure).slice(0, 6000);
                if (failure?.name === 'AbortError' || failure?.cancelled) interrupted = {stage:'tests', outcome:'cancelled'};
                missingRunner = 'tests';
                onTestFailure?.([], {runnerUnavailable: true});
                update('tests', 'failed', message);
                return [message];
            }
            assertCurrent();
            tests = testResult;
            if (!testResult || testResult.runnerUnavailable === true ||
                (!testResult.skipped && !testResult.results?.length)) missingRunner = 'tests';
            onTestResults?.(testResult);
            if (testResult?.success !== true || testResult?.skipped) {
                onTestFailure?.(testResult?.results || [], {runnerUnavailable: isMissingTestSdk(testResult?.output || testResult?.error || '')});
                const diagnostics = generatedWorkspaceTestDiagnostics(testResult, candidate);
                update('tests', 'failed', diagnostics.join('\n'));
                return diagnostics;
            }
            if (requireTestEvidence) {
                // Linked repairs must have fresh execution evidence, even if a
                // runner returns a successful exit code for an empty suite.
                const results = Array.isArray(testResult.results) ? testResult.results : [];
                const executed = new Set(results.filter(row => row?.passed === true && !row.skipped && !row.todo && row.name)
                    .map(row => row.file));
                const withoutPass = candidate.filter(file => isGeneratedTestFile(file.path) && !executed.has(file.path));
                const failed = results.some(row => row?.passed !== true && !row?.skipped && !row?.todo);
                if (withoutPass.length || failed) {
                    const message = failed ? 'A candidate test failed despite a successful runner status.'
                        : 'No passing execution evidence for ' + withoutPass.map(file => file.path).join(', ') + '.';
                    onTestFailure?.(results);
                    update('tests', 'failed', message);
                    return [message];
                }
            }
            const passing = new Map();
            for (const result of testResult.results || []) {
                if (!result.passed || result.skipped || result.todo) continue;
                const key = JSON.stringify([result.file, result.name]);
                passing.set(key, (passing.get(key) || 0) + 1);
            }
            for (const {file, name} of requiredTestRuns) {
                const key = JSON.stringify([file, name]);
                if (!passing.get(key)) {
                    const message = `${file}: Test setup repair must retain a passing execution of ${JSON.stringify(name)}.`;
                    update('tests', 'failed', message);
                    onTestFailure?.(testResult.results || []);
                    return [message];
                }
                passing.set(key, passing.get(key) - 1);
            }
            update('tests', 'passed');
            const unmet = criteria.filter(item => !(testResult.results || []).some(result => result.file === item.testFile
                && result.name === item.testName && result.passed === true && !result.skipped && !result.todo));
            if (unmet.length) {
                const diagnostics = unmet.map(item => `${item.testFile}: Acceptance ${item.id} has no passing execution evidence for ${JSON.stringify(item.testName)}.`);
                update('acceptance', 'failed', diagnostics.join('\n'));
                onTestFailure?.(testResult?.results || []);
                return diagnostics;
            }
            if (criteria.length) update('acceptance', 'passed', criteria.map(item => `${item.id}: ${item.testFile} — ${item.testName}`).join('\n'));
        } else update('tests', 'not-run', 'No test files in the candidate workspace.');
        await passed('tests');
        return [];
    } catch (error) {
        const running = report.checks.find(check => check.status === 'running');
        if (running) {
            const cancelled = error?.name === 'AbortError' || error?.cancelled || error?.code === 'CANCELLED';
            interrupted ??= {stage:running.id, outcome:cancelled ? 'cancelled' :
                error?.code === 'STALE_WORKSPACE' ? 'stale' : 'unavailable'};
            update(running.id, 'failed', error.message);
        }
        throw error;
    } finally {
        report.checks.filter(check => check.status === 'pending').forEach(check => {
            check.status = 'blocked'; check.detail = 'An earlier verification step did not complete successfully.';
        });
        if (observation) {
            report.observations = collectRepairObservations({...observation, workspaceFiles, files,
                sdk: observation.sdk || sdk}, {
                checks: report.checks, tests, diagnostics:compiler, requireTestEvidence, requiredTestRuns,
                unavailable: unavailable || missingRunner, restored:restoredChecks, interrupted,
            });
        }
        emit();
        if (unavailable) onUnavailable?.(unavailable);
    }
}
