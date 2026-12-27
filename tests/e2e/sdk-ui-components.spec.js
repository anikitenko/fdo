const {test, expect, _electron: electron} = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {launchElectronApp, closeElectronApp, dismissBlueprintOverlays} = require('./helpers/electronApp');
const {deploySdkExample, selectPluginOpen, removePlugin} = require('./helpers/sdkExamples');

const motionBundle=require('esbuild').buildSync({entryPoints:['src/utils/plugins/authoring/liveUi/sdkComponentMotion.js'],bundle:true,platform:'node',format:'cjs',write:false}).outputFiles[0].text;
const motionModule={exports:{}};
new Function('module','exports',motionBundle)(motionModule,motionModule.exports);
const {sdkMotionStyle}=motionModule.exports;

const source = `import {FDO_SDK, defineRenderOnLoadActions} from '@anikitenko/fdo-sdk';
import {DOM, createDialog, createConfirmationDialog, createPopover, createProgressBar, createToast, createInlineAlert, createToastRegion, createAsyncActionButton, createTabs, createDisclosure, createAccordion} from '@anikitenko/fdo-sdk/ui';
class ComponentPlugin extends FDO_SDK {
    private revision = "";
    get metadata(){return {name:'sdk-ui-components',version:'1.0.0',author:'FDO',description:'SDK UI integration',icon:'application'};}
    init(){}
    render(){
        this.revision += "x";
        const dom = new DOM().collectStylesFrom();
        const element = dom.createElement.bind(dom);
        const group = (name, body) => element('div',{class:name},body);
        const button = (id,label) => element('button',{id,type:'button'},label);
        const activity = element('section',{class:'panel'},
            group('row',element('h2',{},'Activity') + createInlineAlert(dom,{id:'inline-feedback',message:'Ready'})) +
            group('stack',
                element('div',{},group('row','Upload progress' + element('strong',{},'20%')) +
                    createProgressBar(dom,{id:'progress',label:'Upload progress',value:20})) +
                createToast(dom,{id:'toast-feedback',message:'Saving preview',progress:{label:'Saved progress',value:65}}) +
                createToastRegion(dom,{id:'notifications',label:'Notifications',
                    body:createToast(dom,{id:'queued-notice',message:'Next build queued'})})));
        const settings = element('section',{class:'panel'},element('h2',{},'Preferences') +
            createTabs(dom,{id:'settings-tabs',label:'Settings panels',items:[
                {key:'one',label:'General',body:element('p',{},'Manage updates and notifications.')},
                {key:'two',label:'Advanced',body:element('p',{},'Configure keyboard and focus behavior.')}
            ]}) +
            createDisclosure(dom,{id:'native-details',title:'More details',body:'Updates appear in Activity.'}) +
            createAccordion(dom,{id:'sections',label:'Preferences',items:[
                {key:'first',title:'Keyboard shortcuts',body:'Use the arrow keys to switch tabs.'},
                {key:'second',title:'Dialog focus',body:'Press Escape to return to the button that opened the dialog.'}
            ]}));
        const interactions = element('section',{class:'panel tools'},element('h2',{},'Interactions') +
            group('controls', group('field',element('label',{for:'autofocus-probe'},'Name') +
                element('input',{id:'autofocus-probe',placeholder:'Preview name',autofocus:true})) +
                button('open-dialog','Open dialog') + button('open-confirm','Open confirmation') +
                button('open-popover','Open popover') +
                createAsyncActionButton(dom,{id:'async-work',label:'Run action',pendingLabel:'Running…',successLabel:'Done'})));
        const gallery = group('layout',group('eyebrow','FDO SDK') + element('h1',{},'Component gallery') +
            group('grid',activity + settings) + interactions);
        const style = dom.createClassFromStyle(${JSON.stringify(require('../fixtures/sdk-ui-gallery.cjs'))});
        return dom.renderHTML(dom.createElement('main',{class:style,'data-revision':this.revision},gallery + createDialog(dom,{id:'dialog',title:'SDK settings',options:{style:{'&':${JSON.stringify(sdkMotionStyle('fdo.dialog','scale',800,'ease-out'))}}},body:dom.createElement('input',{'aria-label':'Setting',autofocus:true})}) + createConfirmationDialog(dom,{id:'confirmation',title:'Confirm operation',options:{style:{'&':${JSON.stringify(sdkMotionStyle('fdo.confirmation-dialog','fade',800,'ease-out'))}}}}) + createPopover(dom,{id:'popover',title:'SDK details',body:'Popover body',options:{style:{'&':${JSON.stringify(sdkMotionStyle('fdo.popover','slide',800,'ease-out'))}}}})));
    }
    renderOnLoad(){return defineRenderOnLoadActions({lifecycleKey:'sdk-ui-test',language:'typescript',handlers:{dialog:({element})=>{window.__sdkUiTest.clicked=true;window.__sdkUiTest.controllers[0].open(element);}},bindings:[{selector:'#open-dialog',event:'click',handler:'dialog'}],setup:async()=>{
        const ui = await window.loadFdoUi();
        const state = window.__sdkUiTest || (window.__sdkUiTest = {setups:0, cleanups:[], calls:0});
        state.setups++;
        try {
        const dialog = document.querySelector('#dialog');
        const confirmation = document.querySelector('#confirmation');
        const popover = document.querySelector('#popover');
        const anchor = document.querySelector('#open-popover');
        const controllers = [ui.mountDialog(dialog),ui.mountConfirmationDialog(confirmation,{onConfirm:({signal})=>{state.calls++;state.signal=signal;return new Promise(resolve=>{state.resolve=resolve;});}}),ui.mountPopover(popover,{anchor})];
        state.controllers=controllers;
        const extra=[ui.mountProgressBar(document.querySelector('#progress')),ui.mountToast(document.querySelector('#toast-feedback')),ui.mountInlineAlert(document.querySelector('#inline-feedback')),ui.mountToastRegion(document.querySelector('#notifications'),{maxVisible:1,maxQueued:1}),ui.mountAsyncActionButton(document.querySelector('#async-work'),{onAction:({signal})=>{state.actionCalls=(state.actionCalls || 0)+1;state.actionSignal=signal;return new Promise(resolve=>{state.actionResolve=resolve;});}}),ui.mountTabs(document.querySelector('#settings-tabs')),ui.mountDisclosure(document.querySelector('#native-details')),ui.mountAccordion(document.querySelector('#sections'))];
        state.extra=extra;extra[1].show();extra[3].enqueue(document.querySelector('#queued-notice'));
        // Omit explicit extra.destroy(): FDO's view owner must release these too.

        const listeners = ['open-confirm','open-popover'].map((id,index)=>{const button=document.getElementById(id);const click=()=>controllers[index+1].open(button);button.addEventListener('click',click);return ()=>button.removeEventListener('click',click);});
        return ()=>{state.cleanups.push({connected:dialog.isConnected});listeners.forEach(dispose=>dispose());controllers.forEach(controller=>controller.destroy());};
        } catch(error) {state.error=String(error);throw error;}
    }});}
}
new ComponentPlugin();`;

test('bundled frontend UI mounts under plugin CSP, restores focus and disposes pending controllers before rerender', async () => {
    test.setTimeout(120000);
    const app = await launchElectronApp(electron, {isolatedUserDataDir: true});
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fdo-sdk-ui-'));
    const pluginName = 'sdk-ui-components';
    try {
        const page = await app.firstWindow();
        const autofocusWarnings = [];
        page.on('console',message=>{if (/Blocked autofocusing/i.test(message.text())) autofocusWarnings.push(message.text());});
        const errors = [];
        page.on('console', message => {if (message.type() === 'error') errors.push(message.text());});
        page.on('pageerror', error => errors.push(error.message));
        const build = await page.evaluate(latestContent => window.electron.plugin.build({latestContent}), {'/index.ts': source, '/package.json': JSON.stringify({name:'sdk-ui-components',version:'1.0.0',author:'FDO',description:'SDK components',main:'index.ts'})});
        expect(build.success, build.error).toBe(true);
        fs.writeFileSync(path.join(root, 'index.ts'), source);
        const compiledContent = build.files.outputFiles.find(file => !file.path.endsWith('.map')).text;
        // Set before activation creates the iframe: changing sandbox flags on
        // an already-loaded document does not change that document's origin.
        await page.evaluate(()=>{window.__E2E__ = false;});
        await deploySdkExample(page, {absPath:path.join(root,'index.ts'),relativePath:'sdk-ui-components'}, {pluginName,compiledContent});
        await selectPluginOpen(page, pluginName);
        await expect(page.locator(`iframe[data-plugin-id="${pluginName}"]`)).toHaveAttribute('sandbox','allow-scripts');
        const frame = page.frameLocator(`iframe[data-plugin-id="${pluginName}"]`);
        try {await expect.poll(()=>frame.locator('main').evaluate(()=>window.__sdkUiTest?.setups)).toBeGreaterThanOrEqual(1);}
        catch(error) {
            // Console output misses utility-process failures. Preserve the host's
            // unload reason and worker stderr before cleanup removes the plugin.
            const trace = await page.evaluate(id => window.electron.plugin.getLogTrace(id, {maxLifecycleEvents: 40}), pluginName)
                .catch(diagnosticError => ({error: diagnosticError.message}));
            throw new Error(error.message + '\nConsole: ' + errors.join(' | ') + '\nPlugin runtime: ' + JSON.stringify(trace));
        }
        await expect(async () => {
            await dismissBlueprintOverlays(page);
            await expect(page.locator('.bp6-toast:visible')).toHaveCount(0,{timeout:500});
        }).toPass({timeout:8000});
        await expect(frame.locator('[autofocus]')).toHaveCount(0);
        // Parallel Electron workers share one OS foreground window. Verify
        // the entire DOM focus chain without requiring OS foreground ownership.
        const expectPluginFocus = async target => {
            await expect.poll(() => page.locator('iframe[data-plugin-id="sdk-ui-components"]')
                .evaluate(node => node.ownerDocument.activeElement === node)).toBe(true);
            await expect.poll(() => target.evaluate(node => node.ownerDocument.activeElement === node)).toBe(true);
        };
        await page.bringToFront();
        const probe = frame.getByRole('textbox',{name:'Name',exact:true});
        await probe.evaluate(node=>node.focus());
        await expectPluginFocus(probe);
        expect(autofocusWarnings).toEqual([]);
        await expect(frame.locator('.panel')).toHaveCount(3);
        const preview = page.locator('iframe[data-plugin-id="sdk-ui-components"]');
        const capture = process.env.FDO_GALLERY_CAPTURE === '1';
        const capturePath = name => path.join(__dirname,'../../docs/assets/sdk-gallery',name+'.png');
        const checkLayout = async () => {
            expect(await frame.locator('#autofocus-probe').evaluate(node => node.clientWidth)).toBeGreaterThan(130);
            expect(await frame.locator('main').evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
        };
        await checkLayout();
        if (capture) {
            await page.emulateMedia({colorScheme:'light'});
            await preview.screenshot({path:capturePath('light'),scale:'css'});
        }
        const originalStyle = await preview.getAttribute('style');
        const viewport = await page.evaluate(()=>({width:innerWidth,height:innerHeight}));
        try {
            await page.emulateMedia({colorScheme:'dark'});
            await preview.evaluate(node => {
                for (const [key,value] of Object.entries({flex:'none',width:'360px','min-width':'360px',
                    'max-width':'360px'}))
                    node.style.setProperty(key,value,'important');
            });
            await expect.poll(()=>frame.locator('main').evaluate(node=>node.clientWidth)).toBeLessThanOrEqual(360);
            await checkLayout();
            const submit = frame.getByRole('button',{name:'Run action', exact:true});
            await expect(submit).toBeVisible();
            expect(await submit.evaluate(node => node.offsetWidth)).toBeGreaterThan(260);
            if (capture) {
                const height = await frame.locator('main').evaluate(node => node.scrollHeight);
                await page.setViewportSize({...viewport,height:viewport.height+height});
                await preview.evaluate((node,height) => {
                    node.style.setProperty('height',height+'px','important');
                    node.style.setProperty('max-height',height+'px','important');
                },height);
                await preview.screenshot({path:capturePath('dark-narrow'),scale:'css'});
            }
        } finally {
            await preview.evaluate((node,initial)=>initial===null ? node.removeAttribute('style') : node.setAttribute('style',initial),originalStyle);
            if (capture) await page.setViewportSize(viewport);
            await page.emulateMedia({colorScheme:null});
        }
        const initialSetups = await frame.locator('main').evaluate(()=>window.__sdkUiTest.setups);
        const initialCleanups = await frame.locator('main').evaluate(()=>window.__sdkUiTest.cleanups.length);
        const diagnostics = await frame.locator('main').evaluate(()=>({error:window.__sdkUiTest.error,controllers:window.__sdkUiTest.controllers?.length,states:window.__sdkUiTest.controllers?.map(c=>c.getState())}));
        expect(diagnostics, JSON.stringify(diagnostics)).toMatchObject({controllers:3});
        // The entire transition can finish between a Playwright click and the
        // next IPC round trip. Observe the opening event on the exact target.
        await frame.locator('main').evaluate(root => {
            const fades = window.__sdkUiTest.fades = new WeakSet();
            root.addEventListener('transitionstart', event => {
                if (event.propertyName === 'opacity' && !event.pseudoElement) fades.add(event.target);
            });
        });
        const expectFade = locator => expect.poll(() => locator.evaluate(node => window.__sdkUiTest.fades.has(node))).toBe(true);
        const dialog = frame.getByRole('dialog', {name:'SDK settings'});
        await frame.getByRole('button',{name:'Open dialog',exact:true}).click();
        await expect(dialog).toBeVisible();
        await expectFade(dialog);
        expect(await dialog.evaluate(node=>node.contains(document.activeElement))).toBe(true);
        await dialog.press('Escape'); await expect(dialog).toBeHidden();
        await expectPluginFocus(frame.getByRole('button',{name:'Open dialog',exact:true}));
        await frame.getByRole('button',{name:'Open popover',exact:true}).click();
        await expect(frame.getByRole('region',{name:'SDK details'})).toBeVisible();
        await expectFade(frame.getByRole('region',{name:'SDK details'}));
        await frame.getByRole('region',{name:'SDK details'}).press('Escape');
        await expect(frame.getByRole('region',{name:'SDK details'})).toBeHidden();
        await expect(frame.locator('#toast-feedback')).toBeVisible();
        await expect(frame.locator('#queued-notice')).toBeVisible();
        await frame.locator('main').evaluate(()=>window.__sdkUiTest.extra[1].setProgress(4,10));
        await expect(frame.getByRole('progressbar',{name:'Saved progress',exact:true})).toHaveAttribute('value','4');
        await expect(frame.getByRole('progressbar',{name:'Saved progress',exact:true})).toHaveAttribute('max','10');
        expect(await frame.locator('main').evaluate(()=>window.__sdkUiTest.extra.length)).toBe(8);
        await frame.getByRole('tab',{name:'General',exact:true}).focus();
        await frame.getByRole('tab',{name:'General',exact:true}).press('ArrowRight');
        await expect(frame.getByRole('tab',{name:'Advanced',exact:true})).toHaveAttribute('aria-selected','true');
        await expect(frame.getByText('Configure keyboard and focus behavior.',{exact:true})).toBeVisible();
        await frame.getByText('More details',{exact:true}).click();
        await expect(frame.getByText('Updates appear in Activity.',{exact:true})).toBeVisible();
        await frame.getByRole('button',{name:'Run action',exact:true}).click();
        expect(await frame.locator('main').evaluate(()=>{const state=window.__sdkUiTest;state.extra[4].run();return state.actionCalls;})).toBe(1);
        await expect(frame.locator('#async-work')).toHaveAttribute('aria-busy','true');
        await frame.getByRole('button',{name:'Open confirmation',exact:true}).click();
        await frame.getByRole('button',{name:'Confirm',exact:true}).click();
        await expect.poll(()=>frame.locator('main').evaluate(()=>window.__sdkUiTest.calls)).toBe(1);
        await expect(frame.getByRole('alertdialog')).toHaveAttribute('aria-busy','true');
        const ownership = await frame.locator('main').evaluate(async()=>{
            const ui=await window.loadFdoUi();
            try {ui.mountDialog(document.body);return false;} catch(error){return error.message.includes('current plugin view');}
        });
        expect(ownership).toBe(true);
        expect(await frame.locator('main').evaluate(()=>{try {return !!window.parent.document.body;} catch(error) {return error.name;}})).toBe('SecurityError');
        await frame.locator('main').evaluate(async()=>{window.__sdkUiTest.previous=window.__sdkUiTest.controllers;window.__sdkUiTest.previousExtra=window.__sdkUiTest.extra;window.__sdkUiTest.previousActionSignal=window.__sdkUiTest.actionSignal;window.__sdkUiTest.previousUi=await window.loadFdoUi();});
        // Changed markup passes through real render IPC without replacing the iframe.
        await page.evaluate(id=>window.electron.plugin.render(id, {replace: true}),pluginName);
        await expect.poll(()=>frame.locator('main').evaluate(()=>window.__sdkUiTest.setups)).toBe(initialSetups + 1);
        const state = await frame.locator('main').evaluate(()=>({cleanups:window.__sdkUiTest.cleanups,aborted:window.__sdkUiTest.signal.aborted,registry:window[Symbol.for('fdo.renderOnLoad.cleanup')].size}));
        expect(state.cleanups).toHaveLength(initialCleanups + 1);
        expect(state.cleanups.every(cleanup=>cleanup.connected)).toBe(true);
        expect(await frame.locator('main').evaluate(()=>window.__sdkUiTest.previousExtra.every(controller=>controller.getState().destroyed) && window.__sdkUiTest.previousExtra[1].getState().progress.destroyed && window.__sdkUiTest.previousActionSignal.aborted)).toBe(true);
        expect(state.aborted).toBe(true); expect(state.registry).toBe(1);
        expect(await frame.locator('main').evaluate(()=>window.__sdkUiTest.previous.every(controller=>controller.getState().destroyed))).toBe(true);
        expect(await frame.locator('main').evaluate(()=>{try {window.__sdkUiTest.previousUi.mountDialog(document.querySelector('#dialog'));return false;} catch(error){return error.message.includes('disposed');}})).toBe(true);
        await frame.locator('main').evaluate(()=>window.__sdkUiTest.resolve());
        await frame.getByRole('button',{name:'Open dialog',exact:true}).click();
        await expect(frame.getByRole('dialog',{name:'SDK settings'})).toBeVisible();
        await frame.getByRole('dialog',{name:'SDK settings'}).press('Escape');
        await page.emulateMedia({reducedMotion:'reduce'});
        await frame.getByRole('button',{name:'Open dialog',exact:true}).click();
        await expect(frame.getByRole('dialog',{name:'SDK settings'})).toHaveCSS('transition-duration','0s');
        expect(await frame.getByRole('dialog',{name:'SDK settings'}).evaluate(node=>node.getAnimations().length)).toBe(0);
        expect(errors.filter(error=>/Content Security Policy|onLoad.*failed|frontend cleanup failed/i.test(error))).toEqual([]);
    } finally {
        const page = await app.firstWindow().catch(()=>null);
        if(page) await removePlugin(page,pluginName).catch(()=>{});
        await closeElectronApp(app); fs.rmSync(root,{recursive:true,force:true});
    }
});
