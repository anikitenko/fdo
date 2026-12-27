const {openTaskSection} = require('./helpers/assistantNavigation');
const {test, expect, _electron: electron} = require('@playwright/test');
const {launchElectronApp, closeElectronApp} = require('./helpers/electronApp');

const {locations, findings, lines, original} = require('../fixtures/ai/userscriptStudio.cjs');
const corrected = original.replaceAll('window.clearTimeout', 'clearTimeout').replaceAll('navigator.platform;', "'Ctrl / Cmd';");
const correctedLines = corrected.split('\n');
const patches = locations.map(location => {
    const index = Number(location.split(':')[0]) - 1;
    return ['```patch', 'File: /view.ts', '<<<<<<< SEARCH', lines[index], '=======', correctedLines[index], '>>>>>>> REPLACE', '```'].join('\n');
}).join('\n');
const prompt = ['please fix the following errors during plugin export as zip:', 'Registry publishing check failed:',
    ...findings.map(item => '- ' + item)].join('\n');

test('Assistant repairs the pasted ZIP report through the Gateway and confirms the additional local manifest change',
    ({}, info) => publishingRepair(info, 'success'));
test('ZIP report stops before question recovery without retry permission',
    ({}, info) => publishingRepair(info, 'denied'));
test('ZIP report rejects a malformed question correction without a third POST or writes',
    ({}, info) => publishingRepair(info, 'malformed'));

async function publishingRepair(info, scenario) {
    test.setTimeout(120000);
    const app = await launchElectronApp(electron, {isolatedUserDataDir: true});
    try {
        const home = await app.firstWindow();
        // Simulate only the Ollama endpoint. Exercise real routing, decisions,
        // normalization, snapshots, registry checks and editor writes.
        await app.evaluate((_, {patches, scenario}) => {
            globalThis.requests = [];
            globalThis.fetch = async (url, init) => {
                if (String(url).endsWith('/api/show')) return Response.json({capabilities: ['completion']});
                if (String(url).endsWith('/api/tags')) return Response.json({models: [{name: 'fixture'}]});
                if (String(url) !== 'http://127.0.0.1:11434/api/chat') throw new Error('Unexpected endpoint');
                if (init.method !== 'POST') throw new Error('Expected an inference POST');
                const {messages, stream, format} = JSON.parse(init.body);
                if (globalThis.requests.length === 1) globalThis.retrySchema = format;
                globalThis.requests.push(messages.map(m => m.content).join('\n'));
                const content = globalThis.requests.length === 1 ? '{"developerDecisions":[{"question":"discarded draft'
                    : globalThis.requests.length === 2 ? JSON.stringify({developerDecisions: [{question: 'Which shortcut label should I use?',
                        options: ['Ctrl / Cmd', 'Copy shortcut', 'Keyboard shortcut'],
                        repairPathsByOption: scenario === 'malformed' ? [[]] : [[], [], []]}]})
                    : patches;
                const body = {message: {role: 'assistant', content}, done: true, done_reason: 'stop', prompt_eval_count: 100, eval_count: 40};
                return stream ? new Response(JSON.stringify(body) + '\n', {headers: {'content-type': 'application/x-ndjson'}}) : Response.json(body);
            };
        }, {patches, scenario});
        await home.evaluate(async () => {
            const api = window.electron.settings.observability;
            await api.save({...await api.get(), localTracing: true});
            await window.electron.settings.ai.addAssistant({name: 'Publishing', provider: 'ollama', model: 'fixture', purpose: 'coding',
                defaultThinkingMode: 'off', apiKey: '', baseUrl: 'http://127.0.0.1:11434', contextLength: 131072});
        });
        const opening = app.waitForEvent('window');
        await home.evaluate(() => window.electron.system.openEditorWindow({name: 'Publishing E2E', template: 'blank'}));
        const page = await opening;
        await page.waitForFunction(() => window.__editorTestApi?.getState().workspaceTreeIds.includes('/index.ts')
            && window.__editorTestApi.getState().nodeModulesLoading === false);
        const loadFixture = () => page.evaluate(source => {
            const api = window.__editorTestApi;
            api.createFile('/package.json', JSON.stringify({name: 'publishing-example', version: '1.0.0', author: 'FDO',
                description: 'Publishing fixture', source: 'index.ts', main: 'dist/index.cjs',
                fdo: {compatibility: {fdo: '*', sdk: '*', api: '*', features: ['pluginDoctorReport']}}}), 'json');
            api.createFile('/index.ts', "export {view} from './view';\nexport class Example { declareCapabilities() { return []; } }", 'typescript');
            api.createFile('/view.ts', source, 'typescript');
            // Both default guides already require a publishing check. Exercise
            // a project where a new rule is useful, including a plain guide.
            api.createFile('/SKILL.md', 'Keep plugin behavior portable.\n', 'markdown');
            api.createFile('/AGENTS.md', 'Preserve unrelated files.\n', 'markdown');
            api.openTabs([{id: '/index.ts', active: true}]);
        }, original);
        await loadFixture();
        const read = () => page.evaluate(() => ({
            view: window.__editorTestApi.getFileContent('/view.ts'),
            features: JSON.parse(window.__editorTestApi.getFileContent('/package.json')).fdo.compatibility.features,
        }));
        await expect(page.getByRole('button', {name: 'Registry publishing check failed'})).toContainText('18', {timeout: 15000});
        await page.getByRole('tab', {name: 'AI Coding Assistant', exact: true}).click({modifiers: ['Shift']});
        const section = async (id, name) => {
            const compact = page.getByRole('combobox', {name: 'Knowledge section'});
            if (await compact.isVisible()) await compact.selectOption(id);
            else await page.getByRole('navigation', {name: 'Knowledge sections'}).getByRole('button', {name}).click();
        };
        const enter = async () => {
            await page.getByRole('button', {name: 'Memory & Knowledge', exact: true}).click();
            await expect(page.getByRole('heading', {name: 'Knowledge map'})).toBeVisible();
        };
        const library = () => section('memory', 'Workspace memory');
        const close = () => page.getByRole('button', {name: 'Back to task'}).click();
        await enter();
        await library();
        const panel = page.getByRole('region', {name: 'Memory & Knowledge'});
        await panel.getByRole('checkbox').click();
        await expect(panel.getByRole('switch')).not.toBeChecked();
        await panel.getByRole('switch').click();
        await expect(panel.getByRole('switch')).toBeChecked();
        await close();
        // The default denies automatic retries. This grant permits correction
        // of a malformed reply, independently of any workspace scope change.
        if (scenario !== 'denied') {
            await page.getByRole('button', {name: 'Agent settings', exact: true}).click();
            await page.getByRole('button', {name: 'Autonomy', exact: true}).click();
            await page.getByLabel('Retry a failed check', {exact: true}).selectOption('true');
            await page.getByRole('button', {name: 'Conversation', exact: true}).click();
        }
        const revisions = () => page.evaluate(() => {
            const api = window.__editorTestApi;
            return {view: api.getFileVersion('/view.ts'), manifest: api.getFileVersion('/package.json'),
                content: api.getFileContent('/package.json')};
        });
        const before = await revisions();
        await page.locator('#ai-change-mode').selectOption('apply');
        await page.locator('#prompt-input').fill(prompt);
        await page.getByRole('button', {name: 'Submit', exact: true}).click();
        const error = page.getByTestId('ai-coding-error');
        const question = page.getByRole('dialog', {name: 'Developer input', exact: true});
        await expect(question.or(error)).toBeVisible({timeout: 15000});
        const trace = () => page.evaluate(async () => (await window.electron.settings.observability.gateway(1)).tasks[0]);
        expect(await revisions()).toEqual(before);
        expect(await read()).toEqual({view: original, features: ['pluginDoctorReport']});
        expect(await app.evaluate(() => globalThis.requests.length)).toBe(scenario === 'denied' ? 1 : 2);
        if (scenario !== 'denied') {
            expect(await app.evaluate(() => globalThis.retrySchema)).toMatchObject({
                type: 'object', additionalProperties: false, required: ['developerDecisions'],
                properties: {developerDecisions: {items: {additionalProperties: false,
                    required: ['question', 'options', 'repairPathsByOption']}}},
            });
        }
        if (scenario !== 'success') {
            await expect(error).toContainText(scenario === 'denied' ? 'permission limit' : 'readable question');
            await expect(question).toHaveCount(0);
            await expect(page.getByRole('button', {name: 'Include /package.json'})).toHaveCount(0);
            const rejected = {outcome: 'parsing', normalization: 'rejected'};
            await expect.poll(trace).toMatchObject(scenario === 'denied'
                ? {status: 'policy', attempts: [rejected]}
                : {status: 'parsing', attempts: [rejected, {...rejected, corrections: 1}]});
            return;
        }
        expect(await error.allTextContents()).toEqual([]);
        const request = await app.evaluate(() => globalThis.requests[0]);
        expect(request).toContain('Target workspace file: /view.ts');
        expect(request).toContain('Current local registry source findings before edits:');
        for (const finding of findings) expect(request).toContain(finding);
        expect(request).toContain('MISSING_FEATURE: package.json:');
        await question.getByRole('button', {name: /Ctrl \/ Cmd/}).click();
        const approve = page.getByRole('button', {name: 'Include /package.json'});
        await expect(approve.or(error)).toBeVisible({timeout: 20000});
        expect(await error.allTextContents()).toEqual([]);
        expect(await read()).toEqual({view: original, features: ['pluginDoctorReport']});
        // Choosing a label is a product decision. Only this separate prompt
        // can authorize the local manifest change.
        expect(await app.evaluate(() => globalThis.requests.length)).toBe(3);
        expect(await revisions()).toEqual(before);
        await approve.click();
        // Manifest consent authorizes staging only. Review the checked pair
        // before applying, even when the original submission requested Apply.
        const apply = page.getByRole('button', {name:'Apply proposed changes',exact:true});
        const pairReview = page.getByRole('button', {name:'Review 2 files'});
        await expect(pairReview.or(apply).or(error).first()).toBeVisible({timeout:30000});
        expect(await error.allTextContents()).toEqual([]);
        if (await pairReview.isVisible()) await pairReview.click();
        expect(await revisions()).toEqual(before);
        await apply.click();
        await expect(page.getByRole('button', {name: 'Registry source check passed'}).or(error)).toBeVisible({timeout: 45000});
        expect(await error.allTextContents()).toEqual([]);
        expect(await read()).toEqual({view: corrected, features: ['pluginDoctorReport', 'renderOnLoadDeclarativeActions']});
        const manifest = JSON.parse(before.content);
        manifest.fdo.compatibility.features.push('renderOnLoadDeclarativeActions');
        expect(await revisions()).toEqual({view: before.view + 1, manifest: before.manifest + 1, content: JSON.stringify(manifest)});
        const memory = () => page.evaluate(() => window.electron.aiCodingAgent.memory({op: 'read'}));
        await expect.poll(async () => (await memory()).entries[0]?.history.at(-1).outcome).toMatchObject({
            claim: 'local source pass', applied: true, resolved: expect.arrayContaining(['navigator references', 'feature declarations']),
            lineage: {version: 1, complete: true, edges: []},
            initial: 18, remaining: 0, checks: {publishing: 'passed', tests: 'passed'},
        });
        const privateData = /view\.ts|\/package\.json|Ctrl \/ Cmd|Copy shortcut|Keyboard shortcut|discarded draft|navigator\.platform|clearTimeout/;
        expect(JSON.stringify(await memory())).not.toMatch(privateData);
        expect(await read()).toEqual({view: corrected, features: ['pluginDoctorReport', 'renderOnLoadDeclarativeActions']});
        const requests = await app.evaluate(() => globalThis.requests);
        expect(requests).toHaveLength(3);
        expect(requests[1]).toContain('QUESTION RECOVERY ONLY');
        expect(requests[1]).not.toContain('discarded draft');
        expect(requests[2]).toContain('Ctrl / Cmd');
        await expect.poll(trace).toMatchObject({status: 'completed', attempts: [
            {mode: 'selection', outcome: 'parsing', normalization: 'rejected'},
            {mode: 'selection', outcome: 'question', corrections: 1},
            {mode: 'selection', outcome: 'accepted', corrections: 1, validation: 'passed'},
        ], checks: expect.arrayContaining([{id: 'publishing', status: 'passed'}])});
        expect(JSON.stringify(await trace())).not.toMatch(privateData);
        expect(JSON.stringify(await trace())).not.toContain('DANGEROUS_RUNTIME_API');

        // The detached surface reads the same protected record through the editor.
        const detach = page.getByRole('button', {name:'Open assistant window'});
        if (!await detach.isVisible()) await page.getByRole('tab',{name:/AI Coding Assistant/}).click({modifiers:['Shift']});
        await expect(detach).toBeVisible();
        const openingAssistant = app.waitForEvent('window');
        await detach.click();
        const assistant = await openingAssistant;
        const resize = width => app.evaluate(({BrowserWindow}, width) =>
            BrowserWindow.getAllWindows().find(w => w.webContents.getURL() === 'about:blank').setContentSize(width, 870), width);
        await resize(1050);
        await assistant.getByLabel('AI Coding Assistant appearance').selectOption('dark');
        const click = name => assistant.getByRole('button', {name, exact: true}).click({timeout: 8000});
        const capture = name => assistant.screenshot({path: info.outputPath(name + '.png'), scale: 'css', animations:'disabled'});
        await click('Memory & Knowledge');
        await expect(assistant.getByRole('button', {name: 'Review proposal'})).toBeVisible();
        await capture('knowledge-map');
        await click('Learning analytics');
        await expect(assistant.getByRole('group', {name: 'Weekly outcomes'})).toBeVisible();
        await capture('learning-analytics');
        await click('Trace a passing repair');
        await click('Review proposal');
        await expect(assistant.getByLabel('Proposed diff')).toBeVisible();
        const exactChange = assistant.getByRole('button', {name:'Exact file change'});
        await expect(exactChange).toHaveAttribute('aria-expanded', 'false');
        await capture('knowledge-review');
        await exactChange.press('Enter');
        await expect(assistant.getByLabel('Full diff')).toContainText('fdo-guidance-v1');
        await exactChange.press('Enter');
        await resize(480);
        await assistant.getByLabel('AI Coding Assistant appearance').selectOption('light');
        await assistant.getByLabel('Knowledge section', {exact: true}).selectOption('map');
        await expect(assistant.getByRole('button', {name: 'Review proposal'})).toBeVisible();
        await expect.poll(() => assistant.getByRole('main').evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
        await capture('knowledge-compact');
        await click('Back to task');
        await click('Return to editor');

        // A one-off reply can seed a separate editable summary. Cancelling saves nothing.
        await enter();
        await expect(panel.getByRole('group', {name: 'Evidence and outcomes'})).toBeVisible();
        await panel.getByRole('button', {name: /Checks.*Checked locally/}).press('Enter');
        await expect(panel).toContainText('publishing passed');
        await panel.getByRole('button', {name: 'Explore results'}).click();
        await expect(panel).toContainText('1 of 1 conclusive tasks passed');
        await panel.getByRole('button', {name: 'Offline study'}).click();
        const study = require('../longitudinal/report.cjs').report({}, []);
        await panel.getByLabel('Benchmark report').setInputFiles({
            name: 'empty-study.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(study)),
        });
        await expect(panel).toContainText('1600 missing');
        await panel.getByLabel('Retry policy').selectOption('1');
        await panel.getByRole('button', {name: /SDK drift/}).click();
        await expect(panel).toContainText('SDK drift · 0 complete quartets');
        await expect(panel).toContainText('interval unavailable');
        await panel.getByRole('button', {name: 'Workspace', exact: true}).click();
        await panel.getByRole('button', {name: 'Trace a passing repair'}).click();
        await library();
        const instructions = () => page.evaluate(() => window.__editorTestApi.getFileContent('/AGENTS.md'));
        const initialRule = await instructions();
        // Review the evidence independently of guide publication and later retrieval.
        const openStrategy = async () => {
            await panel.locator('[data-fdo-trigger]').filter({hasText: 'local source pass'}).click();
            await panel.locator('[data-fdo-trigger]').filter({hasText: 'Repair strategy'}).click();
        };
        await openStrategy();
        await expect(panel.getByText(/Behavior unverified/)).toBeVisible();
        await panel.getByLabel('Limit to the original source revision').check();
        await panel.getByRole('button', {name: 'Save corrected draft'}).click();
        await expect.poll(async () => (await memory()).entries[0]?.strategy?.restriction).toBe('source');
        await openStrategy();
        const review = panel.getByRole('button', {name: 'Recheck and mark reusable'});
        await expect(review).toBeDisabled();
        await panel.getByLabel('I reviewed the conditions and evidence limits').check();
        await review.click();
        await expect(panel).toContainText('Strategy reviewed locally');
        await openStrategy();
        await panel.getByRole('button', {name: 'Recheck applicability'}).click();
        await expect(panel).toContainText('Strategy evidence matched');
        expect((await memory()).entries[0].strategy.status).toBe('reviewed');
        expect(await instructions()).toBe(initialRule);
        expect(await app.evaluate(() => globalThis.requests.length)).toBe(3);
        await panel.locator('[data-fdo-trigger]').filter({hasText: 'local source pass'}).click();
        const openProposal = async () => {
            await panel.locator('[data-fdo-trigger]').filter({hasText: 'local source pass'}).click();
            await panel.getByRole('button', {name: 'Review guidance'}).click();
            await expect(panel.getByLabel('Proposed diff')).toContainText('fdo validate . --publishing --json');
        };
        await openProposal();
        await panel.getByLabel('Guidance destination').selectOption('skill');
        await expect(panel.getByLabel('Proposed diff')).toContainText('name: fdo-publishing-check');
        await expect(panel.getByRole('button', {name: 'Copy skill draft'})).toBeDisabled();
        await panel.getByRole('button', {name: 'Keep private'}).click();
        expect(await instructions()).toBe(initialRule);
        await expect(panel).toContainText('Kept private');
        await panel.getByRole('button', {name: 'Reopen proposal'}).click();
        await panel.getByLabel('Include the verification step').check();
        await expect(panel.getByLabel('Proposed diff')).toContainText('Resolve remaining');
        await expect(panel.getByRole('button', {name: 'Validate and apply rule'})).toBeDisabled();
        await panel.getByLabel(/I approve only/).check();
        await panel.getByRole('button', {name: 'Validate and apply rule'}).click();
        await expect(panel).toContainText('Applied /AGENTS.md', {timeout: 30000});
        expect(await instructions()).toContain('Resolve remaining');
        expect((await memory()).entries[0].guides).toEqual([{revision: 3, digest: expect.stringMatching(/^[0-9a-f]{64}$/)}]);
        await panel.getByRole('button', {name: 'Review reversal of /AGENTS.md'}).click();
        await panel.getByLabel(/I approve only/).check();
        await panel.getByRole('button', {name: 'Validate and reverse'}).click();
        await expect(panel).toContainText('Reversed /AGENTS.md', {timeout: 30000});
        expect(await instructions()).toBe(initialRule);
        expect((await memory()).entries).toHaveLength(1);
        expect(await app.evaluate(() => globalThis.requests.length)).toBe(3);
        await panel.getByRole('button', {name: 'Decision history'}).click();
        await expect(panel).toContainText('Guidance · reversed');
        await expect(panel).toContainText('Guidance · applied');
        await library();
        await panel.getByRole('button', {name: 'Remember this decision'}).click();
        await panel.getByLabel('Start from a task answer').selectOption('0');
        await expect(panel.getByRole('textbox', {name: 'Summary', exact: true})).toHaveValue('Ctrl / Cmd');
        await panel.getByRole('button', {name: 'Cancel', exact: true}).click();
        await close();
        expect(JSON.stringify(await memory())).not.toContain('Ctrl / Cmd');

        // Reproduce the same problem in unsaved editor models. The previous
        // approval must not authorize another edit or reveal a prior answer.
        await loadFixture();
        await expect(page.getByRole('button', {name: 'Registry publishing check failed'})).toContainText('18');
        await page.getByRole('tab', {name: /AI Coding Assistant/}).click({modifiers: ['Shift']});
        await openTaskSection(page,'Conversation');
        await expect(page.locator('#action-select')).toHaveValue('smart');
        await page.locator('#ai-change-mode').selectOption('review');
        await page.locator('#prompt-input').fill(prompt);
        await page.getByRole('button', {name: 'Submit', exact: true}).click();
        const consent = page.getByRole('dialog', {name: 'Share a repair reference?'});
        await expect(consent.or(error)).toBeVisible({timeout: 15000});
        expect(await error.allTextContents()).toEqual([]);
        await expect(consent).toContainText('18 findings to zero');
        await expect(consent).toContainText('127.0.0.1:11434');
        expect(await app.evaluate(() => globalThis.requests.length)).toBe(3);
        await consent.getByRole('button', {name: /Share this reference/}).click();
        await expect.poll(() => app.evaluate(() => globalThis.requests[3])).toContain('18 findings to zero');
        expect(await app.evaluate(() => globalThis.requests[3])).not.toMatch(/Which shortcut label should I use|User[^\n]*: Ctrl \/ Cmd/);
        await expect(approve).toBeVisible({timeout:20000});
        await approve.click();
        await expect(pairReview.or(apply).or(error).first()).toBeVisible({timeout:30000});
        await expect(page.getByRole('button', {name: 'Processing...', exact: true})).toHaveCount(0, {timeout: 20000});
        expect(await error.allTextContents()).toEqual([]);
        expect(await read()).toEqual({view: original, features: ['pluginDoctorReport']});
        expect(JSON.stringify(await trace())).not.toMatch(/18 findings|Prior local registry|Share this reference/);
        await openTaskSection(page, 'Context');
        await expect(page.locator('[data-fdo-trigger]').filter({hasText: 'Coding context'})).toBeVisible();
        await page.getByRole('navigation', {name: 'Task sections'}).getByRole('button', {name: 'Conversation', exact: true}).click();
        await enter();
        await library();
        await panel.locator('[data-fdo-trigger]').filter({hasText: 'local source pass'}).click();
        await panel.getByLabel('Correction (optional)').fill('Keep shortcut labels portable');
        await panel.getByRole('button', {name: 'Mark wrong'}).click();
        await expect(panel).toContainText('stale');
        expect((await memory()).entries[0].history.at(-1).outcome.correction).toBe('Keep shortcut labels portable');
        await close();
        const state = await memory();
        const saved = await page.evaluate(token => window.electron.aiCodingAgent.memory({
            op: 'review', reviewed: true, token, manifest: window.__editorTestApi.getFileContent('/package.json'),
            decision: {kind: 'decision', text: 'Use both shortcut labels', shortcut: 'both', rationale: 'Avoid platform detection',
                alternatives: 'One label', context: 'Editor', evidence: 'View tests', applies: 'Shortcuts', reconsider: 'Native platform support'},
        }), state.token);
        expect(saved.error).toBeUndefined();
        await page.locator('#ai-change-mode').selectOption('apply');
        await page.locator('#prompt-input').fill('Use platform-specific shortcuts. ' + prompt);
        await page.getByRole('button', {name: 'Submit', exact: true}).click();
        const conflict = page.getByRole('dialog', {name: 'Reconsider saved decision'});
        await expect(conflict).toContainText('current platform', {timeout: 15000});
        await expect(conflict).toContainText('Avoid platform detection');
        await expect(conflict).toContainText('Local review · v1');
        expect(await app.evaluate(() => globalThis.requests.length)).toBe(4);
        await conflict.getByRole('button', {name: /Use current requirements/}).click();
        await expect(approve).toBeVisible({timeout: 20000});
        expect(await app.evaluate(() => globalThis.requests[4])).not.toMatch(/Prior workspace choice|Avoid platform detection|Use current requirements/);
        await page.getByRole('button', {name: 'Keep files unchanged'}).click();
        await expect(error).toContainText('declined', {timeout: 10000});
        expect(await read()).toEqual({view: original, features: ['pluginDoctorReport']});
        // A decision citation belongs to the dispatched request. Inspect it
        // in Context once the modal has closed and that receipt exists.
        await openTaskSection(page, 'Context');
        await page.getByRole('button', {name: /Latest request · Coding context/}).click({timeout:5000});
        await expect(page.getByText(/Workspace decision · [a-f0-9]{8} · v1/)).toBeVisible();
    } finally { await closeElectronApp(app); }
}
