import React from 'react';
import {fireEvent, render, screen, within} from '@testing-library/react';
import {FdoApprovalFooter, FdoSectionHeader, FdoEmptyState} from '../../../src/components/common/FdoSections';
import {FdoDisclosure} from '../../../src/components/common/FdoDisclosure';
import {FdoButton, FdoKeyboardShortcut} from '../../../src/components/common/FdoControls';
import {FdoProgress, FdoNotification} from '../../../src/components/common/FdoFeedback';

test('approvals preserve scope, keyboard order and host control over confirmation', () => {
    const confirm = jest.fn(), cancel = jest.fn();
    const footer = busy => <FdoApprovalFooter label="Retry" scope="Repair index.ts"
        primary={<FdoButton primary disabled={busy} onClick={confirm}>Approve</FdoButton>}>
        <FdoButton onClick={cancel}>Cancel</FdoButton>
    </FdoApprovalFooter>;
    const {rerender, unmount} = render(footer(true));
    const group = within(screen.getByRole('group', {name:'Retry'}));
    expect(group.getByText('Repair index.ts')).toBeVisible();
    const [first, last] = group.getAllByRole('button');
    expect(first).toHaveTextContent('Cancel');
    fireEvent.click(first);
    fireEvent.click(last);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(confirm).not.toHaveBeenCalled();
    rerender(footer(false));
    fireEvent.click(last);
    unmount();
    expect(confirm).toHaveBeenCalledTimes(1);
});

test('only the section title is a live heading and the empty state can offer a next step', () => {
    const open = jest.fn();
    render(<><FdoSectionHeader live title="Checks" meta="0 attempts"/>
        <FdoEmptyState icon="tick-circle" title="No checks yet" description="Run a check to get started."
            action={<FdoButton onClick={open}>Check proposal</FdoButton>}/></>);
    expect(screen.getByRole('heading', {name:'Checks', level:2})).toHaveAttribute('aria-live', 'polite');
    expect(screen.getByText('0 attempts').closest('[aria-live]')).toBeNull();
    fireEvent.click(screen.getByRole('button', {name:'Check proposal'}));
    expect(open).toHaveBeenCalledTimes(1);
});

test('FDO disclosures preserve the expanded state when evidence changes', () => {
    const show = message => <FdoDisclosure summary="Context">{message}</FdoDisclosure>;
    const {rerender} = render(show('One'));
    fireEvent.click(screen.getByText('Context'));
    rerender(show('Two'));
    const trigger = screen.getByRole('button', {name:'Context', expanded:true});
    expect(document.getElementById(trigger.getAttribute('aria-controls'))).toHaveTextContent('Two');
    expect(document.querySelector('details,summary')).toBeNull();
    fireEvent.click(trigger);
    expect(screen.getByText('Two')).not.toBeVisible();
});

test('moving focus on Enter does not also close the destination disclosure', () => {
    render(<FdoDisclosure defaultOpen summary="Manage memory">Retention</FdoDisclosure>);
    const trigger = screen.getByRole('button', {expanded:true});
    trigger.focus();
    fireEvent.keyUp(trigger, {key:'Enter'});
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    fireEvent.keyDown(trigger, {key:'Enter'});
    fireEvent.keyUp(trigger, {key:'Enter'});
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
});

test('progress distinguishes zero from an unknown, paused or invalid count', () => {
    const meter = value => <FdoProgress label="Files" value={value} max={2} active={false} valueText="0 of 2"/>;
    const {rerender} = render(meter(0));
    expect(screen.getByRole('progressbar', {name:'Files'})).toHaveAttribute('value','0');
    for (const value of [undefined, null, -1, 3, NaN]) {
        rerender(meter(value));
        const bar = screen.getByRole('progressbar');
        expect(bar).not.toHaveAttribute('aria-valuetext');
        expect(bar).toHaveAttribute('data-paused','true');
    }
});

test('shortcut hints stay inert and only errors interrupt', () => {
    render(<><FdoKeyboardShortcut>Ctrl+K</FdoKeyboardShortcut>
        <FdoNotification>Ready</FdoNotification>
        <FdoNotification intent="danger">Failed</FdoNotification></>);
    expect(screen.getByText('Ctrl+K').tagName).toBe('KBD');
    expect(screen.getByRole('status')).toHaveTextContent('Ready');
    expect(screen.getByRole('alert')).toHaveTextContent('Failed');
});
