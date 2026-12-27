import React, {useLayoutEffect, useRef} from 'react';
import {ContextMenuPopover, Menu, MenuItem} from '@blueprintjs/core';
import {FdoIcon} from './FdoIcon';
import * as styles from './FdoContextMenu.module.css';

// Menu content is also used in anchored popovers, e.g. source-control rows.
export function FdoMenuSurface({label, title, detail, icon, groups, onClose, scheme}) {
    const surface = useRef(null);
    const opener = useRef(null);
    const search = useRef({text: '', time: 0});
    const items = () => Array.from(surface.current.querySelectorAll('[role="menuitem"]:not([aria-disabled="true"])'));
    useLayoutEffect(() => {
        const active = surface.current.ownerDocument.activeElement;
        if (!surface.current.contains(active)) opener.current = active;
        const first = items()[0];
        (first || surface.current).focus({preventScroll: true});
    }, []);

    function navigate(event) {
        const {key} = event;
        if (key === 'Escape' || key === 'Tab') {
            event.preventDefault();
            event.stopPropagation();
            // Only a dismissal returns focus. A command may transfer it to a dialog.
            const target = opener.current;
            onClose?.();
            target?.ownerDocument.defaultView?.requestAnimationFrame(() => {
                if (target.isConnected) target.focus({preventScroll: true});
            });
            return;
        }
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        const choices = items();
        if (!choices.length) return;
        const index = choices.indexOf(event.target.closest('[role="menuitem"]'));
        let next;
        if (key === 'Home') next = 0;
        else if (key === 'End') next = choices.length - 1;
        else if (key === 'ArrowDown') next = (index + 1) % choices.length;
        else if (key === 'ArrowUp') next = (index < 1 ? choices.length : index) - 1;
        else if (key.length === 1 && key !== ' ' && !event.nativeEvent.isComposing) {
            const now = performance.now();
            const letter = key.toLowerCase();
            const prior = now - search.current.time < 600 ? search.current.text : '';
            const text = prior === letter ? letter : prior + letter;
            search.current = {text, time: now};
            for (let i = 1; i <= choices.length; i++) {
                const at = (index + i) % choices.length;
                if (choices[at].dataset.command?.toLowerCase().startsWith(text)) {
                    next = at;
                    break;
                }
            }
        } else return;
        event.preventDefault();
        event.stopPropagation();
        if (next != null) {
            choices[next].focus({preventScroll: true});
            choices[next].scrollIntoView?.({block: 'nearest'});
        }
    }

    return <div ref={surface} className={styles.surface} style={{colorScheme: scheme}} tabIndex={-1}
        onKeyDownCapture={navigate} data-fdo-menu="">
        <div className={styles.target} title={detail ? detail + ' / ' + title : title}>
            {icon}
            <div><strong>{title}</strong>{detail && <small>{detail}</small>}</div>
        </div>
        <div className={styles.scroll}>
            <Menu className={styles.menu} role="menu" aria-label={label}>
                {groups.filter(group => group.items.length).map(group =>
                    <li role="none" className={styles.section} key={group.name}>
                        <ul role="group" aria-label={group.name}>
                            {group.items.map(item => <MenuItem key={item.text} text={item.text}
                                icon={<FdoIcon name={item.icon} size={17}/>} label={item.shortcut}
                                tabIndex={-1} data-command={item.text} disabled={item.disabled}
                                aria-label={item.text} className={styles.row} intent={item.danger ? 'danger' : 'none'}
                                shouldDismissPopover={false}
                                onClick={() => { onClose?.(); item.run(); }}/>)}
                        </ul>
                    </li>)}
            </Menu>
        </div>
    </div>;
}

export function FdoContextMenu({offset, onClose, ...content}) {
    return <ContextMenuPopover isOpen isDarkTheme={content.scheme === 'dark'} targetOffset={offset}
        onClose={onClose} popoverClassName={styles.popover}
        content={<FdoMenuSurface {...content} onClose={onClose}/>}/>;
}
