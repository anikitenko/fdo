import React, {useEffect, useState} from 'react';
import {FdoButton, FdoStatusBadge} from '../common/FdoControls';
import {FdoField} from '../common/FdoField';
import {assistantInputCapabilities} from '../../utils/ai/assistant/aiAssistantInputCapabilities';
import {assessDraft, draftRequirement, freeModelId, isFreeRouter} from '../../utils/ai/gateway/attachmentPlan';
import * as styles from './PromptContext.module.css';

const number = n => n.toLocaleString();
const show = a => a.name + ' · ' + a.model;

function Choices({assistants, owner, current, needs, localOnly, choose, solo}) {
    const [models, setModels] = useState([]);
    const [status, setStatus] = useState('');
    const [value, setValue] = useState('');
    const discover = solo && isFreeRouter(owner) && !localOnly;
    useEffect(() => {
        if (!discover) return;
        let active = true;
        setStatus('Checking the free model catalog…');
        window.electron.settings.ai.getAvailableModels('openrouter', '').then(rows => {
            if (!active) return;
            setModels(rows.filter(row => freeModelId(row.value)).map(row => {
                const option = {...owner, model:row.value, taskFreeModel:true};
                return {...option, inputCapabilities:assistantInputCapabilities(option, row)};
            }));
            setStatus('');
        }).catch(() => { if (active) setStatus('Could not load free models. Close and reopen to refresh.'); });
        return () => { active = false; };
    }, [owner, discover]);

    const options = [...assistants, ...(discover ? models : [])]
        .filter(a => a.enabled !== false && !a.disabled && (a.id !== current.id || a.model !== current.model))
        .filter(a => !a.taskFreeModel || !assistants.some(saved => saved.provider === a.provider && saved.model === a.model))
        .map(a => ({a, ...assessDraft(a, needs, localOnly)}))
        .filter(item => !item.reason && (!item.a.taskFreeModel || item.verified))
        .sort((a,b) => Number(b.verified) - Number(a.verified));
    const key = a => JSON.stringify([a.id, a.model]);
    const selected = options.find(item => key(item.a) === value);
    return <>
        {status && <small role="status">{status}</small>}
        {options.length ? <>
            <FdoField label="Task destination" description={selected
                ? selected.a.provider + ' · ' + selected.a.model : 'Choosing a model does not send the request.'}>
                <select value={selected ? value : ''} onChange={event => setValue(event.target.value)}>
                    <option value="">Select a model…</option>
                    {options.map(({a,context,verified}) => <option key={key(a)} value={key(a)}>
                        {show(a)} · {number(context)} tokens{!verified && ' · Image support unknown'}
                    </option>)}
                </select>
            </FdoField>
            <div><FdoButton primary disabled={!selected} onClick={() => choose(selected.a)}>Use for this task</FdoButton></div>
        </> : !status && <small>No matching alternatives. Try a smaller selection or configure another assistant.</small>}
    </>;
}

export function DraftRouting({prompt, entries, image, current, assistants, localOnly, choose, expanded, solo}) {
    const [open, setOpen] = useState(expanded);
    const hasImage = !!image;
    const needs = React.useMemo(() => draftRequirement(prompt, entries, hasImage), [prompt, entries, hasImage]);
    const plan = assessDraft(current, needs, localOnly);
    const owner = assistants.find(a => a.id === current.id);
    return <section className={styles.route} aria-label="Draft capacity">
        <div className={styles.routeLine}>
            <strong>≈ {number(needs.input)} draft tokens</strong>
            <FdoStatusBadge tone={plan.reason ? 'warning' : 'neutral'}>
                {plan.reason || (plan.variable ? 'Variable capacity' : 'Estimate')}
            </FdoStatusBadge>
        </div>
        <meter aria-label="Estimated draft and reply tokens" max={plan.context}
            value={Math.min(plan.context, needs.input + plan.reply)}/>
        <small>{number(needs.attachments)} in references · {number(plan.reply)} reply reserve · {number(plan.context)} {plan.variable ? 'router estimate' : 'window'}
            {needs.hasImage && (plan.verified ? ' · Images supported' : !plan.reason && ' · Image support unknown')}</small>
        {!open && <small>Excludes automatic workspace context. {plan.variable && 'The serving model may change on retry.'}</small>}
        <div className={styles.routeLine}>
            <FdoButton aria-expanded={!!open} onClick={() => setOpen(!open)}>{open ? 'Hide models' : 'Review compatible models'}</FdoButton>
            {current.taskFreeModel && owner && <FdoButton onClick={() => choose(owner)}>Restore free routing</FdoButton>}
        </div>
        {open && <Choices key={current.id + ':' + current.model} {...{assistants, owner, current, needs, localOnly, choose, solo}}/>}
    </section>;
}
