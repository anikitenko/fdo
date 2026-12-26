export const sender =
    'export function send(id:string){ return window.createBackendReq("UI_MESSAGE", {handler:"invoice.post", content:id}); }';
export const validator = '(raw:unknown)=>typeof raw==="string" && raw.startsWith("invoice:")';
export const registrations = [
    [
        'destructured method',
        `export function boot(){ const {registerHandler: listen}=PluginRegistry; listen("invoice.post", ${validator}); }`,
    ],
    [
        'local route',
        `export function boot(){ const route="invoice.post"; PluginRegistry.registerHandler(route, ${validator}); }`,
    ],
];

export const shadowed = `const route = "invoice.post";
const {registerHandler: listen} = PluginRegistry;
export function other() {
    const route = "other.post";
    PluginRegistry.registerHandler(route, (raw: string) => raw.startsWith("wrong-route:"));
}
export function debug(listen: Function) {
    listen("invoice.post", (raw: string) => raw.startsWith("wrong-method:"));
}`;
