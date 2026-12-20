import React, {useEffect, useState} from 'react';
import {Icon} from '@blueprintjs/core';
import {FdoButton} from '../common/FdoControls';
import {FdoActionBar} from '../common/FdoActionBar';
import {FdoDisclosure} from '../common/FdoDisclosure';
import {formatElapsedDuration} from '../../utils/presentation/formatElapsedDuration';
import * as styles from './ProviderRecovery.module.css';

const titles = {
    rate: 'Provider rate limit reached',
    stream: 'The reply was interrupted',
    unavailable: 'Provider temporarily unavailable',
};

export function ReplyModels({models}) {
    if (!models?.length) return null;
    return <div className={styles.models} aria-label="Response models">
        {models.map(model => <span key={model}><Icon icon="cube" size={12} aria-hidden="true"/>{model}</span>)}
    </div>;
}

export function InterruptedReply({text}) {
    if (!text) return null;
    return <FdoDisclosure variant="compact" summary="Interrupted reply · Reference only">
        <p>This incomplete reply stays out of changes and future prompts.</p>
        <pre className={styles.evidence}>{text}</pre>
    </FdoDisclosure>;
}

// The composer and recovery card share a deadline, including after docking.
// Round up to the next displayed minute for long waits and switch to
// seconds for the final minute. Avoid ticking the whole panel every second.
export function useProviderRetryWait(until) {
    const [tick, refresh] = useState(0);
    const remaining = Math.max(0, (until || 0) - Date.now());
    const step = remaining > 60000 ? 60000 : 1000;
    const rounded = Math.ceil(remaining / step) * step;
    useEffect(() => {
        if (!rounded) return;
        const next = until - (rounded - step);
        const timer = setTimeout(() => refresh(value => value + 1), Math.max(0, next - Date.now()));
        return () => clearTimeout(timer);
    }, [until, rounded, step, tick]);
    return rounded ? formatElapsedDuration(rounded, {compact: true}) : '';
}

export function ProviderRecovery({failure, details, attached, onEdit, onChange, onRetry, canRetry, wait, onModels, visionFailure}) {
    return <section className={styles.card} aria-label="Provider recovery">
        <strong><Icon icon="warning-sign" size={15} aria-hidden="true"/>{visionFailure ? "Image processing temporarily unavailable" : titles[failure.reason]}</strong>
        <p className={styles.summary}>{attached ? 'Your draft and attachments are still in the composer.' : 'Review the draft before sending it again.'}
            {' '}A retry starts a new request and may count toward usage.</p>
        <FdoDisclosure variant="compact" className={styles.details} summary="Technical details">
            <p className={styles.compact}>{attached ? 'Draft and attachments retained.' : 'Review the draft.'} Retrying may count toward usage.</p>
            <pre className={styles.evidence}>{details}</pre>
        </FdoDisclosure>
        <FdoActionBar className={styles.actions} label="Request recovery" primary={onRetry &&
            <FdoButton primary disabled={!canRetry || !!wait} onClick={onRetry}>
                {wait ? 'Retry in ' + wait : 'Retry'}
            </FdoButton>}>
            <FdoButton onClick={onEdit}>Edit request</FdoButton>
            {onModels && <FdoButton onClick={onModels}>Review compatible models</FdoButton>}
            {onChange && <FdoButton onClick={onChange}>Change assistant</FdoButton>}
        </FdoActionBar>
    </section>;
}
