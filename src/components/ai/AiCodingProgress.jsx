import React from 'react';
import {Icon} from '@blueprintjs/core';
import {formatElapsedDuration} from '../../utils/presentation/formatElapsedDuration';
import AiCodingVerification from './AiCodingVerification';
import * as styles from './AiCodingProgress.module.css';

export function FileProgress({generation, active = true}) {
    const {index, total, completed = Number.isInteger(index) && index <= total ? index - 1 : null} = generation;
    const known = Number.isInteger(completed) && Number.isInteger(total)
        && total > 0 && completed >= 0 && completed <= total;
    const label = known ? `${completed} of ${total} ${total === 1 ? 'file' : 'files'} complete` : '';
    const remaining = known ? `${total - completed} remaining` : '';
    return <div className={styles.generation}>
        {known ? <>
            <progress aria-label="File generation progress" value={completed} max={total}
                aria-valuetext={`${label}, ${remaining}`}/>
            <span>{label}</span>
            <span className={styles.remaining}>{remaining}</span>
        </> : <div className={styles.indeterminate} data-paused={!active} role="progressbar" aria-label="File generation progress"/>}
    </div>;
}

export default function AiCodingProgress({stage = 'Working on your request', status, elapsedMs, generation, verification, showUnverified, active = true, showIndeterminate = false, stageTime = false}) {
    const path = generation?.path;
    const title = path && stage.endsWith(`: ${path}`) ? stage.slice(0, -path.length - 2) : stage;
    const icon = generation ? 'code' : /test|verif|check|validat/i.test(stage) ? 'search' : 'time';
    return <div className={styles.progress}>
        <div className={styles.heading}>
            <Icon icon={icon} size={14} aria-hidden="true"/>
            <strong role="status" aria-live="polite">{title}</strong>
            <time aria-live="off">{formatElapsedDuration(elapsedMs, {compact: true})} {stageTime ? 'stage' : 'elapsed'}</time>
        </div>
        {path && <div className={styles.path}>{path}</div>}
        {generation && <FileProgress generation={generation} active={active}/>}
        {status && status !== stage && <p className={styles.status} role="status" aria-live="polite" aria-atomic="true">{status}</p>}
        <AiCodingVerification report={verification} showUnverified={showUnverified}/>
        {!generation && showIndeterminate && active && <div className={styles.generation}>
            <div className={styles.indeterminate} role="progressbar" aria-label="Execution progress"/>
        </div>}
    </div>;
}
