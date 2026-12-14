// Stand in for tab selection only. Playwright's MCP implementation and Chrome
// run against an in-memory page. Never connect to an existing browser profile.
const { chromium } = require('playwright');
const { tools } = require('playwright-core/lib/coreBundle');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');

async function main() {
    if (process.env.PLAYWRIGHT_MCP_EXTENSION_TOKEN) throw Error('Unexpected auto-connect token in the manual picker');
    if (!process.argv.some(arg => arg.startsWith('--cdp-endpoint=extension://msedge/Profile%202')) &&
        !process.argv.includes('--extension')) throw Error('Unexpected extension endpoint');
    let browser;
    const out = process.argv.indexOf('--output-dir');
    const server = await tools.createConnection(
        { outputDir: out > 0 ? process.argv[out + 1] : undefined, snapshot: { mode: 'none' } },
        async () => {
            browser = await chromium.launch({ channel: 'chrome', headless: true });
            const context = await browser.newContext({ serviceWorkers: 'block' });
            await context.route('**/*', (route) =>
                route.fulfill({
                    contentType: 'text/html',
                    body: `
            <main><h1>Example workspace</h1><button>Expand</button>
            <table><tr><th>Name</th></tr><tr><td>Sample</td></tr></table>
            <input type="password" value="fixture-only"></main>`,
                }),
            );
            const tab = await context.newPage();
            await tab.goto('https://example.org/?private=fixture-only');
            return context;
        },
    );
    process.stdin.once('end', async () => {
        await browser?.close();
    });
    await server.connect(new StdioServerTransport());
}
main().catch(() => {
    process.exitCode = 1;
});
