import {contextOptions, readAttachments} from '../../../src/components/editor/PromptContext';
import React from 'react';
import {fireEvent, render, screen, within} from '@testing-library/react';
import {AssistantComposer, ConversationTail, ConversationThreadMarkers} from '../../../src/components/editor/AssistantConversation';

const model = {id: 'a', name: 'Test', model: 'Example'};

test('Ask exposes the actual read-only state and preserves the previous editing mode', () => {
    const props = {assistants: [model], assistant: model, changeAction: jest.fn(), autoApply: true, setAutoApply: jest.fn()};
    const {rerender} = render(<AssistantComposer {...props} action="explain"/>);
    const changes = screen.getByRole('combobox', {name: 'Changes'});
    expect(changes).toBeDisabled();
    expect(changes).toHaveDisplayValue('Read only');
    rerender(<AssistantComposer {...props} action="edit"/>);
    expect(changes).toBeEnabled();
    expect(changes).toHaveDisplayValue('Make changes');
    expect(props.setAutoApply).not.toHaveBeenCalled();
});

test('Conversation offers Attach selection for the current editor selection', () => {
    const attachSelection = jest.fn();
    render(<AssistantComposer assistants={[model]} assistant={model} action="edit" changeAction={jest.fn()}
        selection="export const render = () => null;" attachSelection={attachSelection}/>);
    fireEvent.click(screen.getByRole('button', {name: 'Attach selection'}));
    expect(attachSelection).toHaveBeenCalledTimes(1);
});

test('Send and Stop use distinct semantic variants and disabled buttons do not dispatch', () => {
    const props = {assistants: [model], assistant: model, action: 'edit', changeAction: jest.fn(), onSend: jest.fn(), onStop: jest.fn()};
    const {rerender} = render(<AssistantComposer {...props} disabled/>);
    const send = screen.getByRole('button', {name: 'Submit'});
    expect(send).toHaveAttribute('data-variant', 'primary');
    fireEvent.click(send);
    expect(props.onSend).not.toHaveBeenCalled();
    rerender(<AssistantComposer {...props}/>);
    fireEvent.click(send);
    expect(props.onSend).toHaveBeenCalledTimes(1);
    rerender(<AssistantComposer {...props} loading/>);
    const stop = screen.getByRole('button', {name: 'Stop'});
    expect(stop).toHaveAttribute('data-variant', 'danger');
    fireEvent.click(stop);
    expect(props.onStop).toHaveBeenCalledTimes(1);
});

test('conversation thread markers are named and select their matching request', () => {
    const onSelect = jest.fn();
    render(<ConversationThreadMarkers threads={[{id: 'thread-one'}, {id: 'thread-two'}]} onSelect={onSelect}/>);
    const markers = screen.getByRole('navigation', {name: 'Conversation threads'});
    const secondThread = within(markers).getByRole('button', {name: 'Jump to thread 2'});
    expect(secondThread).toHaveAttribute('aria-controls', 'thread-two');
    fireEvent.click(secondThread);
    expect(onSelect).toHaveBeenCalledWith('thread-two');
});

test('markers have one tab stop and support keyboard previews without jumping until selected', () => {
    const onSelect = jest.fn();
    const {rerender} = render(<ConversationThreadMarkers threads={[{id: 'first'}]} onSelect={onSelect}/>);
    expect(screen.queryByRole('navigation')).toBeNull();
    rerender(<ConversationThreadMarkers threads={[{id: 'first'}, {id: 'next', title: 'Fix rounding'}]} onSelect={onSelect}/>);
    const [first, next] = screen.getAllByRole('button');
    expect(first).toHaveAttribute('tabindex', '0');
    expect(first.firstElementChild).toHaveAttribute('data-distance','0');
    expect(next.firstElementChild).toHaveAttribute('data-distance','1');
    expect(next).toHaveAttribute('tabindex', '-1');
    fireEvent.keyDown(first, {key: 'End'});
    expect(next).toHaveFocus();
    expect(screen.getByText(/Fix rounding/)).toBeVisible();
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.click(next);
    expect(next).toHaveAttribute('aria-current', 'location');
    fireEvent.keyDown(next, {key: 'ArrowUp'});
    expect(first).toHaveFocus();
});

test('unified picker exposes the current selection and only assigned skills, with no duplicate references', () => {
    const selection = {type:'selection', name:'/index.ts · 2–5', content:'selected code'};
    const inputs = {query:'', group:'All', files:[{path:'/index.ts'}, {path:'/features/view.ts'}], path:'/index.ts',
        selection, entries:[], assistant:{id:'a', provider:'codex-cli'}, skills:[
            {name:'my-guide', enabled:true, assistantIds:['a']},
            {name:'unassigned', enabled:true, assistantIds:['b']},
            {name:'disabled', enabled:false, assistantIds:['a']},
        ]};
    const items = contextOptions(inputs);
    expect(items.map(item => item.type)).toEqual(['skill','selection','file','attachment','file']);
    expect(items[1].reference).toEqual(selection);
    expect(contextOptions({...inputs, group:'Skills'}).map(item => item.title)).toEqual(['$my-guide']);
    expect(contextOptions({...inputs, group:'Workspace', entries:[selection], query:'view'}).map(item => item.reference.name))
        .toEqual(['/features/view.ts']);
    expect(contextOptions({...inputs, entries:[items[0].reference,selection]}).map(item => item.type))
        .toEqual(['file','file','attachment']);
});

test('image limits and text-only capability checks run before decoding', async () => {
    const picture = {name:'image.png', type:'image/png', size:12};
    await expect(readAttachments([picture], [], false, true)).rejects.toThrow('text only');
    await expect(readAttachments([picture], [], true, false)).rejects.toThrow('One image');
    await expect(readAttachments([{...picture, size: 6 * 1024 * 1024}], [], false, false)).rejects.toThrow('5 MB');
});

test('working dots appear only away from the latest turn and keep one jump target until caught up', () => {
    const onJump = jest.fn();
    const tail = (working, away) => <ConversationTail working={working} away={away} onJump={onJump}/>;
    const {rerender} = render(tail(true,false));
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    rerender(tail(true,true));
    expect(screen.getByRole('status',{name:'Agent working'}).children).toHaveLength(3);
    const control = screen.getByRole('button',{name:'Jump to latest'});
    fireEvent.click(control);
    expect(onJump).toHaveBeenCalledTimes(1);
    onJump.mockClear();
    control.focus();
    rerender(tail(true,true));
    expect(control).toHaveFocus();
    expect(screen.getByRole('button',{name:'Jump to latest'})).toBe(control);
    expect(screen.getByRole('status',{name:'Agent working'})).toBeVisible();
    fireEvent.click(screen.getByRole('button',{name:'Jump to latest'}));
    expect(onJump).toHaveBeenCalledTimes(1);
    rerender(tail(false,true));
    expect(screen.getByRole('button',{name:'Jump to latest'})).toBe(control);
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByRole('button',{name:'Jump to latest'})).toBeVisible();
    rerender(tail(false,false));
    expect(screen.queryByRole('button')).toBeNull();
});

test('only the left navigation marks tighten as history grows and stop at 12px', () => {
    const rail = count => <ConversationThreadMarkers threads={Array.from({length: count}, (_, i) =>
        ({id: String(i), title: 'Request ' + i}))} onSelect={jest.fn()}/>;
    const {rerender} = render(rail(3));
    const spacing = count => {
        rerender(rail(count));
        return screen.getByRole('navigation', {name: 'Conversation threads'}).style.getPropertyValue('--marker-spacing');
    };
    expect([3, 6, 8, 12, 18, 24, 30, 60].map(spacing)).toEqual(
        ['24px', '24px', '20px', '16px', '13px', '12px', '12px', '12px']);
    expect(spacing(3)).toBe('24px');
});
