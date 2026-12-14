import React, {useEffect, useState} from 'react';
import {BROWSERS} from '../../../utils/ai/mcp/playwrightExtension';
import {Button, Callout, FormGroup, HTMLSelect, InputGroup} from '@blueprintjs/core';
import * as styles from './AIExtensionsPanel.module.css';

export default function PlaywrightFields({id, api, refresh, channel, onChannel, profile, onProfile, token, onToken, saved, disabled}) {
    const name = BROWSERS[channel];
    const [discovery, setDiscovery] = useState({scan:'loading'});
    const [requesting, setRequesting] = useState(false);
    const {profiles = [], scan} = discovery;
    useEffect(() => {
        let current = true;
        api.getBrowserProfiles(channel)
            .then(result => {if (current) setDiscovery(result);})
            .catch(() => {if (current) setDiscovery({scan:'unavailable'});});
        return () => {current = false;};
    }, [channel, api, refresh]);
    const allow = async () => {
        setRequesting(true);
        try {
            const result = await api.allowBrowserProfiles(channel);
            if (!result.canceled) setDiscovery(result);
        } catch {
            setDiscovery({scan:'denied', retry:true});
        } finally {setRequesting(false);}
    };
    const installed = profiles.filter(item => item.installed);
    const suggested = installed.length === 1 && installed[0].id !== profile ? installed[0].id : null;
    const unavailable = scan && scan !== 'ready';
    const options = profiles.map(({id, installed}) => ({
        value: id, label: id + (installed == null ? ' · Extension status unknown'
            : installed ? ' · Playwright installed' : ' · Extension not detected')
    }));
    if (!options.some(item => item.value === profile)) options.push({value: profile, label: profile + ' · Not detected'});
    return <>
        <FormGroup label="Browser" labelFor={id + '-browser'} helperText="The Playwright extension opens the tab picker in this browser.">
            <HTMLSelect fill id={id + '-browser'} value={channel} disabled={disabled || requesting}
                options={Object.entries(BROWSERS).map(([value,label]) => ({value,label}))}
                onChange={event => onChannel(event.target.value)}/>
        </FormGroup>
        {scan === 'loading' ? <p role="status">Finding {name} profiles…</p> :
            unavailable ? <Callout className={styles.info} intent="warning" title={name + (scan === 'denied' ? ' profile access blocked' :
                scan === 'missing' ? ' profiles not found' : ' profiles unavailable')}>
                <p>{discovery.retry ? 'Check the selected folder and privacy permissions for FDO or the app that launched it, then retry.' :
                    scan === 'denied' ? 'Allow FDO to check the browser data folder for profile names and the Playwright extension.' :
                    'Open the browser, install the Playwright extension and refresh AI Extensions.'}</p>
                {scan === 'denied' && <Button icon="folder-open" text="Allow browser profile access" disabled={disabled || requesting} onClick={allow}/>}
            </Callout> : <FormGroup label="Browser profile" labelFor={id + '-profile'}
            helperText="Choose the profile that contains the tab and the Playwright extension. Changing browsers or profiles clears the previous token on save.">
            <HTMLSelect fill id={id + '-profile'} options={options} value={profile} disabled={disabled}
                onChange={event => onProfile(event.target.value)}/>
            {suggested && <Button small minimal icon="tick-circle" intent="primary" disabled={disabled}
                text={'Use ' + suggested + ' · Playwright installed'} onClick={() => onProfile(suggested)}/>}
        </FormGroup>}
        <FormGroup label="Playwright extension token (optional)" labelFor={id + '-extension-token'}
            helperText="Stored with encrypted AI credentials. Allows automatic connection for regular Codex sessions. Userscript Studio always asks you to choose a tab.">
            <InputGroup type="password" autoComplete="new-password" id={id + '-extension-token'}
                disabled={disabled || token === null} value={token || ''} onChange={event => onToken(event.target.value)}
                placeholder={token === null ? 'Removed on save' : saved ? 'Saved · enter a replacement' : 'Leave empty for manual approval'}/>
            {saved && <Button small minimal disabled={disabled} text={token === null ? 'Keep saved token' : 'Remove saved token'}
                onClick={() => onToken(token === null ? '' : null)}/>}
        </FormGroup>
        <p className={styles.note}>Use a trusted Playwright MCP command. Playwright passes a saved token to the browser in its extension launch URL.</p>
    </>;
}
