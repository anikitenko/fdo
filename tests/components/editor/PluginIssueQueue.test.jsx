import React from 'react';
import {fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import PluginIssuesWorkspace from '../../../src/components/editor/PluginIssuesWorkspace';
import {openPluginIssueStore} from '../../../src/utils/persistence/pluginIssueStore';

let root, store, client;
beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(),'fdo-test-queue-'));
    store = openPluginIssueStore({pluginId:'rose',home:'/plugins/rose'},{userDataRoot:root});
    client = {command:jest.fn(async data => store.apply(data)),subscribe:() => () => {}};
    for (const [title,priority,expected] of [['Addition','high','Keep integer sums'],['Rounding','high'],
        ['Undo','high','Undo edits'],['Keyboard','low']]) {
        store.apply({op:'create',title,priority,expected,commandId:randomUUID(),relativePaths:['logic.ts']});
    }
});
afterEach(() => fs.rmSync(root,{recursive:true,force:true}));

const button = name => screen.getByRole('button',{name});
const click = name => fireEvent.click(button(name));
function setup(props = {}) {
    return render(<PluginIssuesWorkspace workspace="rose" pluginName="Rose Calculator"
        client={client} persist={false} layout="wide" skills={[]}
        assistants={[{id:'fake',name:'Fixture',provider:'ollama',model:'test'}]}
        files={[{path:'/logic.ts',content:'export const value = 1;'}]} {...props}/>);
}

test('UI selection by priority reorders and removes items without dispatch, then starts one reviewed brief', async () => {
    const onLinkedRepair = jest.fn();
    setup({onLinkedRepair});
    await screen.findByRole('button',{name:/Addition/});
    click(/Queue/);
    click('Add high priority');
    const order = within(screen.getByRole('list',{name:'Queue order'}));
    await waitFor(() => expect(order.getAllByRole('listitem')).toHaveLength(3));
    click('Move #3 up');
    await waitFor(() => expect(order.getAllByRole('listitem')[1]).toHaveTextContent('Undo'));
    click('Remove #2');
    await waitFor(() => expect(order.getAllByRole('listitem')).toHaveLength(2));
    expect(onLinkedRepair).not.toHaveBeenCalled();
    await waitFor(() => expect(button('Start queue')).toBeEnabled());
    click('Start queue');
    const brief = await screen.findByRole('textbox',{name:'Repair brief'});
    expect(brief.value).toContain('Keep integer sums');
    expect(brief.value).not.toMatch(/Rounding|Undo|Keyboard/);
    expect(onLinkedRepair).not.toHaveBeenCalled();
    click('Review brief');
    click('Confirm linked task');
    await waitFor(() => expect(onLinkedRepair).toHaveBeenCalledTimes(1));
    const {queue,issues} = store.list();
    expect(queue.entries.map(row => row.number)).toEqual([1,3]);
    expect(queue.entries[0].attemptId).toBe(issues[0].attempts[0].id);
    expect(issues.slice(1).every(issue => !issue.attempts.length)).toBe(true);
});

test('conversational preview shows skips, keeps pending work during pause and leaves a linked stop summary', async () => {
    const onLinkedRepair = jest.fn();
    setup({queueRequest:{priority:'high',nonce:1},onQueueRequestHandled:jest.fn(),onLinkedRepair,layout:'narrow'});
    const panel = await screen.findByRole('region',{name:'Repair queue'});
    expect(panel).toHaveTextContent('Rose Calculator');
    expect(panel).toHaveTextContent('3 selected');
    click('Skipped · 1');
    expect(panel).toHaveTextContent('Different priority');
    click('Move #2 up');
    await waitFor(() => expect(store.list().queue?.entries[0].number).toBe(2));
    await waitFor(() => expect(button('Start queue')).toBeEnabled());
    click('Start queue');
    await screen.findByText(/missing a confirmed expected outcome/);
    click('View queue');
    click('Pause queue');
    await screen.findByRole('button',{name:'Resume queue'});
    click('Remove #3');
    await screen.findByText(/Removed from this run/);
    click('Stop queue');
    await screen.findByText('Queue summary');
    expect(screen.getByRole('list',{name:'Queue order'})).toHaveTextContent('interrupted');
    expect(store.list().issues).toHaveLength(4);
    expect(onLinkedRepair).not.toHaveBeenCalled();
});

test('a store notification racing the start refresh opens the current brief exactly once', async () => {
    let broadcast;
    let started = false;
    let superseded = false;
    client.subscribe = listener => { broadcast = listener; return () => {}; };
    client.command.mockImplementation(async data => {
        const result = store.apply(data);
        if (data.op === 'queue' && data.action === 'start') started = true;
        if (data.op === 'list' && started && !superseded) {
            superseded = true;
            // The notification's list read overtakes the original refresh.
            await Promise.resolve();
            broadcast();
        }
        return result;
    });
    const onLinkedRepair = jest.fn();
    setup({queueRequest:{priority:'high',nonce:1}, onQueueRequestHandled:jest.fn(), onLinkedRepair});
    await screen.findByRole('button',{name:'Start queue'});
    expect(button(/^Queue\s*3$/)).toHaveAttribute('aria-pressed','true');
    expect(screen.queryByText('No matching issues')).toBeNull();
    expect(within(screen.getByRole('group',{name:'Issue list'})).getAllByRole('button')).toHaveLength(3);
    click('Start queue');
    const brief = await screen.findByRole('textbox',{name:'Repair brief'});
    expect(superseded).toBe(true);
    expect(brief.value).toContain('Keep integer sums');
    expect(client.command.mock.calls.filter(([data]) => data.action === 'start')).toHaveLength(1);
    expect(onLinkedRepair).not.toHaveBeenCalled();
});
