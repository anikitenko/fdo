const {expect} = require('@playwright/test');
const fs = require('node:fs');

const button = (page, name) => page.getByRole('button', {name, exact: true});
const knowledge = page => page.getByRole('region', {name: 'Memory & Knowledge', exact: true});

async function section(page, key, name) {
    const compact = knowledge(page).getByRole('combobox', {name: 'Knowledge section'});
    if (await compact.isVisible()) await compact.selectOption(key);
    else await button(knowledge(page).getByRole('navigation'), name).press('Enter');
}

// Keep this independent of class names. Labels may wrap but controls may not
// spill out of their pane. Code and raw payloads can own a local scroller.
function layout(root) {
    const bounds = root.getBoundingClientRect();
    const clipped = [...root.querySelectorAll('button, input, select, textarea')].filter(node => {
        const rect = node.getBoundingClientRect();
        if (!rect.width || !rect.height) return false;
        return rect.x < bounds.x - 1 || rect.right > bounds.right + 1 ||
            node.matches('button') && (node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 1);
    }).map(el => el.getAttribute('aria-label') || el.textContent.slice(0, 48));
    const flow = [root, ...root.querySelectorAll('main, fieldset')];
    return {
        width: root.clientWidth, viewport: innerWidth, clipped,
        overflow: Math.max(...flow.map(el => el.scrollWidth - el.clientWidth)),
        reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
        forced: matchMedia('(forced-colors: active)').matches,
        moving: root.getAnimations({subtree: true}).filter(animation =>
            animation.playState === 'running' && animation.effect.getTiming().iterations === Infinity).length,
    };
}

// Sample actual foreground against the ancestor surfaces. Canvas resolves
// color-mix and translucent design tokens in the document that owns the view.
function textContrast(node) {
    const ctx = document.createElement('canvas').getContext('2d', {willReadFrequently: true});
    function paint(color) {
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 1, 1);
    }
    function luminance() {
        const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data, value => {
            const c = value / 255;
            return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
    const layers = [];
    for (let el = node; el; el = el.parentElement) layers.unshift(getComputedStyle(el).backgroundColor);
    layers.forEach(paint);
    const bg = luminance();
    paint(getComputedStyle(node).color);
    const fg = luminance();
    return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
}

async function qualify(app, page, surface, info) {
    const handle = await app.browserWindow(page);
    const workspace = knowledge(page);
    await page.emulateMedia({reducedMotion: 'reduce'});
    const expand = button(page.locator('[data-assistant-layout]'), 'Expand');
    if (surface === 'editor' && await expand.isVisible()) await expand.press('Enter');

    async function resize(zoom, scheme, forced = false) {
        const width = surface === 'editor' ? (zoom === 2 ? 1060 : 1300) : (zoom === 2 ? 720 : 1010);
        await page.emulateMedia({reducedMotion: 'reduce', forcedColors: forced ? 'active' : 'none'});
        await app.evaluate(({nativeTheme}, theme) => {nativeTheme.themeSource = theme;}, scheme);
        await handle.evaluate((win, {width, zoom}) => {
            win.setContentSize(width, 850);
            win.webContents.setZoomFactor(zoom);
        }, {width, zoom});
        await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width / zoom);
        await expect.poll(() => workspace.evaluate(el => el.closest('[data-bp-color-scheme]').dataset.bpColorScheme)).toBe(scheme);
    }

    await resize(1, 'light');
    return async (view, anchor, action, {contrast, inspectZoom} = {}) => {
        const reports = [];
        for (const [zoom, scheme, forced] of [[1, 'light', false], [2, 'dark', false], ...(contrast ? [[1, 'light', true]] : [])]) {
            await resize(zoom, scheme, forced);
            await expect(anchor).toBeVisible();
            await anchor.evaluate(async node => {
                await document.fonts.ready;
                node.scrollIntoView({block: 'start'});
                await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            });
            const name = [surface, view, forced ? 'high-contrast' : scheme, zoom * 100].join('-');
            const metrics = await workspace.evaluate(layout);
            const sample = await anchor.evaluate(textContrast);
            reports.push({name, ...metrics, sample});
            // Playwright crops Electron screenshots at non-default zoom.
            const png = await handle.evaluate(async win => (await win.webContents.capturePage()).toPNG().toString('base64'));
            fs.writeFileSync(info.outputPath(name + '.png'), Buffer.from(png, 'base64'));
            expect(metrics, name).toMatchObject({reduced: true, forced, moving: 0, clipped: []});
            expect(metrics.overflow, name).toBeLessThanOrEqual(1);
            expect(sample, name).toBeGreaterThanOrEqual(4.5);
            await expect(anchor).toBeInViewport();
            if (action) {
                await action.scrollIntoViewIfNeeded();
                await expect(action).toBeInViewport({ratio: 0.99});
                expect(await action.evaluate(el => {
                    const {x, y, width, height} = el.getBoundingClientRect();
                    return el.contains(document.elementFromPoint(x + width/2, y + height/2));
                }), name).toBe(true);
            }
            if (zoom === 2 && inspectZoom) await inspectZoom();
        }
        console.log('Memory layout', JSON.stringify(reports));
        await resize(1, 'light');
    };
}

async function detach(app, editor) {
    const opening = app.waitForEvent('window');
    await button(editor, 'Open assistant window').press('Enter');
    const companion = await opening;
    await expect(button(companion, 'Back to task')).toBeVisible();
    await button(companion, 'Reload memory').press('Enter');
    return companion;
}

async function redock(editor, companion) {
    // Enter closes this native window on keydown, before Playwright can
    // deliver keyup. Use the same docking gesture as the publication fixture.
    await Promise.all([companion.waitForEvent('close'), button(companion, 'Return to editor').click()]);
    await expect(editor.getByText(/Evidence changed. Reload memory/)).toBeVisible();
    await button(editor, 'Reload memory').press('Enter');
}

async function reviewRelease(app, editor, info) {
    for (const surface of ['editor', 'companion']) {
        const page = surface === 'editor' ? editor : await detach(app, editor);
        const capture = await qualify(app, page, surface, info);
        const review = button(page, 'Review recheck');
        await expect(review).toBeEnabled();
        await button(page, 'Check details').press('Enter');
        const checks = page.getByRole('region', {name: 'Release checks'});
        await expect(checks).toContainText('Parenthesized guard stays optional');
        const dismiss = async () => {
            await review.press('Enter');
            const dialog = page.getByRole('alertdialog', {name: 'Check the original behavior?'});
            await expect(dialog).toBeVisible();
            await expect(dialog).toHaveAccessibleDescription(/without the workaround/);
            await expect(button(dialog, 'Cancel')).toBeFocused();
            await expect(button(dialog, 'Cancel')).toBeInViewport({ratio: 0.99});
            await page.keyboard.press('Tab');
            await expect(button(dialog, 'Run local recheck')).toBeFocused();
            await expect(button(dialog, 'Run local recheck')).toBeInViewport({ratio: 0.99});
            await page.keyboard.press('Escape');
            await expect(dialog).toHaveCount(0);
            await expect(review).toBeFocused();
        };
        await capture('revalidation', checks.getByRole('heading', {name: 'Release checks'}), review, {inspectZoom: dismiss});
        await dismiss();
        if (surface === 'companion') await redock(editor, page);
    }
}

async function retiredRelease(app, page, surface, info) {
    const capture = await qualify(app, page, surface, info);
    await button(page, 'Check details').press('Enter');
    const checks = page.getByRole('region', {name: 'Release checks'});
    await expect(checks).toContainText('Parenthesized guard stays optional');
    await expect(button(checks, 'Review recheck')).toHaveCount(0);
    await capture('retired', checks.getByRole('heading', {name: 'Release checks'}), button(page, 'Check details'));
}

module.exports = {section, qualify, detach, redock, reviewRelease, retiredRelease};
