import React from 'react';
import {FdoActionBar} from './FdoActionBar';
import * as styles from './FdoSections.module.css';

// Authorization and the meaning of Cancel stay with the host.
export function FdoApprovalPanel({label, children, scope, actions, primary, sticky, className = '', bodyClassName = ''}) {
    return <section className={styles.panel + ' ' + className}>
        <div className={bodyClassName}>{children}</div>
        <FdoActionBar {...{label, scope, primary, sticky}}>{actions}</FdoActionBar>
    </section>;
}
