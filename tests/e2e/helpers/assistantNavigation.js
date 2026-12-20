const {expect} = require('@playwright/test');

// Responsive task sections are available either in the first row or under More.
async function openTaskSection(page, name) {
    const nav = page.getByRole('navigation', {name: 'Task sections'});
    await nav.waitFor();
    const button = nav.getByRole('button', {name, exact: true});
    // A status update can move a section into More between lookup and click.
    // Re-evaluate both locations if the navigation reflows mid-click.
    await expect(async () => {
        if (!await button.isVisible()) {
            await nav.getByRole('button', {name: 'More', exact: true}).click({timeout: 1500});
        }
        await button.click({timeout: 1500});
    }).toPass({timeout: 10000});
}
// The settings button can be in the task rail or the overflow menu.
async function openGeneralSettings(page) {
    await page.getByRole('button', {name: 'Assistant commands', exact: true}).click();
    const search = page.getByRole('combobox', {name: 'Find a task or command'});
    await search.fill('General agent settings');
    await search.press('Enter');
    await page.getByRole('group', {name: 'Agent settings sections'}).waitFor();
}
module.exports = {openTaskSection, openGeneralSettings};
