import React from 'react';
import {Button, Callout} from '@blueprintjs/core';

export default function SavedRepair({task, error, assistant, resume, recover, discard, readFile}) {
    if (!task && !error) return null;
    const repair = task?.repair;
    const provider = assistant?.name || assistant?.model || assistant?.provider;
    const needsProvider = !!task?.pending.length;
    const reason = error || task?.reason;
    const usage = repair?.usage;
    return <Callout title="Saved repair" intent={reason ? 'warning' : 'primary'} data-testid="saved-repair">
        {reason && <p role="alert">{reason}</p>}
        {task && <>
            <p>{repair.questions.length ? 'Waiting for your answer.' : needsProvider
                ? 'Next file · ' + task.pending[0] : 'Source ready for local verification.'}
                {' '}{task.steps.length} of {repair.paths.length} files ready.</p>
            <details>
                <summary>Inspect task and proposed changes</summary>
                <div style={{maxHeight: 300, overflow: 'auto', overflowWrap: 'anywhere'}}>
                    <p style={{whiteSpace: 'pre-wrap'}}>{task.request}</p>
                    <p>Authorized files · {repair.paths.join(', ')}</p>
                    <p>Snapshot · {repair.snapshot || 'Working files'} · {task.revision.slice(0, 12)}</p>
                    {task.findings.map((item, i) => <p key={i}>{item}</p>)}
                    {task.answers.map(({question, answer}, i) => <p key={i}>{question} <strong>{answer}</strong></p>)}
                    {repair.questions.map(({question}, i) => <p key={i}>{question}</p>)}
                    {repair.checks.length > 0 && <p>Completed checks · {repair.checks.join(', ')}</p>}
                    <p>Remaining checks · {repair.outstanding.join(', ') || 'None'}</p>
                    {usage && <p>Recovery used · {usage.requests} requests · {usage.tokens} tokens reserved or consumed ·
                        {' '}{Math.ceil(usage.elapsed / 1000)} s · USD {usage.cost.toFixed(3)} estimated</p>}
                    {repair.completed.map(file => <details key={file.path}>
                        <summary>{file.path}</summary>
                        <strong>Current</strong><pre>{readFile(file.path)}</pre>
                        <strong>Proposed</strong><pre>{file.content}</pre>
                    </details>)}
                </div>
            </details>
            {!reason && <p>{needsProvider
                ? 'Resuming shares this repair and workspace with the selected assistant. Validated changes will be applied.'
                : 'Resuming verifies and applies this proposal locally.'}</p>}
        </>}
        <div style={{display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8}}>
            {!reason && <Button intent="primary" disabled={needsProvider && !assistant}
                text={needsProvider ? 'Resume with ' + (provider || 'selected assistant') : 'Resume validation and apply'} onClick={resume}/>}
            {task && <Button text="Recover request" onClick={recover}/>}
            <Button variant="minimal" text="Discard saved repair" onClick={discard}/>
        </div>
        <small>Stored locally for seven days or until replaced, applied or discarded.</small>
    </Callout>;
}
