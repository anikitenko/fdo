import React from 'react';
import {Button, FormGroup, HTMLSelect, InputGroup} from '@blueprintjs/core';
import * as styles from './AIExtensionsPanel.module.css';

export default function PlaywrightFields({id, profiles = [], profile, onProfile, token, onToken, saved, disabled}) {
    const options = profiles.map(({id, installed}) => ({
        value: id, label: installed ? id + ' · Playwright installed' : id + ' · Extension not detected'
    }));
    if (!options.some(item => item.value === profile)) options.push({value: profile, label: profile});
    return <>
        <FormGroup label="Chrome profile" labelFor={id + '-profile'}
            helperText="Choose the profile that contains the tab and the Playwright extension. Changing profiles removes the previous profile’s token when saved.">
            <HTMLSelect fill id={id + '-profile'} options={options} value={profile} disabled={disabled}
                onChange={event => onProfile(event.target.value)}/>
        </FormGroup>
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
