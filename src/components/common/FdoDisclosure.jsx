import React, {useId, useLayoutEffect, useRef, useState} from 'react';
import {Button, Icon} from '@blueprintjs/core';
import * as styles from './FdoDisclosure.module.css';

// Keep the panel mounted to preserve drafts and scroll state. Hidden removes
// collapsed controls from both the tab sequence and the accessibility tree.
export function FdoDisclosure({summary, children, defaultOpen = false, expanded: controlled, resetKey, onExpandedChange, ref,
    variant = 'standard', chevron = variant === 'standard' || variant === 'compact',
    triggerClassName, className = '', hideTrigger = false, ...props}) {
    const panelId = useId();
    const [state, setState] = useState({key: resetKey, open: defaultOpen});
    const expanded = controlled ?? state.open;
    const panel = useRef(null);
    // Blueprint converts Enter/Space keyup to a click even if focus just moved
    // here from a different control (e.g. navigating to memory capacity).
    const pressed = useRef(null);
    const rememberKey = event => {
        if (event.key === 'Enter' || event.key === ' ') pressed.current = event.key;
    };
    const guardRelease = event => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        if (pressed.current !== event.key) event.stopPropagation();
        pressed.current = null;
    };
    // Only an explicit context change should reset a user's expansion choice.
    if (!Object.is(state.key, resetKey)) {
        setState({key: resetKey, open: defaultOpen});
    }
    useLayoutEffect(() => {
        if (expanded && variant === 'message') {
            panel.current?.parentElement?.scrollIntoView?.({block: 'nearest', inline: 'nearest'});
        }
    }, [expanded, variant]);

    const open = hideTrigger || expanded;
    return <div {...props} ref={ref} className={`${styles.disclosure} ${className}`}
        data-fdo-disclosure={variant} data-expanded={open}>
        {!hideTrigger && <Button type="button" variant="minimal" data-fdo-trigger=""
            onKeyDownCapture={rememberKey} onKeyUpCapture={guardRelease} onBlur={() => {pressed.current = null;}}
            className={styles.trigger} textClassName={triggerClassName || styles.label}
            aria-expanded={open} aria-controls={panelId} onClick={() => {
                if (controlled === undefined) setState({key: resetKey, open: !open});
                onExpandedChange?.(!open);
            }}>
            {summary}
            {chevron && <Icon className={styles.chevron} icon="chevron-down" size={12} aria-hidden="true"/>}
        </Button>}
        <div ref={panel} id={panelId} hidden={!open} data-fdo-panel="">{children}</div>
    </div>;
}
