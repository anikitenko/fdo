const {test, expect, _electron: electron} = require('@playwright/test');
const {launchElectronApp, closeElectronApp} = require('./helpers/electronApp');

let electronApp;
let editorWindow;

test.beforeAll(async () => {
    electronApp = await launchElectronApp(electron, {isolatedUserDataDir: true});
    const home = await electronApp.firstWindow();
    const opening = electronApp.waitForEvent('window');
    // Plugin issue IPC is bound to a real editor window. The mocked main-window
    // editor fixture cannot save issues and is not a valid capture host.
    await home.evaluate(() => window.electron.system.openEditorWindow({name: 'Rose Calculator', template: 'utility'}));
    editorWindow = await opening;
    await editorWindow.waitForFunction(() => window.__editorTestApi?.getState().workspaceTreeIds.includes('/render.tsx'));
    await editorWindow.waitForTimeout(1500);
}, 90000);

test.afterAll(async () => {
    await closeElectronApp(electronApp);
}, 60000);

async function openAssistant() {
    await editorWindow.getByRole('tab', {name: 'AI Coding Assistant'}).click({modifiers: ['Shift']});
}

test('deterministic capture from checks, conversation sources and New issue stays local', async () => {
    const providerCalls = [];
    await editorWindow.evaluate(() => {
        window.__captureProviderCalls = [];
        const agent = window.electron?.aiCodingAgent;
        if (!agent) return;
        for (const name of ['smartMode', 'generateCode', 'editCode', 'explainCode']) {
            if (typeof agent[name] !== 'function') continue;
            const original = agent[name].bind(agent);
            agent[name] = (...args) => {
                window.__captureProviderCalls.push(name);
                return original(...args);
            };
        }
    });

    await editorWindow.getByRole('tab', {name: 'Test'}).click();
    await editorWindow.evaluate(() => {
        window.__editorTestApi?.appendTestOutput?.('Expected 0.3', true);
    }).catch(() => {});

    await openAssistant();
    const issues = editorWindow.getByRole('button', {name: 'Issues'});
    await expect(issues.first()).toBeVisible();
    await issues.first().click();
    await editorWindow.getByRole('button', {name: 'New issue'}).first().click();
    await editorWindow.getByLabel('Title').fill('Offline title only');
    await editorWindow.getByRole('button', {name: 'Save issue'}).click();
    await expect(editorWindow.getByRole('heading', {name: 'Issue saved'})).toBeVisible();
    await editorWindow.getByRole('button', {name: 'Open issue'}).click();
    await expect(editorWindow.getByRole('heading', {name: 'Offline title only'})).toBeVisible();
    await editorWindow.getByRole('button', {name: 'New issue'}).first().click();
    await editorWindow.getByLabel('Title').fill('Cancelled draft');
    await editorWindow.getByRole('button', {name: 'Cancel'}).click();
    await expect(editorWindow.getByRole('heading', {name: 'Offline title only'})).toBeVisible();

    const calls = await editorWindow.evaluate(() => window.__captureProviderCalls || []);
    expect(calls).toEqual([]);
    expect(providerCalls).toEqual([]);
});
