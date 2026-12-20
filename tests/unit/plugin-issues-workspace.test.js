import {
    draftFromPluginIssue,
    emptyPluginIssueDraft,
    filterPluginIssues,
    pluginIssueCreatePayload,
    pluginIssueEditPayload,
    pluginIssueFilterCounts,
    pluginIssueMatchesFilter,
    pluginIssueMatchesQuery,
    readPluginIssuesUi,
    validatePluginIssueDraft,
    writePluginIssuesUi,
} from '../../src/components/editor/utils/pluginIssuesWorkspace';
import {fixtureIssue, ROSE_CALCULATOR_ISSUES} from '../fixtures/plugin-issues/workspace-fixture';

test('Active includes every nonclosed issue and Queue keeps queued, running and paused work', () => {
    const running = fixtureIssue({number: 9, status: 'in_progress', title: 'Running repair'});
    const issues = [...ROSE_CALCULATOR_ISSUES, running];
    expect(issues.filter(issue => pluginIssueMatchesFilter(issue, 'Active')).map(issue => issue.number))
        .toEqual([1, 2, 3, 4, 6, 9]);
    expect(issues.filter(issue => pluginIssueMatchesFilter(issue, 'Queue')).map(issue => issue.status))
        .toEqual(['queued', 'paused', 'in_progress']);
    expect(issues.filter(issue => pluginIssueMatchesFilter(issue, 'Review')).map(issue => issue.number)).toEqual([3]);
    expect(issues.filter(issue => pluginIssueMatchesFilter(issue, 'Closed')).map(issue => issue.number)).toEqual([5]);
    expect(pluginIssueFilterCounts(issues)).toEqual({Active: 6, Queue: 3, Review: 1, Closed: 1});
});

test('search matches title, local number, source, description and file path inside the current filter', () => {
    expect(pluginIssueMatchesQuery(ROSE_CALCULATOR_ISSUES[0], '#1')).toBe(true);
    expect(pluginIssueMatchesQuery(ROSE_CALCULATOR_ISSUES[0], 'calculator.js')).toBe(true);
    expect(pluginIssueMatchesQuery(ROSE_CALCULATOR_ISSUES[2], 'preview')).toBe(true);
    expect(pluginIssueMatchesQuery(ROSE_CALCULATOR_ISSUES[0], 'whole-number')).toBe(true);
    expect(filterPluginIssues(ROSE_CALCULATOR_ISSUES, 'Active', 'decimal').map(issue => issue.number)).toEqual([2]);
    expect(filterPluginIssues(ROSE_CALCULATOR_ISSUES, 'Closed', 'decimal')).toEqual([]);
});

test('title-only drafts validate and richer edits keep missing observations distinct from empty text', () => {
    expect(validatePluginIssueDraft(emptyPluginIssueDraft()).error).toBe('Enter an issue title.');
    expect(pluginIssueCreatePayload({...emptyPluginIssueDraft(), title: '  Sum drift  '}, 'c1')).toEqual({
        ok: true, payload: {op: 'create', commandId: 'c1', title: 'Sum drift'},
    });
    const issue = fixtureIssue({title: 'Keep 0.3', observed: 'Shows extra digits'});
    const draft = draftFromPluginIssue(issue);
    expect(draft.observedPresent).toBe(true);
    expect(draft.expectedPresent).toBe(false);
    const edited = pluginIssueEditPayload(issue, {...draft, title: 'Keep 0.3', expected: 'Shows 0.3'}, 'e1');
    expect(edited.payload.expected).toBe('Shows 0.3');
    expect(edited.payload.observed).toBe('Shows extra digits');
});

test('workspace UI state restores per plugin without storing issue records', () => {
    localStorage.clear();
    writePluginIssuesUi('sandbox_rose', {
        surface: 'issues', filter: 'Queue', query: 'decimal', selectedId: ROSE_CALCULATOR_ISSUES[1].id,
        pane: 'detail', composing: false, editing: true,
        drafts: {[ROSE_CALCULATOR_ISSUES[1].id]: {...draftFromPluginIssue(ROSE_CALCULATOR_ISSUES[1]), title: 'Draft', dirty: true}},
        createDraft: emptyPluginIssueDraft(), listScroll: 40, detailScroll: 12, focus: 'detail',
    });
    expect(readPluginIssuesUi('sandbox_finops').selectedId).toBeNull();
    expect(readPluginIssuesUi('sandbox_rose')).toMatchObject({
        surface: 'issues', filter: 'Queue', query: 'decimal', selectedId: ROSE_CALCULATOR_ISSUES[1].id, pane: 'detail',
    });
    expect(localStorage.getItem('fdo.pluginIssues.ui.sandbox_rose')).not.toMatch(/Zero-cost|calculator\.js/);
});
