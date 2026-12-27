import React from 'react';
import {Button, Callout} from '@blueprintjs/core';

export default function CodexSetup({assistant, busy, onCheck, onChoose}) {
    const runtime = assistant.codexRuntime;
    return <Callout title="Local Codex CLI">
        <p>{runtime?.version && !runtime.bundled ? `Installed Codex ${runtime.version}` : runtime?.message || 'Install Codex CLI or choose an existing installation.'}</p>
        <Button text="Installation guide" onClick={() => window.electron.system.openExternal('https://developers.openai.com/codex/cli/')}/>
        <Button text="Test Codex CLI" disabled={busy} onClick={onCheck}/>
        <Button text="Browse for Codex CLI…" disabled={busy} onClick={onChoose}/>
    </Callout>;
}
