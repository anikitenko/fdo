import React, {useId, useLayoutEffect, useRef, useState} from 'react';
import {Icon} from '@blueprintjs/core';
import * as s from './FdoSectionNav.module.css';

// Reserve space for the current section first. Keep the remaining labels in
// their original order, even when the user chooses a section from More.
function fit(items, current, widths, available, gap, more, extras) {
    if (!extras && widths.reduce((sum, w) => sum + w + gap, -gap) <= available) return items;
    let remaining = available - more;
    const selected = items.findIndex(item => item.label === current);
    if (selected >= 0) remaining -= gap + widths[selected];
    return items.filter((_, index) => {
        if (index === selected) return true;
        if (remaining < gap + widths[index]) return false;
        remaining -= gap + widths[index];
        return true;
    });
}

function SectionBadge({badge}) {
    if (!badge) return null;
    return <span className={s.badge} data-status={badge.status} aria-hidden="true">
        {badge.icon && <Icon icon={badge.icon} size={11} aria-hidden="true"/>}{badge.count}
    </span>;
}

export function FdoSectionNav({label, items, value, onChange, utilities = [], className = '', eventDocument = document}) {
    const nav = useRef(null);
    const ruler = useRef(null);
    const trigger = useRef(null);
    const panel = useRef(null);
    const resizeFocus = useRef(null);
    const chosen = useRef(null);
    const openAtEnd = useRef(false);
    const panelId = useId();
    const [open, setOpen] = useState(false);
    const [layout, setLayout] = useState(null);
    const activeUtility = utilities.find(item => item.label === value);
    const candidates = activeUtility ? [...items, {label: value}] : items;
    const labels = candidates.map(item => item.label + (item.attention ? ' •' : ''));
    const signature = JSON.stringify(candidates.map(({badge}, i) => [labels[i], badge?.count, badge?.icon]));
    useLayoutEffect(() => {
        const node = nav.current;
        const view = eventDocument.defaultView;
        function measure() {
            const available = node.clientWidth;
            if (!available) return;
            const style = view.getComputedStyle(node);
            const widths = Array.from(ruler.current.children, el => el.getBoundingClientRect().width);
            const more = widths.pop();
            const extras = style.getPropertyValue('--fdo-nav-utilities').trim() !== '0';
            const focused = eventDocument.activeElement;
            resizeFocus.current = node.contains(focused) ? focused : null;
            setLayout({available, gap: parseFloat(style.columnGap) || 0, widths, more, extras, signature});
        }
        measure();
        if (!view.ResizeObserver) return;
        const observer = new view.ResizeObserver(measure);
        observer.observe(node);
        observer.observe(ruler.current);
        return () => observer.disconnect();
    }, [eventDocument, signature]);

    const links = layout?.extras ? candidates : items;
    const extras = layout?.extras ? utilities.filter(item => item !== activeUtility) : [];
    // A changed label is measured again before paint. Reuse the previous
    // widths until then so a live update cannot unmount a focused option.
    const visible = layout && layout.widths.length >= links.length ?
        fit(links, value, layout.widths.slice(0, links.length), layout.available, layout.gap, layout.more, extras.length) : items;
    const hidden = items.filter(item => !visible.includes(item));
    const overflow = [...hidden, ...extras];
    const expanded = open && overflow.length > 0;
    useLayoutEffect(() => { setOpen(false); }, [value, eventDocument, overflow.length === 0]);
    useLayoutEffect(() => {
        // A resized strip can move a button to More, or remove More entirely.
        // Never redirect focus if another control has already claimed it.
        const previous = resizeFocus.current;
        resizeFocus.current = null;
        if (!previous || previous.isConnected || eventDocument.activeElement !== eventDocument.body) return;
        const row = [...nav.current.querySelectorAll(':scope > button')];
        const moved = row.find(button => button.dataset.section === previous.dataset.section);
        const destination = moved || trigger.current || row.find(button => button.getAttribute('aria-current') === 'page');
        setOpen(false);
        destination?.focus({preventScroll: true});
    }, [layout, eventDocument]);
    useLayoutEffect(() => {
        if (!chosen.current) return;
        if (nav.current.clientWidth && layout?.signature !== signature) return;
        const label = chosen.current;
        chosen.current = null;
        if (value === label && eventDocument.activeElement === (trigger.current || eventDocument.body)) {
            nav.current.querySelector(':scope > button[aria-current=page]')?.focus({preventScroll: true});
        }
    }, [value, expanded, signature, layout, eventDocument]);
    useLayoutEffect(() => {
        if (!expanded) return;
        const options = panel.current.querySelectorAll('button');
        options[openAtEnd.current ? options.length - 1 : 0]?.focus();
        openAtEnd.current = false;
        const dismiss = event => {
            if (!trigger.current?.contains(event.target) && !panel.current?.contains(event.target)) setOpen(false);
        };
        eventDocument.addEventListener('pointerdown', dismiss, true);
        eventDocument.addEventListener('focusin', dismiss, true);
        return () => {
            eventDocument.removeEventListener('pointerdown', dismiss, true);
            eventDocument.removeEventListener('focusin', dismiss, true);
        };
    }, [expanded, eventDocument]);
    const close = () => {
        setOpen(false);
        trigger.current?.focus({preventScroll: true});
    };
    const keys = event => {
        if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229 ||
            event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (!expanded && event.target === trigger.current && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
            event.preventDefault();
            openAtEnd.current = event.key === 'ArrowUp';
            setOpen(true);
            return;
        }
        if (!expanded) return;
        if (event.key === 'Escape') {
            event.preventDefault();
            close();
        } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
            event.preventDefault();
            const options = [...panel.current.querySelectorAll('button')];
            const index = options.indexOf(event.target);
            const last = event.key === 'End' || (index < 0 && event.key === 'ArrowUp');
            const next = event.key === 'Home' ? 0 : last ? options.length - 1 :
                (index + (event.key === 'ArrowUp' ? -1 : 1) + options.length) % options.length;
            options[next].focus();
        }
    };
    function button(item, inPanel) {
        const {label, ariaLabel, icon, attention} = item;
        return <button key={label} type="button" aria-label={ariaLabel !== label ? ariaLabel : undefined}
            aria-current={label === value ? 'page' : undefined}
            aria-description={item.badge?.description} title={item.badge?.description}
            data-section={label} className={inPanel ? s.option : s.tab} onClick={() => {
                if (inPanel) {
                    chosen.current = label;
                    close();
                }
                else setOpen(false);
                onChange(label);
            }}>
            {icon && <Icon icon={icon} size={14} aria-hidden="true"/>}
            <span>{label}{attention && <span aria-hidden="true"> •</span>}</span>
            <SectionBadge badge={item.badge}/>
        </button>;
    }
    return <nav ref={nav} aria-label={label} className={s.nav + ' ' + className} onKeyDown={keys}>
        <div className={s.measure} aria-hidden="true">
            <div ref={ruler}>
                {labels.map((text,i) => <span key={text} className={s.tab} data-label={text}>
                    <SectionBadge badge={candidates[i].badge}/>
                </span>)}
                <span className={s.more} data-label="More"/>
            </div>
        </div>
        {visible.map(item => button(item, false))}
        {!!overflow.length && <button ref={trigger} type="button" className={s.more}
            aria-expanded={expanded} aria-controls={expanded ? panelId : undefined}
            onClick={() => setOpen(!expanded)}>
            More<Icon icon={expanded ? 'chevron-up' : 'chevron-down'} size={12} aria-hidden="true"/>
        </button>}
        {expanded && <div id={panelId} ref={panel} className={s.panel} role="group" aria-label="More sections">
            {hidden.map(item => button(item, true))}
            {!!hidden.length && !!extras.length && <hr/>}
            {extras.map(item => button(item, true))}
        </div>}
    </nav>;
}
