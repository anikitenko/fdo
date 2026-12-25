import React from 'react';
import {fireEvent, render, screen} from '@testing-library/react';
import {FdoMarkdown} from '../../src/components/common/FdoMarkdown';
import {FdoCodeBlock} from '../../src/components/common/FdoCodeBlock';

test('keeps incomplete streams literal and renders themed, highlighted Markdown on completion', () => {
    const content = 'A **result** with `inline` code.\n\n```ts\nconst zero = 0;\n```\n\n| A | B |\n|---|---|\n| 1 | 2 |';
    const {container, rerender} = render(<FdoMarkdown content={content} streaming/>);
    expect(container.querySelector('pre').textContent).toBe(content);
    expect(container.querySelector('strong')).toBeNull();
    rerender(<FdoMarkdown content={content}/>);
    expect(container.querySelector('strong')).toHaveTextContent('result');
    expect(screen.getByText('inline').tagName).toBe('CODE');
    expect(container.querySelector('pre code.hljs .hljs-keyword')).toHaveTextContent('const');
    expect(screen.getByRole('table')).toHaveTextContent('AB12');
});

test('never interprets raw HTML or residual syntax highlights when a message changes', () => {
    const raw = '<button>Not a control</button>';
    const {container, rerender} = render(<FdoMarkdown content={raw}/>);
    expect(screen.queryByRole('button', {name: 'Not a control'})).toBeNull();
    rerender(<FdoCodeBlock code="const value = 12;" language="javascript"/>);
    expect(container.querySelector('.hljs-number')).toHaveTextContent('12');
    rerender(<FdoCodeBlock code={raw} language="unknown-language"/>);
    expect(container.querySelector('code').textContent).toBe(raw);
    expect(container.querySelector('.hljs')).toBeNull();
    expect(screen.queryByRole('button', {name: 'Not a control'})).toBeNull();
});

test('copies the original code using the containing window and reports permission failures', async () => {
    const frame = document.createElement('iframe');
    document.body.appendChild(frame);
    try {
        const target = frame.contentDocument.body.appendChild(frame.contentDocument.createElement('div'));
        const writeText = jest.fn().mockResolvedValueOnce().mockRejectedValueOnce(new Error('permission denied'));
        Object.defineProperty(frame.contentWindow.navigator, 'clipboard', {value: {writeText}});
        const code = 'const zero = 0;\n';
        const view = render(<FdoCodeBlock code={code} language="ts"/>, {container: target, baseElement: target});
        fireEvent.click(view.getByRole('button', {name: 'Copy code'}));
        expect(await view.findByText('Copied')).toBeVisible();
        expect(writeText).toHaveBeenCalledWith(code);
        fireEvent.click(view.getByRole('button', {name: 'Copy code'}));
        expect(await view.findByText(/Copy failed/)).toBeVisible();
        view.unmount();
    } finally {
        frame.remove();
    }
});

test('the entire command is a keyboard accessible copy button', async () => {
    const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {writeText}});
    try {
        render(<FdoCodeBlock command code="npm install -g @openai/codex@latest"/>);
        const command = 'npm install -g @openai/codex@latest';
        const button = screen.getByRole('button', {name: 'Copy command ' + command});
        fireEvent.click(screen.getByText(command));
        expect(await screen.findByText('Copied')).toBeVisible();
        expect(button.type).toBe('button');
        expect(writeText).toHaveBeenCalledWith(command);
    } finally {
        if (original) Object.defineProperty(navigator, 'clipboard', original);
        else delete navigator.clipboard;
    }
});
