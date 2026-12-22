const {calloutContrast}=require('../helpers/calloutContrast.cjs');
const {test, expect} = require('@playwright/test');
const {pathToFileURL} = require('node:url');
const path = require('node:path');

for (const [width, scheme] of [[1120,'dark'], [1120,'light'], [360,'light'], [360,'dark']]) {
    test(`gallery • ${width}px • ${scheme}`, async ({page}, info) => {
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));
        await page.setViewportSize({width, height:920});
        await page.emulateMedia({colorScheme:scheme});
        await page.goto(pathToFileURL(path.resolve(__dirname,'../../test-results-design/gallery/index.html')).href);
        const surface = page.locator('#surface');
        const button = name => page.getByRole('button', {name, exact:true});
        await expect(surface).toHaveCSS('color-scheme', scheme);
        await page.screenshot({path:info.outputPath('gallery.png'),fullPage:true});
        const samples = page.getByRole('region', {name:'Empty states'});
        for (const variant of ['setup', 'select', 'list', 'block', 'search']) {
            const state = samples.locator('[data-empty="' + variant + '"]');
            await expect(state).toBeVisible();
            expect(await state.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
        }
        await samples.screenshot({path:info.outputPath('empty-states.png'), animations:'disabled'});
        await samples.getByRole('button', {name:'Clear search'}).press('Enter');
        await expect(samples.getByRole('searchbox')).toBeFocused();
        await expect(samples.getByText('Decimal precision')).toBeVisible();
        await button('Simulate setup').press('Enter');
        await expect(samples.getByText('Example assistant')).toBeVisible();
        await button('Reset setup example').click();
        const nav = page.getByRole('navigation', {name:'Task sections'});
        const selected = button('Conversation');
        await selected.click();
        await expect(selected).toHaveCSS('outline-style', 'none');
        await expect(selected).toHaveCSS('box-shadow', 'none');
        await expect(selected).toHaveCSS('padding-inline-start', '12px');
        await expect(selected).toHaveCSS('padding-inline-end', '12px');
        expect(await nav.evaluate(n => {
            const buttons = [...n.querySelectorAll(':scope > button')];
            return new Set(buttons.map(b => b.offsetTop)).size === 1 && n.scrollWidth === n.clientWidth;
        })).toBe(true);
        const more = button('More');
        await more.press('Enter');
        await expect(button('Agent settings')).toHaveText('Agent settings');
        await expect(button('Memory & Knowledge')).toHaveText('Memory & Knowledge');
        await page.keyboard.press('End');
        await expect(button('Agent settings')).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(more).toBeFocused();
        await expect(more).toHaveCSS('outline-style', 'solid');
        await expect(more).toHaveAttribute('aria-expanded','false');
        if (width === 360) await more.click();
        await button('Activity').click();
        await expect(button('Activity')).toHaveAttribute('aria-current','page');
        await expect(button('Activity')).toBeInViewport();
        await expect(more).toHaveAttribute('aria-expanded','false');
        await button('Show Live activity').press('Enter');
        await expect(page.getByRole('dialog', {name:'Live activity'})).toBeVisible();
        await expect(page.locator('.bp6-popover')).toHaveCSS('opacity', '1');
        // Blueprint moves focus on the next frame, even with reduced motion.
        await expect(page.locator('.bp6-overlay :focus')).toHaveCount(1);
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await button('Stop').hover();
        await expect(button('Stop')).toHaveCSS('background-color', /rgb/);
        await button('Stop').click();
        await expect(page.locator('section.sample').filter({hasText:'FdoActivityTimer'}).getByRole('button',{name:'Resume',exact:true})).toBeVisible();
        const opposite = scheme === 'light' ? 'Dark' : 'Light';
        await button(opposite).click();
        await expect(surface).toHaveCSS('color-scheme', opposite.toLowerCase());
        await button('System').click();
        await expect(surface).toHaveCSS('color-scheme', scheme);
        await button('Changed files').press('Space');
        await expect(button('Changed files')).toHaveAttribute('aria-expanded','true');
        const search = page.getByRole('combobox', {name:'Find a file'});
        await search.press('ArrowUp');
        await expect(page.getByRole('listbox', {name:'Files'}).getByRole('option', {selected:true})).toBeInViewport();
        await search.press('Enter');
        await expect(search).toHaveValue('SKILL.md');
        await button('Approve example').click();
        await expect(page.getByText('Approved in this example')).toBeVisible();
        await button('Clear goal').click();
        await expect(page.getByLabel('Task description')).toHaveAccessibleDescription(/Enter a task description/);
        expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
        const issues = page.getByRole('region', {name:'Issues'});
        await expect(issues.getByRole('heading', {name:'Issues'})).toBeVisible();
        await expect(issues.getByRole('button', {name:'New issue'}).first()).toBeVisible();
        await expect(issues.getByLabel('Search issues')).toBeVisible();
        await expect(issues.getByRole('button', {name:/^Active/})).toBeVisible();
        await expect(issues.getByRole('button', {name:/0\.1 \+ 0\.2/})).toBeVisible();
        await issues.screenshot({path:info.outputPath('populated.png')});
        const issueSearch = issues.getByLabel('Search issues');
        await issueSearch.fill('nonexistent title');
        await issues.getByRole('button', {name:'Clear search'}).press('Enter');
        await expect(issueSearch).toBeFocused();
        await expect(issueSearch).toHaveValue('');
        await button('Empty').press('Enter');
        await expect(issues.getByText('No issues yet')).toBeVisible();
        await expect(issues.getByRole('button', {name:'New issue'})).toHaveCount(1);
        await expect(issues.getByText('Select an issue')).toHaveCount(0);
        await issues.screenshot({path:info.outputPath('empty.png')});
        await button('Load error').press('Enter');
        await expect(issues.getByRole('alert')).toContainText('Plugin issues could not be loaded');
        await issues.screenshot({path:info.outputPath('load-error.png')});
        await issues.getByRole('button',{name:'Retry'}).press('Space');
        await expect(issues.getByRole('alert')).toHaveCount(0);
        await button('Populated').press('Enter');
        await issues.getByRole('button', {name:/0\.1 \+ 0\.2/}).press('Enter');
        await expect(issues.getByRole('heading', {name:'0.1 + 0.2 shows 0.30000000000000004'})).toBeVisible();
        await expect(issues.getByText('High priority')).toBeVisible();
        await expect(issues.getByRole('button', {name:'Edit issue'})).toBeVisible();
        await expect(issues.getByRole('button', {name:'Add to queue'})).toBeVisible();
        await expect(issues.getByRole('heading', {name:'Evidence'})).toBeVisible();
        await expect(issues.getByAltText('Calculator showing 0.30000000000000004')).toBeVisible({timeout: 10000});
        await expect(issues.getByText('Excluded. Evidence stays local.')).toBeVisible();
        await expect(issues.getByText('Local preview does not send a provider request.')).toBeVisible();
        if (width === 360) {
            await expect(issues.getByRole('button', {name:'Back to issues'})).toBeVisible();
            await issues.getByRole('button', {name:'Back to issues'}).click();
            await expect(issues.getByLabel('Search issues')).toBeVisible();
        }
        await issues.getByRole('button', {name:/^Queue/}).press('Enter');
        const queue = issues.getByRole('region', {name:'Repair queue'});
        await expect(queue.getByRole('heading', {name:'Review queue'})).toBeVisible();
        await expect(queue.getByRole('button', {name:'Start queue'})).toBeEnabled();
        await expect(queue.getByRole('button', {name:'Remove #2'})).toBeEnabled();
        await expect(queue.getByText('Clarification required', {exact:false})).toBeVisible();
        expect(await queue.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
        const remove = queue.getByRole('button',{name:'Remove #2'});
        await remove.focus();
        await page.keyboard.press('Tab');
        await expect(queue.getByRole('button',{name:/^Skipped/})).toBeFocused();
        await page.keyboard.press('Space');
        await expect(queue.getByRole('button',{name:/^Skipped/})).toHaveAttribute('aria-expanded','true');
        await page.keyboard.press('Space');
        await page.emulateMedia({colorScheme:opposite.toLowerCase(), reducedMotion:'reduce'});
        await expect(surface).toHaveCSS('color-scheme', opposite.toLowerCase());
        await page.emulateMedia({colorScheme:scheme, reducedMotion:'reduce'});
        await expect(surface).toHaveCSS('color-scheme', scheme);
        await queue.screenshot({path:info.outputPath('queue.png')});
        expect(await queue.evaluate(node => Array.from(node.querySelectorAll('button')).every(button =>
            button.scrollWidth <= button.clientWidth + 1 && button.scrollHeight <= button.clientHeight + 1))).toBe(true);
        const review = page.getByRole('region', {name:'Review issue 1'});
        await expect(review.getByRole('heading', {name:'Original reproduction'})).toBeVisible();
        await expect(review.getByRole('heading', {name:'Expected outcome'})).toBeVisible();
        await expect(review.getByRole('heading', {name:'Current attempt'})).toBeVisible();
        const checks = review.getByRole('region', {name:'Current checks'}).getByRole('listitem');
        await expect(checks).toHaveCount(4);
        for (const result of [/Decimal regression: failed/i, /Whole-number sums: never run/i, /Build: passed/i, /Optional lint: skipped/i]) {
            await expect(checks.filter({hasText:result})).toBeVisible();
        }
        await expect(review.getByRole('button', {name:'Apply proposed changes'})).toBeVisible();
        await expect(review.getByRole('button', {name:'Verify and close'})).toBeDisabled();
        await expect(review.getByText('AWS FinOps totals')).toHaveCount(0);
        await review.screenshot({path:info.outputPath('review.png')});
        await page.evaluate(() => { document.documentElement.style.zoom = '200%'; });
        await expect(review.getByRole('button', {name:'Apply proposed changes'})).toBeVisible();
        await page.evaluate(() => { document.documentElement.style.zoom = ''; });
        const capture = page.getByRole('form', {name:'Capture issue'});
        await expect(capture.getByRole('heading', {name:'Capture issue'})).toBeVisible();
        await expect(capture.getByText('Plugin · Rose Calculator')).toBeVisible();
        await expect(capture.getByText('Source · Preview')).toBeVisible();
        await expect(capture.getByLabel('Title')).toHaveValue('History panel overlaps the keypad');
        await expect(capture.getByRole('button', {name:'Save issue'})).toBeVisible();
        await expect(capture.getByRole('button', {name:'Capture screenshot'})).toBeVisible();
        for (const [panel, groups] of [[capture, ['Issue details', 'Related files', 'Evidence picker']],
            [review, ['Original reproduction', 'Expected outcome', 'Current attempt', 'Acceptance criteria mapping', 'File changes', 'Review decision']]]) {
            for (const name of groups) {
                const group = panel.getByRole('region', {name, exact:true});
                await expect(group).toHaveCSS('border-top-width', '1px');
                await expect(group).toHaveCSS('padding-left', '12px');
                expect(await group.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
            }
        }
        const paths = capture.getByLabel('File paths');
        await paths.fill('src/history.js\nkey');
        const options = capture.getByRole('option', {name:/key/});
        await expect(options).toHaveCount(3);
        await expect.poll(() => options.locator('img').evaluateAll(images =>
            images.filter(image => image.complete && image.naturalWidth > 0).length)).toBe(3);
        await capture.screenshot({path:info.outputPath('capture.png')});
        await paths.press('ArrowDown');
        await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
        await paths.press('Enter');
        await expect(paths).toHaveValue('src/history.js\nsrc/keys.js');
        await expect(paths).toBeFocused();
        await paths.fill('src/history.js\nkey');
        await paths.press('Escape');
        await expect(options).toHaveCount(0);
        await expect(paths).toHaveValue('src/history.js\nkey');
        await paths.fill('src/history.js\nkeyp');
        await capture.getByRole('option', {name:'tests/keypad.test.js'}).click();
        await expect(paths).toHaveValue('src/history.js\ntests/keypad.test.js');
        expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
        expect(errors).toEqual([]);
    });
}

for (const scheme of ['light', 'dark']) {
    test('feedback contrast in a ' + scheme + ' assistant inside a dark editor', async ({page}, info) => {
        await page.emulateMedia({colorScheme: scheme});
        await page.goto(pathToFileURL(path.resolve(__dirname, '../../test-results-design/gallery/index.html')).href);
        await page.locator('body').evaluate(body => body.classList.add('bp6-dark'));
        const examples = page.getByTestId('notification-examples');
        await examples.screenshot({path: info.outputPath('feedback-' + scheme + '.png')});
        const ratios = await examples.locator('.bp6-callout').evaluateAll(calloutContrast);
        const guidance=page.getByTestId('guidance-examples');
        const notes=guidance.getByRole('note');
        await expect(notes).toHaveCount(2);
        const readings=await notes.evaluateAll(calloutContrast);
        for (const result of readings) {
            expect(result.fields).toHaveLength(6);
            expect(Math.min(result.heading,...result.fields)).toBeGreaterThanOrEqual(4.5);
            expect(result.icon).toBeGreaterThanOrEqual(3);
        }
        await guidance.screenshot({path:info.outputPath('guidance-'+scheme+'.png')});
        await page.setViewportSize({width:360,height:920});
        await expect.poll(()=>notes.evaluateAll(elements=>elements.every(node=>node.scrollWidth<=node.clientWidth+1))).toBe(true);
        await guidance.screenshot({path:info.outputPath('narrow-guidance-'+scheme+'.png')});
        expect(ratios).toHaveLength(5);
        expect(ratios[0].heading).toBeGreaterThanOrEqual(4.5);
        for (const ratio of ratios) {
            expect(ratio.text).toBeGreaterThanOrEqual(4.5);
            expect(ratio.icon).toBeGreaterThanOrEqual(3);
        }
    });
}

for (const scheme of ['light', 'dark']) {
    test('context menu at the viewport edge • ' + scheme, async ({page}, info) => {
        await page.setViewportSize({width:360, height:400});
        await page.emulateMedia({colorScheme:scheme});
        await page.goto(pathToFileURL(path.resolve(__dirname,'../../test-results-design/gallery/index.html')).href);
        const target = page.getByRole('button', {name:'Calculator.tsx', exact:true});
        await target.scrollIntoViewIfNeeded();
        await target.focus();
        await target.dispatchEvent('contextmenu', {clientX:354, clientY:396, button:2});
        const menu = page.locator('[data-fdo-menu]');
        const command = name => menu.getByRole('menuitem', {name, exact:true});
        await expect(command('New file')).toBeFocused();
        await expect(menu).toHaveCSS('color-scheme',scheme);
        await expect.poll(() => menu.evaluate(el => {
            const r = el.getBoundingClientRect();
            return r.x >= 0 && r.y >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
        })).toBe(true);
        const groups = menu.getByRole('group');
        await expect(groups).toHaveCount(3);
        // A visible break between purposes, never a border around each command.
        const geometry = await groups.evaluateAll(lists => lists.map(list => {
            const rule = getComputedStyle(list.parentElement, '::before');
            const rows = Array.from(list.querySelectorAll('[role="menuitem"]'));
            const first = rows[0].getBoundingClientRect();
            const last = rows.at(-1).getBoundingClientRect();
            return {rule: rule.height, color: rule.backgroundColor, top:first.top, bottom:last.bottom,
                left:first.left, internalGap:rows.length > 1 ? rows[1].getBoundingClientRect().top - first.bottom : 0};
        }));
        for (const [index, group] of geometry.entries()) {
            expect(group.left).toBe(geometry[0].left);
            expect(group.internalGap).toBeLessThanOrEqual(1);
            if (!index) continue;
            expect(group.rule).toBe('1px');
            expect(group.color).not.toBe('rgba(0, 0, 0, 0)');
            expect(group.top - geometry[index-1].bottom).toBeGreaterThanOrEqual(12);
        }
        await expect(command('Move…')).toHaveAttribute('aria-disabled','true');
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('ArrowDown');
        await expect(command('Duplicate…')).toBeFocused();
        await menu.screenshot({path:info.outputPath('context-menu.png'), animations:'disabled'});
        await page.keyboard.press('Escape');
        await expect(target).toBeFocused();
        await target.press('Shift+F10');
        await expect(command('New file')).toBeFocused();
        await page.keyboard.press('End');
        await expect(command('Delete…')).toBeFocused();
        await page.keyboard.press('Enter');
        const dialog = page.getByRole('alertdialog');
        await expect(dialog).toBeVisible();
        await expect(dialog.getByRole('button',{name:'Cancel'})).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
        await expect(menu).toHaveCount(0);
    });
}

for (const [width,scheme] of [[1080,'light'],[360,'dark']]) {
    test('adaptive recovery with reduced motion · '+scheme,async({page},info)=>{
        await page.setViewportSize({width,height:920});
        await page.emulateMedia({colorScheme:scheme,reducedMotion:'reduce'});
        await page.goto(pathToFileURL(path.resolve(__dirname,'../../test-results-design/gallery/index.html')).href);
        const sample=page.getByRole('region',{name:'Adaptive recovery'});
        const button=name=>sample.getByRole('button',{name,exact:true});
        const bounded=async region=>expect(await region.evaluate(el=>
            [el,...el.querySelectorAll('button')].every(item=>item.scrollWidth<=item.clientWidth+1))).toBe(true);
        await bounded(sample);
        const card=sample.getByRole('region',{name:'Linked repair'});
        await expect(card.getByRole('status')).toContainText('7 of 9 tests passing');
        await card.screenshot({path:info.outputPath('paused.png')});
        await button('Resume').press('Enter');
        await expect(card.getByRole('status')).toBeFocused();
        await expect(card.getByRole('status')).toHaveAccessibleName(/Restoring the strongest draft.*7 of 9 tests passing/);
        await expect(button('Pause')).toBeVisible();
        await button('Pause').press('Enter');
        await expect(card.getByRole('status')).toBeFocused();
        await button('View execution').focus();
        await page.keyboard.press('Enter');
        await button('Verified strategy').click();
        const execution=sample.getByRole('region',{name:'Agent execution'});
        await expect(execution.getByText(/Completion range/).first()).toBeVisible();
        await bounded(execution);
        await execution.screenshot({path:info.outputPath('strategy.png')});
        await button('Back to conversation').click();
        await expect(card).toBeVisible();
    });
}
