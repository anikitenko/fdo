import React from 'react';
import {Button, Callout, FormGroup, HTMLSelect, InputGroup} from '@blueprintjs/core';
import * as styles from './AIExtensionsPanel.module.css';

export default function PlaywrightFields({id, profiles = [], scan, allowChromeProfiles, profile, onProfile, token, onToken, saved, disabled}) {
    const installed = profiles.filter(item => item.installed);
    const suggested = installed.length === 1 && installed[0].id !== profile ? installed[0].id : null;
    const unavailable = scan && scan !== 'ready';
    const options = profiles.map(({id, installed}) => ({
        value: id, label: id + (installed == null ? ' · Extension status unknown'
            : installed ? ' · Playwright installed' : ' · Extension not detected')
    }));
    if (!options.some(item => item.value === profile)) options.push({value: profile, label: profile + ' · Not detected'});
    return <>
        {unavailable ? <Callout className={styles.info} intent="warning" title={scan === 'denied' ? 'Chrome profile access blocked' :
            scan === 'missing' ? 'Chrome profiles not found' : 'Chrome profiles unavailable'}>
            <p>{scan === 'denied' ? 'Allow FDO to check the Chrome data folder for profile names and the Playwright extension. The folder will open for approval.' :
                'Open Chrome and create or sign in to a profile, then refresh AI Extensions.'}</p>
            {scan === 'denied' && <Button icon="folder-open" text="Allow Chrome profile access" disabled={disabled} onClick={allowChromeProfiles}/>}
        </Callout> : <FormGroup label="Chrome profile" labelFor={id + '-profile'}
            helperText="Choose the profile that contains the tab and the Playwright extension. Changing profiles removes the previous profile’s token when saved.">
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
        <p className={styles.note}>Use a trusted Playwright MCP command. Playwright passes a saved token to Chrome in its extension launch URL.</p>
    </>;
}
