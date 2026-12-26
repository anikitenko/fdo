import {conversationPreviews, repairRequest, taskHintFromHistory, taskName, taskTitleFromHistory, withDistinctTitles} from '../../src/components/editor/utils/assistantTaskTitle';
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

test('the task hint follows the same first user request as the title and never echoes a directory or prompt', () => {
    const draft = 'WORKSPACE_REPAIR_PATHS: ["/billing/view.tsx"]\nFix a display issue.';
    const history = [
        {role: 'assistant', content: draft},
        {role: 'user', taskOnly: true, content: draft},
        {role: 'user', content: '  WORKSPACE_REPAIR_PATHS: ["/client/costs.test.ts", "/other.ts"]\r\nFix costs. apiKey=sensitive-fixture'},
        {role: 'user', content: draft},
    ];
    expect(taskHintFromHistory(history, draft)).toBe('costs.test.ts');
    expect(taskHintFromHistory(history.slice(0, 2), draft)).toBe('view.tsx');
    expect(taskHintFromHistory([{role: 'user', content: 'Explain this log\n' + draft}], draft)).toBe('');
    expect(taskHintFromHistory([], 'WORKSPACE_REPAIR_PATHS: ["/unfin')).toBe('');
    expect(taskHintFromHistory([])).toBe('');
});

test.each(['/Users/name/work/file.ts', '//host/share/file.ts', '/src/../../file.ts', '/src/.env',
    '/src/credentials.json', '/src/API_KEY.txt', '/src/client.pem', '/src/token=private.ts', '/src/ghp_abcdefghijklm.ts',
    '/src/' + 'x'.repeat(50) + '.js', '/src/file\nspoof.ts', '/src/file\u202ets'])(
    'keeps sensitive or malformed repair paths out of both title surfaces, case %#', path => {
        const text = 'WORKSPACE_REPAIR_PATHS: ' + JSON.stringify([path]);
        expect(taskHintFromHistory([], text)).toBe('');
        expect(taskName(text)).toBe('Workspace repair');
    });

test('disambiguates duplicate titles by safe unique hint then by ID without mutating or reordering tasks', () => {
    const records = [
        {id: 'd', label: 'Fix', activity: {taskHint: 'index.ts'}},
        {id: 'b', label: 'Fix', activity: {taskHint: 'view.tsx'}},
        {id: 'c', label: 'Fix', activity: {taskHint: 'index.ts'}},
        {id: 'a', label: 'Fix', activity: {taskHint: '/internal/private.ts'}},
        {id: 'e', label: 'Review', activity: {taskHint: 'index.ts'}},
    ];
    const titled = withDistinctTitles(records);
    expect(titled.map(task => task.label)).toEqual(['Fix · 3', 'Fix · view.tsx', 'Fix · 2', 'Fix · 1', 'Review']);
    expect(titled[4]).toBe(records[4]);
    expect(titled[1].activity).toBe(records[1].activity);
    expect(records[1].label).toBe('Fix');
    expect(withDistinctTitles([...records].reverse()).reverse()).toEqual(titled);
    expect(withDistinctTitles(titled)).toBe(titled);
});

test('preserves existing labels that already look like generated suffixes', () => {
    const records = [{id: 'a', label: 'Edit'}, {id: 'b', label: 'Edit', activity: {taskHint: 'view.ts'}},
        {id: 'c', label: 'Edit · 1'}, {id: 'd', label: 'Edit · view.ts'}];
    const titled = withDistinctTitles(records);
    expect(titled.map(task => task.label)).toEqual(['Edit · 2', 'Edit · 3', 'Edit · 1', 'Edit · view.ts']);
    expect(titled[2]).toBe(records[2]);
    expect(titled[3]).toBe(records[3]);
});

test('previews pair replies with the correct request and hide secrets, task-only turns and files', () => {
    const files = {role: 'assistant', content: 'internal file body'};
    const turns = conversationPreviews([
        {role: 'assistant', content: 'Earlier orphan'},
        {role: 'user', content: 'Unanswered'},
        {role: 'user', content: 'Explain rounding', bookmarked: true},
        {role: 'assistant', taskOnly: true, content: 'Clarify?'},
        {role: 'user', taskOnly: true, content: 'Decimal'},
        {role: 'snapshot', content: 'Changed'},
        {role: 'assistant', content: '## **Fixed rounding**\napiKey=sensitive-fixture\n\x60\x60\x60ts\nprivate'},
        {role: 'user', content: 'Propose files'}, files,
    ], String, new Set([files]));
    expect(turns).toHaveLength(3);
    expect(turns[0].answer).toBeUndefined();
    expect(turns[1]).toMatchObject({index: 2, bookmarked: true, title: 'Explain rounding'});
    expect(turns[1].answer).toContain('Fixed rounding');
    expect(turns[2].answer).toBe('Workspace files · View response');
    expect(JSON.stringify(turns)).not.toMatch(/Earlier orphan|sensitive-fixture|private|Clarify|internal file body/);
});
