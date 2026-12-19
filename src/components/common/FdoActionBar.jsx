import React from 'react';
import * as styles from './FdoSections.module.css';

// Callers pass controls in reading order. The primary action is always last.
export function FdoActionBar({label, scope, primary, children, sticky = false, className = ''}) {
    return <div role="group" aria-label={label} className={styles.approval + ' ' + className} data-sticky={sticky}>
        {scope && <div className={styles.scope}>{scope}</div>}
        <div className={styles.actions} data-primary={!!primary}>
            {children}
            {primary}
        </div>
    </div>;
}
