import {isNewPluginCreationRequest} from '../../../components/editor/utils/aiCodingAgentRouting';
import {workspaceMetadataContract} from '../generation/workspaceMetadata';
import {validateAiWorkspaceCandidate} from '../../../components/editor/utils/validateAiWorkspaceCandidate';
import {validateGeneratedPluginFiles} from '../../../components/editor/utils/validateGeneratedPluginFiles';
import {getExplicitQuotedAssignmentViolations} from '../../../components/editor/utils/aiCodingAgentEditGuards';
import {checkPublishingWorkspace} from '../../plugins/publishing/publishingWorkspace';
import {typecheckPluginWorkspace} from '../../sdk/pluginWorkspaceTypecheck';
import {runPluginWorkspaceTests} from '../../plugins/runtime/pluginTestRunner';
import {collectRepairObservations} from './repairObservations';
import {maskPromptSecrets} from './promptSecrets';

export function candidateValidator({workspace, task, newPlugin = isNewPluginCreationRequest(task), assertActive, build, observation, beforeCheck, testOptions, requireTestEvidence = false, requiredInteractionPaths = []}) {
    const metadata = workspaceMetadataContract(workspace, task);
    return async files => {
        assertActive();
        const errors = [];
        let baselinePublishingFailure, checks = [], observations = [], results, coverageByTest, testTimedOut;
        const checked = run => async (...args) => {
            if (beforeCheck) await beforeCheck('checks');
            assertActive();
            return run(...args);
        };
        try {
            const generated = validateGeneratedPluginFiles(files, {workspaceFiles: workspace, requiredInteractionPaths});
            errors.push(...(metadata?.validate(files) || []), ...generated.errors,
                ...getExplicitQuotedAssignmentViolations(task, files, files.length === 1 ? files[0].path : ''));
            const source = {id: 'source', label: 'Source and task requirements', status: errors.length ? 'failed' : 'passed'};
            checks = [source];
            const sourceChecks = [source, ...(generated.sdkChecks || [])];
            if (errors.length && observation) {
                observations = collectRepairObservations({...observation, workspaceFiles:workspace, files}, {checks:sourceChecks});
            }
            if (!errors.length) errors.push(...await validateAiWorkspaceCandidate({
                observation: observation && {...observation, sourceChecks},
                files, workspaceFiles: workspace, readWorkspace: () => workspace, assertActive, requiredInteractionPaths,
                checkPublishing: checked(checkPublishingWorkspace), newPlugin, requireTestEvidence,
                typecheck: checked(({latestContent}) => typecheckPluginWorkspace(latestContent)),
                build: checked(async ({latestContent}) => {
                    try { await build(latestContent); return {success: true}; }
                    catch (error) { return {success: false, error: error.message}; }
                }),
                runTests: checked(({latestContent}) => runPluginWorkspaceTests(latestContent,testOptions)),
                onTestResults: report => {
                    results = report?.results;
                    coverageByTest = report?.coverageByTest;
                    testTimedOut = report?.timedOut === true;
                },
                onVerification: report => {
                    if (report.observations) observations = report.observations;
                    baselinePublishingFailure = report.baselinePublishingFailure;
                    checks = [source, ...report.checks.map(({id, label, status}) =>
                        ({id, label, status: ['pending', 'running'].includes(status) ? 'not-run' : status}))];
                },
            }));
        } catch (error) {
            if (error.pause) throw error;
            errors.push(error.message || 'Candidate validation failed.');
        }
        assertActive();
        return {checks, ...(baselinePublishingFailure && {baselinePublishingFailure}), ...(beforeCheck && {results,coverageByTest,...(testTimedOut && {testTimedOut})}), ...(observation && {observations}), errors: errors.slice(0, 8).map(error => maskPromptSecrets(String(error)).slice(0, 700))};
    };
}
