export const EXTENSION_TOKEN = 'PLAYWRIGHT_MCP_EXTENSION_TOKEN';

export function isChromeProfile(value) {
    return typeof value === 'string' && /^(Default|Profile [1-9][0-9]{0,8})$/.test(value);
}

export function usesExtension(server) {
    return server.transport === 'stdio' && Array.isArray(server.args) && server.args.includes('--extension');
}

// Construct the extension endpoint here. Never accept an arbitrary CDP URL,
// executable, user-data directory or query string from a profile selection.
export function extensionArgs(server) {
    if (server.chromeProfile === undefined) return server.args || [];
    if (!isChromeProfile(server.chromeProfile) || !usesExtension(server) ||
        server.args.some(arg => /^--(?:cdp-endpoint|profile-dir-name|user-data-dir|executable-path|browser|config)(=|$)/.test(arg))) {
        throw new Error('Select a Chrome profile for an extension server without other browser options.');
    }
    return server.args.map(arg => arg === '--extension'
        ? '--cdp-endpoint=extension://chrome/' + encodeURIComponent(server.chromeProfile)
        : arg);
}

export function configureExtension(server, input, creating = false) {
    if (input.chromeProfile === undefined && input.extensionToken === undefined) return server;
    const profile = input.chromeProfile ?? server.chromeProfile ?? 'Default';
    const environment = {...server.environment};
    const token = input.extensionToken;
    if (token !== undefined && (typeof token !== 'string' || token.length > 8192 || /[\s\0]/.test(token))) {
        throw new Error('Enter the extension token without whitespace or leave it empty.');
    }
    if ((!creating && profile !== (server.chromeProfile ?? 'Default')) || token === '') delete environment[EXTENSION_TOKEN];
    if (token) environment[EXTENSION_TOKEN] = token;
    const configured = {...server, chromeProfile: profile, environment};
    extensionArgs(configured);
    return configured;
}

// An authenticated extension skips the picker. Always require an explicit
// tab selection for plugins, even if Codex uses auto-connect outside Studio.
export function withoutExtensionToken(server) {
    if (!usesExtension(server)) return server;
    const environment = Object.fromEntries(Object.entries(server.environment || {})
        .filter(([key]) => key.toUpperCase() !== EXTENSION_TOKEN));
    return {...server, environment};
}
