import React, {useId, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {Icon} from '@blueprintjs/core';
import {FdoOptionList, fdoOptionId} from '../common/FdoOptionList';
import {AssistantInput} from './AssistantInput';
import {isPluginIssueRelativePath} from './utils/pluginIssuesWorkspace';

function relativePaths(files) {
    const paths = files.map(file => (typeof file === 'string' ? file : file?.path)?.replace(/^\//, ''));
    return [...new Set(paths.filter(path => isPluginIssueRelativePath(path) &&
        !/[\r\n]/.test(path) && !/(^|\/)(node_modules|dist|\.git)\//.test(path)))].sort();
}

// FdoField supplies the input id, validation and help. Accepting a suggestion
// only edits the line at the caret. Arbitrary relative paths remain valid.
export default function WorkspacePathInput({files = [], value = '', onChange, multiline, disabled, ...input}) {
    const id = useId();
    const paths = useMemo(() => relativePaths(files), [files]);
    const [line, setLine] = useState(null);
    const [index, setIndex] = useState(0);
    const restore = useRef(null);
    useLayoutEffect(() => {
        if (!restore.current) return;
        const {node, caret} = restore.current;
        restore.current = null;
        node.setSelectionRange(caret, caret);
    }, [value]);

    const suggest = node => {
        const {value: text, selectionStart: caret, selectionEnd} = node;
        const start = text.slice(0, caret).lastIndexOf('\n') + 1;
        const end = text.indexOf('\n', caret);
        const stop = end < 0 ? text.length : end;
        const query = text.slice(start, stop).trim().toLowerCase();
        setIndex(0);
        setLine(query && caret === selectionEnd ? {node, text, start, stop, query} : null);
    };
    const matches = useMemo(() => {
        if (!line || disabled || line.text !== value || paths.includes(value.slice(line.start, line.stop).trim())) return [];
        const taken = new Set(value.split('\n').map(path => path.trim()));
        const prefix = [], other = [];
        for (const path of paths) {
            const normalized = path.toLowerCase();
            if (taken.has(path) || !normalized.includes(line.query)) continue;
            (normalized.split('/').pop().startsWith(line.query) ? prefix : other).push(path);
        }
        return [...prefix, ...other];
    }, [paths, line, value, disabled]);
    const open = matches.length > 0;
    const active = index < matches.length ? index : 0;
    const commit = path => {
        restore.current = {node: line.node, caret: line.start + path.length};
        onChange(value.slice(0, line.start) + path + value.slice(line.stop));
        setLine(null);
    };
    const keyDown = event => {
        if (!open || event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) {
            setLine(null);
            return;
        }
        if (!['Escape', 'ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) {
            if (['Home', 'End', 'ArrowLeft', 'ArrowRight'].includes(event.key)) setLine(null);
            return;
        }
        event.preventDefault();
        event.stopPropagation();
        if (event.key === 'Escape') setLine(null);
        else if (event.key === 'Enter') commit(matches[active]);
        else setIndex((active + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length);
    };
    return <>
        <AssistantInput {...input} as={multiline ? 'textarea' : 'input'} rows={multiline ? 2 : undefined}
            value={value} autoComplete="off" spellCheck={false} disabled={disabled}
            aria-autocomplete="list" aria-haspopup="listbox" aria-controls={open ? id : undefined}
            aria-activedescendant={open ? fdoOptionId(id, active) : undefined}
            onChange={event => {
                onChange(event.target.value);
                if (!event.nativeEvent.isComposing) suggest(event.target);
            }}
            onCompositionStart={() => setLine(null)} onCompositionEnd={event => suggest(event.target)}
            onClick={event => suggest(event.target)} onBlur={() => setLine(null)} onKeyDown={keyDown}/>
        {open && <FdoOptionList compact id={id} label="Workspace files" items={matches} selectedIndex={active}
            getKey={path => path} getLabel={path => path} onSelect={commit}
            renderOption={path => <><Icon icon="document" size={14} aria-hidden="true"/><span>{path}</span></>}/>}
    </>;
}
