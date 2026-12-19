import React from 'react';
import {fireEvent, render, screen} from '@testing-library/react';
import {FdoButton, FdoSegmentedControl, FdoStatusBadge} from '../../../src/components/common/FdoControls';
import {statusTone} from '../../../src/components/editor/utils/assistantTasks';

test('actions only submit when the host opts in and respect disabled state', () => {
    const submit = jest.fn(event => event.preventDefault());
    const run = jest.fn();
    render(<form onSubmit={submit}>
        <FdoButton>Cancel</FdoButton>
        <FdoButton primary disabled onClick={run}>Run</FdoButton>
        <FdoButton primary type="submit">Save</FdoButton>
    </form>);
    fireEvent.click(screen.getByText('Cancel'));
    fireEvent.click(screen.getByText('Run'));
    expect(run).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Save'));
    expect(submit).toHaveBeenCalledTimes(1);
});

test('the host controls which segment is pressed', () => {
    const change = jest.fn();
    const picker = value => <FdoSegmentedControl label="Source" items={['Workspace', 'Offline study']}
        value={value} onChange={change}/>;
    const {rerender} = render(picker('Workspace'));
    expect(screen.getByRole('group', {name: 'Source'})).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: 'Offline study'}));
    expect(change).toHaveBeenCalledWith('Offline study');
    expect(screen.getByRole('button', {pressed: true})).toHaveTextContent('Workspace');
    rerender(picker('Offline study'));
    expect(screen.getByRole('button', {pressed: true})).toHaveTextContent('Offline study');
});

test.each([
    ['Draft', 'neutral'], ['Stopped', 'neutral'], ['Running', 'active'],
    ['Ready for review', 'active'], ['Approval needed', 'warning'],
    ['Finished', 'success'], ['Completed', 'success'], ['Repair needed', 'warning'],
    ['Failed', 'danger'], ['Needs attention', 'danger'],
])('%s keeps a visible label alongside its semantic tone', (label, tone) => {
    render(<FdoStatusBadge tone={statusTone(label)} icon="info-sign">{label}</FdoStatusBadge>);
    expect(screen.getByText(label)).toHaveAttribute('data-tone', tone);
});
