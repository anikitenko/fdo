import React, {useState} from 'react';
import {reviewedRegressionPlan} from '../../utils/plugins/validation/regressionContext';
import {fingerprintWorkspaceFiles} from './utils/workspaceFingerprint';
import {Icon} from '@blueprintjs/core';
import {FdoButton, FdoStatusBadge} from '../common/FdoControls';
import {FdoDisclosure} from '../common/FdoDisclosure';
import {FdoCodeBlock} from '../common/FdoCodeBlock';
import * as styles from './RegressionTests.module.css';

function Assertion({item, onToggle, disabled}) {
    const [open, setOpen] = useState(false);
    const {path, source, prior} = item;
    return <div className={styles.row}>
        <div className={styles.line}>
            <div className={styles.file}>
                <strong>{path.slice(1)}</strong>
                <small>{item.reason}{item.failed && ' · Failed recently'}
                    {prior?.failures > 0 && ' · ' + prior.failures + (prior.failures === 1 ? ' past failure' : ' past failures')}
                    {prior?.passes > 0 && ' · ' + prior.passes + (prior.passes === 1 ? ' applied repair' : ' applied repairs')}</small>
            </div>
            <FdoStatusBadge tone={source ? 'good' : 'neutral'}>{item.omitted || (item.partial ? 'Excerpt' : 'Full test')}</FdoStatusBadge>
            {onToggle && (!item.omitted || item.omitted === 'Excluded') &&
                <FdoButton disabled={disabled} aria-label={(source ? 'Exclude ' : 'Include ') + path}
                    onClick={() => onToggle(path)}>{source ? 'Exclude' : 'Include'}</FdoButton>}
        </div>
        {source && <FdoDisclosure variant="compact" summary={'Inspect assertions · ' + Math.ceil(item.bytes / 3).toLocaleString() + ' tokens'}
            expanded={open} onExpandedChange={setOpen}>
            {open && <FdoCodeBlock language={/\.tsx?$/.test(path) ? 'typescript' : 'javascript'} code={source}/>}
        </FdoDisclosure>}
    </div>;
}

export function ReviewedRegressionTests({run, files}) {
    const entries = run?.regressionSelection;
    if (!entries?.length) return null;
    if (run.workspaceRevision === fingerprintWorkspaceFiles(files)) {
        try {
            return <RegressionTests plan={reviewedRegressionPlan(files, entries)}/>;
        } catch { /* Never substitute the current source for an unavailable selection. */ }
    }
    return <section className={styles.panel} aria-label="Regression tests">
        <strong>Regression tests · {entries.length} reviewed</strong>
        <small>The original workspace revision is unavailable. Review a fresh brief to see current assertions.</small>
    </section>;
}

export default function RegressionTests({plan, onToggle, disabled}) {
    if (!plan?.items.length && !plan?.unrelated) return null;
    return <section className={styles.panel} aria-label="Regression tests">
        <div className={styles.line}>
            <Icon icon="endorsed" size={15} aria-hidden="true"/>
            <strong>Regression tests</strong>
            <span className={styles.count} role="status">{plan.entries.length} selected · ~{Math.ceil(plan.bytes / 3).toLocaleString()} tokens</span>
        </div>
        <small>Read-only context. FDO still checks the full test suite before Apply.</small>
        {plan.items.length > 0 && <FdoDisclosure variant="compact" summary={onToggle ? 'Manage test context' : 'Inspect test context'}>
            {plan.items.map(item => <Assertion key={item.path} item={item} onToggle={onToggle} disabled={disabled}/>)}
        </FdoDisclosure>}
        {!!plan.unrelated && <small>{plan.unrelated} unrelated {plan.unrelated === 1 ? 'test file stays' : 'test files stay'} local.</small>}
    </section>;
}
