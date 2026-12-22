import React from 'react';
import {Callout, Dialog} from '@blueprintjs/core';
import * as styles from './FdoFeedback.module.css';

// Blueprint retains responsibility for focus, portals, escape and dismissal.
export function FdoDialog({className = '', ...props}) {
    return <Dialog {...props} className={`${styles.dialog} ${className}`}/>;
}

export function FdoNotification({intent = 'none', role = intent === 'danger' ? 'alert' : 'status', children}) {
    return <Callout className={styles.notice} intent={intent} role={role}>{children}</Callout>;
}

// Contextual guidance can change with each keystroke. It is a readable note,
// never an alert or a live region competing with the running task.
export function FdoGuidance({title, icon, intent='primary', items, children}) {
    return <Callout className={styles.guidance} role="note" aria-label={title} intent={intent} icon={icon}>
        {title && <strong className={styles.guidanceTitle}>{title}</strong>}
        {items?.length > 0 && <dl className={styles.guidanceItems}>
            {items.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>}
        {children}
    </Callout>;
}

export function FdoProgress({label, value, max, valueText, active = true}) {
    const known = Number.isFinite(max) && max > 0 && Number.isFinite(value) && value >= 0 && value <= max;
    if (!known) return <div className={styles.indeterminate} data-paused={!active}
        role="progressbar" aria-label={label}/>;
    return <progress className={styles.meter} aria-label={label} value={value} max={max} aria-valuetext={valueText}/>;
}
