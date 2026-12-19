import React from 'react';
import {fireEvent, render, screen} from '@testing-library/react';
import {FdoTaskStatus} from '../../../src/components/common/FdoTaskStatus';
import {FdoActivityTimer} from '../../../src/components/common/FdoActivityTimer';

test('shows a readable status with semantic color and optional icon', () => {
    const {rerender} = render(<FdoTaskStatus status="Approval needed" icon="help"/>);
    expect(screen.getByText('Approval needed')).toHaveAttribute('data-tone', 'warning');
    rerender(<FdoTaskStatus status="Unfinished"/>);
    expect(screen.getByText('Unfinished')).toHaveAttribute('data-tone', 'warning');
    rerender(<FdoTaskStatus status="Completed"/>);
    expect(screen.getByText('Completed')).toHaveAttribute('data-tone', 'success');
});

test('each activity timer owns its description and exposes the popover interaction props', () => {
    const trigger = React.createRef();
    const click = jest.fn();
    render(<>
        <FdoActivityTimer ref={trigger} elapsedMs={74000} aria-expanded={false} onClick={click}/>
        <FdoActivityTimer label="Last activity" elapsedMs={4000} disabled onClick={click}/>
    </>);
    const live = screen.getByRole('button', {name: 'Show Live activity'});
    expect(live).toBe(trigger.current);
    expect(live).toHaveAccessibleDescription('Total elapsed time: 1 minute 14 seconds');
    expect(live).toHaveTextContent('1m 14s');
    expect(live).toHaveAttribute('aria-expanded', 'false');
    expect(live).toHaveAttribute('aria-haspopup', 'dialog');
    const previous = screen.getByRole('button', {name: 'Last activity'});
    expect(previous).toHaveAccessibleDescription('Total elapsed time: 4 seconds');
    fireEvent.click(previous);
    fireEvent.click(live);
    expect(click).toHaveBeenCalledTimes(1);
});
