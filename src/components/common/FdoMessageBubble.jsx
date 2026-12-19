import {FdoDisclosure} from './FdoDisclosure';
import React from 'react';
import {Icon} from '@blueprintjs/core';
import * as styles from './FdoMessageBubble.module.css';

// Callers own content rendering (including Markdown and attachments) and actions.
// The bubble only needs the speaker, optional labels and the host's color scheme.
export function FdoMessageBubble({speaker, label, detail, compact = false, children, footer, as: Element = 'div'}) {
    return <Element className={styles.bubble} data-speaker={speaker} data-compact={compact}>
        {label && <span className={styles.header}>
            <Icon icon={speaker === 'assistant' ? 'chat' : 'person'} size={12} aria-hidden="true"/>
            <strong>{label}</strong>
            {detail && <span className={styles.detail}>{detail}</span>}
        </span>}
        {typeof children === 'string' ? <span className={styles.text} dir="auto">{children}</span> : children}
        {footer && <div className={styles.footer}>{footer}</div>}
    </Element>;
}

// Only submitted answers are disclosures. Pending and cancelled turns are
// readable without adding a non-functional control to the tab order.
export function FdoQuestionAnswer({question, answer, pending = false}) {
    if (answer == null) {
        return <div className={styles.exchange}>
            <FdoMessageBubble speaker="assistant" label="Question" compact
                detail={pending ? <span className={styles.pending}>Action required</span> : 'Unanswered'}>
                {question}
            </FdoMessageBubble>
        </div>;
    }

    return <FdoDisclosure className={styles.exchange} variant="message" summary={
        <FdoMessageBubble as="span" speaker="assistant" label="Question" compact detail={<>
            <span className={styles.show}>View answer</span>
            <span className={styles.hide}>Hide answer</span>
            <Icon icon="chevron-down" size={13} aria-hidden="true"/>
        </>}>{question}</FdoMessageBubble>
    }>
        <FdoMessageBubble speaker="user" label="Your answer" compact>{answer}</FdoMessageBubble>
    </FdoDisclosure>;
}
