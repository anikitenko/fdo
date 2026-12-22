import React from "react";
import {act, fireEvent, render, screen, waitFor, within} from "@testing-library/react";
import {HotkeysProvider} from "@blueprintjs/core";
import AiCodingDecisionDialog from "../../../src/components/editor/AiCodingDecisionDialog.jsx";
import AiCodingAgentPanel, {
    buildSmartModeGuidance,
    buildSelectionGuidance,
    getRequestProgressStage,
    isAiCodingOutputLimitError,
    isInformationalOnlyPrompt,
    shouldAutoApplySingleFileResponse,
} from "../../../src/components/editor/AiCodingAgentPanel.jsx";
import {isNewPluginCreationRequest, resolveAiCodingAgentAction} from "../../../src/components/editor/utils/aiCodingAgentRouting.js";
import {selectPluginAuthoringScenario} from "../../../src/utils/plugins/authoring/pluginAuthoringScenarioCatalog.js";
import virtualFS from "../../../src/components/editor/utils/VirtualFS";
import runPluginTests from "../../../src/components/editor/utils/runTests.js";
import * as monaco from 'monaco-editor';
import {getPendingFiles, stagePendingFiles} from "../../../src/components/editor/utils/aiPendingFiles";
import AiPendingFiles from "../../../src/components/editor/AiPendingFiles";
import BuildOutputTerminalComponent from "../../../src/components/editor/BuildOutputTerminalComponent";
import {DEPLOYMENT_REVIEW_PROMPT} from '../../../src/utils/plugins/deployment/workspaceDeployment';
import {historyStorageKey} from '../../../src/components/editor/utils/aiCodingAgentHistory';

const mockAppToasterShow = jest.fn();

const skillMentionFixture = () => ({skills: [
    {name: 'team-review', description: 'Read $HOME literally.', enabled: true, assistantIds: ['assistant-1']},
    {name: 'team-style', description: 'Another model', enabled: true, assistantIds: ['other']},
    {name: 'team-disabled', description: 'Disabled', enabled: false, assistantIds: ['assistant-1']},
]});

test("keeps Codex generation-wait updates in the generating progress stage", () => {
    expect(getRequestProgressStage("generation-wait")).toBe("Generating plugin code");
});

test('the FDO pet moves focus to the coding request without submitting the draft', async () => {
    render(<TestHarness/>);
    const input = await screen.findByLabelText(/Describe what you want to do/i);
    fireEvent.change(input, {target: {value: 'Explain my plugin.'}});
    fireEvent.click(screen.getByRole('button', {name: 'FDO pet · Focus request field'}));
    expect(input).toHaveFocus();
    expect(input).toHaveValue('Explain my plugin.');
    expect(window.electron.aiCodingAgent.smartMode).not.toHaveBeenCalled();
});

test('Codex skill picker requires deliberate selection and preserves literal variables and descriptions', async () => {
    window.electron.settings.ai.getExtensions = jest.fn().mockResolvedValue(skillMentionFixture());
    render(<TestHarness/>);
    const input = await screen.findByLabelText(/Describe what you want to do/i);
    await waitFor(() => expect(window.electron.settings.ai.getExtensions).toHaveBeenCalled());
    fireEvent.change(input, {target: {value: 'Keep $HOME and ${NAME}; use $te'}});
    expect(await screen.findByRole('listbox', {name: 'Codex skill suggestions'})).toBeVisible();
    expect(screen.getByRole('option', {name: '$team-review'})).toBeVisible();
    expect(screen.getByText('Read $HOME literally.')).toBeVisible();
    expect(screen.queryByRole('option', {name: '$team-style'})).toBeNull();
    expect(screen.queryByRole('option', {name: '$team-disabled'})).toBeNull();
    expect(fireEvent.keyDown(input, {key: 'Enter'})).toBe(true);
    expect(input.value).toBe('Keep $HOME and ${NAME}; use $te');
    fireEvent.keyDown(input, {key: 'Escape'}); fireEvent.keyUp(input, {key: 'Escape'});
    expect(screen.queryByRole('listbox', {name: 'Codex skill suggestions'})).toBeNull();
    fireEvent.click(input);
    fireEvent.keyDown(input, {key: 'Tab'}); fireEvent.keyUp(input, {key: 'Tab'});
    expect(input.value).toBe('Keep $HOME and ${NAME}; use $team-review ');
    expect(screen.queryByRole('listbox', {name: 'Codex skill suggestions'})).toBeNull();
    fireEvent.change(input, {target: {value: 'Explain $HOME, $myVariable, ${NAME}, and `$team-review`'}});
    expect(screen.queryByRole('listbox', {name: 'Codex skill suggestions'})).toBeNull();
});

test('skill suggestions refresh after assignment changes and disappear for another provider', async () => {
    let changed;
    window.electron.settings.ai.on = {extensionsUpdated: jest.fn(handler => {changed = handler;})};
    window.electron.settings.ai.off = {extensionsUpdated: jest.fn()};
    window.electron.settings.ai.getExtensions = jest.fn().mockResolvedValue(skillMentionFixture());
    window.electron.settings.ai.getAssistants.mockResolvedValue([
        {id: 'assistant-1', provider: 'codex-cli', name: 'Codex', purpose: 'coding', default: true},
        {id: 'api', provider: 'openrouter', name: 'API', purpose: 'coding'},
    ]);
    const {unmount} = render(<TestHarness/>);
    const input = await screen.findByLabelText(/Describe what you want to do/i);
    await waitFor(() => expect(window.electron.settings.ai.getExtensions).toHaveBeenCalled());
    fireEvent.change(input, {target: {value: '$'}});
    expect(await screen.findByRole('option', {name: '$team-review'})).toBeVisible();
    window.electron.settings.ai.getExtensions.mockResolvedValue({skills: []});
    await act(async () => changed());
    fireEvent.change(input, {target: {value: '$te'}});
    expect(screen.queryByRole('listbox', {name: 'Codex skill suggestions'})).toBeNull();
    fireEvent.change(screen.getByLabelText('AI Assistant'), {target: {value: 'api'}});
    fireEvent.change(input, {target: {value: '$'}});
    expect(screen.queryByRole('listbox', {name: 'Codex skill suggestions'})).toBeNull();
    unmount(); expect(window.electron.settings.ai.off.extensionsUpdated).toHaveBeenCalled();
});

test('a follow-up sends literal dollar variables unchanged without skill errors or expansion', async () => {
    window.electron.settings.ai.getExtensions = jest.fn().mockResolvedValue(skillMentionFixture());
    window.electron.aiCodingAgent.smartMode.mockImplementation(async ({requestId}) => {
        streamHandlers.done?.({requestId, fullContent: 'This is a plain explanation.'});
        return {success: true, requestId, content: 'This is a plain explanation.'};
    });
    render(<TestHarness/>);
    const input = await screen.findByLabelText(/Describe what you want to do/i);
    fireEvent.change(input, {target: {value: 'Explain my plugin without changing files.'}});
    fireEvent.click(screen.getByRole('button', {name: /Submit/i}));
    await waitFor(() => expect(input).not.toHaveAttribute('readonly'));
    fireEvent.change(input, {target: {value: 'Can you also explain the literal variables $HOME, $myVariable and ${NAME} without changing files?'}});
    fireEvent.click(screen.getByRole('button', {name: /Submit/i}));
    await waitFor(() => expect(window.electron.aiCodingAgent.smartMode).toHaveBeenCalledTimes(2));
    expect(window.electron.aiCodingAgent.smartMode.mock.lastCall[0].prompt).toContain('$HOME, $myVariable and ${NAME}');
    expect(screen.queryByTestId('ai-coding-error')).toBeNull();
});

jest.mock("../../../src/components/editor/utils/VirtualFS", () => ({
    __esModule: true,
    default: {
        listModels: jest.fn(() => []),
        getLatestContent: jest.fn(() => ({})),
        setFileContent: jest.fn(),
        fs: {
            version: jest.fn(() => ({ version: "" })),
            create: jest.fn(() => ({ version: "snapshot-1" })),
        },
        tabs: {
            get: jest.fn(() => []),
            listMarkers: jest.fn(() => []),
        },
        build: {
            getHistory: jest.fn(() => []),
            status: jest.fn(() => null),
        },
    },
}));

jest.mock("../../../src/components/editor/utils/runTests.js", () => ({
    __esModule: true,
    default: jest.fn(),
}));

jest.mock("../../../src/components/AppToaster.jsx", () => ({
    AppToaster: {
        show: (...args) => mockAppToasterShow(...args),
    },
}));

function TestHarness({ codeEditor, onActivityChange, selectionFocusRequest = 0, ...panel }) {
    const [response, setResponse] = React.useState("");
    return (
        <HotkeysProvider>
            <AiCodingAgentPanel {...panel} codeEditor={codeEditor} response={response} setResponse={setResponse} onActivityChange={onActivityChange} selectionFocusRequest={selectionFocusRequest} />
        </HotkeysProvider>
    );
}

test('General settings pet opens Conversation and focuses the newly mounted request field', async () => {
    function Workbench() {
        const [section, setSection] = React.useState('Agent settings');
        return <TestHarness writeGate={jest.fn()} taskSection={section} onNavigate={setSection}/>;
    }
    render(<Workbench/>);
    fireEvent.click(await screen.findByRole('button', {name: 'FDO pet · Focus request field'}));
    await waitFor(() => expect(document.getElementById('prompt-input')).toHaveFocus());
    expect(window.electron.aiCodingAgent.smartMode).not.toHaveBeenCalled();
});

test('Agent settings lets you change the assistant for the current task', async () => {
    window.electron.settings.ai.getAssistants.mockResolvedValueOnce([
        {id: 'assistant-1', name: 'Codex', provider: 'codex-cli', model: 'gpt-5.4-mini', purpose: 'coding', default: true},
        {id: 'assistant-2', name: 'OpenAI', provider: 'openai', model: 'gpt-4.1', purpose: 'coding'},
    ]);
    render(<TestHarness writeGate={jest.fn()} taskSection="Agent settings"/>);
    const assistant = await screen.findByRole('combobox', {name: 'AI Assistant'});
    expect(assistant).toBeEnabled();
    fireEvent.change(assistant, {target: {value: 'assistant-2'}});
    await waitFor(() => expect(assistant).toHaveValue('assistant-2'));
});

test('context overflow offers explicit assistant and request recovery without resending', async () => {
    const overflow = 'Required coding context and response allowance exceed this assistant’s context limit. Narrow the task or choose a larger context. No request was sent.';
    window.electron.settings.ai.getAssistants.mockResolvedValueOnce([
        {id: 'assistant-1', name: 'Compact', provider: 'openai', model: 'small-context', purpose: 'coding', default: true},
        {id: 'assistant-2', name: 'Roomy', provider: 'openai', model: 'large-context', purpose: 'coding'},
    ]);
    window.electron.aiCodingAgent.smartMode.mockResolvedValueOnce({success: false, error: overflow});
    render(<TestHarness/>);
    const request = await screen.findByLabelText(/Describe what you want to do/i);
    fireEvent.change(request, {target: {value: 'Explain this plugin'} });
    fireEvent.click(screen.getByRole('button', {name: 'Submit'}));
    expect(await screen.findByText(/This request needs a smaller context/)).toBeInTheDocument();
    const assistant = screen.getByRole('combobox', {name: 'AI Assistant'});
    fireEvent.click(screen.getByRole('button', {name: 'Choose a larger-context assistant'}));
    expect(assistant).toHaveFocus();
    fireEvent.change(assistant, {target: {value: 'assistant-2'}});
    expect(assistant).toHaveValue('assistant-2');

    fireEvent.click(screen.getByRole('button', {name: 'Edit and narrow this request'}));
    await waitFor(() => expect(request).toHaveFocus());
    expect(request).toHaveValue('Explain this plugin');
    expect(window.electron.aiCodingAgent.smartMode).toHaveBeenCalledTimes(1);
    expect(virtualFS.setFileContent).not.toHaveBeenCalled();
});

test('context recovery sends a narrowed request with the same assistant and omits old conversation', async () => {
    const overflow = 'Required coding context and response allowance exceed this assistant’s context limit. Narrow the task or choose a larger context. No request was sent.';
    window.electron.settings.ai.getAssistants.mockResolvedValueOnce([
        {id: 'assistant-1', name: 'Compact', provider: 'openai', model: 'small-context', purpose: 'coding', default: true},
    ]);
    window.electron.aiCodingAgent.smartMode.mockResolvedValueOnce({success: false, error: overflow})
        .mockImplementationOnce(async ({requestId}) => ({success: true, requestId, content: 'Focused answer.'}));
    function Workbench() {
        const [section, setSection] = React.useState('Conversation');
        return <TestHarness taskSection={section} onNavigate={setSection}/>;
    }
    render(<Workbench/>);
    const request = await screen.findByLabelText(/Describe what you want to do/i);
    fireEvent.change(request, {target: {value: 'Explain the whole workspace'} });
    fireEvent.click(screen.getByRole('button', {name: 'Submit'}));
    expect(await screen.findByText('This request needs a smaller context')).toBeInTheDocument();

    const requestId = window.electron.aiCodingAgent.smartMode.mock.calls[0][0].requestId;
    const budget = {requiredBytes: 24000, maxInputBytes: 18000, contextTokens: 8192, responseTokens: 2192};
    act(() => {
        streamHandlers.delta({requestId, type: 'coding-context', report: {items: [], budget}});
        streamHandlers.delta({requestId: 'obsolete', type: 'coding-context', report: {items: [], budget: {...budget, requiredBytes: 90000}}});
    });
    fireEvent.click(screen.getByRole('button', {name: 'Review context for this assistant'}));
    const revised = await screen.findByLabelText('Revised request');
    expect(revised).toHaveValue('Explain the whole workspace');
    expect(screen.getByText('6,000 bytes')).toBeVisible();
    fireEvent.change(revised, {target: {value: 'Explain only the README title'} });
    fireEvent.change(screen.getByLabelText('Project file context'), {target: {value: 'none'} });
    fireEvent.click(screen.getByRole('button', {name: 'Review and send to Compact'}));

    await waitFor(() => expect(window.electron.aiCodingAgent.smartMode).toHaveBeenCalledTimes(2));
    const retry = window.electron.aiCodingAgent.smartMode.mock.lastCall[0];
    expect(retry).toMatchObject({assistantId: 'assistant-1', prompt: 'Explain only the README title'});
    expect(retry.context).not.toContain('Explain the whole workspace');
    expect(window.electron.aiCodingAgent.smartMode).toHaveBeenCalledTimes(2);
    expect(virtualFS.setFileContent).not.toHaveBeenCalled();
});

test('workspace repair context overflow exposes recovery actions in its operation summary', async () => {
    const overflow = 'Required coding context and response allowance exceed this assistant’s context limit. Narrow the task or choose a larger context. No request was sent.';
    virtualFS.getLatestContent.mockReturnValue({'/view.ts': 'export const value = 1;', '/package.json': '{"name":"plugin"}'});
    runPluginTests.mockResolvedValue({success: true, skipped: false});
    window.electron.plugin.checkPublishing.mockResolvedValue({valid: false, errors: [
        'MISSING_FEATURE: package.json: Add "aiDesktopSessions" to fdo.compatibility.features.',
    ]});
    window.electron.aiCodingAgent.smartMode.mockImplementation(async ({requestId}) => ({
        success: true, requestId, content: JSON.stringify({status: 'completed', summary: 'Review completed.', limitations: [],
            findings: [{file: '/view.ts', severity: 'error', issue: 'Incorrect value', evidence: 'value = 1', repair: 'Fix value'}]}),
    }));
    const repairToken = {id: 'rose-review', sequence: 3};
    virtualFS.sandboxName = 'rose-workspace';
    window.electron.aiCodingAgent.gatewayTask = jest.fn().mockResolvedValue({success: true, value: null});
    window.electron.aiCodingAgent.planCode.mockResolvedValue({success: false, error: overflow, repairToken});
    render(<TestHarness/>);
    const review = await screen.findByRole('button', {name: 'Review & repair'});
    await waitFor(() => expect(review).toBeEnabled());
    fireEvent.click(review);
    await waitFor(() => expect(window.electron.aiCodingAgent.planCode).toHaveBeenCalled());

    const error = await screen.findByTestId('ai-coding-error');
    expect(error).toHaveTextContent('Workspace Repair Could Not Complete');
    expect(within(error).getByRole('button', {name: 'Review context for this assistant'})).toBeEnabled();
    expect(within(error).getByRole('button', {name: 'Edit and narrow this request'})).toBeInTheDocument();
    const agent = window.electron.aiCodingAgent;
    const investigations = agent.smartMode.mock.calls.length;
    agent.compressContext = jest.fn().mockResolvedValue({success: true, summary: 'Correct the view value.', sourceCharacters: 120});
    fireEvent.click(within(error).getByRole('button', {name: 'Review context for this assistant'}));
    expect(await screen.findByRole('heading', {name: 'Resume repair'})).toBeVisible();
    fireEvent.click(screen.getByRole('button', {name: /Summarize findings/}));
    expect(await screen.findByLabelText('Summary preview')).toHaveValue('Correct the view value.');
    expect(agent.compressContext.mock.calls[0][0].historyContext).toContain('Incorrect value');
    expect(agent.compressContext.mock.calls[0][0].historyContext).not.toContain('export const value');
    expect(agent.planCode).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', {name: 'Use this summary'}));
    fireEvent.click(screen.getByRole('button', {name: /Review and send to/}));
    await waitFor(() => expect(agent.planCode).toHaveBeenCalledTimes(2));
    expect(agent.smartMode).toHaveBeenCalledTimes(investigations);
    const retry = agent.planCode.mock.lastCall[0];
    expect(retry.compactRepairContext).toBe(true);
    expect(retry.repairTask).toEqual({resume: repairToken});
    expect(retry.summarizedReview).toBe(true);
    expect(retry.context).toContain('Correct the view value.');
    expect(retry.prompt).toContain('Incorrect value');
    expect(retry.prompt).not.toContain('value = 1');
    expect(retry.repairPaths).toEqual(agent.planCode.mock.calls[0][0].repairPaths);
    fireEvent.click(await screen.findByRole('button', {name: 'Review context for this assistant'}));
    expect(await screen.findByText(/still exceeds the limit/)).toBeVisible();
    expect(screen.getByLabelText('Summary preview')).toHaveValue('Correct the view value.');
    expect(screen.queryByRole('button', {name: /Summarize findings/})).toBeNull();
    expect(agent.compressContext).toHaveBeenCalledTimes(1);
    expect(virtualFS.setFileContent).not.toHaveBeenCalled();
});

test.each(['preflight', 'overflow'])('restored repair %s keeps the latest checkpoint and ignores a cancelled summary', async mode => {
    const agent = window.electron.aiCodingAgent;
    virtualFS.sandboxName = 'restored-rose';
    virtualFS.getLatestContent.mockReturnValue({'/view.ts': 'export const value = 1;'});
    const task = {id: 'checkpoint', sequence: 1, workspace: virtualFS.sandboxName, request: 'Fix the calculator',
        answers: [], findings: ['Wire the calculator display to the SDK action'], steps: [], revision: 'test',
        pending: ['/view.ts'], repair: {paths: ['/view.ts'], pending: ['/view.ts'], completed: [], questions: [],
            interactionPaths: [], added: [], checks: [], outstanding: ['tests']}};
    agent.gatewayTask = jest.fn(async () => ({success: true, value: {...task}}));
    agent.planCode.mockImplementation(async () => ({success: false, error: 'Context window is full',
        repairToken: {id: task.id, sequence: ++task.sequence}}));
    let finish;
    agent.compressContext = jest.fn(() => new Promise(resolve => { finish = resolve; }));
    render(<TestHarness/>);
    if (mode === 'preflight') {
        fireEvent.click(await screen.findByRole('button', {name: 'Review context'}));
        expect(agent.planCode).not.toHaveBeenCalled();
        expect(screen.queryByText('Optional sources')).toBeNull();
    } else {
        fireEvent.click(await screen.findByRole('button', {name: /^Resume with/}));
        await waitFor(() => expect(agent.gatewayTask.mock.calls.length).toBeGreaterThan(1));
        fireEvent.click(await screen.findByRole('button', {name: 'Review context for this assistant'}));
    }
    fireEvent.click(await screen.findByRole('button', {name: /Summarize findings/}));
    fireEvent.click(screen.getByRole('button', {name: 'Stop summary'}));
    await act(async () => finish({success: true, summary: 'Obsolete summary', sourceCharacters: 40}));
    expect(screen.queryByLabelText('Summary preview')).toBeNull();
    expect(agent.cancelRequest).toHaveBeenCalledWith({requestId: agent.compressContext.mock.calls[0][0].requestId});
    fireEvent.click(screen.getByRole('button', {name: /Review and send to/}));
    const sequence = mode === 'preflight' ? 1 : 2;
    await waitFor(() => expect(agent.planCode).toHaveBeenCalledTimes(sequence));
    expect(agent.planCode.mock.lastCall[0]).toMatchObject({repairTask: {resume: {id: task.id, sequence}},
        compactRepairContext: true, context: ''});
    expect(agent.smartMode).not.toHaveBeenCalled();
    expect(virtualFS.setFileContent).not.toHaveBeenCalled();
});

test('saved conversation thread markers jump to their matching request', async () => {
    virtualFS.sandboxName = 'threaded-workspace';
    localStorage.setItem(historyStorageKey(virtualFS.sandboxName), JSON.stringify([
        {role: 'user', content: 'First request'},
        {role: 'assistant', content: 'First reply'},
        {role: 'user', content: 'Second request'},
    ]));
    render(<TestHarness writeGate={jest.fn()}/>);
    const markers = await screen.findByRole('navigation', {name: 'Conversation threads'});
    const first = within(markers).getByRole('button', {name: 'Jump to thread 1'});
    fireEvent.mouseEnter(first);
    const preview = within(markers).getByRole('group', {name: 'Thread preview'});
    expect(preview).toHaveTextContent('First reply');
    const bookmark = within(preview).getByRole('button', {name: 'Bookmark thread'});
    fireEvent.click(bookmark);
    expect(bookmark).toHaveAttribute('aria-pressed', 'true');
    const stored = () => JSON.parse(localStorage.getItem(historyStorageKey(virtualFS.sandboxName)));
    expect(stored()[0].bookmarked).toBe(true);
    fireEvent.click(bookmark);
    expect(stored()[0].bookmarked).toBeUndefined();
    fireEvent.keyDown(bookmark, {key: 'Escape'});
    expect(first).toHaveFocus();
    expect(preview).not.toBeInTheDocument();
    const secondThread = within(markers).getByRole('button', {name: 'Jump to thread 2'});
    fireEvent.mouseEnter(secondThread);
    expect(markers).toHaveTextContent('No reply saved');
    const target = document.getElementById(secondThread.getAttribute('aria-controls'));
    const scrollIntoView = jest.fn();
    target.scrollIntoView = scrollIntoView;
    fireEvent.click(secondThread);
    expect(target).toHaveTextContent('Second request');
    expect(scrollIntoView).toHaveBeenCalledWith({block: 'start'});
});

test('Live UI handoff focuses the existing composer without changing or submitting its prompt', async () => {
    const {rerender} = render(<TestHarness/>);
    const prompt = await screen.findByLabelText(/Describe what you want to do/i);
    fireEvent.change(prompt, {target: {value: 'Keep my existing request'}});
    prompt.blur();
    rerender(<TestHarness selectionFocusRequest={1}/>);
    await waitFor(() => expect(prompt).toHaveFocus());
    expect(prompt).toHaveValue('Keep my existing request');
    expect(window.electron.aiCodingAgent.smartMode).not.toHaveBeenCalled();
});

test.each([
    ['SCOPED_REPAIR_INVALID_EDITS', '/view.ts: Anchored file repair rejected: expected one complete JSON edits object. No edits were applied.', 'malformed edit for /view.ts'],
    ['SCOPED_REPAIR_INVALID_DECISION', '/view.ts: The assistant could not provide a readable question after retrying. No changes were applied.', 'readable question after retrying'],
])('Review & repair includes confirmed features and offers recovery for %s', async (code, error, message) => {
    virtualFS.getLatestContent.mockReturnValue({'/view.ts': 'export const value = 1;', '/package.json': '{"name":"plugin"}'});
    runPluginTests.mockResolvedValue({success: true, skipped: false});
    const finding = 'MISSING_FEATURE: package.json: Add "aiDesktopSessions" to fdo.compatibility.features.';
    window.electron.plugin.checkPublishing.mockResolvedValue({valid: false, errors: [finding]});
    window.electron.aiCodingAgent.smartMode.mockImplementation(async ({requestId}) => ({
        success: true, requestId, content: JSON.stringify({status: 'completed', summary: 'Review completed.', limitations: [],
            findings: [{file: '/view.ts', severity: 'error', issue: 'Incorrect value', evidence: 'value = 1', repair: 'Fix value'}]}),
    }));
    window.electron.aiCodingAgent.planCode.mockResolvedValue({success: false,
        error, failure: {schemaVersion: '1.0.0', code, path: '/view.ts', workspaceChanged: false}});
    render(<TestHarness/>);
    const button = await screen.findByRole('button', {name: 'Review & repair'});
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await waitFor(() => expect(window.electron.aiCodingAgent.planCode).toHaveBeenCalled());
    const request = window.electron.aiCodingAgent.planCode.mock.lastCall[0];
    expect(request.repairPaths).toEqual(['/view.ts', '/package.json']);
    expect(request.prompt).toContain('aiDesktopSessions');
    await screen.findByRole('button', {name: 'Continue targeted repair'});
    expect(screen.getAllByText(/Recovery point saved in Snapshots/)).toHaveLength(1);
    expect(screen.getByTestId('ai-coding-error')).toHaveTextContent(message);
    expect(within(screen.getByTestId('ai-coding-error')).getByText('Technical details')).toBeInTheDocument();
    expect(screen.getByTestId('ai-coding-error')).toHaveTextContent(code);
    expect(virtualFS.createFile).not.toHaveBeenCalled();
});

test.each([false, true])('workspace review detects unregistered styles with repair=%s even when tests and AI review pass', async repair => {
    virtualFS.getLatestContent.mockReturnValue({
        '/index.ts': 'import {render} from "./view"; export const renderPlugin = render;',
        '/view.ts': 'import css from "./styles.css"; export const render = () => `<div class="panel">Content</div>`;',
        '/styles.css': '.panel {display:grid}',
    });
    runPluginTests.mockResolvedValue({success: true, skipped: false});
    window.electron.aiCodingAgent.smartMode.mockImplementation(async ({requestId}) => {
        const content = JSON.stringify({status: 'completed', summary: 'Tests passed.', findings: [], limitations: []});
        Promise.resolve().then(() => streamHandlers.done?.({requestId, fullContent: content}));
        return {success: true, requestId, content};
    });
    window.electron.aiCodingAgent.planCode.mockResolvedValue({success: false, error: 'Fixture repair provider unavailable'});
    render(<TestHarness/>);
    const button = await screen.findByRole('button', {name: repair ? 'Review & repair' : 'Review workspace'});
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await waitFor(() => expect(window.electron.aiCodingAgent.smartMode).toHaveBeenCalled());
    expect(window.electron.plugin.activate).not.toHaveBeenCalled();
    expect(window.electron.plugin.deactivate).not.toHaveBeenCalled();
    expect(window.electron.plugin.init).not.toHaveBeenCalled();
    expect(window.electron.plugin.render).not.toHaveBeenCalled();
    expect(window.electron.aiCodingAgent.smartMode.mock.lastCall[0].context).toContain('STYLESHEET REVIEW CONTRACT');
    if (repair) {
        await waitFor(() => expect(window.electron.aiCodingAgent.planCode).toHaveBeenCalled());
        const request = window.electron.aiCodingAgent.planCode.mock.lastCall[0];
        expect(request.repairPaths).toEqual(['/index.ts', '/view.ts']);
        expect(request.prompt).toContain('CSS entries are objects');
        await screen.findAllByText(/Fixture repair provider unavailable/);
    } else {
        await waitFor(() => expect(screen.getByTestId('ai-coding-response')).toHaveTextContent('unregistered plugin styles'));
        expect(window.electron.aiCodingAgent.planCode).not.toHaveBeenCalled();
    }
    expect(virtualFS.setFileContent).not.toHaveBeenCalled();
});

let streamHandlers;

test.each([false, true])('workspace progress follows the current file after a provider retry (popover: %s)', async popover => {
    let requestId, finish;
    const activity = jest.fn();
    window.electron.aiCodingAgent.smartMode.mockImplementationOnce(request => {
        requestId = request.requestId;
        return new Promise(resolve => { finish = resolve; });
    });
    render(<TestHarness onActivityChange={popover ? activity : undefined}/>);
    await screen.findByLabelText(/Describe what you want to do/i);
    fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {target: {value: 'Explain this plugin'}});
    fireEvent.click(screen.getByRole('button', {name: /Submit/i}));
    await waitFor(() => expect(requestId).toBeTruthy());
    await act(async () => {
        streamHandlers.delta({requestId, type: 'stage', label: 'Generating file 1 of 12: /types.ts', content: '',
            estimate: {path: '/types.ts', index: 1, total: 12}});
        streamHandlers.delta({requestId, type: 'reset'});
        streamHandlers.delta({requestId, type: 'status', message: 'Retrying the provider.', metadata: {phase: 'provider-retry'}});
    });
    if (popover) expect(activity.mock.lastCall[0].generation).toBeNull();
    else expect(screen.getByTestId('ai-coding-request-progress')).not.toHaveTextContent('Estimating remaining time');
    for (const label of ['Generating file 2 of 12: /render.tsx', 'Repairing file: /render.tsx', 'Splitting oversized module: /render.tsx']) {
        await act(async () => {
            streamHandlers.delta({requestId, type: 'stage', label, content: 'Pending types file',
                ...(label.startsWith('Splitting') ? {} : {estimate: {path: '/render.tsx', index: 2, total: 12}})});
        });
        if (popover) expect(activity.mock.lastCall[0].latestStatus).not.toContain('Waiting for');
        else expect(screen.getByTestId('ai-coding-request-progress')).not.toHaveTextContent('Waiting for the current file response');
        await act(async () => {
            streamHandlers.delta({requestId, type: 'status', message: 'Waiting for the complete response from Cloudflare.', metadata: {phase: 'waiting-for-first-content'}});
        });
        if (popover) {
            expect(activity.mock.lastCall[0].stage).toBe(label);
            expect(activity.mock.lastCall[0].latestStatus).toBe(label.startsWith('Splitting') ? '' : 'Waiting for the current file response.');
            if (!label.startsWith('Splitting')) expect(activity.mock.lastCall[0].generation).toMatchObject({path: '/render.tsx', index: 2, total: 12});
        } else {
            const progress = screen.getByTestId('ai-coding-request-progress');
            expect(progress.querySelector('strong')).toHaveTextContent(label.replace(': /render.tsx', ''));
            if (!label.startsWith('Splitting')) expect(progress).toHaveTextContent('1 of 12 files complete');
            expect(progress).not.toHaveTextContent('Correcting generated code · attempt 2');
        }
        if (label.startsWith('Generating')) {
            await act(async () => streamHandlers.delta({requestId, type: 'status',
                message: 'The model is producing reasoning; no answer text has arrived yet.',
                metadata: {phase: 'reasoning'}}));
            if (popover) expect(activity.mock.lastCall[0].latestStatus).toBe('Reasoning about the current file.');
            else expect(screen.getByTestId('ai-coding-request-progress')).toHaveTextContent('Reasoning about the current file.');
        }
    }
    await act(async () => {
        streamHandlers.delta({requestId, type: 'stage', label: 'Checking generated files', content: ''});
        streamHandlers.delta({requestId, type: 'status', message: 'The model is producing reasoning; no answer text has arrived yet.',
            metadata: {phase: 'reasoning'}});
    });
    if (popover) {
        expect(activity.mock.lastCall[0].stage).toBe('Checking generated files');
        expect(activity.mock.lastCall[0].latestStatus).toBe('');
        expect(activity.mock.lastCall[0].generation).toMatchObject({completed: 1, total: 12});
    } else {
        const progress = screen.getByTestId('ai-coding-request-progress');
        expect(progress).toHaveTextContent('Checking generated files');
        expect(progress).not.toHaveTextContent('no answer text has arrived yet');
        expect(within(progress).getByRole('progressbar')).toHaveAttribute('value', '1');
    }
    if (popover) {
        await act(async () => {
            streamHandlers.delta({requestId, type: 'status', message: 'Opening workspace files.',
                metadata: {phase: 'file-read', paths: ['src/render.tsx']}});
            streamHandlers.delta({requestId, type: 'status', message: 'Opening workspace files.',
                metadata: {phase: 'file-read', paths: ['src/helpers.ts']}});
            streamHandlers.delta({requestId, type: 'status', message: 'Opening skill instructions.',
                metadata: {phase: 'skill-read', paths: ['review/SKILL.md']}});
        });
        const entries = activity.mock.lastCall[0].entries;
        expect(entries.length).toBeGreaterThan(6);
        expect(entries.map(entry => entry.message)).toContain('Generating file 1 of 12: /types.ts');
        expect(entries.slice(-3).map(entry => entry.metadata.paths)).toEqual([
            ['src/render.tsx'], ['src/helpers.ts'], ['review/SKILL.md'],
        ]);
    }
    await act(async () => {
        streamHandlers.error({requestId, error: 'Test finished'});
        finish({success: false, requestId, error: 'Test finished'});
    });
});

test('updates concurrent inline tools by ID and keeps expanded details open', async () => {
    let requestId, finish;
    window.electron.aiCodingAgent.smartMode.mockImplementationOnce(request => {
        requestId = request.requestId;
        return new Promise(resolve => { finish = resolve; });
    });
    render(<TestHarness/>);
    fireEvent.change(await screen.findByLabelText(/Describe what you want to do/i), {target: {value: 'Explain this plugin'}});
    fireEvent.click(screen.getByRole('button', {name: /Submit/i}));
    await waitFor(() => expect(requestId).toBeTruthy());
    const emit = (id, state, output = '') => streamHandlers.delta({requestId, type: 'status', message: 'Tool execution ' + state,
        metadata: {phase: 'tool-execution', operation: {id, state, label: 'npm test', command: 'npm test', output}}});
    await act(async () => {emit('a', 'running'); emit('b', 'running');});
    const rows = [...document.querySelectorAll('[data-fdo-disclosure=activity]')].filter(row => row.firstElementChild?.textContent.includes('Running npm test'));
    expect(rows).toHaveLength(2);
    expect(rows[0].firstElementChild).toBeVisible();
    fireEvent.click(rows[1].firstElementChild);
    await act(async () => emit('b', 'failed', 'One test failed'));
    expect(rows[0].firstElementChild).toHaveTextContent('Running npm test');
    expect(rows[1].firstElementChild).toHaveTextContent('Failed npm test');
    expect(rows[1].firstElementChild).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('One test failed')).toBeVisible();
    await act(async () => finish({success:false, requestId, error:'Test finished'}));
});

test("shows measured streaming progress, preserves whitespace, and resets counts on retry", async () => {
    let requestId;
    let finish;
    const onActivityChange = jest.fn();
    window.electron.aiCodingAgent.smartMode.mockImplementationOnce((request) => {
        requestId = request.requestId;
        return new Promise(resolve => { finish = resolve; });
    });
    render(<TestHarness onActivityChange={onActivityChange} />);
    await waitFor(() => expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled());
    fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {target: {value: "Explain this plugin"}});
    fireEvent.click(screen.getByRole("button", {name: /Submit/i}));
    await waitFor(() => expect(requestId).toBeTruthy());
    const runningPrompt = screen.getByLabelText(/Current request/);
    expect(runningPrompt).toHaveAttribute('readonly');
    expect(runningPrompt).not.toBeDisabled();
    expect(runningPrompt).toHaveValue('Explain this plugin');
    fireEvent.change(runningPrompt, {target: {value: 'Accidental replacement'}});
    expect(runningPrompt).toHaveValue('Explain this plugin');
    await act(async () => {
        streamHandlers.delta({requestId, type: "status", message: "First answer", metadata: {phase: "first-content"}});
        for (const content of ["```js\nconst a =", "\n  ", "42;\n```"])
            streamHandlers.delta({requestId, content});
        streamHandlers.delta({requestId: "stale", content: "discard this"});
    });
    const response = await screen.findByTestId("ai-coding-response");
    expect(response.querySelector("pre").textContent).toBe("```js\nconst a =\n  42;\n```");
    expect(response.querySelector("code")).toBeNull();
    await waitFor(() => expect(onActivityChange.mock.lastCall[0].latestStatus).toContain("25 answer characters received"));
    await act(async () => {
        streamHandlers.delta({requestId, type: "reset"});
        streamHandlers.delta({requestId, content: "New"});
    });
    await waitFor(() => expect(onActivityChange.mock.lastCall[0].latestStatus).toContain("3 answer characters received"));
    await act(async () => {
        streamHandlers.delta({requestId, type: "stage", label: "Generating file 2 of 3: /index.ts", content: "Pending first file"});
        streamHandlers.delta({requestId, type: "status", message: "Waiting for the complete response from Cloudflare. This request returns its answer all at once. (10s elapsed)", metadata: {phase: "waiting-for-first-content"}});
    });
    expect(onActivityChange.mock.lastCall[0].stage).toBe("Generating file 2 of 3: /index.ts");
    expect(onActivityChange.mock.lastCall[0].latestStatus).toBe("Waiting for the current file response.");
    await act(async () => {
        streamHandlers.delta({requestId, type: "status", message: "First answer", metadata: {phase: "first-content"}});
        streamHandlers.delta({requestId, content: "Next"});
    });
    await waitFor(() => {
        expect(onActivityChange.mock.lastCall[0].stage).toBe("Generating file 2 of 3: /index.ts");
        expect(onActivityChange.mock.lastCall[0].latestStatus).toContain("4 answer characters received");
    });
    await act(async () => {
        streamHandlers.error({requestId, error: "Test stream stopped"});
        finish({success: false, requestId, error: "Test stream stopped"});
    });
    expect(screen.getByTestId("ai-coding-response")).toHaveTextContent("Pending first file");
    expect(screen.getByTestId("ai-coding-response")).toHaveTextContent("Next");
    expect(virtualFS.createFile).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/Describe what you want to do/i)).not.toHaveAttribute('readonly');
});

test.each([undefined, "another-snapshot"])("keeps historical replies browseable without apply controls for snapshot %s", async (snapshot) => {
    virtualFS.sandboxName = "old-history";
    localStorage.setItem("fdo:plugin-ai-history:v1:old-history", JSON.stringify([
        {role: "assistant", content: "Historical plugin changes", ...(snapshot ? {snapshot} : {})},
    ]));
    render(<TestHarness />);
    await waitFor(() => expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled());
    expect(screen.getByTestId("ai-conversation-history").textContent).toContain("Historical plugin changes");
    expect(screen.queryByTestId("ai-coding-response")).toBeNull();
    expect(screen.queryByRole("button", {name: /Apply proposed changes/i})).toBeNull();
});

test.each([false, true])("snapshot restore blocks a delayed edit, including switch-back=%s", async (switchBack) => {
    virtualFS.sandboxName = "snapshot-chat";
    let onSwitch;
    virtualFS.notifications = {subscribe: jest.fn((event, handler) => { if (event === 'snapshotSwitched') onSwitch = handler; return () => {}; })};
    let finish;
    const pending = new Promise(resolve => { finish = resolve; });
    const reply = async ({requestId}) => {
        await pending;
        const content = '```typescript\n// SOLUTION READY TO APPLY\nexport const name = "Stale edit";\n```';
        streamHandlers.done?.({requestId, fullContent: content});
        return {success: true, requestId, content};
    };
    window.electron.aiCodingAgent.generateCode.mockImplementation(reply);
    const model = {getLanguageId: () => "typescript", getValue: () => 'export const name = "Original";',
        getValueInRange: () => "", pushEditOperations: jest.fn()};
    render(<TestHarness codeEditor={{getSelection: () => null, getModel: () => model}} />);
    await waitFor(() => expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled());
    fireEvent.change(screen.getByLabelText(/Action/i, {selector: "select"}), {target: {value: "generate"}});
    fireEvent.change(document.querySelector("#prompt-input"), {target: {value: "Update the name in /index.ts to Stale edit"}});
    fireEvent.click(screen.getByRole("button", {name: /Submit/i}));
    await waitFor(() => expect(window.electron.aiCodingAgent.generateCode).toHaveBeenCalled());
    await act(async () => {
        virtualFS.fs.snapshotSwitchRevision = 1;
        onSwitch({from: "original", to: "restored"});
        if (switchBack) {
            virtualFS.fs.snapshotSwitchRevision = 2;
            onSwitch({from: "restored", to: "original"});
        }
        finish();
    });
    await waitFor(() => expect(screen.queryByRole("button", {name: /Stop/i})).toBeNull());
    expect(model.pushEditOperations).not.toHaveBeenCalled();
    expect(virtualFS.createFile).not.toHaveBeenCalled();
    expect(virtualFS.fs.create).not.toHaveBeenCalled();
    const history = JSON.parse(localStorage.getItem("fdo:plugin-ai-history:v1:snapshot-chat"));
    expect(history.filter(message => message.role === "snapshot")).toHaveLength(switchBack ? 2 : 1);
    expect(history.some(message => message.role === "assistant")).toBe(false);
});

test('Live UI apply records current-source context and blocks a delayed AI edit', async () => {
    virtualFS.sandboxName = 'visual-edit-chat';
    const listeners = {};
    virtualFS.notifications = {subscribe: jest.fn((event, handler) => {listeners[event] = handler; return () => {};})};
    let finish;
    const pending = new Promise(resolve => {finish = resolve;});
    window.electron.aiCodingAgent.generateCode.mockImplementation(async ({requestId}) => {
        await pending;
        const content = '```typescript\n// SOLUTION READY TO APPLY\nexport const value = "Outdated AI edit";\n```';
        streamHandlers.done?.({requestId, fullContent: content});
        return {success: true, requestId, content};
    });
    const model = {getLanguageId: () => 'typescript', getValue: () => 'export const value = "Current";', getValueInRange: () => '', pushEditOperations: jest.fn()};
    render(<TestHarness codeEditor={{getSelection: () => null, getModel: () => model}}/>);
    await waitFor(() => expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled());
    fireEvent.change(screen.getByLabelText(/Action/i, {selector: 'select'}), {target: {value: 'generate'}});
    fireEvent.change(document.querySelector('#prompt-input'), {target: {value: 'Update the value in /index.ts'}});
    fireEvent.click(screen.getByRole('button', {name: /Submit/i}));
    await waitFor(() => expect(window.electron.aiCodingAgent.generateCode).toHaveBeenCalled());
    await act(async () => {
        virtualFS.fs.snapshotSwitchRevision = 1;
        listeners.liveUiApplied({historySaved: false, message: {role: 'snapshot', snapshot: 'visual-snapshot', content: 'Live UI applied a text edit. Use current workspace files.'}});
        finish();
    });
    await waitFor(() => expect(screen.queryByRole('button', {name: /Stop/i})).toBeNull());
    expect(model.pushEditOperations).not.toHaveBeenCalled();
    expect(window.electron.aiCodingAgent.cancelRequest).toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem('fdo:plugin-ai-history:v1:visual-edit-chat')).some(message => message.content.includes('Live UI applied'))).toBe(true);
});

test("restores plugin conversation and includes it in a follow-up, then clears it", async () => {
    virtualFS.sandboxName = "history-plugin";
    const codeEditor = {getSelection: () => null, getModel: () => ({
        getValue: () => "export const name = 'Quasar Quill';", getLanguageId: () => "typescript",
        getValueInRange: () => "",
    })};
    window.electron.aiCodingAgent.smartMode.mockImplementation(async ({requestId}) => {
        const content = "We chose Quasar Quill for the display name.";
        streamHandlers.done?.({requestId, fullContent: content});
        return {success: true, requestId, content};
    });
    const first = render(<TestHarness codeEditor={codeEditor} />);
    await waitFor(() => expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled());
    fireEvent.change(screen.getByLabelText("Changes"), {target: {value: "review"}});
    fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {target: {value: "Explain the display name Quasar Quill. Do not modify code."}});
    fireEvent.click(screen.getByRole("button", {name: /Submit/i}));
    await waitFor(() => expect(JSON.parse(localStorage.getItem("fdo:plugin-ai-history:v1:history-plugin"))).toHaveLength(2));
    first.unmount();
    render(<TestHarness codeEditor={codeEditor} />);
    await waitFor(() => expect(screen.getByTestId("ai-coding-response").textContent).toContain("We chose Quasar Quill"));
    fireEvent.change(screen.getByLabelText("Changes"), {target: {value: "review"}});
    fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {target: {value: "What name did we choose earlier? Do not modify code."}});
    fireEvent.click(screen.getByRole("button", {name: /Submit/i}));
    await waitFor(() => expect(window.electron.aiCodingAgent.smartMode).toHaveBeenCalledTimes(2));
    expect(JSON.stringify(window.electron.aiCodingAgent.smartMode.mock.calls[1][0])).toContain("Previous conversation in this plugin workspace");
    expect(JSON.stringify(window.electron.aiCodingAgent.smartMode.mock.calls[1][0])).toContain("We chose Quasar Quill");
    await waitFor(() => expect(screen.queryByRole("button", {name: /Stop/i})).toBeNull());
    fireEvent.click(screen.getByRole("button", {name: "Reset workspace conversation"}));
    expect(screen.getByText(/removes the saved AI conversation for the current plugin workspace/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", {name: "Reset conversation"}));
    expect(JSON.parse(localStorage.getItem("fdo:plugin-ai-history:v1:history-plugin"))).toEqual([]);
});

test.each(["raw", "solution"])("applies the recorded live FILE-comment response to its named files (%s)", async (format) => {
    const recorded = require("node:fs").readFileSync(require("node:path").join(__dirname, "../../fixtures/ai/rename-file-comments.txt"), "utf8");
    const content = format === "solution" ? `\`\`\`typescript\n// SOLUTION READY TO APPLY\n${recorded}\n\`\`\`` : recorded;
    const {BLANK_TEMPLATE_MAIN, BLANK_TEMPLATE_RENDER} = require("../../../src/components/editor/utils/virtualTemplates");
    const model = {
        getLanguageId: () => "typescript",
        getValue: () => BLANK_TEMPLATE_RENDER("Aurora Anvil"),
        getValueInRange: () => "",
        pushEditOperations: jest.fn(),
    };
    virtualFS.getFileName.mockReturnValue("/render.tsx");
    virtualFS.getLatestContent.mockReturnValue({
        "/index.ts": BLANK_TEMPLATE_MAIN("Aurora Anvil"),
        "/render.tsx": model.getValue(),
    });
    const reply = async ({requestId}) => {
        streamHandlers.done?.({requestId, fullContent: content});
        return {success: true, requestId, content};
    };
    window.electron.aiCodingAgent.smartMode.mockImplementation(reply);
    window.electron.aiCodingAgent.generateCode.mockImplementation(reply);
    window.electron.aiCodingAgent.planCode.mockImplementation(reply);
    render(<TestHarness codeEditor={{getModel: () => model, getSelection: () => null}} />);
    await waitFor(() => expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled());
    fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {target: {value:
        "Please rename this plugin to Quasar Quill. Update the plugin metadata name in /index.ts and make /render.tsx show the same visible heading. Apply the changes in the current plugin workspace only. If you change multiple files, return executable workspace file sections."}});
    fireEvent.click(screen.getByRole("button", {name: /Submit/i}));
    await waitFor(() => expect(virtualFS.createFile).toHaveBeenCalledWith("/index.ts", expect.anything(), undefined));
    const updates = Object.fromEntries(virtualFS.createFile.mock.calls.map(([path, fileModel]) => [path, fileModel.getValue()]));
    expect(updates["/index.ts"]).toContain('name: "Quasar Quill"');
    expect(updates["/render.tsx"]).toContain('`Quasar Quill`');
    expect(updates["/render.tsx"]).not.toContain("class MyPlugin");
    expect(model.pushEditOperations).not.toHaveBeenCalled();
    expect(await screen.findByText("Applied as snapshot snapshot-1")).toBeTruthy();
});

beforeEach(() => {
    virtualFS.sandboxName = "";
    virtualFS.fs.snapshotSwitchRevision = 0;
    delete virtualFS.notifications;
    delete window.__requestSnapshotSwitch;
    delete window.__openSnapshotsPanel;
    localStorage.clear();
    jest.clearAllMocks();
    window.location.hash = "";
    mockAppToasterShow.mockReset();
    streamHandlers = {
        delta: null,
        done: null,
        error: null,
        cancelled: null,
    };

    window.electron.settings.ai = {
        getAssistants: jest.fn().mockResolvedValue([
            {
                id: "assistant-1",
                name: "Codex",
                provider: "codex-cli",
                model: "gpt-5.4-mini",
                purpose: "coding",
                default: true,
            },
        ]),
    };

    virtualFS.listModels = jest.fn(() => []);
    virtualFS.getLatestContent = jest.fn(() => ({}));
    virtualFS.getFileName = jest.fn(() => "/index.ts");
    virtualFS.setFileContent = jest.fn();
    virtualFS.createFile = jest.fn();
    virtualFS.createFolder = jest.fn();
    virtualFS.fs.version = jest.fn(() => ({ version: "" }));
    virtualFS.fs.create = jest.fn(() => ({ version: "snapshot-1" }));
    virtualFS.tabs.get = jest.fn(() => []);
    virtualFS.build.getHistory = jest.fn(() => []);
    runPluginTests.mockReset();

    window.electron.system.getFdoSdkKnowledge = jest.fn().mockResolvedValue({ success: true, results: [] });
    window.electron.system.getExternalReferenceKnowledge = jest.fn().mockResolvedValue({ success: true, results: [] });
    window.electron.plugin = {
        ...(window.electron.plugin || {}),
        checkPublishing: jest.fn().mockResolvedValue({valid: true, errors: []}),
        typecheck: jest.fn().mockResolvedValue({success: true}),
        build: jest.fn().mockResolvedValue({success: true}),
        runTests: jest.fn().mockResolvedValue({success: true, skipped: false}),
        getAll: jest.fn().mockResolvedValue({
            plugins: [
                { id: "demo", metadata: { name: "Demo Plugin" } },
            ],
        }),
        getRuntimeStatus: jest.fn().mockResolvedValue({
            success: true,
            statuses: [{ id: "demo", loading: false, loaded: true, ready: true, inited: true }],
        }),
        activate: jest.fn().mockResolvedValue({ success: true }),
        deactivate: jest.fn().mockResolvedValue({ success: true }),
        init: jest.fn().mockResolvedValue({ success: true }),
        render: jest.fn().mockResolvedValue({ success: true }),
        getLogTail: jest.fn().mockResolvedValue({ success: false, combined: "" }),
        getLogTrace: jest.fn().mockResolvedValue({ success: false, combined: "" }),
    };

    window.electron.aiCodingAgent = {
        setActivity: jest.fn(),
        routeJudge: jest.fn().mockResolvedValue({
            success: true,
            judge: {
                available: false,
                route: "smart",
                confidence: 0,
                reasons: ["test-default"],
            },
        }),
        on: {
            streamDelta: jest.fn((handler) => { streamHandlers.delta = handler; }),
            streamDone: jest.fn((handler) => { streamHandlers.done = handler; }),
            streamError: jest.fn((handler) => { streamHandlers.error = handler; }),
            streamCancelled: jest.fn((handler) => { streamHandlers.cancelled = handler; }),
        },
        off: {
            streamDelta: jest.fn(),
            streamDone: jest.fn(),
            streamError: jest.fn(),
            streamCancelled: jest.fn(),
        },
        smartMode: jest.fn(),
        generateCode: jest.fn(),
        editCode: jest.fn(),
        explainCode: jest.fn(),
        fixCode: jest.fn(async ({ requestId }) => {
            const patchResponse = [
                "```patch",
                "File: /index.ts",
                "<<<<<<< SEARCH",
                "const brokenValue = oldThing();",
                "=======",
                "const brokenValue = safeThing();",
                ">>>>>>> REPLACE",
                "```",
            ].join("\n");

            Promise.resolve().then(() => {
                streamHandlers.done?.({
                    requestId,
                    fullContent: patchResponse,
                });
            });

            return {
                success: true,
                requestId,
                content: patchResponse,
            };
        }),
        planCode: jest.fn(),
        cancelRequest: jest.fn().mockResolvedValue({ success: true, cancelled: true }),
    };

    runPluginTests.mockResolvedValue({
        success: false,
        skipped: false,
        error: "Plugin tests failed with exit code 1.",
        output: "ReferenceError in /tests/unit/plugin.test.ts: describe is not defined",
    });
});

describe("AiCodingAgentPanel auto-apply patch flow", () => {
    test.each([
        ['codex-cli', undefined, 'Text only in FDO', true],
        ['openrouter', {provider: 'openrouter', model: 'image-model', imageSupport: 'supported', source: 'provider-metadata'}, 'Images supported', false],
        ['openrouter', {provider: 'openrouter', model: 'image-model', imageSupport: 'unsupported', source: 'provider-metadata'}, 'Text only', true],
    ])('shows screenshot support and gates upload for %s (%s)', async (provider, inputCapabilities, label, disabled) => {
        window.electron.settings.ai.getAssistants.mockResolvedValueOnce([
            {id: 'assistant-1', name: 'Selected', provider, model: 'image-model', purpose: 'coding', default: true, inputCapabilities},
        ]);
        render(<TestHarness />);
        await screen.findByLabelText('AI Assistant');
        fireEvent.change(screen.getByLabelText('Action'), {target: {value: 'plan'}});
        expect(screen.getByText(`Screenshots: ${label}`)).toBeTruthy();
        expect(screen.getByRole('button', {name: 'Upload Image'}).disabled).toBe(disabled);
    });

    test('reloads assistants without losing the selected assistant or prompt draft', async () => {
        const assistants = [
            {id: 'a', name: 'First', provider: 'openai', purpose: 'coding', default: true},
            {id: 'b', name: 'Second', provider: 'openai', purpose: 'coding'},
        ];
        window.electron.settings.ai.getAssistants.mockResolvedValueOnce(assistants)
            .mockResolvedValueOnce([assistants[0], {...assistants[1], name: 'Updated second'}]);
        render(<TestHarness />);
        const select = await screen.findByLabelText('AI Assistant');
        fireEvent.change(select, {target: {value: 'b'}});
        const prompt = screen.getByLabelText(/Describe what you want to do/i);
        fireEvent.change(prompt, {target: {value: 'Keep this draft'}});
        fireEvent.click(screen.getByRole('button', {name: 'Reload AI assistants'}));
        await screen.findByRole('option', {name: /Updated second/});
        expect(select.value).toBe('b');
        expect(prompt.value).toBe('Keep this draft');
        expect(window.electron.settings.ai.getAssistants).toHaveBeenCalledTimes(2);
    });

    test('distinguishes a failed lookup from first setup and retries', async () => {
        window.electron.settings.ai.getAssistants.mockRejectedValueOnce(new Error('Unavailable'));
        render(<TestHarness />);
        expect(await screen.findByText(/Could not reload AI assistants/)).toBeVisible();
        expect(screen.queryByText('Set up the AI Coding Assistant')).toBeNull();
        fireEvent.click(screen.getByRole('button', {name: 'Reload AI assistants'}));
        expect(await screen.findByLabelText('AI Assistant')).toBeVisible();
    });

    test('offers assistant reload when none were configured at window opening', async () => {
        window.electron.settings.ai.getAssistants.mockResolvedValueOnce([]);
        render(<TestHarness />);
        const reload = await screen.findByRole('button', {name: 'Reload AI assistants'});
        fireEvent.click(reload);
        const select = await screen.findByLabelText('AI Assistant');
        expect(select.value).toBe('assistant-1');
    });

    test('keeps the existing assistant usable when reloading fails', async () => {
        window.electron.settings.ai.getAssistants.mockResolvedValueOnce([
            {id: 'assistant-1', name: 'Existing', provider: 'codex-cli', purpose: 'coding', default: true},
        ]).mockRejectedValueOnce(new Error('Unavailable'));
        render(<TestHarness />);
        const select = await screen.findByLabelText('AI Assistant');
        fireEvent.click(screen.getByRole('button', {name: 'Reload AI assistants'}));
        await screen.findByText('Could not reload AI assistants. Try again or check Settings.');
        expect(select.value).toBe('assistant-1');
    });

    test.each(['apply', 'review'])('conversational feature follow-ups work in %s mode without stale failure routing', async mode => {
        virtualFS.getLatestContent.mockReturnValue({
            '/index.ts': 'export const plugin = true;',
            '/render.ts': 'export const render = () => "Top level keys";',
        });
        virtualFS.build.getHistory.mockReturnValue([{error: true, message: '/index.ts: previous build error'}]);
        const content = '### File: /render.ts\n```typescript\nexport const render = () => "<button>Show nested values</button>";\n```';
        window.electron.aiCodingAgent.planCode.mockImplementation(async ({requestId}) => {
            streamHandlers.done?.({requestId, fullContent: content});
            return {success: true, requestId, content};
        });
        render(<TestHarness />);
        await waitFor(() => expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled());
        fireEvent.change(screen.getByLabelText('Changes'), {target: {value: mode}});
        fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {target: {value:
            'wow cool, I like that plugin and I see that it shows top level keys.. and can you please add a button to show values of those keys including nested?'}});
        fireEvent.click(screen.getByRole('button', {name: /Submit/i}));
        await waitFor(() => expect(window.electron.aiCodingAgent.planCode).toHaveBeenCalledTimes(1));
        expect(window.electron.aiCodingAgent.fixCode).not.toHaveBeenCalled();
        if (mode === 'review') {
            expect(virtualFS.createFile).not.toHaveBeenCalled();
            const apply = await screen.findByRole('button', {name: 'Apply proposed changes'});
            await waitFor(() => expect(apply).not.toBeDisabled());
            fireEvent.click(apply);
        }
        await waitFor(() => expect(virtualFS.createFile).toHaveBeenCalledWith('/render.ts', expect.anything(), undefined));
        const renderModel = virtualFS.createFile.mock.calls.find(([path]) => path === '/render.ts')[1];
        expect(renderModel.getValue()).toContain('Show nested values');
    });

    test('current proposal evidence stays attached to the checked request across a follow-up', async () => {
        virtualFS.sandboxName = 'checked-request';
        virtualFS.getLatestContent.mockReturnValue({'/costs.ts': 'export const cost = 1;'});
        const respond = content => async ({requestId}) => {
            streamHandlers.done?.({requestId, fullContent: content});
            return {success: true, requestId, content};
        };
        window.electron.aiCodingAgent.planCode.mockImplementation(respond('### File: /costs.ts\n```typescript\nexport const cost = 0;\n```'));
        window.electron.aiCodingAgent.explainCode.mockImplementation(respond('Free services have a zero cost.'));
        const writeGate = (id, run) => run();
        const onActivityChange = jest.fn();
        const panel = section => <TestHarness writeGate={writeGate} taskSection={section} onActivityChange={onActivityChange}/>;
        const {rerender} = render(panel('Conversation'));
        await screen.findByRole('button', {name: 'Submit'});
        const submit = (action, value) => {
            fireEvent.change(screen.getByRole('combobox', {name: 'Action'}), {target: {value: action}});
            fireEvent.change(document.getElementById('prompt-input'), {target: {value}});
            fireEvent.click(screen.getByRole('button', {name: 'Submit'}));
        };
        fireEvent.change(screen.getByRole('combobox', {name: 'Changes'}), {target: {value: 'review'}});
        submit('plan', 'Set cost to zero in /costs.ts.');
        expect(await screen.findByRole('button', {name: 'Review 1 file'})).toBeVisible();
        expect(screen.getByTestId('ai-coding-response')).not.toHaveTextContent('export const');
        expect(screen.queryByText('Apply proposed changes')).toBeNull();
        rerender(panel('Review'));
        fireEvent.click(screen.getByRole('button', {name: 'Check proposal'}));
        await screen.findByText(/Local checks finished/);
        expect(screen.getByTestId('workspace-verification-report')).toHaveTextContent('Candidate build and installed SDK checks: passed');
        rerender(panel('Conversation'));
        expect(screen.getByRole('button', {name: /check[s]? passed/})).toBeVisible();
        submit('explain', 'What does a zero cost mean?');
        expect(await screen.findByText('Free services have a zero cost.')).toBeVisible();
        expect(screen.queryByRole('button', {name: /check[s]? passed/})).toBeNull();
        expect(onActivityChange.mock.lastCall[0].verification).toBeUndefined();
        rerender(panel('Checks'));
        expect(screen.getByText('No checks yet')).toBeVisible();
        fireEvent.click(screen.getByText('Earlier attempts (1)'));
        fireEvent.click(screen.getByText('Run 1 · Attempt 1 · Historical'));
        expect(screen.getByLabelText('Verification attempt 1')).toBeVisible();
    });

    test.each(['keyboard', 'click', 'dismiss', 'typing'])('a suggested message is only an editable draft (%s)', async mode => {
        virtualFS.sandboxName = 'local-suggestion';
        localStorage.setItem('fdo:plugin-ai-history:v1:local-suggestion', JSON.stringify([
            {role: 'user', content: 'Explain the tests.'},
            {role: 'assistant', content: 'These tests cover ordinary input.'},
        ]));
        const writeGate = jest.fn();
        render(<TestHarness writeGate={writeGate} taskSection="Conversation"/>);
        const insert = await screen.findByRole('button', {name: 'Insert suggested message'});
        const prompt = document.getElementById('prompt-input');
        expect(prompt).toHaveValue('');
        expect(prompt.placeholder).toMatch(/edge cases/);
        const suggestion = prompt.placeholder;
        expect(fireEvent.keyDown(prompt, {key:'Tab'})).toBe(true);
        fireEvent.keyDown(prompt, {key:'ArrowRight', ctrlKey:true});
        fireEvent.keyDown(prompt, {key:'ArrowRight', isComposing:true});
        fireEvent.keyDown(prompt, {key:'Enter'});
        expect(prompt).toHaveValue('');
        if (mode === 'keyboard') fireEvent.keyDown(prompt, {key:'ArrowRight'});
        if (mode === 'click') fireEvent.click(insert);
        if (mode === 'dismiss') fireEvent.keyDown(prompt, {key:'Escape'});
        if (mode === 'typing') fireEvent.change(prompt, {target:{value:'My own draft'}});
        expect(prompt).toHaveValue(mode === 'dismiss' ? '' : mode === 'typing' ? 'My own draft' : suggestion);
        expect(insert).not.toBeInTheDocument();
        expect(writeGate).not.toHaveBeenCalled();
        expect(window.electron.aiCodingAgent.explainCode).not.toHaveBeenCalled();
    });

    test('an unfinished restored request explains recovery and requires review without resubmitting', async () => {
        virtualFS.sandboxName = 'unfinished-work';
        virtualFS.fs.version.mockReturnValue({version: 'start'});
        localStorage.setItem('fdo:plugin-ai-history:v1:unfinished-work', JSON.stringify([
            {role: 'user', content: 'Include free services', snapshot: 'start'},
            {role: 'assistant', content: 'Approve this repair?', taskOnly: true, snapshot: 'start'},
        ]));
        const onActivityChange = jest.fn();
        const writeGate = jest.fn();
        const panel = section => <TestHarness writeGate={writeGate} taskSection={section} onActivityChange={onActivityChange}/>;
        const {rerender} = render(panel('Conversation'));
        expect(await screen.findByText(/No reply was saved/)).toBeVisible();
        expect(onActivityChange.mock.lastCall[0]).toMatchObject({
            unfinished: true, stage: 'Unfinished', isLoading: false, needsReview: false, hasDraft: false,
        });
        expect(document.getElementById('prompt-input')).toHaveValue('');
        expect(screen.getByRole('combobox', {name: 'Changes'})).toHaveValue('review');
        rerender(panel('Agent execution'));
        expect(screen.getByRole('heading', {name: 'Unfinished'})).toBeVisible();
        expect(screen.queryByText('Run complete')).toBeNull();
        rerender(panel('Conversation'));
        fireEvent.change(document.getElementById('prompt-input'), {target: {value: 'Follow up'}});
        expect(onActivityChange.mock.lastCall[0]).toMatchObject({unfinished: true, hasDraft: true});
        fireEvent.change(document.getElementById('prompt-input'), {target: {value: ''}});
        expect(onActivityChange.mock.lastCall[0].unfinished).toBe(true);
        expect(window.electron.aiCodingAgent.smartMode).not.toHaveBeenCalled();
        expect(writeGate).not.toHaveBeenCalled();
    });

    test('saved file responses stay historical and cannot turn into a live proposal', async () => {
        virtualFS.sandboxName = 'restored-work';
        virtualFS.fs.version.mockReturnValue({version: 'applied'});
        localStorage.setItem('fdo:plugin-ai-history:v1:restored-work', JSON.stringify([
            {role: 'user', content: 'Include free services', snapshot: 'start'},
            {role: 'assistant', content: '// FILE: /costs.ts\nexport const cost = 0;', snapshot: 'start', appliedSnapshot: 'applied'},
        ]));
        const onActivityChange = jest.fn();
        const writeGate = jest.fn();
        const {rerender} = render(<TestHarness writeGate={writeGate} onActivityChange={onActivityChange} taskSection="Conversation"/>);
        expect(await screen.findByText('Saved workspace response')).toBeVisible();
        expect(onActivityChange.mock.lastCall[0].needsReview).toBe(false);
        expect(screen.queryByRole('button', {name: 'Apply proposed changes'})).toBeNull();
        rerender(<TestHarness writeGate={writeGate} onActivityChange={onActivityChange} taskSection="Agent execution"/>);
        expect(screen.getByRole('heading', {name: 'Changes applied'})).toBeVisible();
        expect(screen.queryByText('Set up this task')).toBeNull();
        expect(writeGate).not.toHaveBeenCalled();
    });

    test("restores the snapshot linked from a saved conversation entry", async () => {
        virtualFS.sandboxName = "linked-snapshot";
        const requestSnapshotSwitch = jest.fn();
        window.__requestSnapshotSwitch = requestSnapshotSwitch;
        localStorage.setItem("fdo:plugin-ai-history:v1:linked-snapshot", JSON.stringify([
            {
                role: "user",
                content: "Create a functional Web Tools Workbench plugin.",
                snapshot: "zygomorphic-turquoise",
            },
        ]));

        render(<TestHarness />);

        await waitFor(() => expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled());
        fireEvent.click(screen.getByRole("button", {name: "Snapshot: zygomorphic-turquoise"}));

        expect(requestSnapshotSwitch).toHaveBeenCalledWith("zygomorphic-turquoise");
    });

    test.each(["apply", "review"])("%s mode applies the selected-code fix only after authorization", async (mode) => {
        const selection = {
            startLineNumber: 2,
            startColumn: 1,
            endLineNumber: 2,
            endColumn: 31,
        };
        const fullRange = {
            startLineNumber: 1,
            startColumn: 1,
            endLineNumber: 3,
            endColumn: 1,
        };

        const initialSource = [
            "function keepThis() {}",
            "const brokenValue = oldThing();",
            "console.log(brokenValue);",
        ].join("\n");

        const selectedCode = "const brokenValue = oldThing();";
        let currentValue = initialSource;

        const model = {
            getLanguageId: jest.fn(() => "typescript"),
            getValue: jest.fn(() => currentValue),
            getValueInRange: jest.fn((range) => {
                if (range === selection) return selectedCode;
                return currentValue;
            }),
            getFullModelRange: jest.fn(() => fullRange),
            pushEditOperations: jest.fn((_, edits) => {
                const [edit] = edits;
                if (edit.range === selection) {
                    currentValue = currentValue.replace(selectedCode, edit.text);
                } else if (edit.range === fullRange) {
                    currentValue = edit.text;
                }
            }),
        };

        const codeEditor = {
            getSelection: jest.fn(() => selection),
            getModel: jest.fn(() => model),
            focus: jest.fn(),
        };

        render(<TestHarness codeEditor={codeEditor} />);

        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        virtualFS.fs.create.mockClear();
        fireEvent.change(screen.getByLabelText("Changes"), {target: {value: mode}});
        fireEvent.change(screen.getByLabelText(/Action/i), { target: { value: "fix" } });
        fireEvent.change(screen.getByLabelText(/Describe the error/i), {
            target: { value: "please fix current problems in code" },
        });
        fireEvent.click(screen.getByRole("button", { name: /Submit/i }));

        await waitFor(() => {
            expect(window.electron.aiCodingAgent.fixCode).toHaveBeenCalled();
        });

        if (mode === "review") {
            await screen.findByRole("button", {name: "Apply proposed changes"});
            expect(currentValue).toBe(initialSource);
            expect(model.pushEditOperations).not.toHaveBeenCalled();
            expect(virtualFS.fs.create).not.toHaveBeenCalled();
            return;
        }

        await waitFor(() => {
            expect(currentValue).toContain("const brokenValue = safeThing();");
        });

        expect(currentValue).toContain("function keepThis() {}");
        expect(currentValue).toContain("console.log(brokenValue);");
        expect(currentValue).not.toContain("const brokenValue = oldThing();");
        expect(model.pushEditOperations).toHaveBeenCalled();
        expect(codeEditor.focus).toHaveBeenCalled();
        expect(virtualFS.fs.create).toHaveBeenCalledTimes(2);
        expect(virtualFS.fs.create.mock.calls[1][0]).toBe("snapshot-1");
        expect(await screen.findByText(/Applied the generated single-file change/i)).toBeTruthy();
        expect(screen.getByText(/Saved a restore point and persisted this result as the current workspace state/i)).toBeTruthy();
    });

    test("Smart Mode diagnoses when no failing workspace target is identified", async () => {
        const model = {
            getLanguageId: jest.fn(() => "typescript"),
            getValue: jest.fn(() => "export default class Plugin {}"),
            getValueInRange: jest.fn(() => ""),
            getFullModelRange: jest.fn(() => ({
                startLineNumber: 1,
                startColumn: 1,
                endLineNumber: 1,
                endColumn: 31,
            })),
        };
        const codeEditor = {
            getSelection: jest.fn(() => ({
                startLineNumber: 1,
                startColumn: 1,
                endLineNumber: 1,
                endColumn: 1,
            })),
            getModel: jest.fn(() => model),
            focus: jest.fn(),
        };

        virtualFS.getLatestContent.mockReturnValue({
            "/index.ts": "export default class Plugin {}",
        });
        virtualFS.build.getHistory.mockImplementation((_, kind) => {
            if (kind === "test") {
                return [{
                    error: true,
                    message: "/Users/alexvwan/dev/fdo/tests/unit/ai-coding-agent-plan-prompt.test.js:3: ReferenceError: describe is not defined",
                    ts: 1710000001000,
                }];
            }
            return [];
        });

        window.electron.aiCodingAgent.smartMode.mockImplementation(async ({ requestId }) => {
            const content = "Diagnostic response";
            Promise.resolve().then(() => {
                streamHandlers.done?.({ requestId, fullContent: content });
            });
            return { success: true, requestId, content };
        });

        render(<TestHarness codeEditor={codeEditor} />);

        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        fireEvent.change(screen.getByLabelText(/Action/i), { target: { value: "smart" } });
        fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {
            target: { value: "I need you to run tests and fix them.. I also see blank screen when open plugin's page" },
        });
        fireEvent.click(screen.getByRole("button", { name: /Submit/i }));

        await waitFor(() => {
            expect(window.electron.aiCodingAgent.smartMode).toHaveBeenCalled();
        });

        expect(window.electron.aiCodingAgent.fixCode).not.toHaveBeenCalled();
        expect(await screen.findByText("Diagnostic response")).toBeTruthy();
    });

    test("diagnostic smart fallback does not auto-apply into the current file even when auto-apply is enabled", async () => {
        let currentValue = "export default class Plugin {}";
        const model = {
            getLanguageId: jest.fn(() => "typescript"),
            getValue: jest.fn(() => currentValue),
            getValueInRange: jest.fn(() => ""),
            getFullModelRange: jest.fn(() => ({
                startLineNumber: 1,
                startColumn: 1,
                endLineNumber: 1,
                endColumn: 31,
            })),
            pushEditOperations: jest.fn((_, edits) => {
                const [edit] = edits;
                currentValue = edit.text;
            }),
        };
        const codeEditor = {
            getSelection: jest.fn(() => ({
                startLineNumber: 1,
                startColumn: 1,
                endLineNumber: 1,
                endColumn: 1,
            })),
            getModel: jest.fn(() => model),
            focus: jest.fn(),
        };

        virtualFS.getLatestContent.mockReturnValue({
            "/index.ts": currentValue,
        });
        virtualFS.build.getHistory.mockImplementation((_, kind) => {
            if (kind === "test") {
                return [{
                    error: true,
                    message: "/Users/alexvwan/dev/fdo/tests/unit/ai-coding-agent-plan-prompt.test.js:3: ReferenceError: describe is not defined",
                    ts: 1710000001000,
                }];
            }
            return [];
        });

        window.electron.aiCodingAgent.smartMode.mockImplementation(async ({ requestId }) => {
            const content = "```ts\nexport default class Replaced {}\n```";
            Promise.resolve().then(() => {
                streamHandlers.done?.({ requestId, fullContent: content });
            });
            return { success: true, requestId, content };
        });

        render(<TestHarness codeEditor={codeEditor} />);

        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        fireEvent.change(await screen.findByLabelText("Changes"), {target: {value: "apply"}});
        fireEvent.change(screen.getByLabelText(/Action/i), { target: { value: "smart" } });
        fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {
            target: { value: "I need you to run tests and fix them.. I also see blank screen when open plugin's page" },
        });
        fireEvent.click(screen.getByRole("button", { name: /Submit/i }));

        await waitFor(() => {
            expect(window.electron.aiCodingAgent.smartMode).toHaveBeenCalled();
        });

        expect(await screen.findByText(/Diagnostic response|Replaced/)).toBeTruthy();
        expect(model.pushEditOperations).not.toHaveBeenCalled();
        expect(currentValue).toBe("export default class Plugin {}");
        expect(screen.getByRole('button', {name: 'Apply proposed changes'})).toBeTruthy();
    });

    test("test-fix requests do not replace a non-test current file without an explicit test target", async () => {
        let currentValue = "export default class Plugin {}";
        const model = {
            getLanguageId: jest.fn(() => "typescript"),
            getValue: jest.fn(() => currentValue),
            getValueInRange: jest.fn(() => ""),
            getFullModelRange: jest.fn(() => ({
                startLineNumber: 1,
                startColumn: 1,
                endLineNumber: 1,
                endColumn: 31,
            })),
            pushEditOperations: jest.fn((_, edits) => {
                const [edit] = edits;
                currentValue = edit.text;
            }),
        };
        const codeEditor = {
            getSelection: jest.fn(() => ({
                startLineNumber: 1,
                startColumn: 1,
                endLineNumber: 1,
                endColumn: 1,
            })),
            getModel: jest.fn(() => model),
            focus: jest.fn(),
        };

        virtualFS.getLatestContent.mockReturnValue({
            "/index.ts": currentValue,
        });
        virtualFS.build.getHistory.mockImplementation((_, kind) => {
            if (kind === "test") {
                return [{
                    error: true,
                    message: "/tests/unit/plugin.test.ts:3: ReferenceError: describe is not defined",
                    ts: 1710000001000,
                }];
            }
            return [];
        });

        window.electron.aiCodingAgent.smartMode.mockImplementationOnce(async ({ requestId }) => {
            const content = "```ts\nimport PropTypes from \"prop-types\";\nexport default class Replaced {}\n```";
            Promise.resolve().then(() => {
                streamHandlers.done?.({ requestId, fullContent: content });
            });
            return { success: true, requestId, content };
        });

        render(<TestHarness codeEditor={codeEditor} />);

        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        fireEvent.change(await screen.findByLabelText("Changes"), {target: {value: "apply"}});
        fireEvent.change(screen.getByLabelText(/Action/i), { target: { value: "smart" } });
        fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {
            target: { value: "tests are still failing" },
        });
        fireEvent.click(screen.getByRole("button", { name: /Submit/i }));

        await waitFor(() => {
            expect(window.electron.aiCodingAgent.smartMode).toHaveBeenCalled();
        });

        expect(await screen.findByText(/PropTypes/)).toBeTruthy();
        expect(model.pushEditOperations).not.toHaveBeenCalled();
        expect(currentValue).toBe("export default class Plugin {}");
    });

    test("auto-retries a partial fix response and then applies the executable retry", async () => {
        const selection = {
            startLineNumber: 1,
            startColumn: 1,
            endLineNumber: 5,
            endColumn: 2,
        };
        const fullRange = {
            startLineNumber: 1,
            startColumn: 1,
            endLineNumber: 5,
            endColumn: 2,
        };
        const selectedCode = [
            "function renderPanel() {",
            "  const brokenValue = oldThing();",
            "  const secondValue = anotherThing();",
            "  return brokenValue + secondValue;",
            "}",
        ].join("\n");
        let currentValue = selectedCode;

        const model = {
            getLanguageId: jest.fn(() => "typescript"),
            getValue: jest.fn(() => currentValue),
            getValueInRange: jest.fn(() => selectedCode),
            getFullModelRange: jest.fn(() => fullRange),
            pushEditOperations: jest.fn((_, edits) => {
                const [edit] = edits;
                if (edit.range === selection || edit.range === fullRange) {
                    currentValue = edit.text;
                }
            }),
        };
        const codeEditor = {
            getSelection: jest.fn(() => selection),
            getModel: jest.fn(() => model),
            focus: jest.fn(),
        };

        window.electron.aiCodingAgent.fixCode
            .mockImplementationOnce(async ({ requestId }) => {
                const partialResponse = "```ts\nconst safeValue = fallback();\n```";
                Promise.resolve().then(() => {
                    streamHandlers.done?.({ requestId, fullContent: partialResponse });
                });
                return { success: true, requestId, content: partialResponse };
            })
            .mockImplementationOnce(async ({ requestId }) => {
                const retryResponse = [
                    "```patch",
                    "File: /index.ts",
                    "<<<<<<< SEARCH",
                    "const brokenValue = oldThing();",
                    "=======",
                    "const brokenValue = safeThing();",
                    ">>>>>>> REPLACE",
                    "```",
                ].join("\n");
                Promise.resolve().then(() => {
                    streamHandlers.done?.({ requestId, fullContent: retryResponse });
                });
                return { success: true, requestId, content: retryResponse };
            });

        render(<TestHarness codeEditor={codeEditor} />);

        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        fireEvent.change(await screen.findByLabelText("Changes"), {target: {value: "apply"}});
        fireEvent.change(screen.getByLabelText(/Action/i), { target: { value: "fix" } });
        fireEvent.change(screen.getByLabelText(/Describe the error/i), {
            target: { value: "please fix current problems in code" },
        });
        fireEvent.click(screen.getByRole("button", { name: /Submit/i }));

        await waitFor(() => {
            expect(window.electron.aiCodingAgent.fixCode).toHaveBeenCalled();
        });

        await waitFor(() => {
            expect(currentValue).toContain("const brokenValue = safeThing();");
        });

        expect(currentValue).toContain("const secondValue = anotherThing();");
        expect(await screen.findByText(/Applied the generated single-file change/i)).toBeTruthy();
    });

    test("auto-retries partial generated file updates without requiring a selection", async () => {
        const initialFile = [
            "private readonly _metadata: PluginMetadata = {",
            '  name: "undefined",',
            '  version: "1.0.0",',
            "};",
        ].join("\n");
        const rewrittenFile = [
            "private readonly _metadata: PluginMetadata = {",
            '  name: "Test6 Plugin",',
            '  version: "1.0.0",',
            "};",
        ].join("\n");
        let currentValue = initialFile;

        const fullRange = {
            startLineNumber: 1,
            startColumn: 1,
            endLineNumber: 4,
            endColumn: 3,
        };
        const model = {
            getLanguageId: jest.fn(() => "typescript"),
            getValue: jest.fn(() => currentValue),
            getValueInRange: jest.fn(() => ""),
            getFullModelRange: jest.fn(() => fullRange),
            pushEditOperations: jest.fn((_, edits) => {
                const [edit] = edits;
                if (edit.range === fullRange) {
                    currentValue = edit.text;
                }
            }),
        };
        const codeEditor = {
            getSelection: jest.fn(() => null),
            getModel: jest.fn(() => model),
            focus: jest.fn(),
        };

        window.electron.aiCodingAgent.generateCode
            .mockImplementationOnce(async ({ requestId }) => {
                const partialResponse = '```ts\nname: "Test6 Plugin"\n```';
                Promise.resolve().then(() => {
                    streamHandlers.done?.({ requestId, fullContent: partialResponse });
                });
                return { success: true, requestId, content: partialResponse };
            })
            .mockImplementationOnce(async ({ requestId }) => {
                const retryResponse = `\`\`\`ts\n${rewrittenFile}\n\`\`\``;
                Promise.resolve().then(() => {
                    streamHandlers.done?.({ requestId, fullContent: retryResponse });
                });
                return { success: true, requestId, content: retryResponse };
            });

        render(<TestHarness codeEditor={codeEditor} />);

        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        fireEvent.change(await screen.findByLabelText("Changes"), {target: {value: "apply"}});
        fireEvent.change(screen.getByLabelText(/Action/i), { target: { value: "generate" } });
        fireEvent.change(screen.getByRole("textbox"), {
            target: { value: "can you please make name of plugin from undefined to a better name?" },
        });
        fireEvent.click(screen.getByRole("button", { name: /Submit/i }));

        await waitFor(() => {
            expect(window.electron.aiCodingAgent.generateCode.mock.calls.length).toBeGreaterThanOrEqual(2);
        });

        await waitFor(() => {
            expect(currentValue).toBe(rewrittenFile);
        });

        expect(await screen.findByText(/Applied to \/index\.ts/i)).toBeTruthy();
    });

    test("does not replace the active file with prose-only rename guidance", async () => {
        let currentValue = [
            "export default class Test6 {",
            "  metadata = { name: 'undefined' };",
            "}",
        ].join("\n");

        const fullRange = {
            startLineNumber: 1,
            startColumn: 1,
            endLineNumber: 3,
            endColumn: 2,
        };
        const model = {
            getLanguageId: jest.fn(() => "typescript"),
            getValue: jest.fn(() => currentValue),
            getValueInRange: jest.fn(() => ""),
            getFullModelRange: jest.fn(() => fullRange),
            pushEditOperations: jest.fn((_, edits) => {
                const [edit] = edits;
                currentValue = edit.text;
            }),
        };
        const codeEditor = {
            getSelection: jest.fn(() => null),
            getModel: jest.fn(() => model),
            focus: jest.fn(),
        };

        window.electron.aiCodingAgent.generateCode.mockImplementationOnce(async ({ requestId }) => {
            const proseOnly = [
                "I couldn’t make the rename yet because the provided workspace context does not include the plugin’s own source file or metadata file.",
                "",
                "What I found:",
                "- The repo context contains host app files, tests, and SDK docs/examples.",
            ].join("\n");
            Promise.resolve().then(() => {
                streamHandlers.done?.({
                    requestId,
                    fullContent: proseOnly,
                });
            });
            return {
                success: true,
                requestId,
                content: proseOnly,
            };
        });

        render(<TestHarness codeEditor={codeEditor} />);

        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        fireEvent.change(await screen.findByLabelText("Changes"), {target: {value: "apply"}});
        fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {
            target: { value: "please change plugin's name in metadata from undefined to something more useful and meaningful" },
        });
        fireEvent.click(screen.getByRole("button", { name: /Submit/i }));

        await waitFor(() => {
            expect(window.electron.aiCodingAgent.generateCode).toHaveBeenCalled();
        });

        expect(currentValue).toContain("name: 'undefined'");
        expect(screen.queryByText(/Applied to \/index\.ts/i)).toBeNull();
    });

    test("auto-applies metadata getter replacement blocks for plugin rename requests", async () => {
        let currentValue = [
            "export default class Test6 extends FDO_SDK {",
            "    public get metadata(): PluginMetadata {",
            "        return {",
            '            name: "undefined",',
            '            version: "1.0.0",',
            '            author: "AleXvWaN",',
            '            description: "A sample FDO plugin",',
            '            icon: "cog",',
            "        };",
            "    }",
            "}",
        ].join("\n");

        const fullRange = {
            startLineNumber: 1,
            startColumn: 1,
            endLineNumber: 11,
            endColumn: 2,
        };
        const model = {
            getLanguageId: jest.fn(() => "typescript"),
            getValue: jest.fn(() => currentValue),
            getValueInRange: jest.fn(() => ""),
            getFullModelRange: jest.fn(() => fullRange),
            pushEditOperations: jest.fn((_, edits) => {
                const [edit] = edits;
                currentValue = edit.text;
            }),
        };
        const codeEditor = {
            getSelection: jest.fn(() => null),
            getModel: jest.fn(() => model),
            focus: jest.fn(),
        };

        window.electron.aiCodingAgent.generateCode.mockImplementationOnce(async ({ requestId }) => {
            const metadataBlockResponse = [
                'Change metadata.name in /index.ts from "undefined" to a real display name, for example "Test6 Sample Plugin".',
                "",
                "// SOLUTION READY TO APPLY",
                "public get metadata(): PluginMetadata {",
                "    return {",
                '        name: "Test6 Sample Plugin",',
                '        version: "1.0.0",',
                '        author: "AleXvWaN",',
                '        description: "A sample FDO plugin",',
                '        icon: "cog",',
                "    };",
                "}",
            ].join("\n");
            Promise.resolve().then(() => {
                streamHandlers.done?.({
                    requestId,
                    fullContent: metadataBlockResponse,
                });
            });
            return {
                success: true,
                requestId,
                content: metadataBlockResponse,
            };
        });

        render(<TestHarness codeEditor={codeEditor} />);

        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        virtualFS.fs.create.mockClear();
        fireEvent.change(screen.getByLabelText("Changes"), {target: {value: "apply"}});
        fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {
            target: { value: "can you please rename plugin's name in metadata from undefined to something more usefull or meaningful?" },
        });
        fireEvent.click(screen.getByRole("button", { name: /Submit/i }));

        await waitFor(() => {
            expect(currentValue).toContain('name: "Test6 Sample Plugin"');
        });

        expect(currentValue).not.toContain('name: "undefined"');
        expect(virtualFS.fs.create).toHaveBeenCalledTimes(2);
        expect(virtualFS.fs.create.mock.calls[1][0]).toBe("snapshot-1");
        expect(window.electron.aiCodingAgent.routeJudge).not.toHaveBeenCalled();
        expect(window.electron.plugin.getLogTrace).not.toHaveBeenCalled();
        expect(await screen.findByText(/Applied to \/index\.ts/i)).toBeTruthy();
        expect(screen.getByText(/Updated metadata\.name from "undefined" to "Test6 Sample Plugin"/i)).toBeTruthy();
        expect(screen.getByText(/Saved a restore point and persisted this result as the current workspace state/i)).toBeTruthy();
    });

    test("auto-retries as executable workspace files when AI claims multiple file changes", async () => {
        let finishPlan;
        const planCompletion = new Promise(resolve => { finishPlan = resolve; });
        let currentValue = [
            "export default class Test6 extends FDO_SDK {",
            "    public get metadata(): PluginMetadata {",
            "        return {",
            '            name: "Aurora Anvil",',
            '            version: "1.0.0",',
            '            author: "AleXvWaN",',
            '            description: "A sample FDO plugin",',
            '            icon: "cog",',
            "        };",
            "    }",
            "}",
        ].join("\n");

        const fullRange = {
            startLineNumber: 1,
            startColumn: 1,
            endLineNumber: 11,
            endColumn: 2,
        };
        const model = {
            getLanguageId: jest.fn(() => "typescript"),
            getValue: jest.fn(() => currentValue),
            getValueInRange: jest.fn(() => ""),
            getFullModelRange: jest.fn(() => fullRange),
            pushEditOperations: jest.fn((_, edits) => {
                const [edit] = edits;
                currentValue = edit.text;
            }),
        };
        const codeEditor = {
            getSelection: jest.fn(() => null),
            getModel: jest.fn(() => model),
            focus: jest.fn(),
        };

        virtualFS.getLatestContent.mockReturnValue({
            "/index.ts": currentValue,
            "/render.tsx": "export default function Render() { return <h1>My Plugin</h1>; }",
        });
        virtualFS.createFile = jest.fn();
        virtualFS.createFolder = jest.fn();

        window.electron.aiCodingAgent.smartMode.mockImplementationOnce(async ({ requestId }) => {
            const responseText = [
                "Changed the plugin branding from Aurora Anvil to a more distinctive name: Quasar Quill.",
                "",
                "What changed:",
                "",
                "In /index.ts, metadata.name now uses Quasar Quill.",
                "In /render.tsx, the visible heading now matches the new plugin name instead of My Plugin.",
                "",
                "// SOLUTION READY TO APPLY",
                "public get metadata(): PluginMetadata {",
                "    return {",
                '        name: "Quasar Quill",',
                '        version: "1.0.0",',
                '        author: "AleXvWaN",',
                '        description: "A sample FDO plugin",',
                '        icon: "cog",',
                "    };",
                "}",
            ].join("\n");
            Promise.resolve().then(() => {
                streamHandlers.done?.({
                    requestId,
                    fullContent: responseText,
                });
            });
            return {
                success: true,
                requestId,
                content: responseText,
            };
        });
        window.electron.aiCodingAgent.planCode.mockImplementationOnce(async ({ requestId, prompt }) => {
            expect(prompt).toContain("/index.ts, /render.tsx");
            const responseText = [
                "### File: /index.ts",
                "```typescript",
                "export default class Test6 extends FDO_SDK {",
                "    public get metadata(): PluginMetadata {",
                "        return {",
                '            name: "Quasar Quill",',
                '            version: "1.0.0",',
                '            author: "AleXvWaN",',
                '            description: "A sample FDO plugin",',
                '            icon: "cog",',
                "        };",
                "    }",
                "}",
                "new Test6();",
                "```",
                "",
                "### File: /render.tsx",
                "```tsx",
                "export default function Render() {",
                "  return <h1>Quasar Quill</h1>;",
                "}",
                "```",
            ].join("\n");
            Promise.resolve().then(() => {
                streamHandlers.done?.({
                    requestId,
                    fullContent: responseText,
                });
            });
            await planCompletion;
            return {
                success: true,
                requestId,
                content: responseText,
            };
        });

        render(<TestHarness codeEditor={codeEditor} />);

        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        fireEvent.change(await screen.findByLabelText("Changes"), {target: {value: "apply"}});
        fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {
            target: { value: "please change plugin's name to something more creative" },
        });
        fireEvent.click(screen.getByRole("button", { name: /Submit/i }));

        await waitFor(() => {
            expect(window.electron.aiCodingAgent.planCode).toHaveBeenCalledTimes(1);
        });
        expect(screen.getByRole("button", {name: /Stop/i})).toBeTruthy();
        expect(screen.getByTestId("ai-coding-request-progress")).toHaveTextContent("Correcting generated code · attempt 2");
        expect(screen.getByTestId("ai-coding-request-progress")).toHaveTextContent(/elapsed/);
        expect(window.electron.plugin.getRuntimeStatus).not.toHaveBeenCalled();
        expect(window.electron.plugin.init).not.toHaveBeenCalled();
        expect(window.electron.plugin.render).not.toHaveBeenCalled();
        finishPlan();

        await waitFor(() => {
            expect(currentValue).toContain('name: "Quasar Quill"');
        });

        await waitFor(() => {
            expect(window.electron.aiCodingAgent.planCode).toHaveBeenCalledTimes(1);
        });
        expect(virtualFS.createFile).toHaveBeenCalledWith("/render.tsx", expect.anything(), undefined);
        expect(await screen.findByText(/Workspace Updated/i)).toBeTruthy();
        expect(screen.getByText(/Applied 2 workspace file\(s\) automatically/i)).toBeTruthy();
    });

    test("auto-apply helper text explains restore point and saved current state", async () => {
        const model = {
            getLanguageId: jest.fn(() => "typescript"),
            getValue: jest.fn(() => "export default class Plugin {}"),
            getValueInRange: jest.fn(() => ""),
            getFullModelRange: jest.fn(() => ({
                startLineNumber: 1,
                startColumn: 1,
                endLineNumber: 1,
                endColumn: 31,
            })),
            pushEditOperations: jest.fn(),
        };

        const codeEditor = {
            getSelection: jest.fn(() => null),
            getModel: jest.fn(() => model),
            focus: jest.fn(),
        };

        render(<TestHarness codeEditor={codeEditor} />);

        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        expect(screen.getByLabelText("Changes").value).toBe("apply");
        fireEvent.change(screen.getByLabelText("Changes"), {target: {value: "apply"}});

        expect(screen.getByText(/applied and saved with a restore point/i)).toBeTruthy();
        fireEvent.change(screen.getByLabelText("Changes"), {target: {value: "review"}});
        expect(screen.getByText(/workspace stays unchanged until you apply/i)).toBeTruthy();
    });

    test("routes metadata rename smart prompts to /index.ts as the target file", async () => {
        const indexSource = [
            "export default class Test6 extends FDO_SDK {",
            "    public get metadata(): PluginMetadata {",
            "        return {",
            '            name: "undefined",',
            '            version: "1.0.0",',
            '            author: "AleXvWaN",',
            '            description: "A sample FDO plugin",',
            '            icon: "cog",',
            "        };",
            "    }",
            "}",
        ].join("\n");
        const model = {
            getLanguageId: jest.fn(() => "typescript"),
            getValue: jest.fn(() => "export const render = () => null;"),
            getValueInRange: jest.fn(() => ""),
            getFullModelRange: jest.fn(() => ({
                startLineNumber: 1,
                startColumn: 1,
                endLineNumber: 1,
                endColumn: 34,
            })),
            pushEditOperations: jest.fn(),
        };
        const codeEditor = {
            getSelection: jest.fn(() => null),
            getModel: jest.fn(() => model),
            focus: jest.fn(),
        };

        virtualFS.getFileName = jest.fn(() => "/render.tsx");
        virtualFS.getLatestContent.mockReturnValue({
            "/index.ts": indexSource,
            "/render.tsx": "export const render = () => null;",
        });

        window.electron.aiCodingAgent.generateCode.mockImplementationOnce(async ({ requestId }) => {
            const metadataBlockResponse = [
                'Update /index.ts so metadata.name is no longer "undefined".',
                "",
                "// SOLUTION READY TO APPLY",
                "public get metadata(): PluginMetadata {",
                "    return {",
                '        name: "Test 6",',
                '        version: "1.0.0",',
                '        author: "AleXvWaN",',
                '        description: "A sample FDO plugin",',
                '        icon: "cog",',
                "    };",
                "}",
            ].join("\n");
            Promise.resolve().then(() => {
                streamHandlers.done?.({
                    requestId,
                    fullContent: metadataBlockResponse,
                });
            });
            return {
                success: true,
                requestId,
                content: metadataBlockResponse,
            };
        });

        render(<TestHarness codeEditor={codeEditor} />);

        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        fireEvent.change(await screen.findByLabelText("Changes"), {target: {value: "apply"}});
        fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {
            target: { value: "can you please rename plugin's name in metadata from undefined to something more usefull or meaningful?" },
        });
        fireEvent.click(screen.getByRole("button", { name: /Submit/i }));

        await waitFor(() => {
            expect(window.electron.aiCodingAgent.generateCode).toHaveBeenCalled();
        });

        expect(virtualFS.setFileContent).toHaveBeenCalledWith(
            "/index.ts",
            expect.stringContaining('name: "Test 6"'),
        );
        expect(model.pushEditOperations).not.toHaveBeenCalled();
    });

    test("does not silently over-apply ambiguous test patches", async () => {
        const selection = {
            startLineNumber: 1,
            startColumn: 1,
            endLineNumber: 8,
            endColumn: 2,
        };
        const fullRange = {
            startLineNumber: 1,
            startColumn: 1,
            endLineNumber: 8,
            endColumn: 2,
        };
        const initialFile = [
            'describe("suite", () => {',
            '  test("one", () => {',
            '    expect(true).toBe(true);',
            '  });',
            '  test("two", () => {',
            '    expect(true).toBe(true);',
            '  });',
            '});',
        ].join("\n");
        let currentValue = initialFile;

        const model = {
            uri: { path: "/tests/unit/plugin.test.ts" },
            getLanguageId: jest.fn(() => "typescript"),
            getValue: jest.fn(() => currentValue),
            getValueInRange: jest.fn(() => initialFile),
            getFullModelRange: jest.fn(() => fullRange),
            pushEditOperations: jest.fn((_, edits) => {
                const [edit] = edits;
                if (edit.range === selection || edit.range === fullRange) {
                    currentValue = edit.text;
                }
            }),
        };
        const codeEditor = {
            getSelection: jest.fn(() => selection),
            getModel: jest.fn(() => model),
            focus: jest.fn(),
        };
        virtualFS.getFileName = jest.fn(() => "/tests/unit/plugin.test.ts");
        virtualFS.getLatestContent.mockReturnValue({
            "/tests/unit/plugin.test.ts": initialFile,
        });

        window.electron.aiCodingAgent.fixCode.mockImplementationOnce(async ({ requestId }) => {
            const ambiguousPatch = [
                "```patch",
                "File: /tests/unit/plugin.test.ts",
                "<<<<<<< SEARCH",
                "expect(true).toBe(true);",
                "=======",
                "assert.equal(true, true);",
                ">>>>>>> REPLACE",
                "```",
            ].join("\n");
            Promise.resolve().then(() => {
                streamHandlers.done?.({ requestId, fullContent: ambiguousPatch });
            });
            return { success: true, requestId, content: ambiguousPatch };
        });

        render(<TestHarness codeEditor={codeEditor} />);

        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        fireEvent.change(await screen.findByLabelText("Changes"), {target: {value: "apply"}});
        fireEvent.change(screen.getByLabelText(/Action/i), { target: { value: "fix" } });
        fireEvent.change(screen.getByLabelText(/Describe the error/i), {
            target: { value: "please fix tests issue" },
        });
        fireEvent.click(screen.getByRole("button", { name: /Submit/i }));

        await waitFor(() => {
            expect(window.electron.aiCodingAgent.fixCode).toHaveBeenCalledTimes(2);
        });

        expect(currentValue).toBe(initialFile);
        expect(screen.queryByText(/Applied the generated single-file change/i)).toBeNull();
    });

    test("Smart Mode uses the failing test file when no code is selected", async () => {
        const failingTestFile = "/tests/unit/plugin.test.ts";
        const failingTestSource = [
            'describe("plugin", () => {',
            '  test("works", () => {',
            '    expect(true).toBe(true);',
            '  });',
            '});',
        ].join("\n");

        virtualFS.getLatestContent.mockReturnValue({
            [failingTestFile]: failingTestSource,
        });
        virtualFS.build.getHistory
            .mockImplementation((_, kind) => kind === "test"
                ? [{ error: true, ts: Date.now(), message: "ReferenceError in /tests/unit/plugin.test.ts: describe is not defined" }]
                : []);

        const codeEditor = {
            getSelection: jest.fn(() => null),
            getModel: jest.fn(() => ({
                getLanguageId: jest.fn(() => "typescript"),
                getValue: jest.fn(() => "export {};"),
                getValueInRange: jest.fn(() => ""),
                getFullModelRange: jest.fn(() => ({
                    startLineNumber: 1,
                    startColumn: 1,
                    endLineNumber: 1,
                    endColumn: 10,
                })),
            })),
            focus: jest.fn(),
        };

        window.electron.aiCodingAgent.fixCode.mockImplementationOnce(async ({ requestId, code }) => {
            expect(code).toBe(failingTestSource);
            const rewrittenFile = [
                'import { describe, test } from "node:test";',
                'import assert from "node:assert/strict";',
                '',
                'describe("plugin", () => {',
                '  test("works", () => {',
                '    assert.equal(true, true);',
                '  });',
                '});',
            ].join("\n");
            const response = `\`\`\`ts\n${rewrittenFile}\n\`\`\``;
            Promise.resolve().then(() => {
                streamHandlers.done?.({ requestId, fullContent: response });
            });
            return { success: true, requestId, content: response };
        });

        render(<TestHarness codeEditor={codeEditor} />);

        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        fireEvent.change(await screen.findByLabelText("Changes"), {target: {value: "apply"}});
        fireEvent.change(screen.getByLabelText(/Action/i), { target: { value: "smart" } });
        fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {
            target: { value: "please fix tests issue" },
        });
        fireEvent.click(screen.getByRole("button", { name: /Submit/i }));

        await waitFor(() => {
            expect(window.electron.aiCodingAgent.fixCode).toHaveBeenCalledTimes(1);
        });

        expect(screen.queryByText(/Please select code to fix/i)).toBeNull();
    });

    test("investigating failing tests runs them and reports evidence without changing source", async () => {
        const failingTestFile = "/tests/unit/plugin.test.ts";
        const failingTestSource = [
            'describe("plugin", () => {',
            '  test("works", () => {',
            '    expect(true).toBe(true);',
            '  });',
            '});',
        ].join("\n");

        virtualFS.getLatestContent.mockReturnValue({
            [failingTestFile]: failingTestSource,
        });
        virtualFS.build.getHistory.mockImplementation((_, kind) => kind === "test"
            ? [{ error: true, ts: Date.now(), message: "ReferenceError in /tests/unit/plugin.test.ts: describe is not defined" }]
            : []);
        runPluginTests
            .mockResolvedValueOnce({
                success: false,
                skipped: false,
                error: "Plugin tests failed with exit code 1.",
                output: "ReferenceError in /tests/unit/plugin.test.ts: describe is not defined",
            })
            .mockResolvedValueOnce({
                success: true,
                skipped: false,
                output: "Plugin tests passed.",
            });
        runPluginTests
            .mockResolvedValueOnce({
                success: false,
                skipped: false,
                error: "Plugin tests failed with exit code 1.",
                output: "ReferenceError in /tests/unit/plugin.test.ts: describe is not defined",
            })
            .mockResolvedValueOnce({
                success: true,
                skipped: false,
                output: "Plugin tests passed.",
            });

        const codeEditor = {
            getSelection: jest.fn(() => null),
            getModel: jest.fn(() => ({
                getLanguageId: jest.fn(() => "typescript"),
                getValue: jest.fn(() => "export {};"),
                getValueInRange: jest.fn(() => ""),
                getFullModelRange: jest.fn(() => ({
                    startLineNumber: 1,
                    startColumn: 1,
                    endLineNumber: 1,
                    endColumn: 10,
                })),
            })),
            focus: jest.fn(),
        };

        window.electron.aiCodingAgent.fixCode.mockImplementationOnce(async ({ requestId, code }) => {
            expect(code).toBe(failingTestSource);
            const rewrittenFile = [
                'import { describe, test } from "node:test";',
                'import assert from "node:assert/strict";',
                '',
                'describe("plugin", () => {',
                '  test("works", () => {',
                '    assert.equal(true, true);',
                '  });',
                '});',
            ].join("\n");
            const response = `\`\`\`ts\n${rewrittenFile}\n\`\`\``;
            Promise.resolve().then(() => {
                streamHandlers.done?.({ requestId, fullContent: response });
            });
            return { success: true, requestId, content: response };
        });

        window.electron.aiCodingAgent.smartMode.mockImplementation(async ({requestId}) => ({success:true,requestId,content:JSON.stringify({
            status:'completed',summary:'The test runner reported describe is not defined.',actions:[],limitations:[],findings:[{
                severity:'error',file:failingTestFile,issue:'Test globals are not imported.',evidence:'ReferenceError: describe is not defined',repair:'Import describe and test from node:test.'
            }]})}));
        render(<TestHarness codeEditor={codeEditor} />);

        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        fireEvent.change(await screen.findByLabelText("Changes"), {target: {value: "apply"}});
        fireEvent.change(screen.getByLabelText(/Action/i), { target: { value: "smart" } });
        fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {
            target: { value: "please run tests and investigate errors" },
        });
        fireEvent.click(screen.getByRole("button", { name: /Submit/i }));

        await screen.findAllByText(/The test runner reported describe is not defined/);
        expect(runPluginTests).toHaveBeenCalledTimes(1);
        expect(window.electron.aiCodingAgent.fixCode).not.toHaveBeenCalled();
        expect(window.electron.aiCodingAgent.planCode).not.toHaveBeenCalled();
        expect(virtualFS.setFileContent).not.toHaveBeenCalled();
    });

    test("keeps iterating test repairs across multiple attempts until tests pass", async () => {
        const failingTestFile = "/tests/unit/plugin.test.ts";
        const firstFailingSource = [
            'describe("plugin", () => {',
            '  test("works", () => {',
            '    expect(true).toBe(true);',
            '  });',
            '});',
        ].join("\n");
        const secondFailingSource = [
            'import { describe, test } from "node:test";',
            '',
            'describe("plugin", () => {',
            '  test("works", () => {',
            '    expect(true).toBe(true);',
            '  });',
            '});',
        ].join("\n");

        let workspaceContent = {
            [failingTestFile]: firstFailingSource,
        };

        virtualFS.getLatestContent.mockImplementation(() => workspaceContent);
        virtualFS.setFileContent.mockImplementation((path, content) => {
            workspaceContent = {
                ...workspaceContent,
                [path]: content,
            };
        });
        virtualFS.build.getHistory.mockImplementation((_, kind) => kind === "test"
            ? [{ error: true, ts: Date.now(), message: "ReferenceError in /tests/unit/plugin.test.ts: describe is not defined" }]
            : []);
        runPluginTests
            .mockResolvedValueOnce({
                success: false,
                skipped: false,
                error: "Plugin tests failed with exit code 1.",
                output: "ReferenceError in /tests/unit/plugin.test.ts: describe is not defined",
            })
            .mockResolvedValueOnce({
                success: false,
                skipped: false,
                error: "Plugin tests failed with exit code 1.",
                output: "AssertionError in /tests/unit/plugin.test.ts: expect is not defined",
            })
            .mockResolvedValueOnce({
                success: true,
                skipped: false,
                output: "Plugin tests passed.",
            });

        const codeEditor = {
            getSelection: jest.fn(() => null),
            getModel: jest.fn(() => ({
                getLanguageId: jest.fn(() => "typescript"),
                getValue: jest.fn(() => "export {};"),
                getValueInRange: jest.fn(() => ""),
                getFullModelRange: jest.fn(() => ({
                    startLineNumber: 1,
                    startColumn: 1,
                    endLineNumber: 1,
                    endColumn: 10,
                })),
            })),
            focus: jest.fn(),
        };

        window.electron.aiCodingAgent.fixCode
            .mockImplementationOnce(async ({ requestId, code, targetFilePath }) => {
                expect(code).toBe(firstFailingSource);
                expect(targetFilePath).toBe(failingTestFile);
                const response = [
                    "```ts",
                    'import { describe, test } from "node:test";',
                    '',
                    'describe("plugin", () => {',
                    '  test("works", () => {',
                    '    expect(true).toBe(true);',
                    '  });',
                    '});',
                    "```",
                ].join("\n");
                Promise.resolve().then(() => {
                    streamHandlers.done?.({ requestId, fullContent: response });
                });
                return { success: true, requestId, content: response };
            })
            .mockImplementationOnce(async ({ requestId, code, targetFilePath }) => {
                expect(code).toBe(secondFailingSource);
                expect(targetFilePath).toBe(failingTestFile);
                const response = [
                    "```ts",
                    'import { describe, test } from "node:test";',
                    'import assert from "node:assert/strict";',
                    '',
                    'describe("plugin", () => {',
                    '  test("works", () => {',
                    '    assert.equal(true, true);',
                    '  });',
                    '});',
                    "```",
                ].join("\n");
                Promise.resolve().then(() => {
                    streamHandlers.done?.({ requestId, fullContent: response });
                });
                return { success: true, requestId, content: response };
            });

        render(<TestHarness codeEditor={codeEditor} />);

        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        fireEvent.change(await screen.findByLabelText("Changes"), {target: {value: "apply"}});
        fireEvent.change(screen.getByLabelText(/Action/i), { target: { value: "smart" } });
        fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {
            target: { value: "please run tests and fix errors if any exists" },
        });
        fireEvent.click(screen.getByRole("button", { name: /Submit/i }));

        await waitFor(() => {
            expect(runPluginTests).toHaveBeenCalledTimes(3);
        });

        await waitFor(() => {
            expect(window.electron.aiCodingAgent.fixCode.mock.calls.length).toBeGreaterThanOrEqual(1);
        });

        await waitFor(() => {
            expect(virtualFS.setFileContent).toHaveBeenCalledWith(
                failingTestFile,
                expect.stringContaining('import assert from "node:assert/strict";'),
            );
        });
    });

    test("retries test-driven fix requests when the first patch does not match the failing file", async () => {
        const failingTestFile = "/tests/unit/plugin.test.ts";
        const failingTestSource = [
            'describe("plugin", () => {',
            '  test("works", () => {',
            '    expect(true).toBe(true);',
            '  });',
            '});',
        ].join("\n");
        const rewrittenFile = [
            'import { describe, test } from "node:test";',
            'import assert from "node:assert/strict";',
            '',
            'describe("plugin", () => {',
            '  test("works", () => {',
            '    assert.equal(true, true);',
            '  });',
            '});',
        ].join("\n");

        virtualFS.getLatestContent.mockReturnValue({
            [failingTestFile]: failingTestSource,
            "/index.ts": "export {};",
        });
        virtualFS.setFileContent.mockClear();
        virtualFS.build.getHistory.mockImplementation((_, kind) => kind === "test"
            ? [{ error: true, ts: Date.now(), message: "ReferenceError in /tests/unit/plugin.test.ts: describe is not defined" }]
            : []);

        const codeEditor = {
            getSelection: jest.fn(() => null),
            getModel: jest.fn(() => ({
                getLanguageId: jest.fn(() => "typescript"),
                getValue: jest.fn(() => "export {};"),
                getValueInRange: jest.fn(() => ""),
                getFullModelRange: jest.fn(() => ({
                    startLineNumber: 1,
                    startColumn: 1,
                    endLineNumber: 1,
                    endColumn: 10,
                })),
            })),
            focus: jest.fn(),
        };
        virtualFS.getFileName = jest.fn(() => "/index.ts");

        window.electron.aiCodingAgent.fixCode
            .mockImplementationOnce(async ({ requestId, code }) => {
                expect(code).toBe(failingTestSource);
                const badPatch = [
                    "```patch",
                    `File: ${failingTestFile}`,
                    "<<<<<<< SEARCH",
                    "expect(false).toBe(false);",
                    "=======",
                    "assert.equal(true, true);",
                    ">>>>>>> REPLACE",
                    "```",
                ].join("\n");
                Promise.resolve().then(() => {
                    streamHandlers.done?.({ requestId, fullContent: badPatch });
                });
                return { success: true, requestId, content: badPatch };
            })
            .mockImplementationOnce(async ({ requestId, error }) => {
                expect(error).toMatch(/did not apply cleanly|did not match/i);
                const response = `\`\`\`ts\n${rewrittenFile}\n\`\`\``;
                Promise.resolve().then(() => {
                    streamHandlers.done?.({ requestId, fullContent: response });
                });
                return { success: true, requestId, content: response };
            });

        render(<TestHarness codeEditor={codeEditor} />);

        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        fireEvent.change(await screen.findByLabelText("Changes"), {target: {value: "apply"}});
        fireEvent.change(screen.getByLabelText(/Action/i), { target: { value: "smart" } });
        fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {
            target: { value: "please run tests and fix errors if any exists" },
        });
        fireEvent.click(screen.getByRole("button", { name: /Submit/i }));

        await waitFor(() => {
            expect(window.electron.aiCodingAgent.fixCode.mock.calls.length).toBeGreaterThanOrEqual(2);
        });

        await waitFor(() => {
            expect(virtualFS.setFileContent).toHaveBeenCalledWith(failingTestFile, rewrittenFile);
        });
    });

    test("applies file-targeted patch blocks to the referenced workspace file", async () => {
        const failingTestFile = "/tests/unit/plugin.test.ts";
        const failingTestSource = [
            'describe("plugin", () => {',
            '  test("works", () => {',
            '    expect(true).toBe(true);',
            '  });',
            '});',
        ].join("\n");

        virtualFS.getLatestContent.mockReturnValue({
            [failingTestFile]: failingTestSource,
            "/index.ts": "export {};",
        });
        virtualFS.setFileContent.mockClear();

        const model = {
            getLanguageId: jest.fn(() => "typescript"),
            getValue: jest.fn(() => "export {};"),
            getValueInRange: jest.fn(() => ""),
            getFullModelRange: jest.fn(() => ({
                startLineNumber: 1,
                startColumn: 1,
                endLineNumber: 1,
                endColumn: 10,
            })),
            pushEditOperations: jest.fn(),
        };
        const codeEditor = {
            getSelection: jest.fn(() => null),
            getModel: jest.fn(() => model),
            focus: jest.fn(),
        };
        virtualFS.getFileName = jest.fn(() => "/index.ts");

        window.electron.aiCodingAgent.fixCode.mockImplementationOnce(async ({ requestId }) => {
            const patchResponse = [
                "```patch",
                `File: ${failingTestFile}`,
                "<<<<<<< SEARCH",
                "expect(true).toBe(true);",
                "=======",
                "assert.equal(true, true);",
                ">>>>>>> REPLACE",
                "```",
            ].join("\n");
            Promise.resolve().then(() => {
                streamHandlers.done?.({ requestId, fullContent: patchResponse });
            });
            return { success: true, requestId, content: patchResponse };
        });

        render(<TestHarness codeEditor={codeEditor} />);

        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        fireEvent.change(await screen.findByLabelText("Changes"), {target: {value: "apply"}});
        fireEvent.change(screen.getByLabelText(/Action/i), { target: { value: "smart" } });
        fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {
            target: { value: "please fix tests issue" },
        });
        fireEvent.click(screen.getByRole("button", { name: /Submit/i }));

        await waitFor(() => {
            expect(virtualFS.setFileContent).toHaveBeenCalledWith(
                failingTestFile,
                [
                    'describe("plugin", () => {',
                    '  test("works", () => {',
                    '    assert.equal(true, true);',
                    '  });',
                    '});',
                ].join("\n")
            );
        });

        expect(model.pushEditOperations).not.toHaveBeenCalled();
    });

    test("supports keyboard shortcuts for submit and auto-apply toggle", async () => {
        const isMacPlatform = navigator.platform?.toLowerCase?.().includes("mac");
        const codeEditor = {
            getSelection: jest.fn(() => ({
                startLineNumber: 1,
                startColumn: 1,
                endLineNumber: 1,
                endColumn: 17,
            })),
            getModel: jest.fn(() => ({
                getLanguageId: jest.fn(() => "typescript"),
                getValue: jest.fn(() => "const value = 1;"),
                getValueInRange: jest.fn(() => "const value = 1;"),
                getFullModelRange: jest.fn(() => ({
                    startLineNumber: 1,
                    startColumn: 1,
                    endLineNumber: 1,
                    endColumn: 17,
                })),
                pushEditOperations: jest.fn(),
                uri: { toString: () => "file:///index.ts" },
            })),
            focus: jest.fn(),
        };

        render(<TestHarness codeEditor={codeEditor} />);

        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        fireEvent.change(screen.getByLabelText(/Action/i), { target: { value: "fix" } });
        const promptInput = screen.getByLabelText(/Describe the error/i);
        fireEvent.change(promptInput, { target: { value: "please fix current problems in code" } });

        fireEvent.keyDown(promptInput, isMacPlatform
            ? { key: "A", metaKey: true, shiftKey: true }
            : { key: "a", altKey: true });
        expect(screen.getByLabelText("Changes").value).toBe("review");

        fireEvent.keyDown(promptInput, isMacPlatform
            ? { key: "Enter", metaKey: true }
            : { key: "Enter", ctrlKey: true });

        await waitFor(() => {
            expect(window.electron.aiCodingAgent.fixCode).toHaveBeenCalled();
        });
    });

    test("shows @workspace suggestions and inserts the selected file path", async () => {
        virtualFS.getLatestContent.mockReturnValue({
            "/README.md": "# Readme",
            "/src/index.ts": "export {};",
        });

        const codeEditor = {
            getSelection: jest.fn(() => null),
            getModel: jest.fn(() => ({
                getLanguageId: jest.fn(() => "typescript"),
                getValue: jest.fn(() => "export {};"),
                getValueInRange: jest.fn(() => ""),
            })),
            focus: jest.fn(),
        };

        render(<TestHarness codeEditor={codeEditor} />);

        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        const promptInput = screen.getByLabelText(/Describe what you want to do/i);
        fireEvent.change(promptInput, { target: { value: "please inspect @rea", selectionStart: 19 } });

        expect(await screen.findByRole("listbox", { name: /Workspace file suggestions/i })).toBeTruthy();
        expect(screen.getByRole("option", { name: /README\.md/i })).toBeTruthy();

        fireEvent.keyDown(promptInput, { key: "Enter" });

        await waitFor(() => {
            expect(promptInput.value).toBe("please inspect @README.md ");
        });
    });

    test("shows synthetic @thisFile suggestions for the current editor file", async () => {
        virtualFS.getLatestContent.mockReturnValue({
            "/README.md": "# Readme",
            "/src/index.ts": "export {};",
        });

        const currentModel = {
            getLanguageId: jest.fn(() => "typescript"),
            getValue: jest.fn(() => "export {};"),
            getValueInRange: jest.fn(() => ""),
        };
        const codeEditor = {
            getSelection: jest.fn(() => null),
            getModel: jest.fn(() => currentModel),
            focus: jest.fn(),
        };
        virtualFS.getFileName = jest.fn(() => "/src/index.ts");

        render(<TestHarness codeEditor={codeEditor} />);

        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        const promptInput = screen.getByLabelText(/Describe what you want to do/i);
        fireEvent.change(promptInput, { target: { value: "check @fi", selectionStart: 9 } });

        expect(await screen.findByRole("option", { name: /@file:/i })).toBeTruthy();
        expect(screen.getByRole("option", { name: /@thisFile/i })).toBeTruthy();
    });

    test("workspace suggestions do not leak host app source paths", async () => {
        virtualFS.getLatestContent.mockReturnValue({
            "/index.ts": "export {};",
            "/tests/unit/plugin.test.ts": "test();",
        });

        const codeEditor = {
            getSelection: jest.fn(() => null),
            getModel: jest.fn(() => ({
                getLanguageId: jest.fn(() => "typescript"),
                getValue: jest.fn(() => "export {};"),
                getValueInRange: jest.fn(() => ""),
            })),
            focus: jest.fn(),
        };

        render(<TestHarness codeEditor={codeEditor} />);

        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        const promptInput = screen.getByLabelText(/Describe what you want to do/i);
        fireEvent.change(promptInput, { target: { value: "fix @te", selectionStart: 7 } });

        expect(await screen.findByRole("option", { name: /plugin\.test\.ts/i })).toBeTruthy();
        expect(screen.queryByRole("option", { name: /src\/components/i })).toBeNull();
    });

    test("refine response focuses the prompt for immediate follow-up", async () => {
        const codeEditor = {
            getSelection: jest.fn(() => null),
            getModel: jest.fn(() => ({
                getLanguageId: jest.fn(() => "typescript"),
                getValue: jest.fn(() => "export {};"),
                getValueInRange: jest.fn(() => ""),
            })),
            focus: jest.fn(),
        };

        render(<TestHarness codeEditor={codeEditor} />);

        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        window.electron.aiCodingAgent.smartMode.mockImplementationOnce(async ({ requestId }) => {
            const content = "Update /index.ts to improve plugin metadata naming.";
            Promise.resolve().then(() => {
                streamHandlers.done?.({
                    requestId,
                    fullContent: content,
                });
            });
            return {
                success: true,
                requestId,
                content,
            };
        });

        fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {
            target: { value: "please improve plugin metadata name" },
        });
        fireEvent.click(screen.getByRole("button", { name: /Submit/i }));

        await screen.findByText(/Update \/index\.ts to improve plugin metadata naming/i);

        const promptInput = screen.getByRole("textbox");
        fireEvent.blur(promptInput);
        fireEvent.click(screen.getByRole("button", { name: /Refine Response/i }));

        await waitFor(() => {
            expect(document.activeElement).toBe(promptInput);
        });
        expect(screen.getByLabelText(/Continue or refine the current AI coding thread/i)).toBe(promptInput);
    });

    test("keeps a truncated reply and prepares a complete retry instead of applying partial code", async () => {
        const codeEditor = {
            getSelection: jest.fn(() => null),
            getModel: jest.fn(() => ({
                getLanguageId: jest.fn(() => "typescript"),
                getValue: jest.fn(() => "export {};"),
                getValueInRange: jest.fn(() => ""),
            })),
        };
        const providerError = "Assistant stream response.incomplete: max_output_tokens";

        window.electron.aiCodingAgent.smartMode.mockImplementationOnce(async ({requestId}) => {
            Promise.resolve().then(() => {
                streamHandlers.delta?.({requestId, content: "File: /index.ts\nexport default class JsonInspector"});
                streamHandlers.error?.({requestId, error: providerError});
            });
            return {success: false, requestId, error: providerError};
        });

        render(<TestHarness codeEditor={codeEditor} />);
        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {
            target: {value: "Build a JSON Inspector plugin"},
        });
        fireEvent.click(screen.getByRole("button", {name: /Submit/i}));

        expect(await screen.findByText(/assistant reached its response limit/i)).toBeTruthy();
        expect(screen.getByTestId("ai-coding-response")).toHaveTextContent("JsonInspector");
        expect(virtualFS.createFile).not.toHaveBeenCalled();

        fireEvent.click(screen.getByRole("button", {name: /Retry as complete response/i}));
        const promptInput = screen.getByLabelText(/Continue or refine the current AI coding thread/i);
        await waitFor(() => {
            expect(promptInput.value).toContain("complete, self-contained response");
            expect(document.activeElement).toBe(promptInput);
        });
        expect(promptInput.value).toContain("Include every required plugin workspace file section");
    });

    test("discards buffered partial output when the backend restarts a limited response", async () => {
        const codeEditor = {
            getSelection: jest.fn(() => null),
            getModel: jest.fn(() => ({
                getLanguageId: jest.fn(() => "typescript"),
                getValue: jest.fn(() => "export {};"),
                getValueInRange: jest.fn(() => ""),
            })),
        };
        const providerError = "Assistant stream response.incomplete: max_output_tokens";
        window.electron.aiCodingAgent.smartMode.mockImplementationOnce(async ({requestId}) => {
            Promise.resolve().then(() => {
                streamHandlers.delta?.({requestId, content: "DiscardedPartialClass"});
                streamHandlers.delta?.({requestId: "stale-request", type: "reset"});
                streamHandlers.delta?.({requestId, type: "reset"});
                streamHandlers.delta?.({requestId, content: "ReplacementPartialClass"});
                streamHandlers.error?.({requestId, error: providerError});
            });
            return {success: false, requestId, error: providerError};
        });
        render(<TestHarness codeEditor={codeEditor} />);
        await waitFor(() => expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled());
        fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {
            target: {value: "Build a JSON Inspector plugin"},
        });
        fireEvent.click(screen.getByRole("button", {name: /Submit/i}));
        expect(await screen.findByText(/assistant reached its response limit/i)).toBeTruthy();
        expect(screen.getByTestId("ai-coding-response")).toHaveTextContent("ReplacementPartialClass");
        expect(screen.getByTestId("ai-coding-response")).not.toHaveTextContent("DiscardedPartialClass");
        expect(virtualFS.createFile).not.toHaveBeenCalled();
    });

    test.each(["openai", "anthropic"].flatMap(provider => [
        "Assistant stream ended before completion; no changes were applied.",
        "Assistant stream error: Rate limit exceeded",
        `Assistant stream response.incomplete: ${provider === "openai" ? "max_output_tokens" : "max_tokens"}`,
    ].map(error => [provider, error])))("%s preserves workspace files after %s and ignores late stream completion", async (provider, error) => {
        window.electron.settings.ai.getAssistants.mockResolvedValue([
            {id: "assistant-1", name: "Safety test", provider, model: "test-model", purpose: "coding", default: true},
        ]);
        const files = {"/index.ts": "export const preserved = true;", "/notes.txt": "User notes"};
        virtualFS.getLatestContent.mockImplementation(() => ({...files}));
        const model = {
            getLanguageId: () => "typescript", getValue: () => files["/index.ts"], getValueInRange: () => "",
            pushEditOperations: jest.fn(),
        };
        let failedRequestId;
        const content = '```typescript\n// SOLUTION READY TO APPLY\nexport const overwritten = true;\n```';
        window.electron.aiCodingAgent.generateCode.mockImplementation(async ({requestId}) => {
            failedRequestId = requestId;
            streamHandlers.delta?.({requestId, content});
            streamHandlers.error?.({requestId, error});
            return {success: false, requestId, error};
        });
        render(<TestHarness codeEditor={{getSelection: () => null, getModel: () => model}} />);
        await waitFor(() => expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled());
        fireEvent.change(screen.getByLabelText("Changes"), {target: {value: "apply"}});
        fireEvent.change(screen.getByLabelText(/Action/i, {selector: "select"}), {target: {value: "generate"}});
        fireEvent.change(document.querySelector("#prompt-input"), {target: {value: "Update the value in /index.ts"}});
        fireEvent.click(screen.getByRole("button", {name: /Submit/i}));
        await waitFor(() => expect(screen.getByTestId("ai-coding-error")).toBeTruthy());
        await act(async () => { streamHandlers.done?.({requestId: failedRequestId, fullContent: content}); });
        expect(model.pushEditOperations).not.toHaveBeenCalled();
        expect(virtualFS.createFile).not.toHaveBeenCalled();
        expect(virtualFS.setFileContent).not.toHaveBeenCalled();
        expect(virtualFS.fs.create).not.toHaveBeenCalled();
        expect(virtualFS.getLatestContent()).toEqual({"/index.ts": "export const preserved = true;", "/notes.txt": "User notes"});
    });

    test("recognizes the provider output-limit signal", () => {
        expect(isAiCodingOutputLimitError("Assistant stream response.incomplete: max_output_tokens")).toBe(true);
        expect(isAiCodingOutputLimitError("network timeout")).toBe(false);
    });

    test("refine response prefills an inferred plugin-local next step when available", async () => {
        const codeEditor = {
            getSelection: jest.fn(() => null),
            getModel: jest.fn(() => ({
                getLanguageId: jest.fn(() => "typescript"),
                getValue: jest.fn(() => "export {};"),
                getValueInRange: jest.fn(() => ""),
            })),
            focus: jest.fn(),
        };

        window.electron.aiCodingAgent.smartMode.mockImplementationOnce(async ({ requestId }) => {
            const content = [
                'Update /index.ts so metadata.name becomes "Test 6 Demo Plugin".',
                "",
                "If you want, I can also align the UI heading in /render.tsx so it shows the same plugin name.",
            ].join("\n");
            Promise.resolve().then(() => {
                streamHandlers.done?.({
                    requestId,
                    fullContent: content,
                });
            });
            return {
                success: true,
                requestId,
                content,
            };
        });

        render(<TestHarness codeEditor={codeEditor} />);

        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {
            target: { value: "please change plugin's name in metadata from undefined to something meaningful" },
        });
        fireEvent.click(screen.getByRole("button", { name: /Submit/i }));

        await screen.findByText(/align the UI heading in \/render\.tsx/i);

        const promptInput = screen.getByRole("textbox");
        fireEvent.click(screen.getByRole("button", { name: /Refine Response/i }));

        await waitFor(() => {
            expect(promptInput.value).toContain("Please continue with this plugin-local next step:");
        });
        expect(promptInput.value).toContain("align the UI heading in /render.tsx so it shows the same plugin name");
    });

    test("reads plugin logs when editor route carries plugin data in hash query", async () => {
        const exactLogLine = "Terraform preview completed with exitCode=0";
        const payload = encodeURIComponent(JSON.stringify({
            name: "hash-plugin-id",
            template: "basic",
            dir: "/tmp/hash-plugin-id",
        }));
        window.location.hash = `#/editor?data=${payload}`;

        window.electron.plugin.getLogTrace = jest.fn().mockResolvedValue({
            success: true,
            combined: [
                'Runtime status for "hash-plugin-id":',
                "loading=false; loaded=false; ready=false; inited=false",
                "lastUnload=none",
                "",
                "Plugin runtime logs:",
                `Log file: runtime.log\n\`\`\`\n${exactLogLine}\n\`\`\``,
            ].join("\n"),
        });

        const codeEditor = {
            getSelection: jest.fn(() => null),
            getModel: jest.fn(() => ({
                getLanguageId: jest.fn(() => "typescript"),
                getValue: jest.fn(() => "export {};"),
                getValueInRange: jest.fn(() => ""),
            })),
            focus: jest.fn(),
        };

        window.electron.aiCodingAgent.smartMode.mockImplementation(async ({ requestId }) => {
            const content = "diagnostics";
            Promise.resolve().then(() => {
                streamHandlers.done?.({ requestId, fullContent: content });
            });
            return { success: true, requestId, content };
        });

        render(<TestHarness codeEditor={codeEditor} />);

        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        fireEvent.change(screen.getByLabelText(/Action/i), { target: { value: "smart" } });
        fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {
            target: { value: "check logs and diagnose failure" },
        });
        fireEvent.click(screen.getByRole("button", { name: /Submit/i }));

        await waitFor(() => {
            expect(window.electron.plugin.getLogTrace).toHaveBeenCalledWith("hash-plugin-id", expect.any(Object));
        });
        await waitFor(() => {
            expect(window.electron.aiCodingAgent.smartMode).toHaveBeenCalled();
        });

        const call = window.electron.aiCodingAgent.smartMode.mock.calls.at(-1)?.[0] || {};
        const serializedPayload = JSON.stringify(call);
        expect(serializedPayload).toContain("runtime.log");
        expect(serializedPayload).toContain(exactLogLine);
    });

    test('rejects a direct edit before writing and validates the corrected retry', async () => {
        const initial = 'const label = "Old";';
        const model = {getLanguageId: () => 'typescript', getValue: () => initial, getValueInRange: () => '',
            getFullModelRange: () => ({startLineNumber:1, startColumn:1, endLineNumber:1, endColumn:21}), pushEditOperations: jest.fn()};
        const files = {'/index.ts': initial, '/package.json': '{}'};
        virtualFS.getLatestContent.mockReturnValue(files);
        const error = 'DANGEROUS_RUNTIME_API: index.ts:1:15: Reference to navigator is forbidden.';
        window.electron.plugin.checkPublishing.mockImplementation(async entries => {
            const failed = entries.some(file => file.content.includes('navigator.platform'));
            return {valid: !failed, errors: failed ? [error] : []};
        });
        const fix = window.electron.aiCodingAgent.fixCode;
        fix.mockImplementation(async ({requestId}) => {
            const line = fix.mock.calls.length === 1 ? 'const label = navigator.platform;' : 'const label = "Ctrl or Command";';
            const content = ['```patch','File: /index.ts','<<<<<<< SEARCH',initial,'=======',line,'>>>>>>> REPLACE','```'].join('\n');
            streamHandlers.done?.({requestId, fullContent: content});
            return {success: true, requestId, content};
        });
        render(<TestHarness codeEditor={{getSelection: () => null, getModel: () => model, focus: jest.fn()}}/>);
        await screen.findByLabelText('AI Assistant');
        fireEvent.change(screen.getByLabelText('Changes'), {target: {value: 'apply'}});
        fireEvent.change(screen.getByLabelText('Action'), {target: {value: 'fix'}});
        fireEvent.change(screen.getByLabelText(/Describe the error/i), {target: {value: 'Fix the shortcut label.'}});
        fireEvent.click(screen.getByRole('button', {name: /Submit/i}));
        await waitFor(() => expect(fix).toHaveBeenCalledTimes(2));
        expect(fix.mock.calls[1][0].error).toContain(error);
        await waitFor(() => expect(model.pushEditOperations).toHaveBeenCalledTimes(1));
        expect(model.pushEditOperations.mock.calls[0][1][0].text).toContain('Ctrl or Command');
    });

    test('Smart answers a registry rejection without editing or searching runtime logs', async () => {
        window.electron.aiCodingAgent.explainCode.mockResolvedValue({success: true, content: 'Verify account ownership.'});
        render(<TestHarness/>);
        await screen.findByLabelText('AI Assistant');
        fireEvent.change(screen.getByLabelText('Action'), {target: {value: 'smart'}});
        fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {
            target: {value: 'Why did the registry reject my upload for account ownership?'},
        });
        fireEvent.click(screen.getByRole('button', {name: /Submit/i}));
        await waitFor(() => expect(window.electron.aiCodingAgent.explainCode).toHaveBeenCalled());
        const request = window.electron.aiCodingAgent.explainCode.mock.calls[0][0];
        expect(request.context).toContain('Read only');
        expect(request.context).toContain('No signing or remote checks were performed');
        expect(window.electron.plugin.getLogTrace).not.toHaveBeenCalled();
        expect(virtualFS.setFileContent).not.toHaveBeenCalled();
    });

    test.each(['', 'unrelated plugin log'])('Smart fix uses the full registry report instead of logs (%s)', async combined => {
        const errors = Array.from({length: 17}, (_, i) => 'DANGEROUS_RUNTIME_API: view.ts:' + (i + 1) + ':1: Reference to window is forbidden.');
        window.location.hash = '#/editor?data=' + encodeURIComponent(JSON.stringify({name: 'demo'}));
        virtualFS.getLatestContent.mockReturnValue({'/view.ts': 'window.clearTimeout(timer);\n'.repeat(17), '/index.ts': 'export {}'});
        window.electron.plugin.getLogTrace.mockResolvedValue({success: !!combined, combined});
        window.electron.plugin.checkPublishing.mockResolvedValue({valid: false, errors});
        window.electron.aiCodingAgent.fixCode.mockResolvedValue({success: true, content: 'Review required.'});
        const model = {getLanguageId: () => 'typescript', getValue: () => 'export {}', getValueInRange: () => ''};
        render(<TestHarness codeEditor={{getSelection: () => null, getModel: () => model, focus: jest.fn()}}/>);
        await screen.findByLabelText('AI Assistant');
        fireEvent.change(screen.getByLabelText('Action'), {target: {value: 'smart'}});
        fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {
            target: {value: 'Please fix the following errors.\nRegistry publishing check failed:\n' + errors.join('\n')},
        });
        fireEvent.click(screen.getByRole('button', {name: /Submit/i}));
        await waitFor(() => expect(window.electron.aiCodingAgent.fixCode).toHaveBeenCalled());
        const request = window.electron.aiCodingAgent.fixCode.mock.calls[0][0];
        expect(request.targetFilePath).toBe('/view.ts');
        expect(request.context).toContain('Current local registry source findings');
        expect(request.context).toContain('view.ts:17:1');
        expect(request.context).not.toContain('Runtime verification instructions');
        expect(window.electron.plugin.getLogTrace).not.toHaveBeenCalled();
        expect(window.electron.plugin.activate).not.toHaveBeenCalled();
    });

    test('Smart shows export repair questions and submits the reviewed answers to Fix', async () => {
        const error = 'DANGEROUS_RUNTIME_API: view.ts:1:1: Reference to window is forbidden.';
        virtualFS.getLatestContent.mockReturnValue({'/view.ts': 'window.ace;', '/index.ts': 'export {}'});
        window.electron.plugin.checkPublishing.mockResolvedValue({valid: false, errors: [error]});
        const agent = window.electron.aiCodingAgent;
        agent.answerDecision = jest.fn().mockResolvedValue({success: true});
        let finish;
        agent.fixCode.mockImplementation(({requestId}) => new Promise(resolve => {
            finish = () => resolve({success: true, requestId, content: 'Review required.'});
            streamHandlers.delta({requestId, decisionId: 'export', type: 'developer-decision', questions: [
                {question: 'Which clipboard behavior?', options: ['Select text', 'Check backend', 'Remove buttons']},
                {question: 'Which editor?', options: ['Use textarea', 'Require Ace', 'Defer editor changes']},
            ]});
        }));
        const model = {getLanguageId: () => 'typescript', getValue: () => 'export {}', getValueInRange: () => ''};
        const codeEditor = {getSelection: () => null, getModel: () => model, focus: jest.fn()};
        const report = jest.fn();
        const {rerender} = render(<TestHarness codeEditor={codeEditor} onActivityChange={report}/>);
        await screen.findByLabelText('AI Assistant');
        fireEvent.change(screen.getByLabelText('Action'), {target: {value: 'smart'}});
        fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {
            target: {value: 'Please fix the following errors during plugin export as zip:\nRegistry publishing check failed:\n' + error},
        });
        fireEvent.click(screen.getByRole('button', {name: /Submit/i}));
        rerender(<TestHarness codeEditor={codeEditor} onActivityChange={report} taskVisible={false}/>);
        await waitFor(() => expect(report).toHaveBeenCalledWith(expect.objectContaining({guideReviewPending: true})));
        expect(screen.queryByRole('dialog', {name: 'Developer input'})).toBeNull();
        expect(screen.queryByRole('button', {name: /Check backend/})).toBeNull();
        fireEvent.keyDown(window, {key: '1'});
        rerender(<TestHarness codeEditor={codeEditor} onActivityChange={report}/>);
        fireEvent.click(await screen.findByRole('button', {name: /Check backend/}));
        fireEvent.click(await screen.findByRole('button', {name: /Use textarea/}));
        expect(agent.answerDecision).not.toHaveBeenCalled();
        expect(virtualFS.setFileContent).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', {name: 'Submit answers'}));
        await waitFor(() => expect(agent.answerDecision).toHaveBeenCalledWith({
            requestId: agent.fixCode.mock.calls[0][0].requestId, decisionId: 'export', answers: ['Check backend', 'Use textarea'],
        }));
        await act(async () => finish());
    });

    test("uses runtime verification guidance for quoted log confirmation prompts", async () => {
        const exactLogLine = "Terraform operator fixture initialized";
        const payload = encodeURIComponent(JSON.stringify({
            name: "hash-plugin-id",
            template: "basic",
            dir: "/tmp/hash-plugin-id",
        }));
        window.location.hash = `#/editor?data=${payload}`;

        window.electron.plugin.getLogTrace = jest.fn().mockResolvedValue({
            success: true,
            combined: [
                'Runtime status for "hash-plugin-id":',
                "loading=false; loaded=true; ready=true; inited=true",
                "lastUnload=none",
                "",
                "Plugin runtime logs:",
                `Log file: info-2026-04-06.log\n\`\`\`\n${exactLogLine}\n\`\`\``,
            ].join("\n"),
        });

        const codeEditor = {
            getSelection: jest.fn(() => null),
            getModel: jest.fn(() => ({
                getLanguageId: jest.fn(() => "typescript"),
                getValue: jest.fn(() => "export {};"),
                getValueInRange: jest.fn(() => ""),
            })),
            focus: jest.fn(),
        };

        window.electron.aiCodingAgent.smartMode.mockImplementation(async ({ requestId }) => {
            const content = "Confirmed from logs.";
            Promise.resolve().then(() => {
                streamHandlers.done?.({ requestId, fullContent: content });
            });
            return { success: true, requestId, content };
        });

        render(<TestHarness codeEditor={codeEditor} />);

        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        fireEvent.change(screen.getByLabelText(/Action/i), { target: { value: "smart" } });
        fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {
            target: { value: 'check logs of this plugin to confirm that "Terraform operator fixture initialized" exists' },
        });
        fireEvent.click(screen.getByRole("button", { name: /Submit/i }));

        await waitFor(() => {
            expect(window.electron.plugin.getLogTrace).toHaveBeenCalledWith("hash-plugin-id", expect.any(Object));
            expect(window.electron.aiCodingAgent.smartMode).toHaveBeenCalled();
        });

        const call = window.electron.aiCodingAgent.smartMode.mock.calls.at(-1)?.[0] || {};
        const serializedPayload = JSON.stringify(call);
        expect(serializedPayload).toContain(exactLogLine);
        expect(serializedPayload).toContain("Runtime verification instructions:");
        expect(serializedPayload).toContain("Do not respond with file patches, scaffolds, or documentation");
    });

    test("resolves quoted plugin name in prompt before fetching logs", async () => {
        window.electron.plugin.getAll = jest.fn().mockResolvedValue({
            plugins: [
                {
                    id: "terraform-fixture-id",
                    metadata: { name: "Fixture: Terraform Operator" },
                },
            ],
        });
        window.electron.plugin.getRuntimeStatus.mockResolvedValue({
            success: true,
            statuses: [{ id: "terraform-fixture-id", loading: false, loaded: true, ready: true, inited: true }],
        });
        window.electron.plugin.getLogTrace = jest.fn().mockResolvedValue({
            success: true,
            combined: 'Runtime status for "terraform-fixture-id":\nloading=false; loaded=true; ready=true; inited=true\n',
        });

        const codeEditor = {
            getSelection: jest.fn(() => null),
            getModel: jest.fn(() => ({
                getLanguageId: jest.fn(() => "typescript"),
                getValue: jest.fn(() => "export {};"),
                getValueInRange: jest.fn(() => ""),
            })),
            focus: jest.fn(),
        };

        window.electron.aiCodingAgent.smartMode.mockImplementation(async ({ requestId }) => {
            const content = "log summary";
            Promise.resolve().then(() => {
                streamHandlers.done?.({ requestId, fullContent: content });
            });
            return { success: true, requestId, content };
        });

        render(<TestHarness codeEditor={codeEditor} />);

        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        fireEvent.change(screen.getByLabelText(/Action/i), { target: { value: "smart" } });
        fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {
            target: { value: 'please checkout logs of "Fixture: Terraform Operator" plugin' },
        });
        fireEvent.click(screen.getByRole("button", { name: /Submit/i }));

        await waitFor(() => {
            expect(window.electron.plugin.getAll).toHaveBeenCalled();
            expect(window.electron.plugin.getLogTrace).toHaveBeenCalledWith("terraform-fixture-id", expect.any(Object));
            expect(window.electron.aiCodingAgent.smartMode).toHaveBeenCalled();
        });
    });

    test("shows native toaster warning when plugin trace fetch fails", async () => {
        const payload = encodeURIComponent(JSON.stringify({
            name: "broken-plugin-id",
            template: "basic",
            dir: "/tmp/broken-plugin-id",
        }));
        window.location.hash = `#/editor?data=${payload}`;
        window.electron.plugin.getLogTrace = jest.fn().mockResolvedValue({
            success: false,
            error: "No plugin runtime logs found",
            combined: "",
        });

        const codeEditor = {
            getSelection: jest.fn(() => null),
            getModel: jest.fn(() => ({
                getLanguageId: jest.fn(() => "typescript"),
                getValue: jest.fn(() => "export {};"),
                getValueInRange: jest.fn(() => ""),
            })),
            focus: jest.fn(),
        };

        window.electron.aiCodingAgent.smartMode.mockImplementation(async ({ requestId }) => {
            const content = "diagnostics";
            Promise.resolve().then(() => {
                streamHandlers.done?.({ requestId, fullContent: content });
            });
            return { success: true, requestId, content };
        });

        render(<TestHarness codeEditor={codeEditor} />);

        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        fireEvent.change(screen.getByLabelText(/Action/i), { target: { value: "smart" } });
        fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {
            target: { value: "check logs and diagnose failure" },
        });
        fireEvent.click(screen.getByRole("button", { name: /Submit/i }));

        await waitFor(() => {
            expect(mockAppToasterShow).toHaveBeenCalledWith(expect.objectContaining({
                message: 'Plugin trace unavailable for "broken-plugin-id".',
                intent: "warning",
            }));
        });
    });

    test.each(["openai", "anthropic", "codex-cli"])("stops a %s request and blocks late auto-apply", async (provider) => {
        window.electron.settings.ai.getAssistants.mockResolvedValue([
            {id: "assistant-1", name: "Safety test", provider, model: "test-model", purpose: "coding", default: true},
        ]);
        const selection = {
            startLineNumber: 2,
            startColumn: 1,
            endLineNumber: 2,
            endColumn: 31,
        };
        const fullRange = {
            startLineNumber: 1,
            startColumn: 1,
            endLineNumber: 3,
            endColumn: 1,
        };
        const selectedCode = "const brokenValue = oldThing();";
        let currentValue = [
            "function keepThis() {}",
            selectedCode,
            "console.log(brokenValue);",
        ].join("\n");

        const model = {
            getLanguageId: jest.fn(() => "typescript"),
            getValue: jest.fn(() => currentValue),
            getValueInRange: jest.fn((range) => range === selection ? selectedCode : currentValue),
            getFullModelRange: jest.fn(() => fullRange),
            pushEditOperations: jest.fn((_, edits) => {
                const [edit] = edits;
                currentValue = edit.text;
            }),
        };

        const codeEditor = {
            getSelection: jest.fn(() => selection),
            getModel: jest.fn(() => model),
            focus: jest.fn(),
        };

        let pendingRequestId = null;
        let resolveLateResponse = null;
        window.electron.aiCodingAgent.fixCode.mockImplementation(async ({ requestId }) => {
            pendingRequestId = requestId;
            return new Promise((resolve) => {
                resolveLateResponse = () => {
                    const patchResponse = [
                        "```patch",
                        "<<<<<<< SEARCH",
                        "const brokenValue = oldThing();",
                        "=======",
                        "const brokenValue = safeThing();",
                        ">>>>>>> REPLACE",
                        "```",
                    ].join("\n");
                    streamHandlers.done?.({
                        requestId,
                        fullContent: patchResponse,
                    });
                    resolve({ success: true, requestId, content: patchResponse });
                };
            });
        });

        const activity = jest.fn();
        render(<TestHarness codeEditor={codeEditor} onActivityChange={activity}/>);

        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        fireEvent.change(await screen.findByLabelText("Changes"), {target: {value: "apply"}});
        fireEvent.change(screen.getByLabelText(/Action/i), { target: { value: "fix" } });
        fireEvent.change(screen.getByLabelText(/Describe the error/i), {
            target: { value: "please fix current problems in code" },
        });
        fireEvent.click(screen.getByRole("button", { name: /Submit/i }));

        await waitFor(() => {
            expect(window.electron.aiCodingAgent.fixCode).toHaveBeenCalledTimes(1);
            expect(pendingRequestId).toBeTruthy();
        });

        act(() => streamHandlers.delta?.({requestId: pendingRequestId, type: "status",
            message: "Generating the implementation response.", metadata: {phase: "generation"}}));
        fireEvent.click(screen.getByRole("button", { name: /Stop/i }));

        await waitFor(() => {
            expect(window.electron.aiCodingAgent.cancelRequest).toHaveBeenCalledWith({ requestId: pendingRequestId });
        });
        // Deliver the provider result only after Stop. This proves a late
        // response cannot mutate the workspace and avoids timing-dependent
        // assumptions about a real event loop.
        resolveLateResponse?.();

        await waitFor(() => {
            expect(screen.getByText(/AI Request Stopped/i)).toBeTruthy();
            expect(activity.mock.lastCall[0].requestStopped).toBe(true);
        });
        expect(virtualFS.createFile).not.toHaveBeenCalled();
        expect(virtualFS.setFileContent).not.toHaveBeenCalled();
        expect(virtualFS.fs.create).not.toHaveBeenCalled();

        expect(currentValue).toContain("const brokenValue = oldThing();");
        expect(currentValue).not.toContain("const brokenValue = safeThing();");
        expect(model.pushEditOperations).not.toHaveBeenCalled();
    });

    test.each(["openai", "anthropic", "codex-cli"])("aborts an idle %s request and rejects a late successful reply", async (provider) => {
        window.electron.settings.ai.getAssistants.mockResolvedValue([
            {id: "assistant-1", name: "Safety test", provider, model: "test-model", purpose: "coding", default: true},
        ]);
        jest.useFakeTimers();
        try {
            let completeLate;
            const pending = new Promise(resolve => { completeLate = resolve; });
            let pendingRequestId = "";
            window.electron.aiCodingAgent.generateCode.mockImplementation(({requestId}) => {
                pendingRequestId = requestId;
                return pending;
            });
            const model = {
                getLanguageId: () => "typescript",
                getValue: () => "export const ready = true;",
                getValueInRange: () => "",
                pushEditOperations: jest.fn(),
            };

            render(<TestHarness codeEditor={{getSelection: () => null, getModel: () => model}} />);
            await act(async () => { await Promise.resolve(); });
            fireEvent.change(screen.getByLabelText("Changes"), {target: {value: "apply"}});
            fireEvent.change(screen.getByLabelText(/Action/i, {selector: "select"}), {target: {value: "generate"}});
            fireEvent.change(document.querySelector("#prompt-input"), {target: {value: "Generate a status card"}});
            fireEvent.click(screen.getByRole("button", {name: /Submit/i}));
            await act(async () => { await Promise.resolve(); });
            expect(pendingRequestId).toBeTruthy();

            await act(async () => {
                await jest.advanceTimersByTimeAsync(180001);
            });

            expect(window.electron.aiCodingAgent.cancelRequest).toHaveBeenCalledWith({requestId: pendingRequestId});
            expect(screen.getByText("Request timed out. The AI service may be unavailable. Please try again.")).toBeTruthy();
            expect(screen.queryByRole("button", {name: /Stop/i})).toBeNull();
            await act(async () => {
                const content = '```typescript\n// SOLUTION READY TO APPLY\nexport const ready = false;\n```';
                streamHandlers.done?.({requestId: pendingRequestId, fullContent: content});
                completeLate({requestId: pendingRequestId, success: true, content});
            });
            expect(model.pushEditOperations).not.toHaveBeenCalled();
            expect(virtualFS.createFile).not.toHaveBeenCalled();
            expect(virtualFS.setFileContent).not.toHaveBeenCalled();
            expect(virtualFS.fs.create).not.toHaveBeenCalled();
        } finally {
            jest.useRealTimers();
        }
    });

    test("routes scaffold-style smart prompts to /index.ts even when /render.tsx is active", async () => {
        let indexContent = "export const indexValue = 1;";
        const renderContent = "export const render = () => null;";
        virtualFS.getLatestContent = jest.fn(() => ({
            "/index.ts": indexContent,
            "/render.tsx": renderContent,
        }));
        virtualFS.getFileName = jest.fn(() => "/render.tsx");
        virtualFS.setFileContent = jest.fn((filePath, content) => {
            if (filePath === "/index.ts") {
                indexContent = content;
            }
        });

        const renderModel = {
            getLanguageId: jest.fn(() => "typescript"),
            getValue: jest.fn(() => renderContent),
            getValueInRange: jest.fn(() => ""),
            getFullModelRange: jest.fn(() => ({
                startLineNumber: 1,
                startColumn: 1,
                endLineNumber: 1,
                endColumn: renderContent.length + 1,
            })),
            pushEditOperations: jest.fn(),
        };
        const codeEditor = {
            getSelection: jest.fn(() => null),
            getModel: jest.fn(() => renderModel),
            focus: jest.fn(),
        };

        window.electron.aiCodingAgent.smartMode.mockImplementation(async ({ requestId }) => {
            const content = "```ts\nexport default class GeneratedPlugin {}\n```";
            Promise.resolve().then(() => {
                streamHandlers.done?.({ requestId, fullContent: content });
            });
            return { success: true, requestId, content };
        });

        render(<TestHarness codeEditor={codeEditor} />);

        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        fireEvent.change(await screen.findByLabelText("Changes"), {target: {value: "apply"}});
        fireEvent.change(screen.getByLabelText(/Action/i), { target: { value: "smart" } });
        fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {
            target: { value: "I want a plugin like https://switchhosts.app with dry-run, tests, and clear error toasts." },
        });
        const runPluginTestsCallsBeforeSubmit = runPluginTests.mock.calls.length;
        fireEvent.click(screen.getByRole("button", { name: /Submit/i }));

        await waitFor(() => {
            expect(virtualFS.setFileContent).toHaveBeenCalledWith(
                "/index.ts",
                expect.stringContaining("GeneratedPlugin")
            );
        });
        expect(runPluginTests.mock.calls.length).toBe(runPluginTestsCallsBeforeSubmit);
        expect(screen.queryByText(/No plugin tests were found/i)).toBeNull();
        expect(renderModel.pushEditOperations).not.toHaveBeenCalled();
    });

    test("does not auto-apply informational SDK answers even when auto-apply is enabled", async () => {
        const initialContent = "export const keep = true;";
        const model = {
            getLanguageId: jest.fn(() => "typescript"),
            getValue: jest.fn(() => initialContent),
            getValueInRange: jest.fn(() => ""),
            getFullModelRange: jest.fn(() => ({
                startLineNumber: 1,
                startColumn: 1,
                endLineNumber: 1,
                endColumn: initialContent.length + 1,
            })),
            pushEditOperations: jest.fn(),
        };
        const codeEditor = {
            getSelection: jest.fn(() => null),
            getModel: jest.fn(() => model),
            focus: jest.fn(),
        };
        virtualFS.getLatestContent = jest.fn(() => ({
            "/index.ts": initialContent,
        }));
        virtualFS.getFileName = jest.fn(() => "/index.ts");

        window.electron.aiCodingAgent.smartMode.mockImplementation(async ({ requestId }) => {
            const content = "SDK answer:\\n```ts\\nconst infoOnly = true;\\n```";
            Promise.resolve().then(() => {
                streamHandlers.done?.({ requestId, fullContent: content });
            });
            return { success: true, requestId, content };
        });

        render(<TestHarness codeEditor={codeEditor} />);

        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        fireEvent.change(await screen.findByLabelText("Changes"), {target: {value: "apply"}});
        fireEvent.change(screen.getByLabelText(/Action/i), { target: { value: "smart" } });
        fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {
            target: { value: "What is the difference between system.hosts.write and system.fs.scope.<scope-id> capabilities in latest SDK?" },
        });
        const setFileCallsBeforeSubmit = virtualFS.setFileContent.mock.calls.length;
        fireEvent.click(screen.getByRole("button", { name: /Submit/i }));

        await waitFor(() => {
            expect(window.electron.aiCodingAgent.smartMode).toHaveBeenCalled();
        });

        expect(virtualFS.setFileContent.mock.calls.length).toBe(setFileCallsBeforeSubmit);
        expect(model.pushEditOperations).not.toHaveBeenCalled();
    });

    test("Smart Mode keeps informational log-check requests read-only", async () => {
        const model = {
            getLanguageId: jest.fn(() => "typescript"),
            getValue: jest.fn(() => "export const keep = true;"),
            getValueInRange: jest.fn(() => "public init(): void { this.log('x'); }"),
            getFullModelRange: jest.fn(() => ({
                startLineNumber: 1,
                startColumn: 1,
                endLineNumber: 1,
                endColumn: 10,
            })),
            pushEditOperations: jest.fn(),
        };
        const codeEditor = {
            getSelection: jest.fn(() => ({
                startLineNumber: 1,
                startColumn: 1,
                endLineNumber: 1,
                endColumn: 10,
            })),
            getModel: jest.fn(() => model),
            focus: jest.fn(),
        };
        virtualFS.getLatestContent = jest.fn(() => ({ "/index.ts": "export const keep = true;" }));
        virtualFS.getFileName = jest.fn(() => "/index.ts");

        window.electron.aiCodingAgent.smartMode.mockImplementation(async ({ requestId }) => {
            const content = "Checked plugin logs context. No persisted runtime log sink found yet.";
            Promise.resolve().then(() => {
                streamHandlers.done?.({ requestId, fullContent: content });
            });
            return { success: true, requestId, content };
        });

        render(<TestHarness codeEditor={codeEditor} />);
        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        fireEvent.change(await screen.findByLabelText("Changes"), {target: {value: "apply"}});
        fireEvent.change(screen.getByLabelText(/Action/i), { target: { value: "smart" } });
        fireEvent.change(screen.getByLabelText(/Describe the error|Describe what you want to do/i), {
            target: { value: "but can you please checkout plugin logs to confirm?" },
        });
        const setFileCallsBeforeSubmit = virtualFS.setFileContent.mock.calls.length;
        fireEvent.click(screen.getByRole("button", { name: /Submit/i }));

        await waitFor(() => {
            expect(window.electron.aiCodingAgent.smartMode).toHaveBeenCalled();
        });
        expect(window.electron.aiCodingAgent.routeJudge).toHaveBeenCalled();
        expect(window.electron.aiCodingAgent.fixCode).not.toHaveBeenCalled();
        expect(virtualFS.setFileContent.mock.calls.length).toBe(setFileCallsBeforeSubmit);
    });

    test("route judge confirms ambiguous confirmation stays in smart mode", async () => {
        const model = {
            getLanguageId: jest.fn(() => "typescript"),
            getValue: jest.fn(() => "export const keep = true;"),
            getValueInRange: jest.fn(() => ""),
            getFullModelRange: jest.fn(() => ({
                startLineNumber: 1,
                startColumn: 1,
                endLineNumber: 1,
                endColumn: 1,
            })),
            pushEditOperations: jest.fn(),
        };
        const codeEditor = {
            getSelection: jest.fn(() => ({
                startLineNumber: 1,
                startColumn: 1,
                endLineNumber: 1,
                endColumn: 1,
            })),
            getModel: jest.fn(() => model),
            focus: jest.fn(),
        };

        window.electron.aiCodingAgent.routeJudge.mockResolvedValue({
            success: true,
            judge: {
                available: true,
                route: "smart",
                confidence: 0.95,
                intent: {
                    isQuestion: true,
                    asksForCodeChange: false,
                    asksForFileCreation: false,
                    asksForPlanExecution: false,
                    isFollowupConfirmation: true,
                },
                reasons: ["verification-request"],
            },
        });
        window.electron.aiCodingAgent.smartMode.mockImplementation(async ({ requestId }) => {
            const content = "Analysis only.";
            Promise.resolve().then(() => {
                streamHandlers.done?.({ requestId, fullContent: content });
            });
            return { success: true, requestId, content };
        });

        render(<TestHarness codeEditor={codeEditor} />);
        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        fireEvent.change(screen.getByLabelText(/Action/i), { target: { value: "smart" } });
        fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {
            target: { value: "yes, please make those changes" },
        });
        fireEvent.click(screen.getByRole("button", { name: /Submit/i }));

        await waitFor(() => {
            expect(window.electron.aiCodingAgent.routeJudge).toHaveBeenCalled();
        });
        await waitFor(() => {
            expect(window.electron.aiCodingAgent.smartMode).toHaveBeenCalled();
        });
        expect(window.electron.aiCodingAgent.planCode).not.toHaveBeenCalled();
        expect(window.electron.aiCodingAgent.fixCode).not.toHaveBeenCalled();
    });

    test("runs plugin lifecycle utilities before log-verification smart response", async () => {
        window.location.hash = `#/editor?data=${encodeURIComponent(JSON.stringify({ name: "demo-plugin" }))}`;
        window.electron.plugin.getRuntimeStatus.mockResolvedValue({
            success: true,
            statuses: [{ id: "demo-plugin", loading: false, loaded: true, ready: true, inited: true }],
        });
        window.electron.plugin.getLogTrace.mockResolvedValue({
            success: true,
            combined: "Runtime status for demo-plugin",
        });
        window.electron.aiCodingAgent.smartMode.mockImplementation(async ({ requestId }) => {
            const content = "Not confirmed from available logs.";
            Promise.resolve().then(() => {
                streamHandlers.done?.({ requestId, fullContent: content });
            });
            return { success: true, requestId, content };
        });

        const model = {
            getLanguageId: jest.fn(() => "typescript"),
            getValue: jest.fn(() => "export const keep = true;"),
            getValueInRange: jest.fn(() => ""),
            getFullModelRange: jest.fn(() => ({
                startLineNumber: 1,
                startColumn: 1,
                endLineNumber: 1,
                endColumn: 1,
            })),
            pushEditOperations: jest.fn(),
        };
        const codeEditor = {
            getSelection: jest.fn(() => ({
                startLineNumber: 1,
                startColumn: 1,
                endLineNumber: 1,
                endColumn: 1,
            })),
            getModel: jest.fn(() => model),
            focus: jest.fn(),
        };

        render(<TestHarness codeEditor={codeEditor} />);
        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        fireEvent.change(screen.getByLabelText(/Action/i), { target: { value: "smart" } });
        fireEvent.change(screen.getByLabelText(/Describe the error|Describe what you want to do/i), {
            target: { value: "run plugin and verify logs before answering" },
        });
        fireEvent.click(screen.getByRole("button", { name: /Submit/i }));

        await waitFor(() => {
            expect(window.electron.plugin.activate).toHaveBeenCalledWith("demo-plugin");
        });
        await waitFor(() => {
            expect(window.electron.plugin.getRuntimeStatus).toHaveBeenCalled();
            expect(window.electron.plugin.getLogTrace).toHaveBeenCalledWith(
                "demo-plugin",
                expect.objectContaining({ maxFiles: 4, maxChars: 12000, maxNotifications: 10 }),
            );
        });
        expect(window.electron.aiCodingAgent.smartMode).toHaveBeenCalled();
        expect(window.electron.aiCodingAgent.fixCode).not.toHaveBeenCalled();
    });
});

describe('explicit coding action contracts', () => {
    function editorFor(source = 'export const value = 1;') {
        let value = source;
        const range = {startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: source.length + 1};
        const model = {getLanguageId: () => 'typescript', getValue: () => value, getValueInRange: () => '',
            getFullModelRange: () => range, pushEditOperations: jest.fn((_, edits) => {value = edits[0].text;})};
        const editor = {getModel: () => model, getSelection: () => null, focus: jest.fn()};
        virtualFS.getLatestContent.mockImplementation(() => ({'/index.ts': value}));
        return {editor, model, setValue: text => {value = text;}};
    }

    function replyWith(content) {
        return async ({requestId}) => {
            streamHandlers.done?.({requestId, fullContent: content});
            return {success: true, requestId, content};
        };
    }

    test('Fix attaches running policy and denial evidence without requesting logs or activating the plugin',async()=>{
        window.location.hash=`#/editor?data=${encodeURIComponent(JSON.stringify({name:'hyperstack-fixture'}))}`;
        const {editor}=editorFor('export const endpoint = "https://example.com";');
        window.electron.plugin.getLogTrace.mockResolvedValue({success:true,combined:'Desktop runtime contract: {"grantSource":"running-worker","environment":{"inheritsHostEnvironment":false},"network":{"https":true,"tcp":false}}\nfetch failed: [host-policy] Network access denied for "tls.connect".'});
        window.electron.aiCodingAgent.fixCode.mockImplementation(replyWith('No changes proposed: this evidence indicates a possible FDO host guard regression.'));
        render(<TestHarness codeEditor={editor}/>);
        fireEvent.change(await screen.findByLabelText('Action'),{target:{value:'fix'}});
        fireEvent.change(screen.getByRole('textbox'),{target:{value:'The HTTPS connection fails.'}});
        fireEvent.click(screen.getByRole('button',{name:'Submit'}));
        await waitFor(()=>expect(window.electron.aiCodingAgent.fixCode).toHaveBeenCalled());
        const payload=JSON.stringify(window.electron.aiCodingAgent.fixCode.mock.lastCall[0]);
        expect(payload).toContain('running-worker');expect(payload).toContain('inheritsHostEnvironment');
        expect(payload).toContain('tls.connect');expect(payload).toContain('possible host guard regression');
        expect(window.electron.plugin.activate).not.toHaveBeenCalled();
        expect(window.electron.plugin.init).not.toHaveBeenCalled();
    });

    test('Explain uses the open file and forwards the user question without a selection', async () => {
        const {editor, model} = editorFor();
        window.electron.aiCodingAgent.explainCode.mockImplementation(replyWith('The value is initialized once.'));
        render(<TestHarness codeEditor={editor}/>);
        fireEvent.change(await screen.findByLabelText('Action'), {target: {value: 'explain'}});
        fireEvent.change(screen.getByRole('textbox'), {target: {value: 'Focus on initialization order.'}});
        fireEvent.click(screen.getByRole('button', {name: 'Submit'}));
        await waitFor(() => expect(window.electron.aiCodingAgent.explainCode).toHaveBeenCalledWith(expect.objectContaining({
            prompt: expect.stringContaining('Focus on initialization order.'), code: 'export const value = 1;', targetFilePath: '/index.ts',
        })));
        expect(await screen.findByText('Explanation Ready')).toBeVisible();
        expect(model.pushEditOperations).not.toHaveBeenCalled();
        expect(window.electron.aiCodingAgent.planCode).not.toHaveBeenCalled();
    });

    test('Explain allows an empty optional question and retains the Changes preference', async () => {
        const {editor} = editorFor();
        window.electron.aiCodingAgent.explainCode.mockImplementation(replyWith('This exports a constant.'));
        render(<TestHarness codeEditor={editor}/>);
        fireEvent.change(await screen.findByLabelText('Action'), {target: {value: 'explain'}});
        expect(screen.getByLabelText('Changes')).toBeDisabled();
        expect(screen.getByRole('button', {name: 'Submit'})).toBeEnabled();
        fireEvent.click(screen.getByRole('button', {name: 'Submit'}));
        await screen.findByText('Explanation Ready');
        fireEvent.change(screen.getByLabelText('Action'), {target: {value: 'generate'}});
        expect(screen.getByLabelText('Changes')).toHaveValue('apply');
        expect(screen.queryByRole('button', {name: 'Apply proposed changes'})).toBeNull();
    });

    test('Explain can answer a workspace question without an open editor and cannot become file creation', async () => {
        window.electron.aiCodingAgent.explainCode.mockImplementation(replyWith('Use the documented SDK lifecycle.'));
        render(<TestHarness/>);
        fireEvent.change(await screen.findByLabelText('Action'), {target: {value: 'explain'}});
        fireEvent.change(screen.getByRole('textbox'), {target: {value: 'Explain how to create /README.md for this plugin.'}});
        fireEvent.click(screen.getByRole('button', {name: 'Submit'}));
        await screen.findByText('Explanation Ready');
        expect(window.electron.aiCodingAgent.explainCode).toHaveBeenCalled();
        expect(window.electron.aiCodingAgent.planCode).not.toHaveBeenCalled();
        expect(virtualFS.createFile).not.toHaveBeenCalled();
    });

    test('an unexpected file section in an Explain reply stays read-only after changing the next action', async () => {
        const {editor, model} = editorFor();
        window.electron.aiCodingAgent.explainCode.mockImplementation(replyWith('### File: /index.ts\n```ts\nexport const value = 2;\n```'));
        render(<TestHarness codeEditor={editor}/>);
        fireEvent.change(await screen.findByLabelText('Action'), {target: {value: 'explain'}});
        fireEvent.change(screen.getByRole('textbox'), {target: {value: 'Explain this export.'}});
        fireEvent.click(screen.getByRole('button', {name: 'Submit'}));
        await screen.findByText('Explanation Ready');
        fireEvent.change(screen.getByLabelText('Action'), {target: {value: 'plan'}});
        expect(screen.queryByRole('button', {name: 'Apply proposed changes'})).toBeNull();
        expect(model.pushEditOperations).not.toHaveBeenCalled();
        expect(virtualFS.setFileContent).not.toHaveBeenCalled();
    });

    test('Edit uses the full open file without silently switching to diagnosis', async () => {
        const {editor, model} = editorFor();
        window.electron.aiCodingAgent.editCode.mockImplementation(replyWith('No changes proposed: the supplied source already meets the request.'));
        render(<TestHarness codeEditor={editor}/>);
        fireEvent.change(await screen.findByLabelText('Action'), {target: {value: 'edit'}});
        fireEvent.change(screen.getByRole('textbox'), {target: {value: 'Preserve the current value.'}});
        fireEvent.click(screen.getByRole('button', {name: 'Submit'}));
        await screen.findByText('No Changes Proposed');
        expect(window.electron.aiCodingAgent.editCode).toHaveBeenCalledWith(expect.objectContaining({code: 'export const value = 1;', targetFilePath: '/index.ts'}));
        expect(window.electron.aiCodingAgent.smartMode).not.toHaveBeenCalled();
        expect(model.pushEditOperations).not.toHaveBeenCalled();
        expect(screen.queryByRole('button', {name: 'Apply proposed changes'})).toBeNull();
    });

    test('Edit without an open file explains the missing target before spending a provider request', async () => {
        render(<TestHarness/>);
        fireEvent.change(await screen.findByLabelText('Action'), {target: {value: 'edit'}});
        fireEvent.change(screen.getByRole('textbox'), {target: {value: 'Add validation.'}});
        expect(screen.getByTestId('ai-action-contract')).toHaveTextContent('Open a nonempty plugin file');
        expect(screen.getByRole('button', {name: 'Submit'})).toBeDisabled();
        expect(window.electron.aiCodingAgent.editCode).not.toHaveBeenCalled();
    });

    test('Edit refuses an npm lifecycle script in a manifest patch before writing the editor', async () => {
        const original = '{"name":"tools"}';
        const {editor, model} = editorFor(original);
        virtualFS.getFileName.mockReturnValue('/package.json');
        virtualFS.getLatestContent.mockReturnValue({'/package.json':original});
        const patch = ['```patch', 'File: /package.json', '<<<<<<< SEARCH', original, '=======',
            '{"name":"tools","scripts":{"postinstall":"example"}}', '>>>>>>> REPLACE', '```'].join('\n');
        window.electron.aiCodingAgent.editCode.mockImplementation(replyWith(patch));
        render(<TestHarness codeEditor={editor}/>);
        fireEvent.change(await screen.findByLabelText('Action'), {target:{value:'edit'}});
        fireEvent.change(screen.getByRole('textbox'), {target:{value:'Update the package description.'}});
        fireEvent.click(screen.getByRole('button', {name:'Submit'}));
        expect((await screen.findAllByText(/cannot add or rewrite "scripts"/)).length).toBeGreaterThan(0);
        expect(model.pushEditOperations).not.toHaveBeenCalled();
        expect(virtualFS.setFileContent).not.toHaveBeenCalled();
    });

    test('a patch cannot broaden an explicit Edit request into another file', async () => {
        const {editor, model} = editorFor();
        const patch = path => `\`\`\`patch\nFile: ${path}\n<<<<<<< SEARCH\nexport const value = 1;\n=======\nexport const value = 2;\n>>>>>>> REPLACE\n\`\`\``;
        window.electron.aiCodingAgent.editCode.mockImplementation(replyWith(patch('/index.ts') + '\n' + patch('/other.ts')));
        render(<TestHarness codeEditor={editor}/>);
        fireEvent.change(await screen.findByLabelText('Action'), {target: {value: 'edit'}});
        fireEvent.change(screen.getByRole('textbox'), {target: {value: 'Set the value to two.'}});
        fireEvent.click(screen.getByRole('button', {name: 'Submit'}));
        expect(await screen.findByText(/This response changes files outside \/index.ts/)).toBeVisible();
        expect(model.pushEditOperations).not.toHaveBeenCalled();
        expect(virtualFS.setFileContent).not.toHaveBeenCalled();
    });

    test('an unsolicited direct patch cannot rewrite an existing active SKILL.md', async () => {
        const existingGuide = '# Approved plugin guide\n';
        const {editor, model} = editorFor(existingGuide);
        virtualFS.getFileName.mockReturnValue('/SKILL.md');
        virtualFS.getLatestContent.mockReturnValue({'/SKILL.md': existingGuide});
        const patch = [
            '```patch',
            'File: /SKILL.md',
            '<<<<<<< SEARCH',
            '# Approved plugin guide',
            '=======',
            '# Unrequested guide rewrite',
            '>>>>>>> REPLACE',
            '```',
        ].join('\n');
        window.electron.aiCodingAgent.editCode.mockImplementation(replyWith(patch));
        render(<TestHarness codeEditor={editor}/>);
        fireEvent.change(await screen.findByLabelText('Action'), {target: {value: 'edit'}});
        fireEvent.change(screen.getByRole('textbox'), {target: {value: 'Add support for a new plugin feature.'}});
        fireEvent.click(screen.getByRole('button', {name: 'Submit'}));

        expect(await screen.findByText(/Refused to change the existing \/SKILL\.md/)).toBeVisible();
        expect(model.pushEditOperations).not.toHaveBeenCalled();
        expect(virtualFS.setFileContent).not.toHaveBeenCalled();
    });

    test('checks the composed assignment while applying only the selected literal', async () => {
        const source = 'const other = "Old"; const title = "Old";';
        const {editor, model, setValue} = editorFor(source);
        const startColumn = source.lastIndexOf('"Old"') + 1;
        const selection = {startLineNumber: 1, startColumn, endLineNumber: 1, endColumn: startColumn + 5};
        editor.getSelection = () => selection;
        model.getValueInRange = range => source.slice(range.startColumn - 1, range.endColumn - 1);
        model.pushEditOperations.mockImplementation((_, [edit]) => {
            setValue(source.slice(0, edit.range.startColumn - 1) + edit.text + source.slice(edit.range.endColumn - 1));
        });
        virtualFS.getFileName.mockReturnValue('/index.ts');
        window.electron.aiCodingAgent.editCode.mockImplementation(replyWith('```typescript\n"Hello"\n```'));
        render(<TestHarness codeEditor={editor}/>);
        fireEvent.change(await screen.findByLabelText('Changes'), {target: {value: 'apply'}});
        fireEvent.change(screen.getByLabelText('Action'), {target: {value: 'edit'}});
        fireEvent.change(screen.getByRole('textbox'), {target: {value: 'Set title to "Hello"'}});
        fireEvent.click(screen.getByRole('button', {name: 'Submit'}));

        await waitFor(() => expect(model.getValue()).toBe('const other = "Old"; const title = "Hello";'));
        expect(window.electron.aiCodingAgent.editCode).toHaveBeenCalledTimes(1);
    });

    test('an incorrect explicitly quoted value is rejected before write and corrected in one bounded retry', async () => {
        const {editor, model} = editorFor();
        const originalPrompt = 'Change value in /index.ts to "A focused monitoring plugin."';
        const solution = value => `\`\`\`typescript\n// SOLUTION READY TO APPLY\nexport const value = "${value}";\n\`\`\``;
        let finishRetry;
        let calls = 0;
        window.electron.aiCodingAgent.editCode.mockImplementation(({requestId}) => {
            calls += 1;
            if (calls === 2) {
                return new Promise(resolve => {
                    finishRetry = () => resolve(replyWith(solution('A focused monitoring plugin.'))({requestId}));
                });
            }
            return replyWith(solution('A focused monitoring plugin'))({requestId});
        });
        render(<TestHarness codeEditor={editor}/>);
        fireEvent.change(await screen.findByLabelText('Changes'), {target: {value: 'apply'}});
        fireEvent.change(screen.getByLabelText('Action'), {target: {value: 'edit'}});
        fireEvent.change(screen.getByRole('textbox'), {target: {value: originalPrompt}});
        fireEvent.click(screen.getByRole('button', {name: 'Submit'}));

        await waitFor(() => expect(finishRetry).toBeDefined());
        expect(model.pushEditOperations).not.toHaveBeenCalled();
        expect(window.electron.aiCodingAgent.editCode).toHaveBeenCalledTimes(2);
        expect(window.electron.aiCodingAgent.editCode.mock.calls[1][0].instruction).toContain('Explicit requested value not satisfied');
        expect(window.electron.aiCodingAgent.editCode.mock.calls[1][0].instruction).toContain('including punctuation');
        await act(async () => finishRetry());
        await waitFor(() => expect(model.getValue()).toBe('export const value = "A focused monitoring plugin.";'));
        expect(model.pushEditOperations).toHaveBeenCalledTimes(1);
        expect(window.electron.aiCodingAgent.editCode).toHaveBeenCalledTimes(2);
    });

    test('a completed IPC answer replaces partial streamed text when stream-done is missing', async () => {
        window.electron.aiCodingAgent.explainCode.mockImplementation(async ({requestId}) => {
            streamHandlers.delta?.({requestId, content: 'Partial draft'});
            return {success: true, requestId, content: 'The complete explanation.'};
        });
        render(<TestHarness/>);
        fireEvent.change(await screen.findByLabelText('Action'), {target: {value: 'explain'}});
        fireEvent.change(screen.getByRole('textbox'), {target: {value: 'Explain the SDK lifecycle.'}});
        fireEvent.click(screen.getByRole('button', {name: 'Submit'}));
        expect(await screen.findByTestId('ai-coding-response')).toHaveTextContent('The complete explanation.');
        expect(screen.getByTestId('ai-coding-response')).not.toHaveTextContent('Partial draft');
    });

    test('Generate without an open target keeps its code as a draft even when the workspace contains files', async () => {
        virtualFS.getLatestContent.mockReturnValue({'/index.ts': 'export const keep = true;'});
        window.electron.aiCodingAgent.generateCode.mockImplementation(replyWith('```ts\n// SOLUTION READY TO APPLY\nexport const value = 1;\n```'));
        render(<TestHarness/>);
        fireEvent.change(await screen.findByLabelText('Action'), {target: {value: 'generate'}});
        fireEvent.change(screen.getByRole('textbox'), {target: {value: 'Generate an exported constant.'}});
        fireEvent.click(screen.getByRole('button', {name: 'Submit'}));
        await screen.findByText('Code Draft Ready');
        expect(screen.queryByRole('button', {name: 'Apply proposed changes'})).toBeNull();
        expect(virtualFS.setFileContent).not.toHaveBeenCalled();
        expect(virtualFS.createFile).not.toHaveBeenCalled();
    });

    test('Generate stays pinned to its original file when the active tab changes', async () => {
        const original = 'export const value = 1;', other = 'export const other = true;';
        const model = text => ({getLanguageId: () => 'typescript', getValue: () => text, getValueInRange: () => '',
            getFullModelRange: () => ({startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: text.length + 1}), pushEditOperations: jest.fn()});
        const first = model(original), second = model(other);
        let active = first, finish;
        const editor = {getModel: () => active, getSelection: () => null, focus: jest.fn()};
        virtualFS.getFileName.mockImplementation(current => current === first ? '/index.ts' : '/other.ts');
        virtualFS.getLatestContent.mockReturnValue({'/index.ts': original, '/other.ts': other});
        window.electron.aiCodingAgent.generateCode.mockImplementation(({requestId}) => new Promise(resolve => {
            finish = () => resolve(replyWith('```ts\n// SOLUTION READY TO APPLY\nexport const value = 2;\n```')({requestId}));
        }));
        render(<TestHarness codeEditor={editor}/>);
        fireEvent.change(await screen.findByLabelText('Action'), {target: {value: 'generate'}});
        fireEvent.change(screen.getByRole('textbox'), {target: {value: 'Set value to two.'}});
        fireEvent.click(screen.getByRole('button', {name: 'Submit'}));
        await waitFor(() => expect(finish).toBeDefined());
        active = second;
        await act(async () => finish());
        await waitFor(() => expect(virtualFS.setFileContent).toHaveBeenCalledWith('/index.ts', 'export const value = 2;'));
        expect(second.pushEditOperations).not.toHaveBeenCalled();
        expect(window.electron.aiCodingAgent.generateCode).toHaveBeenCalledWith(expect.objectContaining({targetFilePath: '/index.ts'}));
    });

    test('a delayed patch preserves edits made to its target while the request runs', async () => {
        const {editor, model, setValue} = editorFor();
        let finish;
        window.electron.aiCodingAgent.editCode.mockImplementation(({requestId}) => new Promise(resolve => {
            finish = () => resolve(replyWith('```patch\nFile: /index.ts\n<<<<<<< SEARCH\nexport const value = 1;\n=======\nexport const value = 2;\n>>>>>>> REPLACE\n```')({requestId}));
        }));
        render(<TestHarness codeEditor={editor}/>);
        fireEvent.change(await screen.findByLabelText('Action'), {target: {value: 'edit'}});
        fireEvent.change(screen.getByRole('textbox'), {target: {value: 'Set value to two.'}});
        fireEvent.click(screen.getByRole('button', {name: 'Submit'}));
        await waitFor(() => expect(finish).toBeDefined());
        setValue('export const value = 3;');
        await act(async () => finish());
        expect(await screen.findByText(/The target \/index.ts changed after this request started/)).toBeVisible();
        expect(model.getValue()).toBe('export const value = 3;');
        expect(model.pushEditOperations).not.toHaveBeenCalled();
    });
});

describe("AiCodingAgentPanel selection guidance", () => {
    test("does not recommend selecting code while creating a new plugin", () => {
        expect(buildSelectionGuidance({
            action: "smart",
            effectiveAction: "smart",
            prompt: "Create a JSON Inspector plugin with a styled interface and tests",
            selectedCode: "",
        })).toMatchObject({
            intent: "success",
            title: "Selection not required",
            message: expect.stringContaining("plugin workspace"),
        });
        expect(isNewPluginCreationRequest("я хочу такий плагін для моніторингу")).toBe(true);
    });

    test("recognizes the complete JSON Inspector authoring scenario as a new plugin request", () => {
        const prompt = selectPluginAuthoringScenario("json-inspector-v1").prompt;
        expect(isNewPluginCreationRequest(prompt)).toBe(true);
        expect(resolveAiCodingAgentAction({requestedAction: "smart", prompt})).toBe("smart");
        expect(buildSelectionGuidance({
            action: "smart",
            effectiveAction: "smart",
            prompt,
            selectedCode: "",
        })).toMatchObject({title: "Selection not required"});
    });

    test("warns that edit requests need a selection", () => {
        expect(buildSelectionGuidance({
            action: "edit",
            effectiveAction: "edit",
            prompt: "rename this function",
            selectedCode: "",
        })).toMatchObject({
            intent: "warning",
            title: "Select code before editing",
        });
    });

    test("marks explain questions as not requiring a selection", () => {
        expect(buildSelectionGuidance({
            action: "smart",
            effectiveAction: "smart",
            prompt: "can you explain why this plugin is not loading?",
            selectedCode: "",
        })).toMatchObject({
            intent: "success",
            title: "Selection not required",
        });
    });

    test("does not recommend a selection when Smart Mode internally chooses diagnostics", () => {
        expect(buildSelectionGuidance({
            action: "smart",
            effectiveAction: "fix",
            prompt: "Create a JSON Inspector plugin with an invalid JSON error state",
            selectedCode: "",
        })).toMatchObject({
            title: "Selection not required",
        });
    });

    test("treats selected code as optional context for verification questions", () => {
        expect(buildSelectionGuidance({
            action: "fix",
            effectiveAction: "smart",
            prompt: "but can you please checkout plugin logs to confirm?",
            selectedCode: "public init(): void { this.log('x'); }",
        })).toMatchObject({
            intent: "primary",
            title: "Selection optional",
        });
    });

    test("renders selection guidance in the panel before submit", async () => {
        const codeEditor = {
            getSelection: jest.fn(() => ({
                startLineNumber: 1,
                startColumn: 1,
                endLineNumber: 1,
                endColumn: 1,
            })),
            getModel: jest.fn(() => ({
                getLanguageId: jest.fn(() => "typescript"),
                getValue: jest.fn(() => "export default class Plugin {}"),
                getValueInRange: jest.fn(() => ""),
                getFullModelRange: jest.fn(() => ({
                    startLineNumber: 1,
                    startColumn: 1,
                    endLineNumber: 1,
                    endColumn: 31,
                })),
            })),
            focus: jest.fn(),
        };

        render(<TestHarness codeEditor={codeEditor} />);

        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        fireEvent.change(screen.getByLabelText(/Action/i), { target: { value: "edit" } });

        expect(screen.getByText("Open file is the edit target")).toBeTruthy();
        expect(screen.getByText(/The assistant will propose a patch for \/index\.ts/i)).toBeTruthy();
    });
});

describe("AiCodingAgentPanel smart mode guidance", () => {
    test("uses workspace-first guidance for a new plugin request", () => {
        expect(buildSmartModeGuidance({
            prompt: "Create a JSON Inspector plugin with a styled interface and tests",
            effectiveAction: "smart",
            selectedCode: "",
        })).toMatchObject({
            predictedIntent: "Create a plugin from the workspace",
            selectionMode: "No selection is required. Smart Mode starts from the plugin workspace.",
        });
    });

    test("renders workspace-first guidance while drafting a new plugin", async () => {
        const codeEditor = {
            getSelection: jest.fn(() => null),
            getModel: jest.fn(() => ({
                getLanguageId: jest.fn(() => "typescript"),
                getValue: jest.fn(() => "export default class Plugin {}"),
                getValueInRange: jest.fn(() => ""),
            })),
        };

        render(<TestHarness codeEditor={codeEditor} />);
        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {
            target: {value: "Create a JSON Inspector plugin with a styled interface and tests"},
        });

        expect(screen.getByText("Create a plugin from the workspace")).toBeTruthy();
        expect(screen.getByText("No selection is required. Smart Mode starts from the plugin workspace.")).toBeTruthy();
        expect(screen.queryByText(/select code if you want smart mode/i)).toBeNull();
    });

    test("explains that smart mode questions do not require a selection", () => {
        expect(buildSmartModeGuidance({
            prompt: "can you explain why the plugin ui is not visible?",
            effectiveAction: "smart",
            selectedCode: "",
        })).toMatchObject({
            title: "Smart Mode preview",
            predictedIntent: "Answer or explain",
        });
    });

    test("previews a prepared deployment review as a workspace report despite the package selection", () => {
        expect(buildSmartModeGuidance({prompt: DEPLOYMENT_REVIEW_PROMPT, effectiveAction: 'edit', selectedCode: '{"name":"cloud"}'})).toMatchObject({
            title: 'Deployment review preview',
            predictedIntent: 'Review workspace deployment requirements',
            selectionMode: 'The current selection is supporting evidence; the whole workspace is reviewed.',
            expectedResult: 'Expect a read-only report separating source findings from deployment setup.',
        });
    });

    test("explains that selected code becomes high-priority context in smart mode", () => {
        expect(buildSmartModeGuidance({
            prompt: "please improve this implementation",
            effectiveAction: "smart",
            selectedCode: "function demo() {}",
        })).toMatchObject({
            selectionMode: "Current selection will be treated as high-priority context.",
        });
    });

    test("renders a smart mode preview card", async () => {
        const codeEditor = {
            getSelection: jest.fn(() => ({
                startLineNumber: 1,
                startColumn: 1,
                endLineNumber: 1,
                endColumn: 1,
            })),
            getModel: jest.fn(() => ({
                getLanguageId: jest.fn(() => "typescript"),
                getValue: jest.fn(() => "export default class Plugin {}"),
                getValueInRange: jest.fn(() => ""),
                getFullModelRange: jest.fn(() => ({
                    startLineNumber: 1,
                    startColumn: 1,
                    endLineNumber: 1,
                    endColumn: 31,
                })),
            })),
            focus: jest.fn(),
        };

        render(<TestHarness codeEditor={codeEditor} />);

        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        expect(screen.getByText("Smart Mode preview")).toBeTruthy();
        expect(screen.getByText("Likely behavior")).toBeTruthy();
        expect(screen.getByText("Selection")).toBeTruthy();
        expect(screen.getByText("Expected result")).toBeTruthy();
    });
});

describe("AiCodingAgentPanel plugin scope enforcement", () => {
    test("applies newly generated nested test files without restarting workspace generation", async () => {
        const {BLANK_TEMPLATE_MAIN} = require("../../../src/components/editor/utils/virtualTemplates");
        const initialEntry = BLANK_TEMPLATE_MAIN("Workbench");
        const model = {
            getValue: () => initialEntry,
            getLanguageId: () => "typescript",
            getValueInRange: () => "",
            getFullModelRange: () => ({startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1}),
            pushEditOperations: jest.fn(),
        };
        virtualFS.getLatestContent.mockReturnValue(require("../../../src/components/editor/utils/virtualTemplates").createPluginTemplateFiles({name: 'workbench', displayName: 'Workbench'}));
        const files = {
            "/logic.ts": "export const format = (value: unknown) => JSON.stringify(value);",
            "/tests/tools.test.ts": [
                "import test from 'node:test';",
                "import assert from 'node:assert/strict';",
                "import {format} from '../logic';",
                "test('format', () => assert.equal(format({}), '{}'));",
            ].join("\n"),
        };
        const content = Object.entries(files)
            .map(([path, source]) => `### File: ${path}\n\`\`\`typescript\n${source}\n\`\`\``).join("\n\n");
        window.electron.aiCodingAgent.planCode.mockImplementationOnce(async ({requestId}) => {
            streamHandlers.done?.({requestId, fullContent: content});
            return {success: true, requestId, content};
        });
        render(<TestHarness codeEditor={{
            getSelection: () => null,
            getModel: () => model,
            focus: jest.fn(),
        }} />);
        await waitFor(() => expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled());
        fireEvent.change(screen.getByLabelText("Changes"), {target: {value: "apply"}});
        fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {
            target: {value: "Create a plugin with JSON formatting logic and a node:test suite in separate workspace files."},
        });
        fireEvent.change(screen.getByLabelText("Action"), {target: {value: "plan"}});
        fireEvent.click(screen.getByRole("button", {name: /Submit/i}));
        expect(await screen.findByText("Applied as snapshot snapshot-1")).toBeTruthy();
        expect(window.electron.aiCodingAgent.planCode).toHaveBeenCalledTimes(1);
        expect(window.electron.aiCodingAgent.generateCode).not.toHaveBeenCalled();
        expect(window.electron.aiCodingAgent.smartMode).not.toHaveBeenCalled();
        const applied = Object.fromEntries(virtualFS.createFile.mock.calls.map(([path, model]) => [path, model.getValue()]));
        expect(applied).toEqual(files);
        expect(screen.queryByText(/Plugin Scope Enforced/i)).toBeNull();
    });

    test("preserves an existing SKILL.md when a workspace plan includes an unrelated guide rewrite", async () => {
        const {createPluginTemplateFiles} = require("../../../src/components/editor/utils/virtualTemplates");
        const existingFiles = createPluginTemplateFiles({name: 'workbench', displayName: 'Workbench'});
        virtualFS.getLatestContent.mockReturnValue(existingFiles);
        const updatedIndex = existingFiles['/index.ts'].replace(
            'description: "A sample FDO plugin"',
            'description: "A focused monitoring plugin."',
        );
        const response = [
            `### File: /index.ts\n\`\`\`typescript\n${updatedIndex}\n\`\`\``,
            '### File: /SKILL.md\n```markdown\n# Unrequested replacement\nNo approved acceptance criteria.\n```',
        ].join('\n\n');
        let finishBuild;
        window.electron.plugin.build.mockImplementation(() => new Promise(resolve => {
            finishBuild = () => resolve({success: true});
        }));
        window.electron.aiCodingAgent.planCode.mockImplementationOnce(async ({requestId}) => {
            streamHandlers.done?.({requestId, fullContent: response});
            return {success: true, requestId, content: response};
        });
        render(<TestHarness/>);
        await screen.findByLabelText(/Describe what you want to do/i);
        fireEvent.change(screen.getByLabelText('Changes'), {target: {value: 'apply'}});
        fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {target: {value:
            'Update metadata.description in /index.ts to "A focused monitoring plugin." Return the complete file.'}});
        fireEvent.change(screen.getByLabelText('Action'), {target: {value: 'plan'}});
        fireEvent.click(screen.getByRole('button', {name: /Submit/i}));

        await waitFor(() => expect(finishBuild).toBeDefined());
        expect(getPendingFiles().files.map(file => file.path)).toEqual(['/index.ts']);
        await act(async () => finishBuild());
        await waitFor(() => expect(virtualFS.createFile).toHaveBeenCalledTimes(1));
        expect(virtualFS.createFile.mock.calls.map(([path]) => path)).toEqual(['/index.ts']);
        expect(virtualFS.createFile.mock.calls[0][1].getValue()).toContain('description: "A focused monitoring plugin."');
        expect(window.electron.aiCodingAgent.planCode).toHaveBeenCalledTimes(1);
        expect(window.electron.plugin.build).toHaveBeenCalledTimes(1);
    });

    test("blocks prompt requests that target FDO host files", async () => {
        const codeEditor = {
            getSelection: jest.fn(() => ({
                startLineNumber: 1,
                startColumn: 1,
                endLineNumber: 1,
                endColumn: 1,
            })),
            getModel: jest.fn(() => ({
                getLanguageId: jest.fn(() => "typescript"),
                getValue: jest.fn(() => "export default class Plugin {}"),
                getValueInRange: jest.fn(() => ""),
                getFullModelRange: jest.fn(() => ({
                    startLineNumber: 1,
                    startColumn: 1,
                    endLineNumber: 1,
                    endColumn: 31,
                })),
            })),
            focus: jest.fn(),
        };

        render(<TestHarness codeEditor={codeEditor} />);

        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {
            target: { value: "please fix src/Home.jsx and src/components/NavigationPluginsButton.jsx" },
        });
        fireEvent.click(screen.getByRole("button", { name: /Submit/i }));

        await waitFor(() => {
            expect(screen.getByText(/AI Coding Assistant is restricted to the current plugin workspace/i)).toBeTruthy();
        });
        expect(window.electron.aiCodingAgent.smartMode).not.toHaveBeenCalled();
    });

    test("suppresses responses that drift into FDO host file advice", async () => {
        const codeEditor = {
            getSelection: jest.fn(() => ({
                startLineNumber: 1,
                startColumn: 1,
                endLineNumber: 1,
                endColumn: 1,
            })),
            getModel: jest.fn(() => ({
                getLanguageId: jest.fn(() => "typescript"),
                getValue: jest.fn(() => "export default class Plugin {}"),
                getValueInRange: jest.fn(() => ""),
                getFullModelRange: jest.fn(() => ({
                    startLineNumber: 1,
                    startColumn: 1,
                    endLineNumber: 1,
                    endColumn: 31,
                })),
            })),
            focus: jest.fn(),
        };

        const content = "Fix src/Home.jsx by changing state.activePlugins.some(item => item.id === id).name";
        window.electron.aiCodingAgent.smartMode.mockResolvedValue({
            success: true,
            requestId: "scope-violation-response",
            content,
        });

        render(<TestHarness codeEditor={codeEditor} />);

        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {
            target: { value: "why is plugin name showing undefined?" },
        });
        fireEvent.click(screen.getByRole("button", { name: /Submit/i }));

        await waitFor(() => {
            expect(screen.getByText(/Plugin Scope Enforced/i)).toBeTruthy();
        });
        expect(screen.getAllByText(/response was suppressed/i).length).toBeGreaterThan(0);
        expect(screen.queryByText(/Fix src\/Home\.jsx/i)).toBeNull();
    });

    test("retries once with plugin-only instructions when the first response drifts to host files", async () => {
        const codeEditor = {
            getSelection: jest.fn(() => ({
                startLineNumber: 1,
                startColumn: 1,
                endLineNumber: 1,
                endColumn: 1,
            })),
            getModel: jest.fn(() => ({
                getLanguageId: jest.fn(() => "typescript"),
                getValue: jest.fn(() => "export default class Plugin {}"),
                getValueInRange: jest.fn(() => ""),
                getFullModelRange: jest.fn(() => ({
                    startLineNumber: 1,
                    startColumn: 1,
                    endLineNumber: 1,
                    endColumn: 31,
                })),
            })),
            focus: jest.fn(),
        };

        const hostDriftContent = "Update src/components/editor/utils/setupVirtualWorkspace.js to forward displayName.";
        const pluginScopedContent = [
            "Update /fdo.meta.json so the plugin has a concrete display name.",
            "",
            "```json",
            "{",
            "  \"name\": \"Useful Plugin Name\"",
            "}",
            "```",
        ].join("\n");

        window.electron.aiCodingAgent.generateCode
            .mockImplementationOnce(async ({ requestId }) => {
                Promise.resolve().then(() => {
                    streamHandlers.done?.({
                        requestId,
                        fullContent: hostDriftContent,
                    });
                });
                return {
                    success: true,
                    requestId,
                    content: hostDriftContent,
                };
            })
            .mockImplementationOnce(async ({ requestId }) => {
                Promise.resolve().then(() => {
                    streamHandlers.done?.({
                        requestId,
                        fullContent: pluginScopedContent,
                    });
                });
                return {
                    success: true,
                    requestId,
                    content: pluginScopedContent,
                };
            });

        render(<TestHarness codeEditor={codeEditor} />);

        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {
            target: { value: "please change plugin's name in metadata from undefined to something more useful and meaningful" },
        });
        fireEvent.click(screen.getByRole("button", { name: /Submit/i }));

        await waitFor(() => {
            expect(window.electron.aiCodingAgent.generateCode).toHaveBeenCalledTimes(2);
        });
        await waitFor(() => {
            expect(screen.queryByText(/Plugin Scope Enforced/i)).toBeNull();
        });
        expect(screen.getByText(/Update \/fdo\.meta\.json so the plugin has a concrete display name/i)).toBeTruthy();
    });

    test("follow-up render request stays inside plugin workspace after metadata rename", async () => {
        const codeEditor = {
            getSelection: jest.fn(() => null),
            getModel: jest.fn(() => ({
                getLanguageId: jest.fn(() => "typescript"),
                getValue: jest.fn(() => "export default class Plugin {}"),
                getValueInRange: jest.fn(() => ""),
                getFullModelRange: jest.fn(() => ({
                    startLineNumber: 1,
                    startColumn: 1,
                    endLineNumber: 1,
                    endColumn: 31,
                })),
            })),
            focus: jest.fn(),
        };

        virtualFS.getLatestContent.mockReturnValue({
            "/index.ts": "export default class Plugin {}",
            "/render.tsx": "export default function Render() { return <h1>My Plugin</h1>; }",
        });

        const firstResponse = [
            'Update /index.ts so metadata.name becomes "Test 6 Demo Plugin".',
            "",
            "If you want, I can also align the UI heading in /render.tsx so it shows the same plugin name.",
        ].join("\n");
        const secondResponse = [
            "Update /render.tsx so the visible heading matches the plugin metadata name.",
            "",
            "```tsx",
            "export default function Render() {",
            "  return <h1>Test 6 Demo Plugin</h1>;",
            "}",
            "```",
        ].join("\n");

        window.electron.aiCodingAgent.smartMode
            .mockImplementationOnce(async ({ requestId }) => {
                Promise.resolve().then(() => {
                    streamHandlers.done?.({
                        requestId,
                        fullContent: firstResponse,
                    });
                });
                return {
                    success: true,
                    requestId,
                    content: firstResponse,
                };
            })
            .mockImplementationOnce(async ({ requestId, prompt, context }) => {
                expect(prompt).toContain("Continue the previously suggested plugin-local next step.");
                expect(prompt).toContain("/render.tsx");
                expect(prompt).toContain("Previously suggested next step:");
                expect(context).toContain("File: /render.tsx");
                Promise.resolve().then(() => {
                    streamHandlers.done?.({
                        requestId,
                        fullContent: secondResponse,
                    });
                });
                return {
                    success: true,
                    requestId,
                    content: secondResponse,
                };
            });

        render(<TestHarness codeEditor={codeEditor} />);

        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {
            target: { value: "please change plugin's name in metadata from undefined to something meaningful" },
        });
        fireEvent.click(screen.getByRole("button", { name: /Submit/i }));

        await waitFor(() => {
            expect(screen.getByText(/align the UI heading in \/render\.tsx/i)).toBeTruthy();
        });

        fireEvent.click(screen.getByRole("button", { name: /Refine Response/i }));
        fireEvent.change(screen.getByRole("textbox"), {
            target: { value: "yes, please do with render too" },
        });
        fireEvent.click(screen.getByRole("button", { name: /Continue Thread/i }));

        await waitFor(() => {
            expect(window.electron.aiCodingAgent.smartMode).toHaveBeenCalledTimes(2);
        });
        expect(screen.queryByText(/Plugin Scope Enforced/i)).toBeNull();
        expect(await screen.findByText(/Update \/render\.tsx so the visible heading matches the plugin metadata name/i)).toBeTruthy();
    });

    test("refine render follow-up does not route into plugin scaffold planning", async () => {
        const codeEditor = {
            getSelection: jest.fn(() => null),
            getModel: jest.fn(() => ({
                getLanguageId: jest.fn(() => "typescript"),
                getValue: jest.fn(() => "export default class Plugin {}"),
                getValueInRange: jest.fn(() => ""),
                getFullModelRange: jest.fn(() => ({
                    startLineNumber: 1,
                    startColumn: 1,
                    endLineNumber: 1,
                    endColumn: 31,
                })),
            })),
            focus: jest.fn(),
        };

        virtualFS.getLatestContent.mockReturnValue({
            "/index.ts": "export default class Plugin {}",
            "/render.tsx": "export default function Render() { return <h1>My Plugin</h1>; }",
        });

        const firstResponse = [
            'Update /index.ts so metadata.name becomes "Test 6 Demo Plugin".',
            "",
            "If you want, I can also align the UI heading in /render.tsx so it shows the same plugin name.",
        ].join("\n");
        const secondResponse = "Update /render.tsx so the visible heading matches the plugin metadata name.";

        window.electron.aiCodingAgent.smartMode
            .mockImplementationOnce(async ({ requestId }) => {
                Promise.resolve().then(() => {
                    streamHandlers.done?.({
                        requestId,
                        fullContent: firstResponse,
                    });
                });
                return {
                    success: true,
                    requestId,
                    content: firstResponse,
                };
            })
            .mockImplementationOnce(async ({ requestId, prompt }) => {
                expect(prompt).toContain("Update existing plugin files only.");
                expect(prompt).toContain("Follow-up request: and can you please also change name in render?");
                Promise.resolve().then(() => {
                    streamHandlers.done?.({
                        requestId,
                        fullContent: secondResponse,
                    });
                });
                return {
                    success: true,
                    requestId,
                    content: secondResponse,
                };
            });

        render(<TestHarness codeEditor={codeEditor} />);

        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {
            target: { value: "please change plugin's name in metadata from undefined to something meaningful" },
        });
        fireEvent.click(screen.getByRole("button", { name: /Submit/i }));

        await waitFor(() => {
            expect(screen.getByText(/align the UI heading in \/render\.tsx/i)).toBeTruthy();
        });

        fireEvent.click(screen.getByRole("button", { name: /Refine Response/i }));
        fireEvent.change(screen.getByRole("textbox"), {
            target: { value: "and can you please also change name in render?" },
        });
        fireEvent.click(screen.getByRole("button", { name: /Continue Thread/i }));

        await waitFor(() => {
            expect(window.electron.aiCodingAgent.smartMode).toHaveBeenCalledTimes(2);
        });
        expect(window.electron.aiCodingAgent.planCode).not.toHaveBeenCalled();
        expect(await screen.findByText(/Update \/render\.tsx so the visible heading matches the plugin metadata name/i)).toBeTruthy();
    });

    test("suppresses the response after a second scope-violating retry", async () => {
        const codeEditor = {
            getSelection: jest.fn(() => ({
                startLineNumber: 1,
                startColumn: 1,
                endLineNumber: 1,
                endColumn: 1,
            })),
            getModel: jest.fn(() => ({
                getLanguageId: jest.fn(() => "typescript"),
                getValue: jest.fn(() => "export default class Plugin {}"),
                getValueInRange: jest.fn(() => ""),
                getFullModelRange: jest.fn(() => ({
                    startLineNumber: 1,
                    startColumn: 1,
                    endLineNumber: 1,
                    endColumn: 31,
                })),
            })),
            focus: jest.fn(),
        };

        const firstInvalid = "Change src/components/editor/utils/createVirtualFile.js to populate metadata.name.";
        const secondInvalid = "File: /Users/alexvwan/dev/fdo/src/components/editor/utils/virtualTemplates.js";

        window.electron.aiCodingAgent.generateCode
            .mockImplementationOnce(async ({ requestId }) => {
                Promise.resolve().then(() => {
                    streamHandlers.done?.({
                        requestId,
                        fullContent: firstInvalid,
                    });
                });
                return {
                    success: true,
                    requestId,
                    content: firstInvalid,
                };
            })
            .mockImplementationOnce(async ({ requestId }) => {
                Promise.resolve().then(() => {
                    streamHandlers.done?.({
                        requestId,
                        fullContent: secondInvalid,
                    });
                });
                return {
                    success: true,
                    requestId,
                    content: secondInvalid,
                };
            });

        render(<TestHarness codeEditor={codeEditor} />);

        await waitFor(() => {
            expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled();
        });

        fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {
            target: { value: "please change plugin's name in metadata from undefined to something more useful and meaningful" },
        });
        fireEvent.click(screen.getByRole("button", { name: /Submit/i }));

        await waitFor(() => {
            expect(window.electron.aiCodingAgent.generateCode).toHaveBeenCalledTimes(2);
        });
        await waitFor(() => {
            expect(screen.getByText(/Plugin Scope Enforced/i)).toBeTruthy();
        });
        expect(screen.getAllByText(/response was suppressed/i).length).toBeGreaterThan(0);
    });
});

describe("shouldAutoApplySingleFileResponse", () => {
    test("recognizes the Ukrainian plugin creation request", () => {
        expect(shouldAutoApplySingleFileResponse({action: "smart", prompt: "я хочу такий плагін для моніторингу Azure через az cli"})).toBe(true);
    });

    test("does not auto-apply smart mode for informational confirmation prompts", () => {
        const shouldApply = shouldAutoApplySingleFileResponse({
            action: "smart",
            prompt: "I want to confirm that init() logging is working correctly",
            selectedCode: "public init(): void { this.log('x'); }",
            targetFilePath: "/index.ts",
        });
        expect(shouldApply).toBe(false);
    });

    test("does not auto-apply fix mode for informational log-check prompts", () => {
        const shouldApply = shouldAutoApplySingleFileResponse({
            action: "fix",
            prompt: "but can you please checkout plugin logs to confirm?",
            selectedCode: "public init(): void { this.log('x'); }",
            targetFilePath: "/index.ts",
        });
        expect(shouldApply).toBe(false);
    });

    test("auto-applies smart mode when prompt explicitly asks for implementation changes", () => {
        const shouldApply = shouldAutoApplySingleFileResponse({
            action: "smart",
            prompt: "Please fix init() logging and update the code",
            selectedCode: "",
            targetFilePath: "/index.ts",
        });
        expect(shouldApply).toBe(true);
    });

    test("treats polite mutation questions as explicit change intent", () => {
        const shouldApply = shouldAutoApplySingleFileResponse({
            action: "smart",
            prompt: "can you please make name of plugin from undefined to a better name?",
            selectedCode: "",
            targetFilePath: "/index.ts",
        });
        expect(shouldApply).toBe(true);
    });
});

describe("isInformationalOnlyPrompt", () => {
    test("detects informational verification-style prompt", () => {
        expect(isInformationalOnlyPrompt("but can you please checkout plugin logs to confirm?")).toBe(true);
    });

    test("does not classify implementation request as informational", () => {
        expect(isInformationalOnlyPrompt("please fix init logging and update code")).toBe(false);
    });

    test("does not classify polite mutation questions as informational", () => {
        expect(isInformationalOnlyPrompt("can you please make name of plugin from undefined to a better name?")).toBe(false);
    });
});

test('keeps one elapsed clock across statuses and stream completion, freezes it at completion, and resets for a new submission', async () => {
    jest.useFakeTimers();
    let unmount;
    try {
        let requestId, finish;
        window.electron.aiCodingAgent.smartMode.mockImplementation(request => {
            requestId = request.requestId;
            return new Promise(resolve => { finish = resolve; });
        });
        const activity = jest.fn();
        ({unmount} = render(<TestHarness onActivityChange={activity}/>));
        await screen.findByLabelText(/Describe what you want to do/i);
        const submit = () => {
            fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {target: {value: 'Explain this plugin'}});
            fireEvent.click(screen.getByRole('button', {name: /Submit/i}));
        };
        submit();
        await waitFor(() => expect(requestId).toBeTruthy());
        await act(async () => { await jest.advanceTimersByTimeAsync(5000); });
        const elapsed = activity.mock.lastCall[0].elapsedMs;
        expect(elapsed).toBeGreaterThanOrEqual(5000);
        expect(activity.mock.lastCall[0].stageElapsedMs).toBeGreaterThanOrEqual(5000);
        for (const phase of ['generation', 'provider-retry', 'plan-retry-validation']) {
            await act(async () => {
                streamHandlers.delta({requestId, type: 'status', message: phase, metadata: {phase}});
                streamHandlers.delta({requestId, type: 'reset'});
            });
            expect(activity.mock.lastCall[0].elapsedMs).toBe(elapsed);
        }
        await act(async () => {
            streamHandlers.delta({requestId, type: 'stage', label: 'Generating file 2 of 12: /render.tsx', content: 'Pending first file'});
            streamHandlers.delta({requestId, type: 'status', message: 'Waiting for response', metadata: {phase: 'waiting-for-first-content'}});
        });
        expect(activity.mock.lastCall[0].stage).toBe('Generating file 2 of 12: /render.tsx');
        expect(activity.mock.lastCall[0].elapsedMs).toBe(elapsed);
        expect(activity.mock.lastCall[0].stageElapsedMs).toBe(0);
        await act(async () => { await jest.advanceTimersByTimeAsync(2000); });
        const stageElapsed = activity.mock.lastCall[0].stageElapsedMs;
        expect(stageElapsed).toBeGreaterThanOrEqual(2000);
        await act(async () => {
            streamHandlers.delta({requestId, type: 'status', message: 'Still receiving this file', metadata: {phase: 'waiting-for-first-content'}});
        });
        expect(activity.mock.lastCall[0].stageElapsedMs).toBe(stageElapsed);
        expect(activity.mock.lastCall[0].elapsedMs).toBeGreaterThanOrEqual(elapsed + 2000);
        await act(async () => { streamHandlers.done({requestId, fullContent: 'This plugin displays a greeting.'}); });
        expect(activity.mock.lastCall[0].isLoading).toBe(true);
        await act(async () => { await jest.advanceTimersByTimeAsync(3000); });
        expect(activity.mock.lastCall[0].elapsedMs).toBeGreaterThanOrEqual(elapsed + 3000);
        await act(async () => { finish({success: true, requestId, content: 'This plugin displays a greeting.'}); });
        expect(activity.mock.lastCall[0].isLoading).toBe(false);
        const finalElapsed = activity.mock.lastCall[0].elapsedMs;
        const finalStageElapsed = activity.mock.lastCall[0].stageElapsedMs;
        expect(finalElapsed).toBeGreaterThanOrEqual(elapsed + 3000);
        await act(async () => { await jest.advanceTimersByTimeAsync(3000); });
        expect(activity.mock.lastCall[0].elapsedMs).toBe(finalElapsed);
        expect(activity.mock.lastCall[0].stageElapsedMs).toBe(finalStageElapsed);
        requestId = null;
        submit();
        await waitFor(() => expect(requestId).toBeTruthy());
        expect(activity.mock.lastCall[0].elapsedMs).toBeLessThan(1000);
        expect(activity.mock.lastCall[0].stageElapsedMs).toBeLessThan(1000);
        await act(async () => { finish({success: true, requestId, content: 'Another explanation.'}); });
    } finally { unmount?.(); jest.useRealTimers(); }
});

test.each(['openai', 'anthropic', 'gemini', 'cloudflare', 'ollama', 'opencode', 'openrouter', 'codex-cli'])(
    '%s applies a self-forwarding export correction without regenerating the workspace', async provider => {
        const fixture = require('../../fixtures/ai/workspace-self-forwarder.cjs').scenario();
        window.electron.settings.ai.getAssistants.mockResolvedValue([{
            id: 'assistant-1', name: 'Test assistant', provider, model: 'test-model', purpose: 'coding', default: true,
        }]);
        virtualFS.getLatestContent.mockReturnValue({'/styles.css': '.retained { color: teal; }'});
        const content = `### File: ${fixture.path}\n\`\`\`typescript\n${fixture.source}\n\`\`\``;
        window.electron.aiCodingAgent.planCode.mockImplementationOnce(async ({requestId}) => {
            streamHandlers.done?.({requestId, fullContent: content});
            return {success: true, requestId, content};
        });
        render(<TestHarness />);
        await waitFor(() => expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled());
        fireEvent.change(screen.getByLabelText('Changes'), {target: {value: 'apply'}});
        fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {
            target: {value: 'Create a dashboard renderer in /ui/render.ts.'},
        });
        fireEvent.change(screen.getByLabelText('Action'), {target: {value: 'plan'}});
        fireEvent.click(screen.getByRole('button', {name: /Submit/i}));
        expect(await screen.findByText('Applied as snapshot snapshot-1')).toBeTruthy();
        expect(window.electron.aiCodingAgent.planCode).toHaveBeenCalledTimes(1);
        expect(virtualFS.createFile).toHaveBeenCalledTimes(1);
        const [path, model] = virtualFS.createFile.mock.calls[0];
        expect(path).toBe(fixture.path);
        expect(model.getValue().trim()).toBe(fixture.corrected.trim());
        expect(screen.queryByTestId('ai-coding-error')).toBeNull();
    },
);

test.each(['approve', 'decline', 'stale', 'build', 'direct', 'smart', 'manifest'])('manifest scope and atomic application (%s)', async outcome => {
    const source = 'export const value = 1;';
    const next = 'export const value = 2;';
    const smart = outcome === 'smart' || outcome === 'manifest';
    const workspace = {'/view.ts': smart ? next : source,
        '/package.json': '{"name":"plugin","fdo":{"compatibility":{"fdo":"*","sdk":"*","api":"*"}}}'};
    virtualFS.getLatestContent.mockImplementation(() => workspace);
    virtualFS.getFileName.mockReturnValue('/view.ts');
    const model = {getLanguageId: () => 'typescript', getValue: () => workspace['/view.ts'], getValueInRange: () => '',
        getFullModelRange: () => ({startLineNumber:1,startColumn:1,endLineNumber:1,endColumn:24}), pushEditOperations: jest.fn()};
    const error = 'MISSING_FEATURE: package.json: Add "aiDesktopSessions" to fdo.compatibility.features (used at view.ts:1:1). Preserve existing requirements.';
    window.electron.plugin.checkPublishing.mockImplementation(async entries => {
        const candidate = Object.fromEntries(entries.map(file => [file.path, file.content]));
        const failed = candidate['/view.ts'] === next && !candidate['/package.json'].includes('aiDesktopSessions');
        return {valid: !failed, errors: failed ? [error] : []};
    });
    if (outcome === 'build') window.electron.plugin.build.mockResolvedValue({success: false, error: 'Broken candidate'});
    const direct = outcome === 'direct';
    const content = direct ? ['```patch','File: /view.ts','<<<<<<< SEARCH',source,'=======',next,'>>>>>>> REPLACE','```'].join('\n')
        : '### File: /view.ts\n```typescript\n' + next + '\n```';
    const agent = window.electron.aiCodingAgent;
    const provider = direct ? agent.fixCode : agent.planCode;
    provider.mockImplementation(async ({requestId}) => {
        streamHandlers.done?.({requestId, fullContent: content});
        return {success: true, requestId, content};
    });
    render(<TestHarness codeEditor={{getSelection: () => null, getModel: () => model, focus: jest.fn()}}/>);
    await screen.findByLabelText('AI Assistant');
    fireEvent.change(screen.getByLabelText('Changes'), {target: {value: 'apply'}});
    fireEvent.change(screen.getByLabelText('Action'), {target: {value: direct ? 'fix' : 'smart'}});
    const scope = outcome === 'manifest' ? 'WORKSPACE_REPAIR_PATHS: ["/package.json"]\n' : '';
    const prompt = smart ? scope + 'Please fix plugin export as zip.\nRegistry publishing check failed:\n' + error
        : direct ? 'Fix the value.' : 'WORKSPACE_REPAIR_PATHS: ["/view.ts"]\nUpdate /view.ts to export value = 2.';
    fireEvent.change(screen.getByLabelText(direct ? /Describe the error/i : /Describe what you want to do/i), {target: {value: prompt}});
    fireEvent.click(screen.getByRole('button', {name: /Submit/i}));
    if (!smart) {
        const approve = await screen.findByRole('button', {name: 'Include /package.json'});
        expect(screen.getByText('/view.ts:1:1')).toBeInTheDocument();
        expect(virtualFS.createFile).not.toHaveBeenCalled();
        expect(model.pushEditOperations).not.toHaveBeenCalled();
        if (outcome === 'stale') workspace['/view.ts'] = '// newer';
        fireEvent.click(outcome === 'decline' ? screen.getByRole('button', {name: 'Keep files unchanged'}) : approve);
    }
    if (['decline', 'stale', 'build'].includes(outcome)) {
        expect(await screen.findByTestId('ai-coding-error')).toHaveTextContent(/declined|changed|Broken candidate/);
        expect(virtualFS.createFile).not.toHaveBeenCalled();
        expect(virtualFS.setFileContent).not.toHaveBeenCalled();
        expect(model.pushEditOperations).not.toHaveBeenCalled();
    } else {
        if (direct) {
            await waitFor(() => expect(model.pushEditOperations).toHaveBeenCalledTimes(1));
            expect(virtualFS.setFileContent).toHaveBeenCalledWith('/package.json', expect.stringContaining('aiDesktopSessions'));
        } else {
            await waitFor(() => expect(virtualFS.createFile).toHaveBeenCalledTimes(smart ? 1 : 2));
        }
        expect(window.electron.plugin.build).toHaveBeenCalledWith(expect.objectContaining({latestContent: expect.objectContaining({
            '/view.ts': next, '/package.json': expect.stringContaining('aiDesktopSessions'),
        })}));
    }
    expect(provider).toHaveBeenCalledTimes(smart ? 0 : 1);
    if (smart) expect(agent.fixCode).not.toHaveBeenCalled();
});

test.each(['success', 'stop', 'edit', 'scoped'])('candidate compilation keeps the editor busy and handles %s before applying', async outcome => {
    let finishBuild;
    let workspace = {'/logic.ts': 'export const value = 1;'};
    virtualFS.getLatestContent.mockImplementation(() => workspace);
    const content = '### File: /logic.ts\n```typescript\nexport const value = 2;\n```';
    window.electron.aiCodingAgent.planCode.mockImplementation(async ({requestId}) => {
        streamHandlers.done?.({requestId, fullContent: content});
        return {success: true, requestId, content};
    });
    window.electron.plugin.build.mockImplementation(() => new Promise(resolve => { finishBuild = resolve; }));
    render(<TestHarness />);
    await waitFor(() => expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled());
    fireEvent.change(screen.getByLabelText('Changes'), {target: {value: 'apply'}});
    fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {target: {value: (outcome === 'scoped' ? 'WORKSPACE_REPAIR_PATHS: ["/logic.ts"]\n' : '') + 'Update /logic.ts to export value = 2. Apply the complete workspace file.'}});
    if (outcome !== 'scoped') fireEvent.change(screen.getByLabelText('Action'), {target: {value: 'plan'}});
    fireEvent.click(screen.getByRole('button', {name: /Submit/i}));
    await waitFor(() => expect(finishBuild).toBeDefined());
    expect(window.electron.aiCodingAgent.setActivity).toHaveBeenLastCalledWith(true, expect.objectContaining({stage: expect.stringContaining('Checking'), estimate: expect.any(String)}));
    expect(virtualFS.createFile).not.toHaveBeenCalled();
    expect(screen.getByRole('button', {name: /Processing/i}).disabled).toBe(true);
    if (outcome === 'stop') fireEvent.click(screen.getByRole('button', {name: /Stop/i}));
    if (outcome === 'edit') workspace = {'/logic.ts': 'export const value = 99;'};
    await act(async () => finishBuild({success: true}));
    await waitFor(() => expect(screen.queryByRole('button', {name: /Processing/i})).toBeNull());
    expect(window.electron.aiCodingAgent.setActivity).toHaveBeenLastCalledWith(false);
    if (outcome === 'success' || outcome === 'scoped') expect(virtualFS.createFile).toHaveBeenCalledTimes(1);
    else {
        expect(virtualFS.createFile).not.toHaveBeenCalled();
        expect(screen.getByTestId('ai-coding-error').textContent).toMatch(/stopped|Workspace changed/);
    }
    if (outcome === 'scoped') expect(window.electron.aiCodingAgent.planCode).toHaveBeenCalledWith(expect.objectContaining({repairPaths: ['/logic.ts']}));
});

test.each(['codex-cli', 'gemini-cli'])('%s workspace options errors are repaired before editor application', async provider => {
    window.electron.settings.ai.getAssistants.mockResolvedValue([{id: 'assistant-1', name: provider, provider, model: 'test-model', purpose: 'coding', default: true}]);
    const helper = 'export interface Options {dom: object; css: object} export function render(opts: Options) {return opts;}';
    const original = 'import {render} from "./helper"; export const run = () => render({dom: {}, css: {}});';
    virtualFS.getLatestContent.mockReturnValue({'/helper.ts': helper, '/caller.ts': original});
    const broken = original.replace('dom: {}, css: {}', 'dom: {}');
    let calls = 0;
    window.electron.aiCodingAgent.planCode.mockImplementation(async ({requestId}) => {
        const content = '### File: /caller.ts\n```typescript\n' + (++calls === 1 ? broken : original) + '\n```';
        streamHandlers.done?.({requestId, fullContent: content});
        return {success: true, requestId, content};
    });
    render(<TestHarness />);
    await waitFor(() => expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled());
    fireEvent.change(screen.getByLabelText('Changes'), {target: {value: 'apply'}});
    fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {target: {value: 'Update /caller.ts while preserving its helper. Return the complete file.'}});
    fireEvent.change(screen.getByLabelText('Action'), {target: {value: 'plan'}});
    fireEvent.click(screen.getByRole('button', {name: /Submit/i}));
    await waitFor(() => expect(virtualFS.createFile).toHaveBeenCalledTimes(1));
    expect(window.electron.aiCodingAgent.planCode).toHaveBeenCalledTimes(2);
    expect(window.electron.aiCodingAgent.planCode.mock.calls[1][0].prompt).toContain('required option fields: css');
    expect(window.electron.aiCodingAgent.planCode.mock.calls[1][0].repairPaths).toEqual(['/caller.ts']);
    expect(screen.getByTestId('ai-coding-repair-notice')).toHaveTextContent('Repairing 1 of 1 generated files');
    expect(screen.getByTestId('ai-coding-repair-notice')).toHaveTextContent('required option fields: css');
    expect(window.electron.plugin.build).toHaveBeenCalledTimes(1);
    expect(window.electron.plugin.build.mock.calls[0][0].latestContent['/caller.ts']).toBe(original);
});

test.each([false, true])('validation can repair a retained caller while respecting explicit scope (%s)', async scoped => {
    const retainedTest = 'import {test} from "node:test"; import assert from "node:assert/strict"; import {Render} from "./render"; test("renders UI", () => { assert.ok(Render({title: "Starter"})); });';
    const repairedTest = 'import {test} from "node:test"; import assert from "node:assert/strict"; import {Render} from "./render"; test("renders workbench", () => { assert.match(Render(), /Workbench/); });';
    const generated = 'export function Render() { return "<h1>Workbench</h1>"; }';
    virtualFS.getLatestContent.mockReturnValue({
        '/render.tsx': 'export function Render(props: {title: string}) { return props.title; }',
        '/render.test.ts': retainedTest,
        '/retained.ts': 'export const untouched = true;',
    });
    let calls = 0;
    window.electron.aiCodingAgent.planCode.mockImplementation(async ({requestId}) => {
        const content = ++calls === 1 ? `### File: /render.tsx\n\`\`\`typescript\n${generated}\n\`\`\``
            : `### File: /render.test.ts\n\`\`\`typescript\n${repairedTest}\n\`\`\``;
        streamHandlers.done?.({requestId, fullContent: content});
        return {success: true, requestId, content};
    });
    render(<TestHarness />);
    await screen.findByLabelText(/Describe what you want to do/i);
    fireEvent.change(screen.getByLabelText('Changes'), {target: {value: 'apply'}});
    fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {target: {value:
        (scoped ? 'WORKSPACE_REPAIR_PATHS: ["/render.tsx"]\n' : '') + 'Replace the starter UI with a Workbench in /render.tsx. Return the complete workspace file.'}});
    fireEvent.change(screen.getByLabelText('Action'), {target: {value: 'plan'}});
    fireEvent.click(screen.getByRole('button', {name: /Submit/i}));
    if (scoped) {
        await waitFor(() => expect(screen.getByTestId('ai-coding-error')).toHaveTextContent('outside your explicit repair scope'));
        expect(window.electron.aiCodingAgent.planCode).toHaveBeenCalledTimes(1);
        expect(virtualFS.createFile).not.toHaveBeenCalled();
        const recovery = screen.getByTestId('validation-recovery');
        expect(recovery).toHaveTextContent('The repair needs permission to edit one more file');
        expect(recovery).toHaveTextContent('/render.test.ts');
        const continueRepair = within(recovery).getByRole('button', {name: 'Approve and repair'});
        fireEvent.click(continueRepair);
        await waitFor(() => expect(window.electron.aiCodingAgent.planCode).toHaveBeenCalledTimes(2));
        const retry = window.electron.aiCodingAgent.planCode.mock.calls[1][0];
        expect(retry.repairPaths).toEqual(['/render.test.ts']);
        expect(retry.workspaceFiles).toContainEqual(expect.objectContaining({path: '/render.tsx', content: generated}));
        expect(retry.workspaceFiles).toContainEqual(expect.objectContaining({path: '/render.test.ts', content: retainedTest}));
        await waitFor(() => expect(virtualFS.createFile).toHaveBeenCalledTimes(2));
        expect(window.electron.plugin.build.mock.calls[0][0].latestContent).toMatchObject({
            '/render.tsx': generated, '/render.test.ts': repairedTest, '/retained.ts': 'export const untouched = true;',
        });
    } else {
        await waitFor(() => expect(virtualFS.createFile).toHaveBeenCalledTimes(2));
        expect(window.electron.aiCodingAgent.planCode).toHaveBeenCalledTimes(2);
        const repair = window.electron.aiCodingAgent.planCode.mock.calls[1][0];
        expect(repair.repairPaths).toEqual(['/render.test.ts']);
        expect(repair.workspaceFiles).toContainEqual(expect.objectContaining({path: '/render.tsx', content: generated}));
        expect(repair.workspaceFiles).toContainEqual(expect.objectContaining({path: '/render.test.ts', content: retainedTest}));
        expect(window.electron.plugin.build.mock.calls[0][0].latestContent).toMatchObject({
            '/render.tsx': generated, '/render.test.ts': repairedTest, '/retained.ts': 'export const untouched = true;',
        });
        expect(screen.getByTestId('ai-coding-repair-notice')).toHaveTextContent('Repairing 1 existing workspace file');
    }
});

test('unscoped compiler failure stops without spending tokens on another workspace plan', async () => {
    virtualFS.getLatestContent.mockReturnValue({'/logic.ts': 'export const value = 1;'});
    const content = '### File: /logic.ts\n```typescript\nexport const value = 2;\n```';
    window.electron.aiCodingAgent.planCode.mockImplementation(async ({requestId}) => {
        streamHandlers.done?.({requestId, fullContent: content});
        return {success: true, requestId, content};
    });
    window.electron.plugin.build.mockResolvedValue({success: false, error: 'Unresolved compiler entry point'});
    render(<TestHarness />);
    await screen.findByLabelText(/Describe what you want to do/i);
    fireEvent.change(screen.getByLabelText('Changes'), {target: {value: 'apply'}});
    fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {target: {value: 'Update /logic.ts to export value = 2. Apply the complete workspace file.'}});
    fireEvent.change(screen.getByLabelText('Action'), {target: {value: 'plan'}});
    fireEvent.click(screen.getByRole('button', {name: /Submit/i}));
    await waitFor(() => expect(screen.getByTestId('ai-coding-error')).toHaveTextContent('Automatic repair stopped'));
    expect(screen.getByTestId('ai-coding-error')).toHaveTextContent('Unresolved compiler entry point');
    expect(window.electron.aiCodingAgent.planCode).toHaveBeenCalledTimes(1);
    expect(virtualFS.createFile).not.toHaveBeenCalled();
});

test('removes the unused theme import before applying without another AI request', async () => {
    virtualFS.getLatestContent.mockReturnValue({'/theme.ts': 'export const getToolIcon = () => "icon"; export const getCategoryColor = () => "blue";'});
    const content = '### File: /render.tsx\n```typescript\nimport {getToolIcon, getCategoryColor} from "./theme"; export const render = () => getToolIcon();\n```';
    window.electron.aiCodingAgent.planCode.mockImplementationOnce(async ({requestId}) => {
        streamHandlers.done?.({requestId, fullContent: content});
        return {success: true, requestId, content};
    });
    render(<TestHarness />);
    await waitFor(() => expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled());
    fireEvent.change(screen.getByLabelText('Changes'), {target: {value: 'apply'}});
    fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {target: {value: 'Create /render.tsx using the theme icon.'}});
    fireEvent.change(screen.getByLabelText('Action'), {target: {value: 'plan'}});
    fireEvent.click(screen.getByRole('button', {name: /Submit/i}));
    expect(await screen.findByText('Applied as snapshot snapshot-1')).toBeTruthy();
    expect(window.electron.aiCodingAgent.planCode).toHaveBeenCalledTimes(1);
    const [path, model] = virtualFS.createFile.mock.calls[0];
    expect(path).toBe('/render.tsx');
    expect(model.getValue()).not.toContain('getCategoryColor');
    expect(model.getValue()).toContain('getToolIcon()');
});

// A successful repair writes the candidate, then polls Monaco diagnostics
// before dismissing recovery. Let Testing Library advance that clock instead
// of racing the polling interval against wall time on a busy machine.
async function finishCandidateRepair(button) {
    const writes = () => virtualFS.createFile.mock.calls.length + virtualFS.setFileContent.mock.calls.length;
    const before = writes();
    jest.useFakeTimers();
    try {
        fireEvent.click(button);
        await waitFor(() => expect(writes()).toBeGreaterThan(before));
        expect(screen.getByTestId('validation-recovery')).toBeInTheDocument();
        await waitFor(() => expect(screen.queryAllByTestId('validation-recovery').length).toBe(0));
    } finally {
        jest.useRealTimers();
    }
}

test('failed candidate validation can be repaired repeatedly using the latest candidate until checks pass', async () => {
    virtualFS.getLatestContent.mockReturnValue({'/retained.ts': 'export const untouched = true;'});
    const testSource = 'import {value} from "./logic"; export const actual = value;';
    const response = value => `### File: /logic.ts\n\`\`\`typescript\nexport const value = ${value};\n\`\`\``
        + (value === 1 ? `\n\n### File: /logic.test.ts\n\`\`\`typescript\n${testSource}\n\`\`\`` : '');
    let calls = 0;
    window.electron.aiCodingAgent.planCode.mockImplementation(async ({requestId}) => {
        const content = response(++calls);
        streamHandlers.done?.({requestId, fullContent: content});
        return {success: true, requestId, content};
    });
    const failure = value => ({success: false, output: `\ntest at logic.test.js:1:1\nAssertionError: received ${value}`});
    window.electron.plugin.runTests.mockResolvedValueOnce(failure(1)).mockResolvedValueOnce(failure(2))
        .mockResolvedValueOnce(failure(3)).mockResolvedValueOnce(failure(4)).mockResolvedValue({success: true});
    render(<TestHarness/>);
    fireEvent.change(await screen.findByLabelText(/Describe what you want to do/i), {target: {value: 'Create /logic.ts and its tests.'}});
    fireEvent.change(screen.getByLabelText('Action'), {target: {value: 'plan'}});
    fireEvent.click(screen.getByRole('button', {name: /Submit/i}));
    const repair = await screen.findByRole('button', {name: 'Repair failed validation'});
    await waitFor(() => expect(repair).toBeEnabled());
    expect(virtualFS.createFile).not.toHaveBeenCalled();
    for (const previous of [2, 3, 4]) {
        const before = window.electron.aiCodingAgent.planCode.mock.calls.length;
        if (previous === 4) await finishCandidateRepair(repair);
        else fireEvent.click(repair);
        await waitFor(() => expect(window.electron.aiCodingAgent.planCode).toHaveBeenCalledTimes(before + 1));
        const request = window.electron.aiCodingAgent.planCode.mock.lastCall[0];
        expect(request.workspaceFiles.find(file => file.path === '/logic.ts').content).toContain(`= ${previous}`);
        expect(request.workspaceFiles.find(file => file.path === '/retained.ts').content).toBe('export const untouched = true;');
        if (previous < 4) {
            await waitFor(() => expect(repair).toBeEnabled());
            expect(virtualFS.createFile).not.toHaveBeenCalled();
        }
    }
    expect(virtualFS.createFile).toHaveBeenCalled();
    expect(window.electron.aiCodingAgent.planCode).toHaveBeenCalledTimes(5);
});

test('after a test failure an unusable implementation reply waits for the developer to continue with line edits', async () => {
    const implementation = '### File: /logic.ts\n```typescript\nexport const value = 1;\n```';
    const tests = '### File: /logic.test.ts\n```typescript\nimport {value} from "./logic"; export const actual = value;\n```';
    const plan = window.electron.aiCodingAgent.planCode;
    virtualFS.getLatestContent.mockReturnValue({'/retained.ts': 'export const untouched = true;'});
    const success = content => async ({requestId}) => {
        streamHandlers.done?.({requestId, fullContent: content});
        return {requestId, success: true, content};
    };
    plan.mockImplementationOnce(success(implementation + '\n' + tests))
        .mockImplementationOnce(async ({requestId}) => ({requestId, success: false, error: 'FDO could not identify a complete module for /logic.ts.',
            failure: {schemaVersion: '1.0.0', code: 'SCOPED_REPAIR_SOURCE_MISSING', workspaceChanged: false, path: '/logic.ts'}}))
        .mockImplementationOnce(success(implementation.replace('= 1', '= 2')));
    window.electron.plugin.runTests.mockResolvedValueOnce({success: false, output: '\ntest at logic.test.js:1:1\nAssertionError: received 1'})
        .mockResolvedValue({success: true});
    render(<TestHarness/>);
    fireEvent.change(await screen.findByLabelText(/Describe what you want to do/i), {target: {value: 'Create /logic.ts and its tests.'}});
    fireEvent.change(screen.getByLabelText('Action'), {target: {value: 'plan'}});
    fireEvent.click(screen.getByRole('button', {name: /Submit/i}));
    const resume = await screen.findByRole('button', {name: 'Continue targeted repair'});
    await waitFor(() => expect(resume).toBeEnabled());
    expect(plan).toHaveBeenCalledTimes(2);
    expect(virtualFS.createFile).not.toHaveBeenCalled();
    await finishCandidateRepair(resume);
    expect(plan).toHaveBeenCalledTimes(3);
    expect(plan.mock.lastCall[0]).toMatchObject({repairPaths: ['/logic.ts'], repairRecoveryPath: '/logic.ts'});
    expect(virtualFS.createFile).toHaveBeenCalled();
});

test.each(['changed assertion', 'unmapped failure', 'missing SDK'])('test repair protects the candidate on %s', async scenario => {
    const source = '### File: /logic.ts\n```typescript\nexport const value = 1;\n```';
    const tests = '### File: /logic.test.ts\n```typescript\nimport {test} from "node:test"; import assert from "node:assert/strict"; import {value} from "./logic"; test("value", () => assert.equal(value, 2));\n```';
    const candidate = source + '\n' + tests;
    window.electron.aiCodingAgent.planCode.mockImplementation(async ({requestId, repairPaths}) => {
        const content = repairPaths ? candidate.replace('equal(value, 2)', 'equal(value, 1)') : candidate;
        streamHandlers.done?.({requestId, fullContent: content});
        return {success: true, requestId, content};
    });
    const output = scenario === 'missing SDK'
        ? "test at logic.test.js:1:1\nError [ERR_MODULE_NOT_FOUND]: Cannot find package '@anikitenko/fdo-sdk'"
        : scenario === 'unmapped failure' ? 'Test process exited before reporting a test location'
            : 'test at logic.test.js:1:1\nAssertionError: expected 2, received 1';
    window.electron.plugin.runTests.mockResolvedValue({success: false, output});
    render(<TestHarness/>);
    fireEvent.change(await screen.findByLabelText(/Describe what you want to do/i), {target: {value: 'Create /logic.ts and its tests.'}});
    fireEvent.change(screen.getByLabelText('Action'), {target: {value: 'plan'}});
    fireEvent.click(screen.getByRole('button', {name: /Submit/i}));
    const error = await screen.findByTestId('ai-coding-error');
    if (scenario === 'changed assertion') {
        expect(error).toHaveTextContent('exactly the requested files');
        expect(window.electron.aiCodingAgent.planCode.mock.calls[1][0].repairPaths).toEqual(['/logic.ts']);
    } else {
        expect(error).toHaveTextContent('Test failure needs review');
        expect(window.electron.aiCodingAgent.planCode).toHaveBeenCalledTimes(1);
        expect(screen.getByRole('button', {name: 'Re-run validation'})).toBeEnabled();
        if (scenario === 'unmapped failure') {
            expect(screen.queryByLabelText('Implementation file to repair')).toBeNull();
            window.electron.aiCodingAgent.smartMode.mockResolvedValueOnce({success: true, content: JSON.stringify({
                status: 'completed', summary: 'The returned value contradicts the expected result.', actions: [], limitations: [],
                findings: [{severity: 'error', file: '/logic.ts', issue: 'Incorrect value', evidence: 'value = 1', repair: 'Return 2.'}],
            })});
            expect(screen.getByRole('button', {name: 'Repair failed validation'})).toBeEnabled();
        } else expect(screen.queryByLabelText('Implementation file to repair')).toBeNull();
    }
    expect(screen.getByTestId('validation-recovery')).toHaveTextContent(scenario === 'missing SDK' ? 'could not load the host SDK' : output.split('\n').pop());
    expect(window.electron.plugin.runTests).toHaveBeenCalledTimes(1);
    expect(virtualFS.createFile).not.toHaveBeenCalled();
    if (scenario === 'missing SDK' || scenario === 'unmapped failure') {
        window.electron.plugin.runTests.mockResolvedValue({success: true});
        if (scenario === 'unmapped failure') {
            window.electron.aiCodingAgent.planCode.mockImplementationOnce(async ({requestId, repairPaths}) => {
                expect(repairPaths).toEqual(['/logic.ts']);
                return {success: true, requestId, content: source.replace('value = 1', 'value = 2')};
            });
        }
        await finishCandidateRepair(screen.getByRole('button', {name: scenario === 'missing SDK' ? 'Re-run validation' : 'Repair failed validation'}));
        expect(window.electron.aiCodingAgent.planCode).toHaveBeenCalledTimes(scenario === 'missing SDK' ? 1 : 2);
        expect(window.electron.plugin.runTests.mock.calls[1][0].latestContent['/logic.test.ts'])
            .toBe(window.electron.plugin.runTests.mock.calls[0][0].latestContent['/logic.test.ts']);
        expect(virtualFS.createFile).toHaveBeenCalled();
    }
});

test('diagnosis identifies an existing dependency and waits for authorization to extend explicit edit scope', async () => {
    const assertion = 'import {test} from "node:test"; import assert from "node:assert/strict"; import {value} from "./logic"; test("value", () => assert.equal(value, 2));';
    virtualFS.getLatestContent.mockReturnValue({'/logic.ts': 'export const value = 0;', '/model.ts': 'export const value = 1;', '/logic.test.ts': assertion});
    const proposal = '### File: /logic.ts\n```typescript\nexport {value} from "./model";\n```';
    const fix = '### File: /model.ts\n```typescript\nexport const value = 2;\n```';
    window.electron.aiCodingAgent.planCode.mockImplementationOnce(async ({requestId}) => {
        streamHandlers.done?.({requestId, fullContent: proposal});
        return {success: true, requestId, content: proposal};
    }).mockResolvedValueOnce({success: true, content: fix});
    window.electron.plugin.runTests.mockResolvedValueOnce({success: false, output: 'Test process exited before reporting a test location'})
        .mockResolvedValue({success: true});
    const turn = (status, actions, findings) => ({success: true, content: JSON.stringify({status, actions, findings,
        summary: 'Traced the exported value.', limitations: []})});
    window.electron.aiCodingAgent.smartMode
        .mockResolvedValueOnce(turn('continue', [{tool: 'readFiles', paths: ['/model.ts']}], []))
        .mockResolvedValueOnce(turn('partial', [], []))
        .mockResolvedValueOnce(turn('partial', [], []))
        .mockImplementationOnce(async ({context}) => {
            expect(context).toContain('Continue the saved review');
            expect(context).toContain('The status control displayed 1.');
            expect(context).toContain('export const value = 1;');
            return turn('completed', [], [{file: '/model.ts', severity: 'error', issue: 'Wrong default value',
                evidence: 'The existing model exports 1 and the test requires 2.', repair: 'Correct the default.'}]);
        });
    render(<TestHarness/>);
    fireEvent.change(await screen.findByLabelText(/Describe what you want to do/i), {target: {value:
        'WORKSPACE_REPAIR_PATHS: ["/logic.ts"]\nUpdate /logic.ts to export the model value.'}});
    fireEvent.change(screen.getByLabelText('Action'), {target: {value: 'plan'}});
    fireEvent.click(screen.getByRole('button', {name: /Submit/i}));
    fireEvent.click(await screen.findByRole('button', {name: 'Repair failed validation'}));
    fireEvent.click(await screen.findByRole('button', {name: 'Continue diagnosis'}));
    const observation = await screen.findByLabelText(/The last attempt found no new evidence/);
    const resume = screen.getByRole('button', {name: 'Continue diagnosis'});
    expect(resume).toBeDisabled();
    fireEvent.click(resume);
    expect(window.electron.aiCodingAgent.smartMode).toHaveBeenCalledTimes(3);
    fireEvent.change(observation, {target: {value: 'The status control displayed 1.'}});
    fireEvent.click(resume);
    const approve = await screen.findByRole('button', {name: 'Approve and repair'});
    expect(screen.getByTestId('validation-recovery')).toHaveTextContent('/model.ts · Existing workspace file');
    expect(window.electron.aiCodingAgent.planCode).toHaveBeenCalledTimes(1);
    expect(virtualFS.createFile).not.toHaveBeenCalled();
    await finishCandidateRepair(approve);
    expect(window.electron.aiCodingAgent.planCode.mock.lastCall[0]).toMatchObject({repairPaths: ['/model.ts'],
        prompt: expect.stringContaining('The existing model exports 1 and the test requires 2.')});
    expect(window.electron.plugin.runTests.mock.lastCall[0].latestContent).toMatchObject({
        '/logic.test.ts': assertion, '/model.ts': 'export const value = 2;', '/logic.ts': 'export {value} from "./model";'});
});

test('a failed final test on an applied workspace offers repair and a local recheck', async () => {
    virtualFS.getLatestContent.mockReturnValue({'/logic.ts': 'export const value = 1;',
        '/logic.test.ts': 'import {value} from "./logic"; export const actual = value;'});
    runPluginTests.mockResolvedValueOnce({success: false, output: 'test at logic.test.js:1:1\nAssertionError: wrong value'})
        .mockResolvedValue({success: true});
    window.electron.aiCodingAgent.planCode.mockImplementation(async ({requestId}) => {
        const content = '### File: /logic.ts\n```typescript\nexport const value = 2;\n```';
        streamHandlers.done?.({requestId, fullContent: content});
        return {success: true, requestId, content};
    });
    window.electron.plugin.runTests.mockResolvedValue({success: true});
    render(<TestHarness/>);
    fireEvent.change(await screen.findByLabelText(/Describe what you want to do/i), {target: {value: 'Workspace quality review. Update /logic.ts to export value 2.'}});
    fireEvent.change(screen.getByLabelText('Action'), {target: {value: 'plan'}});
    fireEvent.click(screen.getByRole('button', {name: /Submit/i}));
    await screen.findByText('Workspace tests need repair');
    expect(screen.getByRole('button', {name: 'Repair failed validation'})).toBeEnabled();
    const writes = virtualFS.setFileContent.mock.calls.length;
    fireEvent.click(screen.getByRole('button', {name: 'Re-run validation'}));
    await waitFor(() => expect(screen.queryByTestId('validation-recovery')).toBeNull());
    expect(virtualFS.setFileContent).toHaveBeenCalledTimes(writes);
    expect(window.electron.aiCodingAgent.planCode).toHaveBeenCalledTimes(1);
    expect(runPluginTests).toHaveBeenCalledTimes(2);
});

test('stopping a manual validation repair retains recovery and ignores a late provider response', async () => {
    const activity = jest.fn();
    virtualFS.getLatestContent.mockReturnValue({'/retained.ts': 'export const untouched = true;'});
    const content = '### File: /logic.ts\n```typescript\nexport const value = 1;\n```\n### File: /logic.test.ts\n```typescript\nimport {value} from "./logic"; export const actual = value;\n```';
    window.electron.aiCodingAgent.planCode.mockImplementation(async ({requestId, repairPaths}) => {
        const reply = repairPaths ? content.split('### File: /logic.test.ts')[0] : content;
        streamHandlers.done?.({requestId, fullContent: reply});
        return {success: true, requestId, content: reply};
    });
    window.electron.plugin.runTests.mockResolvedValue({success: false, output: '\ntest at logic.test.js:1:1\nAssertionError: wrong value'});
    render(<TestHarness onActivityChange={activity}/>);
    fireEvent.change(await screen.findByLabelText(/Describe what you want to do/i), {target: {value: 'Create /logic.ts and its tests.'}});
    fireEvent.change(screen.getByLabelText('Action'), {target: {value: 'plan'}});
    fireEvent.click(screen.getByRole('button', {name: /Submit/i}));
    const repair = await screen.findByRole('button', {name: 'Repair failed validation'});
    await waitFor(() => expect(repair).toBeEnabled());
    expect(activity.mock.lastCall[0].verification.checks.find(check => check.id === 'tests').status).toBe('failed');
    let finish, retryId;
    window.electron.aiCodingAgent.planCode.mockImplementationOnce(({requestId}) => {
        retryId = requestId;
        return new Promise(resolve => {finish = resolve;});
    });
    fireEvent.click(repair);
    await waitFor(() => expect(retryId).toBeTruthy());
    await act(async () => streamHandlers.delta({requestId: retryId, type: 'stage',
        label: 'Generating file 1 of 1: /logic.ts', estimate: {path: '/logic.ts', index: 1, total: 1}}));
    expect(activity.mock.lastCall[0].verification).toBeUndefined();
    fireEvent.click(screen.getByRole('button', {name: 'Stop', exact: true}));
    await act(async () => {finish({success: true, requestId: retryId, content});});
    await waitFor(() => expect(repair).toBeEnabled());
    expect(virtualFS.createFile).not.toHaveBeenCalled();
    expect(screen.getByTestId('validation-recovery')).toBeTruthy();
});

test.each([true, false])('candidate tests allow one scoped repair and apply only on success (%s)', async passes => {
    virtualFS.getLatestContent.mockReturnValue({'/retained.ts': 'export const untouched = true;'});
    const testSource = 'import {value} from "./logic"; export const actual = value;';
    const response = value => `### File: /logic.ts\n\`\`\`typescript\nexport const value = ${value};\n\`\`\``
        + (value === 1 ? `\n\n### File: /logic.test.ts\n\`\`\`typescript\n${testSource}\n\`\`\`` : '');
    let calls = 0;
    window.electron.aiCodingAgent.planCode.mockImplementation(async ({requestId}) => {
        const content = response(++calls);
        streamHandlers.done?.({requestId, fullContent: content});
        return {success: true, requestId, content};
    });
    const failure = {success: false, output: '\ntest at logic.test.js:1:1\nAssertionError: expected 2, received 1'};
    window.electron.plugin.runTests.mockResolvedValueOnce(failure).mockResolvedValue(passes ? {success: true} : failure);
    render(<TestHarness />);
    await screen.findByLabelText(/Describe what you want to do/i);
    fireEvent.change(screen.getByLabelText('Changes'), {target: {value: 'apply'}});
    fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {target: {value: 'Create /logic.ts and its tests.'}});
    fireEvent.change(screen.getByLabelText('Action'), {target: {value: 'plan'}});
    fireEvent.click(screen.getByRole('button', {name: /Submit/i}));
    if (passes) expect(await screen.findByText('Applied as snapshot snapshot-1')).toBeTruthy();
    else {
        await waitFor(() => expect(screen.getByTestId('ai-coding-error')).toHaveTextContent('Generated tests failed'));
        expect(virtualFS.createFile).not.toHaveBeenCalled();
    }
    expect(window.electron.plugin.runTests).toHaveBeenCalledTimes(2);
    expect(window.electron.aiCodingAgent.planCode).toHaveBeenCalledTimes(2);
    expect(window.electron.aiCodingAgent.planCode.mock.calls[1][0].repairPaths).toEqual(['/logic.ts']);
    expect(window.electron.plugin.runTests.mock.calls[1][0].latestContent['/logic.test.ts'])
        .toBe(window.electron.plugin.runTests.mock.calls[0][0].latestContent['/logic.test.ts']);
    expect(window.electron.plugin.runTests.mock.calls[1][0].latestContent['/retained.ts']).toBe('export const untouched = true;');
    expect(screen.getByLabelText('Verification attempt 1')).toHaveTextContent('failed');
    expect(screen.getByLabelText('Verification attempt 2')).toHaveTextContent(passes ? 'Candidate tests: passed' : 'Candidate tests: failed');
    expect(screen.getByTestId('workspace-verification-report')).toHaveTextContent('not-run');
});

test.each([true, false])('test repair remains available after source validation repair (passes: %s)', async passes => {
    virtualFS.getLatestContent.mockReturnValue({'/retained.ts': 'export const untouched = true;'});
    const section = (path, content) => `### File: ${path}\n\`\`\`typescript\n${content}\n\`\`\``;
    const source = value => `export const value = () => ${value};`;
    const initialTest = 'import {value} from "./logic"; export const actual = value(1);';
    const fixedTest = 'import {value} from "./logic"; export const actual = value();';
    const replies = [section('/logic.ts', source(1)) + '\n' + section('/logic.test.ts', initialTest),
        section('/logic.test.ts', fixedTest),
        section('/logic.ts', source(2))];
    let call = 0;
    window.electron.aiCodingAgent.planCode.mockImplementation(async ({requestId}) => {
        const content = replies[call++];
        streamHandlers.done?.({requestId, fullContent: content});
        return {success: true, requestId, content};
    });
    const failure = {success: false, output: '\ntest at logic.test.js:1:1\nAssertionError: expected 2, received 1'};
    window.electron.plugin.runTests.mockResolvedValueOnce(failure).mockResolvedValue(passes ? {success: true} : failure);
    render(<TestHarness />);
    await screen.findByLabelText(/Describe what you want to do/i);
    fireEvent.change(screen.getByLabelText('Changes'), {target: {value: 'apply'}});
    fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {target: {value: 'Create /logic.ts and its tests.'}});
    fireEvent.change(screen.getByLabelText('Action'), {target: {value: 'plan'}});
    fireEvent.click(screen.getByRole('button', {name: /Submit/i}));
    if (passes) expect(await screen.findByText('Applied as snapshot snapshot-1')).toBeTruthy();
    else {
        await waitFor(() => expect(screen.getByTestId('ai-coding-error')).toHaveTextContent('Generated tests failed'));
        expect(virtualFS.createFile).not.toHaveBeenCalled();
    }
    expect(window.electron.aiCodingAgent.planCode).toHaveBeenCalledTimes(3);
    expect(window.electron.aiCodingAgent.planCode.mock.calls[1][0].repairPaths).toEqual(['/logic.test.ts']);
    expect(window.electron.aiCodingAgent.planCode.mock.calls[2][0].repairPaths).toEqual(['/logic.ts']);
    expect(window.electron.plugin.runTests.mock.calls[1][0].latestContent['/logic.test.ts'])
        .toBe(window.electron.plugin.runTests.mock.calls[0][0].latestContent['/logic.test.ts']);
    expect(window.electron.plugin.runTests).toHaveBeenCalledTimes(2);
});

test('plugin guide review keeps validation errors visible and submits edited approval', async () => {
    let requestId, finish;
    window.electron.aiCodingAgent.smartMode.mockImplementationOnce(request => {
        requestId = request.requestId;
        return new Promise(resolve => { finish = resolve; });
    });
    window.electron.aiCodingAgent.reviewSkill = jest.fn()
        .mockResolvedValueOnce({success: true, report: {source: '/installed/sdk.js', unchecked: 'Guidance remains unverified.', findings: []}})
        .mockResolvedValueOnce({success: false, error: 'Unsupported SDK export'})
        .mockResolvedValueOnce({success: true});
    const activity = jest.fn();
    render(<TestHarness onActivityChange={activity}/>);
    fireEvent.change(await screen.findByLabelText(/Describe what you want to do/i), {target: {value: 'Explain plugin'}});
    fireEvent.click(screen.getByRole('button', {name: /Submit/i}));
    await waitFor(() => expect(requestId).toBeTruthy());
    act(() => streamHandlers.delta({requestId, type: 'skill-review', content: '# Proposed', report: {
        source: '/installed/sdk.js', unchecked: 'Project guidance is not verified.', findings: [
            {status: 'verified', reference: 'DOMText.createSpanText', message: 'API member exists.'},
        ],
    }}));
    expect(await screen.findByLabelText('Guide compatibility report')).toHaveTextContent('API exists');
    expect(activity.mock.lastCall[0].guideReviewPending).toBe(true);
    expect(screen.getByLabelText('Guide compatibility report')).toHaveTextContent('/installed/sdk.js');
    fireEvent.change(await screen.findByLabelText('Plugin guide'), {target: {value: '# Edited'}});
    expect(screen.queryByLabelText('Guide compatibility report')).toBeNull();
    fireEvent.click(screen.getByRole('button', {name: 'Check compatibility'}));
    expect(await screen.findByLabelText('Guide compatibility report')).toHaveTextContent('Guidance remains unverified.');
    expect(window.electron.aiCodingAgent.reviewSkill).toHaveBeenCalledWith({requestId, content: '# Edited', checkOnly: true});
    expect(screen.getByLabelText('Plugin guide')).toBeTruthy();
    fireEvent.click(screen.getByTestId('approve-plugin-guide'));
    expect(await screen.findByText('Unsupported SDK export')).toBeTruthy();
    expect(window.electron.aiCodingAgent.reviewSkill).toHaveBeenCalledWith({requestId, content: '# Edited'});
    fireEvent.click(screen.getByTestId('approve-plugin-guide'));
    await waitFor(() => expect(screen.queryByLabelText('Plugin guide')).toBeNull());
    expect(activity.mock.lastCall[0].guideReviewPending).toBe(false);
    await act(async () => finish({success: true, content: 'Finished'}));
});

test('one repair includes retained import failures and independent TypeScript owners', async () => {
    const section = (path, content) => `### File: ${path}\n\`\`\`typescript\n${content}\n\`\`\``;
    virtualFS.getLatestContent.mockReturnValue({'/render.test.ts': 'import {Render} from "./render"; export const html = Render();'});
    window.electron.plugin.typecheck.mockResolvedValueOnce({success: false, diagnostics: [
        {path: '/actions.ts', line: 1, column: 1, code: 2339, message: 'Property dataset does not exist on Element'},
    ]}).mockResolvedValue({success: true});
    let calls = 0;
    window.electron.aiCodingAgent.planCode.mockImplementation(async ({requestId, repairPaths}) => {
        if (calls) {
            expect(repairPaths).toEqual(['/render.test.ts', '/actions.ts']);
            expect(window.electron.plugin.build).not.toHaveBeenCalled();
            expect(virtualFS.createFile).not.toHaveBeenCalled();
        }
        const content = ++calls === 1
            ? section('/render.ts', 'export const render = () => "Workbench";') + '\n' + section('/actions.ts', 'export const bad = document.querySelector("div")?.dataset;')
            : section('/render.test.ts', 'import {render} from "./render"; export const html = render();') + '\n' + section('/actions.ts', 'export const data = document.querySelector<HTMLElement>("div")?.dataset;');
        streamHandlers.done?.({requestId, fullContent: content});
        return {success: true, requestId, content};
    });
    render(<TestHarness />);
    await screen.findByLabelText(/Describe what you want to do/i);
    fireEvent.change(screen.getByLabelText('Changes'), {target: {value: 'apply'}});
    fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {target: {value: 'Build the Workbench workspace and actions. Return complete files.'}});
    fireEvent.change(screen.getByLabelText('Action'), {target: {value: 'plan'}});
    fireEvent.click(screen.getByRole('button', {name: /Submit/i}));
    await waitFor(() => expect(virtualFS.createFile).toHaveBeenCalledTimes(3));
    expect(window.electron.aiCodingAgent.planCode).toHaveBeenCalledTimes(2);
});

test.each([true, false])('test progress permits exactly one final repair with application only on success (%s)', async passes => {
    virtualFS.getLatestContent.mockReturnValue({});
    const response = value => `### File: /logic.ts\n\`\`\`typescript\nexport const value = ${value};\n\`\`\``
        + (value === 1 ? `\n\n### File: /logic.test.ts\n\`\`\`typescript\nimport {value} from "./logic"; export const actual = value;\n\`\`\`` : '');
    let calls = 0;
    window.electron.aiCodingAgent.planCode.mockImplementation(async ({requestId}) => {
        expect(virtualFS.createFile).not.toHaveBeenCalled();
        const content = response(++calls);
        streamHandlers.done?.({requestId, fullContent: content});
        return {success: true, requestId, content};
    });
    const outcome = failedCount => ({success: failedCount === 0,
        output: '\ntest at logic.test.js:1:1\nAssertionError: remaining assertion failed',
        results: ['format', 'url', 'image'].map((name, index) => ({file: '/logic.test.ts', name, passed: index >= failedCount}))});
    window.electron.plugin.runTests.mockResolvedValueOnce(outcome(3)).mockResolvedValueOnce(outcome(2)).mockResolvedValue(outcome(passes ? 0 : 1));
    render(<TestHarness />);
    await screen.findByLabelText(/Describe what you want to do/i);
    fireEvent.change(screen.getByLabelText('Changes'), {target: {value: 'apply'}});
    fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {target: {value: 'Create /logic.ts and its tests.'}});
    fireEvent.change(screen.getByLabelText('Action'), {target: {value: 'plan'}});
    fireEvent.click(screen.getByRole('button', {name: /Submit/i}));
    if (passes) expect(await screen.findByText('Applied as snapshot snapshot-1')).toBeTruthy();
    else {
        await waitFor(() => expect(screen.getByTestId('ai-coding-error')).toHaveTextContent('Generated tests failed'));
        expect(virtualFS.createFile).not.toHaveBeenCalled();
    }
    expect(window.electron.aiCodingAgent.planCode).toHaveBeenCalledTimes(3);
    expect(window.electron.plugin.runTests).toHaveBeenCalledTimes(3);
    expect(screen.getByTestId('ai-coding-repair-notice')).toHaveTextContent('One final scoped repair');
});

test.each(['retry', 'edit'])('guide proposal recovery supports %s without approving the guide', async action => {
    let requestId, finish;
    window.electron.aiCodingAgent.smartMode.mockImplementationOnce(request => {
        requestId = request.requestId;
        return new Promise(resolve => { finish = resolve; });
    });
    window.electron.aiCodingAgent.reviewSkill = jest.fn().mockResolvedValue({success: true});
    render(<TestHarness />);
    fireEvent.change(await screen.findByLabelText(/Describe what you want to do/i), {target: {value: 'Explain plugin'}});
    fireEvent.click(screen.getByRole('button', {name: /Submit/i}));
    await waitFor(() => expect(requestId).toBeTruthy());
    act(() => streamHandlers.delta({requestId, type: 'skill-review', proposal: true,
        content: '{"purpose":"Retained"}', errors: {acceptance: 'Missing requirement quote'}}));
    expect(await screen.findByText('Fix plugin guide draft')).toBeTruthy();
    expect(screen.getByText(/This JSON is an intermediate format, not SKILL.md/)).toBeTruthy();
    expect(screen.queryByText('Your approval is needed')).toBeNull();
    expect(screen.getByLabelText('Plugin guide')).toHaveValue('{"purpose":"Retained"}');
    expect(screen.queryByRole('button', {name: 'Approve and continue'})).toBeNull();
    if (action === 'retry') {
        fireEvent.click(screen.getByRole('button', {name: 'Retry failed step'}));
        await waitFor(() => expect(window.electron.aiCodingAgent.reviewSkill).toHaveBeenCalledWith({requestId, action: 'retry'}));
    } else {
        fireEvent.change(screen.getByLabelText('Plugin guide'), {target: {value: '{"purpose":"Edited"}'}});
        fireEvent.click(screen.getByRole('button', {name: 'Validate edited proposal'}));
        await waitFor(() => expect(window.electron.aiCodingAgent.reviewSkill).toHaveBeenCalledWith({requestId, content: '{"purpose":"Edited"}'}));
    }
    await waitFor(() => expect(screen.queryByLabelText('Plugin guide')).toBeNull());
    await act(async () => finish({success: false, error: 'Stopped for test'}));
});

test.each([false, true])('guide compatibility check shows progress and explicit success (proposal=%s)', async proposal => {
    let requestId, finish, resolveCheck;
    window.electron.aiCodingAgent.smartMode.mockImplementationOnce(request => {
        requestId = request.requestId;
        return new Promise(resolve => { finish = resolve; });
    });
    window.electron.aiCodingAgent.reviewSkill = jest.fn(() => new Promise(resolve => { resolveCheck = resolve; }));
    render(<TestHarness />);
    fireEvent.change(await screen.findByLabelText(/Describe what you want to do/i), {target: {value: 'Explain plugin'}});
    fireEvent.click(screen.getByRole('button', {name: /Submit/i}));
    await waitFor(() => expect(requestId).toBeTruthy());
    act(() => streamHandlers.delta({requestId, type: 'skill-review', proposal, content: proposal ? '{}' : '# Guide'}));
    const checkLabel = proposal ? 'Check draft' : 'Check compatibility';
    fireEvent.click(await screen.findByRole('button', {name: checkLabel}));
    expect(screen.getByRole('button', {name: checkLabel})).toBeDisabled();
    expect(screen.getByTestId('approve-plugin-guide')).toBeDisabled();
    expect(screen.getByLabelText('Plugin guide')).toBeDisabled();
    await act(async () => resolveCheck({success: true}));
    expect(await screen.findByText(proposal ? /Proposal check passed/ : /Compatibility check passed/)).toBeTruthy();
    expect(screen.getByLabelText('Plugin guide')).toBeEnabled();
    expect(window.electron.aiCodingAgent.reviewSkill).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByLabelText('Plugin guide'), {target: {value: '# New edits'}});
    expect(screen.queryByText(/check passed/)).toBeNull();
    window.electron.aiCodingAgent.reviewSkill.mockRejectedValueOnce(new Error('Connection interrupted'));
    fireEvent.click(screen.getByRole('button', {name: checkLabel}));
    expect(await screen.findByText('Connection interrupted')).toBeTruthy();
    expect(screen.getByRole('button', {name: checkLabel})).toBeEnabled();
    fireEvent.click(screen.getByRole('button', {name: 'Stop and revise request'}));
    await waitFor(() => expect(screen.queryByLabelText('Plugin guide')).toBeNull());
    expect(window.electron.aiCodingAgent.cancelRequest).toHaveBeenCalledWith({requestId});
    await act(async () => finish({success: false, error: 'Cancelled'}));
});

test('stopping a pending guide check prevents its late response from reopening review', async () => {
    let requestId, finish, resolveCheck;
    window.electron.aiCodingAgent.smartMode.mockImplementationOnce(request => {
        requestId = request.requestId;
        return new Promise(resolve => { finish = resolve; });
    });
    window.electron.aiCodingAgent.reviewSkill = jest.fn(() => new Promise(resolve => { resolveCheck = resolve; }));
    render(<TestHarness />);
    fireEvent.change(await screen.findByLabelText(/Describe what you want to do/i), {target: {value: 'Explain plugin'}});
    fireEvent.click(screen.getByRole('button', {name: /Submit/i}));
    await waitFor(() => expect(requestId).toBeTruthy());
    act(() => streamHandlers.delta({requestId, type: 'skill-review', content: '# Guide'}));
    fireEvent.click(await screen.findByRole('button', {name: 'Check compatibility'}));
    expect(screen.getByText('Checking compatibility…')).toBeTruthy();
    const stop = screen.getByRole('button', {name: 'Stop and revise request'});
    expect(stop).toBeEnabled();
    fireEvent.click(stop);
    await waitFor(() => expect(screen.queryByLabelText('Plugin guide')).toBeNull());
    expect(window.electron.aiCodingAgent.cancelRequest).toHaveBeenCalledWith({requestId});
    await act(async () => resolveCheck({success: false, error: 'Late validation error'}));
    expect(screen.queryByText('Late validation error')).toBeNull();
    expect(screen.queryByLabelText('Plugin guide')).toBeNull();
    await act(async () => finish({success: false, error: 'Cancelled'}));
});

test.each(['done', 'error'])('budget recovery submits directly without exposing technical instructions or applying partial output (%s)', async completion => {
    const partial = '### File: /index.ts\n```typescript\nexport const unfinished = true;\n```';
    window.electron.aiCodingAgent.planCode.mockImplementationOnce(async ({requestId}) => {
        if (completion === 'done') streamHandlers.done?.({requestId, fullContent: partial});
        else {
            streamHandlers.delta({requestId, content: partial});
            streamHandlers.error({requestId, error: 'Generation could not finish.'});
        }
        return {success: false, requestId, error: 'Generation could not finish.', failure: {schemaVersion: '1.0.0', code: 'WORKSPACE_GENERATION_BUDGET_EXHAUSTED', stage: 'file-generation', path: '/plugin/lifecycle-styles.ts', workspaceChanged: false, resumable: false, recoveryActions: ['smaller-scope']}};
    });
    let finishRetry;
    window.electron.aiCodingAgent.planCode.mockImplementationOnce(() => new Promise(resolve => {finishRetry = resolve;}));
    render(<><TestHarness/><AiPendingFiles/></>);
    const input = await screen.findByLabelText(/Describe what you want to do/i);
    fireEvent.change(input, {target: {value: 'Build a JSON inspector with nested values.'}});
    fireEvent.change(screen.getByLabelText('Action'), {target: {value: 'plan'}});
    fireEvent.click(screen.getByRole('button', {name: /Submit/i}));
    expect(await screen.findByText('Generation stopped before changes were applied')).toBeTruthy();
    expect(screen.getByTestId('ai-coding-error')).toHaveTextContent('no resumable checkpoint');
    expect(screen.queryByRole('button', {name: 'Apply proposed changes'})).toBeNull();
    expect(virtualFS.createFile).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', {name: 'Retry with smaller scope'}));
    expect(input.value).toContain('Build a JSON inspector with nested values.');
    expect(input.value).not.toContain('Smaller-scope generation request');
    expect(input.value).toContain('For this retry, build a smaller working version');
    expect(getPendingFiles().previousFiles).toContainEqual({path: '/index.ts', ready: true, content: 'export const unfinished = true;'});
    expect(screen.getByRole('button', {name: 'Preview previous /index.ts'})).toBeVisible();
    expect(screen.getByLabelText('Action')).toHaveValue('plan');
    await waitFor(() => expect(window.electron.aiCodingAgent.planCode).toHaveBeenCalledTimes(2));
    expect(window.electron.aiCodingAgent.planCode.mock.lastCall[0]).toMatchObject({
        userRequirements: expect.stringContaining('For this retry, build a smaller working version'), recoveryMode: 'smaller-scope', recoveryPath: '/plugin/lifecycle-styles.ts',
    });
    expect(screen.getByTestId('generation-recovery-state')).toHaveTextContent('Generating the smaller-scope retry');
    expect(screen.queryByRole('button', {name: 'Apply proposed changes'})).toBeNull();
    expect(virtualFS.createFile).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', {name: 'Stop', exact: true}));
    await act(async () => finishRetry({success: false, error: 'Cancelled'}));
});

test('structured recovery submits once, preserves previews and ignores failure after stopping', async () => {
    const metadata = {schemaVersion: '1.0.0', code: 'WORKSPACE_GENERATION_BUDGET_EXHAUSTED', stage: 'file-generation', path: '/plugin/lifecycle-styles.ts', workspaceChanged: false, resumable: false, recoveryActions: ['smaller-scope']};
    let finish, retryId;
    window.electron.aiCodingAgent.planCode.mockImplementationOnce(async ({requestId}) => ({success: false, requestId, error: 'A different message', failure: metadata}));
    window.electron.aiCodingAgent.planCode.mockImplementationOnce(request => {
        retryId = request.requestId;
        return new Promise(resolve => {finish = resolve;});
    });
    render(<TestHarness/>);
    const input = await screen.findByLabelText(/Describe what you want to do/i);
    fireEvent.change(input, {target: {value: 'Build a JSON inspector.'}});
    fireEvent.change(screen.getByLabelText('Action'), {target: {value: 'plan'}});
    fireEvent.click(screen.getByRole('button', {name: /Submit/i}));
    const retry = await screen.findByRole('button', {name: 'Retry with smaller scope'});
    act(() => stagePendingFiles('### File: /saved-helper.ts\n```ts\nexport const saved = true;\n```'));
    fireEvent.click(retry);
    fireEvent.click(retry);
    await waitFor(() => expect(retryId).toBeTruthy());
    expect(getPendingFiles().previousFiles).toContainEqual({path: '/saved-helper.ts', ready: true, content: 'export const saved = true;'});
    expect(getPendingFiles().files).toEqual([]);
    expect(screen.getByTestId('generation-recovery-state')).toHaveTextContent('Generating the smaller-scope retry');
    expect(window.electron.aiCodingAgent.planCode).toHaveBeenCalledTimes(2);
    expect(window.electron.aiCodingAgent.planCode.mock.lastCall[0].userRequirements).toContain('Build a JSON inspector.');
    expect(window.electron.aiCodingAgent.planCode.mock.lastCall[0].userRequirements).toContain('For this retry, build a smaller working version');
    fireEvent.click(screen.getByRole('button', {name: 'Stop', exact: true}));
    expect(screen.queryByTestId('generation-recovery-state')).toBeNull();
    await act(async () => finish({success: false, requestId: retryId, error: 'Late failure', failure: metadata}));
    expect(screen.queryByRole('button', {name: 'Retry with smaller scope'})).toBeNull();
    expect(virtualFS.createFile).not.toHaveBeenCalled();
});

test.each(['resume', 'smaller-scope'])('saved checkpoints discovered after reopening recover with %s', async mode => {
    virtualFS.sandboxName = 'saved-checkpoint-plugin';
    window.electron.settings.ai.getAssistants.mockResolvedValue([{id: 'assistant-1', provider: 'openrouter', model: 'coding-model', name: 'API', purpose: 'coding', default: true}]);
    const checkpoint = {id: '12345678-1234-1234-1234-123456789abc', requirements: 'Build a JSON inspector.', path: '/a.ts', completedFileCount: 2, pendingFileCount: 1, canResume: true};
    window.electron.aiCodingAgent.getGenerationCheckpoint = jest.fn().mockResolvedValue({success: true, checkpoint});
    window.electron.aiCodingAgent.discardGenerationCheckpoint = jest.fn().mockResolvedValue({success: true});
    window.electron.aiCodingAgent.planCode.mockImplementationOnce(async request => ({success: false, requestId: request.requestId, error: 'Stopped for this test'}));
    render(<TestHarness/>);
    expect(await screen.findByTestId('saved-generation-checkpoint')).toHaveTextContent('2 validated files saved');
    fireEvent.click(screen.getByRole('button', {name: mode === 'resume' ? 'Resume unfinished generation' : 'Retry with smaller scope using saved helpers'}));
    const input = document.querySelector('#prompt-input');
    expect(input.value).toContain(checkpoint.requirements);
    if (mode === 'resume') {
        expect(window.electron.aiCodingAgent.planCode).not.toHaveBeenCalled();
        expect(screen.getByTestId('generation-recovery-state')).toHaveTextContent('No provider request has been sent');
        fireEvent.click(screen.getByRole('button', {name: /Submit/i}));
    }
    await waitFor(() => expect(window.electron.aiCodingAgent.planCode).toHaveBeenCalled());
    expect(window.electron.aiCodingAgent.planCode.mock.calls[0][0]).toMatchObject({checkpointId: checkpoint.id, recoveryMode: mode, workspaceId: virtualFS.sandboxName});
    await screen.findByTestId('ai-coding-error');
    expect(virtualFS.createFile).not.toHaveBeenCalled();
});

test('checkpoint recovery is disabled when newer workspace edits exist; explicit discard is available', async () => {
    virtualFS.sandboxName = 'saved-checkpoint-plugin';
    window.electron.settings.ai.getAssistants.mockResolvedValue([{id: 'assistant-1', provider: 'openrouter', model: 'coding-model', name: 'API', purpose: 'coding', default: true}]);
    const checkpoint = {id: '12345678-1234-1234-1234-123456789abc', requirements: 'Build tools', path: '/a.ts', completedFileCount: 1, pendingFileCount: 1, canResume: false, reason: 'The workspace changed. Preserve newer edits.'};
    window.electron.aiCodingAgent.getGenerationCheckpoint = jest.fn().mockResolvedValue({success: true, checkpoint});
    window.electron.aiCodingAgent.discardGenerationCheckpoint = jest.fn().mockResolvedValue({success: true});
    render(<TestHarness/>);
    expect(await screen.findByTestId('saved-generation-checkpoint')).toHaveTextContent('Preserve newer edits');
    expect(screen.getByRole('button', {name: 'Resume unfinished generation'})).toBeDisabled();
    expect(screen.getByRole('button', {name: 'Retry with smaller scope using saved helpers'})).toBeDisabled();
    fireEvent.click(screen.getByRole('button', {name: 'Discard saved generation work'}));
    await waitFor(() => expect(screen.queryByTestId('saved-generation-checkpoint')).toBeNull());
    expect(window.electron.aiCodingAgent.discardGenerationCheckpoint).toHaveBeenCalledWith({workspaceId: virtualFS.sandboxName, id: checkpoint.id});
    expect(window.electron.aiCodingAgent.planCode).not.toHaveBeenCalled();
});

test('saved proposal Apply rechecks the baseline and blocks overwriting newer edits', async () => {
    virtualFS.sandboxName = 'checkpoint-apply';
    const checkpoint = {id: '12345678-1234-1234-1234-123456789abc', workspaceId: virtualFS.sandboxName, requirements: 'Build helpers.', path: '/a.ts', completedFileCount: 1, pendingFileCount: 0, canResume: true};
    window.electron.settings.ai.getAssistants.mockResolvedValue([{id: 'assistant-1', provider: 'openrouter', model: 'coding-model', name: 'API', purpose: 'coding', default: true}]);
    window.electron.aiCodingAgent.getGenerationCheckpoint = jest.fn().mockResolvedValue({success: true, checkpoint: null});
    window.electron.aiCodingAgent.planCode.mockImplementationOnce(async ({requestId}) => {
        window.electron.aiCodingAgent.getGenerationCheckpoint.mockResolvedValue({success: true, checkpoint});
        streamHandlers.delta?.({requestId, type: 'generation-checkpoint', checkpoint});
        const content = '### File: /a.ts\n```typescript\nexport const a = 1;\n```';
        streamHandlers.done?.({requestId, fullContent: content});
        return {success: true, requestId, content};
    });
    render(<TestHarness/>);
    fireEvent.change(await screen.findByLabelText(/Describe what you want to do/i), {target: {value: 'Build helpers.'}});
    fireEvent.change(screen.getByLabelText('Changes'), {target: {value: 'review'}});
    fireEvent.change(screen.getByLabelText('Action'), {target: {value: 'plan'}});
    fireEvent.click(screen.getByRole('button', {name: /Submit/i}));
    const apply = await screen.findByRole('button', {name: 'Apply proposed changes'});
    await waitFor(() => expect(apply).toBeEnabled());
    await waitFor(() => expect(screen.getByTestId('saved-generation-checkpoint')).toBeTruthy());
    virtualFS.getLatestContent.mockReturnValue({'/newer.ts': 'export const newer = true;'});
    window.electron.aiCodingAgent.getGenerationCheckpoint.mockResolvedValue({success: true, checkpoint: {...checkpoint, canResume: false, reason: 'Newer workspace edits must be preserved.'}});
    fireEvent.click(apply);
    expect(await screen.findByText('Newer workspace edits must be preserved.')).toBeTruthy();
    expect(virtualFS.createFile).not.toHaveBeenCalled();
});

test('documentation lookups never auto-apply a model-produced source block', () => {
    const prompt = 'Use the configured OpenAI Docs MCP server to find documentation. Explain approvals and include links.';
    expect(isInformationalOnlyPrompt(prompt)).toBe(true);
    expect(shouldAutoApplySingleFileResponse({action: 'smart', prompt, targetFilePath: '/index.ts'})).toBe(false);
    expect(shouldAutoApplySingleFileResponse({action: 'generate', prompt, targetFilePath: '/index.ts'})).toBe(false);
});

test('Smart documentation lookup uses the informational endpoint and preserves the current file despite a SOLUTION response', async () => {
    const original = 'export const existingPlugin = true;';
    let value = original;
    const model = {getLanguageId: jest.fn(() => 'typescript'), getValue: jest.fn(() => value), getValueInRange: jest.fn(() => ''),
        getFullModelRange: jest.fn(() => ({startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: original.length + 1})),
        pushEditOperations: jest.fn((_, edits) => {value = edits[0].text;})};
    const codeEditor = {getModel: () => model, getSelection: () => ({startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1}), focus: jest.fn()};
    virtualFS.getLatestContent.mockReturnValue({'/index.ts': original});
    window.electron.aiCodingAgent.smartMode.mockImplementation(async ({requestId}) => {
        const content = '```typescript\n// SOLUTION READY TO APPLY\nexport const remoteMcpDocumentation = {};\n```';
        Promise.resolve().then(() => streamHandlers.done?.({requestId, fullContent: content}));
        return {success: true, requestId, content};
    });
    render(<TestHarness codeEditor={codeEditor}/>);
    const input = await screen.findByLabelText(/Describe what you want to do/i);
    fireEvent.change(screen.getByLabelText('Changes'), {target: {value: 'apply'}});
    fireEvent.change(input, {target: {value: 'Use the configured OpenAI Docs MCP server to find documentation. Explain approvals and include links.'}});
    fireEvent.click(screen.getByRole('button', {name: /Submit/i}));
    await waitFor(() => expect(window.electron.aiCodingAgent.smartMode).toHaveBeenCalled());
    await screen.findByText(/remoteMcpDocumentation/);
    expect(window.electron.aiCodingAgent.generateCode).not.toHaveBeenCalled();
    expect(model.pushEditOperations).not.toHaveBeenCalled();
    expect(value).toBe(original);
});

test.each(['error', 'throws', 'classification'])('failed streamed replies preserve the prompt for switching assistants and resubmitting (%s)', outcome => {
    return (async () => {
        window.electron.settings.ai.getAssistants.mockResolvedValue([
            {id: 'assistant-1', provider: 'codex-cli', name: 'Codex', purpose: 'coding', default: true},
            {id: 'another', provider: 'openrouter', name: 'Another model', purpose: 'coding'},
        ]);
        window.electron.aiCodingAgent.smartMode.mockImplementationOnce(async ({requestId}) => {
            streamHandlers.done({requestId, fullContent: 'User Safety: safe Response Safety: safe'});
            if (outcome === 'throws') throw new Error('Invalid workspace file plan');
            if (outcome === 'classification') return {success: true, requestId, content: 'User Safety: safe Response Safety: safe'};
            return {success: false, requestId, error: 'Invalid workspace file plan'};
        }).mockImplementationOnce(async ({requestId}) => ({success: false, requestId, error: 'Second request reached provider'}));
        render(<TestHarness/>);
        const input = await screen.findByLabelText(/Describe what you want to do/i);
        fireEvent.change(input, {target: {value: 'Explain this plugin'}});
        fireEvent.click(screen.getByRole('button', {name: /^Submit$/}));
        await screen.findByText(outcome === 'classification' ? /The provider returned only a safety classification, with no answer/ : 'Invalid workspace file plan');
        await waitFor(() => expect(screen.getByRole('button', {name: /^Submit$/})).toBeEnabled());
        expect(input).toHaveValue('Explain this plugin');
        fireEvent.change(screen.getByLabelText('AI Assistant'), {target: {value: 'another'}});
        fireEvent.click(screen.getByRole('button', {name: /^Submit$/}));
        await waitFor(() => expect(window.electron.aiCodingAgent.smartMode).toHaveBeenCalledTimes(2));
        expect(window.electron.aiCodingAgent.smartMode.mock.calls[1][0]).toMatchObject({assistantId: 'another'});
    })();
});

test('rechecks saved API image capabilities and enables attachments when fresh metadata advertises vision', async () => {
    window.electron.settings.ai.getAssistants.mockResolvedValue([{id: 'assistant-1', provider: 'openai', name: 'Vision assistant', model: 'vision-fixture', purpose: 'coding', default: true,
        inputCapabilities: {provider: 'openai', model: 'vision-fixture', imageSupport: 'unsupported', source: 'provider-metadata', reason: 'Old capability data'}}]);
    window.electron.settings.ai.getInputCapabilities = jest.fn().mockResolvedValue({provider: 'openai', model: 'vision-fixture', imageSupport: 'supported', source: 'provider-metadata', reason: 'Current metadata advertises images'});
    render(<TestHarness/>);
    await screen.findByLabelText(/Describe what you want to do/i);
    fireEvent.change(screen.getByLabelText('Action'), {target: {value: 'plan'}});
    await waitFor(() => expect(window.electron.settings.ai.getInputCapabilities).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole('button', {name: 'Upload Image'})).toBeEnabled());
    expect(screen.getByText('Screenshots: Images supported')).toBeVisible();
});

test('stale SDK guide offers a migration that reuses the current review and repairs the guide first', async () => {
    virtualFS.getLatestContent.mockReturnValue({
        '/SKILL.md':'# Old guide',
        '/index.ts':'import {render} from "./view"; export const renderPlugin = render;',
        '/view.ts':'import css from "./styles.css"; export const render = () => `<div class="panel">Content</div>`;',
        '/styles.css':'.panel {display:grid}',
    });
    runPluginTests.mockResolvedValue({success:true,skipped:false});
    window.electron.aiCodingAgent.smartMode.mockImplementation(async ({requestId}) => {
        const content = JSON.stringify({status:'completed',summary:'Reviewed',findings:[],limitations:[]});
        Promise.resolve().then(()=>streamHandlers.done?.({requestId,fullContent:content}));
        return {success:true,requestId,content};
    });
    let finishMigration;
    window.electron.aiCodingAgent.planCode.mockResolvedValueOnce({success:false,error:'Plugin guide SDK fingerprint is missing or stale.',
        guideRecovery:{schemaVersion:'1.0.0',code:'PLUGIN_GUIDE_SDK_REVIEW_REQUIRED',path:'/SKILL.md',workspaceChanged:false}})
        .mockImplementationOnce(() => new Promise(resolve => {
            finishMigration = () => resolve({success: false, error: 'Migration test stopped before approval'});
        }));
    render(<TestHarness/>);
    const review = await screen.findByRole('button',{name:'Review & repair'});
    await waitFor(()=>expect(review).toBeEnabled());
    fireEvent.click(review);
    const recover = await screen.findByRole('button',{name:'Revise SKILL.md and resume repair'});
    await waitFor(()=>expect(recover).toBeEnabled());
    expect(virtualFS.setFileContent).not.toHaveBeenCalled();
    expect(window.electron.aiCodingAgent.planCode.mock.calls[0][0].repairPaths).not.toContain('/SKILL.md');
    fireEvent.click(recover);
    await waitFor(()=>expect(window.electron.aiCodingAgent.planCode).toHaveBeenCalledTimes(2));
    expect(window.electron.aiCodingAgent.smartMode).toHaveBeenCalledTimes(1);
    const repair = window.electron.aiCodingAgent.planCode.mock.lastCall[0];
    expect(repair.repairPaths).toEqual(['/SKILL.md','/index.ts','/view.ts']);
    expect(repair.prompt).toContain('Pause for human guide approval');
    expect(screen.getByTestId('ai-coding-response').querySelector('strong')).toHaveTextContent(/^Workspace review/);
    await act(async () => finishMigration());
    await screen.findAllByText('Migration test stopped before approval');
    expect(virtualFS.setFileContent).not.toHaveBeenCalled();
});

test('Review workspace reports raw HTML even when the assistant and tests report no defects',async()=>{
    virtualFS.getLatestContent.mockReturnValue({
        '/view.ts':`export const render = () => '<p id="summary">Ready</p>';`,
        '/parts/footer.ts':`export const footer = () => '<footer>Local only</footer>';`,
        '/view.test.ts':`const expected = '<p id="summary">Ready</p>';`,
    });
    runPluginTests.mockResolvedValue({success:true,skipped:false});
    window.electron.aiCodingAgent.smartMode.mockImplementation(async ({requestId})=>{
        const content = JSON.stringify({status:'completed',summary:'Review finished',findings:[],limitations:['Tests have not yet returned results.', 'Visual behavior still needs verification.']});
        Promise.resolve().then(()=>streamHandlers.done?.({requestId,fullContent:content}));
        return {success:true,requestId,content};
    });
    render(<TestHarness/>);
    const button = await screen.findByRole('button',{name:'Review workspace'});
    await waitFor(()=>expect(button).toBeEnabled());
    fireEvent.click(button);
    await waitFor(()=>expect(screen.getByTestId('ai-coding-response')).toHaveTextContent('Handwritten HTML markup needs migration'));
    const report = screen.getByTestId('ai-coding-response');
    expect(report).toHaveTextContent('Tests: the host ran plugin tests successfully.');
    expect(report).not.toHaveTextContent('Tests have not yet returned results.');
    expect(report).toHaveTextContent('Visual behavior still needs verification.');
    expect(report).toHaveTextContent('/view.ts'); expect(report).toHaveTextContent('/parts/footer.ts');
    expect(report).not.toHaveTextContent('/view.test.ts');
    expect(window.electron.aiCodingAgent.smartMode.mock.lastCall[0].context).toContain('SDK HELPER MIGRATION CONTRACT');
    expect(window.electron.aiCodingAgent.planCode).not.toHaveBeenCalled();
    expect(virtualFS.createFile).not.toHaveBeenCalled();
});

test.each([true,false])('Review & Repair checks actual HTML migration after applying a candidate (migrated: %s)',async migrated=>{
    let sources = {'/view.ts':`export const render = () => '<p id="summary">Ready</p>';`};
    virtualFS.getLatestContent.mockImplementation(()=>sources);
    virtualFS.createFile.mockImplementation((path,model)=>{sources = {...sources,[path]:model.getValue()};});
    runPluginTests.mockResolvedValue({success:true,skipped:false});
    window.electron.aiCodingAgent.smartMode.mockImplementation(async ({requestId})=>{
        const content = JSON.stringify({status:'completed',summary:'Tests passed',findings:[],limitations:[]});
        Promise.resolve().then(()=>streamHandlers.done?.({requestId,fullContent:content}));
        return {success:true,requestId,content};
    });
    const candidate = migrated
        ? `import {DOM} from '@anikitenko/fdo-sdk'; export function render() {const dom = new DOM(); return dom.renderHTML(dom.createElement('p',{id:'summary'},'Ready'));}`
        : `export const render = () => '<p id="summary">Ready!</p>';`;
    window.electron.aiCodingAgent.planCode.mockImplementation(async ({requestId})=>({success:true,requestId,content:'### File: /view.ts\n```typescript\n'+candidate+'\n```'}));
    render(<TestHarness/>);
    const button = await screen.findByRole('button',{name:'Review & repair'});
    await waitFor(()=>expect(button).toBeEnabled());
    fireEvent.click(button);
    await waitFor(()=>expect(virtualFS.createFile).toHaveBeenCalled());
    await waitFor(()=>expect(screen.getByTestId('ai-coding-response')).toHaveTextContent('Workspace changes were applied.'));
    expect(window.electron.aiCodingAgent.planCode.mock.lastCall[0].repairPaths).toEqual(['/view.ts']);
    expect(window.electron.aiCodingAgent.planCode.mock.lastCall[0].context).toContain('SDK HELPER MIGRATION CONTRACT');
    expect(window.electron.aiCodingAgent.planCode.mock.lastCall[0].prompt).toContain('handler bindings');
    expect(sources['/view.ts']).toBe(candidate);
    if(migrated) expect(screen.getByTestId('ai-coding-response')).not.toHaveTextContent('SDK-helper migration still needs attention');
    else expect(screen.getByTestId('ai-coding-response')).toHaveTextContent('SDK-helper migration still needs attention');
});

test('a provider result received after unmount cannot create workspace snapshots', async () => {
    let finish;
    const deferred = ({requestId}) => new Promise(resolve => {
        finish = () => resolve({success: true, requestId, content: '// SOLUTION READY TO APPLY\nexport const value = 2;'});
    });
    for (const method of ['generateCode', 'smartMode', 'fixCode', 'planCode']) window.electron.aiCodingAgent[method].mockImplementation(deferred);
    const codeEditor = {getSelection: jest.fn(() => null), getModel: () => ({
        getValue: () => 'export const value = 1;', getLanguageId: () => 'typescript', getValueInRange: () => '',
        getFullModelRange: () => ({}), pushEditOperations: jest.fn(),
    }), focus: jest.fn()};
    const {unmount} = render(<TestHarness codeEditor={codeEditor}/>);
    await waitFor(() => expect(window.electron.settings.ai.getAssistants).toHaveBeenCalled());
    fireEvent.change(screen.getByLabelText('Changes'), {target: {value: 'apply'}});
    fireEvent.change(screen.getByLabelText(/Describe what you want to do/i), {target: {value: 'Change value in /index.ts to 2.'}});
    await waitFor(() => expect(screen.getByRole('button', {name: /Submit/i})).toBeEnabled());
    fireEvent.click(screen.getByRole('button', {name: /Submit/i}));
    await waitFor(() => expect(finish).toBeDefined());
    unmount();
    virtualFS.fs.create.mockClear();
    await act(async () => {finish();});
    expect(virtualFS.fs.create).not.toHaveBeenCalled();
});

test('investigation continues after an announcement, analyzes host diagnostics and keeps source unchanged',async()=>{
    virtualFS.getLatestContent.mockReturnValue({'/index.ts':'export const broken = true;'});
    window.electron.plugin.typecheck=jest.fn().mockResolvedValue({success:false,diagnostics:[{message:'Missing render registration'}]});
    let calls=0;
    window.electron.aiCodingAgent.smartMode.mockImplementation(async({requestId,context,investigation})=>{
        expect(investigation).toBe(true);calls++;
        expect(context).toContain('DEPLOYMENT REVIEW (source evidence only)');
        const content=calls===1?'I will investigate.':calls===2?JSON.stringify({status:'continue',summary:'Read source; verify the failure.',actions:[{tool:'typecheck'}],findings:[],limitations:[]})
            :JSON.stringify({status:'partial',summary:'Confirmed missing render registration.',actions:[],findings:[{severity:'error',file:'/index.ts',issue:'Render is not registered.',evidence:'Host typecheck: Missing render registration',repair:'Register the render handler.'}],limitations:['Live UI was not inspected.']});
        if(calls===3)expect(context).toContain('Missing render registration');
        return {success:true,requestId,content};
    });
    render(<TestHarness/>);
    const input=await screen.findByLabelText(/Describe what you want to do/i);
    fireEvent.change(input,{target:{value:'Investigate why my plugin UI is not starting'}});
    fireEvent.click(screen.getByRole('button',{name:/^Submit$/}));
    await screen.findAllByText(/Confirmed missing render registration/);
    expect(calls).toBe(3);expect(window.electron.plugin.typecheck).toHaveBeenCalledTimes(1);
    expect(virtualFS.setFileContent).not.toHaveBeenCalled();expect(window.electron.aiCodingAgent.planCode).not.toHaveBeenCalled();
    expect(screen.getByText(/Investigation actions:/)).toHaveTextContent('typecheck');
});

test.each(['repair','continue','stale','late-stale','failed','allowance','missing-source'])('an exhausted review keeps a usable recovery action: %s',async mode=>{
    let sources={'/view.ts':`export const render = () => '<p id="summary">Ready</p>';`};
    virtualFS.getLatestContent.mockImplementation(()=>sources);
    virtualFS.createFile.mockImplementation((path,model)=>{sources={...sources,[path]:model.getValue()};});
    runPluginTests.mockResolvedValue({success:true,skipped:false});
    window.electron.aiCodingAgent.smartMode.mockImplementation(async({requestId})=>({success:true,requestId,
        content:JSON.stringify({status:'partial',summary:'The investigation reached its budget.',findings:[],limitations:['Runtime not inspected.']}),
        usage:{input_tokens:200000,output_tokens:100}}));
    const candidate=`import {DOM} from '@anikitenko/fdo-sdk'; export function render(){const dom=new DOM();return dom.renderHTML(dom.createElement('p',{id:'summary'},'Ready'));}`;
    window.electron.aiCodingAgent.planCode.mockImplementation(async({requestId})=>({success:true,requestId,content:'### File: /view.ts\n```typescript\n'+candidate+'\n```'}));
    let finish;
    if(mode==='late-stale')window.electron.aiCodingAgent.planCode.mockImplementationOnce(({requestId})=>new Promise(resolve=>{
        finish=()=>resolve({success:true,requestId,content:'### File: /view.ts\n```typescript\n'+candidate+'\n```'});
    }));
    if(mode==='failed')window.electron.aiCodingAgent.planCode.mockResolvedValueOnce({success:false,error:'Fixture provider could not finish.'});
    if (mode === 'missing-source') window.electron.aiCodingAgent.planCode.mockResolvedValueOnce({
        success: false, error: 'FDO could not identify a complete module for /view.ts.',
        failure: {schemaVersion: '1.0.0', code: 'SCOPED_REPAIR_SOURCE_MISSING', path: '/view.ts', workspaceChanged: false},
    });
    if (mode === 'allowance') window.electron.aiCodingAgent.planCode.mockResolvedValueOnce({
        success: false, error: 'The repair of /view.ts exceeded its complete-file response allowance.',
        failure: {schemaVersion: '1.0.0', code: 'SCOPED_REPAIR_ALLOWANCE_EXCEEDED', path: '/view.ts', workspaceChanged: false},
    });
    virtualFS.notifications = {subscribe: jest.fn(() => jest.fn())};
    render(<HotkeysProvider>
        <BuildOutputTerminalComponent selectedTabId="ai-agent" setSelectedTabId={jest.fn()}/>
    </HotkeysProvider>);
    const review=await screen.findByRole('button',{name:'Review & repair'});
    await waitFor(()=>expect(review).toBeEnabled());fireEvent.click(review);
    const recover=await screen.findByRole('button',{name:'Repair confirmed findings'});
    await waitFor(()=>expect(recover).toBeEnabled());
    await waitFor(()=>expect(screen.getByTestId('ai-agent-status-trigger')).toHaveAttribute('aria-expanded','false'));
    expect(screen.getByTestId('ai-coding-response')).toHaveTextContent('1 confirmed finding(s) are saved');
    expect(screen.getByTestId('ai-coding-response')).not.toHaveTextContent('No confirmed issues were identified');
    expect(window.electron.aiCodingAgent.planCode).not.toHaveBeenCalled();
    if(mode==='repair'){
        fireEvent.click(recover);
        await waitFor(()=>expect(sources['/view.ts']).toBe(candidate));
        expect(window.electron.aiCodingAgent.smartMode).toHaveBeenCalledTimes(1);
        expect(window.electron.aiCodingAgent.planCode.mock.lastCall[0].repairPaths).toEqual(['/view.ts']);
        await waitFor(()=>expect(screen.queryByRole('button',{name:'Repair confirmed findings'})).toBeNull());
        expect(screen.getByRole('button',{name:'Continue review'})).toBeVisible();
    }else if(mode==='continue'){
        let finishAnalysis;
        window.electron.aiCodingAgent.smartMode.mockImplementationOnce(({requestId}) => new Promise(resolve => {
            finishAnalysis = () => resolve({success: true, requestId,
                content: JSON.stringify({status: 'partial', summary: 'Review continued.', findings: [], limitations: ['Runtime not inspected.']}),
                usage: {input_tokens: 200000, output_tokens: 100}});
        }));
        fireEvent.click(screen.getByRole('button',{name:'Continue review'}));
        await waitFor(()=>expect(window.electron.aiCodingAgent.smartMode).toHaveBeenCalledTimes(2));
        const {requestId} = window.electron.aiCodingAgent.smartMode.mock.lastCall[0];
        const progress = screen.getByRole('dialog', {name: 'AI Coding Assistant status'});
        await act(async () => streamHandlers.delta({requestId, content: 'a'.repeat(100000)}));
        const now = jest.spyOn(Date, 'now');
        let wallTime = now();
        wallTime += 6000;
        // A render that samples wall time directly would report a different
        // rate on each parent update, even with no additional stream data.
        now.mockImplementation(() => wallTime += 10);
        try {
            await act(async () => streamHandlers.delta({requestId, type: 'status', message: 'First answer', metadata: {phase: 'first-content'}}));
            expect(progress).toHaveTextContent('100,000 answer characters received. Receiving answer text.');
        } finally {
            now.mockRestore();
            await act(async () => finishAnalysis());
        }
        await waitFor(()=>expect(screen.getByRole('button',{name:'Continue review'})).toBeEnabled());
        expect(window.electron.aiCodingAgent.smartMode.mock.lastCall[0].context).toContain('Continue the saved review');
        expect(runPluginTests).toHaveBeenCalledTimes(1);
        expect(window.electron.aiCodingAgent.planCode).not.toHaveBeenCalled();
    }else if(mode==='late-stale'){
        fireEvent.click(recover);
        await waitFor(()=>expect(finish).toBeDefined());
        sources={...sources,'/view.ts':'export const newer=true;'};
        await act(async()=>finish());
        await screen.findAllByText(/workspace changed since this review/);
        expect(sources['/view.ts']).toBe('export const newer=true;');
        expect(virtualFS.createFile).not.toHaveBeenCalled();
    }else if(mode==='allowance' || mode==='missing-source'){
        fireEvent.click(recover);
        await waitFor(() => expect(screen.getByTestId('ai-coding-error')).toHaveTextContent('Recovery point saved in Snapshots as snapshot-1.'));
        expect(virtualFS.fs.create).toHaveBeenCalledTimes(1);
        expect(virtualFS.createFile).not.toHaveBeenCalled();
        expect(window.electron.aiCodingAgent.planCode).toHaveBeenCalledTimes(1);
        const retry = screen.getByRole('button', {name: 'Continue targeted repair'});
        await waitFor(() => expect(retry).toBeEnabled());
        fireEvent.click(retry);
        await waitFor(() => expect(sources['/view.ts']).toBe(candidate));
        expect(window.electron.aiCodingAgent.smartMode).toHaveBeenCalledTimes(1);
        expect(window.electron.aiCodingAgent.planCode).toHaveBeenCalledTimes(2);
        expect(window.electron.aiCodingAgent.planCode.mock.lastCall[0]).toMatchObject({
            repairPaths: ['/view.ts'], repairRecoveryPath: '/view.ts',
        });
    }else if(mode==='failed'){
        fireEvent.click(recover);
        await screen.findAllByText('Fixture provider could not finish.');
        await waitFor(()=>expect(recover).toBeEnabled());fireEvent.click(recover);
        await waitFor(()=>expect(sources['/view.ts']).toBe(candidate));
        expect(window.electron.aiCodingAgent.smartMode).toHaveBeenCalledTimes(1);
        expect(window.electron.aiCodingAgent.planCode).toHaveBeenCalledTimes(2);
    }else{
        sources={...sources,'/view.ts':'export const newer=true;'};
        fireEvent.click(recover);
        await waitFor(() => expect(screen.getByTestId('ai-coding-error')).toHaveTextContent(/workspace changed since this review/));
        expect(window.electron.aiCodingAgent.smartMode).toHaveBeenCalledTimes(1);
        expect(window.electron.aiCodingAgent.planCode).not.toHaveBeenCalled();
    }
});

test('a late editor failure reports applied review repairs and does not expand their scope',async()=>{
    let sources={'/index.ts':'export const existing=true;','/view.ts':`export const render=()=>'<p>Ready</p>';`};
    const candidate=`import {DOM} from '@anikitenko/fdo-sdk';export const render=()=>new DOM().renderHTML(new DOM().createElement('p',{},'Ready'));`;
    virtualFS.getLatestContent.mockImplementation(()=>sources);
    virtualFS.createFile.mockImplementation((path,model)=>{sources={...sources,[path]:model.getValue()};});
    virtualFS.listModels.mockReturnValue([{uri:monaco.Uri.file('/index.ts')}]);
    const markers=jest.spyOn(monaco.editor,'getModelMarkers').mockImplementation(()=>sources['/view.ts']===candidate
        ?[{severity:8,startLineNumber:1,startColumn:1,message:'Fixture entry diagnostic'}]:[]);
    runPluginTests.mockResolvedValue({success:true,skipped:false});
    window.electron.aiCodingAgent.smartMode.mockImplementation(async({requestId})=>({success:true,requestId,
        content:JSON.stringify({status:'completed',summary:'Tests passed.',findings:[],limitations:[]})}));
    window.electron.aiCodingAgent.planCode.mockImplementation(async({requestId})=>({success:true,requestId,content:'### File: /view.ts\n```typescript\n'+candidate+'\n```'}));
    try{
        render(<TestHarness/>);
        const review=await screen.findByRole('button',{name:'Review & repair'});
        await waitFor(()=>expect(review).toBeEnabled());fireEvent.click(review);
        await screen.findAllByText(/outside the approved repair scope/);
        expect(screen.getByTestId('ai-coding-response')).toHaveTextContent('Workspace changes were applied.');
        expect(screen.getByTestId('ai-coding-response')).not.toHaveTextContent('Workspace files were unchanged.');
        expect(sources['/view.ts']).toBe(candidate);
        expect(sources['/index.ts']).toBe('export const existing=true;');
        expect(window.electron.aiCodingAgent.planCode).toHaveBeenCalledTimes(1);
        expect(screen.getByRole('button',{name:'Continue review'})).toBeVisible();
    }finally{markers.mockRestore();}
});

test('a stale fingerprint during candidate validation offers guide review and resumes the retained proposal', async () => {
    const originalGuide = '# Existing guide\n\n<!-- fdo-acceptance -->\n~~~json\n[{"id":"proof","description":"Verify value","testFile":"/logic.test.ts","testName":"proof"}]\n~~~';
    const stamped = originalGuide + '\n\n<!-- fdo-sdk-fingerprint: ' + 'a'.repeat(64) + ' -->';
    const sources = {'/logic.ts': 'export const value = 1;', '/logic.test.ts': 'import {test} from "node:test"; import assert from "node:assert/strict"; import {value} from "./logic"; test("proof", () => {assert.equal(value,2);});'};
    const sections = entries => Object.entries(entries).map(([path,content]) => '### File: ' + path + '\n```' + (path === '/SKILL.md' ? 'markdown' : 'typescript') + '\n' + content + '\n```').join('\n\n');
    virtualFS.getLatestContent.mockReturnValue({'/SKILL.md': originalGuide});
    window.electron.aiCodingAgent.planCode.mockImplementationOnce(async ({requestId}) => {
        const content = sections(sources);
        streamHandlers.done?.({requestId,fullContent:content});
        return {success:true,requestId,content};
    }).mockResolvedValueOnce({success:false,error:'Plugin guide SDK fingerprint is missing or stale.',
        guideRecovery:{schemaVersion:'1.0.0',code:'PLUGIN_GUIDE_SDK_REVIEW_REQUIRED',path:'/SKILL.md',workspaceChanged:false}});
    window.electron.plugin.runTests.mockResolvedValueOnce({success:false,output:'\ntest at logic.test.js:1:1\nAssertionError: incorrect value'}).mockResolvedValue({success:true,results:[{file:'/logic.test.ts',name:'proof',passed:true}]});
    render(<TestHarness/>);
    fireEvent.change(await screen.findByLabelText(/Describe what you want to do/i), {target:{value:'Create /logic.ts and its tests.'}});
    fireEvent.change(screen.getByLabelText('Action'), {target:{value:'plan'}});
    fireEvent.click(screen.getByRole('button', {name:/Submit/i}));
    const revise = await screen.findByRole('button', {name:'Revise SKILL.md and resume repair'});
    await waitFor(() => expect(revise).toBeEnabled());
    expect(virtualFS.createFile).not.toHaveBeenCalled();
    const failedRequest = window.electron.aiCodingAgent.planCode.mock.lastCall[0];
    window.electron.aiCodingAgent.planCode.mockImplementationOnce(async ({requestId,repairPaths}) => {
        const fixed = {...sources, '/logic.ts':'export const value = 2;', '/SKILL.md':stamped};
        return {success:true,requestId,content:sections(Object.fromEntries(repairPaths.map(path=>[path,fixed[path]])))};
    });
    await finishCandidateRepair(revise);
    await waitFor(() => expect(window.electron.aiCodingAgent.planCode).toHaveBeenCalledTimes(3));
    expect(window.electron.aiCodingAgent.planCode.mock.lastCall[0]).toMatchObject({
        refreshGuideFingerprint:true, workspaceFiles:failedRequest.workspaceFiles, repairPaths:['/SKILL.md',...failedRequest.repairPaths]
    });
    expect(JSON.stringify([...virtualFS.createFile.mock.calls,...virtualFS.setFileContent.mock.calls])).toContain('fdo-sdk-fingerprint');
});

test.each([true, false])('missing module recovery keeps the full requirements and submits once (checkpoint=%s)', async resumable => {
    const checkpointId = '12345678-1234-1234-1234-123456789abc';
    const requirements = 'Build a JSON inspector with nested values.';
    virtualFS.sandboxName = 'retry-missing-source';
    window.electron.aiCodingAgent.planCode.mockImplementationOnce(async ({requestId}) => ({
        success: false, requestId, error: 'Incomplete source response', failure: {schemaVersion: '1.0.0',
            code: 'WORKSPACE_SOURCE_MISSING', stage: 'file-generation', path: '/index.ts', workspaceChanged: false,
            completedFileCount: 4, resumable, ...(resumable ? {checkpointId} : {}),
            recoveryActions: resumable ? ['resume', 'smaller-scope'] : ['smaller-scope']},
    }));
    let finishRetry;
    window.electron.aiCodingAgent.planCode.mockImplementationOnce(() => new Promise(resolve => {finishRetry = resolve;}));
    render(<TestHarness/>);
    fireEvent.change(await screen.findByLabelText(/Describe what you want to do/i), {target: {value: requirements}});
    fireEvent.change(screen.getByLabelText('Action'), {target: {value: 'plan'}});
    fireEvent.click(screen.getByRole('button', {name: /Submit/i}));
    const retry = await screen.findByRole('button', {name: resumable ? 'Retry /index.ts' : 'Retry original request'});
    expect(screen.queryByRole('button', {name: 'Retry with smaller scope'})).toBeNull();
    expect(screen.getByTestId('ai-coding-error')).toHaveTextContent(resumable ? '4 validated files' : 'no resumable checkpoint');
    fireEvent.click(retry);
    fireEvent.click(retry);
    await waitFor(() => expect(window.electron.aiCodingAgent.planCode).toHaveBeenCalledTimes(2));
    const payload = window.electron.aiCodingAgent.planCode.mock.lastCall[0];
    expect(payload.userRequirements).toBe(requirements);
    if (resumable) expect(payload).toMatchObject({checkpointId, recoveryMode: 'resume', recoveryPath: '/index.ts'});
    else expect(payload.checkpointId).toBeUndefined();
    expect(virtualFS.createFile).not.toHaveBeenCalled();
    await act(async () => finishRetry({success: false, error: 'End fixture'}));
});

test.each(['WORKSPACE_CAPABILITY_BLOCKED', 'WORKSPACE_FILE_RETRY_INCOMPLETE'])(
    'editing requirements after %s costs no provider request', async code => {
        const requirements = 'Use the documented SDK operation to connect.';
        window.electron.aiCodingAgent.planCode.mockImplementationOnce(async ({requestId}) => ({
            success: false, requestId, error: 'File recovery stopped', failure: {
                schemaVersion: '1.0.0', code, stage: 'file-generation', path: '/index.ts',
                workspaceChanged: false, resumable: false, recoveryActions: ['smaller-scope'],
            },
        }));
        render(<TestHarness/>);
        const input = await screen.findByLabelText(/Describe what you want to do/i);
        fireEvent.change(input, {target: {value: requirements}});
        fireEvent.change(screen.getByLabelText('Action'), {target: {value: 'plan'}});
        fireEvent.click(screen.getByRole('button', {name: /Submit/i}));
        const edit = await screen.findByRole('button', {name: 'Edit request'});
        expect(screen.queryByRole('button', {name: 'Retry /index.ts'})).toBeNull();
        fireEvent.click(edit);
        expect(input).toHaveValue(requirements);
        expect(window.electron.aiCodingAgent.planCode).toHaveBeenCalledTimes(1);
        expect(virtualFS.createFile).not.toHaveBeenCalled();
    });

test.each([[[]], [['Keep', 'Remove']], [['A', 'B', 'C', 'D', 'E']]])('developer keyboard shortcuts follow actual choices %#', async options => {
    const onAnswer = jest.fn(), onStop = jest.fn();
    render(<AiCodingDecisionDialog decision={{questions: [{question: 'Which option?', options}]}} onAnswer={onAnswer} onStop={onStop}/>);
    const field = await screen.findByRole('textbox', {name: 'Your answer'});
    const question = screen.getByText('Which option?');
    fireEvent.keyDown(question, {key: '9'});
    expect(onAnswer).not.toHaveBeenCalled();
    fireEvent.keyDown(question, {key: String(options.length + 1)});
    expect(field).toHaveFocus();
    fireEvent.keyDown(field, {key: '1'});
    expect(onAnswer).not.toHaveBeenCalled();
    fireEvent.change(field, {target: {value: 'My choice'}});
    fireEvent.keyDown(field, {key: 'Enter'});
    await waitFor(() => expect(onAnswer).toHaveBeenCalledWith(['My choice']));
    expect(onStop).not.toHaveBeenCalled();
});

test('developer decision supports two choices and cancellation without a default answer', async () => {
    const onAnswer = jest.fn(), onStop = jest.fn();
    const questions = [{question: 'Which shortcut?', options: ['Enter', 'Escape']}, {question: 'Where?', options: []}];
    render(<AiCodingDecisionDialog decision={{questions}} onAnswer={onAnswer} onStop={onStop}/>);
    fireEvent.keyDown(await screen.findByText('Which shortcut?'), {key: '2'});
    await screen.findByText('Where?');
    fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(onAnswer).not.toHaveBeenCalled();
});

test('arrow navigation keeps file mentions linked to the prompt and ignores IME input', async () => {
    virtualFS.getLatestContent.mockReturnValue(Object.fromEntries(
        Array.from({length: 8}, (_, index) => ['/main' + index + '.ts', 'export {};'])));
    render(<TestHarness/>);
    const input = await screen.findByLabelText(/Describe what you want to do/i);
    fireEvent.change(input, {target: {value: 'Inspect @main'}});
    const list = await screen.findByRole('listbox', {name: 'Workspace file suggestions'});
    const options = within(list).getAllByRole('option');
    expect(options).toHaveLength(8);
    expect(input).toHaveAttribute('aria-controls', list.id);
    expect(input).toHaveAttribute('aria-activedescendant', options[0].id);
    options[7].scrollIntoView = jest.fn();
    fireEvent.keyDown(input, {key: 'ArrowUp', isComposing: true});
    fireEvent.keyDown(input, {key: 'Enter', keyCode: 229});
    expect(input).toHaveValue('Inspect @main');
    expect(options[0]).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(input, {key: 'ArrowUp'});
    expect(options[7].scrollIntoView).toHaveBeenCalledWith(expect.objectContaining({block: 'nearest'}));
    expect(input).toHaveAttribute('aria-activedescendant', options[7].id);
    fireEvent.keyDown(input, {key: 'Enter'});
    expect(input).toHaveValue('Inspect @main7.ts ');
    expect(input).not.toHaveAttribute('aria-activedescendant');
    expect(input).not.toHaveAttribute('aria-controls');
});

test('a linked repair shows Pause and Stop and loads a staged proposal into Review', async () => {
    const pause = jest.fn();
    const stop = jest.fn();
    const run = {
        taskId: 'task-repair',
        attemptId: 'attempt-1',
        issueId: 'issue-1',
        issueNumber: 1,
        status: 'running',
        progress: 'Repairing /src/calculator.js',
        completed: [],
        pending: ['/src/calculator.js'],
        scope: ['/src/calculator.js'],
        history: [],
        writes: 0,
        writeAuthority: false,
    };
    const {rerender} = render(<TestHarness writeGate={jest.fn()} repairBrief={{
        issueId: 'issue-1', issueNumber: 1, attemptId: 'attempt-1', prompt: 'Repair the decimal display.',
    }} repairRun={run} repairController={{pause, stop}} onNavigate={jest.fn()}/>);
    const repair = await screen.findByRole('region', {name: 'Linked repair'});
    expect(repair).toBeVisible();
    expect(within(repair).getByRole('button', {name: 'Pause'})).toBeVisible();
    expect(within(repair).getByRole('button', {name: 'Stop'})).toBeVisible();
    fireEvent.click(within(repair).getByRole('button', {name: 'Pause'}));
    expect(pause).toHaveBeenCalled();
    fireEvent.click(within(repair).getByRole('button', {name: 'Stop'}));
    expect(stop).toHaveBeenCalled();
    expect(window.electron.aiCodingAgent.smartMode).not.toHaveBeenCalled();
    expect(window.electron.aiCodingAgent.planCode).not.toHaveBeenCalled();

    rerender(<TestHarness writeGate={jest.fn()} taskSection="Review" repairBrief={{
        issueId: 'issue-1', issueNumber: 1, attemptId: 'attempt-1', prompt: 'Repair the decimal display.',
        proposal: [{path: '/src/calculator.js', content: 'export function add(a, b) { return Number((a + b).toFixed(12)); }'}],
        review: true,
    }} repairRun={{...run, status: 'needs_review', progress: 'Proposal ready for review',
        proposal: [{path: '/src/calculator.js', content: 'export function add(a, b) { return Number((a + b).toFixed(12)); }'}],
        completed: [{path: '/src/calculator.js', content: 'export function add(a, b) { return Number((a + b).toFixed(12)); }'}],
        pending: []}} repairController={{pause, stop}} onNavigate={jest.fn()}/>);
    expect(await screen.findByRole('region', {name: 'Staged proposal'})).toBeVisible();
    expect(screen.getAllByText(/toFixed\(12\)/).length).toBeGreaterThan(0);
    expect(window.electron.aiCodingAgent.planCode).not.toHaveBeenCalled();
    expect(window.electron.aiCodingAgent.smartMode).not.toHaveBeenCalled();
});

test('reopening the same repair attempt keeps an edited composer draft', async () => {
    const brief = {
        issueId: 'issue-1',
        issueNumber: 1,
        attemptId: 'attempt-1',
        prompt: 'Repair the decimal display.',
    };
    const {rerender} = render(<TestHarness writeGate={jest.fn()} repairBrief={brief}/>);
    const input = await screen.findByLabelText(/Describe what you want to do/i);
    await waitFor(() => expect(input).toHaveValue('Repair the decimal display.'));
    fireEvent.change(input, {target: {value: 'Keep this edited repair draft'}});
    rerender(<TestHarness writeGate={jest.fn()} repairBrief={{...brief}}/>);
    expect(input).toHaveValue('Keep this edited repair draft');
    expect(window.electron.aiCodingAgent.smartMode).not.toHaveBeenCalled();
});

test('a failed linked proposal typecheck prevents the staged file from being written', async () => {
    const {createWriteGate} = require('../../../src/components/editor/utils/assistantTasks');
    const issue = {
        id: 'issue-1',
        number: 1,
        title: '0.1 + 0.2 shows 0.30000000000000004',
        status: 'needs_review',
        revision: 3,
        observed: 'Adding 0.1 and 0.2 displays 0.30000000000000004.',
        expected: 'The display shows 0.3.',
        relativePaths: ['logic.ts'],
        attempts: [{id: 'attempt-1', taskId: 'task-repair', taskLink: 'linked', status: 'completed'}],
        activity: [],
    };
    window.electron.aiCodingAgent.pluginIssues = jest.fn(async ({op, id}) => {
        if (op === 'get' && id === issue.id) return {ok: true, issue};
        return {ok: false, error: 'unexpected'};
    });
    virtualFS.getLatestContent.mockReturnValue({
        '/index.ts': 'export const plugin = true;',
        '/logic.ts': 'export function add(a, b) { return a + b; }',
    });
    const proposal = [{path: '/logic.ts', content: 'export function add(a, b) { return Number((a + b).toFixed(12)); }'}];
    const {fingerprintWorkspaceFiles} = require('../../../src/components/editor/utils/pluginIssueRepairTask');
    const workspaceRevision = fingerprintWorkspaceFiles(Object.entries(virtualFS.getLatestContent())
        .map(([path, content]) => ({path, content})));
    render(<TestHarness writeGate={createWriteGate()} taskSection="Review"
        repairController={{lookup: () => ({status: 'needs_review', proposal, workspaceRevision})}} repairBrief={{
        issueId: 'issue-1', issueNumber: 1, attemptId: 'attempt-1', prompt: 'Repair the decimal display.',
        proposal, review: true,
    }} repairRun={{
        taskId: 'task-repair', attemptId: 'attempt-1', issueId: 'issue-1', issueNumber: 1,
        status: 'needs_review', progress: 'Proposal ready for review', proposal,
        completed: proposal, pending: [], scope: ['/logic.ts'], history: [], writes: 0, writeAuthority: false,
    }}/>);
    expect(await screen.findByRole('region', {name: 'Review issue 1'})).toBeVisible();
    window.electron.plugin.typecheck.mockResolvedValue({success: false, errors: ['starter tests still describe inspectJson']});
    window.electron.plugin.runTests.mockResolvedValue({success: false, skipped: false});
    fireEvent.click(screen.getByRole('button', {name: 'Apply proposed changes'}));
    await waitFor(() => expect(window.electron.plugin.typecheck).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole('button', {name: 'Apply proposed changes'})).toBeEnabled());
    expect(virtualFS.createFile).not.toHaveBeenCalled();
    expect(screen.getByText('Proposal state: Proposed')).toBeVisible();
    expect(screen.getByRole('button', {name: 'Verify and close'})).toBeDisabled();
});

test('a linked repair question after the provider reply stays answerable', async () => {
    window.electron.aiCodingAgent.answerDecision = jest.fn().mockResolvedValue({success: true});
    const requestId = 'repair-live-1';
    render(<TestHarness writeGate={jest.fn()} repairBrief={{
        issueId: 'issue-1', issueNumber: 1, attemptId: 'attempt-1', prompt: 'Repair the decimal display.',
    }} repairRun={{
        taskId: 'task-repair', attemptId: 'attempt-1', issueId: 'issue-1', issueNumber: 1,
        status: 'running', progress: 'Repairing /logic.ts', activeRequestId: requestId,
        completed: [], pending: ['/logic.ts'], scope: ['/logic.ts'], history: [], writes: 0, writeAuthority: false,
    }}/>);
    expect(await screen.findByRole('region', {name: 'Linked repair'})).toBeVisible();
    streamHandlers.delta({
        requestId,
        decisionId: 'decimal-choice',
        type: 'developer-decision',
        questions: [{question: 'Keep whole-number sums unchanged?', options: ['Yes', 'No']}],
    });
    expect(await screen.findByRole('dialog', {name: 'Developer input'})).toBeVisible();
    expect(screen.getByText('Keep whole-number sums unchanged?')).toBeVisible();
});
