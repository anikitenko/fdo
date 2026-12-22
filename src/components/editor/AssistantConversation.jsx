import {FdoButton} from '../common/FdoControls';
import React from 'react';
import {Icon} from '@blueprintjs/core';
import {FdoIconButton} from '../common/FdoIconButton';
import * as styles from './AssistantConversation.module.css';

export function AssistantMark({size = 24}) {
    return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 28 28">
        <path fill="var(--coding-accent)" d="M2 8 8 2h19l-5.5 6zM2 17l6-6h12l-5.5 6z"/>
        <path fill="var(--coding-violet)" d="M2 26v-6h9l-6 6z"/>
    </svg>;
}

export function ConversationStart({plugin, file, onReview, onFocus, disabled}) {
    return <section className={styles.start}>
        <AssistantMark size={38}/>
        <h2>{plugin ? 'Create a new plugin' : 'What would you like to work on?'}</h2>
        <p>{plugin ? 'Describe who will use it, what it should do, and any services it needs.'
            : 'Ask about your code, plan a change, or review this plugin.'}</p>
        <div className={styles.quick}>
            {plugin ? <button type="button" onClick={onFocus}><Icon icon="cube"/>Describe your plugin</button> : <>
                <button type="button" disabled={disabled} title="Run checks and inspect the plugin without editing files" onClick={() => onReview(false)}>
                    <Icon icon="endorsed"/>Review workspace</button>
                <button type="button" disabled={disabled} title="Check the workspace and repair confirmed issues" onClick={() => onReview(true)}>
                    <Icon icon="wrench"/>Review &amp; repair</button>
            </>}
        </div>
        {file && <small><Icon icon="document-code" size={13}/>{file}</small>}
    </section>;
}

// A long saved reply can push the recovery controls several screens away.
// Only offer a shortcut when its destination is actually outside this panel.
export function RecoveryShortcut({panelRef, label, onReview}) {
    const [away, setAway] = React.useState(false);
    const target = React.useRef(null);
    React.useLayoutEffect(() => {
        const panel = panelRef.current;
        const Observer = panel?.ownerDocument.defaultView?.IntersectionObserver;
        const block = panel?.querySelector('[data-testid="ai-coding-error"]') ||
            panel?.querySelector('[data-testid="workspace-review-recovery"], [data-testid="validation-recovery"], [data-testid="saved-repair"]');
        if (!Observer || !block) return;
        const item = block.querySelector('button:enabled:not([data-fdo-trigger])') || block;
        target.current = item;
        const observer = new Observer(([entry]) => setAway(!entry.isIntersecting), {root: panel});
        observer.observe(item);
        return () => observer.disconnect();
    }, [panelRef, label]);
    if (!away) return null;
    const jump = () => {
        const panel = panelRef.current;
        const item = target.current;
        if (!panel?.contains(item)) return;
        panel.scrollTop += item.getBoundingClientRect().top - panel.getBoundingClientRect().top - panel.clientHeight / 2;
        item.focus({preventScroll: true});
    };
    return <div className={styles.shortcut}>
        <FdoButton onClick={onReview || jump}><Icon icon={onReview ? 'compressed' : 'arrow-down'} size={13}/>{label}</FdoButton>
    </div>;
}

// Keep the jump target mounted as activity arrives. Hover changes only
// the glyph. Reading older messages must not hide the working dots.
export function ConversationTail({working, away, onJump}) {
    if (!working && !away) return null;
    return <div className={styles.tail} data-working={working || undefined}>
        <FdoIconButton label="Jump to latest" icon="arrow-down" iconSize={17}
            className={styles.tailButton} onClick={onJump}/>
        {working && <span className={styles.working} role="status" aria-label="Agent working">
            <span aria-hidden="true"/><span aria-hidden="true"/><span aria-hidden="true"/>
        </span>}
    </div>;
}

export function ConversationThreadMarkers({threads = [], panelRef, onSelect, onBookmark, working}) {
    const rail = React.useRef(null);
    const [active, setActive] = React.useState(0);
    const [hover, setHover] = React.useState(null);
    const card = React.useRef(null);
    const restoring = React.useRef(false);
    const [visible, setVisible] = React.useState(true);
    const [limit, setLimit] = React.useState(null);
    React.useLayoutEffect(() => {
        const panel = panelRef?.current;
        if (!panel || threads.length < 2) return;
        const view = panel.ownerDocument.defaultView;
        const targets = threads.map(({id}) => panel.ownerDocument.getElementById(id));
        let frame;
        const measure = () => {
            frame = null;
            if (!panel.clientHeight) return;
            const top = panel.getBoundingClientRect().top + 36;
            // Include the latest response, which may follow the saved turns.
            setVisible(panel.scrollHeight > panel.clientHeight + 24);
            setLimit(Math.max(24, panel.clientHeight - 36));
            let index = 0;
            targets.forEach((target, i) => {
                if (target && target.getBoundingClientRect().top <= top) index = i;
            });
            setActive(panel.scrollHeight - panel.scrollTop - panel.clientHeight <= 2 ? threads.length - 1 : index);
        };
        const schedule = () => { if (frame == null) frame = view.requestAnimationFrame(measure); };
        const observer = view.ResizeObserver && new view.ResizeObserver(schedule);
        observer?.observe(panel);
        if (panel.firstElementChild) observer?.observe(panel.firstElementChild);
        panel.addEventListener('scroll', schedule);
        measure();
        return () => {
            panel.removeEventListener('scroll', schedule);
            observer?.disconnect();
            if (frame != null) view.cancelAnimationFrame(frame);
        };
    }, [threads, panelRef]);
    const current = Math.min(active, threads.length - 1);
    // Six turns fit at normal density. Beyond that, grow the rail more slowly
    // than the history. Keep at least 10px of space between the 2px strokes.
    const count = Math.max(1, threads.length);
    const spacing = Math.max(12, Math.floor(Math.min(24, 24 * Math.sqrt(6 / count), (limit ?? 320) / count)));
    React.useLayoutEffect(() => {
        const list = rail.current;
        if (!list || hover != null || list.contains(list.ownerDocument.activeElement)) return;
        const item = list.children[current];
        if (item) list.scrollTop = item.offsetTop - (list.clientHeight - item.offsetHeight) / 2;
    }, [current, visible, limit, spacing]);
    const selected = hover == null ? null : threads[hover];
    const reply = thread => thread.answer || (working && thread === threads.at(-1) ? 'Agent working…' : 'No reply saved');
    React.useLayoutEffect(() => {
        const popup = card.current;
        const list = rail.current;
        const marker = list?.children[hover];
        if (!popup || !marker || !selected) return;
        const place = () => {
            const origin = list.getBoundingClientRect();
            const anchor = marker.getBoundingClientRect();
            const bounds = panelRef?.current?.getBoundingClientRect();
            const top = bounds ? bounds.top + 4 - origin.top : 0;
            const bottom = bounds ? bounds.bottom - 4 - origin.top - popup.offsetHeight : Infinity;
            const center = anchor.top - origin.top + (anchor.height - popup.offsetHeight) / 2;
            popup.style.top = Math.max(top, Math.min(center, bottom)) + 'px';
        };
        place();
        const Observer = list.ownerDocument.defaultView.ResizeObserver;
        const observer = Observer && new Observer(place);
        observer?.observe(popup);
        observer?.observe(list);
        return () => observer?.disconnect();
    }, [selected, hover, limit, panelRef, visible]);
    if (threads.length < 2 || !visible) return null;
    const focusMarker = index => {
        const list = rail.current;
        const item = list.children[index];
        const offset = item.offsetTop;
        if (offset < list.scrollTop) list.scrollTop = offset;
        else if (offset + item.offsetHeight > list.scrollTop + list.clientHeight)
            list.scrollTop = offset + item.offsetHeight - list.clientHeight;
        item.focus({preventScroll: true});
    };
    const move = (event, index) => {
        const next = {ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: threads.length - 1}[event.key];
        if (next == null) return;
        event.preventDefault();
        const position = Math.max(0, Math.min(next, threads.length - 1));
        focusMarker(position);
        setHover(position);
    };
    const dismiss = event => {
        if (event.key !== 'Escape' || !selected) return;
        event.preventDefault();
        event.stopPropagation();
        restoring.current = true;
        focusMarker(hover);
        restoring.current = false;
        setHover(null);
    };
    const jump = index => { setActive(index); setHover(null); onSelect(threads[index].id); };
    return <nav className={styles.threadMarkers} aria-label="Conversation threads"
        onMouseLeave={() => setHover(null)} onKeyDown={dismiss}
        onBlur={event => {if (!event.currentTarget.contains(event.relatedTarget)) setHover(null);}}
        style={{'--rail-limit': limit ? limit + 'px' : undefined, '--marker-spacing': spacing + 'px'}}>
        <div ref={rail} className={styles.threadList} onScroll={event => {
            if (!event.currentTarget.contains(event.currentTarget.ownerDocument.activeElement)) setHover(null);
        }}>
            {threads.map((thread, index) => <button key={thread.id} type="button"
                aria-label={'Jump to thread ' + (index + 1)} aria-controls={thread.id}
                aria-description={[thread.bookmarked && 'Bookmarked', thread.title, reply(thread)].filter(Boolean).join('. ')}
                aria-current={current === index ? 'location' : undefined} data-bookmarked={thread.bookmarked || undefined}
                tabIndex={(selected ? hover : current) === index ? 0 : -1} onKeyDown={event => move(event, index)}
                onMouseEnter={() => setHover(index)}
                onFocus={() => {if (!restoring.current) setHover(index);}}
                onClick={() => jump(index)}>
                <span aria-hidden="true" data-distance={Math.min(4, Math.abs(index - (hover ?? current)))}/>
            </button>)}
        </div>
        {selected?.title && <div ref={card} className={styles.threadPreview} role="group" aria-label="Thread preview">
            <div className={styles.threadCard}>
                <button type="button" className={styles.threadJump} tabIndex={-1}
                    aria-label="Open this turn" onClick={() => jump(hover)}>
                    <strong>{selected.title}</strong>
                    <span>{reply(selected)}</span>
                </button>
                {onBookmark && <FdoIconButton className={styles.bookmark} label="Bookmark thread"
                    title={selected.bookmarked ? 'Remove bookmark' : 'Bookmark thread'}
                    aria-pressed={!!selected.bookmarked} onClick={() => onBookmark(selected.index)}
                    icon={<svg width="16" height="16" viewBox="0 0 18 18" aria-hidden="true"
                        stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" fill={selected.bookmarked ? 'currentColor' : 'none'}>
                        <path d="M3.5 4A2 2 0 0 1 5.5 2h7a2 2 0 0 1 2 2v11a.7.7 0 0 1-1 .6L9 13l-4.5 2.6a.7.7 0 0 1-1-.6Z"/>
                    </svg>}/>}
                <small>{hover + 1} / {threads.length}</small>
            </div>
        </div>}
    </nav>;
}

const modes = {smart: 'Agent', plan: 'Plan', explain: 'Ask', edit: 'Edit', fix: 'Fix', generate: 'Generate'};
function Picker({icon, label, value, selected, onChange, id, disabled, children, title}) {
    return <label className={styles.picker} title={title || label}>
        {icon && <Icon icon={icon} size={13} aria-hidden="true"/>}<span aria-hidden="true">{value}</span>
        {!disabled && <Icon icon="chevron-down" size={11} aria-hidden="true"/>}
        <select id={id} aria-label={label} onChange={onChange} disabled={disabled} value={selected}>
            {children}
        </select>
    </label>;
}

export function AssistantComposer({children, queuePreview, context, loading, onStop, onSend, disabled, refine,
    assistant, assistants, choose, action, changeAction, autoApply, setAutoApply, onKeyDown, onKeyUp, shortcut,
    selection, attachSelection}) {
    const readOnly = action === 'explain';
    const applying = autoApply && !readOnly;
    return <footer data-context-controls="" className={styles.composer} onKeyDown={onKeyDown} onKeyUp={onKeyUp}>
        {children}
        <div className={styles.tools}>
            <div className={styles.options}>
                <FdoIconButton className={styles.contextAction} label="Add context" title="Add skills, files or attachments (@)" icon="at"
                    aria-expanded={context?.open} disabled={loading || context?.busy} onClick={context?.openPicker}/>
                <FdoIconButton label="Add attachment" icon="paperclip" disabled={loading || context?.busy}
                    onClick={context?.attachments}/>
                {selection && <FdoIconButton label="Attach selection" title="Add the selected code to this message"
                    icon="selection" iconSize={13} disabled={loading} onClick={attachSelection}/>}
                <Picker id="action-select" icon="flash" label="Action" value={modes[action]} selected={action} onChange={changeAction} disabled={loading}>
                    {Object.entries(modes).map(([key, name]) => <option value={key} key={key}>{name}</option>)}
                </Picker>
                <Picker id="assistant-select" label="AI Assistant"
                    value={assistant?.taskFreeModel ? assistant.model.split('/').pop() : assistant?.name || 'Model'} selected={assistant?.id || ''}
                    title={assistant ? assistant.name + ' · ' + assistant.provider + ' / ' + assistant.model : 'Choose a model'}
                    onChange={e => choose(assistants.find(a => a.id === e.target.value))} disabled={loading}>
                    {assistants.map(a => <option value={a.id} key={a.id}>{a.name} · {a.model}</option>)}
                </Picker>
                <Picker id="ai-change-mode" label="Changes" value={readOnly ? 'Read only' : applying ? 'Make changes' : 'Review first'}
                    selected={readOnly ? 'read' : applying ? 'apply' : 'review'} icon={readOnly ? 'lock' : applying ? 'edit' : 'endorsed'}
                    onChange={e => setAutoApply(e.target.value === 'apply')} disabled={loading || readOnly}>
                    {readOnly ? <option value="read">Read only</option> : <>
                        <option value="apply">Make changes</option>
                        <option value="review">Review first</option>
                    </>}
                </Picker>
                {!loading && <FdoButton variant="quiet" className={styles.preview} aria-label="Preview request"
                    title="Preview request" disabled={context?.busy} aria-expanded={context?.preview} onClick={context?.inspect}>
                    <Icon icon="eye-open" size={14} aria-hidden="true"/><span className={styles.previewLabel}>Preview</span>
                </FdoButton>}
            </div>
            {loading ? <FdoButton className={styles.send} variant="danger" aria-label="Stop" title="Stop" onClick={onStop}>
                <Icon icon="stop" size={14} aria-hidden="true"/><span className={styles.actionLabel}>Stop</span>
            </FdoButton> : <FdoButton className={styles.send} primary aria-label={queuePreview ? 'Preview issue queue' : refine ? 'Continue Thread' : 'Submit'}
                title={(queuePreview ? 'Preview issue queue locally · ' : 'Send · ') + shortcut} onClick={onSend} disabled={disabled}>
                <Icon icon={queuePreview ? 'list' : 'arrow-up'} size={17} aria-hidden="true"/>
                <span className={styles.actionLabel}>{queuePreview ? 'Preview queue' : refine ? 'Continue thread' : 'Submit'}</span>
            </FdoButton>}
        </div>
    </footer>;
}
