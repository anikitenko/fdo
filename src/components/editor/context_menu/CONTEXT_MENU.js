import React from 'react';
import {FdoContextMenu} from '../../common/FdoContextMenu';
import {getIconForFile, getIconForFolder} from '../utils/fileIcons';
import virtualFS from '../utils/VirtualFS';
import {isEditableWorkspacePath} from '../utils/workspaceFileOperations';

const getPlatform = () => typeof navigator === 'undefined' ? '' : navigator.platform || '';
const isMacOS = platform => /Mac|iPhone|iPad|iPod/i.test(platform);

const historyActions = [
    {id: 'undo', text: 'Undo', icon: 'undo', shortcut: mac => mac ? '⌘ Z' : 'Ctrl+Z', direct: true},
    {id: 'redo', text: 'Redo', icon: 'redo', shortcut: (mac, windows) => mac ? '⌘ ⇧ Z' : windows ? 'Ctrl+Y' : 'Ctrl+Shift+Z', direct: true},
];
const editActions = [
    {id: 'editor.action.clipboardCutAction', text: 'Cut', icon: 'cut', shortcut: mac => mac ? '⌘ X' : 'Ctrl+X', direct: true},
    {id: 'editor.action.clipboardCopyAction', text: 'Copy', icon: 'copy', shortcut: mac => mac ? '⌘ C' : 'Ctrl+C', direct: true},
    {id: 'editor.action.clipboardPasteAction', text: 'Paste', icon: 'paste', shortcut: mac => mac ? '⌘ V' : 'Ctrl+V', direct: true},
    {id: 'editor.action.selectAll', text: 'Select all', icon: 'selectAll', shortcut: mac => mac ? '⌘ A' : 'Ctrl+A', direct: true},
];
const searchActions = [
    {id: 'actions.find', text: 'Find', icon: 'search', shortcut: mac => mac ? '⌘ F' : 'Ctrl+F', direct: true},
    {id: 'editor.action.startFindReplaceAction', text: 'Find and replace', icon: 'replace', shortcut: mac => mac ? '⌘ ⌥ F' : 'Ctrl+H', direct: true},
];
const codeActions = [
    {id: 'editor.action.formatDocument', text: 'Format document', icon: 'format', shortcut: mac => mac ? '⇧ ⌥ F' : 'Shift+Alt+F'},
    {id: 'editor.action.quickFix', text: 'Quick fix', icon: 'quickFix', shortcut: mac => mac ? '⌘ .' : 'Ctrl+.'},
    {id: 'editor.action.rename', text: 'Rename symbol', icon: 'rename', shortcut: () => 'F2'},
    {id: 'editor.action.revealDefinition', text: 'Go to definition', icon: 'definition', shortcut: () => 'F12'},
    {id: 'editor.action.quickCommand', text: 'Command Palette…', icon: 'commands', shortcut: () => 'F1', direct: true},
];

const runEditorAction = (editor, item) => {
    window.setTimeout(() => {
        editor?.focus?.();
        if (typeof editor?.trigger === 'function') {
            editor.trigger('contextmenu', item.id, null);
            return;
        }
        void item.action?.run?.();
    }, 0);
};

export default function ContextMenu({contextElement, offset, onClose, editor}) {
    if (!contextElement || !offset) return null;
    const editable = isEditableWorkspacePath(contextElement.id);
    const protectedEntry = !editable || contextElement.id === '/package.json';
    const creatable = contextElement.id === '/' || editable;
    const platform = getPlatform();
    const macOS = isMacOS(platform);
    const windows = /Win/i.test(platform);
    const platformShortcut = shortcut => shortcut(macOS, windows);
    const open = data => virtualFS.openFileDialog({node: contextElement, ...data});
    const resolveActions = items => items.flatMap(item => {
        const action = editor?.getAction?.(item.id);
        return action || item.direct
            ? [{...item, action, shortcut: platformShortcut(item.shortcut), disabled: action?.isSupported?.() === false}]
            : [];
    });
    const {id, type} = contextElement;
    const title = id === '/' ? contextElement.label || 'Project' : id.split('/').pop();
    const parent = id.slice(0, id.lastIndexOf('/'));
    const image = type === 'folder' || id === '/' ? getIconForFolder(title) : getIconForFile(title);
    const commands = actions => resolveActions(actions).map(item => ({...item, run: () => runEditorAction(editor, item)}));
    const groups = [
        ...(editor ? [
            {name: 'Code', items: commands(codeActions)},
            {name: 'History', items: commands(historyActions)},
            {name: 'Edit', items: commands(editActions)},
            {name: 'Search', items: commands(searchActions)},
        ] : []),
        {name: 'Project', items: [
            {text: 'New file', icon: 'newFile', shortcut: macOS ? '⌘ N' : 'Ctrl+N', disabled: !creatable, run: () => open({})},
            {text: 'New folder', icon: 'newFolder', shortcut: macOS ? '⌘ ⌥ N' : 'Ctrl+Alt+N', disabled: !creatable, run: () => open({type: 'folder'})},
        ]},
        {name: 'Organize', items: [
            {text: 'Rename…', icon: 'rename', shortcut: 'Shift+F6', disabled: protectedEntry, run: () => open({action: 'rename'})},
            {text: 'Move…', icon: 'move', disabled: protectedEntry, run: () => open({action: 'move'})},
            {text: 'Duplicate…', icon: 'duplicate', disabled: !editable, run: () => open({action: 'duplicate'})},
            {text: 'Copy path', icon: 'copyPath', run: () => navigator.clipboard.writeText(id)},
        ]},
        {name: 'Remove', items: [
            {text: 'Delete…', icon: 'removeFile', danger: true, disabled: protectedEntry, run: () => open({action: 'delete'})},
        ]},
    ];
    return <FdoContextMenu label={'Actions for ' + id} title={title} detail={parent} scheme="dark"
        icon={<img src={'static://assets/icons/files/' + image} width={20} height={20} alt=""/>}
        offset={offset} groups={groups} onClose={onClose}/>;
}
