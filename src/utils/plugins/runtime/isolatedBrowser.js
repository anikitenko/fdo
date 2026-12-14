import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { AIHostError } from './pluginAiOperations';
import { projectControls } from './pluginBrowserTools';

export const engines = ['firefox', 'webkit'];
export const engineName = (engine) => (engine === 'firefox' ? 'Firefox' : 'WebKit');
const missingDependencies = new Set();

export function engineAvailability(engine, platform = process.platform, installed = existsSync) {
    if (!engines.includes(engine) || !['darwin', 'win32', 'linux'].includes(platform)) return 'unsupported-platform';
    try {
        const type = require('playwright-core')[engine];
        if (!installed(type.executablePath())) return 'not-installed';
        return missingDependencies.has(engine) ? 'missing-dependencies' : 'available';
    } catch {
        return 'unsupported-platform';
    }
}

export function targetPage(value) {
    if (typeof value !== 'string' || value.length > 4096 || !/^https?:\/\//i.test(value) || /[\s\\]/.test(value))
        return null;
    try {
        const url = new URL(value);
        return url.username || url.password ? null : url;
    } catch {
        return null;
    }
}

// Do not inherit extension tokens, assistant credentials or browser configuration.
function browserEnvironment() {
    const allowed =
        /^(PATH|HOME|USER|USERPROFILE|LOCALAPPDATA|APPDATA|SYSTEMROOT|WINDIR|TEMP|TMP|TMPDIR|LANG|LC_ALL|DISPLAY|WAYLAND_DISPLAY|XDG_RUNTIME_DIR|XAUTHORITY|DBUS_SESSION_BUS_ADDRESS)$/i;
    return Object.fromEntries(Object.entries(process.env).filter(([key]) => allowed.test(key)));
}

// Browser tests also use Chromium. Keep the interactive SDK engine allowlist unchanged.
export async function temporaryBrowser(engine, signal, headless = true) {
    let browser, home, cleanup;
    const close = () => {
        signal.removeEventListener('abort', close);
        cleanup ??= (async () => {
            await browser?.close().catch(() => {});
            if (home) await rm(home, { recursive: true, force: true, maxRetries: 3 });
        })();
        void cleanup.catch(() => console.warn('Could not remove temporary Playwright data.'));
        return cleanup;
    };
    try {
        if (!['chromium', ...engines].includes(engine)) throw new AIHostError('BROWSER_UNAVAILABLE');
        const env = browserEnvironment();
        if (process.platform === 'darwin' && engine === 'firefox') {
            // Firefox on macOS can require the profile root even with Playwright's temporary profile.
            // Create Downloads first so macOS won't add a protected home-folder ACL to it.
            home = await mkdtemp(path.join(tmpdir(), 'fdo-firefox-'));
            await mkdir(path.join(home, 'Downloads'));
            await mkdir(path.join(home, 'Library/Application Support/Firefox/Profiles'), { recursive: true });
            env.HOME = env.CFFIXED_USER_HOME = home;
        }
        if (signal.aborted) throw new AIHostError('BROWSER_CLOSED');
        browser = await require('playwright-core')[engine].launch({
            headless,
            env,
            timeout: 15000,
            ...(engine === 'chromium' ? { channel: 'chromium', chromiumSandbox: true } : {}),
        });
        signal.addEventListener('abort', close, { once: true });
        if (signal.aborted) throw new AIHostError('BROWSER_CLOSED');
        missingDependencies.delete(engine);
        return { browser, close };
    } catch (error) {
        await close();
        if (/missing dependencies|error while loading shared libraries|install-deps/i.test(error.message)) {
            missingDependencies.add(engine);
            throw new AIHostError('BROWSER_UNAVAILABLE');
        }
        throw new AIHostError('BROWSER_LAUNCH_FAILED');
    }
}

export async function openIsolatedBrowser({ engine, target, signal, end }, headless = false) {
    let page, lease;
    let failure = 'BROWSER_LAUNCH_FAILED';
    const origin = target.origin;
    const check = () => {
        if (signal.aborted || page?.isClosed()) throw new AIHostError('BROWSER_CLOSED');
        if (page && targetPage(page.url())?.origin !== origin) {
            end('ORIGIN_CHANGED');
            throw new AIHostError('ORIGIN_CHANGED');
        }
    };
    try {
        if (signal.aborted || !engines.includes(engine)) throw new AIHostError('BROWSER_UNAVAILABLE');
        lease = await temporaryBrowser(engine, signal, headless);
        const { browser, close } = lease;
        check();
        browser.once('disconnected', () => end());
        const context = await browser.newContext({ acceptDownloads: false, serviceWorkers: 'block', permissions: [] });
        page = await context.newPage();
        page.once('close', () => end());
        page.once('crash', () => end('BROWSER_CLOSED'));
        context.on('page', (extra) => {
            void extra.close().catch(() => {});
            end('ORIGIN_CHANGED');
        });
        // Block direct navigations before loading. Check committed origins too, including redirects.
        await context.route('**/*', async (route) => {
            const req = route.request();
            if (req.isNavigationRequest() && !req.frame().parentFrame() && targetPage(req.url())?.origin !== origin) {
                end('ORIGIN_CHANGED');
                await route.abort().catch(() => {});
                return;
            }
            await route.continue().catch(() => {});
        });
        page.on('framenavigated', (frame) => {
            if (frame === page.mainFrame() && targetPage(frame.url())?.origin !== origin) end('ORIGIN_CHANGED');
        });
        failure = 'NAVIGATION_FAILED';
        await page.goto(target.href, { waitUntil: 'domcontentloaded', timeout: 30000 });
        check();
        return {
            origin,
            signal,
            close,
            testTarget() {
                check();
                return page.url();
            },
            async read() {
                check();
                const url = page.url();
                const tree = await page.locator('body').ariaSnapshot({ timeout: 5000 });
                // Only bounded counts leave Core. No markup, metadata strings or destination URLs.
                const signals = await page.evaluate(() => {
                    const count = (selector) => document.querySelectorAll(selector).length;
                    return [
                        document.title.trim().length,
                        document.querySelector('head meta[name="description" i]')?.content?.trim().length ?? 0,
                        count('head link[rel~="canonical" i]'),
                        count('head meta[name="viewport" i]'),
                        count('head script[type="application/ld+json" i]'),
                        count('html[lang]:not([lang=""])'),
                        count('img'),
                        count('img:not([alt])'),
                        count('img[alt=""]'),
                        count('a[href]'),
                        ...[1, 2, 3, 4, 5, 6].map((level) => count('h' + level)),
                    ];
                });
                const fields = [
                    'titleLength',
                    'descriptionLength',
                    'canonicalLinks',
                    'viewportTags',
                    'jsonLdBlocks',
                    'htmlLangPresent',
                    'images',
                    'imagesMissingAlt',
                    'imagesEmptyAlt',
                    'links',
                    'h1',
                    'h2',
                    'h3',
                    'h4',
                    'h5',
                    'h6',
                ];
                if (
                    !Array.isArray(signals) ||
                    signals.length !== fields.length ||
                    fields.some((_, i) => !Number.isSafeInteger(signals[i]) || signals[i] < 0)
                )
                    throw new AIHostError('INSPECTION_FAILED');
                const pageSignals = Object.fromEntries(fields.map((key, i) => [key, Math.min(signals[i], 1000000)]));
                check();
                if (page.url() !== url) throw new AIHostError('TAB_CLOSED');
                return { url, origin, pageSignals, ...projectControls(tree, true) };
            },
            async click(label, url, operation, approveAndRecheck) {
                check();
                const button = page.getByRole('button', { name: label, exact: true });
                if ((await button.count()) !== 1) throw new AIHostError('INSPECTION_FAILED');
                check();
                const node = await button.elementHandle({ timeout: 1500 });
                try {
                    check();
                    if (operation.aborted || page.url() !== url) throw new AIHostError('CANCELLED');
                    await approveAndRecheck();
                    // A generated snapshot reference can survive a DOM replacement or a label swap.
                    const sameButton = await button.evaluateAll(
                        (matches, original) => original.isConnected && matches.length === 1 && matches[0] === original,
                        node,
                    );
                    check();
                    if (operation.aborted) throw new AIHostError('CANCELLED');
                    if (!sameButton || page.url() !== url) throw new AIHostError('TAB_CLOSED');
                    await node.click({ timeout: 1500 });
                } finally {
                    await node.dispose().catch(() => {});
                }
            },
        };
    } catch (error) {
        await lease?.close();
        if (error instanceof AIHostError) throw error;
        throw new AIHostError(failure);
    }
}
