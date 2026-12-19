import React from 'react';
import * as styles from './FdoSections.module.css';

export function FdoMetric({label, value, detail, tone = 'neutral'}) {
    return <div role="group" aria-label={label} className={styles.metric} data-tone={tone}>
        <strong>{value ?? 'Unavailable'}</strong>
        <span>{label}</span>
        {detail && <small>{detail}</small>}
    </div>;
}
