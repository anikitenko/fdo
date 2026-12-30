import {AssistantInput} from './AssistantInput';
import {FdoDisclosure} from '../common/FdoDisclosure';
import React, {useState} from 'react';
import {Button, HTMLSelect} from '@blueprintjs/core';
import * as styles from './CodingMemory.module.css';

// Version 1 uses closed templates. These descriptions never become provider context.
const templates = {
    retry: {
        problem: 'A retryable read fails on a transient error',
        technique: 'Bound read retries and honor cancellation',
        when: 'Version 1 idempotent GET with explicit retry ownership and SDK retries off.',
        preserve: 'Three attempts total, exponential backoff, server delay, cancellation and final error.',
        stop: 'Writes, ambiguous ownership, invalid input, permission errors or incompatible API.',
        checks: ['types', 'tests', 'acceptance'],
    },
    coalescing: {
        problem: 'In-flight reads share incomplete keys or retain settled work',
        technique: 'Share identical reads within a single client',
        when: 'Version 1 GET with immutable results and explicit in-flight freshness.',
        preserve: 'Tenant, account, region, time window, canonical filters and independent caller cancellation.',
        stop: 'Ambiguous identity, shared cancellation, writes or a freshness change.',
        checks: ['types', 'tests', 'acceptance'],
    },
    pagination: {
        problem: 'Token pagination ends on an empty page',
        technique: 'Follow continuation tokens with cycle and cancellation checks',
        when: 'An optional string token controls continuation and empty pages are allowed.',
        preserve: 'Keep item order, reject repeated tokens and honor cancellation around every fetch.',
        stop: 'The operation uses offsets, an empty page ends the stream or the token contract changes.',
        checks: ['types', 'tests'],
    },
    timer: {
        problem: 'Browser timer access rejected',
        technique: 'Use the permitted timer function directly',
        when: 'The global timer is available and unshadowed.',
        preserve: 'Cancel only the active group in order, including zero and repeated handles.',
        stop: 'The timer binding, owner or cancellation contract changes.',
        checks: ['publishing', 'types', 'tests'],
        cause: ['forbidden-global', 'Registry forbids the window reference'],
    },
    feature: {
        problem: 'Feature declaration finding',
        technique: 'Reconcile declared features with the runtime requirements',
        when: 'The current policy requires the feature and the manifest is in scope.',
        preserve: 'Keep existing features and optional fallbacks.',
        stop: 'The dependency becomes type-only or manifest access is missing.',
        checks: ['publishing', 'tests'],
        cause: ['feature-declaration', 'Registry rejected a feature declaration'],
    },
    object: {
        problem: 'Positional call to an object parameter',
        technique: 'Map arguments to declared fields',
        when: 'The installed declaration expects a single object.',
        preserve: 'Keep payload values, returned fields and error propagation.',
        stop: 'The input shape or return type changes.',
        checks: ['types', 'tests'],
    },
    binding: {
        problem: 'Missing constructor binding and mismatched arguments',
        technique: 'Resolve the constructor and align each call with its signature',
        when: 'The required constructor is exported by the current module.',
        preserve: 'Keep the arguments and escaping required by each call.',
        stop: 'A binding is ambiguous or a signature has changed.',
        checks: ['types', 'tests'],
    },
    array: {
        problem: 'Scalar supplied to an array parameter',
        technique: 'Supply the declared collection',
        when: 'The current signature requires an array of the supplied type.',
        preserve: 'Keep element identity, order and failure handling.',
        stop: 'The method accepts only a scalar or has changed semantics.',
        checks: ['types', 'tests'],
    },
    registry: {
        problem: 'Local registry findings',
        technique: 'Recheck the complete proposal against registry policy',
        when: 'The same source rules apply.',
        preserve: 'Verify the original feature separately from registry compatibility.',
        stop: 'Policy differs or any finding remains.',
        checks: ['publishing', 'tests'],
    },
};

export default function StrategyReview({entry, submit, Remove, expanded}) {
    const {strategy, techniques} = entry;
    const current = entry.history.at(-1);
    const [kind, setKind] = useState(strategy.technique);
    const [cause, setCause] = useState(strategy.cause);
    const [restriction, setRestriction] = useState(strategy.restriction);
    const [approved, approve] = useState(false);
    if (entry.release) return <div className={styles.proposal}>
        <small>Historical strategy v{strategy.revision} · reuse withheld by release review.</small>
        <Remove label="Forget strategy" onConfirm={() => submit({op:'strategyForget',id:entry.id,
            strategyId:strategy.id,strategyRevision:strategy.revision})}/>
    </div>;
    const item = templates[kind];
    const disabled = strategy.status === 'disabled';
    const supported = techniques.includes(kind) && current.status === 'curated';
    const changed = kind !== strategy.technique || cause !== strategy.cause ||
        restriction !== strategy.restriction || strategy.caseRevision !== current.revision;
    const send = (op, fields) => submit({op, id: entry.id, strategyId: strategy.id,
        strategyRevision: strategy.revision, ...fields});
    return <FdoDisclosure className={styles.revision} defaultOpen={expanded} summary={<>Repair strategy · {strategy.status} · v{strategy.revision}</>}>
        <div className={styles.proposal}>
            <small>Local only · case {strategy.caseId.slice(0, 8)} v{strategy.caseRevision}</small>
            <strong>{item.problem}</strong>
            <label>Technique
                <HTMLSelect fill value={kind} disabled={disabled || !supported}
                    onChange={e => {setKind(e.target.value); setCause('unknown'); approve(false);}}>
                    {[...new Set([strategy.technique, ...techniques])].map(key =>
                        <option key={key} value={key}>{templates[key].technique}</option>)}
                </HTMLSelect>
            </label>
            <label>Confirmed cause
                <HTMLSelect fill value={cause} disabled={disabled || !supported || !item.cause}
                    onChange={e => {setCause(e.target.value); approve(false);}}>
                    <option value="unknown">Unknown</option>
                    {item.cause && <option value={item.cause[0]}>{item.cause[1]}</option>}
                </HTMLSelect>
            </label>
            <p><b>Applies when</b> · {item.when}</p>
            <p><b>Preserve</b> · {item.preserve}</p>
            <p><b>Stop if</b> · {item.stop}</p>
            <label><AssistantInput type="checkbox" checked={restriction === 'source'} disabled={disabled || !supported}
                onChange={e => {setRestriction(e.target.checked ? 'source' : 'contract'); approve(false);}}/>
                Limit to the original source revision</label>
            <small>Required checks · {item.checks.map(k => k + ' ' + current.outcome.checks[k]).join(' · ')}</small>
            <small>{supported && current.outcome.readRepair?.kind === kind
                ? 'Named behavior test passed on this repair. Recheck against each new target.'
                : 'Behavior unverified. These checks do not establish coverage of the listed behavior.'}</small>
            {!supported && <small>Evidence withdrawn. A new checked repair is required.</small>}
            {!disabled && supported && (changed ?
                <Button size="small" onClick={() => send('strategyEdit', {technique: kind, restriction, cause})}>
                    Save corrected draft
                </Button> : strategy.status === 'reviewed' ?
                <Button size="small" onClick={() => send('strategyCheck')}>Recheck applicability</Button> : <>
                    <label><AssistantInput type="checkbox" checked={approved} onChange={e => approve(e.target.checked)}/>
                        I reviewed the conditions and evidence limits</label>
                    <Button size="small" disabled={!approved} intent="primary"
                        onClick={() => send('strategyReview', {reviewed: true})}>Recheck and mark reusable</Button>
                </>)}
            <div className={styles.buttons}>
                <Button size="small" onClick={() => send('strategyDisable', {disabled: !disabled})}>
                    {disabled ? 'Enable as draft' : 'Disable strategy'}
                </Button>
                <Remove label="Forget strategy" onConfirm={() => send('strategyForget')}/>
            </div>
        </div>
    </FdoDisclosure>;
}
