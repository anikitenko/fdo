import {FdoEmptyState} from '../common/FdoSections';
import React, {useEffect, useRef, useState} from 'react';
import {FdoButton, FdoSegmentedControl} from '../common/FdoControls';
import {FdoField} from '../common/FdoField';
import {FdoActionBar} from '../common/FdoActionBar';
import {DraftRouting} from './DraftRouting';
import {Icon} from '@blueprintjs/core';
import {FdoOptionList} from '../common/FdoOptionList';
import {FdoIconButton} from '../common/FdoIconButton';
import {getWorkspaceMentionItems} from './utils/aiCodingAgentMentions';
import {getCodexSkillMentionItems} from './utils/aiCodingSkillMentions';
import {maskPromptSecrets} from '../../utils/ai/gateway/promptSecrets';
import {MAX_IMAGE_BYTES, MAX_REFERENCE_BYTES, validateReferences} from '../../utils/ai/gateway/messageContext';
import {rasterImagePreview} from './utils/rasterImagePreview';
import * as styles from './PromptContext.module.css';

const icons = {skill: 'learning', selection: 'selection', file: 'document-code', attachment: 'paperclip', image: 'media'};
const labels = {skill: 'Skill', selection: 'Selection', file: 'File', attachment: 'Attachment', image: 'Image'};
const groups = ['All', 'Skills', 'Workspace', 'Attachments'];
const nameOf = item => item.type === 'file' ? item.name.split('/').pop() : item.name;
const imageTypes = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp'];
export const imageAccept = imageTypes.join(',');

export const documentAccept = '.docx,.odt,.pdf,.mp3,.wav,.ogg,.m4a,.flac,.mp4,.webm,.mov';
const videoFile = name => /\.(mp4|webm|mov)$/i.test(name);
const audioFile = name => /\.(mp3|wav|ogg|m4a|flac)$/i.test(name);
const transcriptFor = (file, files) => files.find(item =>
    /\.(txt|vtt|srt)$/i.test(item.name) && item.name.replace(/\.[^.]+$/, '') === file.name.replace(/\.[^.]+$/, ''));
export const importChoice = files => files.find(file => /\.pdf$/i.test(file.name) ||
    (videoFile(file.name) && !transcriptFor(file, files)));

export function LocalImport({files, vision, cancel, confirm}) {
    const body = useRef(null);
    useEffect(() => {body.current?.focus();}, []);
    const file = importChoice(files);
    const video = videoFile(file.name);
    const [mode, setMode] = useState(video ? 'frame' : 'text');
    const [value, setValue] = useState(video ? '0' : '1');
    const numeric = Number(value);
    const valid = mode === 'text' || (value.trim() && Number.isFinite(numeric) &&
        (video ? numeric >= 0 : Number.isSafeInteger(numeric) && numeric >= 1));
    return <section className={styles.popup} aria-label="Prepare attachment" data-context-controls=""
        onKeyDown={event => {if (event.key === 'Escape') {event.preventDefault(); cancel();}}}>
        <div className={styles.importBody} tabIndex={-1} ref={body}>
            <strong>{file.name}</strong>
            {files.length > 1 && <span>Additional documents will be imported as text.</span>}
            {!video && vision && <FdoSegmentedControl label="PDF format" items={['Extract text', 'Page image']}
                value={mode === 'text' ? 'Extract text' : 'Page image'}
                onChange={item => setMode(item === 'Page image' ? 'page' : 'text')}/>}
            {mode !== 'text' && vision && <FdoField label={video ? 'Time in seconds' : 'Page number'}>
                <input type="number" min={video ? 0 : 1} step={video ? 'any' : 1} value={value} onChange={e => setValue(e.target.value)}/>
            </FdoField>}
            <span>{!vision && video ? 'Choose an image-capable assistant or attach a transcript.' :
                mode === 'text' ? 'Extract page text locally. For scans or layout, choose a page image with a vision model.' :
                'Only the selected still will be attached. Review it in the request preview.'}</span>
            <FdoActionBar label="Prepare locally" primary={<FdoButton primary disabled={!valid || (video && !vision)}
                onClick={() => confirm({file, mode, value:numeric})}>Add to draft</FdoButton>}>
                <FdoButton onClick={cancel}>Cancel</FdoButton>
            </FdoActionBar>
        </div>
    </section>;
}

export async function readAttachments(files, current, hasImage, unsupported, choice) {
    const entries = [...current];
    let image;
    for (const file of files) {
        if (audioFile(file.name) || videoFile(file.name) && transcriptFor(file, files)) {
            if (!transcriptFor(file, files)) throw new Error('Attach a matching .vtt, .srt or .txt transcript for ' + file.name + '. Audio stays on this device.');
            // The sidecar goes through the normal UTF-8 and secret filtering path.
            continue;
        }
        if (/\.(pdf|docx|odt)$/i.test(file.name) || videoFile(file.name)) {
            const selected = choice?.file === file;
            const video = videoFile(file.name);
            if (video && !selected) throw new Error('Choose one video frame per message.');
            if ((video || selected && choice.mode === 'page') && (unsupported || image || hasImage)) {
                throw new Error('Choose an image-capable assistant and remove any existing image.');
            }
            const {importDocument, videoFrame} = await import('./utils/localDocuments');
            const result = video ? await videoFrame(file, choice.value)
                : await importDocument(file, selected && choice.mode === 'page' ? choice.value : undefined);
            if (result.preview) image = result;
            else if (result.type === 'attachment') {
                entries.push(result);
                validateReferences(entries);
            } else throw new Error('Cannot prepare the selected attachment.');
        } else if (imageTypes.includes(file.type)) {
            if (unsupported) throw new Error('This assistant accepts text only. Choose a text file or an image-capable assistant.');
            if (hasImage || image) throw new Error('One image per message. Remove the current image before adding another.');
            if (file.size > MAX_IMAGE_BYTES) throw new Error('Choose an image under 5 MB.');
            const preview = await rasterImagePreview(file);
            image = {name: file.name, preview};
        } else {
            if (file.size > MAX_REFERENCE_BYTES) throw new Error('Choose a text file under 256 KB.');
            let content;
            try { content = new TextDecoder('utf-8', {fatal: true}).decode(await file.arrayBuffer()); }
            catch { throw new Error('Could not read ' + file.name + '. Choose a UTF-8 text file.'); }
            if (!content.trim()) throw new Error(file.name + ' is empty.');
            entries.push({type: 'attachment', name: file.name, content});
            validateReferences(entries);
        }
    }
    if (image && (!image.preview.startsWith('data:image/png;base64,') || image.preview.length > MAX_IMAGE_BYTES * 4 / 3 + 24)) {
        throw new Error('Choose a smaller page or screenshot under 5 MB.');
    }
    return {entries, image};
}

export function contextOptions({query, group, files, path, selection, skills, assistant, entries, unsupported, hasImage}) {
    const used = (type, name) => entries.some(item => item.type === type && item.name === name);
    const matches = value => value.toLowerCase().includes(query.toLowerCase());
    const assigned = getCodexSkillMentionItems(skills, assistant, '', Infinity)
        .filter(item => matches(item.title + ' ' + item.subtitle + ' skill') && !used('skill', item.title.slice(1)))
        .map(item => ({...item, reference: {type: 'skill', name: item.title.slice(1), content: ''}}));
    const workspace = getWorkspaceMentionItems(files, query, path, Infinity)
        .filter(item => item.type === 'file' && !used('file', '/' + item.path))
        .map(item => ({...item, subtitle: '/' + item.path === path ? 'Current file' : item.path.includes('/') ? item.path : 'Workspace root', reference: {type: 'file', name: '/' + item.path}}));
    const current = workspace.findIndex(item => '/' + item.path === path);
    if (current > 0) workspace.unshift(...workspace.splice(current, 1));
    if (selection && matches('current selection ' + selection.name) && !used('selection', selection.name)) {
        workspace.unshift({token: 'selection', type: 'selection', title: 'Current selection', subtitle: selection.name, reference: selection});
    }
    const upload = {type: 'attachment', token: 'upload', title: 'Choose from device…',
        subtitle: unsupported ? 'Text, documents and transcripts · Text only' :
            hasImage ? 'Text and documents · One image already added' : 'Text, documents, screenshots or a video frame'};
    const attachments = matches('attachments file upload image screenshot text pdf docx odt document video audio transcript captions choose from device') ? [upload] : [];
    if (group === 'Skills') return assigned;
    if (group === 'Attachments') return attachments;
    if (group === 'Workspace') return workspace;
    return [...assigned.slice(0, 1), ...workspace.slice(0, 2), ...attachments, ...assigned.slice(1), ...workspace.slice(2)];
}

export function ReferenceChips({entries, image, remove, disabled}) {
    if (!entries.length && !image) return null;
    return <div className={styles.chips} aria-label="Message references" role="group">
        {[...entries, ...(image ? [image] : [])].map(item =>
            <span className={styles.chip} data-kind={item.type} key={item.type + ':' + item.name}>
                {item.type === 'image' ? <button type="button" className={styles.thumb} onClick={image.open}
                    aria-label={'Open reference image: ' + item.name}><img alt="" src={image.preview}/></button> :
                    <Icon icon={icons[item.type]} size={13} aria-hidden="true"/>}
                <span title={item.name}>{item.type === 'skill' && '$'}{nameOf(item)}</span>
                <FdoIconButton icon="cross" iconSize={12} label={'Remove ' + item.name} disabled={disabled}
                    onClick={() => remove(item)}/>
            </span>)}
    </div>;
}

export function PromptContext({id, menu, onGroup, choose, close, onPointerDown, preview, entries, image, assistant, prompt, unsupported, routing}) {
    const skillsOnly = menu?.kind === 'skill';
    const empty = menu?.query ? 'No matches. Try another name.' : menu?.group === 'Skills'
        ? 'No more assigned skills. Manage skills in Agent settings.' : 'No more items to add.';
    return <section data-context-controls="" className={styles.popup} data-preview={preview} aria-label={preview ? 'Request preview' : 'Add context'}
        onMouseDown={onPointerDown} onKeyDown={event => {if (event.key === 'Escape') {event.preventDefault(); close();}}}>
        <div className={styles.heading}>
            <Icon icon={preview ? 'eye-open' : 'at'} size={16} aria-hidden="true"/>
            <strong>{preview ? 'Request preview' : 'Add context'}</strong>
            <span>This message only</span>
            <FdoIconButton icon="cross" label={preview ? 'Back to draft' : 'Close context picker'} onClick={close}/>
        </div>
        {preview ? <div className={styles.preview} tabIndex={0} aria-label="Preview contents">
            <strong>{assistant?.name} · {assistant?.model}</strong>
            {assistant && routing && <DraftRouting {...routing} prompt={prompt} entries={entries} image={image}/>}
            <pre>{maskPromptSecrets(prompt.trim()) || 'Empty prompt'}</pre>
            {entries.map(item => <div className={styles.previewItem} key={item.type + ':' + item.name}>
                <strong>{labels[item.type]} · {item.type === 'skill' && '$'}{item.name}</strong>
                {item.content && <pre>{maskPromptSecrets(item.content)}</pre>}
            </div>)}
            {image && <div><strong>Image · {image.name}</strong><img alt={image.name} src={image.preview}/></div>}
            <p>Draft and explicit references only. The Context inspector shows automatic workspace context and routing.</p>
        </div> : <>
            {!skillsOnly && <div className={styles.groups} role="group" aria-label="Context types">
                {groups.map(group => <button type="button" key={group} aria-pressed={menu.group === group}
                    onClick={() => onGroup(group)}>{group}</button>)}
            </div>}
            {menu.group === 'Attachments' && unsupported && routing && <div className={styles.switchModel}>
                <FdoButton onClick={routing.review}>Review compatible models</FdoButton></div>}
            {menu.suggestions.length ? <FdoOptionList id={id} className={styles.options}
                label={skillsOnly ? 'Codex skill suggestions' : menu.group === 'All' && menu.suggestions.every(item => item.type === 'file')
                    ? 'Workspace file suggestions' : 'Message context suggestions'}
                items={menu.suggestions} selectedIndex={menu.selectedIndex} getKey={item => item.token}
                getLabel={item => item.path || item.title} onSelect={choose}
                renderOption={(item, index) => <>
                    <span className={styles.symbol} data-kind={item.type}><Icon icon={icons[item.type]} size={16}/></span>
                    <span className={styles.copy}><strong>{item.title}</strong><small title={item.subtitle}>{item.subtitle}</small></span>
                    <span className={styles.kind}>{labels[item.type]}</span>
                    {!skillsOnly && menu.selectedIndex === index && <Icon icon="key-enter" size={13} aria-hidden="true"/>}
                </>}/> : <div role="status" className={styles.empty}>
                    <FdoEmptyState variant={menu.query ? 'search' : 'select'} title={empty} heading="strong"/>
                </div>}
            <div className={styles.hints} id={id + '-hint'}>{skillsOnly ? 'Tab to insert · Esc to dismiss. Variables stay literal.' :
                menu.group === 'Attachments' ? 'Text, PDF, DOCX, ODT or transcripts · 256 KB extracted' + (unsupported ? '' : ' · One image up to 5 MB')
                    : '↑ ↓ Navigate · Enter to add · Esc to close'}</div>
        </>}
    </section>;
}
