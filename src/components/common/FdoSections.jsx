import React from 'react';
import {Icon} from '@blueprintjs/core';
import * as styles from './FdoSections.module.css';

export function FdoSectionHeader({title, meta, action, live = false}) {
    return <div className={styles.heading}>
        <h2 aria-live={live ? 'polite' : undefined}>{title}</h2>
        {meta != null && <span className={styles.meta}>{meta}</span>}
        {action}
    </div>;
}

export function FdoEmptyState({icon, title, description, action, heading: Heading = 'h3'}) {
    return <div className={styles.empty}>
        <span className={styles.symbol}><Icon icon={icon} size={18} aria-hidden="true"/></span>
        <div className={styles.copy}>
            <Heading>{title}</Heading>
            {description && <div className={styles.description}>{description}</div>}
            {action && <div className={styles.next}>{action}</div>}
        </div>
    </div>;
}

export {FdoActionBar as FdoApprovalFooter} from './FdoActionBar';

// Group one decision or subject. Use a divider between related rows inside it.
export function FdoSectionGroup({title, icon, children, className = '', ...props}) {
    const id = React.useId();
    return <section className={styles.group + ' ' + className} aria-labelledby={title && !props['aria-label'] ? id : undefined} {...props}>
        {title && <h3 id={id}>{icon && <Icon icon={icon} size={15} aria-hidden="true"/>}{title}</h3>}
        {children}
    </section>;
}
