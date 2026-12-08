import React from 'react';
import {act,render,screen,fireEvent,waitFor,within} from '@testing-library/react';
import PluginExportDialog from '../../src/components/plugin/PluginExportDialog';
const plugin={id:'plugin-a',name:'Availability'};
const report={contractVersion:'1.0.0',requirements:[],adapters:[],warnings:['Configure cloud access.'],blockers:[]};
beforeEach(()=>{window.electron.settings={certificates:{getSigning:jest.fn().mockResolvedValue([])}};window.electron.plugin={previewExport:jest.fn().mockResolvedValue({success:true,token:'review-token',report}),exportAs:jest.fn().mockResolvedValue({success:true,path:'/tmp/plugin.zip'})};});
test('archive export preserves the plugin format and reports its saved location',async()=>{
    render(<PluginExportDialog plugin={plugin} onClose={jest.fn()}/>);
    await waitFor(()=>expect(screen.getByRole('button',{name:'Export plugin archive'})).toBeEnabled());
    fireEvent.click(screen.getByRole('button',{name:'Export plugin archive'}));
    await waitFor(()=>expect(screen.getByRole('status')).toHaveTextContent('/tmp/plugin.zip'));
    expect(window.electron.plugin.exportAs).toHaveBeenCalledWith('plugin-a',{requestId:expect.any(String),format:'archive',token:undefined});
    expect(window.electron.plugin.previewExport).not.toHaveBeenCalled();
});
test('web export waits for host analysis and uses the reviewed snapshot token',async()=>{
    render(<PluginExportDialog plugin={plugin} onClose={jest.fn()}/>);
    fireEvent.change(screen.getByLabelText('Export format'),{target:{value:'web'}});
    expect(screen.getByRole('button',{name:'Export web application'})).toBeDisabled();
    await screen.findByText('Application conversion prepared');
    fireEvent.click(screen.getByRole('button',{name:'Export web application'}));
    await waitFor(()=>expect(window.electron.plugin.exportAs).toHaveBeenCalledWith('plugin-a',{requestId:expect.any(String),format:'web',token:'review-token'}));
});

test('changing the port invalidates the review and exports only after the selected port is reviewed',async()=>{
    render(<PluginExportDialog plugin={plugin} onClose={jest.fn()}/>);
    fireEvent.change(screen.getByLabelText('Export format'),{target:{value:'web'}});
    await screen.findByText('Application conversion prepared');
    expect(window.electron.plugin.previewExport).toHaveBeenCalledWith('plugin-a',{requestId:expect.any(String),port:8080});
    fireEvent.change(screen.getByLabelText('Container port'),{target:{value:'9090'}});
    expect(screen.getByRole('button',{name:'Export web application'})).toBeDisabled();
    fireEvent.click(screen.getByRole('button',{name:'Review installed version'}));
    await screen.findByText('Application conversion prepared');
    expect(window.electron.plugin.previewExport).toHaveBeenLastCalledWith('plugin-a',{requestId:expect.any(String),port:9090});
    expect(screen.getByRole('button',{name:'Export web application'})).toBeEnabled();
    fireEvent.change(screen.getByLabelText('Container port'),{target:{value:'80'}});
    expect(screen.getByRole('button',{name:'Review installed version'})).toBeDisabled();
    expect(screen.getByRole('button',{name:'Export web application'})).toBeDisabled();
});

test('deployment references open locally, switch platforms, copy commands and return to the export',async()=>{
    window.electron.system={openExternal:jest.fn()};
    const writeText=jest.fn().mockResolvedValue();Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText}});
    render(<PluginExportDialog plugin={plugin} onClose={jest.fn()}/>);
    fireEvent.change(screen.getByLabelText('Export format'),{target:{value:'web'}});
    await screen.findByText('Application conversion prepared');
    fireEvent.click(screen.getByRole('button',{name:'Azure deployment guide'}));
    const guide=screen.getByRole('dialog',{name:'Cloud deployment guide'});
    expect(within(guide).getByRole('region',{name:'Azure Container Apps deployment instructions'})).toHaveTextContent('Storage File Data SMB MI Admin');
    fireEvent.click(within(guide).getAllByRole('button',{name:'Copy code'})[0]);
    await waitFor(()=>expect(writeText).toHaveBeenCalledWith(expect.stringContaining('RG="rg-fdo-plugins"')));
    fireEvent.change(within(guide).getByLabelText('Deployment platform'),{target:{value:'aws'}});
    expect(within(guide).getByRole('region',{name:'AWS ECS Fargate deployment instructions'})).toHaveTextContent('EFS');
    expect(within(guide).getByText(/docs\/AWS_ECS.md/)).toBeVisible();
    fireEvent.change(within(guide).getByLabelText('Deployment platform'),{target:{value:'gcp'}});
    expect(within(guide).getByRole('region',{name:'Google Cloud Run deployment instructions'})).toHaveTextContent('Filestore');
    fireEvent.click(within(guide).getByRole('button',{name:'Copy full guide'}));
    await waitFor(()=>expect(writeText).toHaveBeenLastCalledWith(expect.stringContaining('gcloud run services replace')));
    expect(window.electron.system.openExternal).not.toHaveBeenCalled();
    fireEvent.click(within(guide).getByRole('button',{name:'Close guide'}));
    await waitFor(()=>expect(screen.queryByRole('dialog',{name:'Cloud deployment guide'})).not.toBeInTheDocument());
    expect(screen.getByRole('dialog',{name:'Export As · Availability'})).toBeVisible();
    expect(screen.getByRole('button',{name:'Export web application'})).toBeEnabled();
});
test('conversion blockers keep web export disabled while the report can still be saved',async()=>{
    window.electron.plugin.previewExport.mockResolvedValue({success:true,token:'blocked-review',report:{...report,blockers:['Replace the desktop tray with web controls.']}});
    render(<PluginExportDialog plugin={plugin} onClose={jest.fn()}/>);
    fireEvent.change(screen.getByLabelText('Export format'),{target:{value:'web'}});
    await screen.findByText('Replace the desktop tray with web controls.');
    expect(screen.getByRole('button',{name:'Export web application'})).toBeDisabled();
    fireEvent.click(screen.getByRole('button',{name:'Save conversion report'}));
    await waitFor(()=>expect(window.electron.plugin.exportAs).toHaveBeenCalledWith('plugin-a',{requestId:expect.any(String),format:'report',token:'blocked-review'}));
});

test('Docker review identifies the shared providers that will be packaged',async()=>{
    window.electron.plugin.previewExport.mockResolvedValue({success:true,token:'shared-review',report:{...report,sharedLogic:{providers:[{id:'provider-1',name:'Website Availability Provider'}]}}});
    render(<PluginExportDialog plugin={plugin} onClose={jest.fn()}/>);
    fireEvent.change(screen.getByLabelText('Export format'),{target:{value:'web'}});
    expect(await screen.findByText('Included shared providers')).toBeVisible();
    expect(screen.getByText('Website Availability Provider')).toBeVisible();
    expect(screen.getByText('provider-1')).toBeVisible();
    expect(screen.getByRole('button',{name:'Export web application'})).toBeEnabled();
});
test('failed saves and canceled native dialogs retain the chosen format for retry',async()=>{
    window.electron.plugin.exportAs.mockResolvedValueOnce({success:false,error:'Plugin source changed. Review again.'}).mockResolvedValueOnce({success:true,canceled:true});
    render(<PluginExportDialog plugin={plugin} onClose={jest.fn()}/>);
    await waitFor(()=>expect(screen.getByRole('button',{name:'Export plugin archive'})).toBeEnabled());
    fireEvent.click(screen.getByRole('button',{name:'Export plugin archive'}));
    expect(await screen.findByRole('alert')).toHaveTextContent('Review again');
    await waitFor(()=>expect(screen.getByRole('button',{name:'Export plugin archive'})).toBeEnabled());
    fireEvent.click(screen.getByRole('button',{name:'Export plugin archive'}));
    await waitFor(()=>expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(screen.getByRole('status')).toHaveTextContent('Export canceled.');
});

test('missing exporter support has an owned recovery plan and a work-package path rather than a review loop',async()=>{
    const message='Provide container tools or a remote execution service and remap executable, argument, environment and working-directory policies.';
    window.electron.plugin.previewExport.mockResolvedValue({success:true,token:'migration-token',report:{...report,blockers:[message],adapters:[{id:'process',status:'blocked',description:message}],
        locations:[{file:'/backend.ts',line:207,adapter:'process',symbol:'createScopedProcessExecActionRequest'}],requirements:[{capability:'system.process.exec',adapter:'process',status:'blocked',description:message}]}});
    render(<PluginExportDialog plugin={plugin} onClose={jest.fn()}/>);
    fireEvent.change(screen.getByLabelText('Export format'),{target:{value:'web'}});
    await screen.findByText('Web migration required');
    expect(screen.queryByText(/Resolve the items below/)).not.toBeInTheDocument();
    expect(screen.getByRole('region',{name:'Migration tasks'})).toHaveTextContent('FDO exporter / web backend engineer');
    expect(screen.getByRole('region',{name:'Migration tasks'})).toHaveTextContent('/backend.ts:207');
    expect(screen.getByText(/Reviewing unchanged source will not resolve/)).toBeVisible();
    fireEvent.click(screen.getByRole('button',{name:'Export migration work package'}));
    await waitFor(()=>expect(window.electron.plugin.exportAs).toHaveBeenCalledWith('plugin-a',{requestId:expect.any(String),format:'migration',token:'migration-token'}));
});

test('copying a migration brief does not run an agent or modify grants, and permission review is explicit',async()=>{
    const writeText=jest.fn().mockResolvedValue();Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText}});
    window.electron.plugin.previewExport.mockResolvedValue({success:true,token:'permission-token',report:{...report,blockers:['Capability storage is declared but is not approved for this plugin. Review its grants before exporting.']}});
    const onReviewCapabilities=jest.fn();render(<PluginExportDialog plugin={plugin} onClose={jest.fn()} onReviewCapabilities={onReviewCapabilities}/>);
    fireEvent.change(screen.getByLabelText('Export format'),{target:{value:'web'}});
    await screen.findByText('Web migration required');
    fireEvent.click(screen.getByRole('button',{name:'Copy migration brief'}));
    await waitFor(()=>expect(writeText).toHaveBeenCalledWith(expect.stringContaining('Do not mark the export ready by disabling capabilities')));
    expect(onReviewCapabilities).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'Review capabilities'}));expect(onReviewCapabilities).toHaveBeenCalledTimes(1);
    expect(window.electron.plugin.exportAs).not.toHaveBeenCalled();
});

test('tool choices and authentication setup are visible before saving the application project',async()=>{
    window.electron.plugin.previewExport.mockResolvedValue({success:true,token:'tool-review',report:{...report,toolchain:{baseImage:'node:24-bookworm-slim',tools:[{id:'azure-cli',version:'^2.91.0',installer:{type:'azure-cli'},source:'declared',authentication:{methods:['device-code','managed-identity']}}],unresolved:[{scope:'cloud-tools',reason:'Declare the actual tools.'}],warnings:['Configure tools.']}}});
    render(<PluginExportDialog plugin={plugin} onClose={jest.fn()}/>);
    fireEvent.change(screen.getByLabelText('Export format'),{target:{value:'web'}});
    await screen.findByText('Complete tool requirements before building');
    expect(screen.getByText('azure-cli')).toBeVisible();expect(screen.getByText('^2.91.0')).toBeVisible();expect(screen.getByText(/Authenticate separately: device-code, managed-identity/)).toBeVisible();
    expect(screen.getByRole('button',{name:'Export web application'})).toBeEnabled();
});


test('empty tool requirements explain when setup is optional and open a guided package editor',async()=>{
    window.electron.system={openPluginInEditor:jest.fn().mockResolvedValue({success:true})};
    window.electron.plugin.previewExport.mockResolvedValue({success:true,token:'tools',report:{...report,toolchain:{baseImage:'node:24-bookworm-slim',tools:[],unresolved:[],warnings:[]}}});
    render(<PluginExportDialog plugin={plugin} onClose={jest.fn()}/>);
    fireEvent.change(screen.getByLabelText('Export format'),{target:{value:'web'}});
    await screen.findByText(/No container CLI tools were identified/);
    fireEvent.click(screen.getByText(/Container CLI tools ·/));
    fireEvent.click(screen.getByRole('button',{name:'Edit package.json tool requirements'}));
    await waitFor(()=>expect(window.electron.system.openPluginInEditor).toHaveBeenCalledWith('builtin','plugin-a',{purpose:'deployment-tools'}));
    expect(await screen.findByRole('status')).toHaveTextContent('Opened package.json with container tool setup guidance');
});

test('the ordinary plugin export asks for the imported developer certificate without a manifest form',async()=>{
    window.electron.settings.certificates.getSigning.mockResolvedValue([{id:'developer',kind:'developer',scope:'registry',label:'CN=Developer,O=Example'}]);
    render(<PluginExportDialog plugin={plugin} onClose={jest.fn()}/>);
    await waitFor(()=>expect(screen.getByRole('button',{name:'Export plugin archive'})).toBeEnabled());
    expect(screen.getAllByRole('option').map(option=>option.textContent)).toEqual(['FDO plugin archive (.zip)','Standalone web application / Docker (.zip)']);
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.getByText('Preparing a registry ZIP')).toBeVisible();
    expect(screen.getByText('.fdoignore')).toBeVisible();
    expect(screen.getByText('fdo.publishing.omitPackageFields')).toBeVisible();
    await waitFor(()=>expect(screen.getByRole('button',{name:'Export plugin archive'})).toBeEnabled());
    fireEvent.click(screen.getByRole('button',{name:'Export plugin archive'}));
    expect(await screen.findByRole('dialog',{name:'Select Signing Certificate'})).toBeInTheDocument();
    expect(screen.getByText('Developer')).toBeInTheDocument();
    expect(screen.queryByText('CN=Developer,O=Example')).not.toBeInTheDocument();
    expect(window.electron.plugin.exportAs).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'Use'}));
    await waitFor(()=>expect(window.electron.plugin.exportAs).toHaveBeenCalledWith('plugin-a',{requestId:expect.any(String),format:'archive',token:undefined,signerId:'registry:developer'}));
});

test('export reuses the certificate chooser for root and developer identities and can cancel', async () => {
    window.electron.settings.certificates.getSigning.mockResolvedValue([
        {id:'root-id',scope:'root',label:'Team root'},
        {id:'developer',scope:'registry',kind:'developer',label:'CN=Alex\nO=Team'},
    ]);
    render(<PluginExportDialog plugin={plugin} onClose={jest.fn()}/>);
    await waitFor(()=>expect(screen.getByRole('button',{name:'Export plugin archive'})).toBeEnabled());
    fireEvent.click(screen.getByRole('button',{name:'Export plugin archive'}));
    let chooser = await screen.findByRole('dialog',{name:'Select Signing Certificate'});
    expect(within(chooser).getByText('Team root')).toBeInTheDocument();
    expect(within(chooser).getByText('Alex')).toBeInTheDocument();
    fireEvent.click(within(chooser).getByRole('button',{name:'Close'}));
    await waitFor(()=>expect(screen.getByRole('button',{name:'Export plugin archive'})).toBeEnabled());
    expect(window.electron.plugin.exportAs).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'Export plugin archive'}));
    chooser = await screen.findByRole('dialog',{name:'Select Signing Certificate'});
    fireEvent.click(within(chooser).getAllByRole('button',{name:'Use'})[0]);
    await waitFor(()=>expect(window.electron.plugin.exportAs).toHaveBeenCalledWith('plugin-a', {requestId:expect.any(String),format:'archive',token:undefined,signerId:'Team root'}));
});

test.each([
    ['archive', 'Export plugin archive', 'checking-registry', 'Running registry publishing checks', true],
    ['web', 'Export web application', 'rechecking-review', 'Rechecking the reviewed source', false],
])('shows live %s export progress through the save decision', async (format, button, checkingPhase, checkingLabel, canceled) => {
    let receive, finishReview, finishSave;
    const unsubscribe = jest.fn();
    window.electron.plugin.onExportProgress = jest.fn(callback => {receive = callback; return unsubscribe;});
    window.electron.plugin.previewExport.mockImplementation(() => new Promise(resolve => {finishReview = resolve;}));
    window.electron.plugin.exportAs.mockImplementation(() => new Promise(resolve => {finishSave = resolve;}));
    const {unmount} = render(<PluginExportDialog plugin={plugin} onClose={jest.fn()}/>);
    if (format === 'web') {
        fireEvent.change(screen.getByLabelText('Export format'), {target: {value: 'web'}});
        expect(screen.getByRole('status')).toHaveTextContent('Starting Docker export review');
        const {requestId} = window.electron.plugin.previewExport.mock.calls[0][1];
        act(() => receive({id: plugin.id, requestId, phase: 'building-web'}));
        expect(screen.getByRole('status')).toHaveTextContent('Building the standalone application');
        await act(async () => {finishReview({success: true, token: 'review-token', report});});
    }
    await waitFor(() => expect(screen.getByRole('button', {name: button})).toBeEnabled());
    fireEvent.click(screen.getByRole('button', {name: button}));
    const {requestId} = window.electron.plugin.exportAs.mock.calls[0][1];
    expect(screen.getByRole('status')).toHaveTextContent('Starting export');
    act(() => receive({id: plugin.id, requestId: 'stale', phase: 'waiting-for-save'}));
    expect(screen.getByRole('status')).toHaveTextContent('Starting export');
    act(() => receive({id: plugin.id, requestId, phase: checkingPhase}));
    expect(screen.getByRole('status')).toHaveTextContent(checkingLabel);
    act(() => receive({id: plugin.id, requestId, phase: 'packing-archive'}));
    expect(screen.getByRole('status')).toHaveTextContent('Packaging files');
    act(() => receive({id: plugin.id, requestId, phase: 'waiting-for-save'}));
    expect(screen.getByRole('status')).toHaveTextContent('cancel in the save window');
    if (canceled) {
        await act(async () => {finishSave({success: true, canceled: true});});
        expect(screen.getByRole('status')).toHaveTextContent('Export canceled.');
    } else {
        act(() => receive({id: plugin.id, requestId, phase: 'saving-file'}));
        expect(screen.getByRole('status')).toHaveTextContent('Saving the export');
        await act(async () => {finishSave({success: true, path: '/tmp/application.zip'});});
        expect(screen.getByRole('status')).toHaveTextContent('Saved to /tmp/application.zip');
    }
    unmount();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
});
