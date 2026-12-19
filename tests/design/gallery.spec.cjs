const {test, expect} = require('@playwright/test');
const {pathToFileURL} = require('node:url');
const path = require('node:path');

for (const [width, scheme] of [[1120,'dark'], [1120,'light'], [360,'light']]) {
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
        await button('Show Live activity').press('Enter');
        await expect(page.getByRole('dialog', {name:'Live activity'})).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await button('Stop').hover();
        await expect(button('Stop')).toHaveCSS('background-color', /rgb/);
        await button('Stop').click();
        await expect(button('Resume')).toBeVisible();
        const opposite = scheme === 'light' ? 'Dark' : 'Light';
        await button(opposite).click();
        await expect(surface).toHaveCSS('color-scheme', opposite.toLowerCase());
        await button('System').click();
        await expect(surface).toHaveCSS('color-scheme', scheme);
        await button('Changed files').press('Space');
        await expect(button('Changed files')).toHaveAttribute('aria-expanded','true');
        const search = page.getByRole('combobox', {name:'Find a file'});
        await search.press('ArrowUp');
        await expect(page.getByRole('option', {selected:true})).toBeInViewport();
        await search.press('Enter');
        await expect(search).toHaveValue('SKILL.md');
        await button('Approve example').click();
        await expect(page.getByText('Approved in this example')).toBeVisible();
        await button('Clear goal').click();
        await expect(page.getByLabel('Task description')).toHaveAccessibleDescription(/Enter a task description/);
        expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
        expect(errors).toEqual([]);
    });
}
