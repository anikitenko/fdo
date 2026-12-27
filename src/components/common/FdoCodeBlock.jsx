import React, {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {FdoButton} from './FdoControls';
import hljs from '../../assets/js/hljs/highlight.min';
import * as styles from './FdoMarkdown.module.css';

export function FdoCodeBlock({code, language, command = false, ...props}) {
    const target = useRef(null);
    const [feedback, setFeedback] = useState('');
    const sequence = useRef(0);
    useEffect(() => {
        setFeedback('');
        return () => {sequence.current += 1;};
    }, [code]);
    useEffect(() => {
        if (!feedback) return;
        const timer = setTimeout(() => setFeedback(''), 3000);
        return () => clearTimeout(timer);
    }, [feedback]);
    async function copy() {
        const request = ++sequence.current;
        try {
            const clipboard = target.current.ownerDocument.defaultView?.navigator.clipboard;
            await clipboard.writeText(code);
            if (sequence.current === request) setFeedback('Copied');
        } catch {
            if (sequence.current === request) setFeedback('Copy failed. Select the code to copy it manually.');
        }
    }
    useLayoutEffect(() => {
        const element = target.current;
        // Only highlight declared, supported languages. Reset highlighter-owned
        // markup before reusing a block for another message or language.
        element.textContent = code;
        element.className = '';
        element.removeAttribute('data-highlighted');
        if (language && hljs?.getLanguage?.(language)) {
            element.className = 'language-' + language;
            hljs.highlightElement(element);
        }
    }, [code, language, command]);
    if (command) return <FdoButton className={styles.command} onClick={copy} aria-label={`Copy command ${code}`}>
        <code ref={target}/>
        <span role="status">{feedback || 'Copy'}</span>
    </FdoButton>;
    return <div className={styles.code}>
        <div className={styles.toolbar}>
            <span>{language || 'Code'}</span>
            <span role="status">{feedback}</span>
            <FdoButton onClick={copy} aria-label="Copy code">Copy</FdoButton>
        </div>
        <pre {...props} className={styles.block}><code ref={target}/></pre>
    </div>;
}
