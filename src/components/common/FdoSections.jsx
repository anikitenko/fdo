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

// Decoration only. The adjacent text carries the meaning in every theme.
function SetupMark() {
    return <svg viewBox="0 0 48 48" width="48" height="48" fill="none" stroke="currentColor"
        strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M32 14H11a5 5 0 0 0-5 5v14a5 5 0 0 0 5 5h5v6l8-6h8a5 5 0 0 0 5-5V22"/>
        <path d="m17 22-4 4 4 4m9-8 4 4-4 4"/>
        <path d="m37 4 2.2 6.8L46 13l-6.8 2.2L37 22l-2.2-6.8L28 13l6.8-2.2Z"
            fill="var(--fdo-violet)" stroke="none"/>
    </svg>;
}

// Static by default. A changing result count belongs to the owning live region.
export function FdoEmptyState({variant = 'block', icon, title, description, action, heading}) {
    const label = React.useId();
    const Heading = heading || (variant === 'select' ? 'strong' : 'h3');
    const glyph = icon || ({search: 'search', list: 'list', select: 'filter-list'})[variant] || 'inbox';
    return <div className={styles.empty} data-empty={variant} role="group" aria-labelledby={label}>
        <span className={styles.symbol} aria-hidden="true">
            {variant === 'setup' ? <SetupMark/> : <Icon icon={glyph} size={variant === 'block' ? 18 : 15}/>}
        </span>
        <div className={styles.copy}>
            <Heading id={label}>{title}</Heading>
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
