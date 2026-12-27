import {repairRequest, taskName} from './utils/assistantTaskTitle';
import {FdoDisclosure} from '../common/FdoDisclosure';
import React from 'react';
import {Button, Icon, Tag} from '@blueprintjs/core';
import * as styles from './SavedRepair.module.css';

const labels = {types: 'TypeScript', build: 'Build', tests: 'Tests'};
const checks = items => items.map(id => labels[id] || id).join(' · ') || 'None';

export default function SavedRepair({task, error, assistant, resume, reviewContext, recover, discard, readFile}) {
    if (!task && !error) return null;
    const repair = task?.repair;
    const provider = assistant?.name || assistant?.model || assistant?.provider;
    const needsProvider = !!task?.pending.length;
    const reason = error || task?.reason;
    const usage = repair?.usage;
    const best = repair?.history?.best;
    const scope = task && repairRequest(task.request);
    const request = scope ? scope.body || taskName(task.request) : task?.request;
    return <section className={styles.card} aria-label="Saved repair" data-testid="saved-repair">
        <header className={styles.heading}>
            <Icon icon={reason ? 'warning-sign' : 'history'} intent={reason ? 'warning' : 'primary'}/>
            <strong>Saved repair</strong>
            {task && <Tag minimal intent={needsProvider ? 'primary' : 'success'}>
                {task.steps.length} of {repair.paths.length} {repair.paths.length === 1 ? 'file' : 'files'} ready
            </Tag>}
        </header>
        {reason && <div role="alert">{reason}</div>}
        {task && <>
            {!reason && <div>{repair.questions.length ? 'Waiting for your answer.' : needsProvider
                ? 'Next file · ' + task.pending[0] : repair.flow?.phase === 'ready'
                    ? 'Validated proposal ready for review.' : repair.flow?.staged ? 'Validation interrupted. Resume with the saved draft.'
                    : repair.flow ? 'Review the remaining checks.' : 'Source ready for local verification.'}</div>}
            {needsProvider && (repair.imageFingerprint || repair.contextFingerprint) &&
                <p>Resume with the original {repair.imageFingerprint && repair.contextFingerprint ? 'screenshot and message references' :
                    repair.imageFingerprint ? 'screenshot' : 'message references'} in the composer.</p>}
            <FdoDisclosure summary="Inspect task and proposed changes">
                <dl className={styles.details}>
                    <dt>Request</dt><dd>{request}</dd>
                    <dt>Authorized files</dt><dd>{repair.paths.join(', ')}</dd>
                    <dt>Snapshot</dt><dd>{repair.snapshot || 'Working files'} · <code>{task.revision.slice(0, 12)}</code></dd>
                    {task.findings.map((item, i) => <React.Fragment key={i}><dt>Finding</dt><dd>{item}</dd></React.Fragment>)}
                    {task.answers.map(({question, answer}, i) => <React.Fragment key={i}>
                        <dt>Your answer</dt><dd>{question}<br/><strong>{answer}</strong></dd>
                    </React.Fragment>)}
                    {repair.questions.map(({question}, i) => <React.Fragment key={i}>
                        <dt>Pending decision</dt><dd>{question}</dd>
                    </React.Fragment>)}
                    {repair.checks.length > 0 && <><dt>Completed</dt><dd>{checks(repair.checks)}</dd></>}
                    {best && <><dt>Best result</dt><dd>
                        {best.executed.filter(([,passed]) => passed).length} of {best.executed.length} tests passed
                        {' · '}{repair.history.total} {repair.history.total === 1 ? 'attempt' : 'attempts'}
                    </dd></>}
                    <dt>Remaining checks</dt><dd>{checks(repair.outstanding)}</dd>
                    {usage && <><dt>Recovery usage</dt><dd>{usage.requests} {usage.requests === 1 ? 'request' : 'requests'} ·{' '}
                        {usage.tokens.toLocaleString()} tokens reserved or consumed · {Math.ceil(usage.elapsed / 1000)} s
                        {usage.cost > 0 && ' · USD ' + usage.cost.toFixed(3) + ' estimated'}</dd></>}
                </dl>
                {repair.completed.map(file => <FdoDisclosure key={file.path} summary={<>{file.path}</>}>
                    <div className={styles.comparison}>
                        <div><strong>Current</strong><pre>{readFile(file.path)}</pre></div>
                        <div><strong>Proposed</strong><pre>{file.content}</pre></div>
                    </div>
                </FdoDisclosure>)}
            </FdoDisclosure>
            {!reason && <div>{needsProvider
                ? 'Resuming shares the repair and workspace with the selected assistant and applies validated changes.'
                : 'Resuming verifies and applies this proposal locally.'}</div>}
        </>}
        <div className={styles.actions}>
            {!reason && <Button intent="primary" icon="play" disabled={needsProvider && !assistant}
                text={needsProvider ? 'Resume with ' + (provider || 'selected assistant') : repair.flow ? (repair.flow.staged ? 'Resume validation' : 'Review saved proposal') : 'Resume validation and apply'} onClick={resume}/>}
            {!reason && needsProvider && !repair.direct && !repair.questions.length && reviewContext &&
                <Button text="Review context" disabled={!assistant} onClick={reviewContext}/>}
            {task && <Button text="Recover request" onClick={recover}/>}
            <Button variant="minimal" text="Discard saved repair" onClick={discard}/>
        </div>
        <small>Stored locally for seven days or until replaced, applied or discarded.</small>
    </section>;
}
