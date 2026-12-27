const { test, expect, _electron: electron } = require('@playwright/test');
const { launchElectronApp, closeElectronApp } = require('./helpers/electronApp');
const { randomUUID } = require('node:crypto');
const { live } = require('../longitudinal/adaptive/protocol.json');
const decimal = require('../fixtures/plugin-issues/decimal-regression.cjs');
const broker = require('../../scripts/rose-terra-v3/broker.cjs');
const synthetic = require('../../scripts/rose-terra-v3/synthetic.cjs');
const checks = require('../../scripts/rose-terra-v2/preflight.cjs');

const model = 'gpt-6.1-terra';
async function configure(app) {
    const handle = randomUUID();
    // Use the production adapter and reservation checks with a synthetic transport only.
    await app.evaluate(broker, { mode: 'mock', handle });
    const home = await app.firstWindow();
    await home.evaluate(
        ({ handle, model }) =>
            window.electron.settings.ai.addAssistant({
                provider: 'openai',
                model,
                apiKey: handle,
                purpose: 'coding',
                default: true,
                name: 'Rose validation',
                defaultThinkingMode: 'medium',
            }),
        { handle, model },
    );
    expect(await app.evaluate(() => globalThis.roseMeter.posts.length)).toBe(0);
    await app.evaluate(() => {
        globalThis.roseMeter.phase = 'repair';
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
    const opened = app.waitForEvent('window');
    await home.evaluate(() =>
        window.electron.system.openEditorWindow({ name: 'Rose Calculator', template: 'utility' }),
    );
    const page = await opened;
    await page.waitForFunction(
        () =>
            window.__editorTestApi?.getState().workspaceTreeIds.includes('/render.tsx') &&
            !window.__editorTestApi.getState().nodeModulesLoading,
    );
    await page.evaluate((tests) => {
        localStorage.setItem(
            'fdo:assistant-policy:v1',
            JSON.stringify({ mode: 'solo', checks: true, retry: true, secondary: '' }),
        );
        const api = window.__editorTestApi;
        api.createFile(
            '/logic.ts',
            'export function add(a: number, b: number): number { return a + b; }\n\n' +
                api.getFileContent('/logic.ts'),
        );
        api.createFile('/decimal.test.ts', tests);
        api.createFile(
            '/palette.test.ts',
            "import {test} from 'node:test';\ntest('palette',()=>{}); // UNRELATED_PALETTE_147\n",
        );
    }, decimal);
    return page;
}

async function snapshot(page) {
    return page.evaluate(() => {
        const api = window.__editorTestApi;
        const files = {},
            versions = {};
        for (const path of api.getState().filesKeys) {
            if (!path.startsWith('/') || /^\/(node_modules|dist)\//.test(path)) continue;
            const value = api.getFileContent(path);
            if (typeof value !== 'string') continue;
            files[path] = value;
            versions[path] = api.getFileVersion(path);
        }
        return { files, versions };
    });
}

for (const proven of [true, false])
    test('Rose local export via ' + (proven ? 'declaration' : 'opaque factory'), async () => {
        test.setTimeout(120000);
        const app = await launchElectronApp(electron, {
            isolatedUserDataDir: true,
            offlineRegistry: true,
            env: {
                FDO_E2E_LIVE_AI: '1',
                FDO_TEST_AI_PROVIDER: 'openai',
                FDO_TEST_AI_MODEL: model,
                FDO_TEST_AI_REQUEST_CEILING: '3',
                FDO_TEST_AI_MAX_REQUESTS: '3',
                FDO_E2E_CODING_MAX_OUTPUT_TOKENS: String(live.budget.replyTokens),
            },
        });
        try {
            const page = await configure(app);
            const before = await snapshot(page);
            const implementation = before.files['/logic.ts'];
            await app.evaluate(synthetic, { implementation });
            // Use the same complete arithmetic body in both replies. Only the exported binding differs.
            const candidate = await app.evaluate(
                (_, { implementation, proven }) => {
                    const declaration = JSON.parse(globalThis.syntheticAnswer(2))
                        .lines.join('\n')
                        .replace('export function add', 'function impl');
                    const binding = proven
                        ? 'export { impl as add };'
                        : 'const add = (()=>impl)(); export { add };';
                    const source = implementation.replace(
                        /^export function add[^\n]+/,
                        declaration + '\n' + binding,
                    );
                    globalThis.syntheticAnswer = () =>
                        JSON.stringify({ path: '/logic.ts', lines: source.split('\n') });
                    return source;
                },
                { implementation, proven },
            );
            expect(checks.role(before.files)).toBe('subject');
            expect(checks.role({ ...before.files, '/logic.ts': candidate })).toBe(
                proven ? 'subject' : 'ambiguous',
            );
            const button = (name) =>
                page.getByRole('button', { name, exact: true }).filter({ visible: true }).first();
            const click = (name) => button(name).click({ timeout: 20000 });
            await page.getByRole('tab', { name: 'AI Coding Assistant' }).click({ modifiers: ['Shift'] });
            await click('Issues');
            await click('New issue');
            await page.getByLabel('Title', { exact: true }).fill(live.title);
            await page.getByLabel('Acceptance criteria', { exact: true }).fill(live.expected);
            await page.getByLabel('File paths', { exact: true }).fill(live.scope);
            for (const name of [
                'Save issue',
                'Open issue',
                'Ask AI to fix',
                'Review brief',
                'Confirm linked task',
                'Review SKILL.md and resume',
            ])
                await click(name);
            const trace = () =>
                app.evaluate(() => {
                    const events = globalThis.__FDO_E2E_CODING_LIFECYCLE__ || [];
                    return {
                        phase: events.findLast((e) => e.event === 'repair-phase')?.phase,
                        reason: events.findLast((e) => e.event === 'repair-phase')?.reason,
                        audit: events.findLast((e) => e.event === 'repair-attribution')?.diagnostic,
                        retries: events.filter((e) => e.event === 'provider-routing-retry').length,
                        posts: globalThis.roseMeter.posts,
                        denied: globalThis.roseMeter.denied,
                        reservations: globalThis.__FDO_E2E_LIVE_AI_BUDGET__.used,
                    };
                });
            await expect
                .poll(
                    async () => {
                        const { phase, posts } = await trace();
                        return posts.length && phase;
                    },
                    { timeout: 45000 },
                )
                .toBe(proven ? 'ready' : 'blocked');
            const { audit, reason } = await trace();
            expect(audit).toMatchObject({
                dispatch: 1,
                round: 1,
                baselineMatch: true,
                mergedMatch: proven,
                guide: { approved: true },
            });
            const file = audit.revisions.find((r) => r.approvedIndex === 1);
            expect(file).toMatchObject({ origin: 'provider', normalized: file.decoded, staged: file.decoded });
            expect(file.decoded).toBeTruthy();
            expect(await snapshot(page)).toEqual(before);
            const apply = button('Apply proposed changes');
            if (!proven) {
                expect(reason).toBe('scope');
                expect(audit.rejection).toEqual({
                    boundary: 'merged-verification',
                    category: 'role-change',
                    origin: 'provider',
                    path: file.path,
                    before: 'subject',
                    after: 'ambiguous',
                });
                await expect
                    .poll(() =>
                        page.evaluate(
                            async () =>
                                (
                                    await window.electron.aiCodingAgent.pluginIssues({ op: 'list' })
                                ).issues[0].attempts.at(-1).status,
                        ),
                    )
                    .toBe('failed');
                await expect(apply).toHaveCount(0);
            } else {
                expect(audit.rejection).toBeUndefined();
                expect(audit.guide.match).toBe(true);
                await expect(apply.or(button('Review changes')).first()).toBeVisible();
                if (!(await apply.isVisible())) await click('Review changes');
                await expect(apply).toBeEnabled({ timeout: 15000 });
                await apply.click();
                await expect
                    .poll(
                        async () => {
                            const approve = page
                                .getByRole('button', {
                                    name: /^Approve$|^Apply and continue$|^Allow once$|^Continue$/,
                                })
                                .first();
                            if (await approve.isVisible()) await approve.click();
                            return button('Record manual check').isVisible();
                        },
                        { timeout: 45000 },
                    )
                    .toBe(true);
                const after = await snapshot(page);
                expect(after.files['/logic.ts']).toBe(candidate);
                expect(
                    Object.keys(after.files)
                        .filter((p) => after.files[p] !== before.files[p])
                        .sort(),
                ).toEqual(['/SKILL.md', '/logic.ts']);
                for (const p of Object.keys(before.files).filter((p) => !['/logic.ts', '/SKILL.md'].includes(p))) {
                    expect(after.files[p]).toBe(before.files[p]);
                    expect(after.versions[p]).toBe(before.versions[p]);
                }
                await page.evaluate((files) => {
                    for (const p of ['/logic.ts', '/SKILL.md']) window.__editorTestApi.createFile(p, files[p]);
                }, before.files);
            }
            expect((await snapshot(page)).files).toEqual(before.files);
            expect(await trace()).toMatchObject({
                retries: 0,
                reservations: 2,
                denied: null,
                posts: [{ status: 200, dispatch: 1, wireSdk: true, wireRegression: true }],
            });
        } finally {
            await closeElectronApp(app);
        }
    });
