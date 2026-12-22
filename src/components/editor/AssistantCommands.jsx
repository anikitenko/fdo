import {FdoKeyboardShortcut} from '../common/FdoControls';
import {FdoOptionList, fdoOptionId} from '../common/FdoOptionList';
import {FdoEmptyState} from '../common/FdoSections';
import React, {useId, useLayoutEffect, useRef, useState} from 'react';
import {Icon} from '@blueprintjs/core';
import {sections as knowledge} from './utils/assistantKnowledge';
import {initialTask, taskStatus} from './utils/assistantTasks';
import * as s from './AssistantCommands.module.css';

export function assistantCommands({tasks, current, create, select, attention, needsCount = attention.length, next, shellCommands, openIssues}) {
    const open = (section, page) => () => select(current.id, section, page);
    const settings = page => open('Agent settings', page);
    const commands = [
        ['Create plugin', () => create(true), 'Plugin', 'new scaffold', 'cube'],
        ['Agent autonomy', settings('Autonomy'), 'Settings', 'permissions approval retry global workspace task', 'shield'],
        ['Multi-agent collaboration', settings('Collaboration'), 'Settings', 'reviewer consensus provider fallback solo', 'people'],
        ['Start a new task', () => create(), 'Tasks', 'draft', 'plus'],
        ...(openIssues ? [['Open Issues', openIssues, 'Plugin', 'bugs triage', 'issue']] : []),
        ['Open conversation', open('Conversation'), 'Current task', 'chat messages', 'chat'],
        ...shellCommands.filter(command => command[2] === 'View'),
    ];
    if (needsCount) commands.push(['Next task needing you', next, 'Tasks', 'review approval attention alt j retry', 'notifications']);
    commands.push(
        ['Context inspector', open('Context'), 'Current task', 'privacy request inputs', 'document-code'],
        ['Agent execution', open('Agent execution'), 'Current task', 'progress plan run retry', 'play'],
        ['Review changes', open('Review'), 'Current task', 'proposal diff undo', 'git-pull'],
        ['Verification checks', open('Checks'), 'Current task', 'tests validation build', 'tick-circle'],
        ['Activity', open('Activity'), 'Current task', 'log timeline', 'timeline-events'],
        ['General agent settings', settings('General'), 'Settings', 'model guidance', 'cog'],
    );
    if (!current.plugin) commands.push(['Contract designer', settings('Contracts'), 'Settings', 'verification private evaluation suite', 'lab-test']);
    if (current.plugin) commands.push(['Plugin brief', open('Create plugin'), 'Current task', 'setup files', 'cube']);
    else if (!current.activity.hasHistory && current.id !== initialTask) {
        commands.push(['Skills and files', open('New task'), 'Current task', 'setup references', 'paperclip']);
    }
    commands.push(
        ...Object.entries(knowledge).map(([key, [name, icon]]) =>
            [key === 'inbox' ? 'Knowledge review inbox' : name, open('Memory & Knowledge', key), 'Knowledge', 'memory library', icon]),
        ...tasks.map(task => {
            const [, status, icon] = taskStatus(task.activity);
            return [task.label, () => select(task.id), 'Switch task', status, icon, task.id, status];
        }),
        ...shellCommands.filter(command => command[2] !== 'View'),
    );
    return commands.map(([label, run, group, keywords, icon, id, status]) => ({
        label, run, group, keywords, icon, status, id: group + '/' + (id || label),
    }));
}

const words = text => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
export function filterCommands(commands, query) {
    const terms = words(query);
    return commands.filter(({label, group, keywords}) => {
        const haystack = words([label, group, keywords].join(' ')).join(' ');
        return terms.every(term => haystack.includes(term));
    });
}

export default function AssistantCommands({commands, close, onExecute}) {
    const dialog = useRef(null);
    const input = useRef(null);
    const dismiss = useRef(null);
    const executed = useRef(false);
    const list = useId();
    const [query, setQuery] = useState('');
    const [selected, select] = useState(null);
    const matches = filterCommands(commands, query);
    const index = Math.max(0, matches.findIndex(item => item.id === selected));
    const active = matches[index];
    useLayoutEffect(() => {
        const node = dialog.current;
        const previous = node.ownerDocument.activeElement;
        node.showModal();
        input.current.focus();
        return () => {
            node.close();
            if (!executed.current && previous?.isConnected && previous.ownerDocument === node.ownerDocument) {
                previous.focus({preventScroll: true});
            }
        };
    }, []);
    function run(item) {
        if (!item) return;
        executed.current = true;
        dialog.current.close();
        close();
        item.run();
        onExecute?.(item);
    }
    function keyDown(e) {
        e.stopPropagation();
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        const key = e.key;
        if (key === 'Escape' || ((e.metaKey || e.ctrlKey) && key.toLowerCase() === 'k')) {
            e.preventDefault();
            close();
        } else if (key === 'Tab') {
            e.preventDefault();
            // Both directions cycle through the two tab stops. Options use virtual focus.
            (e.target === input.current ? dismiss : input).current.focus();
        } else if (key === 'Enter' && e.target === input.current) {
            e.preventDefault();
            if (!e.repeat) run(active);
        } else if (e.target === input.current && matches.length && (key === 'ArrowDown' || key === 'ArrowUp')) {
            e.preventDefault();
            select(matches[(index + (key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length].id);
        }
    }
    return <dialog ref={dialog} aria-label="Developer command palette" className={s.palette} onKeyDown={keyDown}
        onCancel={e => {e.preventDefault(); close();}} onMouseDown={e => {if (e.target === dialog.current) close();}}>
        <header><Icon icon="search" size={17}/>
            <input ref={input} aria-label="Find a task or command" placeholder="Search commands, tasks or settings…"
                role="combobox" autoComplete="off" spellCheck={false} aria-autocomplete="list" aria-controls={list}
                aria-expanded="true" aria-activedescendant={active ? fdoOptionId(list, index) : undefined}
                value={query} onChange={e => {setQuery(e.target.value); select(null);}}/>
            <button ref={dismiss} type="button" aria-label="Close commands" onClick={close}>Esc</button>
        </header>
        <FdoOptionList id={list} label="Commands" items={matches} selectedIndex={index} onSelect={run}
            renderOption={item => <>
                <Icon icon={item.icon || 'arrow-right'} size={15} aria-hidden="true"/><strong>{item.label}</strong>
                <span>{item.status ? item.group + ' · ' + item.status : item.group}</span>
            </>}/>
        {!active && <div className={s.empty}><FdoEmptyState variant="search" title="No matching commands"
            description="Try a shorter search or clear the text to see all commands."/></div>}
        <footer>
            {active ? <>
                <span><FdoKeyboardShortcut>↑ ↓</FdoKeyboardShortcut> Navigate</span>
                <span><FdoKeyboardShortcut>↵</FdoKeyboardShortcut> Open</span>
            </> : <span><FdoKeyboardShortcut>Esc</FdoKeyboardShortcut> Close</span>}
            <span role="status">{matches.length} {matches.length === 1 ? 'command' : 'commands'}</span>
        </footer>
    </dialog>;
}
