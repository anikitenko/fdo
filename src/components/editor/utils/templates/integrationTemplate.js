import {STARTER_STYLES} from './starterStyles';

export function integrationFiles(name, template, escapeSource) {
    const ai = template === 'ai';
    const label = ai ? 'Request an example release note' : 'Load GitHub service status';
    const description = ai ? 'Send a fixed sample prompt to the configured FDO assistant.' : 'Read the public GitHub Status API.';
    return {
        '/text.ts': escapeSource,
        '/styles.css': STARTER_STYLES,
        ...(ai ? {} : {'/logic.ts': `export function readMessage(value: unknown): string {
    if (typeof value !== 'string') throw new Error('The service returned an unexpected result.');
    return value.trim() || 'No result available.';
}
`}),
        '/render.tsx': `import {DOM} from '@anikitenko/fdo-sdk';
import styles from './styles.css';
import {escapeText} from './text';
export function Render(name: string): string {
    const dom = new DOM();
    const content = dom.createElement('h1', {}, escapeText(name)) +
        dom.createElement('p', {}, '${description}') +
        dom.createElement('button', {type: 'button', 'data-role': 'run'}, '${label}') +
        dom.createElement('p', {role: 'status', 'data-role': 'result'}, 'Ready.');
    return dom.renderHTML(dom.createElement('main', {class: dom.createClassFromStyle(styles.shell)}, content));
}
`,
        '/index.ts': `import {FDO_SDK, defineRenderOnLoadActions, ${ai ? 'createAICapabilityBundle' : 'PluginRegistry, createNetworkCapabilityBundle'}} from '@anikitenko/fdo-sdk';
import {Render} from './render';
${ai ? '' : "import {readMessage} from './logic';"}

class Integration extends FDO_SDK {
    get metadata() { return {name: ${JSON.stringify(name)}, version: '1.0.0', author: 'Your team', description: '${description}', icon: 'cloud'}; }
    declareCapabilities() { return ${ai ? "createAICapabilityBundle(['request'])" : "createNetworkCapabilityBundle({transports: ['https'], scopeId: 'public-web-secure'})"}; }
    init(): void {${ai ? '' : `
        PluginRegistry.registerHandler('loadStatus', async () => {
            const response = await fetch('https://www.githubstatus.com/api/v2/status.json', {signal: AbortSignal.any([this.signal, AbortSignal.timeout(10000)]), redirect: 'error'});
            if (!response.ok) throw new Error('Status service returned HTTP ' + response.status);
            const data = await response.json();
            return {message: readMessage(data?.status?.description)};
        });`}
    }
    render(): string { return Render(${JSON.stringify(name)}); }
    renderOnLoad() {
        return defineRenderOnLoadActions({strict: true, language: 'typescript', handlers: {
            run: async ({element}) => {
                const status = document.querySelector('[data-role="result"]');
                if (!status || !(element instanceof HTMLButtonElement) || element.disabled) return;
                element.disabled = true;
                status.textContent = 'Loading…';
                try {
                    const reply = await window.createBackendReq('UI_MESSAGE', {
                        handler: '${ai ? 'fdo.ai.request.v1' : 'loadStatus'}',
                        content: {${ai ? "task: 'general', prompt: 'Write one example release note for a fictional calculator.'" : ''}}
                    });
                    if (reply?.ok === false || reply?.success === false) throw new Error(String(reply.error || 'Request denied.'));
                    const message = (reply?.result ?? reply)?.message;
                    status.textContent = typeof message === 'string' && message.trim() ? message : 'No result available.';
                } catch (error) {
                    status.textContent = error instanceof Error ? error.message : 'Request failed.';
                } finally { element.disabled = false; }
            }
        }, bindings: [{selector: '[data-role="run"]', event: 'click', handler: 'run', required: true}]});
    }
}
new Integration();
`,
        '/starter.test.ts': `import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Render} from './render';
${ai ? '' : "import {readMessage} from './logic';"}
test('action is explicit and has an accessible result', () => {
    assert.match(Render('Sample'), /data-role="run"/);
    assert.match(Render('Sample'), /role="status"/);
});
${ai ? `test('explains which action sends data to the assistant', () => {
    const html = Render('<Release>');
    assert.match(html, /&lt;Release&gt;/);
    assert.match(html, /fixed sample prompt/);
    assert.match(html, /Ready/);
});` : `test('handles empty and malformed service results', () => {
    assert.equal(readMessage(' ok '), 'ok');
    assert.equal(readMessage(' '), 'No result available.');
    assert.throws(() => readMessage({}), /unexpected/);
});`}
`,
    };
}
