import {
    FDO_SDK,
    PluginRegistry,
    listAIAssistants,
    launchAIBrowserSession,
    listAIBrowserEngines,
    type AIBrowserSession,
    startAIOperation,
    type PluginCapability,
} from '@anikitenko/fdo-sdk';
import { createSession, maxSize, review } from './studio';
import { renderStudio } from './render';
import { studioActions } from './view';

type Version = { time: number; source: string };
class UserscriptStudio extends FDO_SDK {
    get metadata() {
        return {
            name: 'Userscript Studio',
            version: '1.0.0',
            author: 'AleXvWaN',
            icon: 'code',
            description: 'Create and review Tampermonkey userscripts with an FDO assistant.',
        };
    }
    declareCapabilities(): PluginCapability[] {
        return [
            'system.ai',
            'system.ai.assistants.list',
            'system.ai.request',
            'system.ai.browser.inspect',
            'system.ai.browser.launch',
            'system.ai.browser.interact',
            'system.clipboard.write',
            'storage',
            'storage.json',
        ];
    }
    init() {
        let browser: AIBrowserSession | undefined;
        let epoch = 0;
        const disconnect = async () => {
            ++epoch;
            const previous = browser;
            browser = undefined;
            await previous?.disconnect();
        };
        const session = createSession((options, engine) => {
            if (!engine && !browser) return startAIOperation(options);
            if (!browser || browser.engine !== engine || browser.assistantId !== options.assistantId ||
                browser.access !== options.access) throw Error('BROWSER_CLOSED');
            return browser.start(options.prompt);
        });
        this.onDispose(async () => {
            await Promise.allSettled([session.cancel(), disconnect()]);
        });
        const register = (action: string, run: (data: any) => unknown) => {
            PluginRegistry.registerHandler('studio.' + action, async (data: unknown) => {
                try {
                    return await run(data);
                } catch (e) {
                    const code = (e as { code?: string })?.code || (e as Error)?.message;
                    return { phase: 'failed', reason: /^[A-Z_]{3,48}$/.test(code) ? code : 'REQUEST_FAILED' };
                }
            });
        };
        register('assistants', async () => ({
            assistants: await listAIAssistants(),
            granted: PluginRegistry.getDiagnostics().capabilities.permissions.granted,
        }));
        register('engines', async ({ assistantId, access }) => ({
            engines: await listAIBrowserEngines(assistantId, access),
        }));
        register('browser', async ({ action, assistantId, access, engine }) => {
            if (action === 'clear') {
                await disconnect();
                return { phase: 'idle' };
            }
            if (action === 'choose') {
                if (browser) throw Error('RATE_LIMITED');
                const ticket = ++epoch;
                const next = await launchAIBrowserSession({ assistantId, access, engine });
                if (ticket !== epoch) {
                    await next.disconnect();
                    throw Error('CANCELLED');
                }
                browser = next;
                return { phase: 'awaiting-approval' };
            }
            if (action !== 'status' || !browser || browser.engine !== engine) throw Error('BROWSER_CLOSED');
            const state = await browser.status();
            if (state.phase === 'ready') return { phase: 'selected', origin: state.origin };
            if (state.phase === 'failed') throw Error(state.code);
            if (state.phase === 'closed') throw Error('BROWSER_CLOSED');
            return { phase: state.phase };
        });
        register('generate', (input) => session.generate(input));
        register('status', () => session.status());
        register('cancel', () => session.cancel());
        register('review', ({ source }) => ({ issues: review(source) }));
        // History is explicit. Never save prompts, tool results or tab snapshots.
        register('history', ({ source, clear }) => {
            const store = PluginRegistry.useStore('json');
            let versions = store.get<Version[]>('versions') || [];
            if (clear === true) versions = [];
            else if (source !== undefined) {
                if (typeof source !== 'string' || !source.trim() || source.length > maxSize)
                    throw Error('INVALID_REQUEST');
                if (versions[0]?.source !== source) versions = [{ time: Date.now(), source }, ...versions].slice(0, 12);
            }
            if (clear === true || source !== undefined) store.set('versions', versions);
            return { versions };
        });
    }
    render() {
        return renderStudio();
    }
    renderOnLoad() {
        return studioActions();
    }
}
new UserscriptStudio();
