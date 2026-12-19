import React from 'react';
import {fireEvent, render, screen, within} from '@testing-library/react';
import AiCodingProgress from '../../src/components/ai/AiCodingProgress';
import AiCodingVerification from '../../src/components/ai/AiCodingVerification';
import {pluginTestsVerificationCheck} from '../../src/utils/ai/assistant/aiCodingVerification';

test('omits empty and unplanned evidence, and only flags unverified changes when requested', () => {
    const {rerender, container} = render(<AiCodingVerification/>);
    expect(container).toBeEmptyDOMElement();
    rerender(<AiCodingVerification report={{checks: [{id: 'security', label: 'Dedicated security audit', status: 'not-run'}]}}/>);
    expect(container).toBeEmptyDOMElement();
    rerender(<AiCodingVerification showUnverified/>);
    expect(screen.getByText('Verification not performed.')).toBeVisible();
    rerender(<AiCodingVerification showUnverified report={{checks: [{id: 'tests', label: 'Tests', status: 'not-run'}]}}/>);
    expect(screen.getByText('Verification not performed.')).toBeVisible();
    expect(screen.getByText('Not run')).toBeVisible();
});

test('shows only reported checks and reveals concrete diagnostics', () => {
    const report = {checks: [
        {id: 'types', label: 'TypeScript', status: 'running'},
        {id: 'build', label: 'Build', status: 'pending'},
        {id: 'tests', label: 'Tests', status: 'not-run', detail: 'No test files found.'},
        {id: 'contracts', label: 'Contracts', status: 'passed'},
    ]};
    render(<AiCodingVerification report={report}/>);
    const verification = screen.getByRole('region', {name: 'Verification'});
    expect(within(verification).getAllByRole('listitem').map(item => item.textContent))
        .toEqual(['TypeScriptRunning', 'BuildPending', 'TestsNot run', 'ContractsPassed']);
    const details = screen.getByText('Verification details').closest('button');
    expect(details).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(screen.getByText('Verification details'));
    expect(screen.getByText('No test files found.')).toBeVisible();
    expect(screen.queryByText(/confidence|What supports this/)).toBeNull();
});

test('opens failure diagnostics, while preserving the actual host test outcome', () => {
    const failed = pluginTestsVerificationCheck({success: false, error: 'Assertion failed'});
    const {rerender} = render(<AiCodingVerification report={{checks: [failed]}}/>);
    expect(screen.getByText('Failed checks and verification details').closest('button')).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Assertion failed')).toBeVisible();
    expect(pluginTestsVerificationCheck({success: true}).status).toBe('passed');
    expect(pluginTestsVerificationCheck({success: true, skipped: true}).status).toBe('not-run');
    rerender(<AiCodingVerification report={{checks: [{id: 'types', label: 'TypeScript', status: 'blocked', detail: 'An earlier check failed.'}]}}/>);
    expect(screen.getByText('Blocked')).toBeVisible();
});

test('file progress uses actual completed counts and falls back to indeterminate', () => {
    const {rerender} = render(<AiCodingProgress stage="Generating file 2 of 3: /src/index.ts"
        elapsedMs={40000} generation={{path: '/src/index.ts', index: 2, total: 3}}/>);
    expect(screen.getByText('Generating file 2 of 3')).toBeVisible();
    expect(screen.getByText('/src/index.ts')).toBeVisible();
    expect(screen.getByRole('progressbar')).toHaveAttribute('value', '1');
    expect(screen.getByText('1 of 3 files complete')).toBeVisible();
    expect(screen.getByText('40s elapsed')).toBeVisible();
    expect(screen.getByText('2 remaining')).toBeVisible();
    rerender(<AiCodingProgress generation={{completed: 3, total: 3}}/>);
    expect(screen.getByRole('progressbar')).toHaveAttribute('value', '3');
    expect(screen.getByText('0 remaining')).toBeVisible();
    rerender(<AiCodingProgress stage="Generating workspace files" generation={{index: 4, total: 3}}/>);
    expect(screen.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow');
    expect(screen.queryByText(/files complete/)).toBeNull();
});
