import React from 'react';
import {Icon} from '@blueprintjs/core';
import * as styles from './FdoIconButton.module.css';

export function FdoIconButton({label, icon, iconSize = 14, variant = 'default', title = label, className = '', ...props}) {
    return <button {...props} type="button" aria-label={label} title={title}
        className={`${styles.icon} ${className}`} data-variant={variant}>
        {React.isValidElement(icon) ? icon : <Icon icon={icon} size={iconSize} aria-hidden="true"/>}
    </button>;
}
