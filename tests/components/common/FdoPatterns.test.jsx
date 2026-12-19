import React from 'react';
import {render, screen, fireEvent} from '@testing-library/react';
import {FdoField} from '../../../src/components/common/FdoField';
import {FdoMetric} from '../../../src/components/common/FdoMetric';
import {FdoButton} from '../../../src/components/common/FdoControls';
import {FdoApprovalPanel} from '../../../src/components/common/FdoApprovalPanel';
import {FdoDisclosure} from '../../../src/components/common/FdoDisclosure';
import {GuideReview} from '../../../src/components/editor/GuideReview';

test('compact controlled disclosure requests a change and respects its owner', () => {
    const change = jest.fn();
    const row = expanded => <FdoDisclosure variant="compact" summary="Run" expanded={expanded}
        onExpandedChange={change}>Steps</FdoDisclosure>;
    const {rerender} = render(row(false));
    const trigger = screen.getByRole('button', {name:'Run'});
    fireEvent.click(trigger);
    expect(change).toHaveBeenCalledWith(true);
    expect(screen.getByText('Steps')).not.toBeVisible();
    rerender(row(true));
    expect(screen.getByText('Steps')).toBeVisible();
    expect(document.getElementById(trigger.getAttribute('aria-controls'))).toContainElement(screen.getByText('Steps'));
});

test('only explicit reset keys reset an uncontrolled disclosure', () => {
    const row = (open, key) => <FdoDisclosure defaultOpen={open} resetKey={key} summary="Details">Body</FdoDisclosure>;
    const {rerender} = render(row(false, 1));
    rerender(row(true, 1));
    expect(screen.getByText('Body')).not.toBeVisible();
    rerender(row(true, 2));
    expect(screen.getByText('Body')).toBeVisible();
});

test('fields associate the source, existing instructions and errors, and zero measurements stay visible', () => {
    render(<><span id="help">Required</span><FdoField source="Workspace" label="Provider" error="Unavailable">
        <select aria-describedby="help"/></FdoField><FdoMetric value={0} label="Failures"/></>);
    const picker = screen.getByRole('combobox', {name:'Provider'});
    expect(picker).toHaveAccessibleDescription('Required Workspace Unavailable');
    expect(picker).toHaveAttribute('aria-invalid','true');
    expect(screen.getByRole('group',{name:'Failures'})).toHaveTextContent('0');
});

test('approval while busy cannot submit or silently authorize on dismissal', () => {
    const confirm = jest.fn();
    const {unmount} = render(<FdoApprovalPanel label="Scope" scope="This run only"
        primary={<FdoButton loading onClick={confirm}>Approve</FdoButton>}>Proposal</FdoApprovalPanel>);
    const button = screen.getByRole('button',{name:'Approve'});
    expect(button).toHaveAttribute('aria-busy','true');
    fireEvent.click(button);
    unmount();
    expect(confirm).not.toHaveBeenCalled();
});

test('both guide hosts can inspect SDK evidence, corrections and named test requirements', () => {
    const report = {sdkVersion:'1', acceptanceCriteria:[{id:'one', description:'zero', testFile:'a.ts', testName:'retains rows'}],
        findings:[{status:'conflict',reference:'SDK',line:12,message:'Invalid',correction:'Use supported API'}]};
    const {rerender} = render(<GuideReview guide={{report}}/>);
    expect(screen.getByText(/line 12/)).toHaveTextContent('Use supported API');
    expect(screen.getByText(/retains rows/)).toHaveTextContent('a.ts');
    rerender(<GuideReview guide={{content:'New'}}/>);
    expect(screen.getByText(/Current edits/)).toBeVisible();
    expect(screen.queryByText(/retains rows/)).toBeNull();
});
