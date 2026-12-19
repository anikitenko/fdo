import React from 'react';
import {render, screen, fireEvent} from '@testing-library/react';
import EngineeringLibrary from '../../../src/components/editor/EngineeringLibrary';

test('private defaults and subscriptions are separate from editing and approving an audience', async () => {
    const view = {library: {audiences: [], outgoing: []}, entries: [
        {id: 'a', strategy: {status: 'reviewed', technique: 'pagination'}},
        {id: 'b', strategy: {status: 'draft', technique: 'timer'}},
    ]};
    const submit = jest.fn(async cmd => cmd.op === 'lessonPreview' ?
        {preview: 'once', text: 'Fixed excerpt', expires: 2100000000000, audience: cmd.audience} : {});
    render(<EngineeringLibrary view={view} submit={submit}/>);
    const click = text => fireEvent.click(screen.getByText(text));
    click(/Engineering library/);
    click('Subscribe to Domain · AWS');
    expect(submit).toHaveBeenCalledWith({op: 'subscribe', audiences: ['AWS']});
    expect(screen.queryByText(/timer · case/)).toBeNull();
    click(/pagination · case/);
    expect(screen.queryByText('Preview lesson')).toBeNull();
    const audience = screen.getByLabelText('Proposed audience');
    fireEvent.change(audience, {target: {value: 'Global'}});
    click('Preview lesson');
    await screen.findByText('Fixed excerpt');
    expect(screen.getByText(/Global · current and future subscribers/)).toBeTruthy();
    fireEvent.change(audience, {target: {value: 'FinOps'}});
    expect(submit).toHaveBeenLastCalledWith({op: 'cancelLesson', preview: 'once'});
    expect(screen.queryByText('Fixed excerpt')).toBeNull();
    click('Preview lesson');
    await screen.findByText('Fixed excerpt');
    click('Approve this exact lesson and audience');
    expect(submit).toHaveBeenLastCalledWith({op: 'publishLesson', audience: 'FinOps', detailed: true,
        approved: true, preview: 'once', id: 'a'});
});

test.each(['retry','coalescing'])('owners can withdraw an obsolete %s contract without reusing it', kind => {
    const submit = jest.fn();
    const outgoing = [{id: 'old', audience: 'FinOps', stale: true}];
    const view = {library: {audiences: [], outgoing}, entries: [
        {id: 'old', strategy: {status: 'reviewed', technique: kind}},
    ]};
    render(<EngineeringLibrary view={view} submit={submit}/>);
    fireEvent.click(screen.getByText(/Engineering library/));
    fireEvent.click(screen.getByText(/case old/));
    expect(screen.getByText(/Sharing stopped/)).toBeTruthy();
    expect(screen.queryByText('Preview lesson')).toBeNull();
    fireEvent.click(screen.getByRole('button', {name: 'Withdraw to private'}));
    expect(submit).toHaveBeenCalledWith({op: 'withdrawLesson', id: 'old'});
});
