import React from 'react';
import { Button, Card, Tag } from '@blueprintjs/core';

export default function ProcessDiagnostics({ operations, onRefresh }) {
    if (!operations?.length) return null;
    return (
        <Card aria-label="Process operations">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <h4 style={{ margin: 0 }}>Process operations</h4>
                <Button small minimal icon="refresh" onClick={onRefresh}>
                    Refresh status
                </Button>
            </div>
            {[...operations].reverse().map((operation) => {
                const {
                    operationId,
                    phase,
                    elapsedMs,
                    steps,
                    authorization,
                    failure,
                    stopFailure,
                    cleanupFailures,
                    releaseFailure,
                } = operation;
                const problems = [failure, stopFailure, ...(cleanupFailures || []), releaseFailure].filter(Boolean);
                const labels = [
                    ...new Set(
                        problems.map((item) =>
                            [
                                item.stage,
                                item.stepIndex === undefined ? '' : item.stepIndex + 1,
                                item.reason || item.code,
                            ]
                                .filter(Boolean)
                                .join(' · '),
                        ),
                    ),
                ];
                return (
                    <details key={operationId} style={{ marginBlock: 10 }}>
                        <summary style={{ cursor: 'pointer' }}>
                            <Tag minimal intent={problems.length ? 'danger' : phase === 'running' ? 'success' : 'none'}>
                                {phase}
                            </Tag>{' '}
                            <code>{operationId.slice(0, 8)}</code> · {(elapsedMs / 1000).toFixed(1)} s · {authorization}
                        </summary>
                        <p>
                            Operation <code>{operationId}</code>
                        </p>
                        {operation.terminationConfirmed !== undefined &&
                            (operation.exitCode != null || operation.signal) && (
                                <p>
                                    {operation.signal
                                        ? 'Signal ' + operation.signal
                                        : 'Exit code ' + operation.exitCode}
                                </p>
                            )}
                        {labels.map((label) => (
                            <p key={label} role="status">
                                {label}
                            </p>
                        ))}
                        {operation.terminationConfirmed !== undefined && (
                            <p>
                                {operation.terminationConfirmed
                                    ? 'Termination confirmed.'
                                    : 'Termination unconfirmed. Check for a surviving process.'}{' '}
                                {operation.retrySafe ? 'Safe to retry.' : 'Review the outcome before starting again.'}
                            </p>
                        )}
                        <table className="bp6-html-table bp6-html-table-striped bp6-compact" style={{ width: '100%' }}>
                            <thead>
                                <tr>
                                    <th>Stage</th>
                                    <th>Outcome</th>
                                    <th>Exit or signal</th>
                                    <th>Time</th>
                                </tr>
                            </thead>
                            <tbody>
                                {(steps || []).map((step, i) => (
                                    <tr key={i}>
                                        <td>
                                            {step.stage}
                                            {step.stepIndex === undefined ? '' : ' ' + (step.stepIndex + 1)}
                                        </td>
                                        <td>
                                            {step.outcome}
                                            {step.code ? ' · ' + (step.reason || step.code) : ''}
                                        </td>
                                        <td>{step.signal ?? step.exitCode ?? '—'}</td>
                                        <td>{step.elapsedMs} ms</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </details>
                );
            })}
        </Card>
    );
}
