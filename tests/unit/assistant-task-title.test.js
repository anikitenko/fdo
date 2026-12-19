import {repairRequest, taskName, taskTitleFromHistory} from '../../src/components/editor/utils/assistantTaskTitle';
import {WORKSPACE_REPAIR_PROMPT, WORKSPACE_REVIEW_PROMPT} from '../../src/components/editor/utils/aiCodingAgentReview';
import {DEPLOYMENT_REVIEW_PROMPT} from '../../src/utils/plugins/deployment/workspaceDeployment';

test.each([
    ['  WORKSPACE_REPAIR_PATHS: ["/index.ts"]\r\n\r\nKeep zero-cost AWS services visible. apiKey=sensitive-fixture', 'Keep zero-cost AWS services visible'],
    ['WORKSPACE_REPAIR_PATHS: ["/src/costs.ts"]', 'Repair costs.ts'],
    ['WORKSPACE_REPAIR_PATHS: ["/index.ts","/render.tsx"]\n', 'Repair 2 files'],
    ['WORKSPACE_REPAIR_PATHS: ["/incomplete', 'Workspace repair'],
    ['WORKSPACE_REPAIR_PATHS: ["/index.ts"]\napiKey=sensitive-fixture', 'Repair index.ts'],
    ['Please fix /src/costs.test.ts. Add a regression test.', 'Fix /src/costs.test.ts'],
    ['Keep zero-cost AWS services in /costs.ts and add a regression test in /costs.test.ts.', 'Keep zero-cost AWS services in /costs.ts'],
    ['Can you please review SDK 4.0.2 imports?', 'Review SDK 4.0.2 imports'],
    ['Implement this feature while preserving existing behavior.\n\nGoal: track daily costs\nAcceptance criteria:', 'Track daily costs'],
    ['Fix the following problem and add a regression test.\n\nObserved behavior: Lost zero-cost rows\nExpected behavior:', 'Lost zero-cost rows'],
    ['## Розрахунок витрат на AWS', 'Розрахунок витрат на AWS'],
    ['Inspect costs\nWORKSPACE_REPAIR_PATHS: ["/not-a-scope"]', 'Inspect costs'],
    [WORKSPACE_REPAIR_PROMPT, 'Review and repair workspace'],
    [WORKSPACE_REVIEW_PROMPT, 'Review workspace'],
    [DEPLOYMENT_REVIEW_PROMPT + '\n\nAdditional engineer context:\nDescribe dependencies.', 'Review deployment requirements'],
    ['   ', ''],
])('derives a local title for case %#', (prompt, expected) => expect(taskName(prompt)).toBe(expected));

test('only a leading scope is extracted and history, decisions and drafts remain independent', () => {
    const text = 'WORKSPACE_REPAIR_PATHS: ["/costs.ts"]\nPreserve free services.';
    expect(repairRequest(text)).toEqual({files:['/costs.ts'], body:'Preserve free services.'});
    expect(repairRequest('Explain this diagnostic\n' + text)).toBeNull();
    const history = [{role:'snapshot',content:'Old state'}, {role:'user',taskOnly:true,content:'Approve once'},
        {role:'assistant',content:'Answer'}, {role:'user',content:text}, {role:'user',content:'Also fix taxes'}];
    expect(taskTitleFromHistory(history, 'Unsent draft')).toBe('Preserve free services');
    expect(history[3].content).toBe(text);
    expect(taskTitleFromHistory(history.slice(0, 3), 'New request')).toBe('New request');
    expect(taskName('Review ' + 'x'.repeat(200))).toBe('Review');
    expect(taskName('Review the SDK ' + 'imports '.repeat(20)).length).toBeLessThanOrEqual(52);
});
