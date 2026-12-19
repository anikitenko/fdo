import {AssistantInput} from './AssistantInput';
import {FdoDisclosure} from '../common/FdoDisclosure';
import React from 'react';
import {Button, HTMLSelect} from '@blueprintjs/core';
import {destination, modelKey, providerProfile} from '../../utils/ai/gateway/providerProfile';
import * as styles from './FallbackRouting.module.css';

export default function FallbackRouting({primary, assistants, value, onChange, busy, status}) {
    if (!primary) return null;
    const {localOnly = false, enabled = false, chain = [], mode = 'fallback'} = value || {};
    const localPrimary = providerProfile(primary).local;
    const choices = assistants.filter(item => {
        const profile = providerProfile(item);
        return profile.available && modelKey(item) !== modelKey(primary) && (!localOnly || profile.local);
    });
    const selected = chain.map(id => choices.find(item => destination(item) === id)).filter(Boolean);
    const available = choices.filter(item => !selected.some(a => modelKey(a) === modelKey(item)));
    const fallback = mode === 'fallback';
    const limit = fallback ? Infinity : mode === 'reviewer' ? 1 : 2;
    const update = change => onChange({primary: destination(primary), mode, chain, localOnly, enabled: false, ...change});
    return <>
        <FdoDisclosure className={styles.routing} summary={<>{fallback ? 'Provider fallback & review' : mode === 'reviewer' ? 'Reviewer' : 'Consensus'} <span>{enabled ? `On · ${chain.length}` : 'Off'}</span></>}>
            <fieldset disabled={busy} className={styles.controls}>
                <HTMLSelect fill aria-label="Provider mode" value={mode} disabled={busy}
                    onChange={event => update({mode: event.target.value, chain: []})}>
                    <option value="fallback">Provider fallback</option>
                    <option value="reviewer">Reviewer</option>
                    <option value="consensus">Consensus</option>
                </HTMLSelect>
                {fallback ? <p>Try {primary.name} first. If it times out, is rate limited or becomes unavailable, retry only that step in the order below.</p>
                    : mode === 'reviewer' ? <p>One independent model inspects the diff from {primary.name}. Review findings before continuing. The reviewer cannot edit files.</p>
                        : <p>Compare {primary.name} with up to two independent proposals from the same source. FDO checks each proposal and asks you to resolve differences.</p>}
                {localPrimary && <label><AssistantInput type="checkbox" checked={localOnly} onChange={event =>
                    update({localOnly: event.target.checked, chain: []})}/> Only use local Ollama endpoints</label>}
                {selected.map((item, index) => {
                    const profile = providerProfile(item);
                    return <div key={item.id} className={styles.item}>
                        <div><strong>{index + 1}. {item.name}</strong>
                            <small>{item.provider} · {item.model} · {profile.local ? 'Local' : 'Remote'}</small>
                            {profile.endpoint && <small>{profile.endpoint}</small>}
                            <small>{profile.context.toLocaleString()} context · {profile.output.toLocaleString()} output cap · {profile.images ? 'Images supported' : 'Text only'}</small>
                        </div>
                        <Button minimal small icon="cross" aria-label={`Remove ${item.name}`} onClick={() =>
                            update({chain: chain.filter(id => id !== destination(item))})}/>
                    </div>;
                })}
                {chain.length < limit && (available.length > 0 ? <HTMLSelect fill aria-label={fallback ? 'Add fallback assistant' : 'Add ' + (mode === 'reviewer' ? 'reviewer' : 'candidate')} value="" disabled={busy}
                    onChange={event => {if (event.target.value) update({chain: [...chain, event.target.value]});}}>
                    <option value="">Add {fallback ? 'fallback assistant' : mode === 'reviewer' ? 'reviewer' : 'candidate'}…</option>
                    {available.map(item => <option key={item.id} value={destination(item)}>
                        {item.name} · {item.provider} / {item.model}
                    </option>)}
                </HTMLSelect> : !selected.length && <small>Add another compatible coding API assistant in Settings. CLI and tool-dependent steps cannot run as automatic destinations.</small>)}
                {!!selected.length && <>
                    {!fallback && <small>Automatic fallback is off. The primary and additional calls all count toward the shared limits. If review cannot finish, changes stay unapplied.</small>}
                    <p>Each listed assistant may receive the filtered prompt, workspace code, diagnostics, previous answers, proposed changes and any attached image. Provider charges may apply. The shared recovery limits still apply.</p>
                    <label><AssistantInput type="checkbox" checked={enabled} onChange={event => update({enabled: event.target.checked})}/>
                        Allow sharing with these assistants for this editor session</label>
                </>}
            </fieldset>
        </FdoDisclosure>
        {status && <div className={styles.status} role="status" data-testid="ai-provider-handoff">{status}</div>}
    </>;
}
