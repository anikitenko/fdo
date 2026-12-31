const {test, expect, _electron} = require('@playwright/test');
const {Client} = require('@modelcontextprotocol/sdk/client/index.js');
const {StdioClientTransport} = require('@modelcontextprotocol/sdk/client/stdio.js');
const {spawnSync} = require('node:child_process');
const {DatabaseSync} = require('node:sqlite');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {launchElectronApp, closeElectronApp} = require('./helpers/electronApp');
const {section, qualify, detach, redock, reviewRelease, retiredRelease} = require('./helpers/memoryQualification');

const repo = 'anikitenko/fdo';
const url = 'https://github.com/' + repo + '/issues/8123';
const button = (page, name) => page.getByRole('button', {name, exact: true});
const audit = app => app.evaluate(() => globalThis.publicationAudit);

async function opportunities(page) {
    const nav = page.getByRole('navigation', {name: 'Task sections'});
    await nav.waitFor();
    const memory = page.getByRole('button', {name: /Memory & Knowledge/}).first();
    if (!await memory.isVisible()) await button(nav, 'More').click();
    await memory.click();
    await expect(button(page, 'Back to task')).toBeVisible();
    const sections = page.getByRole('combobox', {name: 'Knowledge section'});
    if (await sections.isVisible()) await sections.selectOption('opportunities');
    else await button(page, 'Improvement opportunities').click();
}

// Only submit needs a transport. Exercise the built host directly with a
// fail-closed fetch preload for this operation. The normal launcher filters
// preloads from child processes and handles all the other CLI operations.
function localTools(root) {
    const store = path.join(root, 'feedback');
    const file = path.join(root, 'portable.json');
    const env = {PATH: process.env.PATH, HOME: root, TMPDIR: root, FDO_FEEDBACK_STORE: store};
    const guard = path.join(root, 'offline.cjs');
    const calls = path.join(root, 'unexpected-request');
    fs.writeFileSync(guard, `
        global.fetch = async () => {
            require('node:fs').appendFileSync(${JSON.stringify(calls)}, 'fetch\\n');
            return Response.error();
        };
        if (process.argv.includes('submit')) process.env.FDO_FEEDBACK_GITHUB_TOKEN = 'offline-only';
    `);
    function run(...args) {
        const entry = args[0] === 'submit' ? ['--require', guard, 'dist/cli/workspace.cjs'] : ['dist/cli/fdo.cjs'];
        const result = spawnSync(process.execPath, [...entry, '--json', 'feedback', ...args],
            {encoding: 'utf8', env, timeout: 20000});
        expect(fs.existsSync(calls)).toBe(false);
        expect(result.error).toBeUndefined();
        return JSON.parse(result.stdout);
    }
    function cli(...args) {
        const result = run(...args);
        expect(result.ok, JSON.stringify(result.error)).toBe(true);
        return result.data;
    }
    function rows() {
        const db = new DatabaseSync(path.join(store, 'feedback.sqlite'), {readOnly: true});
        try {
            return {
                reports: db.prepare('SELECT id,status,revision FROM reports').all(),
                submissions: db.prepare(`SELECT key,repo,fingerprint,reportId,reportDigest,
                    revision,approval,digest,state,url FROM submissions`).all(),
            };
        } finally {db.close();}
    }
    return {root, store, file, cli, run, env, rows, guard, calls};
}

async function checkMcp({root, store, env, guard, calls}, report) {
    const workspace = fs.mkdtempSync(path.join(root, 'workspace-'));
    const server = `
        const {references, versions} = require('./dist/main/pluginMcpResources.json');
        require('./dist/main/pluginMcp.cjs').startPluginMcp(process.argv.slice(1), {
            reference: async k => references[k], versions, cliArgs: [], onClose: () => process.exit()
        });
    `;
    const client = new Client({name: 'publication-fixture', version: '1'});
    await client.connect(new StdioClientTransport({command: process.execPath, env,
        args: ['--require', guard, '-e', server, '--', '--workspace', workspace,
            '--feedback-store', store, '--feedback-project', 'fixture']}));
    try {
        const call = async (tool, args = {}) =>
            (await client.callTool({name: 'fdo_' + tool, arguments: args})).structuredContent;
        expect(await call('validate_feedback', {report})).toMatchObject({valid: true});
        expect(await call('request_feedback_submission')).toEqual({code: 'APPROVAL_REQUIRED'});
        // A project-scoped reader cannot inspect the desktop's unassigned report.
        expect(await call('get_feedback_overview')).toMatchObject({total: 0});
        expect(fs.existsSync(calls)).toBe(false);
    } finally {await client.close();}
}

async function open(root, store, release = false) {
    return launchElectronApp(_electron, {isolatedUserDataDir: true, offlineRegistry: true,
        env: {FDO_E2E_LIVE_AI: '0', FDO_E2E_USER_DATA_DIR: root, FDO_FEEDBACK_STORE: store,
            FDO_FEEDBACK_GITHUB_TOKEN: '', ...(release && {FDO_E2E_RELEASE_CONTROL: '1'})}});
}

async function installMocks(app, file, remote, release = false) {
    await app.evaluate(({shell, dialog, ipcMain}, {file, remote, release}) => {
        const audit = globalThis.publicationAudit = {chat: 0, picker: 0, browser: 0, unknown: 0, posts: [], gets: []};
        if (release) {
            audit.scans = [];
            // Observe the real checker input at process creation. Do not
            // replace the runner, feed it results or change its arguments.
            process.getBuiltinModule('node:diagnostics_channel').channel('tracing:child_process.spawn:start')
                .subscribe(({options: {args}}) => {
                    if (args.includes('--input-type=commonjs') && args.at(-2) === '-' && args.includes('--permission'))
                        audit.scans.push(args.at(-1));
                });
        }
        const channel = 'ai-coding-agent:memory';
        const handle = ipcMain._invokeHandlers.get(channel);
        ipcMain._invokeHandlers.set(channel, (event, command) => {
            if (command.op === 'memoryEvolution') globalThis.inspectedFiles = command.files;
            if (command.op === 'improvementPublication' && command.action === 'execute')
                globalThis.lastExecution = command;
            return handle(event, command);
        });
        dialog.showSaveDialog = async () => {
            audit.picker++;
            return {canceled: false, filePath: file};
        };
        shell.openExternal = async () => {audit.browser++;};
        const api = 'https://api.github.com/repos/anikitenko/fdo';
        globalThis.fetch = async (input, init = {}) => {
            const target = String(input);
            if ((globalThis.setup || globalThis.seeding) && target === 'http://127.0.0.1:11434/api/show') {
                globalThis.editorMetadata?.resolve();
                return Response.json({capabilities: ['completion']});
            }
            if ((globalThis.setup || globalThis.seeding) && target === 'http://127.0.0.1:11434/api/tags')
                return Response.json({models: [{name: 'fixture'}]});
            if (globalThis.seeding && target === 'http://127.0.0.1:11434/api/chat' && init.method === 'POST') {
                audit.chat++;
                const content = JSON.stringify(release ? {path: '/package.json',
                    lines: [globalThis.inspectedFiles.find(f => f.path === '/package.json').content, '']} :
                    {path: '/timer.ts', lines: ['window.clearTimeout(1)']});
                const reply = {message: {role: 'assistant', content}, done: true, done_reason: 'stop',
                    prompt_eval_count: 100, eval_count: 20};
                return JSON.parse(init.body).stream ? new Response(JSON.stringify(reply) + '\n',
                    {headers: {'content-type': 'application/x-ndjson'}}) : Response.json(reply);
            }
            if (init.method === 'POST' && target === api + '/issues') {
                audit.posts.push(init.body);
                const {title, body, labels} = JSON.parse(init.body);
                if (release) return Response.json({number: 8156, title, body, labels: labels.map(name => ({name})),
                    html_url: 'https://github.com/anikitenko/fdo/issues/8156',
                    repository_url: api, url: api + '/issues/8156'}, {status: 201});
                // The server creates one issue. Stop after the reservation and
                // before the client can consume the 201 to allow a real CLI race.
                audit.remote = {number: 8123, title, body, labels: labels.map(name => ({name})),
                    html_url: 'https://github.com/anikitenko/fdo/issues/8123',
                    repository_url: api, url: api + '/issues/8123'};
                if (!remote && audit.posts.length === 1)
                    await new Promise(resolve => {globalThis.finishPost = resolve;});
                const lost = new ReadableStream({start(c) {c.error(new Error('response body lost'));}});
                const response = new Response(lost, {status: 201});
                audit.status = response.status;
                return response;
            }
            if (!init.method || init.method === 'GET') {
                if (target.startsWith('https://api.github.com/search/issues?')) {
                    audit.gets.push(new URL(target).searchParams.get('q'));
                    return Response.json({items: [], total_count: 0, incomplete_results: true});
                }
                if (target === api + '/issues/8123' && remote) {
                    audit.gets.push('issue');
                    return Response.json(remote);
                }
            }
            audit.unknown++;
            return Response.error();
        };
        process.env.FDO_FEEDBACK_GITHUB_TOKEN = 'offline-only';
    }, {file, remote, release});
}

async function workspace(app, savedFiles, initialFiles) {
    const home = await app.firstWindow();
    await app.evaluate(() => {globalThis.setup = true;});
    const assistantId = await home.evaluate(async () => {
        const api = window.electron.settings.ai;
        if (!(await api.getAssistants()).length) await api.addAssistant({name: 'Local', model: 'fixture',
            provider: 'ollama', purpose: 'coding', defaultThinkingMode: 'off', apiKey: '',
            baseUrl: 'http://127.0.0.1:11434', contextLength: 32768});
        return (await api.getAssistants())[0].id;
    });
    const opened = app.waitForEvent('window');
    await home.evaluate(fresh => window.electron.system.openEditorWindow({
        name: 'Synthetic', ...(fresh && {template: 'blank'}),
    }), !savedFiles);
    const editor = await opened;
    await editor.waitForFunction(() => window.__editorTestApi?.getState().nodeModulesLoading === false);
    await editor.evaluate(files => {
        const api = window.__editorTestApi;
        api.deleteFile('/SKILL.md');
        for (const {path, content} of files || [{path: '/timer.ts', content: 'window.clearTimeout(0)'}])
            if (api.getFileContent(path) !== content) api.createFile(path, content);
    }, savedFiles || initialFiles);
    const memory = data => editor.evaluate(cmd => window.electron.aiCodingAgent.memory(cmd), data);
    let capture;
    if (!savedFiles) {
        const enabled = await memory({op: 'configure', token: (await memory({op: 'read'})).token, enabled: true});
        capture = (await memory({op: 'learning', token: enabled.token, enabled: true})).capture;
    }
    const floating = app.waitForEvent('window');
    await editor.getByRole('tab', {name: 'AI Coding Assistant', exact: true}).click();
    const companion = await floating;
    await app.evaluate(() => {globalThis.setup = false;});
    await opportunities(companion);
    return {editor, companion, memory, assistantId, capture};
}

async function seed(app, {editor, companion, memory, assistantId, capture}, store) {
    await expect(companion.getByText('No opportunities yet')).toBeVisible();
    const files = await app.evaluate(() => globalThis.inspectedFiles);
    expect(files.some(f => f.path === '/timer.ts')).toBe(true);
    expect(fs.existsSync(store)).toBe(false);
    await button(companion, 'Back to task').click();
    // Three distinct, receipted host outcomes. No other provider activity is allowed.
    await app.evaluate(() => {globalThis.seeding = true;});
    for (const task of ['alpha', 'bravo', 'charlie']) {
        const prompt = 'Set timer identifier to one.';
        const planned = await editor.evaluate(data => window.electron.aiCodingAgent.planCode(data), {
            requestId: task, assistantId, prompt, workspaceFiles: files, repairPaths: ['/timer.ts'],
            editorContext: {files, attemptId: task, intent: prompt},
        });
        expect(planned.error).toBeFalsy();
        const saved = await memory({op: 'accepted', task, step: 'repair', assistantId, attemptId: task, capture,
            before: files, changes: [{path: '/timer.ts', content: 'window.clearTimeout(1)'}],
            scoped: true, protectedTests: true});
        expect(await memory({op: 'checked', capture, id: saved.id, revision: saved.revision,
            checks: {publishing: 'failed'}, rejected: true})).toMatchObject({revision: 2});
    }
    await app.evaluate(() => {globalThis.seeding = false;});
    await opportunities(companion);
    await expect(companion.getByText(/3 of 3 roots/)).toBeVisible();
    await companion.getByLabel('Allow local report export').check();
    await button(companion, 'Save settings').click();
    await button(companion, 'Review evidence').click();
    await companion.getByLabel('Likely cause').selectOption('fdo');
    await companion.getByRole('combobox', {name: /Severity/}).selectOption('high');
    await button(companion, 'Save assessment').click();
    await expect(button(companion, 'Review evidence')).toBeVisible();
    await Promise.all([companion.waitForEvent('close'), button(companion, 'Return to editor').click()]);
    await expect(editor.getByText(/Evidence changed. Reload memory/)).toBeVisible();
    await button(editor, 'Reload memory').click();
    await button(editor, 'Review evidence').click();
    await button(editor, 'Prepare report').press('Enter');
    const report = JSON.parse(await editor.getByLabel('Portable report JSON').innerText());
    expect(report.observed).toContain('Independent roots 3');
    expect(fs.existsSync(store)).toBe(false);
    await editor.getByLabel('I reviewed the exact JSON and approve local export').check();
    await button(editor, 'Export report').click();
    await expect(editor.getByText(/Report exported locally/)).toBeVisible();
    return {report, files};
}

async function inspect(page, status) {
    await button(page, 'Inspect local report').click();
    await expect(page.getByText(status, {exact: true})).toBeVisible();
}

async function prepare(page, purpose, action) {
    await page.getByRole('combobox', {name: 'GitHub repository'}).selectOption(repo);
    await page.getByRole('combobox', {name: 'GitHub action'}).selectOption(purpose);
    if (purpose === 'reconcile') await page.getByLabel('Issue number').fill('8123');
    await button(page, 'Prepare preview').click();
    const execute = button(page, action);
    await expect(execute).toBeDisabled();
    await page.getByLabel(/I approve this GitHub action/).check();
    await expect(execute).toBeEnabled();
    return execute;
}

test('one approved issue POST survives a lost 201, competing CLI, regroup and desktop restart', async ({}, info) => {
    test.setTimeout(180000);
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fdo-publication-')));
    const tools = localTools(root);
    const {file, store, cli, run, rows} = tools;
    let app;
    try {
        app = await open(root, store);
        await installMocks(app, file);
        const first = await workspace(app);
        const {editor} = first;
        const {report, files} = await seed(app, first, store);
        const {id} = report;
        expect(fs.readFileSync(file, 'utf8')).toBe(JSON.stringify(report));
        await expect(editor.getByLabel('Report ID', {exact: true})).toHaveValue(id);
        await inspect(editor, 'Reported');
        await expect(button(editor, 'Prepare preview')).toHaveCount(0);
        expect(rows()).toEqual({reports: [{id, status: 'reported', revision: 0}], submissions: []});
        expect(run('issue-preview', id, '--repo', repo).error.message).toMatch(/review/i);
        expect(await audit(app)).toEqual({posts: [], gets: [], chat: 3, unknown: 0, picker: 1, browser: 0});

        // An explicit synthetic maintainer decision through the actual CLI,
        // independently of the local opportunity and the file approval.
        cli('review', id, 'confirmed', '--evidence', 'synthetic-control');
        await inspect(editor, 'Confirmed');
        const approve = () => cli('issue-preview', id, '--repo', repo);
        const submit = preview => ['submit', id, '--repo', repo, '--approve', preview.approval];
        const original = approve();
        await prepare(editor, 'submit', 'Create GitHub issue');
        await button(editor, 'Cancel preview').press('Enter');
        await expect(button(editor, 'Prepare preview')).toBeFocused();
        expect(rows().submissions).toEqual([]);
        const send = await prepare(editor, 'submit', 'Create GitHub issue');
        const displayed = JSON.parse(await editor.getByLabel('GitHub issue JSON').innerText());
        expect(displayed).toEqual(original.payload);
        expect(displayed.labels).toEqual(['dev-feedback', 'bug']);
        await editor.screenshot({path: info.outputPath('issue-preview.png')});
        expect((await audit(app)).posts).toHaveLength(0);
        await send.press('Enter');
        await expect.poll(async () => (await audit(app)).posts).toEqual([JSON.stringify(displayed)]);
        const duplicate = await first.memory(await app.evaluate(() => globalThis.lastExecution));
        expect(duplicate.error).toMatch(/review is in progress/);
        const pending = rows();
        expect(pending.reports).toEqual([{id, status: 'confirmed', revision: 1}]);
        const reportDigest = createHash('sha256').update(JSON.stringify(report)).digest('hex');
        const digest = createHash('sha256')
            .update(JSON.stringify([displayed.title, displayed.body, [...displayed.labels].sort()])).digest('hex');
        expect(pending.submissions).toEqual([{repo, key: expect.any(String), fingerprint: expect.any(String),
            reportId: id, reportDigest, revision: 1, approval: original.digest, digest, state: 'pending', url: null}]);
        expect(displayed.body).toContain(pending.submissions[0].fingerprint);
        expect(run(...submit(original)).error.message).toMatch(/pending/i);
        await app.evaluate(() => globalThis.finishPost());
        await expect(editor.getByText(/Publication pending/).first()).toBeVisible();
        const initial = await audit(app);
        expect(initial).toMatchObject({chat: 3, status: 201, posts: [JSON.stringify(displayed)], gets: [],
            unknown: 0, picker: 1, browser: 0});
        await closeElectronApp(app);
        app = null;

        // No publication permissions or reservations are carried by portable JSON.
        // A new review and regroup change the preview but retain the local reservation.
        expect(cli('import', file)).toEqual({id, created: false});
        cli('group', id, 'separate');
        cli('review', id, 'accepted', '--evidence', 'synthetic-recheck');
        const revised = approve();
        expect(revised.digest).not.toEqual(original.digest);
        expect(run(...submit(revised)).error.message).toMatch(/pending/i);
        await checkMcp(tools, report);
        const regrouped = {reports: [{id, status: 'accepted', revision: 3}], submissions: pending.submissions};
        expect(rows()).toEqual(regrouped);

        app = await open(root, store);
        await installMocks(app, file, initial.remote);
        const second = await workspace(app, files);
        expect(second.assistantId).toBe(first.assistantId);
        const {companion} = second;
        await expect(companion.getByText(/3 of 3 roots/)).toBeVisible();
        await button(companion, 'Review evidence').click();
        await companion.getByLabel('Report ID', {exact: true}).fill(id);
        await inspect(companion, 'Accepted');
        await expect(companion.getByText(/Publication pending/).first()).toBeVisible();
        await companion.getByRole('combobox', {name: 'GitHub repository'}).selectOption(repo);
        await expect(companion.getByRole('option', {name: 'Create a public issue'})).toHaveJSProperty('disabled', true);
        expect(await audit(app)).toEqual({posts: [], gets: [], chat: 0, unknown: 0, picker: 0, browser: 0});
        const search = await prepare(companion, 'lookup', 'Search GitHub');
        await search.click();
        await expect(companion.getByText(/Suggested matches · 0 shown.*incomplete/)).toBeVisible();
        expect(rows()).toEqual(regrouped);
        expect(run(...submit(revised)).error.message).toMatch(/pending/i);
        const reconcile = await prepare(companion, 'reconcile', 'Reconcile issue');
        expect(JSON.parse(await companion.getByLabel('GitHub issue JSON').innerText())).toEqual(displayed);
        await expect(companion.getByRole('checkbox', {name: /I approve this GitHub action/}))
            .toHaveAccessibleName('I approve this GitHub action for anikitenko/fdo #8123');
        await companion.screenshot({path: info.outputPath('reconcile.png')});
        await reconcile.click();
        const known = companion.locator('code').filter({hasText: url}).first();
        await expect(known).toBeVisible();
        await expect(companion.getByText(/Verified association. Original creation/)).toBeVisible();
        await inspect(companion, 'Accepted');
        await expect(known).toBeVisible();
        expect(rows()).toEqual({...regrouped, submissions: [{...pending.submissions[0], state: 'associated', url}]});
        expect(cli('inspect', id)).toMatchObject({issues: [{repo, url}], revision: 3, report});
        expect(cli(...submit(approve()))).toMatchObject({created: false, url});
        const final = await audit(app);
        const query = 'repo:' + repo + ' is:issue in:body ' + pending.submissions[0].fingerprint;
        expect(final).toEqual({posts: [], gets: [query, 'issue'], chat: 0, unknown: 0, picker: 0, browser: 0});
        console.log('Synthetic issue', {url, chatSetup: initial.chat, posts: initial.posts.length,
            cliRequests: Number(fs.existsSync(tools.calls)), afterRestart: {...final, gets: final.gets.length}});
    } finally {
        if (app) await closeElectronApp(app);
        fs.rmSync(root, {recursive: true, force: true});
    }
});

test('release check links the measured baseline and retires only on the fixed build after review', async () => releaseScenario());
test('native memory layouts · revalidation and retirement in editor and companion', async ({}, info) => releaseScenario(info));
test('release completion belongs only to the fresh editor or companion result', async () => releaseScenario(null, true));

async function releaseScenario(layoutInfo, checkFreshness = false) {
    test.setTimeout(180000);
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fdo-release-')));
    const {file, store, rows, cli} = localTools(root);
    const fixture = require('../../src/utils/plugins/publishing/releaseControl/oracle.cjs').fixture();
    const stage = path.join(root, 'stage');
    const installed = path.join(root, 'release-control');
    const select = variant => fs.copyFileSync(path.join(stage, variant, 'control.cjs'), path.join(installed, 'control.cjs'));
    const issue = 'https://github.com/anikitenko/fdo/issues/8156';
    let app;
    try {
        const artifacts = require('../../scripts/build-release-control.cjs')(stage);
        fs.mkdirSync(installed);
        select('affected');
        app = await open(root, store, true);
        await installMocks(app, file, null, true);
        const {editor, companion, assistantId, capture, memory} = await workspace(app, null, fixture);
        await expect(companion.getByText('No opportunities yet')).toBeVisible();
        const before = await app.evaluate(() => globalThis.inspectedFiles);
        expect(before).toEqual(expect.arrayContaining(fixture));
        await button(companion, 'Back to task').click();

        // Only the rejected attempt earns a discovery receipt. The workaround
        // is a separate host-checked success on exactly the same original files.
        const task = 'original-guard';
        const prompt = 'Add a final newline to package.json.';
        const manifest = before.find(f => f.path === '/package.json');
        await app.evaluate(() => {globalThis.seeding = true;});
        const planned = await editor.evaluate(data => window.electron.aiCodingAgent.planCode(data), {
            requestId: task, assistantId, prompt, workspaceFiles: before, repairPaths: [manifest.path],
            editorContext: {files: before, attemptId: task, intent: prompt},
        });
        await app.evaluate(() => {globalThis.seeding = false;});
        expect(planned.error).toBeFalsy();
        const accept = {op: 'accepted', capture, assistantId, before, step: 'repair', scoped: true, protectedTests: true};
        const rejected = await memory({...accept, task, attemptId: task,
            changes: [{...manifest, content: manifest.content + '\n'}]});
        expect(await memory({op: 'checked', capture, id: rejected.id, revision: rejected.revision,
            checks: {publishing: 'failed'}, rejected: true})).toMatchObject({revision: 2});
        const pkg = JSON.parse(manifest.content);
        pkg.fdo.compatibility.features = ['pluginDoctorReport'];
        const change = {...manifest, content: JSON.stringify(pkg, null, 2) + '\n'};
        const {id, revision} = await memory({...accept, task: 'declare-feature', changes: [change]});
        const checked = await memory({op: 'checked', capture, id, revision, checks: {publishing: 'passed'}, rejected: false});
        expect(await memory({op: 'applied', capture, id, revision: checked.revision,
            files: before.map(f => f === manifest ? change : f)})).toMatchObject({id, revision: 3});
        const lesson = async read => (await read({op: 'read'})).entries.find(e => e.id === id);
        const {history} = await lesson(memory);
        expect(history.at(-1).outcome).toMatchObject({claim: 'local source pass', initial: 1, remaining: 0,
            resolved: ['feature declarations']});

        await opportunities(companion);
        await expect(companion.getByText(/1 of 3 roots/)).toBeVisible();
        await expect(button(companion, 'Review recheck')).toBeDisabled();
        expect(fs.existsSync(store)).toBe(false);
        await companion.getByLabel('Allow local report export').check();
        await button(companion, 'Save settings').click();
        await button(companion, 'Review evidence').click();
        await companion.getByLabel('Likely cause').selectOption('fdo');
        await companion.getByRole('combobox', {name: /Severity/}).selectOption('high');
        await button(companion, 'Save assessment').click();
        await expect(button(companion, 'Review evidence')).toBeVisible();
        await Promise.all([companion.waitForEvent('close'), button(companion, 'Return to editor').click()]);
        await expect(editor.getByText(/Evidence changed. Reload memory/)).toBeVisible();
        await button(editor, 'Reload memory').click();
        await button(editor, 'Review evidence').click();
        await editor.getByLabel('Single case').selectOption(rejected.id);
        await button(editor, 'Prepare single-case report').click();
        const report = JSON.parse(await editor.getByLabel('Portable report JSON').innerText());
        expect(report.description).toContain('Manual single case report.');
        expect(report.observed).toContain('pluginDoctorReport. Independent roots 1');
        await editor.getByLabel('I reviewed the exact JSON and approve local export').check();
        await button(editor, 'Export report').click();
        await expect(editor.getByText(/Report exported locally/)).toBeVisible();
        await inspect(editor, 'Reported');
        await expect(button(editor, 'Prepare preview')).toHaveCount(0);
        cli('review', report.id, 'accepted', '--evidence', 'synthetic-feature-guard');
        await inspect(editor, 'Accepted');
        const send = await prepare(editor, 'submit', 'Create GitHub issue');
        const payload = JSON.parse(await editor.getByLabel('GitHub issue JSON').innerText());
        await send.click();
        await expect(editor.locator('code').filter({hasText: issue}).first()).toBeVisible();
        const ledger = rows();
        expect(ledger).toMatchObject({reports: [{id: report.id, revision: 1, status: 'accepted'}],
            submissions: [{reportId: report.id, state: 'submitted', url: issue}]});
        const setup = await audit(app);
        expect(setup).toEqual({posts: [JSON.stringify(payload)], gets: [], picker: 1, browser: 0, chat: 1, unknown: 0, scans: []});

        await button(editor, 'Reload memory').click();
        await button(editor, 'Review release link').click();
        expect(await audit(app)).toEqual(setup);
        await button(editor, 'Link release and check baseline').click();
        await expect(editor.getByText('Release linked', {exact: true})).toBeVisible();
        const linked = (await lesson(memory)).release;
        expect(linked).toMatchObject({lesson: id, revision: 3, reportId: report.id, publication: ledger.submissions[0].key,
            affected: {artifact: {digest: artifacts.affected}, report: {baseline: linked.source, staged: linked.workaround,
                criteria: [{name: 'Parenthesized guard stays optional', baseline: 'failed', status: 'passed'},
                    {name: 'Unguarded call requires declaration', baseline: 'passed', status: 'passed'},
                    {name: 'Direct guard stays optional', baseline: 'passed', status: 'passed'}]}}});
        expect(linked.workaround).not.toBe(linked.source);
        await expect(button(editor, 'Review recheck')).toBeDisabled();
        const completion = page => page.getByRole('status').filter({hasText: 'Release evidence updated. Review the current result below.'});
        const invalidate = async page => {
            const region = page.getByRole('region', {name: 'Release checks'});
            await expect(region).toBeVisible();
            await expect(completion(page)).toBeVisible();
            const state = await memory({op:'read'});
            const requests = await audit(app);
            const original = before.find(f => f.path === '/index.ts');
            const restored = await editor.evaluate(({path, content}) => {
                const api = window.__editorTestApi;
                api.createFile(path, content + '\n// temporary edit');
                const edited = api.getFileContent(path);
                api.createFile(path, content);
                return edited !== content && api.getFileContent(path) === content;
            }, original);
            expect(restored).toBe(true);
            await expect(page.getByRole('alert').filter({hasText:/Evidence changed/})).toBeVisible();
            await expect(region).toHaveCount(0);
            await expect(completion(page)).toHaveCount(0);
            expect((await memory({op:'read'})).token).toBe(state.token);
            expect(await audit(app)).toEqual(requests);
            expect(rows()).toEqual(ledger);
        };
        if (checkFreshness) await invalidate(editor);
        select('fixed');
        await button(editor, 'Reload memory').click();
        if (layoutInfo) {
            const state = await memory({op: 'read'});
            const requests = await audit(app);
            await reviewRelease(app, editor, layoutInfo);
            expect((await memory({op: 'read'})).token).toBe(state.token);
            expect(await audit(app)).toEqual(requests);
            expect(rows()).toEqual(ledger);
        }
        const checking = checkFreshness ? await detach(app, editor) : editor;
        await expect(button(checking, 'Review recheck')).toBeEnabled();
        await expect(completion(checking)).toHaveCount(0);
        await button(checking, 'Review recheck').click();
        expect((await audit(app)).scans).toHaveLength(1);
        await button(checking, 'Run local recheck').click();
        if (checkFreshness) {
            await expect(checking.getByText('Workaround retired', {exact:true})).toBeVisible();
            await invalidate(checking);
            await redock(editor, checking);
        }
        await expect(editor.getByText('Workaround retired', {exact: true})).toBeVisible();
        if (layoutInfo) await retiredRelease(app, editor, 'editor', layoutInfo);
        const retired = await lesson(memory);
        expect(retired.history).toEqual(history);
        expect(retired.release).toMatchObject({status: 'retired', affected: linked.affected, oracle: linked.oracle,
            latest: {artifact: {digest: artifacts.fixed}, report: {baseline: linked.source, staged: linked.source,
                revision: linked.oracle, criteria: linked.affected.report.criteria.map(c => ({...c, baseline: 'passed'}))}}});
        expect(await app.evaluate(() => globalThis.inspectedFiles)).toEqual(before);
        const {scans, ...actions} = await audit(app);
        expect({...actions, scans: []}).toEqual(setup);
        expect(scans).toHaveLength(2);
        const [affected, fixed] = scans.map(scan => JSON.parse(scan));
        expect(affected[0]).toEqual([fixture[0].content, []]);
        expect(affected[3]).toEqual([fixture[0].content, ['pluginDoctorReport']]);
        expect(fixed).toEqual([...affected.slice(0, 3), ...affected.slice(0, 3)]);
        const revisionOf = files => createHash('sha256').update(JSON.stringify(
            files.map(f=>[f.path,f.content]).sort(([a],[b])=>a<b?-1:a>b?1:0))).digest('hex');
        expect(linked.source).toBe(revisionOf(before));
        expect(linked.workaround).toBe(revisionOf(before.map(f=>f===manifest?change:f)));
        expect(retired.release.latest.request).not.toBe(linked.affected.request);
        console.log('Synthetic release qualification', {source:linked.source,workaround:linked.workaround,
            oracle:linked.oracle,artifacts,launches:scans.length,history:retired.history.length,
            runtime:await app.evaluate(()=>[process.versions.electron,process.versions.node])});
        expect(rows()).toEqual(ledger);
        await closeElectronApp(app);
        app = null;

        app = await open(root, store, true);
        await installMocks(app, file, null, true);
        const second = await workspace(app, before);
        await expect(second.companion.getByText('Workaround retired', {exact: true})).toBeVisible();
        await expect(completion(second.companion)).toHaveCount(0);
        if (layoutInfo) await retiredRelease(app, second.companion, 'companion', layoutInfo);
        expect((await lesson(second.memory)).release).toEqual(retired.release);
        expect(rows()).toEqual(ledger);
        expect(await audit(app)).toEqual({posts: [], gets: [], picker: 0, browser: 0, chat: 0, unknown: 0, scans: []});
    } finally {
        if (app) await closeElectronApp(app);
        fs.rmSync(root, {recursive: true, force: true});
    }
}

for (const surface of ['editor', 'companion']) {
    test('learning withdrawal retires an approved preview in the owning ' + surface, async () => {
        const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fdo-owner-')));
        const {store, file, rows, cli} = localTools(root);
        let app;
        try {
            app = await open(root, store);
            await installMocks(app, file);
            const first = await workspace(app);
            const {editor, memory} = first;
            const {report} = await seed(app, first, store);
            cli('review', report.id, 'confirmed', '--evidence', 'synthetic-control');
            const initial = await memory({op:'read'});
            const ledger = rows();
            expect(ledger.submissions).toEqual([]);

            // A second editor with the same name but a different draft identity.
            const home = await app.firstWindow();
            const opening = app.waitForEvent('window');
            await app.evaluate(() => {
                globalThis.setup = true;
                globalThis.editorMetadata = Promise.withResolvers();
            });
            await home.evaluate(() => window.electron.system.openEditorWindow({name:'Synthetic',template:'blank'}));
            const other = await opening;
            await expect(other.getByRole('tab', {name:'AI Coding Assistant',exact:true})).toBeVisible();
            // Node module readiness can precede the editor's mocked metadata request.
            await app.evaluate(async () => {
                await globalThis.editorMetadata.promise;
                delete globalThis.editorMetadata;
                globalThis.setup = false;
            });
            const unrelated = cmd => other.evaluate(c => window.electron.aiCodingAgent.memory(c), cmd);
            const {token} = await unrelated({op:'read'});
            expect(token).not.toBe(initial.token);

            const page = surface === 'editor' ? editor : await detach(app, editor);
            if (surface === 'companion') {
                await button(page, 'Review evidence').click();
                await page.getByLabel('Report ID', {exact:true}).fill(report.id);
            }
            await inspect(page, 'Confirmed');
            const action = await prepare(page, 'submit', 'Create GitHub issue');
            const consent = page.getByLabel(/I approve this GitHub action/);
            const requests = await audit(app);
            expect(requests).toMatchObject({posts:[],gets:[],unknown:0});
            expect((await unrelated({op:'configure',token,enabled:true})).enabled).toBe(true);
            await expect(consent).toBeChecked();
            await expect(action).toBeEnabled();
            const off = await memory({op:'learning',enabled:false,token:initial.token});
            expect(off.error).toBeFalsy();
            expect(off.capture).toBeFalsy();
            expect(off.token).not.toBe(initial.token);
            await expect(page.getByRole('alert').filter({hasText:/Evidence changed/})).toBeVisible();
            await expect(consent).toHaveCount(0);
            await expect(action).toHaveCount(0);
            await expect(page.getByLabel('GitHub issue JSON')).toHaveCount(0);
            await button(page, 'Reload memory').click();
            await expect(page.getByText('Repair learning is off', {exact:true})).toBeVisible();
            expect(await audit(app)).toEqual(requests);
            expect(rows()).toEqual(ledger);
            expect((await memory({op:'read'})).token).toBe(off.token);
        } finally {
            if (app) await closeElectronApp(app);
            fs.rmSync(root, {recursive:true,force:true});
        }
    });
}

test('native memory layouts · evidence, approval and pending reconciliation in editor and companion', async ({}, info) => {
    test.setTimeout(180000);
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fdo-knowledge-')));
    const {store, file, rows, cli} = localTools(root);
    let app;
    try {
        app = await open(root, store);
        await installMocks(app, file);
        const first = await workspace(app);
        const {editor, memory} = first;
        const {report, files} = await seed(app, first, store);
        await inspect(editor, 'Reported');
        await expect(button(editor, 'Prepare preview')).toHaveCount(0);
        cli('review', report.id, 'confirmed', '--evidence', 'synthetic-control');
        const {payload} = cli('issue-preview', report.id, '--repo', repo);
        // Observe only. All commands, including the replay of a retired offer,
        // still run through the original registered handler and real ledger.
        await app.evaluate(({ipcMain}) => {
            const channel = 'ai-coding-agent:memory';
            const handle = ipcMain._invokeHandlers.get(channel);
            globalThis.memoryActions = [];
            ipcMain._invokeHandlers.set(channel, async (event, command) => {
                globalThis.memoryActions.push(command.op + (command.action ? '/' + command.action : ''));
                const result = await handle(event, command);
                if (command.op === 'improvementPublication' && command.action === 'prepare' && result.approval)
                    globalThis.offered = {...command, action: 'execute', approval: result.approval, approved: true};
                return result;
            });
        });
        const snapshot = async () => ({
            token: (await memory({op: 'read'})).token, network: await audit(app), ledger: rows(),
            feedback: createHash('sha256').update(fs.readFileSync(path.join(store, 'feedback.sqlite'))).digest('hex'),
        });
        const initial = await snapshot();
        expect(initial.network).toEqual({posts: [], gets: [], chat: 3, unknown: 0, picker: 1, browser: 0});
        async function reopen(page) {
            await button(page, 'Review evidence').press('Enter');
            await page.getByLabel('Report ID', {exact: true}).fill(report.id);
            await inspect(page, 'Confirmed');
        }
        for (const surface of ['editor', 'companion']) {
            const page = surface === 'editor' ? editor : await detach(app, editor);
            const capture = await qualify(app, page, surface, info);
            await section(page, 'overview', 'Overview');
            const repairs = button(page, 'Inspect repairs');
            await expect(repairs).toBeEnabled();
            await capture('overview', page.getByRole('heading', {name: 'Overview', exact: true}), repairs, {contrast: true});
            await repairs.press('Enter');
            const evidence = page.getByRole('main', {name: 'Memory evidence'});
            await expect(evidence.getByRole('status').filter({hasText: 'retained repairs'})).toHaveText('3 of 3 retained repairs');
            await button(evidence, 'Inspect evidence').first().press('Enter');
            const panel = page.getByRole('region', {name: 'Repair evidence'});
            const history = button(panel, 'Check history');
            await history.press('Enter');
            await expect(history).toHaveAttribute('aria-expanded', 'true');
            expect(await panel.ariaSnapshot()).toContain('publishing failed');
            await expect(button(panel, 'Inspect source')).toBeVisible();
            await capture('inspector', panel.getByRole('heading').first(), history);
            await section(page, 'overview', 'Overview');
            await button(page, 'Review opportunities').press('Enter');
            await expect(page.getByText(/3 of 3 roots/)).toBeVisible();
            await reopen(page);
            const independent = page.getByRole('group', {name: 'Independent roots'});
            await expect(independent).toContainText('3');
            await capture('opportunity', button(page, 'Close review'), button(page, 'Inspect local report'));
            await page.getByRole('combobox', {name: 'GitHub repository'}).selectOption(repo);
            await page.getByRole('combobox', {name: 'GitHub action'}).selectOption('submit');
            const prepareButton = button(page, 'Prepare preview');
            await prepareButton.press('Enter');
            const preview = page.getByRole('heading', {name: /Prepared locally/});
            await expect(preview).toBeFocused();
            await expect(button(page, 'Create GitHub issue')).toBeDisabled();
            expect(await page.getByLabel('Issue title', {exact: true}).textContent()).toBe(payload.title);
            expect(await page.getByLabel('Issue labels', {exact: true}).textContent()).toBe(payload.labels.join(', '));
            const body = page.getByLabel('Issue body', {exact: true});
            expect(await body.textContent()).toBe(payload.body);
            await capture('publication', preview, button(page, 'Cancel preview'));
            const approval = page.getByRole('checkbox', {name: /I approve this GitHub action/});
            await expect(approval).toHaveAccessibleName('I approve this GitHub action for ' + repo);
            await preview.focus();
            await page.keyboard.press('Tab');
            await expect(body).toBeFocused();
            await page.keyboard.press('Tab');
            await expect(button(page, 'Inspect exact JSON')).toBeFocused();
            await page.keyboard.press('Enter');
            const json = page.getByLabel('GitHub issue JSON');
            await expect(json).toBeVisible();
            expect(JSON.parse(await json.innerText())).toEqual(payload);
            await page.keyboard.press('Enter');
            await expect(json).toBeHidden();
            await page.keyboard.press('Tab');
            await expect(button(page, 'Copy issue JSON')).toBeFocused();
            await page.keyboard.press('Tab');
            await expect(approval).toBeFocused();
            await page.keyboard.press('Space');
            await expect(button(page, 'Create GitHub issue')).toBeEnabled();
            await page.keyboard.press('Escape');
            await expect(prepareButton).toBeFocused();
            await expect(preview).toHaveCount(0);
            expect(await snapshot()).toEqual(initial);
            if (surface === 'companion') await redock(editor, page);
        }
        const readActions = await app.evaluate(() => globalThis.memoryActions);
        expect(readActions.filter(op => !['read', 'issueLearning', 'captureState', 'memoryEvolution',
            'improvementPublication/inspect', 'improvementPublication/prepare', 'improvementPublication/cancel'].includes(op))).toEqual([]);
        console.log('Inspection actions', readActions);
        const replay = await memory(await app.evaluate(() => globalThis.offered));
        expect(replay.error).toMatch(/changed|expired|review/i);
        expect(await snapshot()).toEqual(initial);
        await reopen(editor);
        const publish = await prepare(editor, 'submit', 'Create GitHub issue');
        await publish.press('Enter');
        await expect.poll(async () => (await audit(app)).posts).toEqual([JSON.stringify(payload)]);
        await expect(editor.getByRole('status').filter({hasText: /Waiting for GitHub/})).toBeVisible();
        await expect(button(editor, 'Inspect local report')).toBeDisabled();
        expect(rows().submissions).toMatchObject([{reportId: report.id, state: 'pending', url: null}]);
        await app.evaluate(() => globalThis.finishPost());
        await expect(editor.getByText(/Publication pending/).first()).toBeVisible();
        const pending = await snapshot();
        expect(pending.network).toMatchObject({posts: [JSON.stringify(payload)], gets: [], chat: 3, unknown: 0, picker: 1, browser: 0});
        for (const surface of ['editor', 'companion']) {
            const page = surface === 'editor' ? editor : await detach(app, editor);
            const capture = await qualify(app, page, surface, info);
            if (surface === 'companion') await reopen(page);
            const status = page.getByText(/Publication pending/).first();
            await expect(status).toBeVisible();
            await page.getByRole('combobox', {name: 'GitHub repository'}).selectOption(repo);
            await expect(page.getByRole('option', {name: 'Create a public issue'})).toHaveJSProperty('disabled', true);
            await page.getByRole('combobox', {name: 'GitHub action'}).selectOption('reconcile');
            const prepareButton = button(page, 'Prepare preview');
            await expect(prepareButton).toBeDisabled();
            await page.getByLabel('Issue number').fill('8123');
            await capture('pending', status, prepareButton);
            await prepareButton.press('Enter');
            await expect(button(page, 'Reconcile issue')).toBeDisabled();
            await button(page, 'Cancel preview').press('Enter');
            await expect(prepareButton).toBeFocused();
            expect(await snapshot()).toEqual(pending);
            if (surface === 'companion') {
                // An editor change invalidates an approved but unsent check
                // in the companion. Restoring the same bytes gives no authority.
                await prepareButton.press('Enter');
                await page.getByRole('checkbox', {name: /I approve this GitHub action/}).press('Space');
                await expect(button(page, 'Reconcile issue')).toBeEnabled();
                const stale = await app.evaluate(() => globalThis.offered);
                const edit = value => editor.evaluate(v => window.__editorTestApi.createFile('/timer.ts', v), value);
                const changed = () => app.evaluate(() => globalThis.memoryActions.filter(action => action === 'lessonSourceChanged').length);
                const changes = await changed();
                await edit('window.clearTimeout(2)');
                await expect.poll(changed).toBeGreaterThan(changes);
                expect(await editor.evaluate(() => window.__editorTestApi.getFileContent('/timer.ts'))).toBe('window.clearTimeout(2)');
                await expect(page.getByRole('alert').filter({hasText: /Evidence changed/})).toBeVisible();
                await edit(files.find(f => f.path === '/timer.ts').content);
                await expect(button(page, 'Reconcile issue')).toHaveCount(0);
                expect((await memory(stale)).error).toMatch(/changed|expired|review/i);
                expect(await snapshot()).toEqual(pending);
            }
        }
    } finally {
        if (app) await closeElectronApp(app);
        fs.rmSync(root, {recursive: true, force: true});
    }
});
