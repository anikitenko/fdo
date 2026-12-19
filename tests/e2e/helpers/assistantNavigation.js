// Responsive task sections are available either in the first row or under More.
async function openTaskSection(page, name) {
    const nav = page.getByRole('navigation', {name: 'Task sections'});
    await nav.waitFor();
    const button = nav.getByRole('button', {name, exact: true});
    if (!await button.isVisible()) await nav.getByRole('button', {name: 'More', exact: true}).click();
    await button.click();
}
module.exports = {openTaskSection};
