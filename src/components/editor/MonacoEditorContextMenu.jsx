import React, {useEffect, useState} from 'react';
import virtualFS from './utils/VirtualFS';
import ContextMenu from './context_menu/CONTEXT_MENU';

export default function MonacoEditorContextMenu({editor}) {
    const [context, setContext] = useState(null);

    useEffect(() => {
        const show = mouseEvent => {
            const event = mouseEvent?.event?.browserEvent ?? mouseEvent;
            event?.preventDefault?.();
            event?.stopPropagation?.();
            const modelPath = editor?.getModel?.()?.uri?.path;
            const contextElement = virtualFS.getTreeObjectItemById(modelPath) ||
                virtualFS.getTreeObjectItemById(virtualFS.tabs.getActiveTabId()) ||
                virtualFS.getTreeObjectItemById('/');
            const left = event?.clientX ?? mouseEvent?.event?.posx;
            const top = event?.clientY ?? mouseEvent?.event?.posy;
            if (Number.isFinite(left) && Number.isFinite(top)) {
                setContext({contextElement, offset: {left, top}});
            }
        };
        const node = editor?.getDomNode?.();
        const keyboard = event => {
            if (!(event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) return;
            event.preventDefault();
            event.stopPropagation();
            const box = node.getBoundingClientRect();
            const position = editor.getPosition?.();
            const cursor = position && editor.getScrolledVisiblePosition?.(position);
            show({clientX: box.left + (cursor?.left ?? 12), clientY: box.top + (cursor?.top ?? 0) + (cursor?.height ?? 20)});
        };
        node?.addEventListener('keydown', keyboard, true);
        const subscription = editor?.onContextMenu?.(show);
        if (!subscription) node?.addEventListener('contextmenu', show);
        return () => {
            subscription?.dispose?.();
            if (!subscription) node?.removeEventListener('contextmenu', show);
            node?.removeEventListener('keydown', keyboard, true);
        };
    }, [editor]);

    if (!context) return null;
    return <ContextMenu
        contextElement={context.contextElement}
        offset={context.offset}
        editor={editor}
        onClose={() => setContext(null)}
    />;
}
