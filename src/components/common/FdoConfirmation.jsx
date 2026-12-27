import React from 'react';
import {FdoDialog} from './FdoFeedback';
import {FdoButton} from './FdoControls';
import {FdoIcon} from './FdoIcon';
import * as styles from './FdoConfirmation.module.css';

// Keep the native Blueprint focus trap and the owning window's portal.
export function FdoConfirmation({isOpen, title, children, confirm, cancel = 'Cancel',
    destructive = false, icon = 'file', onCancel, onConfirm, outsideCancel = false}) {
    const heading = React.useId();
    const description = React.useId();
    return <FdoDialog role="alertdialog" isOpen={isOpen} className={styles.confirmation}
        aria-labelledby={heading} aria-describedby={description}
        canEscapeKeyClose canOutsideClickClose={outsideCancel} onClose={onCancel}>
        <div className={styles.content}>
            <div className={styles.title}>
                <span className={styles.mark} data-destructive={destructive}><FdoIcon name={icon} size={22}/></span>
                <h2 id={heading}>{title}</h2>
            </div>
            <div className={styles.description} id={description}>{children}</div>
        </div>
        <div className={styles.actions}>
            <FdoButton autoFocus onClick={onCancel}>{cancel}</FdoButton>
            <FdoButton variant={destructive ? 'danger' : 'primary'} onClick={onConfirm}>{confirm}</FdoButton>
        </div>
    </FdoDialog>;
}
