import React from 'react';
import {fireEvent, render, screen, waitFor, act} from '@testing-library/react';
import {CreatePluginDialog} from '../../src/components/CreatePluginDialog';

test('an incompatible folder preview shows supported versions and disables installation', async () => {
    window.electron.system.openFileDialog = jest.fn(async () => '/tmp/versioned-plugin');
    window.electron.plugin.inspectFolder = jest.fn(async () => ({success: true, token: 'preview', proposedId: 'future-tools',
        metadata: {name: 'Future tools', version: '1.0.0'}, hasCompiled: true, hasSource: false,
        compatibility: {status: 'incompatible', supportedFdo: '>=99.0.0', summary: 'This plugin cannot run on this FDO installation.',
            issues: ['Requires FDO >=99.0.0'], remediation: 'Install a supported FDO version.'}}));
    render(<CreatePluginDialog show close={() => {}}/>);
    fireEvent.click(screen.getByRole('button', {name: 'Select folder'}));
    expect(await screen.findByText('Supported FDO: >=99.0.0')).toBeVisible();
    expect(screen.getByRole('button', {name: 'Install compiled plugin'})).toBeDisabled();
});

beforeEach(() => {
    localStorage.clear();
    window.electron.plugin = {...window.electron.plugin, getAll: jest.fn(async () => ({success: true, plugins: []}))};
    window.electron.system = {...window.electron.system, openEditorWindow: jest.fn()};
});

test('requires a name and passes the selected starter to the real creation bridge', async () => {
    window.electron.system = {...window.electron.system, openEditorWindow: jest.fn()};
    const close = jest.fn();
    const {rerender} = render(<CreatePluginDialog show close={close}/>);
    expect(screen.getByRole('button', {name: 'Open editor · Blank'})).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Name'), {target: {value: '  Team Tools  '}});
    fireEvent.click(screen.getByRole('button', {name: 'Service monitor template'}));
    expect(screen.getByRole('button', {name: 'Service monitor template'})).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(screen.getByRole('button', {name: 'Open editor · Service monitor'})).toBeEnabled());
    fireEvent.click(screen.getByRole('button', {name: 'Open editor · Service monitor'}));
    await waitFor(() => expect(window.electron.system.openEditorWindow).toHaveBeenCalledWith({name: 'Team Tools', template: 'service'}));
    expect(close).toHaveBeenCalledTimes(1);
    rerender(<CreatePluginDialog show={false} close={close}/>);
    rerender(<CreatePluginDialog show close={close}/>);
    expect(screen.getByLabelText('Name')).toHaveValue('');
    expect(screen.getByRole('button', {name: 'Blank template'})).toHaveAttribute('aria-pressed', 'true');
});

test('shows inline format and normalized duplicate errors while typing', async () => {
    window.electron.plugin.getAll.mockResolvedValue({success: true, plugins: [{id: 'team-tools', metadata: {name: 'Team Tools'}}]});
    render(<CreatePluginDialog show close={() => {}}/>);
    const name = screen.getByLabelText('Name');
    fireEvent.change(name, {target: {value: '../bad'}});
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('status')).toHaveTextContent('Start with a letter or number');
    fireEvent.change(name, {target: {value: 'TEAM.Tools'}});
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('already uses this name'));
    expect(screen.getByRole('button', {name: 'Open editor · Blank'})).toBeDisabled();
    fireEvent.change(name, {target: {value: 'Fresh Tools'}});
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Name is available'));
    expect(screen.getByRole('status')).toHaveTextContent('Plugin ID: fresh-tools');
    expect(screen.getByRole('button', {name: 'Open editor · Blank'})).toBeEnabled();
});
test('saved workspace cannot be overwritten but can be explicitly resumed', async () => {
    localStorage.setItem('sandbox_saved-tools', 'existing-work');
    render(<CreatePluginDialog show close={() => {}}/>);
    fireEvent.change(screen.getByLabelText('Name'), {target: {value: 'Saved Tools'}});
    await waitFor(() => expect(screen.getByRole('button', {name: 'Resume saved workspace'})).toBeEnabled());
    expect(screen.getByRole('button', {name: 'Open editor · Blank'})).toBeDisabled();
    fireEvent.click(screen.getByRole('button', {name: 'Resume saved workspace'}));
    await waitFor(() => expect(window.electron.system.openEditorWindow).toHaveBeenCalledWith({name: 'Saved Tools'}));
    expect(localStorage.getItem('sandbox_saved-tools')).toBe('existing-work');
});
test('failed checks are retryable and the submit recheck catches a newly installed collision', async () => {
    window.electron.plugin.getAll.mockRejectedValueOnce(new Error('offline'));
    render(<CreatePluginDialog show close={() => {}}/>);
    fireEvent.change(screen.getByLabelText('Name'), {target: {value: 'New Tools'}});
    fireEvent.click(await screen.findByRole('button', {name: 'Retry name check'}));
    await waitFor(() => expect(screen.getByRole('button', {name: 'Open editor · Blank'})).toBeEnabled());
    window.electron.plugin.getAll.mockResolvedValue({success: true, plugins: [{id: 'new-tools'}]});
    fireEvent.click(screen.getByRole('button', {name: 'Open editor · Blank'}));
    await waitFor(() => expect(screen.getByRole('button', {name: 'Open existing plugin'})).toBeVisible());
    expect(window.electron.system.openEditorWindow).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', {name: 'Open existing plugin'}));
    await waitFor(() => expect(window.electron.system.openEditorWindow).toHaveBeenCalledWith({name: 'new-tools'}));
});
test('a late check cannot open an editor after the dialog closes', async () => {
    render(<CreatePluginDialog show close={() => {}}/>);
    fireEvent.change(screen.getByLabelText('Name'), {target: {value: 'New Tools'}});
    await waitFor(() => expect(screen.getByRole('button', {name: 'Open editor · Blank'})).toBeEnabled());
    let finish;
    window.electron.plugin.getAll.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    fireEvent.click(screen.getByRole('button', {name: 'Open editor · Blank'}));
    fireEvent.click(screen.getByRole('button', {name: 'Close'}));
    await act(async () => finish({success: true, plugins: []}));
    expect(window.electron.system.openEditorWindow).not.toHaveBeenCalled();
});

test('safely releases an undeployed draft with a recoverable archive and blocks release while an editor is open', async () => {
    localStorage.setItem('sandbox_saved-tools', 'original-work');
    window.electron.plugin.checkDraftRelease = jest.fn().mockResolvedValueOnce({success: false, error: 'Close the editor first.'}).mockResolvedValue({success: true});
    render(<CreatePluginDialog show close={() => {}}/>);
    fireEvent.change(screen.getByLabelText('Name'), {target: {value: 'Saved Tools'}});
    await waitFor(() => expect(screen.getByRole('button', {name: 'Safe release ID'})).toBeEnabled());
    fireEvent.click(screen.getByRole('button', {name: 'Safe release ID'}));
    expect(await screen.findByText('Close the editor first.')).toBeVisible();
    expect(localStorage.getItem('sandbox_saved-tools')).toBe('original-work');
    fireEvent.click(screen.getByRole('button', {name: 'Safe release ID'}));
    await waitFor(() => expect(screen.getByRole('button', {name: 'Open editor · Blank'})).toBeEnabled());
    expect(localStorage.getItem('sandbox_saved-tools')).toBeNull();
    fireEvent.click(screen.getByText('Archived drafts (1)'));
    fireEvent.click(screen.getByRole('button', {name: /Restore draft/}));
    await waitFor(() => expect(localStorage.getItem('sandbox_saved-tools')).toBe('original-work'));
});

test('inspects a source folder and awaits successful build/import instead of submitting source as a runtime', async () => {
    window.electron.system.openFileDialog = jest.fn(async () => {
        // Returning from the native picker focuses the parent window; that must
        // not invalidate the inspection request that opened it.
        window.dispatchEvent(new Event('focus'));
        return '/fixture';
    });
    window.electron.plugin.inspectFolder = jest.fn().mockResolvedValue({success: true, token: 'preview', proposedId: 'source-tools', publishing: {valid: false, errors: ['DANGEROUS_RUNTIME_API: view.ts:1:1']}, metadata: {name: 'Source Tools'}, hasSource: true, hasCompiled: false, fileCount: 3, sourceEntry: 'index.ts'});
    let finish;
    window.electron.plugin.installFolder = jest.fn(() => new Promise(resolve => {finish = resolve;}));
    const close = jest.fn(); render(<CreatePluginDialog show close={close}/>);
    expect(screen.queryByLabelText(/download from URL/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: 'Select folder'}));
    const install = await screen.findByRole('button', {name: 'Build and install plugin'});
    expect(screen.getByText(/Registry source check failed/)).toBeInTheDocument();
    await waitFor(() => expect(install).toBeEnabled());
    fireEvent.click(install);
    await waitFor(() => expect(window.electron.plugin.installFolder).toHaveBeenCalledWith({token: 'preview', id: 'source-tools', mode: 'build'}));
    expect(close).not.toHaveBeenCalled();
    await act(async () => finish({success: false, error: 'Build dependency missing'}));
    expect(await screen.findByRole('alert')).toHaveTextContent('Build dependency missing');
    expect(close).not.toHaveBeenCalled();
});

test.each([true,false])('folder replacement checks GitOps paused state (%s) against the declared ID', async paused => {
    const plugin = {id:'gitops_source_userscript-studio',home:'/installed',metadata:{name:'Userscript Studio',version:'1.0.0'},
        gitops:{sourceId:'source',declaredId:'userscript-studio',paused}};
    window.electron.plugin.getAll.mockResolvedValue({plugins:[plugin]});
    window.electron.system.openFileDialog = jest.fn(async () => '/studio');
    window.electron.plugin.inspectFolder = jest.fn(async () => ({success:true,token:'studio-preview',proposedId:'userscript-studio',
        metadata:{name:'Userscript Studio'},hasSource:true,hasCompiled:true,signed:false,sourceEntry:'index.ts',fileCount:5}));
    window.electron.plugin.installFolder = jest.fn();
    render(<CreatePluginDialog show close={jest.fn()}/>);
    fireEvent.click(screen.getByRole('button',{name:'Select folder'}));
    const review = await screen.findByRole('button',{name:'Review replacement'});
    if (!paused) {
        expect(review).toBeDisabled();
        expect(screen.getByText(/Pause GitOps sync for this plugin/)).toBeVisible();
        return;
    }
    expect(review).toBeEnabled();
    fireEvent.click(review);
    expect(await screen.findByText('GitOps sync stays paused')).toBeVisible();
    window.electron.plugin.getAll.mockResolvedValue({plugins:[{...plugin,gitops:{...plugin.gitops,paused:false}}]});
    fireEvent.click(screen.getByRole('button',{name:'Replace plugin'}));
    expect(await screen.findByText(/Pause GitOps sync for this plugin/)).toBeVisible();
    expect(window.electron.plugin.installFolder).not.toHaveBeenCalled();
});
