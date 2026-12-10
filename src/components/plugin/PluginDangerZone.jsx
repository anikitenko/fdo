import React, {useId, useRef, useState} from 'react';
import {Button, Callout, Card, Classes, Dialog, FormGroup, InputGroup} from '@blueprintjs/core';
import {operationError, pluginDisplayName} from '../../utils/desktop/notificationContent';
import * as styles from '../css/ManagePluginsDialog.module.css';

export default function PluginDangerZone({plugin, onRemoved}) {
    const id = useId();
    const name = pluginDisplayName(plugin);
    const [open, setOpen] = useState(false);
    const [confirmation, setConfirmation] = useState('');
    const [removing, setRemoving] = useState(false);
    const [error, setError] = useState('');
    const inFlight = useRef(false);
    const confirmed = confirmation.trim() === name;

    const remove = async event => {
        event.preventDefault();
        if (!confirmed || plugin.gitops || inFlight.current) return;
        inFlight.current = true;
        setRemoving(true);
        setError('');
        try {
            const result = await window.electron.plugin.remove(plugin.id);
            if (!result?.success) {
                setError(operationError(`Could not remove ${name}`, result?.error || 'FDO could not complete the uninstall.', 'Review the error and try again.'));
                return;
            }
        } catch (failure) {
            setError(operationError(`Could not remove ${name}`, failure.message, 'Review the error and try again.'));
            return;
        } finally {
            inFlight.current = false;
            setRemoving(false);
        }
        setOpen(false);
        onRemoved(plugin);
    };

    return <Card className={`${styles['operations-card']} ${styles['danger-zone']}`}>
        <section aria-labelledby={id + '-title'}>
            <header className={styles['operations-header']}>
                <div>
                    <h3 id={id + '-title'}>Danger zone</h3>
                    <p className="bp6-text-muted">Permanent changes to this installation.</p>
                </div>
            </header>
            <div className={styles['danger-action']}>
                <div>
                    <h4>Uninstall this plugin</h4>
                    <p>{plugin.gitops
                        ? 'This installation is managed by GitOps. Remove the plugin from its collection manifest and synchronize. To delete it locally, first remove the repository subscription in Settings → GitOps to detach it from the collection.'
                        : 'Stops the worker and deletes the installed plugin, its editor snapshots, and its saved credentials and SSH profiles.'}</p>
                </div>
                <Button text="Remove plugin" icon="trash" intent="danger" variant="outlined" disabled={!!plugin.gitops}
                    onClick={() => {setConfirmation(''); setError(''); setOpen(true);}}/>
            </div>
        </section>
        <Dialog title={`Remove ${name}?`} icon="trash" isOpen={open}
            isCloseButtonShown={!removing} canEscapeKeyClose={!removing} canOutsideClickClose={false}
            onClose={() => {if (!inFlight.current) setOpen(false);}}>
            <form onSubmit={remove}>
                <div className={Classes.DIALOG_BODY}>
                    <p>This permanently removes the installed plugin, its editor snapshots, and its saved credentials and SSH profiles. Export the plugin first if you need a copy of its files.</p>
                    <FormGroup label={<>Type <strong>{name}</strong> to confirm removal</>} labelFor={id + '-confirm'}>
                        <InputGroup id={id + '-confirm'} value={confirmation} disabled={removing}
                            onChange={event => setConfirmation(event.target.value)} spellCheck={false} autoComplete="off"/>
                    </FormGroup>
                    {error && <Callout intent="danger" role="alert">{error}</Callout>}
                </div>
                <div className={Classes.DIALOG_FOOTER}>
                    <div className={Classes.DIALOG_FOOTER_ACTIONS}>
                        <Button type="button" text="Cancel" disabled={removing} onClick={() => setOpen(false)}/>
                        <Button type="submit" text="Permanently remove plugin" intent="danger" disabled={!confirmed || !!plugin.gitops} loading={removing}/>
                    </div>
                </div>
            </form>
        </Dialog>
    </Card>;
}
