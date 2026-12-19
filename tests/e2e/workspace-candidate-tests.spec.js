const {test, expect, _electron: electron} = require('@playwright/test');
const {launchElectronApp, closeElectronApp, openEditorWithMockedIPC} = require('./helpers/electronApp');

for (const mode of ['direct', 'compiler repair', 'diagnose implementation', 'shared mount assertion', 'single generated file']) test(`candidate test recovery through real IPC: ${mode}`, async () => {
    const sourceRepair = mode === 'compiler repair';
    const mount = mode === 'shared mount assertion';
    const diagnoseRepair = mount || mode === 'diagnose implementation';
    const singleFile = mode === 'single generated file';
    const app = await launchElectronApp(electron, {isolatedUserDataDir: true});
    try {
        await app.evaluate(() => {
            globalThis.fetch = async url => {
                if (String(url).includes('/models/search')) return Response.json({success: true,
                    result: [{name: '@cf/test/model', task: {name: 'Text Generation'}}]});
                throw new Error(`Unexpected network request: ${url}`);
            };
        });
        const home = await app.firstWindow();
        await home.evaluate(() => window.electron.settings.ai.addAssistant({name: 'Candidate tests', provider: 'cloudflare', purpose: 'coding',
            model: '@cf/test/model', accountId: 'a'.repeat(32), apiKey: 'test-token'}));
        await app.evaluate(({ipcMain}, {sourceRepair, diagnoseRepair, singleFile, mount}) => {
            globalThis.__candidateTestRequests = [];
            globalThis.__candidateTestResults = [];
            if (diagnoseRepair) {
                let lookedUpSdk = false;
                ipcMain.removeHandler('ai-coding-agent:smart-mode');
                ipcMain.handle('ai-coding-agent:smart-mode', async (_event, request) => {
                    if (!request.investigation || !request.context.includes('New in proposal')
                        || (!lookedUpSdk && !request.context.includes(mount ? '318:   assert.equal(value()' : 'required value'))) {
                        throw new Error('Missing saved candidate evidence or provenance');
                    }
                    if (mount && !lookedUpSdk) {
                        lookedUpSdk = true;
                        return {success: true, content: JSON.stringify({status: 'continue', summary: 'Checking the installed rendering contract.',
                            actions: [{tool: 'sdk', query: 'DOM render'}], findings: [], limitations: []})};
                    }
                    if (mount && !request.context.includes('Relevant FDO SDK knowledge')) throw new Error('SDK lookup did not return bundled evidence');
                    return {requestId: request.requestId, success: true, content: JSON.stringify({
                        status: 'completed', summary: mount ? 'The shared mount expects a status button.' : 'The exported function returns 1 for a contract requiring 2.',
                        actions: [], limitations: [], findings: [{file: '/logic.ts', severity: 'error', issue: 'Incorrect result',
                            evidence: mount ? 'The implementation returns a span.' : 'export const value = () => 1;', repair: 'Correct the returned value.'}],
                    })};
                });
            }
            ipcMain.removeHandler('ai-coding-agent:plan-code');
            ipcMain.handle('ai-coding-agent:plan-code', async (_event, request) => {
                globalThis.__candidateTestRequests.push(request);
                const value = globalThis.__candidateTestRequests.length;
                const section = (path, code) => `### File: ${path}\n\`\`\`typescript\n${code}\n\`\`\``;
                if (mount) {
                    const tag = value === 1 ? 'span' : 'button';
                    const implementation = section('/logic.ts', `export const value = () => "<${tag}>Status</${tag}>";`);
                    const fixture = ['import assert from "node:assert/strict";', 'import {value} from "../logic";',
                        ...Array(314).fill('// fixture setup'), 'export function mount() {', '  assert.equal(value(), "<button>Status</button>");', '}'].join('\n');
                    const assertions = ['import {test} from "node:test";', 'import {mount} from "./fixtures/mount";',
                        ...Array.from({length: 9}, (_, i) => `test("status control ${i + 1}", () => mount());`)].join('\n');
                    return {success: true, requestId: request.requestId, content: value === 1
                        ? [implementation, section('/logic.test.ts', assertions), section('/fixtures/mount.ts', fixture)].join('\n') : implementation};
                }
                const testSource = 'import {test} from "node:test"; import assert from "node:assert/strict"; import {value} from "./logic"; test("required value", () => assert.equal(value(' + (sourceRepair && value === 1 ? '1' : '') + '), 2));';
                const testSection = section('/logic.test.ts', diagnoseRepair ? testSource.replace('"./logic"', '"./fixtures/api"') : testSource);
                const fixture = diagnoseRepair ? '\n' + section('/fixtures/api.ts', 'export {value} from "../logic";') : '';
                const content = sourceRepair && value === 2 ? testSection
                    : section('/logic.ts', `export const value = () => ${singleFile ? value - 1 : Math.max(1, value - Number(sourceRepair))};`) + (value === 1 && !singleFile ? '\n' + testSection + fixture : '');
                return {success: true, requestId: request.requestId, content};
            });
            const runner = ipcMain._invokeHandlers.get('plugin:run-tests');
            if (!runner) throw new Error('Real test runner unavailable');
            ipcMain.removeHandler('plugin:run-tests');
            ipcMain.handle('plugin:run-tests', async (event, candidate) => {
                const result = await runner(event, candidate);
                globalThis.__candidateTestResults.push(result);
                return result;
            });
        }, {sourceRepair, diagnoseRepair, singleFile, mount});
        const page = await openEditorWithMockedIPC(app, {__useRealAssistants: true});
        if (singleFile) {
            await page.waitForFunction(() => {
                const state = window.__editorTestApi?.getState();
                return state?.currentVersion && !state.nodeModulesLoading && state.workspaceTreeIds.includes('/index.ts');
            });
            await page.evaluate(() => window.__editorTestApi.createFile('/logic.test.ts',
                'import {test} from "node:test"; import assert from "node:assert/strict"; import {value} from "./logic"; test("required value", () => assert.equal(value(), 2));', 'typescript'));
        }
        // These scenarios exercise a bounded automatic retry. Guided defaults require approval.
        await page.evaluate(() => localStorage.setItem('fdo:assistant-policy:v1', JSON.stringify({retry: true})));
        await page.getByRole('tab', {name: 'AI Coding Assistant'}).click({modifiers: ['Shift']});
        await page.getByLabel('Changes', {exact: true}).selectOption('apply');
        await page.locator('#prompt-input').fill(mount ? 'Create a status control in /logic.ts and verify mounting it with tests.' :
            singleFile ? 'Create /logic.ts exporting a function value returning 2.' : 'Create /logic.ts exporting value = 2 and /logic.test.ts verifying the value.');
        await page.locator('#action-select').selectOption('plan');
        await page.getByRole('button', {name: 'Submit', exact: true}).click();
        if (diagnoseRepair || singleFile || sourceRepair) {
            // Compiler repair consumes the one automatic retry before the test failure.
            const recovery = page.getByTestId('validation-recovery');
            await expect(recovery.getByRole('button', {name: 'Repair failed validation'})).toBeVisible();
            await expect(page.getByRole('tab', {name: /^Test/})).toHaveAttribute('aria-selected', 'true');
            if (diagnoseRepair) {
                await expect(recovery.getByRole('combobox')).toHaveCount(0);
                await expect(recovery.getByText('Assistant will identify the source')).toBeVisible();
                await recovery.screenshot({path: test.info().outputPath('diagnose-and-repair.png')});
            }
            if (singleFile) {
                await expect.poll(() => app.evaluate(() => globalThis.__candidateTestResults.length)).toBe(2);
                await expect(recovery.getByRole('button', {name: 'Repair failed validation'})).toBeEnabled();
                // A layout box can exist even when a long log has clipped it. Check
                // the hit target before Playwright gets a chance to scroll it into view.
                const repair = recovery.getByRole('button', {name: 'Repair failed validation'});
                const repairIsClickable = () => repair.evaluate(button => {
                    const rect = button.getBoundingClientRect();
                    return button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
                });
                await expect.poll(repairIsClickable).toBe(true);
                await expect(recovery.getByText('/logic.ts · New in proposal', {exact: true}).filter({visible: true})).toBeVisible();
                const details = recovery.getByRole('button', {name: 'Details'});
                await expect(details).toHaveAttribute('aria-expanded', 'false');
                await page.screenshot({path: test.info().outputPath('test-tab-repair.png')});
                await recovery.screenshot({path: test.info().outputPath('repair-toolbar.png')});
                await details.focus();
                await details.press('Enter');
                await expect(recovery.getByRole('button', {name: 'Discard retained proposal'})).toBeVisible();
                await details.press('Enter');
                await expect(recovery.getByRole('button', {name: 'Discard retained proposal'})).toHaveCount(0);
                const size = await page.evaluate(() => ({width: window.innerWidth, height: window.innerHeight}));
                await page.setViewportSize({width: 680, height: 820});
                await expect.poll(repairIsClickable).toBe(true);
                await expect.poll(() => recovery.evaluate(panel => panel.scrollWidth <= panel.clientWidth + 1)).toBe(true);
                const repairBounds = await repair.boundingBox();
                const detailsBounds = await details.boundingBox();
                expect(Math.abs(repairBounds.y - detailsBounds.y)).toBeLessThan(3);
                await page.screenshot({path: test.info().outputPath('test-tab-repair-narrow.png')});
                // Exercise wider Linux font metrics even on a compact macOS font.
                await repair.evaluate(button => { button.style.letterSpacing = '1.5px'; });
                try {
                    await expect.poll(repairIsClickable).toBe(true);
                    const wide = await repair.boundingBox();
                    expect(Math.abs(wide.y - (await details.boundingBox()).y)).toBeLessThan(3);
                    expect(await recovery.evaluate(panel => panel.scrollWidth <= panel.clientWidth + 1)).toBe(true);
                } finally {
                    await repair.evaluate(button => button.style.removeProperty('letter-spacing'));
                }
                await page.setViewportSize(size);
            }
            await recovery.getByRole('button', {name: 'Repair failed validation'}).click();
        }
        await expect.poll(() => app.evaluate(() => globalThis.__candidateTestResults.length), {timeout: 60000}).toBe(singleFile ? 3 : 2);
        await expect.poll(() => page.evaluate(() => window.__editorTestApi.getFileContent('/logic.ts')), {timeout: 30000}).toContain(mount ? '<button>Status</button>' : 'value = () => 2');
        const state = await app.evaluate(() => ({requests: globalThis.__candidateTestRequests, results: globalThis.__candidateTestResults}));
        expect(state.requests).toHaveLength(sourceRepair || singleFile ? 3 : 2);
        expect(state.requests.at(-1).repairPaths).toEqual(['/logic.ts']);
        const originalAssertion = state.requests.at(-1).workspaceFiles.find(file => file.path === '/logic.test.ts').content;
        expect(await page.evaluate(() => window.__editorTestApi.getFileContent('/logic.test.ts'))).toBe(originalAssertion);
        expect(state.results.map(result => result.success)).toEqual(singleFile ? [false, false, true] : [false, true]);
        await expect(page.getByRole('tab', {name: /^Test/})).toHaveAttribute('aria-selected', 'true');
        await expect(page.getByText('Candidate tests passed.', {exact: true})).toBeVisible();
        expect(await page.evaluate(() => window.__editorTestApi.getFileContent('/logic.ts'))).toContain(mount ? '<button>Status</button>' : 'value = () => 2');
        if (mount) {
            expect(state.results[0].output).toContain('status control 9');
            const originalFixture = state.requests.at(-1).workspaceFiles.find(file => file.path === '/fixtures/mount.ts').content;
            expect(await page.evaluate(() => window.__editorTestApi.getFileContent('/fixtures/mount.ts'))).toBe(originalFixture);
        }
        await expect(page.getByTestId('ai-coding-error')).toHaveCount(0);
    } finally { await closeElectronApp(app); }
});

test('packaged compiler rejects type errors and runner returns acceptance evidence over real IPC', async () => {
    const app = await launchElectronApp(electron, {isolatedUserDataDir: true});
    try {
        const page = await app.firstWindow();
        const invalid = await page.evaluate(() => window.electron.plugin.typecheck({latestContent: {
            '/logic.ts': 'export const value: number = "not a number";',
        }}));
        expect(invalid.success).toBe(false);
        expect(invalid.diagnostics).toEqual(expect.arrayContaining([expect.objectContaining({path: '/logic.ts', code: 2322})]));
        const evidence = await page.evaluate(() => window.electron.plugin.runTests({latestContent: {
            '/proof.test.ts': 'import {test} from "node:test"; import assert from "node:assert/strict"; test("acceptance proof", () => assert.equal(2 + 2, 4));',
            '/render.test.ts': `import {test} from 'node:test'; import assert from 'node:assert/strict';
                test('status action loads SDK', async () => {
                    const {DOM} = await import('@anikitenko/fdo-sdk');
                    assert.match(new DOM().createElement('p', {}, 'Ready'), /Ready/);
                });`,
        }}));
        expect(evidence.success, evidence.output).toBe(true);
        expect(evidence.results).toEqual(expect.arrayContaining([expect.objectContaining({file: '/proof.test.ts', name: 'acceptance proof', passed: true, skipped: false})]));
        expect(evidence.results).toContainEqual(expect.objectContaining({file: '/render.test.ts', name: 'status action loads SDK', passed: true, skipped: false}));
    } finally { await closeElectronApp(app); }
});

for (const fixture of ['descriptor', 'serialized transport', 'missing DOM method']) test(`reviews the SDK fixture and validates ten status clicks (${fixture})`, async () => {
    const transport = fixture === 'serialized transport';
    const dom = fixture === 'missing DOM method';
    const app = await launchElectronApp(electron, {isolatedUserDataDir: true});
    const actions = [
        'import {defineRenderOnLoadActions, FDO_SDK} from "@anikitenko/fdo-sdk";',
        'const actions = {renderOnLoad() {return defineRenderOnLoadActions({strict: true,',
        '  handlers: {status: ({element}) => {' + (dom ? 'if (element.hasAttribute("disabled")) return;' : '') + 'element.textContent = "Ready";}},',
        '  bindings: [{selector: "#status", event: "click", handler: "status"}]});}};',
        'export const plugin = Object.setPrototypeOf(actions, FDO_SDK.prototype) as typeof actions & Pick<FDO_SDK, "serializeRenderOnLoad">;',
    ].join('\n');
    const shared = ['import {test} from "node:test";', 'import assert from "node:assert/strict";',
        'import {plugin} from "./actions";', 'class Control extends EventTarget {textContent = ""; dispose = () => {};',
        ...(dom ? ['  attrs = new Map<string, string>();', '  getAttribute(name: string) { return this.attrs.get(name) ?? null; }'] : []), '}'];
    const cases = Array.from({length: 10}, (_, i) => 'test("status click ' + i + '", () => {const button = mount(); button.dispatchEvent(new Event("click")); assert.equal(button.textContent, "Ready");'
        + ' button.dispose(); button.textContent = ""; button.dispatchEvent(new Event("click")); assert.equal(button.textContent, "");});');
    const legacyFixture = transport ? [...shared, 'import {runInNewContext} from "node:vm";', 'function mount() {',
        '  const button = new Control();', '  const document = {querySelectorAll: () => [button]};',
        '  const source = plugin.serializeRenderOnLoad().trim();', '  const result: unknown = runInNewContext(source, {document, window: {}});',
        '  if (typeof result === "function") result();', '  return button;', '}', ...cases].join('\n') :
        [...shared, 'function mount() {', '  const actions = plugin.renderOnLoad();',
        '  assert.ok("handlers" in actions && "bindings" in actions);', '  return new Control();', '}', ...cases].join('\n');
    const mountedFixture = [...shared, 'import {runInNewContext} from "node:vm";', 'import {resolveRenderOnLoadSource} from "@anikitenko/fdo-sdk";',
        'function mount() {', '  const button = new Control();',
        '  const document = {querySelectorAll: (s: string) => s === "#status" ? [button] : []};',
        '  const cleanup: unknown = runInNewContext(resolveRenderOnLoadSource(plugin.renderOnLoad()), {window: {}, document, Element: Control});',
        '  if (typeof cleanup === "function") button.dispose = () => {cleanup();};',
        '  return button;', '}', ...cases].join('\n');
    const before = dom ? mountedFixture : legacyFixture;
    const after = dom ? before.replace('  getAttribute(name:', '  hasAttribute(name: string): boolean { return this.getAttribute(name) !== null; }\n  getAttribute(name:') : mountedFixture;
    try {
        await app.evaluate(({ipcMain}, {actions, before, after}) => {
            globalThis.fetch = async () => Response.json({success: true, result: [{name: '@cf/test/model', task: {name: 'Text Generation'}}]});
            globalThis.__fixtureRequests = [];
            ipcMain.removeHandler('ai-coding-agent:plan-code');
            ipcMain.handle('ai-coding-agent:plan-code', (_event, request) => {
                globalThis.__fixtureRequests.push(request.repairPaths);
                const section = (path, code) => '### File: ' + path + '\n```typescript\n' + code + '\n```';
                const content = request.repairPaths ? section('/render.test.ts', after) :
                    section('/actions.ts', actions) + '\n' + section('/render.test.ts', before);
                return {success: true, requestId: request.requestId, content};
            });
            ipcMain.removeHandler('ai-coding-agent:smart-mode');
            ipcMain.handle('ai-coding-agent:smart-mode', () => { throw new Error('Direct SDK mismatch must use the installed declaration without a model investigation'); });
        }, {actions, before, after});
        const home = await app.firstWindow();
        await home.evaluate(() => window.electron.settings.ai.addAssistant({name: 'Fixture test', provider: 'cloudflare', purpose: 'coding',
            model: '@cf/test/model', accountId: 'b'.repeat(32), apiKey: 'test-token'}));
        const page = await openEditorWithMockedIPC(app, {__useRealAssistants: true});
        await page.getByRole('tab', {name: 'AI Coding Assistant'}).click({modifiers: ['Shift']});
        await page.getByLabel('Changes', {exact: true}).selectOption('apply');
        await page.locator('#prompt-input').fill('Create /actions.ts and /render.test.ts testing a status button that shows Ready when clicked.');
        await page.locator('#action-select').selectOption('plan');
        await page.getByRole('button', {name: 'Submit', exact: true}).click();
        const recovery = page.getByTestId('validation-recovery');
        if (dom) {
            await expect(recovery).toContainText('hasAttribute("disabled")');
            await expect(recovery.getByRole('button', {name: 'Propose test setup fix'})).toHaveCount(0);
        } else {
            if (transport) await expect(recovery).toContainText('attaches no listeners');
            else await recovery.getByRole('button', {name: 'Repair failed validation'}).click();
            await recovery.getByRole('button', {name: 'Propose test setup fix'}).click();
        }
        await recovery.getByRole('button', {name: 'Review test changes'}).click();
        const dialog = page.getByRole('dialog', {name: 'Review test setup change'});
        await expect(dialog).toBeVisible();
        await expect(dialog.locator('.monaco-diff-editor')).toBeVisible();
        await dialog.screenshot({path: test.info().outputPath('review-sdk-fixture.png')});
        expect(await page.evaluate(() => window.__editorTestApi.getState().workspaceTreeIds)).not.toContain('/render.test.ts');
        await dialog.getByRole('button', {name: 'Back'}).click();
        await recovery.getByRole('button', {name: 'Review test changes'}).click();
        await dialog.getByRole('button', {name: 'Approve and run validation'}).click();
        await expect(page.getByText('Candidate tests passed.', {exact: true})).toBeVisible();
        await expect(recovery).toHaveCount(0);
        expect(await page.evaluate(() => window.__editorTestApi.getFileContent('/actions.ts'))).toBe(actions);
        expect(await page.evaluate(() => window.__editorTestApi.getFileContent('/render.test.ts'))).toBe(after);
        expect(await app.evaluate(() => globalThis.__fixtureRequests)).toEqual(dom ? [undefined] : [undefined, ['/render.test.ts']]);
    } finally {await closeElectronApp(app);}
});
