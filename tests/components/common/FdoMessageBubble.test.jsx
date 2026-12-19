import React from 'react';
import {fireEvent, render, screen} from '@testing-library/react';
import {FdoMessageBubble, FdoQuestionAnswer} from '../../../src/components/common/FdoMessageBubble';

test('a chat host can supply rich content, metadata and actions', () => {
    const copy = jest.fn();
    render(<FdoMessageBubble speaker="assistant" label="FDO" detail="12:15"
        footer={<button onClick={copy}>Copy reply</button>}>
        <p>Inspect <code>index.ts</code></p>
    </FdoMessageBubble>);
    const bubble = screen.getByText('FDO').closest('[data-speaker]');
    expect(bubble).toHaveAttribute('data-speaker', 'assistant');
    expect(bubble).toHaveTextContent('12:15');
    expect(bubble.querySelector('code')).toHaveTextContent('index.ts');
    fireEvent.click(screen.getByRole('button', {name: 'Copy reply'}));
    expect(copy).toHaveBeenCalledTimes(1);
});

test('only a submitted answer makes a question expandable and both values stay literal', () => {
    const question = 'Use <b>startup</b>?';
    const answer = 'On demand\n<img src="file">';
    const {container, rerender} = render(<FdoQuestionAnswer question={question} pending/>);
    expect(screen.getByText('Action required')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
    rerender(<FdoQuestionAnswer question={question}/>);
    expect(screen.getByText('Unanswered')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
    rerender(<FdoQuestionAnswer question={question} answer={answer}/>);
    const trigger = screen.getByRole('button', {expanded: false});
    expect(trigger.querySelector('[data-speaker=assistant]')).toHaveTextContent(question);
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(container.querySelector('[data-speaker=user] [dir=auto]').textContent).toBe(answer);
    expect(container.querySelector('b, img, input, textarea')).toBeNull();
});
