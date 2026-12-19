import React from 'react';
import {fireEvent, render, screen} from '@testing-library/react';
import MemoryCapacity from '../../../src/components/editor/MemoryCapacity';

test('consolidation previews the latest revision of the selected repair before confirmation', () => {
    const entries = [
        {id: 'unrelated', history: [{revision: 1, text: 'Unrelated repair'}]},
        {id: 'selected', history: [{revision: 1, text: 'Previous draft'}, {revision: 2, text: 'Verified timer repair'}]},
        {id: 'matching', history: [{revision: 1, text: 'Another supporting case'}]},
    ];
    const records = entries.map(({id, history}) => ({id, revision: history.at(-1).revision, kind: 'verified', expires: 1000}));
    const view = {entries, count: 3, failures: [], policy: {verified: 90},
        limits: {entries: 32, sources: 64, attempts: 12, reserved: 2},
        capacity: {records, bytes: 1024, bundles: [], offers: [{ids: ['selected', 'matching'], exceptions: []}]}};
    const submit = jest.fn();
    render(<MemoryCapacity view={view} submit={submit}/>);
    fireEvent.click(screen.getByText(/Manage memory/));
    fireEvent.click(screen.getByRole('button', {name: /Preview consolidation/}));
    expect(screen.getByText('Supporting evidence · Verified timer repair')).toBeTruthy();
    expect(submit).not.toHaveBeenCalled();
});
