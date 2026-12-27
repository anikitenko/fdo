import {createRuntimeContractDiscovery} from '../../src/utils/plugins/validation/workspaceRuntimeContracts';
import {registrations, sender, shadowed, validator} from './fixtures/lexicalInvoice';

function discover(adapter, caller = sender, dependencies = []) {
    return createRuntimeContractDiscovery()({
        target: '/sender.ts',
        scoped: true,
        prompt: '',
        completed: [],
        existing: [{path: '/sender.ts', content: caller}, {path: '/adapter.ts', content: adapter}, ...dependencies],
    });
}

test.each([
    ...registrations,
    ['inline', `PluginRegistry.registerHandler("invoice.post", ${validator});`],
    [
        'module bindings',
        `const {registerHandler: listen}=PluginRegistry; const route="invoice.post"; listen(route, ${validator});`,
    ],
])('discovers the complete invoice registration with %s', (_, adapter) => {
    expect(discover(adapter)).toEqual([['/adapter.ts', adapter]]);
});

test('local routes and method parameters shadow matching module bindings', () => {
    expect(discover(shadowed)).toEqual([]);
});

test('nested aliases use their declaration scope and keep the validator dependency closure', () => {
    const caller = sender
        .replace('return window', 'const route = "invoice.post"; return window')
        .replace('handler:"invoice.post"', 'handler:route');
    const adapter = `import {prefix} from "./wire";
function check(raw: unknown) { return typeof raw === "string" && raw.startsWith(prefix); }
export function boot() {
    const route = "invoice.post" as const;
    const channel = route;
    const register = PluginRegistry.registerHandler;
    { const route = "other.post"; const listen = register; listen(channel, check); }
}`;
    const wire = 'export const prefix = "invoice:";';
    expect(discover(adapter, caller, [{path: '/wire.ts', content: wire}])).toEqual([
        ['/adapter.ts', adapter],
        ['/wire.ts', wire],
    ]);
});

test.each([
    ['reassigned', 'let route = "invoice.post"; route = other();'],
    ['cyclic', 'const next = route; const route = next;'],
    ['computed', 'const route = getRoute("invoice.post");'],
])('does not infer a channel from a %s binding', (_, declaration) => {
    const adapter = `export function boot() { ${declaration} PluginRegistry.registerHandler(route, ${validator}); }`;
    expect(discover(adapter)).toEqual([]);
});
