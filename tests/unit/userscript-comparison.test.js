/** @jest-environment node */
import { setImmediate as tick } from 'node:timers/promises';
import { createScriptComparison, runBrowserCheck } from '../../src/utils/plugins/runtime/userscriptComparison';

const header = '// ==UserScript==\n// @name Test\n// ==/UserScript==\n';
const input = {
    action: 'start',
    engines: ['chromium', 'firefox', 'webkit'],
    source: header + 'document.querySelector("th").style.background="red";',
    html: '',
    selector: 'th',
};
function setup(overrides = {}) {
    const check = jest.fn(async () => ({ status: 'passed' }));
    const approve = jest.fn(async () => true);
    const controller = createScriptComparison({
        current: () => true,
        availability: () => 'available',
        pluginId: 'studio',
        check,
        approve,
        ...overrides,
    });
    const start = () => controller.request(input).id;
    const status = (id) => controller.request({ action: 'status', id });
    return { ...controller, start, status, check, approve };
}
test.each([
    { engines: [] },
    { engines: ['chrome'] },
    { engines: ['webkit', 'webkit'] },
    { html: 'a'.repeat(200001) },
    { source: 'bad' },
    { selector: 12 },
])('rejects invalid requests before approval %#', async (fields) => {
    const { request, approve } = setup();
    expect(request({ ...input, ...fields }).code).toBe('INVALID_REQUEST');
    await tick();
    expect(approve).not.toHaveBeenCalled();
});
test('approval denial and cancellation cannot launch', async () => {
    const t = setup({ approve: async () => false });
    const id = t.start();
    await tick();
    expect(t.status(id).phase).toBe('cancelled');
    const another = t.start();
    t.request({ action: 'cancel', id: another });
    await tick();
    expect(t.check).not.toHaveBeenCalled();
    t.close();
});
test('an unavailable browser does not substitute another engine or lose other results', async () => {
    const t = setup({ availability: (name) => (name === 'webkit' ? 'not-installed' : 'available') });
    const id = t.start();
    expect(t.request(input).code).toBe('RATE_LIMITED');
    await tick();
    expect(t.check.mock.calls.map(([name]) => name)).toEqual(['chromium', 'firefox']);
    expect(t.status(id).results[2]).toEqual({ engine: 'webkit', status: 'unavailable' });
    expect(t.status('another').results).toBeUndefined();
    t.close();
});
test('grant loss aborts the active browser and discards late results', async () => {
    let allowed = true,
        resolve;
    const check = jest.fn(
        () =>
            new Promise((done) => {
                resolve = done;
            }),
    );
    const t = setup({ current: () => allowed, check });
    const id = t.start();
    await tick();
    allowed = false;
    expect(t.status(id).code).toBe('ACCESS_DENIED');
    expect(check.mock.calls[0][2].aborted).toBe(true);
    resolve({ status: 'passed', after: 'screenshot' });
    await tick();
    allowed = true;
    expect(t.status(id).results).toBeUndefined();
    expect(check).toHaveBeenCalledTimes(1);
});

const live = process.env.FDO_TEST_MANAGED_BROWSERS === '1' ? test : test.skip;
live.each(input.engines)(
    'disposable %s produces visual and behavioral evidence',
    async (name) => {
        const run = (fields) => runBrowserCheck(name, { ...input, ...fields }, new AbortController().signal);
        const report = await run({});
        expect(report).toMatchObject({ status: 'passed', visible: true, changed: true, errors: 0 });
        expect(report.before.length).toBeGreaterThan(100);
        expect(report.after.length).toBeGreaterThan(100);
        const missing = await run({
            html: '<main>Fixture</main><script>document.body.append(document.createElement("th"))</script>',
            source: header + 'void 0;',
        });
        expect(missing).toMatchObject({ status: 'assertion-failed', visible: false });
        const failed = await run({ source: header + 'throw new Error("private")' });
        expect(failed.status).toBe('runtime-error');
        expect(JSON.stringify(failed)).not.toContain('private');
    },
    90000,
);
