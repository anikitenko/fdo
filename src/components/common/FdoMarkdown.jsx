import React from 'react';
import Markdown from 'markdown-to-jsx';
import {FdoCodeBlock} from './FdoCodeBlock';
import * as styles from './FdoMarkdown.module.css';

function FencedCode({children}) {
    const child = React.Children.toArray(children)[0];
    if (child?.type !== 'code') return <pre className={styles.block}>{children}</pre>;
    const language = child.props.className?.match(/\blang(?:uage)?-([\w+-]+)/)?.[1];
    return <FdoCodeBlock language={language} code={child.props.children}/>;
}

const options = {disableParsingRawHTML: true, overrides: {pre: FencedCode}};

export const FdoMarkdown = React.memo(function FdoMarkdown({content, streaming = false}) {
    // Do not parse incomplete fences, links or HTML fragments as they arrive.
    return streaming ? <pre className={styles.stream}>{content}</pre> :
        <div className={styles.markdown}><Markdown options={options}>{content}</Markdown></div>;
});
