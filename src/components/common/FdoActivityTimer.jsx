import React, {useId} from 'react';
import {Icon} from '@blueprintjs/core';
import {formatElapsedDuration} from '../../utils/presentation/formatElapsedDuration';
import * as styles from './FdoActivityTimer.module.css';

// Passive timers never announce every tick or imply a popover.
export function FdoElapsedTime({elapsedMs}) {
    return <time aria-live="off" aria-label={'Elapsed time '+formatElapsedDuration(elapsedMs)}>
        {formatElapsedDuration(elapsedMs,{compact:true})}
    </time>;
}

// A native button lets the browser generate one click for Space or Enter.
// Popover owns the trigger ref, expanded state and interaction handlers.
export function FdoActivityTimer({ref, elapsedMs, label = 'Show Live activity', className = '', ...props}) {
    const timeId = useId();
    return <button type="button" ref={ref} aria-label={label} aria-describedby={timeId} aria-haspopup="dialog"
        {...props} className={`${styles.timer} ${className}`}>
        <span hidden id={timeId}>Total elapsed time: {formatElapsedDuration(elapsedMs)}</span>
        <time aria-hidden="true">
            {formatElapsedDuration(elapsedMs, {compact: true})}
        </time>
        <Icon icon="chevron-down" size={12} aria-hidden="true"/>
    </button>;
}
