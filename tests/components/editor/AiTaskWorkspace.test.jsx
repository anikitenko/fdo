import React from 'react';
import {act, fireEvent, render, screen, within} from '@testing-library/react';
import AiTaskWorkspace from '../../../src/components/editor/AiTaskWorkspace';
import virtualFS from '../../../src/components/editor/utils/VirtualFS';
import {createWriteGate, initialTask, rememberTask, restoreTasks, taskDestination, taskHistoryKey, taskStatus} from '../../../src/components/editor/utils/assistantTasks';
import {historyStorageKey, writeHistory} from '../../../src/components/editor/utils/aiCodingAgentHistory';

jest.mock('../../../src/components/editor/utils/VirtualFS', () => ({aiCodingBusy: false, pluginName: 'Rose Calculator'}));
const mockReports = new Map();
const mockSessions = new Map();
jest.mock('../../../src/components/editor/AiCodingAgentPanel.jsx', () => function MockPanel(props) {
    const React = require('react');
    const [draft, setDraft] = React.useState('');
    mockSessions.set(props.taskId, props);
    React.useEffect(() => {
        mockReports.set(props.taskId, props.onActivityChange);
        return () => mockReports.delete(props.taskId);
    }, [props.taskId, props.onActivityChange]);
    return <div>
        <input aria-label="Draft" value={draft} onChange={event => setDraft(event.target.value)}/>
        <output>{props.taskSection} {props.gitDraft?.prompt} {props.response}</output>
        <button onClick={() => props.setResponse('First reply')}>Reply</button>
    </div>;
});

const otherId = '12a34567-890a-4bcd-ef00-0123456789ab';
beforeEach(() => {
    localStorage.clear();
    mockSessions.clear();
    if (!crypto.randomUUID) Object.defineProperty(crypto, 'randomUUID', {value: () => otherId});
});
const click = name => fireEvent.click(screen.getByRole('button', {name}));
const switchTo = value => fireEvent.change(screen.getByLabelText('Switch task'), {target: {value}});

test('rail and Knowledge navigation hand off focus without stealing it on status changes', () => {
    render(<AiTaskWorkspace workspace="a" visible/>);
    const hide = screen.getByRole('button', {name: 'Hide tasks'});
    hide.focus();
    fireEvent.click(hide);
    expect(screen.getByRole('button', {name: 'Show tasks'})).toHaveFocus();
    click('Show tasks');
    expect(hide).toHaveFocus();
    const memory = within(screen.getByLabelText('Assistant tasks')).getByRole('button', {name: 'Memory & Knowledge'});
    memory.focus();
    fireEvent.click(memory);
    const knowledge = screen.getByRole('group', {name: /· Memory & Knowledge/});
    expect(knowledge).toHaveFocus();
    fireEvent.keyDown(knowledge, {key: 'Escape'});
    expect(memory).toHaveFocus();
    fireEvent.click(memory);
    expect(knowledge).toHaveFocus();
    const draft = screen.getByLabelText('Draft');
    draft.focus();
    act(() => mockReports.get(initialTask)({isLoading: true}));
    expect(draft).toHaveFocus();
    act(() => mockSessions.get(initialTask).backToTask());
    expect(memory).toHaveFocus();
});

test('the original history remains accessible and saved task IDs are scoped to a workspace', () => {
    expect(taskHistoryKey('a')).toBe(historyStorageKey('a'));
    writeHistory(localStorage, taskHistoryKey('a', otherId), [{role: 'user', content: 'Inspect costs\nDetails'}]);
    rememberTask(localStorage, 'a', otherId, true);
    rememberTask(localStorage, 'a', otherId, true);
    expect(restoreTasks('a').map(t => t.label)).toEqual(['Workspace conversation', 'Inspect costs']);
    writeHistory(localStorage, taskHistoryKey('a', otherId), [
        {role: 'user', taskOnly: true, content: 'Approve once'},
        {role: 'user', content: 'WORKSPACE_REPAIR_PATHS: ["/index.ts"]\nPlease keep zero-cost AWS services visible.'},
    ]);
    expect(restoreTasks('a')[1].label).toBe('Keep zero-cost AWS services visible');
    expect(restoreTasks('b').map(t => t.id)).toEqual([initialTask]);
    rememberTask(localStorage, 'a', otherId, false);
    expect(restoreTasks('a')).toHaveLength(1);
});
test('a restored unanswered request needs attention in Conversation before opening its task', () => {
    writeHistory(localStorage, taskHistoryKey('recovered', otherId), [
        {role: 'user', content: 'Repair the plugin'},
        {role: 'assistant', taskOnly: true, content: 'Approve changes?'},
        {role: 'user', taskOnly: true, content: 'Approve once'},
        {role: 'snapshot', content: 'Switched snapshots'},
    ]);
    rememberTask(localStorage, 'recovered', otherId, true);
    const task = restoreTasks('recovered')[1];
    expect(task.mounted).toBe(false);
    expect(task.activity.unfinished).toBe(true);
    expect(taskStatus(task.activity)).toEqual([0, 'Unfinished', 'history']);
    expect(taskDestination(task)).toBe('Conversation');
    expect(taskStatus({...task.activity, hasDraft: true})[1]).toBe('Draft');
    expect(taskStatus({...task.activity, hasDraft: true}, {lastRun: true})[1]).toBe('Unfinished');
    expect(taskStatus({...task.activity, requestStopped: true})[1]).toBe('Stopped');
    expect(taskStatus({...task.activity, isLoading: true})[1]).toBe('Running');
    expect(taskStatus({...task.activity, guideReviewPending: true})[1]).toBe('Approval needed');
});
test('saved answers, task-only turns and snapshot events do not create unfinished requests', () => {
    const key = taskHistoryKey('answers');
    const events = [{role: 'user', taskOnly: true, content: 'No'}, {role: 'snapshot', content: 'Switched snapshots'}];
    writeHistory(localStorage, key, events);
    expect(restoreTasks('answers')[0].activity.unfinished).toBe(false);
    writeHistory(localStorage, key, [{role: 'user', content: 'Explain'}, {role: 'assistant', content: 'Done'}, ...events]);
    expect(taskStatus(restoreTasks('answers')[0].activity)[1]).toBe('Completed');
});
test('duplicate goals stay distinguishable across the rail, switcher, header and live activity', () => {
    const onActivityChange = jest.fn();
    const goal = 'Fix the failing regression test';
    const saved = file => [{role:'user', content:'WORKSPACE_REPAIR_PATHS: ["/src/' + file + '"]\n' + goal}];
    writeHistory(localStorage, taskHistoryKey('a'), saved('index.ts'));
    writeHistory(localStorage, taskHistoryKey('a', otherId), saved('render.tsx'));
    rememberTask(localStorage, 'a', otherId, true);
    render(<AiTaskWorkspace workspace="a" visible onActivityChange={onActivityChange}/>);
    const rail = within(screen.getByLabelText('Assistant tasks'));
    expect(rail.getByText(goal + ' · index.ts')).toBeVisible();
    expect(rail.getByText(goal + ' · render.tsx')).toBeVisible();
    expect(screen.getByLabelText('Switch task')).toHaveDisplayValue(goal + ' · index.ts · Unfinished');
    switchTo(otherId);
    expect(screen.getByRole('heading', {level:1})).toHaveTextContent(goal + ' · render.tsx');
    expect(onActivityChange).toHaveBeenLastCalledWith(expect.objectContaining({taskTitle:goal + ' · render.tsx'}));
    act(() => mockReports.get(otherId)({taskTitle:'Update layout', hasResponse:true}));
    expect(rail.getByText(goal)).toBeVisible();
    expect(rail.queryByText(/index\.ts/)).toBeNull();
});

test('section badges prioritize failed checks and remove stale evidence', () => {
    render(<AiTaskWorkspace workspace="a" visible/>);
    const nav = within(screen.getByRole('navigation', {name:'Task sections'}));
    const changes = nav.getByRole('button', {name:'Review'});
    const checks = nav.getByRole('button', {name:'Checks'});
    const activity = {needsReview:true, reviewCount:2, verification:{checks:[
        {status:'passed'}, {status:'failed'}, {status:'passed'}, {status:'not-run'},
    ]}};
    act(() => mockReports.get(initialTask)(activity));
    expect(changes).toHaveAccessibleDescription('2 files to review');
    expect(checks).toHaveAccessibleDescription('1 check failed · 2 passed · 1 not run');
    expect(checks).toHaveTextContent('Checks1');
    act(() => mockReports.get(initialTask)({...activity, stale:true}));
    expect(checks).toHaveTextContent(/^Checks$/);
    expect(checks).not.toHaveAttribute('aria-description');
});

test('only the active task receives editor actions and its own responses, section and draft', () => {
    const {rerender} = render(<AiTaskWorkspace workspace="a" visible/>);
    fireEvent.change(screen.getByLabelText('Draft'), {target: {value: 'Unsent'}});
    click('Reply');
    click('Context');
    fireEvent.click(within(screen.getByLabelText('Assistant tasks')).getByRole('button', {name: 'New task'}));
    expect(screen.getByLabelText('Draft')).toHaveValue('');
    expect(screen.queryByText(/First reply/)).toBeNull();
    rerender(<AiTaskWorkspace workspace="a" visible selectionFocusRequest={1} gitDraft={{prompt: 'Git action'}}/>);
    expect(screen.getByText(/Git action/)).toBeVisible();
    const id = screen.getByLabelText('Switch task').value;
    switchTo(initialTask);
    expect(screen.getByLabelText('Draft')).toHaveValue('Unsent');
    expect(screen.getByText(/Context First reply/)).toBeVisible();
    expect(screen.queryByText(/Git action/)).toBeNull();
    switchTo(id);
    expect(screen.getByText(/Git action/)).toBeVisible();
    expect(localStorage.length).toBe(0);
});
test('background activity and attention survive task switching and Alt+J selects the decision owner', () => {
    const onActivityChange = jest.fn();
    const {unmount} = render(<AiTaskWorkspace workspace="a" visible onActivityChange={onActivityChange}/>);
    fireEvent.click(within(screen.getByLabelText('Assistant tasks')).getByRole('button', {name: 'New task'}));
    const id = screen.getByLabelText('Switch task').value;
    act(() => mockReports.get(initialTask)({isLoading: true, guideReviewPending: true, stage: 'Confirm'}));
    act(() => mockReports.get(id)({hasResponse: true, taskTitle: 'Other'}));
    expect(virtualFS.aiCodingBusy).toBe(true);
    expect(onActivityChange).toHaveBeenLastCalledWith(expect.objectContaining({needsCount: 1, isLoading: true, stage: 'Confirm'}));
    fireEvent.keyDown(screen.getByLabelText('Draft'), {key: '∆', code: 'KeyJ', altKey: true});
    expect(screen.getByLabelText('Switch task')).toHaveValue(id);
    fireEvent.keyDown(screen.getByLabelText('Switch task'), {key: '∆', code: 'KeyJ', altKey: true});
    expect(screen.getByLabelText('Switch task')).toHaveValue(initialTask);
    act(() => mockReports.get(initialTask)({hasResponse: true, needsReview: true}));
    expect(virtualFS.aiCodingBusy).toBe(false);
    click(/Needs you \(1\)/);
    expect(screen.getByText('Review', {selector: 'output'})).toBeVisible();
    const rail = within(screen.getByLabelText('Assistant tasks'));
    fireEvent.click(rail.getByRole('button', {name: /Completed/ , expanded: true}));
    expect(rail.getByText('Other')).not.toBeVisible();
    expect(rail.getByRole('button', {name: /Completed/, expanded: false})).toHaveAttribute('aria-controls');
    unmount();
    expect(mockReports.size).toBe(0);
    expect(virtualFS.aiCodingBusy).toBe(false);
});
test('the editor monitor orders decisions before running work and focuses the owning task', () => {
    const monitor = document.createElement('div');
    document.body.appendChild(monitor);
    const showAssistant = jest.fn();
    const {unmount} = render(<AiTaskWorkspace workspace="a" visible monitor={monitor} showAssistant={showAssistant}/>);
    const rows = within(monitor);
    fireEvent.click(rows.getByRole('button', {name: 'New task'}));
    const id = screen.getByLabelText('Switch task').value;
    act(() => mockReports.get(initialTask)({isLoading: true, stage: 'Checking files', taskTitle: 'Check SDK'}));
    act(() => mockReports.get(id)({isLoading: true, guideReviewPending: true, taskTitle: 'Fix costs'}));
    expect(rows.getAllByRole('button').map(b => b.textContent)).toEqual([
        'New task', expect.stringMatching(/Fix costs.*Approval needed/), expect.stringMatching(/Check SDK.*Checking files/),
    ]);
    fireEvent.click(rows.getByRole('button', {name: /Check SDK/}));
    expect(screen.getByLabelText('Switch task')).toHaveValue(initialTask);
    fireEvent.click(rows.getByRole('button', {name: /Fix costs/}));
    expect(screen.getByLabelText('Switch task')).toHaveValue(id);
    expect(showAssistant).toHaveBeenCalledTimes(3);
    expect(rows.queryByRole('textbox')).toBeNull();
    unmount();
    monitor.remove();
});
test('write conflicts never start the second operation and a failed write releases its slot', async () => {
    const gate = createWriteGate();
    const run = jest.fn(), busy = jest.fn();
    let reject;
    const first = gate('a', () => new Promise((_, fail) => {reject = fail;}), busy);
    await gate('b', run, busy);
    expect(busy).toHaveBeenCalledWith('a');
    expect(run).not.toHaveBeenCalled();
    reject(new Error('cancelled'));
    await expect(first).rejects.toThrow('cancelled');
    await gate('b', run, busy);
    expect(run).toHaveBeenCalledTimes(1);
    expect(taskStatus({isLoading: true, guideReviewPending: true})[0]).toBe(0);
    expect(taskStatus({isLoading: true, hasDraft: true})[0]).toBe(1);
    expect(taskStatus({hasResponse: true, hasDraft: true})[0]).toBe(2);
    expect(taskStatus({requestStopped: true})[1]).toBe('Stopped');
});

test('a pending approval and elapsed time never leak to another task or its subsequent run', () => {
    const report = jest.fn();
    render(<AiTaskWorkspace workspace="a" visible onActivityChange={report}/>);
    const last = () => report.mock.calls.at(-1)[0];
    const run = (id, activity) => act(() => mockReports.get(id)(activity));
    run(initialTask, {runId: 'A', isLoading: true, elapsedMs: 60000, guideReviewPending: true});
    fireEvent.click(within(screen.getByLabelText('Assistant tasks')).getByRole('button', {name: 'New task'}));
    const id = screen.getByLabelText('Switch task').value;
    run(id, {runId: 'B', isLoading: true, elapsedMs: 4000});
    expect(last()).toMatchObject({needsCount: 1, taskId: id, runId: 'B', elapsedMs: 4000});
    expect(last().guideReviewPending).toBeFalsy();
    switchTo(initialTask);
    expect(last().taskId).toBe(id);
    run(id, {runId: 'B', isLoading: true, elapsedMs: 4000, guideReviewPending: true});
    expect(last()).toMatchObject({taskId: initialTask, needsCount: 2});
    switchTo(id);
    expect(last()).toMatchObject({taskId: id, needsCount: 2, elapsedMs: 4000});
    switchTo(initialTask);
    run(id, {runId: 'B', hasResponse: true, entries: [{message: 'Done'}]});
    expect(last().guideReviewPending).toBe(true);
    run(initialTask, {runId: 'A', hasResponse: true, entries: [{message: 'Approved'}]});
    expect(last().elapsedMs).toBe(60000);
    switchTo(id);
    expect(last().elapsedMs).toBe(4000);
    run(id, {runId: 'C', isLoading: true, elapsedMs: 0});
    expect(last().elapsedMs).toBe(0);
});

test('only an explicitly unused draft is reused or dismissed, without touching saved task history', () => {
    render(<AiTaskWorkspace workspace="a" visible/>);
    const create = () => fireEvent.click(within(screen.getByLabelText('Assistant tasks')).getByRole('button', {name: 'New task'}));
    const id = () => screen.getByLabelText('Switch task').value;
    const dismiss = () => screen.queryByRole('button', {name: 'Dismiss empty draft'});
    expect(dismiss()).toBeNull();
    create();
    const first = id();
    act(() => mockReports.get(first)({unusedDraft: true}));
    switchTo(initialTask);
    create();
    expect(id()).toBe(first);
    expect(mockReports.size).toBe(2);
    for (const occupied of [{hasHistory: true}, {guideReviewPending: true}, {error: 'error'}, {isLoading: true}, {unusedDraft: false}]) {
        act(() => mockReports.get(first)({unusedDraft: true, ...occupied}));
        expect(dismiss()).toBeNull();
    }
    act(() => mockReports.get(first)({unusedDraft: true}));
    fireEvent.click(dismiss());
    expect(id()).toBe(initialTask);
    expect(mockReports.has(first)).toBe(false);
    expect(localStorage.length).toBe(0);
});

test('only the visible selected task may display dialogs, and a shared workspace note survives a switch', () => {
    const view = visible => <AiTaskWorkspace workspace="a" visible={visible}/>;
    const {rerender} = render(view(false));
    const initial = () => mockSessions.get(initialTask);
    expect(initial().taskVisible).toBe(false);
    rerender(view(true));
    expect(initial().taskVisible).toBe(true);
    initial().memoryDraft.current = {text: 'Local note'};
    fireEvent.click(within(screen.getByLabelText('Assistant tasks')).getByRole('button', {name: 'New task'}));
    const selected = mockSessions.get(screen.getByLabelText('Switch task').value);
    expect(initial().taskVisible).toBe(false);
    expect(selected.taskVisible).toBe(true);
    expect(selected.memoryDraft.current.text).toBe('Local note');
});

test('switching restores both scroll axes of the same task, without scrolling another task', () => {
    render(<AiTaskWorkspace workspace="a" visible/>);
    const first = screen.getByLabelText('Draft');
    first.scrollTop = 167;
    first.scrollLeft = 42;
    fireEvent.click(within(screen.getByLabelText('Assistant tasks')).getByRole('button', {name: 'New task'}));
    expect(screen.getByLabelText('Draft').scrollTop).toBe(0);
    // Model the scroll box being discarded by the browser while detached.
    first.scrollTop = first.scrollLeft = 0;
    switchTo(initialTask);
    expect(screen.getByLabelText('Draft')).toBe(first);
    expect(first.scrollTop).toBe(167);
    expect(first.scrollLeft).toBe(42);
});

test('monitor resumes the active draft before an older completion and routes recovery to execution', () => {
    const monitor = document.createElement('div');
    document.body.appendChild(monitor);
    const showAssistant = jest.fn();
    const {unmount} = render(<AiTaskWorkspace workspace="a" visible monitor={monitor} showAssistant={showAssistant}/>);
    const rows = within(monitor);
    act(() => mockReports.get(initialTask)({hasResponse: true, taskTitle: 'Finished task'}));
    fireEvent.click(rows.getByRole('button', {name: 'New task'}));
    const id = screen.getByLabelText('Switch task').value;
    act(() => mockReports.get(id)({hasDraft: true, taskTitle: 'Check exports'}));
    fireEvent.click(rows.getByRole('button', {name: /Check exports.*Continue draft/}));
    expect(screen.getByText('New task', {selector: 'output'})).toBeVisible();
    act(() => mockReports.get(id)({hasValidationRecovery: true, taskTitle: 'Check exports'}));
    fireEvent.click(rows.getByRole('button', {name: /Check exports.*Inspect repair/}));
    expect(screen.getByText('Agent execution', {selector: 'output'})).toBeVisible();
    expect(taskDestination({plugin: true, activity: {hasResponse: true}})).toBe('Review');
    expect(taskDestination({plugin: true, activity: {error: 'Name is taken'}})).toBe('Create plugin');
    expect(taskDestination({plugin: true, activity: {needsReview: true, error: 'Could not save'}})).toBe('Review');
    unmount();
    monitor.remove();
});
