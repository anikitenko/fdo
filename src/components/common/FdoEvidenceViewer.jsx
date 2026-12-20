import React, {useMemo, useState} from 'react';
import {FdoButton} from './FdoControls';
import {FdoDisclosure} from './FdoDisclosure';
import * as styles from './FdoEvidenceViewer.module.css';

const STATUS_COPY = {
    moved: 'This evidence source moved. Relink it or omit it. The issue stays saved.',
    changed: 'The live source changed. Keep the stored snapshot or choose the newer content.',
    unavailable: 'This evidence is unavailable. Relink it or omit it. The issue stays saved.',
    unsupported: 'This evidence type is unsupported. Relink a supported source or omit it.',
    omitted: 'This evidence was omitted. The issue stays saved.',
};

function Comparison({input, observed, expected}) {
    if (input == null && observed == null && expected == null) return null;
    return <div className={styles.comparison} data-fdo-evidence-comparison="">
        {[['Input', input], ['Observed', observed], ['Expected', expected]].map(([label, value]) =>
            <section key={label} className={styles.comparisonCell}>
                <h3>{label}</h3>
                <pre>{value == null || value === '' ? '—' : value}</pre>
            </section>)}
    </div>;
}

function Preview({item}) {
    const preview = item.preview || {};
    const label = item.evidence?.description || preview.description || item.evidence?.kind || 'Evidence';
    if (preview.imageBase64) {
        const alt = preview.accessibleText || preview.description || 'Screenshot evidence';
        return <figure className={styles.preview}>
            <figcaption>{label}</figcaption>
            <img alt={alt} src={`data:${preview.mediaType};base64,${preview.imageBase64}`}/>
        </figure>;
    }
    const text = preview.excerpt || preview.text || item.evidence?.excerpt || '';
    return <figure className={styles.preview}>
        <figcaption>{label}</figcaption>
        <FdoDisclosure summary="Evidence excerpt" defaultOpen={text.length < 280}>
            <pre>{text || 'No preview is available.'}</pre>
        </FdoDisclosure>
    </figure>;
}

export function FdoEvidenceViewer({
    items = [],
    comparison,
    sharePreview,
    error,
    onRemove,
    onReplace,
    onRelink,
    onOmit,
    onShareChange,
    onAcceptNewer,
}) {
    const [relinkDrafts, setRelinkDrafts] = useState({});
    const shareById = useMemo(() => {
        const map = new Map();
        for (const entry of sharePreview?.preview || []) map.set(entry.id, entry);
        return map;
    }, [sharePreview]);

    return <section className={styles.viewer} aria-label="Issue evidence">
        <header className={styles.header}>
            <h2>Evidence</h2>
            <p>Evidence stays on this device unless you include it in a later share preview.</p>
        </header>
        {error && <p className={styles.error} role="alert">{error}</p>}
        <Comparison input={comparison?.input} observed={comparison?.observed} expected={comparison?.expected}/>
        {!items.length && <p className={styles.empty}>No evidence is attached.</p>}
        <ul className={styles.list}>
            {items.map(item => {
                const evidence = item.evidence || item;
                const status = evidence.status || 'available';
                const share = shareById.get(evidence.id);
                return <li key={evidence.id} className={styles.item} data-status={status}>
                    <div className={styles.meta}>
                        <strong>{evidence.kind.replaceAll('_', ' ')}</strong>
                        <span>{evidence.snapshot ? 'Snapshot' : 'Live reference'}</span>
                        <span>{status}</span>
                    </div>
                    {STATUS_COPY[status] && <p className={styles.status} role="status">{STATUS_COPY[status]}</p>}
                    <Comparison input={evidence.input} observed={evidence.observed} expected={evidence.expected}/>
                    <Preview item={item}/>
                    {evidence.metadataText && <FdoDisclosure summary="Image metadata">
                        <pre>{evidence.metadataText}</pre>
                    </FdoDisclosure>}
                    {status === 'changed' && item.live?.newerPreview && <FdoDisclosure summary="Newer live content">
                        <pre>{item.live.newerPreview.text || item.live.newerPreview.description}</pre>
                    </FdoDisclosure>}
                    <div className={styles.actions}>
                        {onRemove && <FdoButton onClick={() => onRemove(evidence)}>Remove</FdoButton>}
                        {onReplace && <FdoButton onClick={() => onReplace(evidence)}>Replace</FdoButton>}
                        {status === 'changed' && onAcceptNewer &&
                            <FdoButton onClick={() => onAcceptNewer(evidence)}>Use newer content</FdoButton>}
                        {(status === 'moved' || status === 'unavailable' || status === 'unsupported') && onRelink &&
                            <label className={styles.relink}>
                                Relink path
                                <input value={relinkDrafts[evidence.id] || ''}
                                    onChange={event => setRelinkDrafts(current => ({...current, [evidence.id]: event.target.value}))}/>
                                <FdoButton onClick={() => onRelink(evidence, relinkDrafts[evidence.id] || '')}>Relink</FdoButton>
                            </label>}
                        {(status === 'moved' || status === 'unavailable' || status === 'unsupported' || status === 'changed') && onOmit &&
                            <FdoButton onClick={() => onOmit(evidence)}>Omit</FdoButton>}
                    </div>
                    <fieldset className={styles.share}>
                        <legend>Share preview</legend>
                        <p>{share?.included ? 'Included after redaction preview.' : 'Excluded. Evidence stays local.'}</p>
                        {share?.included && share.text && <pre>{share.text}</pre>}
                        {onShareChange && <>
                            <FdoButton onClick={() => onShareChange(evidence, {included: true, redact: true})}>Include with redaction</FdoButton>
                            <FdoButton onClick={() => onShareChange(evidence, {included: false})}>Exclude</FdoButton>
                        </>}
                    </fieldset>
                </li>;
            })}
        </ul>
        <p className={styles.privacy}>Local preview does not send a provider request.</p>
    </section>;
}
