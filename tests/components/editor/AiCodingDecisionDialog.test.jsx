import React from 'react';
import {PortalProvider} from '@blueprintjs/core';
import {fireEvent, render, screen, within} from '@testing-library/react';
import AiCodingDecisionDialog from '../../../src/components/editor/AiCodingDecisionDialog';

const candidate = (name, errors = []) => ({name, errors, checks: [], diff: []});
const comparison = {
    conflicts: [], findings: [],
    candidates: [candidate('First'), candidate('Duplicate'), candidate('Blocked', ['Bad import']), candidate('Combined changes')],
};
const decision = {comparison, questions: [{question: 'Which proposal?', options: [
    'Use Combined changes', 'Use First', 'Keep workspace unchanged',
]}]};

it('selects by authorized option, never by position, and waits for confirmation', () => {
    const onAnswer = jest.fn();
    render(<AiCodingDecisionDialog decision={decision} onAnswer={onAnswer}/>);
    expect(within(screen.getByRole('article', {name:/Duplicate/})).queryByRole('button')).toBeNull();
    expect(within(screen.getByRole('article', {name:/Blocked/})).queryByRole('button')).toBeNull();
    expect(screen.getByRole('button', {name:'Recheck proposal'})).toBeDisabled();
    fireEvent.keyDown(window, {key:'1'});
    fireEvent.click(screen.getByRole('button', {name:/Select A/}));
    fireEvent.click(screen.getByRole('button', {name:/Select D/}));
    expect(onAnswer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', {name:'Recheck & use D'}));
    expect(onAnswer).toHaveBeenCalledWith(['Use Combined changes']);
});

it('can keep files unchanged after inspecting an alternative', () => {
    const onAnswer = jest.fn();
    render(<AiCodingDecisionDialog decision={decision} onAnswer={onAnswer}/>);
    fireEvent.click(screen.getByRole('button', {name:/Select A/}));
    fireEvent.click(screen.getByRole('button', {name:'Keep workspace unchanged'}));
    expect(onAnswer).toHaveBeenCalledWith(['Keep workspace unchanged']);
});

it('only accepts digits focused inside this question after a window handoff', () => {
    const frame = document.createElement('iframe');
    document.body.appendChild(frame);
    try {
        const props = {decision: {questions: [{question: 'Pick one', options: ['First', 'Second']}]}, onAnswer: jest.fn()};
        const {rerender} = render(<AiCodingDecisionDialog {...props}/>);
        rerender(<PortalProvider portalContainer={frame.contentDocument.body}>
            <AiCodingDecisionDialog {...props} eventDocument={frame.contentDocument}/>
        </PortalProvider>);
        const question = within(frame.contentDocument.body).getByText('Pick one');
        expect(question).toHaveFocus();
        fireEvent.keyDown(window, {key:'1'});
        fireEvent.keyDown(frame.contentWindow, {key:'1'});
        fireEvent.keyDown(question, {key:'1', isComposing:true});
        fireEvent.keyDown(question, {key:'1', keyCode:229});
        fireEvent.keyDown(question, {key:'1', repeat:true});
        expect(props.onAnswer).not.toHaveBeenCalled();
        fireEvent.keyDown(question, {key:'2'});
        expect(props.onAnswer).toHaveBeenCalledWith(['Second']);
    } finally {frame.remove();}
});

it('keeps draft answers while the task is hidden without stealing input or submitting', () => {
    const props = {decision: {questions: [
        {question: 'Scope?', options: ['This plugin']}, {question: 'Which file?', options: ['Default']},
    ]}, onAnswer: jest.fn(), onStop: jest.fn()};
    const {rerender} = render(<AiCodingDecisionDialog {...props}/>);
    fireEvent.keyDown(screen.getByText('Scope?'), {key: '1'});
    const field = screen.getByRole('textbox', {name: 'Your answer'});
    fireEvent.change(field, {target: {value: 'index.ts'}});
    rerender(<AiCodingDecisionDialog {...props} visible={false}/>);
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.keyDown(window, {key: '1'});
    rerender(<AiCodingDecisionDialog {...props}/>);
    expect(screen.getByText('Which file?')).toHaveFocus();
    expect(screen.getByRole('textbox')).toHaveValue('index.ts');
    fireEvent.click(screen.getByRole('button', {name: 'Use your answer'}));
    expect(screen.getByRole('button', {name: 'Edit answer 1'})).toBeVisible();
    expect(screen.getByRole('button', {name: 'Edit answer 2'})).toBeVisible();
    expect(props.onAnswer).not.toHaveBeenCalled();
    expect(props.onStop).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', {name: 'Submit answers'}));
    expect(props.onAnswer).toHaveBeenCalledWith(['This plugin', 'index.ts']);
});

it('never advertises or accepts numbered shortcuts for consent', () => {
    const onAnswer = jest.fn();
    render(<AiCodingDecisionDialog decision={{memoryConsent: {destination: 'Test assistant'},
        questions: [{question: 'Share this reference?', options: ['Share once', 'Skip']}]}} onAnswer={onAnswer}/>);
    const question = screen.getByText('Share this reference?');
    expect(question).toHaveFocus();
    expect(screen.getByRole('dialog').querySelector('kbd')).toBeNull();
    fireEvent.keyDown(question, {key: '1'});
    expect(onAnswer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', {name: 'Skip'}));
    expect(onAnswer).toHaveBeenCalledWith(['Skip']);
});
