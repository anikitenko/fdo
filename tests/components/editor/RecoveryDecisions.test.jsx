import React from 'react';
import {fireEvent, render, screen} from '@testing-library/react';
import {RepairChecks} from '../../../src/components/editor/RepairChecks';

test('Review separates the saved draft, recovery choices and the unpriced request allowance',()=>{
    const report={phase:'blocked',round:2,baseline:'failing',gates:[],reason:'repeat',
        balance:{requests:2,remainingRequests:4,tokens:3000,remainingTokens:5000,elapsed:1000,remainingMs:4000,
            unpriced:2,remainingUsd:null},
        decisions:[{round:2,checkpoint:1,action:'stop',cause:'cycle',remaining:2,broken:1}],
        admissions:[{kind:'transport',input:111,output:500,number:2,cost:null,ms:1000,verifyMs:250,needed:1}]};
    render(<RepairChecks report={report}/>);
    const toggle=screen.getByRole('button',{name:'Recovery decisions'});
    expect(toggle).toHaveAttribute('aria-expanded','false');
    fireEvent.click(toggle);
    expect(screen.getByText('Best saved draft · Attempt 1')).toBeVisible();
    expect(screen.getByText('The same checks still fail.')).toBeVisible();
    expect(screen.getByText('Price unknown')).toBeVisible();
    expect(screen.getByText('4 left')).toBeVisible();
    fireEvent.click(screen.getByRole('button',{name:'Request estimates'}));
    expect(screen.getByText('Request 2 · Transport retry')).toBeVisible();
    expect(screen.getByText(/111 input bytes/)).toBeVisible();
});

test.each([
    ['skipped','absent',/Check the expected behavior manually/],
    ['inconclusive','runtime',/could not run in isolation/],
    ['blocked','suite',/protected suite must pass/],
    ['stale','changed',/reference cases changed/],
])('independent evidence gives a specific next step for %s', (status,reason,copy)=>{
    const report={phase:'blocked',round:1,baseline:'failing',gates:[],
        independent:{status,reason,criteria:[]}};
    render(<RepairChecks report={report}/>);
    expect(screen.getByRole('button',{name:'Independent checks · '+status})).toHaveAttribute('aria-expanded','true');
    expect(screen.getByText(copy)).toBeVisible();
});
