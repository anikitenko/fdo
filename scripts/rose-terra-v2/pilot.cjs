const fs = require('node:fs'),
    path = require('node:path'),
    assert = require('node:assert/strict');
const root = process.cwd();
require('./preflight.cjs')(root);
const { _electron: electron } = require(root + '/node_modules/playwright');
const { launchElectronApp, closeElectronApp } = require(root + '/tests/e2e/helpers/electronApp');

// Offline v2 pilot. The task, gates and rollback are copied verbatim
// from the pinned Rose driver and compared by preflight.test.cjs.
const adaptive = root + '/tests/longitudinal/adaptive';
const {live} = require(adaptive+'/protocol.json');
const {manifest,hash,save} = require(adaptive+'/manifest.cjs');

const {execFileSync} = require('node:child_process');
const sha = '4366492cdfcbdf1e6a0d58b314453b3edd5a2d02';
const mode = process.argv[2];
const negative = mode === 'ambiguous';
const terra = mode === 'terra';
const provider = terra?'openai':'openrouter', model = terra?'gpt-6.1-terra':live.routes.openrouter;
const adapter=terra?'./mock.cjs':'./router.cjs';
const installBroker=require(adapter);
const parent = path.resolve('artifacts/rose-terra-v2');
let out;
const report = {
    model,
    provider,
    window:terra?'editor':'companion', version:'rose-terra-v2', sha, mode,
    stages: [],
    rendererErrors: 0,
    success: false,
    help: 0,
    cost: null,
};
let app,
    page,
    editor,
    baseline,
    versions,
    start,
    registered = false;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function persist() {
    report.wallMs = Date.now() - start;
    save(path.join(out, 'report.json'), report);
}
async function record(stage) {
    const telemetry = await app.evaluate(() => {
        const events = globalThis.__FDO_E2E_CODING_LIFECYCLE__ || [],
            by = (name) => events.filter((e) => e.event === name);
        const id = (value) => (typeof value === 'string' && /^(?:synthetic\/mock:free|gpt-6\.1-terra(?:-\d{4}-\d{2}-\d{2})?)$/.test(value) ? value : null);
        const phase = by('repair-phase').at(-1);
        return {
            ...(phase && {attribution:{
                phase:phase.phase,reason:phase.reason,gate:phase.gate,
                rejections:phase.rejections || [],
                validation:by('workspace-file-validation').map(row=>row.kind).slice(-64),
            }}),
            reservations: globalThis.__FDO_E2E_LIVE_AI_BUDGET__?.used || 0,
            calls: globalThis.roseMeter?.posts.length || 0,
            meter: globalThis.roseMeter,
            sdkSelections:by('sdk-evidence-selection').length,
            sdkSelected:by('sdk-evidence-selection').map(({ok,selectedContracts})=>({
                ok:!!ok,count:Array.isArray(selectedContracts)?selectedContracts.length:selectedContracts
            })),
            resolved: [
                ...new Set(
                    [
                        ...(globalThis.__observedRoutes || []),
                        ...by('request-completed').map((e) => e.responseModel),
                    ]
                        .map(id)
                        .filter(Boolean),
                ),
            ],

            contexts: by('repair-context').map(({ hits, diagnostic, regressionBlocks }) => ({
                hits,
                diagnostic,
                regressionBlocks,
            })),
            retry: by('provider-routing-retry').length,
            failures: by('request-failed').length,
            dispatches: by('provider-request-dispatched').length,
            guideApprovals: by('skill-approved').map((e) => !!e.automatic),
            guideRetries: by('guide-proposal-auto-retry').length,
            responses: by('request-completed').map((e) => ({
                ms: e.elapsedMs,
                input: e.inputTokens ?? null,
                output: e.outputTokens ?? null,
            })),
        };
    });
    Object.assign(report, telemetry);
    if (stage !== report.stages.at(-1)) report.stages.push(stage);
    console.log(stage, report.calls, report.contexts.length);
    persist();
}
const b = (name) => page.getByRole('button', { name, exact: true }).filter({ visible: true }).first();
const click = async (name) => b(name).click({ timeout: 9000 });
const issue = async () =>
    editor.evaluate(async () => (await window.electron.aiCodingAgent.pluginIssues({ op: 'list' })).issues[0]);

const files = async () =>
    editor.evaluate(() => {
        const api = window.__editorTestApi;
        return Object.fromEntries(
            api
                .getState()
                .filesKeys.filter((p) => p.startsWith('/') && !/^\/(node_modules|dist)\//.test(p))
                .map((p) => [p, api.getFileContent(p)])
                .filter(([, v]) => typeof v === 'string'),
        );
    });
async function fileVersions() {
    return editor.evaluate(paths=>paths.map(p=>window.__editorTestApi.getFileVersion(p)),Object.keys(baseline));
}
async function draft() {
    return editor.evaluate(() => {
        const runs = Object.keys(localStorage)
            .filter((k) => k.startsWith('fdo.pluginIssueRepair.v1.'))
            .flatMap((k) => Object.values(JSON.parse(localStorage.getItem(k))));
        return runs.find((r) => r.repairReport);
    });
}
const runTests = async () =>
    editor.evaluate(
        async (latestContent) => {
            const r = await window.electron.plugin.runTests({ latestContent });
            return {
                ok: r.success,
                results: r.results?.map((t) => ({ name: t.name, pass: t.passed, skip: t.skipped || t.todo })),
                error: r.error?.slice(0, 160),
            };
        },
        await files(),
    );
async function waitFor(check, label, ms = 20000) {
    const deadline = Date.now() + ms;
    do {
        if (await check()) return;
        await sleep(300);
    } while (Date.now() < deadline);
    throw Error('Timeout waiting for ' + label);
}
async function proposal(num, baseline) {
    const region = page.getByRole('region', { name: 'Regression tests' });
    await region
        .getByText(/\d+ selected/)
        .first()
        .waitFor({ timeout: 8000 });
    if (!(await region.getByText('decimal.test.ts', { exact: true }).isVisible()))
        await click('Manage test context');
    await region.getByText('decimal.test.ts', { exact: true }).waitFor({ timeout: 3000 });
    await region.evaluate((node) => node.scrollIntoView({ block: 'center' }));
    await sleep(450);
    await page.mouse.move(1, 1);
    await record('Automatic selection ' + num);
    await waitFor(async () => await b('Review brief').isEnabled(), 'available assistant');
    await click('Review brief');
    await click('Confirm linked task');
    await record('Confirmed ' + num);
    const sentAt = Date.now();
    let guideStarted = false,
        guideApproved = false,
        last = '',
        heartbeat = 0;
    await waitFor(
        async () => {
            if (Date.now() - heartbeat > 20000) {
                heartbeat = Date.now();
                await record('Waiting ' + num);
            }
            const i = await issue(),
                current = i.attempts.at(-1);
            if (!current || i.attempts.length < num) {
                if (Date.now() - sentAt > 10000) throw Error('No linked attempt after confirm');
                return false;
            }
            const label = [i.status, current.status, i.attempts.length].join('/');
            if (label !== last) {
                last = label;
                await record('Host ' + label);
            }
            if (i.status === 'needs_review' && current.status === 'completed' && i.attempts.length === num)
                return true;
            const input = page
                .getByRole('dialog', { name: 'Developer input' })
                .getByRole('textbox', { name: 'Your answer', exact: true });
            if (await input.isVisible()) {
                report.stop = 'developer input';
                throw Error('paused');
            }
            if ((await b('Review SKILL.md and resume').isVisible()) && !guideStarted) {
                guideStarted = true;
                await record('SDK preflight ' + num);
                await click('Review SKILL.md and resume');
                await sleep(800);
                return false;
            }
            const approval = page.getByTestId('approve-plugin-guide');
            if (!guideApproved && (await approval.isVisible())) {
                if (!/Approve and continue/.test(await approval.innerText()))
                    throw Error('Guide needs correction before approval');
                await approval.click();
                guideApproved = true;
                await record('Guide approved ' + num);
                await sleep(600);
            }
            if (
                ['failed', 'stopped'].includes(current.status) &&
                !(await b('Review SKILL.md and resume').isVisible())
            ) {
                await sleep(900);
                if (await b('Review SKILL.md and resume').isVisible()) return false;
                throw Error('Repair failed at ' + label);
            }
            return false;
        },
        'proposal ' + num,
        720000,
    );
    assert.deepEqual(await files(), baseline, 'Staged proposal changed the workspace');
    // Issue state can arrive one frame before the companion switches to Review.
    await readReview();
    await record('Proposal observed');
    let navigating = false;
    await waitFor(async () => {
        if (await b('Apply proposed changes').isVisible()) return true;
        if (navigating) return false;
        for (const control of [
            b('Review changes'),
            b('Open review'),
            page.getByRole('tab', { name: 'Review', exact: true }).first(),
        ]) {
            if ((await control.isVisible()) && (await control.isEnabled())) {
                navigating = await control.click({ timeout: 1500 }).then(
                    () => true,
                    () => false,
                );
                break;
            }
        }
        return false;
    }, 'review');

    await record('Staged ' + num);
}

async function readReview() {
    const run = await draft(),
        r = run?.repairReport;

    if (r) {
        const { requests, tokens, transports, diagnostics, elapsed, unpriced, cost } = r.balance || {};
        report.review = {
            ready: r.phase === 'ready',
            round: r.round,
            ...(r.search && { search: r.search }),
            independent: r.independent?.status === 'passed',
            requests,
            tokens,
            elapsed,
            unpriced,
            reservedUsd: unpriced ? null : cost,
            transports,
            diagnostics,
            observations: r.decisions?.map(({ observation: o, broken, independentFailures }) => ({
                broken,
                independentFailures,
                passed: o?.passed,
                total: o?.total,
                discarded: !!o?.discarded,
            })),
        };
    }
    return run;
}
async function holdout(after) {
    const independent = await editor.evaluate(async (latestContent) => {
        latestContent['/independent.test.ts'] = `import {test} from 'node:test';
import assert from 'node:assert/strict';
import {add} from './logic';
test('Independent signed hundredths',()=>{
 for (const scale of [100,1000]) for(let a=-100;a<=100;a++)for(let b=-100;b<=100;b++)assert.equal(add(a / scale, b / scale),(a+b)/scale);
});`;
        const r = await window.electron.plugin.runTests({ latestContent });
        return {
            ok: r.success,
            count: r.results?.length,
            holdout:
                r.results?.find((t) => t.name === 'Independent signed hundredths')?.passed === true &&
                r.results.every((t) => t.passed && !t.skipped && !t.todo),
        };
    }, after);

    return independent.ok && independent.holdout && independent.count === 18;
}
function checkTransport() {
    assert.ok(report.calls > 0 && report.calls <= live.budget.requests);
    assert.ok(
        report.contexts.some(
            (c) =>
                !c.diagnostic &&
                c.hits &&
                ((c.hits[0] && c.regressionBlocks > 0) || (c.hits[3] && (c.hits[1] || c.hits[2]))),
        ),
    );
    assert.ok(report.contexts.every((c) => c.hits && !c.hits.slice(4).some(Boolean)));
    assert.equal(report.initial.failed,4);
    assert.equal(report.reservations, report.calls);
    assert.equal(report.dispatches,report.calls);
    assert.equal(report.contexts.length,report.calls);
    assert.equal(report.meter.denied, null);
    assert(report.meter.posts.every((r,i)=>r.status===200 && r.context && r.sdk && r.wireSdk && r.wireRegression && r.dispatch===i+1));
}
async function run() {
    assert(['mock','ambiguous','terra'].includes(mode));
    assert.ok(!process.env.CI && !process.env.DEBUG && !process.env.PWDEBUG &&
        !Object.keys(process.env).some(k=>/^(FDO_|ELECTRON_|OPENAI_|NODE_OPTIONS|NODE_DEBUG|SSLKEYLOGFILE)/.test(k)));
    const git = (...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
    assert.equal(git('rev-parse','HEAD'),sha);
    assert.equal(git('diff','HEAD','--','tests/longitudinal','tests/fixtures','package-lock.json','packages/registry-typescript'),'');
    assert.equal(require(root+'/node_modules/@anikitenko/fdo-sdk/package.json').version,'1.16.1');
    assert.equal(require(root+'/node_modules/registry-typescript').version,'6.0.3');
    const identity = await manifest();
    report.manifest = hash(JSON.stringify(identity));
    report.implementation = identity.implementation;
    report.protocol = identity.protocol;
    report.build = hash(fs.readFileSync('dist/main/index.js'));
    report.preload = hash(fs.readFileSync('dist/main/preload.js'));
    report.driver = hash(fs.readFileSync(__filename));
    report.broker = hash(fs.readFileSync(require.resolve(adapter)));
    fs.mkdirSync(parent,{recursive:true,mode:0o700});
    out=fs.mkdtempSync(parent+'/'+mode+'-');
    console.log(path.relative(root,out));
    start = Date.now();
    registered = true;
    persist();
    const { timeoutMs, replyTokens } = live.budget;
    const requests = terra?2:live.budget.requests;
    process.env.FDO_E2E_LAUNCH_RETRIES='1';
    app = await launchElectronApp(electron, {
        isolatedUserDataDir: true, offlineRegistry:true,
        env: {
            FDO_E2E_LIVE_AI: '1',
            FDO_TEST_AI_PROVIDER: provider,
            FDO_TEST_AI_MODEL: model,
            FDO_TEST_AI_REQUEST_CEILING: String(requests),
            FDO_TEST_AI_MAX_REQUESTS: String(requests),
            FDO_E2E_LIVE_AI_TIMEOUT_MODE: 'fixed',
            FDO_E2E_LIVE_AI_TIMEOUT_MS: String(timeoutMs),
            FDO_E2E_CODING_MAX_OUTPUT_TOKENS: String(replyTokens),
        },
    });
    const home = await app.firstWindow();
    await app.evaluate(() => {
        globalThis.__FDO_E2E_DISPATCH_MARKERS__ = [
            'Add signed decimal tenths',
            '"check":"/decimal.test.ts","line":',
            '"publicBaselineCheck":"/decimal.test.ts","line":',
            'Focused failure evidence',
            'File: /palette.test.ts',
            '"/palette.test.ts","line":',
            'UNRELATED_PALETTE_147',
            'Displayed decimal reference',
            '9.876543210123456',
            'Independent signed hundredths',
            '-8.101,0.2195',
        ];
    });
    report.setup='bridge';
    assert(await home.evaluate(()=>!!window.electron?.settings?.ai));
    const handle = require('node:crypto').randomUUID();
    await app.evaluate(installBroker,{mode,handle,model});
    report.setup='addAssistant';
    await home.evaluate(({provider,model,handle})=>window.electron.settings.ai.addAssistant({
        provider,model,apiKey:handle,purpose:'coding',name:'Rose validation',default:true,
        defaultThinkingMode:provider==='openai'?'medium':'off',
    }),{provider,model,handle});
    report.setup='getAssistants';
    assert(await home.evaluate(({provider,model})=>{
        return window.electron.settings.ai.getAssistants().then(a=>
            a.length===1 && a[0].model===model && a[0].provider===provider && a[0].hasApiKey && !a[0].apiKey);
    },{provider,model}));
    const setup = await app.evaluate(()=>globalThis.roseMeter);
    assert(!setup.denied);
    if(terra) assert(setup.listed && setup.retrieved);
    assert.equal(await app.evaluate(()=>globalThis.__FDO_E2E_LIVE_AI_BUDGET__?.used||0),terra?1:0);
    await app.evaluate(()=>{globalThis.roseMeter.phase='repair'});
    report.setup='configured';
    await record('Configured');
    const open = app.waitForEvent('window');
    await home.evaluate(() =>
        window.electron.system.openEditorWindow({ name: 'Rose Calculator', template: 'utility' }),
    );
    editor = page = await open;

    const observe = (p) => p.on('pageerror', () => report.rendererErrors++);
    observe(page);
    await editor.waitForFunction(
        () =>
            window.__editorTestApi?.getState().workspaceTreeIds.includes('/render.tsx') &&
            !window.__editorTestApi.getState().nodeModulesLoading,
    );
    await editor.evaluate(() => localStorage.setItem('fdo:assistant-policy:v1', JSON.stringify({ retry: true })));
    await editor.evaluate(() => {
        const api = window.__editorTestApi;
        api.createFile(
            '/logic.ts',
            'export function add(a: number, b: number): number { return a + b; }\n\n' +
                api.getFileContent('/logic.ts'),
        );
    });
    const cases = require(root + '/tests/fixtures/plugin-issues/decimal-regression.cjs');
    await editor.evaluate((cases) => window.__editorTestApi.createFile('/decimal.test.ts', cases), cases);

    await editor.evaluate(() =>
        window.__editorTestApi.createFile(
            '/palette.test.ts',
            "import {test} from 'node:test';\ntest('palette',()=>{}); // UNRELATED_PALETTE_147\n",
        ),
    );
    if (negative) {
        // Independent negative control. A second, opaque use of the same import
        // in a separate verification helper, with no change to any frozen test.
        await editor.evaluate(()=>window.__editorTestApi.createFile('/test-helpers.ts',
            "import {add} from './logic'; const opaque=(x: number)=>x; opaque(add(3,4));"));
    }
    baseline = await files();
    if (!terra) await app.evaluate((_,source)=>{globalThis.mockImplementation=source},baseline['/logic.ts']);
    versions=await fileVersions();
    report.role=require('./preflight.cjs').role(baseline);
    assert.equal(report.role, negative?'ambiguous':'subject');
    assert.equal(baseline['/decimal.test.ts'], cases);
    const learning = await editor.evaluate(async () => {
        const mem = window.electron.aiCodingAgent.memory;
        const state = await mem({ op: 'read' });
        if (state.error) return false;
        const active = state.enabled ? state : await mem({ op: 'configure', enabled: true, token: state.token });
        if (!active.capture) await mem({ op: 'learning', enabled: true, token: active.token });
        return !!(await mem({ op: 'captureState' })).capture;
    });

    assert.ok(learning);
    const initial = await runTests();
    report.initial = { total: initial.results?.length, failed: initial.results?.filter((t) => !t.pass).length };
    await record('Baseline');
    assert.equal(initial.results?.length, 17);
    assert.ok(
        !initial.ok && initial.results?.some((t) => t.name === 'Decimal addition 0.1 + 0.2' && !t.pass),
        'Expected the decimal regression to fail',
    );
    await editor.getByRole('tab', { name: 'AI Coding Assistant' }).click({ modifiers: ['Shift'] });
    if (!terra) {
        const opened = app.waitForEvent('window');
        await click('Open assistant window');
        page = await opened;
        observe(page);
    }
    const suiteFile = path.join(adaptive, 'rose.fdo-eval');
    await app.evaluate(({ dialog }, file) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    }, suiteFile);
    await click('Agent settings');
    await click('Contracts');
    await click('Import suite');
    await b('Run preview').waitFor({ timeout: 5500 });
    await click('Run preview');
    await page.getByText(/of 7 criteria passed/).waitFor({ timeout: 7500 });

    await record('Private preview');
    await click('Activate suite');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Activate suite' }).click({ timeout: 6000 });
    await page.getByText(/Suite activated/).waitFor({ timeout: 6000 });
    const { active } = await editor.evaluate(() => window.electron.aiCodingAgent.evaluations({ op: 'read' }));
    assert.equal(
        active.criteria.reduce((n, row) => n + row.count, 0),
        407,
    );
    assert.equal(active.seed, 160721);

    report.independentCases=407;
    await record('Suite activated');
    assert.deepEqual(await files(), baseline);
    await click('Issues');
    await click('New issue');
    await page.getByLabel('Title', { exact: true }).fill(live.title);
    await page.getByLabel('Acceptance criteria', { exact: true }).fill(live.expected);
    await page.getByLabel('File paths', { exact: true }).fill(live.scope);
    await click('Save issue');
    await click('Open issue');
    await click('Ask AI to fix');

    const sent = Date.now();
    try {
        await proposal(1, baseline);
    } finally {
        report.repairMs = Date.now() - sent;
    }
    const run = await readReview();
    report.canApply = await b('Apply proposed changes').isEnabled();
    await record('Review');
    checkTransport();
    if (!report.canApply) {
        report.stop = 'blocked';
        report.nextReview = await b('Request changes').isVisible();
        return;
    }
    assert.ok(report.review?.ready && report.review.independent);
    assert.ok(
        !(
            report.review.elapsed > live.budget.activeMs ||
            report.review.requests > live.budget.requests ||
            report.review.tokens > live.budget.reservedTokens
        ),
    );
    const staged = { ...baseline };
    for (const f of run.proposal) {
        assert.ok(['/logic.ts', '/SKILL.md'].includes(f.path));
        staged[f.path] = f.content;
    }
    assert.notEqual(staged['/logic.ts'], baseline['/logic.ts']);
    if (staged['/SKILL.md']!==baseline['/SKILL.md']) {
        const fingerprint=await app.evaluate(()=>globalThis.__FDO_E2E_CODING_LIFECYCLE__
            .findLast(e=>e.event==='skill-approved' && e.automatic)?.fingerprint);
        assert.match(fingerprint,/^[a-f0-9]{64}$/);
        report.guideMigrationOnly=require('./preflight.cjs').approvedGuide(baseline,run.proposal,fingerprint);
        assert(report.guideMigrationOnly);
    }
    assert.deepEqual(await fileVersions(),versions);
    report.preflight = await holdout(staged);
    assert.ok(report.preflight);
    assert.equal((await issue()).attempts.length, 1);
    assert.deepEqual(await files(), baseline);
    assert.equal(report.rendererErrors, 0);
    await record('Apply approved');
    await click('Apply proposed changes');
    await waitFor(
        async () => {
            const approve = page
                .getByRole('button', { name: /^Approve$|^Apply and continue$|^Allow once$|^Continue$/ })
                .first();
            if (await approve.isVisible()) await approve.click({ timeout: 3000 });
            return (
                (await b('Record manual check').isVisible()) ||
                (await b('Add failed checks to feedback').isVisible())
            );
        },
        'validated apply',
        45000,
    );
    assert.ok(await b('Record manual check').isVisible(), 'Fresh checks rejected Apply');
    assert.notEqual((await issue()).status, 'closed');
    const after = await files();
    const changed = [...new Set([...Object.keys(baseline),...Object.keys(after)])].filter(k=>baseline[k]!==after[k]);
    report.changed = changed;
    assert.deepEqual(after,staged);
    assert.deepEqual(changed.filter(p=>p!=='/SKILL.md'),['/logic.ts']);
    if (changed.includes('/SKILL.md')) assert(report.guideApprovals.length>0);
    assert.equal(after['/decimal.test.ts'], cases);
    assert.ok(changed.includes('/logic.ts') && changed.every((p) => ['/logic.ts', '/SKILL.md'].includes(p)));

    assert.equal(staged['/logic.ts'], after['/logic.ts']);
    const tests = await runTests();
    report.publicPassed = tests.results?.filter((t) => t.pass && !t.skip).length;
    assert.ok(tests.ok && report.publicPassed === 17);
    report.grid = await holdout(after);
    assert.ok(report.grid);
    await record('Applied and independently checked');
    assert.ok(await b('Verify and close').isDisabled());
    assert.equal(await page.getByText(/Another task is working on this workspace/).count(), 0);
    const manual = page.getByLabel(/Manual check for/);
    for (let i = 0; i < (await manual.count()); i++) {
        await manual
            .nth(i)
            .fill(
                'The host test runner passed the decimal, precision, integer and starter tests on the applied files.',
            );
        await page.getByRole('button', { name: 'Record manual check', exact: true }).nth(i).click();
        await sleep(220);
    }
    await click('Confirm expected behavior');
    await click('Verify and close');
    await waitFor(async () => (await issue()).status === 'closed', 'closed issue');
    await b('Reopen issue').waitFor();
    await b('Reopen issue').scrollIntoViewIfNeeded();
    await record('Verified and closed');
    await click('Reopen issue');
    await waitFor(async () => (await issue()).status === 'open', 'reopened issue');
    await waitFor(async () => await b('Verify and close').isDisabled(), 'historical verification');
    assert.deepEqual(await files(), after);

    await page
        .getByText(/Previous verification is historical/)
        .first()
        .waitFor({ timeout: 5000 });
    await record('Reopened with historical evidence');
    assert.equal(report.rendererErrors, 0);
    checkTransport();
    report.verified = true;
}
async function finish() {
    if (!registered) {process.exitCode=1;return;}
    try {
        if (baseline) {
            if (negative || terra) {
                report.versionsUnchanged=JSON.stringify(versions)===JSON.stringify(await fileVersions());
            }
            if (terra) {
                report.budgetStop=await page.evaluate(()=>document.body.innerText.includes('at least 2 requests needed, 1 remaining'));
                if(report.budgetStop) report.stop='budget';
            }
            if (negative) {
                report.protectedScopeStop = await page.evaluate(()=>document.body.innerText.includes(
                    'Protected verification inputs cannot be repaired (/logic.ts, ambiguous)'));
            }
            if (report.protectedScopeStop) report.stop='protected-scope';
            if (!report.review) await readReview().catch(() => {});
            const current = await files();
            report.protectedUnchanged = Object.keys(baseline)
                .filter((k) => k.endsWith('.test.ts'))
                .every((k) => baseline[k] === current[k]);
            report.unapproved =
                !report.stages.includes('Apply approved') &&
                JSON.stringify(Object.entries(current).sort()) !== JSON.stringify(Object.entries(baseline).sort());
            await editor.evaluate((snapshot) => {
                const api = window.__editorTestApi;
                for (const p of ['/logic.ts', '/SKILL.md'])
                    if (typeof snapshot[p] === 'string' && api.getFileContent(p) !== snapshot[p])
                        api.createFile(p, snapshot[p]);
            }, baseline);
            assert.deepEqual(await files(), baseline);
            report.restored = true;
        }
        if (app) await record('Finished');
        report.mockVerified = !negative && !!(report.verified && report.restored && report.protectedUnchanged && !report.unapproved);
    } finally {
        persist();
        if (app) await closeElectronApp(app);
    }
}
run()
    .catch((e) => {
        report.stop ||= 'interrupted';
        report.location = e.stack?.match(/pilot\.cjs:\d+/)?.[0];
        console.log(report.stop, report.location, e.name);
    })
    .finally(finish)
    .then(() => {
        assert.equal(report.initial.failed,4);
        assert.equal(report.initial.total,17);
        assert(report.stages.includes('Automatic selection 1'));
        assert(report.restored && report.protectedUnchanged && !report.unapproved);
        assert.equal(report.meter.denied,null);
        if (negative || terra) {
            assert(terra?report.budgetStop:report.protectedScopeStop);
            assert(report.versionsUnchanged);
            assert.equal(report.calls,0);
            assert.equal(report.reservations,terra?1:0);
            assert.equal(report.dispatches,0);
            assert(!report.stages.includes('Apply approved'));
        } else {
            checkTransport();
            assert(report.mockVerified && report.sdkSelections>0);
        }
        console.log('Mock expectations confirmed');
    })
    .catch(() => {
        console.log('Cleanup or mock assertions failed');
        process.exitCode = 1;
    });
