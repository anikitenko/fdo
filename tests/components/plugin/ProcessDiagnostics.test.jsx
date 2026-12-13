import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import ProcessDiagnostics from '../../../src/components/plugin/ProcessDiagnostics';
import { classifyPrivilegedActionIssue } from '../../../src/utils/presentation/privilegedActionIssuePresentation';

test('shows sanitized operation outcomes and refreshes without replaying the operation', () => {
    const refresh = jest.fn();
    const operation = {
        operationId: 'operation-123',
        phase: 'failed',
        elapsedMs: 2400,
        authorization: 'released',
        failure: { stage: 'setup', code: 'NONZERO_EXIT', stepIndex: 1 },
        terminationConfirmed: true,
        retrySafe: false,
        steps: [{ stage: 'cleanup', stepIndex: 0, outcome: 'ignored', exitCode: 2, elapsedMs: 30 }],
        args: ['private-value'],
        stderr: 'private-output',
    };
    const { container } = render(<ProcessDiagnostics operations={[operation]} onRefresh={refresh} />);
    fireEvent.click(screen.getByText('failed'));
    expect(screen.getByText(/setup · 2 · NONZERO_EXIT/)).toBeInTheDocument();
    expect(screen.getByText(/Review the outcome/)).toBeInTheDocument();
    expect(screen.getByText('ignored')).toBeInTheDocument();
    expect(container.textContent).not.toContain('private-');
    fireEvent.click(screen.getByText('Refresh status'));
    expect(refresh).toHaveBeenCalledTimes(1);
});

test.each([
    ['CWD_OUTSIDE_ALLOWED_ROOTS', 'Working Directory Blocked'],
    ['COMMAND_NOT_ALLOWLISTED', 'Executable Blocked'],
])('distinguishes the SDK reason %s from a generic denial', (reason, title) => {
    expect(classifyPrivilegedActionIssue({ code: 'SCOPE_VIOLATION', extraDetails: { reason } }).title).toBe(title);
});
