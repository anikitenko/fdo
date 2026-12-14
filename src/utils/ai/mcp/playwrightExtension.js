export const EXTENSION_TOKEN = 'PLAYWRIGHT_MCP_EXTENSION_TOKEN';
export const BROWSERS = Object.freeze({chrome: 'Google Chrome', msedge: 'Microsoft Edge', chromium: 'Chromium'});

export function browserName(channel = 'chrome') {
    if (typeof channel !== 'string' || !Object.hasOwn(BROWSERS, channel)) {
        throw new Error('Choose Chrome, Edge or Chromium for extension access.');
    }
    return BROWSERS[channel];
}

// The first version of the picker only stored chromeProfile.
export const profileOf = server => server.browserProfile ?? server.chromeProfile ?? 'Default';

export function isBrowserProfile(value) {
    return typeof value === 'string' && /^(Default|Profile [1-9][0-9]{0,8})$/.test(value);
}

export function usesExtension(server) {
    return server.transport === 'stdio' && Array.isArray(server.args) && server.args.includes('--extension');
}

// Only generate extension URLs. Never accept endpoint, executable or data paths from the renderer.
export function extensionArgs(server) {
    if (server.chromeProfile === undefined && server.browserProfile === undefined && server.browserChannel === undefined)
        return server.args || [];
    browserName(server.browserChannel);
    const profile = profileOf(server);
    if (!isBrowserProfile(profile) || !usesExtension(server) ||
        server.args.filter(arg => arg === '--extension').length !== 1 ||
        server.args.some(arg => /^--(?:cdp-endpoint|profile-dir-name|user-data-dir|executable-path|browser|config)(=|$)/.test(arg))) {
        throw new Error('Select a browser profile without other browser options.');
    }
    const endpoint = 'extension://' + (server.browserChannel ?? 'chrome') + '/' + encodeURIComponent(profile);
    return server.args.map(arg => arg === '--extension' ? '--cdp-endpoint=' + endpoint : arg);
}

export function configureExtension(server, input, creating = false) {
    if (input.chromeProfile === undefined && input.browserProfile === undefined &&
        input.browserChannel === undefined && input.extensionToken === undefined) return server;
    const browserChannel = input.browserChannel ?? server.browserChannel ?? 'chrome';
    const switched = browserChannel !== (server.browserChannel ?? 'chrome');
    const browserProfile = input.browserProfile ?? input.chromeProfile ?? (switched ? 'Default' : profileOf(server));
    const environment = {...server.environment};
    const token = input.extensionToken;
    if (token !== undefined && (typeof token !== 'string' || token.length > 8192 || /[\s\0]/.test(token))) {
        throw new Error('Enter the extension token without whitespace or leave it empty.');
    }
    if ((!creating && (switched || browserProfile !== profileOf(server))) || token === '') {
        for (const key of Object.keys(environment)) if (key.toUpperCase() === EXTENSION_TOKEN) delete environment[key];
    }
    if (token) environment[EXTENSION_TOKEN] = token;
    const configured = {...server, browserChannel, browserProfile, environment};
    delete configured.chromeProfile;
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
