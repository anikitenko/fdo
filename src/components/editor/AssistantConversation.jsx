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

export function AssistantComposer({children, attachment, loading, onStop, onSend, disabled, refine, onMention,
    assistant, assistants, choose, action, changeAction, autoApply, setAutoApply, onKeyDown, onKeyUp, shortcut, selection, attachSelection}) {
    const readOnly = action === 'explain';
    const applying = autoApply && !readOnly;
    return <footer className={styles.composer} onKeyDown={onKeyDown} onKeyUp={onKeyUp}>
        {attachment && <input type="file" ref={attachment.inputRef} hidden
            accept="image/png,image/jpeg,image/gif,image/webp,image/bmp" onChange={attachment.upload}/>}
        {attachment?.preview && <div className={styles.attachment}>
            <button type="button" onClick={attachment.open} aria-label={'Open reference image: ' + (attachment.name || 'UI Mockup')}>
                <img src={attachment.preview} alt="UI Mockup"/><span>{attachment.name || 'Open reference image'}</span>
            </button>
            <FdoIconButton icon="cross" label="Remove UI mockup" disabled={loading} onClick={attachment.remove}/>
        </div>}
        {children}
        <div className={styles.tools}>
            {attachment && <FdoIconButton label="Upload Image" icon="camera"
                title={attachment.unsupported ? 'This assistant does not accept images' : 'Attach a reference image'}
                disabled={loading || attachment.unsupported} onClick={() => attachment.inputRef.current?.click()}/>}
            <FdoIconButton label="Mention a workspace file" title="Mention a workspace file (@)" icon="plus"
                iconSize={15} disabled={loading} onClick={onMention}/>
            {selection && <FdoIconButton label="Attach selected code" title="Add the selected code to this message"
                icon="selection" iconSize={13} disabled={loading} onClick={attachSelection}/>}
            <Picker id="action-select" icon="flash" label="Action" value={modes[action]} selected={action} onChange={changeAction} disabled={loading}>
                {Object.entries(modes).map(([key, name]) => <option value={key} key={key}>{name}</option>)}
            </Picker>
            <Picker id="assistant-select" label="AI Assistant" value={assistant?.name || 'Model'} selected={assistant?.id || ''}
                title={assistant ? assistant.name + ' · ' + assistant.provider + ' / ' + assistant.model : 'Choose a model'}
                onChange={e => choose(assistants.find(a => a.id === e.target.value))} disabled={loading}>
                {assistants.map(a => <option value={a.id} key={a.id}>{a.name} · {a.model}</option>)}
            </Picker>
            <Picker id="ai-change-mode" label="Changes" value={readOnly ? 'Read only' : applying ? 'Make changes' : 'Review first'}
                selected={readOnly ? 'read' : applying ? 'apply' : 'review'} icon={applying ? 'edit' : 'eye-open'}
                onChange={e => setAutoApply(e.target.value === 'apply')} disabled={loading || readOnly}>
                {readOnly ? <option value="read">Read only</option> : <>
                    <option value="apply">Make changes</option>
                    <option value="review">Review first</option>
                </>}
            </Picker>
            {loading ? <FdoIconButton className={styles.send} variant="danger" label="Stop" icon="stop" onClick={onStop}/> :
                <FdoIconButton className={styles.send} variant="primary" label={refine ? 'Continue Thread' : 'Submit'}
                    title={'Send · ' + shortcut} onClick={onSend} disabled={disabled} icon="arrow-up" iconSize={17}/>}
        </div>
    </footer>;
}
