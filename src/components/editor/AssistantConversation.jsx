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

export function ConversationThreadMarkers({threads = [], panelRef, onSelect}) {
    const rail = React.useRef(null);
    const [active, setActive] = React.useState(0);
    const [hover, setHover] = React.useState(null);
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
    React.useLayoutEffect(() => {
        const list = rail.current;
        if (!list || list.contains(list.ownerDocument.activeElement)) return;
        const item = list.children[current];
        if (item) list.scrollTop = item.offsetTop - (list.clientHeight - item.offsetHeight) / 2;
    }, [current, visible, limit]);
    if (threads.length < 2 || !visible) return null;
    const move = (event, index) => {
        const next = {ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: threads.length - 1}[event.key];
        if (next == null) return;
        event.preventDefault();
        rail.current.children[Math.max(0, Math.min(next, threads.length - 1))].focus();
    };
    const preview = (button, index) => setHover({index, y: button.getBoundingClientRect().top - rail.current.getBoundingClientRect().top});
    return <nav className={styles.threadMarkers} aria-label="Conversation threads" style={limit ? {'--rail-limit':limit + 'px'} : undefined}>
        <div ref={rail} className={styles.threadList} onScroll={() => setHover(null)}>
            {threads.map((thread, index) => <button key={thread.id} type="button"
                aria-label={'Jump to thread ' + (index + 1)} aria-controls={thread.id}
                aria-description={thread.title} aria-current={current === index ? 'location' : undefined}
                tabIndex={current === index ? 0 : -1} onKeyDown={event => move(event, index)}
                onMouseEnter={event => preview(event.currentTarget, index)} onMouseLeave={() => setHover(null)}
                onFocus={event => preview(event.currentTarget, index)} onBlur={() => setHover(null)}
                onClick={() => { setActive(index); setHover(null); onSelect(thread.id); }}>
                <span aria-hidden="true" data-distance={Math.min(4, Math.abs(index - (hover?.index ?? current)))}/>
            </button>)}
        </div>
        {hover && threads[hover.index]?.title && <span aria-hidden="true" className={styles.threadPreview}
            style={{top: hover.y}}>{hover.index + 1} / {threads.length} · {threads[hover.index].title}</span>}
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
