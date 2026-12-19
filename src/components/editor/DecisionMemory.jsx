import {AssistantInput} from './AssistantInput';
import {FdoDisclosure} from '../common/FdoDisclosure';
import React, {useEffect, useState} from 'react';
import {Button, Callout, HTMLSelect, TextArea} from '@blueprintjs/core';
import {decisionFields, decisionRows, importDecision, personalPreference, previewDecision,
    reviewedDecision, shortcutLabels, workflowFields} from '../../utils/ai/gateway/decisionMemory';
import * as styles from './CodingMemory.module.css';

function Shortcut({value, onChange}) {
    return <HTMLSelect fill aria-label="Shortcut preference" value={value || ''} onChange={e => onChange(e.target.value)}>
        <option value="">No shortcut preference</option>
        {Object.entries(shortcutLabels).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
    </HTMLSelect>;
}

export function DecisionDetails({value}) {
    return decisionRows(value).slice(1).map(([label, text]) => <small key={label}><b>{label}</b> · {text}</small>);
}

export function DecisionForm({draft, edit, submit, choices}) {
    const {decision, id} = draft;
    const change = fields => edit({...draft, decision: {...decision, ...fields}});
    const workflow = decision.kind === 'workflow';
    const fields = workflow ? {...decisionFields, ...workflowFields} : decisionFields;
    const result = reviewedDecision.safeParse(decision);
    return <>
        <strong>Review workspace memory</strong>
        <small>Save a separate summary. Leave out private history, credentials, provider settings and approvals.</small>
        {draft.imported && <Callout intent="warning">Untrusted import. Verify each field and its evidence against this project.</Callout>}
        {!id && !draft.imported && !!choices?.length && <HTMLSelect aria-label="Start from a task answer" value=""
            onChange={e => {if (e.target.value) change(choices[Number(e.target.value)]);}}>
            <option value="">Start from a task answer…</option>
            {choices.map((choice, i) => <option key={i} value={i}>{choice.text.slice(0, 80)}</option>)}
        </HTMLSelect>}
        <HTMLSelect aria-label="Entry type" value={decision.kind} options={['decision', 'preference', 'fact', 'workflow']}
            onChange={e => {
                const kind = e.target.value;
                const common = Object.fromEntries(Object.keys(decisionFields).map(key => [key, decision[key]]));
                edit({...draft, decision: {...common, kind}});
            }}/>
        {decision.kind === 'fact' && <small>Include a source or test the developer can check again.</small>}
        {['decision', 'preference'].includes(decision.kind) && <>
            <small>Optional shortcut preference for matching and sharing. Only the selected label can be sent after consent.</small>
            <Shortcut value={decision.shortcut} onChange={shortcut => change({shortcut: shortcut || undefined})}/>
        </>}
        {Object.entries(fields).map(([key, label]) => <label key={key}>{label}
            <AssistantInput as={TextArea} fill rows={key === 'steps' ? 4 : 2} maxLength={500} value={decision[key] || ''}
                onChange={e => change({[key]: e.target.value})}/>
        </label>)}
        {!result.success && <small>Complete every field with plain text. Use “None” where appropriate.</small>}
        <div className={styles.buttons}>
            <Button size="small" intent="primary" disabled={!result.success} onClick={() =>
                submit({op: 'review', id, decision: result.data, reviewed: true})}>
                {workflow ? 'Approve and save workflow' : 'Save reviewed entry'}
            </Button>
            <Button size="small" onClick={() => edit(null)}>Cancel</Button>
        </div>
    </>;
}

export function ImportDecision({edit}) {
    const [text, setText] = useState('');
    const [error, setError] = useState('');
    return <>
        <label>Decision or workflow JSON
            <AssistantInput as={TextArea} fill rows={5} value={text} maxLength={32000} onChange={e => setText(e.target.value)}/>
        </label>
        {error && <small role="alert">{error}</small>}
        <div className={styles.buttons}>
            <Button size="small" onClick={() => {
                try { edit({decision: importDecision(text), imported: true}); }
                catch (err) { setError(err.message); }
            }}>Review import</Button>
            <Button size="small" onClick={() => edit(null)}>Cancel</Button>
        </div>
    </>;
}

export function ExportDecision({current}) {
    const [format, setFormat] = useState('markdown');
    const [message, setMessage] = useState('');
    const value = previewDecision(current)[format];
    return <FdoDisclosure summary="Preview export">
        <HTMLSelect aria-label="Export format" value={format} onChange={e => {setFormat(e.target.value); setMessage('');}}>
            <option value="markdown">Markdown</option><option value="json">JSON v2</option>
        </HTMLSelect>
        <AssistantInput as={TextArea} aria-label="Export preview" fill rows={8} readOnly value={value}/>
        <small>Check for private details. Project documents and plugin guides still require normal review.</small>
        <Button size="small" onClick={async () => {
            try { await navigator.clipboard.writeText(value); setMessage('Copied'); }
            catch { setMessage('Select and copy the preview manually.'); }
        }}>Copy preview</Button> {message}
    </FdoDisclosure>;
}

export function PersonalDefault({edit, invoke}) {
    const [view, setView] = useState(null);
    const [choice, select] = useState('');
    const [error, setError] = useState('');
    async function load(command) {
        setError('');
        try {
            const result = await invoke(command);
            if (result.error) { setError(result.error); return; }
            setView(result);
            select(result.shortcut || '');
        } catch { setError('Personal defaults are unavailable.'); }
    }
    return <FdoDisclosure onExpandedChange={open => {if (open) load({op: 'personalRead'});}} summary="Personal default">
        <small>Available across workspaces on this device. Only this preset is saved. Review a copy in each workspace to use it. Select no preference to clear it.</small>
        {error && <small role="alert">{error}</small>}
        {view && <>
            <Shortcut value={choice} onChange={select}/>
            <div className={styles.buttons}>
                <Button size="small" disabled={choice === (view.shortcut || '')}
                    onClick={() => load({op: 'personalSave', shortcut: choice || null, token: view.personalToken})}>
                    {choice ? 'Save personal default' : 'Clear personal default'}
                </Button>
                {view.shortcut && choice === view.shortcut && <Button size="small"
                    onClick={() => edit({decision: personalPreference(choice)})}>Review workspace copy</Button>}
            </div>
        </>}
    </FdoDisclosure>;
}

// Resolve citations only in the owning editor. Invalidate them on changes
// even while the memory panel is closed.
export function DecisionCitations({citations}) {
    const [entries, setEntries] = useState([]);
    useEffect(() => {
        let live = true;
        const agent = window.electron.aiCodingAgent;
        const unsubscribe = agent.onMemoryChanged?.(() => { live = false; setEntries([]); });
        agent.memory({op: 'read'}).then(state => {
            if (live) setEntries(state.entries || []);
        }).catch(() => {});
        return () => { live = false; unsubscribe?.(); };
    }, [citations]);
    return citations.map(({id, revision, changes}) => {
        const current = entries.find(entry => entry.id === id)?.history.at(-1);
        if (current?.revision !== revision || current.status !== 'curated' || !current.decision) return null;
        return <div className={styles.revision} key={id}>
            <strong>Workspace {current.kind} · {id.slice(0, 8)} · v{revision}</strong>
            <p>{current.text} — {current.decision.rationale}</p>
            {changes.map(reason => <small key={reason}>Reconsider · {reason}</small>)}
            <FdoDisclosure summary="Applicability and evidence"><DecisionDetails value={current.decision}/></FdoDisclosure>
            <small>Check against the current request, SDK and policy. This grants no permissions.</small>
        </div>;
    });
}
