import {AssistantDetached} from './AssistantInput';
import {FdoNotification} from '../common/FdoFeedback';
import {FdoButton, FdoKeyboardShortcut} from '../common/FdoControls';
import React, {useCallback, useEffect, useLayoutEffect, useRef, useState} from 'react';
import * as design from './AssistantDesign.module.css';
import {createPortal} from 'react-dom';
import {Classes, Icon, PortalProvider} from '@blueprintjs/core';
import {AssistantMark} from './AssistantConversation';
import {useAiCodingTheme} from './useAiCodingTheme';
import {captureAssistantScroll} from './utils/assistantScroll';
import * as styles from './AiAssistantWindow.module.css';

function WindowAction({icon, label, description = label, onClick}) {
    return <FdoButton variant="quiet" className={styles.windowAction} onClick={onClick}
        title={description} aria-label={description}>
        <Icon icon={icon} size={14} aria-hidden="true"/><span>{label}</span>
    </FdoButton>;
}

function Appearance({preference, choose}) {
    const icon = {system: 'desktop', light: 'flash', dark: 'moon'}[preference];
    return <label className={styles.appearance}>
        <Icon icon={icon} size={13}/>
        <select aria-label="AI Coding Assistant appearance" value={preference} onChange={event => choose(event.target.value)}>
            <option value="system">System</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
        </select>
    </label>;
}

// The portal target never changes. Moving this host between documents keeps
// the assistant mounted, including its draft, IPC listeners and active request.
export default function AiAssistantWindow({visible, pluginName, focusRequest = 0, onReturnToTab, children, windowActions, onAppearanceChange}) {
    const [monitor, setMonitor] = useState(null);
    const commandRef = useRef(null);
    const brand = <div className={styles.brand}><AssistantMark/><strong>FDO</strong><span>/</span><strong>AI Coding Assistant</strong></div>;
    const commands = <FdoButton className={styles.commands} title="Assistant commands" aria-label="Assistant commands"
        onClick={() => commandRef.current?.()}><Icon icon="search" size={13}/><span>Commands</span>
        <FdoKeyboardShortcut>{navigator.platform.includes('Mac') ? '⌘' : 'Ctrl+'}K</FdoKeyboardShortcut></FdoButton>;
    const [host] = useState(() => document.createElement('div'));
    const [overlays] = useState(() => document.createElement('div'));
    const {preference, choose, theme} = useAiCodingTheme();
    // The tab's status popover lives in the IDE even when the assistant is detached.
    useLayoutEffect(() => {onAppearanceChange?.(theme);}, [theme, onAppearanceChange]);
    const appearance = <Appearance preference={preference} choose={choose}/>;
    const themeClass = design.theme + (theme === 'dark' ? ' ' + Classes.DARK : '');
    const dock = useRef(null);
    const popup = useRef(null);
    const restoreScroll = useRef(null);
    const lastControl = useRef(null);
    const rememberControl = event => {
        if (!event.target.closest('[data-assistant-toolbar]')) lastControl.current = event.target;
    };
    const captureHandoff = () => {
        const scroll = captureAssistantScroll(host);
        const previous = lastControl.current;
        const field = previous?.dataset.assistantInput;
        return () => {
            scroll();
            const target = host.contains(previous) ? previous :
                field && host.querySelector(`[data-assistant-input="${field}"]`);
            if (!target || target.disabled || target.closest('[hidden], [inert]')) return;
            const doc = host.ownerDocument;
            if (doc.activeElement === doc.body || !host.contains(doc.activeElement)) {
                target.focus({preventScroll: true});
            }
        };
    };
    const [detached, setDetached] = useState(false);
    const [expanded, setExpanded] = useState(false);
    const expandLabel = expanded ? 'Show code' : 'Expand';
    const [eventDocument, setEventDocument] = useState(document);
    const [error, setError] = useState('');
    const cleanupPopup = useRef(() => {});
    const mounted = useRef(true);
    useLayoutEffect(() => {
        eventDocument.body.appendChild(overlays);
        return () => overlays.remove();
    }, [eventDocument, overlays]);
    useLayoutEffect(() => {
        // Keep overlays outside the scrolling panel and out of the IDE's bp6-dark subtree.
        overlays.className = `${themeClass}`;
        overlays.dataset.bpColorScheme = theme;
        host.className = `${styles.host} ${themeClass}`;
        host.dataset.bpColorScheme = theme;
        if (eventDocument !== document) {
            eventDocument.title = ['AI Coding Assistant', pluginName, 'FDO'].filter(Boolean).join(' · ');
            eventDocument.body.classList.toggle(Classes.DARK, theme === 'dark');
            eventDocument.body.style.colorScheme = theme;
        }
    }, [eventDocument, host, overlays, theme, themeClass, pluginName]);

    useLayoutEffect(() => {
        // Restore after the receiving layout is visible. A native close while
        // another editor tab is selected leaves the dock hidden until return.
        if (detached || visible) {
            restoreScroll.current?.();
            restoreScroll.current = null;
        }
    }, [detached, visible]);

    const redock = () => {
        const child = popup.current;
        if (!child) return;
        popup.current = null;
        if (mounted.current) restoreScroll.current = captureHandoff();
        cleanupPopup.current();
        dock.current?.appendChild(host);
        if (mounted.current) {setDetached(false); setEventDocument(document);}
        if (child && !child.closed) child.close();
    };
    const showIde = async () => {
        try {
            const result = await window.electron.system.focusEditorWindow();
            if (!result?.success) setError(result?.error || 'Unable to focus the IDE window.');
        } catch (failure) {setError(failure.message || 'Unable to focus the IDE window.');}
    };
    const returnToTab = () => {redock(); onReturnToTab?.(); void showIde();};
    const showAssistant = useCallback(async () => {
        const child = popup.current;
        if (!child || child.closed) return;
        try {
            const focus = window.electron?.system?.focusAssistantWindow;
            if (typeof focus === 'function') {
                const result = await focus();
                if (!result?.success) {
                    if (mounted.current && popup.current === child) setError(result?.error || 'Unable to focus the detached assistant window.');
                    return;
                }
            } else {
                child.focus();
            }
            if (mounted.current && popup.current === child) setError('');
        } catch (failure) {
            if (mounted.current && popup.current === child) setError(failure.message || 'Unable to focus the detached assistant window.');
        }
    }, []);
    useLayoutEffect(() => {dock.current?.appendChild(host);}, [host]);
    useEffect(() => {mounted.current = true; return () => {mounted.current = false; redock();};}, []);
    useEffect(() => {if (focusRequest) void showAssistant();}, [focusRequest, showAssistant]);

    const open = () => {
        if (popup.current && !popup.current.closed) {void showAssistant(); return;}
        if (popup.current) redock();
        let child;
        try {
            child = window.open('about:blank', 'fdo-ai-assistant', 'popup=yes,width=1020,height=780');
            if (!child) {
                setError('The assistant window could not open. You can continue using the editor tab.');
                return;
            }
            const target = child.document;
            target.title = 'AI Coding Assistant · FDO';
            const base = target.createElement('base'); base.href = document.baseURI; target.head.appendChild(base);
            target.body.className = styles.popupBody;
            const synchronizeStyles = () => {
                target.head.querySelectorAll('[data-fdo-assistant-style]').forEach(node => node.remove());
                document.head.querySelectorAll('style, link[rel="stylesheet"]').forEach(node => {
                    const copy = node.cloneNode(true);
                    copy.setAttribute('data-fdo-assistant-style', '');
                    if (node.tagName === 'LINK') copy.href = node.href;
                    target.head.appendChild(copy);
                });
            };
            synchronizeStyles();
            const observer = new MutationObserver(synchronizeStyles);
            observer.observe(document.head, {childList: true, subtree: true, characterData: true, attributes: true});
            const onClose = () => redock();
            child.addEventListener('beforeunload', onClose);
            // Native window closure may not emit beforeunload when the OS shuts
            // it down. Check only window lifecycle, never request progress.
            const timer = setInterval(() => {if (child.closed) redock();}, 500);
            cleanupPopup.current = () => {
                observer.disconnect(); clearInterval(timer);
                child.removeEventListener('beforeunload', onClose);
                cleanupPopup.current = () => {};
            };
            popup.current = child;
            restoreScroll.current = captureHandoff();
            target.body.appendChild(host);
            setEventDocument(target); setDetached(true); setError('');
            child.focus();
        } catch (failure) {
            if (popup.current === child) redock();
            else if (child && !child.closed) child.close();
            setError(failure.message || 'Unable to open the assistant window.');
        }
    };
    // Open within the actual tab gesture, so Electron can authorize one popup.
    React.useImperativeHandle(windowActions, () => ({open, dock: redock}));
    return <>
        <div className={`${styles.controls} ${themeClass}`} data-bp-color-scheme={theme}
             data-assistant-layout={visible ? (detached ? 'monitor' : expanded ? 'expanded' : 'split') : undefined}
             style={{display: visible ? 'flex' : 'none'}}>
            {detached && <><strong className={styles.monitorTitle}><AssistantMark size={19}/>Task monitor</strong>
                <WindowAction icon="minimize" description="Return the assistant to the editor" label="Dock" onClick={returnToTab}/></>}
            {!detached && <>{brand}{commands}{appearance}</>}
            {!detached && <WindowAction icon={expanded ? 'code' : 'double-chevron-up'}
                label={expandLabel} onClick={() => setExpanded(!expanded)}/>}
            <WindowAction icon={detached ? 'application' : 'maximize'}
                label={detached ? 'Show assistant window' : 'Open assistant window'} onClick={open}/>
        </div>
        {error && visible && <FdoNotification intent="warning">{error}</FdoNotification>}
        {detached && visible && <div ref={setMonitor} className={`${themeClass} ${styles.monitor}`} data-bp-color-scheme={theme}/>}
        <div ref={dock} style={{display: visible && !detached ? 'flex' : 'none'}} className={styles.dock} aria-hidden={!visible || detached}/>
        {createPortal(<AssistantDetached.Provider value={detached}>
            <PortalProvider portalContainer={overlays}>
                <div className={styles.content} onFocusCapture={rememberControl}>
                    {detached && <header className={styles.windowToolbar} data-assistant-toolbar="">
                        {brand}
                        {pluginName && <span className={styles.plugin} title={pluginName}>{pluginName}</span>}
                        {commands}{appearance}
                        <WindowAction icon="code" label="Show IDE" onClick={showIde}/>
                        <WindowAction icon="minimize" label="Return to editor" onClick={returnToTab}/>
                    </header>}
                    {detached && error && <FdoNotification intent="warning">{error}</FdoNotification>}
                    {children({eventDocument, commandRef, monitor, showAssistant, shellCommands: [
                        ...(detached ? [['Return to editor', returnToTab, 'View', 'dock window', 'minimize'],
                            ['Show IDE', showIde, 'View', 'focus editor', 'code']] :
                            [['Open assistant window', open, 'View', 'detach pop out', 'maximize'],
                                [expandLabel, () => setExpanded(!expanded), 'View', 'split editor', 'drawer-left']]),
                        ...['Light', 'Dark', 'System'].filter(name => name.toLowerCase() !== preference)
                            .map(name => ['Switch to ' + name, () => choose(name.toLowerCase()), 'Appearance', 'theme', 'contrast']),
                    ]})}
                </div>
            </PortalProvider>
        </AssistantDetached.Provider>, host)}
    </>;
}
