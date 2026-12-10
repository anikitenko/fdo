import React from 'react';
import {Icon} from '@blueprintjs/core';
import {formatElapsedDuration} from '../../utils/presentation/formatElapsedDuration';
import AiCodingVerification from './AiCodingVerification';
import * as styles from './AiCodingProgress.module.css';

export default function AiCodingProgress({stage = 'Working on your request', status, elapsedMs, generation, verification, showUnverified, active = true, showIndeterminate = false, stageTime = false}) {
    const path = generation?.path;
    const title = path && stage.endsWith(`: ${path}`) ? stage.slice(0, -path.length - 2) : stage;
    const validCount = Number.isInteger(generation?.index) && Number.isInteger(generation?.total)
        && generation.index > 0 && generation.total >= generation.index;
    const icon = generation ? 'code' : /test|verif|check|validat/i.test(stage) ? 'search' : 'time';
    return <div className={styles.progress}>
        <div className={styles.heading}>
            <Icon icon={icon} size={14} aria-hidden="true"/>
            <strong role="status" aria-live="polite">{title}</strong>
            <time aria-live="off">{formatElapsedDuration(elapsedMs, {compact: true})} {stageTime ? 'stage' : 'elapsed'}</time>
        </div>
        {path && <div className={styles.path}>{path}</div>}
        {generation && <div className={styles.generation}>
            {validCount
                ? <progress aria-label="File generation progress" value={generation.index - 1} max={generation.total}/>
                : <div className={styles.indeterminate} data-paused={!active} role="progressbar" aria-label="File generation progress"/>}
            {validCount && <span>{generation.index - 1} of {generation.total} files complete</span>}
        </div>}
        {status && status !== stage && <p className={styles.status} role="status" aria-live="polite" aria-atomic="true">{status}</p>}
        <AiCodingVerification report={verification} showUnverified={showUnverified}/>
        {!generation && showIndeterminate && active && <div className={styles.generation}>
            <div className={styles.indeterminate} role="progressbar" aria-label="Execution progress"/>
        </div>}
    </div>;
}
