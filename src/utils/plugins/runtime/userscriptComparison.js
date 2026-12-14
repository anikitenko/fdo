import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { engineAvailability, temporaryBrowser } from './isolatedBrowser';
import { approveScriptTest } from './approveBrowserPage';

export const COMPARE_SCRIPT = 'fdo.userscript.compare.v1';
const names = ['chromium', 'firefox', 'webkit'];
const sample = `<!doctype html><meta charset="utf-8"><style>
body{font:18px system-ui;background:#f3f6fa;color:#20304c;padding:36px}main{background:white;border:1px solid #d9deeb;border-radius:16px;padding:26px}
h1{font-size:24px;margin:0 0 18px}table{width:100%;border-collapse:collapse;text-align:left}th,td{padding:14px;border-bottom:1px solid #dee4ef}
button{float:right;padding:8px 18px;background:#303a59;color:white;border:0;border-radius:6px}</style>
<main><button>Expand</button><h1>Example workspace</h1><table><thead><tr><th>Name</th><th>Status</th><th>Owner</th></tr></thead>
<tbody><tr><td>Documentation</td><td>Ready</td><td>Alex</td></tr><tr><td>Release notes</td><td>In review</td><td>Sam</td></tr></tbody></table></main>`;
const policy =
    "default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; frame-src 'none'; base-uri 'none'; worker-src 'none'; connect-src 'none'; sandbox allow-scripts";
function available(name) {
    if (name !== 'chromium') return engineAvailability(name);
    try {
        return existsSync(require('playwright-core').chromium.executablePath()) ? 'available' : 'not-installed';
    } catch {
        return 'unsupported-platform';
    }
}

function valid({ engines, source, html, selector, click = '' }) {
    return (
        Array.isArray(engines) &&
        engines.length > 0 &&
        engines.length <= names.length &&
        new Set(engines).size === engines.length &&
        engines.every((name) => names.includes(name)) &&
        typeof source === 'string' &&
        source.length <= 120000 &&
        /^\/\/ ==UserScript==\r?\n/.test(source) &&
        /^\/\/ ==\/UserScript==\r?$/m.test(source) &&
        typeof html === 'string' &&
        html.length <= 200000 &&
        [selector, click].every(
            (value) => typeof value === 'string' && value.length <= 200 && !/[\x00-\x1f]/.test(value),
        )
    );
}

// A live preview loads a fresh copy. Both paths go offline before evaluating the draft.
async function probe(browser, { source, html, selector, click, href }, signal) {
    const context = await browser.newContext({
        viewport: { width: 960, height: 540 },
        acceptDownloads: false,
        serviceWorkers: 'block',
        permissions: [],
        reducedMotion: 'reduce',
    });
    const url = href || 'https://example.org/';
    let online = !!href;
    const page = await context.newPage();
    let loaded = false,
        blocked = 0,
        errors = 0;
    let errorType = '';
    const classify = (error) => {
        const type = /\b(TypeError|ReferenceError|SyntaxError|RangeError|URIError|DOMException)\b/.exec(
            error.message,
        )?.[1];
        return type || 'Error';
    };
    context.on('page', (extra) => {
        blocked++;
        void extra.close().catch(() => {});
    });
    await context.route('**/*', (route) => {
        const request = route.request();
        if (
            online &&
            !signal.aborted &&
            ['GET', 'HEAD'].includes(request.method()) &&
            /^https?:/.test(request.url()) &&
            (!request.isNavigationRequest() || (!loaded && request.url() === url.split('#')[0]))
        ) {
            if (request.isNavigationRequest()) loaded = true;
            return route.continue().catch(() => {});
        }
        if (!href && !loaded && route.request().url() === url && route.request().isNavigationRequest()) {
            loaded = true;
            return route.fulfill({
                contentType: 'text/html; charset=utf-8',
                headers: { 'Content-Security-Policy': policy },
                body: html || sample,
            });
        }
        blocked++;
        return route.abort().catch(() => {});
    });
    await context.routeWebSocket('**/*', (socket) => {
        blocked++;
        void socket.close();
    });
    await page.addInitScript(() => {
        for (const name of [
            'RTCPeerConnection',
            'webkitRTCPeerConnection',
            'WebTransport',
            'Worker',
            'SharedWorker',
            'WebSocket',
        ])
            Object.defineProperty(globalThis, name, { value: undefined, configurable: false });
    });
    page.on('pageerror', (error) => {
        errors++;
        errorType = classify(error);
    });
    page.on('dialog', (dialog) => {
        blocked++;
        void dialog.dismiss().catch(() => {});
    });
    const response = await page.goto(url, { waitUntil: 'domcontentloaded' });
    if (href) {
        if (!response?.ok() || page.url() !== href) throw Error('navigation');
        // Allow client-side rendering, without waiting forever on background polling.
        await page.waitForLoadState('networkidle', { timeout: 3500 }).catch(() => {});
        await page.waitForTimeout(700);
    }
    online = false;
    await context.setOffline(true);
    const capture = async () => {
        signal.throwIfAborted();
        if (href ? page.url() !== href : page.url().split('#')[0] !== url) throw Error('navigation');
        const shot = await page.screenshot({ type: 'jpeg', quality: 66, timeout: 3500 });
        return shot.length <= 220000 ? shot.toString('base64') : '';
    };
    const before = await capture();
    const initial = await page.locator('*').count();
    let issue = '';
    for (const query of [click, selector].filter(Boolean)) {
        const validSelector = await page.evaluate((value) => {
            try {
                document.querySelector(value);
                return true;
            } catch {
                return false;
            }
        }, query);
        if (!validSelector) return { status: 'invalid-selector' };
    }
    signal.throwIfAborted();
    try {
        // Do not serialize any value returned by the draft.
        await page.evaluate(source + '\n;void 0;');
    } catch (error) {
        errorType = classify(error);
        issue = errorType === 'SyntaxError' ? 'syntax-error' : 'runtime-error';
    }
    let clicked = null;
    if (click && !issue) {
        await new Promise((resolve) => setTimeout(resolve, 200));
        signal.throwIfAborted();
        const handle = await page.evaluateHandle((value) => {
            const matches = document.querySelectorAll(value);
            return matches.length === 1 ? matches[0] : null;
        }, click);
        try {
            const element = handle.asElement();
            clicked =
                !!element &&
                (await element.click({ timeout: 1200 }).then(
                    () => true,
                    () => false,
                ));
            if (!clicked) issue = 'click-failed';
        } finally {
            await handle.dispose().catch(() => {});
        }
    }
    await new Promise((resolve) => setTimeout(resolve, 600));
    const after = await capture();
    const count = await page.locator('*').count();
    const visible = selector
        ? await page.evaluate(
              (value) =>
                  Array.from(document.querySelectorAll(value)).some((el) => {
                      const style = getComputedStyle(el);
                      return style.visibility === 'visible' && style.opacity !== '0' && el.getClientRects().length > 0;
                  }),
              selector,
          )
        : null;
    const status =
        issue || (errors ? 'runtime-error' : blocked ? 'blocked' : visible === false ? 'assertion-failed' : 'passed');
    return {
        status,
        before,
        after,
        clicked,
        errorType,
        changed: before && after ? before !== after : null,
        initial,
        count,
        errors: errors + (issue ? 1 : 0),
        blocked,
        visible: visible === null ? null : visible === true,
    };
}

export async function runBrowserCheck(engine, input, signal) {
    let lease, timer;
    const timeout = AbortSignal.timeout(20000);
    const stop = AbortSignal.any([signal, timeout]);
    try {
        lease = await temporaryBrowser(engine, stop);
        return await Promise.race([
            probe(lease.browser, input, stop),
            new Promise((_, reject) => {
                timer = () => reject(Error('stopped'));
                stop.addEventListener('abort', timer, { once: true });
                if (stop.aborted) timer();
            }),
        ]);
    } catch {
        return {
            status: timeout.aborted
                ? 'timeout'
                : signal.aborted
                  ? 'cancelled'
                  : lease
                    ? 'test-failed'
                    : 'launch-failed',
        };
    } finally {
        if (timer) stop.removeEventListener('abort', timer);
        await lease?.close();
    }
}

// Keep long-running browser work out of plugin message deadlines. Results are
// scoped to one authenticated worker and discarded on revocation or expiry.
export function createScriptComparison({
    pluginId,
    current,
    testTarget,
    approve = approveScriptTest,
    check = runBrowserCheck,
    availability = available,
}) {
    let job;
    function close() {
        if (!job) return;
        const previous = job;
        job = undefined;
        clearInterval(previous.guard);
        clearTimeout(previous.expiry);
        previous.target?.signal.removeEventListener('abort', close);
        previous.controller.abort();
    }
    function active(entry) {
        if (job !== entry) return false;
        if (!current()) {
            close();
            return false;
        }
        return true;
    }
    async function run(entry, input) {
        const signal = entry.controller.signal;
        try {
            if (!active(entry)) return;
            const approved = await approve(pluginId, input, signal);
            if (!active(entry)) return;
            if (!approved) {
                entry.phase = 'cancelled';
                return;
            }
            if (entry.target) {
                const target = testTarget(entry.binding);
                if (target.signal !== entry.target.signal || target.href !== input.href || target.signal.aborted)
                    throw Error('stale preview');
            }
            entry.phase = 'running';
            for (const name of input.engines) {
                if (!active(entry)) return;
                entry.engine = name;
                const result =
                    availability(name) === 'available' ? await check(name, input, signal) : { status: 'unavailable' };
                if (!active(entry)) return;
                entry.results.push({ engine: name, ...result });
            }
            entry.phase = 'completed';
        } catch {
            entry.phase = 'error';
        } finally {
            if (job === entry) {
                entry.engine = undefined;
                entry.expiry = setTimeout(close, 120000);
                entry.expiry.unref?.();
            }
        }
    }
    function request(value) {
        if (value?.action === 'cancel' && job && job.id === value.id) {
            close();
            return { phase: 'cancelled' };
        }
        if (!current()) {
            close();
            return { phase: 'failed', code: 'ACCESS_DENIED' };
        }
        if (value?.action === 'list')
            return { engines: names.map((engine) => ({ engine, status: availability(engine) })) };
        if (value?.action === 'status' && job && value.id === job.id) {
            const { phase, engine, results } = job;
            return { phase, engine, done: results.length, results: phase === 'completed' ? results : undefined };
        }
        if (value?.action !== 'start' || !valid(value)) return { phase: 'failed', code: 'INVALID_REQUEST' };
        if (job && !job.expiry) return { phase: 'failed', code: 'RATE_LIMITED' };
        close();
        const entry = { id: randomUUID(), phase: 'awaiting-approval', results: [], controller: new AbortController() };
        if (value.live === true) {
            const { assistantId, origin, engines } = value;
            if (
                value.html ||
                value.selector ||
                value.click ||
                value.href ||
                value.url ||
                engines.length !== 1 ||
                !['firefox', 'webkit'].includes(engines[0])
            )
                return { phase: 'failed', code: 'INVALID_REQUEST' };
            entry.binding = { assistantId, origin, engines: [...engines] };
            try {
                entry.target = testTarget(entry.binding);
                if (!entry.target.href || entry.target.signal.aborted) throw Error('closed');
                entry.target.signal.addEventListener('abort', close, { once: true });
            } catch {
                return { phase: 'failed', code: 'ACCESS_DENIED' };
            }
        }
        job = entry;
        entry.guard = setInterval(() => active(entry), 500);
        entry.guard.unref?.();
        const { engines, source, html, selector, click } = value;
        setImmediate(
            () => void run(entry, { engines: [...engines], source, html, selector, click, href: entry.target?.href }),
        );
        return { id: entry.id, phase: entry.phase };
    }
    return { request, close };
}
