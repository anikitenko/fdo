import {FDO_SDK, PluginRegistry, defineRenderOnLoadActions} from '@anikitenko/fdo-sdk';
import {Render} from './render';

import {loadServiceStatus, readEnvironment} from './logic';

class StarterPlugin extends FDO_SDK {
    get metadata() { return {name: "service-monitor", version: '1.0.0', author: 'Your team', description: "Service monitor with a demo adapter", icon: 'cloud'}; }
    init(): void {
        PluginRegistry.registerHandler('loadServices', async (input: unknown) => {
            const data = input as {environment?: unknown} | null;
            return loadServiceStatus(readEnvironment(data?.environment));
        });
        
    }
    
    render(): string { return Render("service-monitor"); }
    renderOnLoad() {
        return defineRenderOnLoadActions({strict: true, language: 'typescript',  handlers: {
            run: async ({element}) => {
                const target = document.querySelector<HTMLElement>('[data-role="result"]');
                const button = element instanceof HTMLButtonElement ? element : null;
                if (!target) return;
                if (button) button.disabled = true;
                target.setAttribute('aria-busy', 'true');
                target.textContent = 'Loading demo services…';
                try {
                    const environment = document.querySelector<HTMLSelectElement>('[data-role="environment"]')?.value || 'staging';
                    const response = await window.createBackendReq('UI_MESSAGE', {handler: 'loadServices', content: {environment}});
                    const result = response?.result ?? response;
                    if (response?.ok === false || response?.success === false || result?.error) throw new Error(String(result?.error || response?.error || 'Request failed.'));
                    target.textContent = 'Demo · ' + result.environment + '\n' + result.services.map((item: {name: string; status: string}) => item.name + ': ' + item.status).join('\n');
                    target.dataset.state = 'success';
                    target.style.borderLeft = target.dataset.state === 'error' ? '4px solid #e88484' : '4px solid #68c8a1';
                } catch (error) {
                    target.textContent = error instanceof Error ? error.message : String(error);
                    target.dataset.state = 'error';
                    target.style.borderLeft = '4px solid #e88484';
                } finally {
                    target.setAttribute('aria-busy', 'false');
                    if (button) button.disabled = false;
                }
            },
        }, bindings: [{selector: '[data-role="run"]', event: 'click', handler: 'run', preventDefault: true, required: true}]});
    }
}
new StarterPlugin();
