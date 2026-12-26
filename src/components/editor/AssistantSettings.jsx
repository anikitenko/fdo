import {FdoDisclosure} from '../common/FdoDisclosure';
import {FdoDialog, FdoNotification} from '../common/FdoFeedback';
import {FdoApprovalPanel} from '../common/FdoApprovalPanel';
import {FdoSectionHeader} from '../common/FdoSections';
import {FdoButton, FdoSegmentedControl} from '../common/FdoControls';
import React from 'react';
import {Icon} from '@blueprintjs/core';
import {actions, approvals, collaboration, defaults, explanations, label, levels, modes, profileName, profiles,
    resolveSettings, safeText, teamFor} from './utils/assistantPolicy';
import * as s from './AssistantSettings.module.css';

const hints = {read: 'Current files and SDK evidence', draftFiles: 'Propose isolated changes', checks: 'Build, types and candidate tests',
    retry: 'Allow corrections within the approved scope and budget', mode: 'How assistants work together', primary: 'Receives the original request',
    secondary: 'Only eligible API models', localOnly: 'Restrict to loopback Ollama'};
const roles = {reviewer: 'reviewed by', consensus: 'compared with', fallback: 'backed up by'};
const switches = {true: 'Automatic', false: 'Ask me'};
const local = {true: 'Required', false: 'Follow host policy'};
const assistantName = (id, assistants) => id ? label(assistants.find(a => a.id === id)) : 'Choose assistant';
const show = (key, value, assistants) => key === 'mode' ? modes[value] : key === 'localOnly' ? local[value] :
    actions[key] ? switches[value] : !value && key === 'primary' ? 'Default assistant' : assistantName(value, assistants);

export function RunApproval({policy, active, onEdit}) {
    const offer = policy.pending;
    if (!offer || !active) return null;
    const {team, value, input, stops, writes} = offer;
    const shared = !offer.localApply && value.mode !== 'solo';
    const canSolo = !teamFor({...value, mode: 'solo'}, policy.assistants).problem;
    return <FdoDialog isOpen title={offer.localApply ? 'Apply reviewed changes?' : shared ? 'Review sharing for this run' : 'Approve this run'} onClose={policy.cancel}
        className={s.approval} icon={shared ? 'people' : 'shield'} isCloseButtonShown>
        <FdoApprovalPanel className={s.settings} bodyClassName={s.requestDetails} label="Run approval"
            primary={<FdoButton primary disabled={!!team.problem} onClick={() => offer.confirm(false)}>
                {offer.localApply ? 'Recheck and apply' : shared ? 'Share once & run' : 'Approve & run'}</FdoButton>}
            actions={<>
                <FdoButton onClick={() => {policy.cancel(); onEdit();}}>Edit settings</FdoButton>
                <FdoButton onClick={policy.cancel}>Cancel</FdoButton>
                {shared && canSolo && <FdoButton onClick={() => offer.confirm(true)}>Run solo</FdoButton>}
            </>}>
            <header><strong>{offer.title}</strong><small>{modes[value.mode]}</small></header>
            <Route value={value} team={team}/>
            {team.problem && <FdoNotification intent="danger">{team.problem}</FdoNotification>}
            {!!stops.length && <p>Approve once · {stops.join(' → ')}</p>}
            {offer.localApply ? <p>Recheck draft {offer.localApply.slice(0,12)} locally and save the changes in a new snapshot. No provider request will be sent.</p> :
                <p>{explanations[value.mode]}</p>}
            {!offer.localApply && <div className={s.boundaries}>
                {shared && <>
                    <strong><Icon icon="share" size={13}/>Shared for this run</strong>
                    <p>Shared steps may include filtered workspace code, SDK context, answers, diagnostics, proposed changes and any attached image. Provider charges may apply.</p>
                    {value.mode === 'fallback' && !value.retry && input.draft?.action !== 'explain' && <FdoNotification intent="warning">
                        Automatic repair handoff is off. To allow it, open Edit settings → Autonomy and set Retry a failed check to Automatic.
                    </FdoNotification>}
                    <strong><Icon icon="lock" size={13}/>Private repair references stay local.</strong>
                </>}
                <p>{writes ? 'You selected applying checked edits. Protected actions still require approval.' : 'No permission to apply files is granted here.'}</p>
            </div>}
            <FdoDisclosure variant="compact" summary={offer.localApply ? 'Review proposed files' : 'Review request'}>
                <pre>{safeText(input.text, policy.assistants)}</pre>
            </FdoDisclosure>
        </FdoApprovalPanel>
    </FdoDialog>;
}

export function SettingsTabs({policy, contracts = false}) {
    return <FdoSegmentedControl className={s.choices} label="Agent settings sections"
        items={['General', 'Autonomy', 'Collaboration', ...(contracts ? ['Contracts'] : [])]} value={policy.page} onChange={policy.setPage}/>;
}

function Route({value, team}) {
    return <div className={s.route}><span><Icon icon="code" size={13}/>{label(team.primary)}</span>
        {value.mode !== 'solo' && <><small>{roles[value.mode]}</small><span><Icon icon="people" size={13}/>{label(team.secondary)}</span></>}</div>;
}

export function RecoveryPermissions({rows,scope,openCollaboration,openContracts,blocked}) {
    const effective=resolveSettings(rows);
    const source=key=>levels[effective.origin[key]]+(effective.origin[key] ? ' override' : ' default');
    const shared=effective.mode!=='solo';
    const rules=[
        ['Retry failed checks','retry',effective.retry ? 'Automatic within budget' : 'Ask before retrying'],
        ['Independent checks','checks',effective.checks ? 'Run the configured suite' : 'Approval required before checks'],
        ['Collaboration','mode',modes[effective.mode]],
        ['Sharing','localOnly',effective.localOnly ? 'Local models only' : shared ? 'Approve each shared run' : 'Solo · no collaborator'],
    ];
    return <section className={s.effect} aria-label="Repair & recovery">
        <header><strong>Repair &amp; recovery</strong><small>Effective for this task</small></header>
        {rules.map(([name,key,description])=><div key={key} className={s.rule} data-override={effective.origin[key]>0}>
            <span>{name}<small>{description}</small></span>
            <small>{source(key)}{effective.origin[key]>scope && ' · overrides this level'}</small>
        </div>)}
        <p className={s.hint}>Required checks cannot be skipped. Without a configured contract, independent verification is unavailable.
            A new destination, broader scope or more spending needs a new approval. Sharing a lesson always requires separate consent.</p>
        <div className={s.controls}>
            {openCollaboration && <FdoButton disabled={blocked} onClick={openCollaboration}>Review collaboration</FdoButton>}
            {openContracts && <FdoButton disabled={blocked} onClick={openContracts}>Review contracts</FdoButton>}
        </div>
    </section>;
}

export function AssistantSettings({policy, workspace, task, plugin, readOnly, busy}) {
    const {scope, setScope, rows, page, update, value, team, assistants} = policy;
    const auto = page === 'Autonomy';
    const fieldId = React.useId();
    const fields = auto ? actions : collaboration;
    const keys = Object.keys(fields);
    const here = resolveSettings(rows, scope);
    const parent = resolveSettings(rows, Math.max(0, scope - 1));
    const current = teamFor(here, assistants);
    const own = key => scope > 0 && Object.hasOwn(rows[scope], key);
    const count = keys.filter(own).length;
    const names = ['All workspaces', workspace || 'Current workspace', task || 'This task'];
    const stops = rule => [...approvals(rule, readOnly), ...(!readOnly && !rule.retry ? ['Retry on failure'] : []), ...(plugin ? ['Guide approval', 'Create workspace'] :
        readOnly ? ['Read only'] : ['Apply permission'])];
    const options = key => {
        if (key === 'mode') return modes;
        if (key === 'localOnly') return local;
        if (actions[key]) return switches;
        const first = key === 'primary';
        const choices = first ? assistants.filter(item => !item.disabled && item.enabled !== false) : current.eligible;
        return {'': first ? 'Default assistant' : 'Choose assistant', ...Object.fromEntries(choices.map(a => [a.id, label(a)]))};
    };
    return <section className={s.settings} aria-label={page + ' settings'}>
        <FdoSectionHeader title={auto ? 'Agent autonomy' : 'Agent collaboration'}
            meta={<><Icon icon="cube" size={12}/>{names[1]}</>}/>
        <div className={s.path} role="group" aria-label="Settings level">
            {levels.map((name, i) => <button key={name} aria-label={name} aria-pressed={scope === i} onClick={() => setScope(i)}>
                <span><Icon icon={['globe', 'folder-close', 'tick-circle'][i]} size={13}/>{name}</span>
                <small title={names[i]}>{names[i]}</small></button>)}
        </div>
        {(policy.locked || busy) && <p role="status">This run keeps its original settings until it finishes.</p>}
        <fieldset disabled={policy.locked || busy}>
            <div className={s.tools}>
                <strong>{!scope ? 'Global defaults' : !count ? 'All inherited' : count + (count === 1 ? ' override' : ' overrides')}</strong>
                {auto && <select aria-label="Apply autonomy profile" value="" onChange={event => {
                    const preset = profiles[event.target.value];
                    if (preset) update(Object.fromEntries(keys.map((k,i) => [k, preset[i]])));
                }}><option value="">Apply profile…</option>{Object.keys(profiles).map(name => <option key={name}>{name}</option>)}</select>}
                <button disabled={scope ? !count : keys.every(k => here[k] === defaults[k])}
                    onClick={() => update(Object.fromEntries(keys.map(k => [k, undefined])))}>
                    <Icon icon="reset" size={12}/>{scope ? 'Reset ' + levels[scope].toLowerCase() : 'Restore defaults'}</button>
            </div>
            {keys.map(key => {
                const choices = options(key), changed = own(key), verb = changed ? 'Inherit' : 'Pin';
                return <div key={key} className={s.rule} data-override={changed}>
                    <div><strong>{fields[key]}</strong>
                        <small id={fieldId + key}>{!scope ? hints[key] : changed ? <><b>{levels[scope]} override</b> · {levels[parent.origin[key]]} uses {show(key, parent[key], assistants)}</>
                            : <>Inherited from <b>{levels[here.origin[key]]}</b></>}</small></div>
                    <div className={s.controls}>
                        <select aria-label={fields[key]} aria-describedby={fieldId + key} value={String(here[key])}
                            onChange={e => update({[key]: typeof defaults[key] === 'boolean' ? e.target.value === 'true' : e.target.value})}>
                            {!Object.hasOwn(choices, here[key]) && <option value={here[key]} disabled>Unavailable</option>}
                            {Object.entries(choices).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                        </select>
                        {!!scope && <button aria-label={verb + ' ' + fields[key]}
                            onClick={() => update({[key]: changed ? undefined : here[key]})}>
                            <Icon icon={changed ? 'undo' : 'pin'} size={11}/>{verb}</button>}
                    </div>
                </div>;
            })}
        </fieldset>
        {auto && !plugin && !readOnly && <RecoveryPermissions {...{rows,scope}} blocked={policy.locked || busy}
            openCollaboration={()=>policy.setPage('Collaboration')} openContracts={()=>policy.setPage('Contracts')}/>}
        {policy.problem && <FdoNotification intent="danger">{policy.problem}</FdoNotification>}
        {auto ? <p className={s.hint}><Icon icon="lock" size={12}/> Permissions are checked at launch. {plugin && value.mode !== 'solo' ?
            'A failed shared plugin draft needs a new review.' : plugin ? 'Automatic repair is limited to one scoped attempt.' :
                'A repair stops when evidence or budget no longer supports another attempt.'} Host limits, guide review and write permissions still apply.</p> :
            current.problem && <FdoNotification intent="danger">{current.problem}</FdoNotification>}
        <div className={s.effect}>
            <header><strong>{names[2]} · {auto ? profileName(value) : modes[value.mode]}</strong><small>{auto ? 'Approval stops' : 'Active route'}</small></header>
            {auto ? <div className={s.route}>{stops(value).map((stop,i) => <span key={stop}>{i > 0 && <Icon icon="chevron-right" size={11}/>}{stop}</span>)}</div> :
                <><Route value={value} team={team}/><small>{team.problem || explanations[value.mode]}</small></>}
            <FdoDisclosure summary="Compare with new tasks">
                {['New task elsewhere', 'New task in ' + names[1], 'This task'].map((title,i) => {
                    const rule = resolveSettings(rows,i);
                    return <div key={i} className={s.compare}><strong>{title}</strong>
                        {auto ? profileName(rule) + ' · ' + stops(rule).join(' → ') :
                            <><span>{modes[rule.mode]}</span><Route value={rule} team={teamFor(rule, assistants)}/></>}
                    </div>;
                })}
            </FdoDisclosure>
        </div>
        {!auto && value.mode !== 'solo' && <p className={s.hint}><Icon icon="lock" size={12}/> Sharing is approved separately at launch, for one run only. Stop cancels further work. Repair references stay private.</p>}
    </section>;
}
