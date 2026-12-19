import React from 'react';
import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import AssistantPlugin from '../../../src/components/editor/AssistantPlugin';
import {policyKeys} from '../../../src/components/editor/utils/assistantPolicy';

const primary = {id: 'a', name: 'First', provider: 'ollama', model: 'alpha', purpose: 'coding', default: true};
const replacement = {id: 'b', name: 'Second', provider: 'ollama', model: 'beta', purpose: 'coding'};
const original = window.electron;
const button = name => screen.getByRole('button', {name});
let update, agent, activity;

beforeEach(() => {
    localStorage.clear();
    activity = jest.fn();
    agent = {
        on: {streamDelta: () => () => {}},
        getGenerationCheckpoint: jest.fn().mockResolvedValue({success: true}),
        planCode: jest.fn().mockResolvedValue({success: false, error: 'End of provider stub'}),
    };
    window.electron = {...original, aiCodingAgent: agent, plugin: {getAll: jest.fn().mockResolvedValue({plugins: []})},
        settings: {ai: {getAssistants: async () => [primary, replacement],
            on: {updated: callback => {update = items => act(() => callback(null, items));}},
            off: {updated: jest.fn()}}}};
});
afterEach(() => {
    window.electron = original;
    localStorage.clear();
});

async function preview({pin = false} = {}) {
    const go = jest.fn();
    const view = (active, section = 'Create plugin') => <AssistantPlugin workspace="sandbox_current" taskSection={section}
        taskActive={active} taskVisible={active} onNavigate={go} onActivityChange={activity} eventDocument={document}/>;
    const {rerender} = render(view(true));
    const picker = await screen.findByLabelText('Task assistant');
    if (pin) fireEvent.change(picker, {target: {value: primary.id}});
    fireEvent.change(screen.getByLabelText('Plugin name'), {target: {value: 'Cost Lens'}});
    fireEvent.change(screen.getByLabelText('What should it do?'), {target: {value: 'Show daily AWS costs'}});
    fireEvent.change(screen.getByLabelText(/How will you verify/), {target: {value: 'Keep zero values'}});
    fireEvent.click(button('Preview guide'));
    await screen.findByText(/cost-lens\//);
    await waitFor(() => expect(agent.getGenerationCheckpoint).toHaveBeenCalled());
    return (active, section) => rerender(view(active, section));
}

async function openGuide(action) {
    let emit, finish;
    agent.on.streamDelta = callback => {emit = callback; return () => {};};
    agent.planCode.mockImplementation(({requestId}) => new Promise(resolve => {
        finish = resolve;
        emit({type: 'skill-review', requestId, content: '# Cost Lens'});
    }));
    const show = await preview();
    fireEvent.click(button('Generate SKILL.md'));
    if (action) fireEvent.click(button(action));
    await waitFor(() => expect(agent.planCode).toHaveBeenCalled());
    show(true, 'Agent execution');
    return () => act(async () => finish({success: false, error: 'End of provider stub'}));
}

test.each([
    ['Share once & run', 'Reviewer'],
    ['Run solo', 'Solo'],
])('guide approval shows the planned files and the actual run settings after %s', async (action, mode) => {
    localStorage.setItem(policyKeys('sandbox_current')[0], JSON.stringify({mode: 'reviewer', secondary: replacement.id, retry: true}));
    const endRun = await openGuide(action);
    update([{...primary, model: 'changed'}]);
    expect(screen.getByLabelText('Plugin guide')).toHaveValue('# Cost Lens');
    expect(screen.getByText('cost-lens/')).toBeVisible();
    expect(screen.getByRole('heading', {name: 'Planned files'})).toBeVisible();
    for (const file of ['/SKILL.md', '/package.json', '/index.ts', '/render.tsx', '/render.test.ts']) {
        expect(screen.getByText(file)).toBeVisible();
    }
    const summary = screen.getByLabelText('Run settings');
    expect(summary).toHaveTextContent('Independent');
    expect(summary).toHaveTextContent(mode);
    expect(summary).toHaveTextContent('First · alpha');
    if (mode === 'Solo') expect(summary).not.toHaveTextContent('Second');
    else expect(summary).toHaveTextContent('Second · beta');
    expect(button('Approve guide & run')).toBeEnabled();
    await endRun();
});

test('compatibility checks keep focus, guard duplicate requests and announce results without pulling focus back', async () => {
    let complete;
    agent.reviewSkill = jest.fn(() => new Promise(resolve => {complete = resolve;}));
    const endRun = await openGuide();
    const check = button('Check compatibility');
    const status = screen.getByRole('status');
    fireEvent.click(check);
    expect(check).toHaveFocus();
    expect(check).not.toHaveAttribute('disabled');
    expect(check).toHaveAttribute('aria-disabled', 'true');
    expect(status).toHaveTextContent('Reviewing plugin guide');
    fireEvent.click(check);
    expect(agent.reviewSkill).toHaveBeenCalledTimes(1);
    expect(button('Approve guide & run')).toBeDisabled();
    await act(async () => complete({success: true, report: {sdkVersion: '1.0'}}));
    expect(status).toHaveTextContent('Compatibility check passed');
    expect(check).toHaveAccessibleDescription(/Compatibility check passed/);
    expect(button('Approve guide & run')).toHaveAccessibleDescription(/Compatibility check passed/);
    expect(check).toHaveFocus();
    expect(check).not.toHaveAttribute('aria-disabled');

    fireEvent.click(check);
    const stop = button('Stop');
    stop.focus();
    await act(async () => complete({success: false, error: 'Missing SDK contract'}));
    expect(status).toHaveTextContent('Missing SDK contract');
    expect(stop).toHaveFocus();
    await endRun();
});

test('an empty refresh while a preview is in the background retains the brief and requires review of a replacement', async () => {
    const show = await preview();
    show(false);
    update([]);
    expect(activity.mock.calls.at(-1)[0].error).toMatch(/unavailable/);
    show(true);
    expect(screen.getByText(/Add a coding assistant/)).toBeVisible();
    const brief = screen.getByText(/Show daily AWS costs/);
    expect(brief).toHaveTextContent('Keep zero values');
    expect(button('Generate SKILL.md')).toBeDisabled();
    update([replacement]);
    expect(button('Generate SKILL.md')).toBeDisabled();
    expect(agent.planCode).not.toHaveBeenCalled();
    fireEvent.click(button(/Review with Second/));
    expect(button('Generate SKILL.md')).toBeEnabled();
    expect(agent.planCode).not.toHaveBeenCalled();
    fireEvent.click(button('Generate SKILL.md'));
    await waitFor(() => expect(agent.planCode).toHaveBeenCalledWith(expect.objectContaining({
        assistantId: 'b', workspaceId: 'sandbox_cost-lens', workspaceFiles: [], context: '', newPlugin: true,
        prompt: expect.stringContaining('Keep zero values'),
    })));
});

test('a removed explicit selection requires choosing a replacement and cannot silently resume a checkpoint', async () => {
    agent.getGenerationCheckpoint.mockResolvedValue({success: true,
        checkpoint: {id: 'checkpoint-A', canResume: true, requirements: 'Restore my original requirements'}});
    await preview({pin: true});
    update([replacement]);
    expect(button('Resume generation')).toBeDisabled();
    expect(screen.getByLabelText('Task assistant')).toHaveValue('');
    fireEvent.change(screen.getByLabelText('Task assistant'), {target: {value: replacement.id}});
    expect(button('Resume generation')).toBeDisabled();
    fireEvent.click(button(/Review with Second/));
    fireEvent.click(button('Resume generation'));
    await waitFor(() => expect(agent.planCode).toHaveBeenCalledWith(expect.objectContaining({
        assistantId: 'b', checkpointId: 'checkpoint-A', recoveryMode: 'resume', prompt: 'Restore my original requirements',
    })));
});

test('changing a destination under the same ID cancels pending approval and preserves editable fields', async () => {
    localStorage.setItem(policyKeys('sandbox_current')[0], JSON.stringify({read: false}));
    await preview();
    fireEvent.click(button('Generate SKILL.md'));
    expect(await screen.findByRole('dialog')).toBeVisible();
    update([{...primary, model: 'changed'}]);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(button('Generate SKILL.md')).toBeDisabled();
    expect(agent.planCode).not.toHaveBeenCalled();
    fireEvent.click(button('Edit brief'));
    expect(screen.getByLabelText('Plugin name')).toHaveValue('Cost Lens');
    expect(screen.getByLabelText('What should it do?')).toHaveValue('Show daily AWS costs');
    expect(screen.getByLabelText(/How will you verify/)).toHaveValue('Keep zero values');
});

test('checkpoint preview, Context and dispatch use the same saved requirements', async () => {
    const requirements = 'Restore costs in €';
    agent.getGenerationCheckpoint.mockResolvedValue({success: true, checkpoint: {id: 'saved', canResume: true, requirements}});
    const show = await preview();
    expect(screen.getByText(requirements)).toBeVisible();
    show(true, 'Context');
    fireEvent.click(screen.getByText('Request text'));
    expect(screen.getByText(requirements)).toBeVisible();
    expect(screen.getByText('20 bytes · UTF-8')).toBeVisible();
    show(true);
    fireEvent.click(button('Resume generation'));
    await waitFor(() => expect(agent.planCode).toHaveBeenCalledWith(expect.objectContaining({
        checkpointId: 'saved', prompt: requirements, userRequirements: requirements,
    })));
    show(true, 'Conversation');
    expect(screen.getByText(requirements)).toBeVisible();
    expect(screen.queryByText('Show daily AWS costs')).toBeNull();
});

test('discarding saved progress restores the new brief in Context without dispatch', async () => {
    agent.getGenerationCheckpoint.mockResolvedValue({success: true, checkpoint: {id: 'saved', canResume: true, requirements: 'Old brief'}});
    agent.discardGenerationCheckpoint = jest.fn().mockResolvedValue({success: true});
    const show = await preview();
    fireEvent.click(button('Discard saved progress'));
    await screen.findByRole('button', {name: 'Generate SKILL.md'});
    show(true, 'Context');
    fireEvent.click(screen.getByText('Request text'));
    expect(screen.getByText(/Show daily AWS costs/)).toHaveTextContent('Keep zero values');
    expect(screen.queryByText('Old brief')).toBeNull();
    expect(agent.planCode).not.toHaveBeenCalled();
});

test('plugin conversation keeps unsent drafts and stopped run status out of the message history', async () => {
    const go = jest.fn();
    const empty = render(<AssistantPlugin workspace="sandbox_current" taskSection="Conversation"
        taskActive taskVisible onNavigate={go} onActivityChange={activity} eventDocument={document}/>);
    expect(await screen.findByText('No brief submitted')).toBeVisible();
    expect(empty.container.querySelector('[data-speaker]')).toBeNull();
    fireEvent.click(button('Create plugin'));
    expect(go).toHaveBeenCalledWith('Create plugin');
    empty.unmount();
    agent.cancelRequest = jest.fn();
    agent.planCode.mockImplementation(() => new Promise(() => {}));
    const show = await preview();
    show(true, 'Conversation');
    expect(document.querySelector('[data-speaker]')).toBeNull();
    show(true);
    fireEvent.click(button('Generate SKILL.md'));
    await waitFor(() => expect(agent.planCode).toHaveBeenCalled());
    show(true, 'Agent execution');
    fireEvent.click(button('Stop'));
    show(true, 'Conversation');
    expect(screen.getByRole('status')).toHaveTextContent('Stopped');
    expect(document.querySelector('[data-speaker="user"]')).toHaveTextContent('Show daily AWS costs');
    expect(document.querySelector('[data-speaker="assistant"]')).toBeNull();
});
