import React from 'react';
import {Icon} from '@blueprintjs/core';
import * as styles from './FdoControls.module.css';

export function FdoButton({primary = false, variant = primary ? 'primary' : 'secondary', type = 'button',
    className = '', loading = false, disabled, children, ...props}) {
    return <button {...props} type={type} className={`${styles.action} ${className}`}
        data-variant={variant} disabled={disabled || loading} aria-busy={loading || undefined}>
        {loading && <Icon icon="time" size={13} aria-hidden="true"/>}
        {children}
    </button>;
}

export function FdoStatusBadge({tone = 'neutral', icon, className = '', children}) {
    return <span className={`${styles.badge} ${className}`} data-tone={tone}>
        {icon && <Icon icon={icon} size={12} aria-hidden="true"/>}
        {children}
    </span>;
}

// A named set of toggle buttons. The host owns the selection and any side effects.
export function FdoSegmentedControl({label, items, value, onChange, className = ''}) {
    return <div className={`${styles.segments} ${className}`} role="group" aria-label={label}>
        {items.map(item => <button key={item} type="button" aria-pressed={value === item}
            onClick={() => onChange(item)}>{item}</button>)}
    </div>;
}

export function FdoKeyboardShortcut({children}) {
    return <kbd className={styles.shortcut}>{children}</kbd>;
}
