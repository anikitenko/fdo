const {test, expect, _electron} = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const {launchElectronApp, closeElectronApp} = require('./helpers/electronApp');
const {publishingFixture} = require('../helpers/publishingFixture');

async function section(page, id, label) {
    const select = page.getByRole('combobox', {name: 'Knowledge section'});
    await expect(page.getByRole('button', {name: 'Back to task'})).toBeVisible();
    if (await select.isVisible()) await select.selectOption(id);
    else await page.getByRole('navigation', {name: 'Knowledge sections'}).getByRole('button', {name: label}).click();
}
async function openMemory(page) {
    await page.getByRole('button', {name: 'Memory & Knowledge', exact: true}).click();
    await section(page, 'memory', 'Workspace memory');
}

test('Memory & Knowledge and revalidation never request inference, experiments or external handoff', async () => {
    const app = await launchElectronApp(_electron, {isolatedUserDataDir: true, offlineRegistry: true, env: {FDO_E2E_LIVE_AI: '0'}});
    try {
        const home = await app.firstWindow();
        await app.evaluate(({ipcMain, shell}) => {
            const mock = (channel, fn) => {
                ipcMain.removeHandler(channel);
                ipcMain.handle(channel, fn);
            };
            mock('settings:ai_assistants:get', () => [{id: 'local', name: 'Local', provider: 'ollama',
                model: 'fixture', purpose: 'coding', default: true}]);
            mock('settings:ai_assistants:get-input-capabilities', () => ({text: true, images: false}));
            const calls = globalThis.memorySideEffects = [];
            for (const action of ['route-judge', 'generate-code', 'edit-code', 'explain-code', 'fix-code',
                'plan-code', 'smart-mode', 'compress-context']) {
                mock('ai-coding-agent:' + action, () => { calls.push(action); return {success: false}; });
            }
            mock('plugin:run-tests', () => { calls.push('tests'); return {success: false}; });
            globalThis.fetch = async () => { calls.push('fetch'); return Response.error(); };
            shell.openExternal = async () => { calls.push('browser'); };
        });
        let network = 0;
        await app.context().route(/^https?:/, route => { network++; return route.abort(); });
        const opening = app.waitForEvent('window');
        await home.evaluate(() => window.electron.system.openEditorWindow({name: 'Local view', template: 'blank'}));
        const editor = await opening;
        await editor.getByRole('tab', {name: 'AI Coding Assistant', exact: true}).click({modifiers: ['Shift']});
        const read = () => editor.evaluate(() => window.electron.aiCodingAgent.memory({op: 'read'}));
        const files = [...Object.entries(publishingFixture()).map(([name, content]) => ({path: '/' + name, content})),
            {path: '/timer.ts', content: 'window.clearTimeout(0)'}];
        // Submit synthetic editor snapshots through real acceptance, checks and
        // readback. Without a gateway dispatch this cannot earn discovery credit.
        const id = await editor.evaluate(async before => {
            const memory = window.electron.aiCodingAgent.memory;
            const state = await memory({op: 'configure', enabled: true, token: (await memory({op: 'read'})).token});
            const {capture} = await memory({op: 'learning', enabled: true, token: state.token});
            const fixed = {...before.at(-1), content: 'clearTimeout(0)'};
            const saved = await memory({op: 'accepted', capture, before, changes: [fixed], task: 'local timer',
                step: 'repair', scoped: true, protectedTests: true});
            const checked = await memory({op: 'checked', capture, id: saved.id, revision: saved.revision,
                checks: {publishing: 'passed'}, rejected: false});
            return (await memory({op: 'applied', capture, id: saved.id, revision: checked.revision,
                files: before.with(-1, fixed)})).id;
        }, files);
        const before = await read();
        expect(before.entries[0].history.at(-1).outcome.claim).toBe('local source pass');
        await openMemory(editor);
        await expect(editor.getByRole('switch', {name: /Record checked AI repairs/})).toBeChecked();
        await section(editor, 'patterns', 'Verified patterns');
        await expect(editor.getByText(/0 subscriptions/).first()).toBeVisible();
        const inspect = () => editor.evaluate(files => window.electron.aiCodingAgent.memory({op: 'memoryEvolution', files}), files);
        const observed = await inspect();
        expect(observed).toMatchObject({version: 1, evaluations: [{id, revalidation: 'historical'}]});
        expect(observed.candidates.flatMap(row => row.roots)).toEqual([]);
        files.at(-1).content += ' ';
        expect(await inspect()).toMatchObject({evaluations: [{id, revalidation: 'required'}]});
        expect((await read()).token).toBe(before.token);
        expect(await app.evaluate(() => globalThis.memorySideEffects)).toEqual([]);
        expect(network).toBe(0);
    } finally { await closeElectronApp(app); }
});

test('local notes stay in the editor, survive reload and can be restored and forgotten', async () => {
    test.setTimeout(120000);
    const app = await launchElectronApp(_electron, {isolatedUserDataDir: true});
    try {
        const home = await app.firstWindow();
        const read = page => page.evaluate(() => window.electron.aiCodingAgent.memory({op: 'read'}));
        expect(await read(home)).toHaveProperty('error');
        const opening = app.waitForEvent('window');
        await home.evaluate(() => window.electron.system.openEditorWindow({name: 'Memory E2E', template: 'blank'}));
        const editor = await opening;
        const panel = editor.getByRole('region', {name: 'Memory & Knowledge'});
        const button = name => panel.getByRole('button', {name, exact: true});
        const open = async (page = editor) => {
            await page.getByRole('tab', {name: 'AI Coding Assistant', exact: true}).click({modifiers: ['Shift']});
            await openMemory(page);
            const controls = page.getByRole('group', {name: 'Workspace memory controls'});
            await expect(controls.getByRole('checkbox')).toBeVisible();
            return page.getByRole('region', {name: 'Memory & Knowledge'});
        };
        await open();
        await expect(panel.getByRole('checkbox')).not.toBeChecked();
        await panel.getByRole('checkbox').click();
        await expect(panel.getByRole('checkbox')).toBeChecked();
        await button('Add note').click();
        await panel.getByLabel('Memory type').selectOption('decision');
        await panel.getByRole('textbox', {name: 'Note', exact: true}).fill('Unique shortcut rationale');
        await panel.getByLabel('Evidence (optional)').fill('shortcut-fixture.ts');
        await section(editor, 'memory', 'Workspace memory');
        await expect(panel.getByLabel('Evidence (optional)')).toHaveValue('shortcut-fixture.ts');
        await button('Back to task').click();
        await openMemory(editor);
        await expect(panel.getByRole('textbox', {name: 'Note', exact: true})).toHaveValue('Unique shortcut rationale');
        await expect(panel.getByLabel('Evidence (optional)')).toHaveValue('shortcut-fixture.ts');
        await button('Save note').click();
        await expect(panel).toContainText('Unique shortcut rationale');
        await panel.locator('[data-fdo-trigger]').filter({hasText: 'Unique shortcut rationale'}).click();
        await button('Edit').click();
        await panel.getByRole('textbox', {name: 'Note', exact: true}).fill('Show both labels');
        await button('Save note').click();
        await expect(panel).toContainText('Show both labels');
        const health = panel.locator('[data-fdo-trigger]').filter({hasText: 'Memory health'});
        await health.focus();
        await health.press('Enter');
        await expect(panel).toContainText('1 source');
        await button('Review capacity and cleanup').press('Enter');
        const capacity = panel.getByRole('button', {name: /Manage memory/});
        await expect(capacity).toBeFocused();
        await expect(capacity).toHaveAttribute('aria-expanded', 'true');
        await panel.getByLabel(/Days for authored/).selectOption('60');
        await button('Preview retention').click();
        await expect(panel.getByText(/existing sources affected/)).toBeVisible();
        await expect(panel).toContainText('1 existing sources affected');
        expect((await read(editor)).policy.authored).toBe(90);
        await button('Confirm changes').click();
        await expect.poll(async () => (await read(editor)).policy.authored).toBe(60);
        await section(editor, 'patterns', 'Verified patterns');
        const library = panel.locator('[data-fdo-trigger]').filter({hasText: 'Engineering library'});
        await expect(library).toContainText('0 subscriptions');
        await button('Subscribe to Domain · FinOps').click();
        await expect(library).toContainText('1 subscription');
        const profile = await app.evaluate(({app}) => app.getPath('userData'));
        const bytes = fs.readFileSync(path.join(profile, 'coding-memory.sqlite'));
        for (const value of ['Unique shortcut rationale', 'Show both labels', 'shortcut-fixture.ts', 'FinOps']) {
            expect(bytes.includes(value)).toBe(false);
        }
        await editor.reload();
        await open();
        await section(editor, 'patterns', 'Verified patterns');
        await expect(library).toContainText('1 subscription');
        await button('Unsubscribe from Domain · FinOps').click();
        await expect(library).toContainText('0 subscriptions');
        await section(editor, 'memory', 'Workspace memory');
        await panel.locator('[data-fdo-trigger]').filter({hasText: 'Show both labels'}).click();
        await panel.getByLabel('Compare with revision').selectOption('1');
        await expect(panel).toContainText('Unique shortcut rationale');
        await button('Restore v1 as a new revision').click();
        await expect(panel).toContainText('Unique shortcut rationale');
        await panel.locator('[data-fdo-trigger]').filter({hasText: 'Unique shortcut rationale'}).click();
        await expect(panel).toContainText('Restored from v1');
        const reopened = app.waitForEvent('window');
        await home.evaluate(() => window.electron.system.openEditorWindow({name: 'Memory E2E'}));
        const peer = await open(await reopened);
        await expect(peer).toContainText('Unique shortcut rationale');
        await editor.bringToFront();
        await button('Disable entry').click();
        await expect(peer).toContainText('Memory changed in another editor');
        await expect(peer).not.toContainText('Unique shortcut rationale');
        await expect(panel).toContainText('Disabled · Unique shortcut rationale');
        await panel.getByRole('checkbox').click();
        await expect(panel.getByRole('checkbox')).not.toBeChecked();
        await expect(panel).not.toContainText('Unique shortcut rationale');
        await button('Clear workspace memory').click();
        await button('Confirm deletion').click();
        await expect(panel).toContainText('0 of 32');
        expect(await read(editor)).toMatchObject({enabled: false, count: 0, entries: []});
    } finally { await closeElectronApp(app); }
});

test('review a decision, preview curated exports and inspect imports without writing automatically', async () => {
    test.setTimeout(90000);
    const app = await launchElectronApp(_electron, {isolatedUserDataDir: true});
    try {
        const home = await app.firstWindow();
        const opening = app.waitForEvent('window');
        await home.evaluate(() => window.electron.system.openEditorWindow({name: 'Decision memory', template: 'blank'}));
        const editor = await opening;
        await editor.getByRole('tab', {name: 'AI Coding Assistant', exact: true}).click({modifiers: ['Shift']});
        await openMemory(editor);
        const panel = editor.getByRole('group', {name: 'Workspace memory controls'});
        const button = name => panel.getByRole('button', {name, exact: true});
        await panel.getByRole('checkbox').click();
        await button('Remember this decision').click();
        await panel.getByLabel('Shortcut preference').selectOption('both');
        const fields = {Summary: 'Show both modifiers', Context: 'Editor', 'Alternatives considered': 'Platform detection',
            Rationale: 'Avoid platform detection', 'Supporting evidence': 'Shortcut test', 'Applies when': 'Keyboard shortcuts',
            'Reconsider when': 'Native shortcuts required'};
        for (const [label, value] of Object.entries(fields)) await panel.getByLabel(label, {exact: true}).fill(value);
        await button('Save reviewed entry').click();
        await panel.locator('[data-fdo-trigger]').filter({hasText: 'Show both modifiers'}).click();
        await panel.locator('[data-fdo-trigger]').filter({hasText: 'Preview export'}).click();
        await expect(panel.getByLabel('Export preview')).toHaveValue(/## Rationale/);
        await panel.getByLabel('Export format').selectOption('json');
        const json = await panel.getByLabel('Export preview').inputValue();
        expect(JSON.parse(json)).toMatchObject({schemaVersion: 2, entry: {shortcut: 'both', text: fields.Summary}});
        expect(json).not.toMatch(/history|scope|constraints|revision|approval/);
        await button('Import JSON').click();
        await panel.getByLabel('Decision or workflow JSON').fill(json);
        await button('Review import').click();
        await expect(panel).toContainText('Untrusted import');
        await expect(panel.getByLabel('Rationale')).toHaveValue(fields.Rationale);
        await button('Cancel').click();
        await expect(panel).toContainText('1 of 32');
        await panel.locator('[data-fdo-trigger]').filter({hasText: 'Personal default'}).click();
        await panel.getByLabel('Shortcut preference').selectOption('neutral');
        await button('Save personal default').click();
        await button('Review workspace copy').click();
        await expect(panel.getByLabel('Entry type')).toHaveValue('preference');
        await expect(panel.getByLabel('Summary')).toHaveValue('Use a platform-neutral shortcut label');
        await button('Cancel').click();
        await expect(panel).toContainText('1 of 32');
    } finally { await closeElectronApp(app); }
});
