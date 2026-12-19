import React from 'react';
import {fireEvent, render, screen} from '@testing-library/react';
import {AssistantComposer} from '../../../src/components/editor/AssistantConversation';

const model = {id: 'a', name: 'Test', model: 'Example'};

test('Ask exposes the actual read-only state and preserves the previous editing mode', () => {
    const props = {assistants: [model], assistant: model, autoApply: true, setAutoApply: jest.fn()};
    const {rerender} = render(<AssistantComposer {...props} action="explain"/>);
    const changes = screen.getByRole('combobox', {name: 'Changes'});
    expect(changes).toBeDisabled();
    expect(changes).toHaveDisplayValue('Read only');
    rerender(<AssistantComposer {...props} action="edit"/>);
    expect(changes).toBeEnabled();
    expect(changes).toHaveDisplayValue('Make changes');
    expect(props.setAutoApply).not.toHaveBeenCalled();
});

test('Send and Stop use distinct semantic variants and disabled buttons do not dispatch', () => {
    const props = {assistants: [model], assistant: model, action: 'edit', onSend: jest.fn(), onStop: jest.fn()};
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
