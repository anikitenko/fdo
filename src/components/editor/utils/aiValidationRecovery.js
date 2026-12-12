import {isImplementationRepairPath} from '../../../utils/plugins/validation/generatedWorkspaceTestDiagnostics';
import {getValidationRepairPaths} from './aiCodingAgentPlanRepair';
import {domFixtureReview} from './aiDomFixtureReview';
import {implicatedRenderTest, renderActionTestReads, serializedMountFinding} from './aiRenderActionTestContract';

export const validationWorkspaceKey = files => JSON.stringify(files.map(({path, content}) => ({path, content})).sort((a, b) => a.path.localeCompare(b.path)));

export function getValidationRecoveryAdditionalPaths(recovery) {
    if (!recovery?.repairScope) return [];
    return recovery.paths.filter(path => !recovery.repairScope.includes(path));
}

export function retainValidationRecovery({previous, files, workspaceFiles, diagnostics, originalPrompt, workspace, revision, repairScope, protectTests = false, runnerUnavailable = false}) {
    const candidate = [...new Map([...workspaceFiles, ...files].map(file => [file.path, file])).values()];
    const existing = new Map(workspaceFiles.map(file => [file.path, file.content]));
    const fixtureFinding = protectTests && !runnerUnavailable && candidate
        .filter(file => diagnostics.some(message => message.startsWith(file.path + ': Generated tests failed')))
        .map(serializedMountFinding).find(Boolean);
    const localReview = protectTests && !runnerUnavailable && !fixtureFinding ? domFixtureReview({candidate, files, diagnostics}) : null;
    const inspectFixture = protectTests && !runnerUnavailable && files.some(file => existing.get(file.path) !== file.content
        && implicatedRenderTest({diagnostics}, file, renderActionTestReads(file)));
    const paths = localReview ? localReview.paths : fixtureFinding ? [fixtureFinding.file] : runnerUnavailable || inspectFixture ? [] : getValidationRepairPaths(diagnostics, candidate, protectTests);
    if (!paths.length && !protectTests) return null;
    const baseline = validationWorkspaceKey(workspaceFiles);
    const needsDiagnosis = !paths.length && protectTests && !runnerUnavailable && candidate.some(file => isImplementationRepairPath(file.path));
    const fileOrigins = Object.fromEntries(candidate.map(file => [file.path, !existing.has(file.path) ? 'New in proposal'
        : existing.get(file.path) !== file.content ? 'Modified in proposal' : 'Existing workspace file']));
    return {files, candidate, needsDiagnosis, fileOrigins, runnerUnavailable, protectTests, diagnostics: [...diagnostics], paths, originalPrompt, workspace, revision, baseline, repairScope,
        ...(fixtureFinding ? {reviewTestSetup: true, findings: [fixtureFinding], fixtureExplanation: fixtureFinding.evidence} : {}),
        ...localReview,
        attempts: previous?.baseline === baseline && previous.workspace === workspace && previous.revision === revision ? previous.attempts : 0};
}

export function assertValidationRecoveryCurrent(recovery, {files, workspace, revision}) {
    if (recovery.workspace !== workspace || recovery.revision !== revision || recovery.baseline !== validationWorkspaceKey(files)) {
        throw new Error('The workspace changed since this proposal failed validation. Review the current workspace before starting another repair; the retained proposal was not applied.');
    }
}

export function assertValidationRecoveryApproval(recovery, approvedPaths = []) {
    const additionalPaths = getValidationRecoveryAdditionalPaths(recovery);
    const approved = [...new Set(approvedPaths)];
    if (approved.length !== approvedPaths.length || additionalPaths.length !== approved.length
        || additionalPaths.some(path => !approved.includes(path))) {
        throw new Error('Validation repair requires explicit approval for exactly the additional diagnostic files. The retained proposal was not applied.');
    }
    return approved;
}
