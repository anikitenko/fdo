import React from 'react';
import {fireEvent, render, screen} from '@testing-library/react';
import AssistantCommands, {assistantCommands, filterCommands} from '../../../src/components/editor/AssistantCommands';

function palette() {
    const current = {id: 'workspace', label: 'AWS billing', activity: {needsReview: true}};
    const other = {...current, id: 'second', activity: {isLoading: true}};
    const select = jest.fn();
    const next = jest.fn();
    const commands = assistantCommands({tasks: [current, other], current, select, attention: [current], next, shellCommands: []});
    return {select, next, search: query => filterCommands(commands, query)};
}

test.each([
    ['RETRY permissions', 'Agent settings', 'Autonomy'],
    ['provider multi-agent', 'Agent settings', 'Collaboration'],
    ['learning analytics', 'Memory & Knowledge', 'analytics'],
    ['inbox review', 'Memory & Knowledge', 'inbox'],
    ['privacy inputs', 'Context', undefined],
])('command keywords open the page on the active task for %s', (query, section, page) => {
    const {select, search} = palette();
    const matches = search(query);
    expect(matches).toHaveLength(1);
    matches[0].run();
    expect(select).toHaveBeenCalledWith('workspace', section, page);
});

test('same-name tasks keep independent identities and can be found by status', () => {
    const {select, search, next} = palette();
    const tasks = search('switch task AWS');
    expect(new Set(tasks.map(task => task.id)).size).toBe(2);
    search('running billing')[0].run();
    expect(select).toHaveBeenCalledWith('second');
    search('next attention')[0].run();
    expect(next).toHaveBeenCalledTimes(1);
    expect(search('no such command')).toEqual([]);
});

describe('developer command palette keyboard interaction', () => {
    const proto = HTMLDialogElement.prototype;
    const {showModal, close} = proto;
    beforeAll(() => {
        proto.showModal = function () { this.setAttribute('open', ''); };
        proto.close = function () { this.removeAttribute('open'); };
    });
    afterAll(() => {
        if (showModal) proto.showModal = showModal;
        else delete proto.showModal;
        if (close) proto.close = close;
        else delete proto.close;
    });
    test('both tab stops are reachable and cancelling restores the opener', () => {
        const {search} = palette();
        function Host() {
            const [open, setOpen] = React.useState(false);
            return <><button onClick={() => setOpen(true)}>Launch</button>
                {open && <AssistantCommands commands={search('')} close={() => setOpen(false)}/>}</>;
        }
        render(<Host/>);
        const launch = screen.getByText('Launch');
        launch.focus();
        fireEvent.click(launch);
        const field = screen.getByRole('combobox');
        const closeButton = screen.getByRole('button', {name: 'Close commands'});
        expect(field).toHaveFocus();
        fireEvent.keyDown(field, {key: 'Tab'});
        expect(closeButton).toHaveFocus();
        fireEvent.keyDown(closeButton, {key: 'Tab', shiftKey: true});
        expect(field).toHaveFocus();
        fireEvent.keyDown(field, {key: 'Escape'});
        expect(launch).toHaveFocus();
    });
    test('arrows move virtual focus, IME Enter is ignored and the selected command runs once', () => {
        const {search, select} = palette();
        const commands = search('switch task AWS');
        const execute = jest.fn();
        const dismiss = jest.fn();
        render(<AssistantCommands commands={commands} close={dismiss} onExecute={execute}/>);
        const field = screen.getByRole('combobox');
        const list = screen.getByRole('listbox');
        expect(field).toHaveAttribute('aria-controls', list.id);
        fireEvent.keyDown(field, {key: 'ArrowDown'});
        const active = screen.getByRole('option', {selected: true});
        expect(active).toHaveTextContent('Running');
        expect(field).toHaveAttribute('aria-activedescendant', active.id);
        fireEvent.keyDown(field, {key: 'Enter', isComposing: true});
        expect(select).not.toHaveBeenCalled();
        expect(dismiss).not.toHaveBeenCalled();
        fireEvent.keyDown(field, {key: 'Enter'});
        expect(select).toHaveBeenCalledWith('second');
        expect(execute).toHaveBeenCalledWith(commands[1]);
        expect(dismiss).toHaveBeenCalledTimes(1);
    });
});
