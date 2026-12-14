/** @jest-environment node */
import fs from 'node:fs';
import {browserLocations, browserLaunchArgs, browserProfiles} from '../../src/utils/ai/mcp/browserProfiles';
import {configureExtension, extensionArgs, EXTENSION_TOKEN} from '../../src/utils/ai/mcp/playwrightExtension';

const server = {transport:'stdio',command:'npx',args:['-y','@playwright/mcp','--extension'],chromeProfile:'Profile 2',
    environment:{[EXTENSION_TOKEN]:'synthetic-token', LANG:'en'}};

test.each([
    ['darwin','chrome','/home/test/Library/Application Support/Google/Chrome'],
    ['darwin','msedge','/home/test/Library/Application Support/Microsoft Edge'],
    ['darwin','chromium','/home/test/Library/Application Support/Chromium'],
    ['linux','chrome','/xdg/google-chrome'],
    ['linux','msedge','/xdg/microsoft-edge'],
    ['linux','chromium','/xdg/chromium'],
    ['win32','chrome','C:/App Data/Google/Chrome/User Data'],
    ['win32','msedge','C:/App Data/Microsoft/Edge/User Data'],
    ['win32','chromium','C:/App Data/Chromium/User Data'],
])('matches %s desktop data layout for %s', (platform, channel, expected) => {
    const {root, chromium} = browserLocations(channel,platform,'/home/test',{LOCALAPPDATA:'C:/App Data', XDG_CONFIG_HOME:'/xdg'});
    expect(root.replaceAll('\\','/')).toBe(expected);
    expect(chromium[0].replaceAll('\\','/')).toBe({
        win32:'C:/App Data/Chromium/Application/chrome.exe', linux:'/usr/bin/chromium',
        darwin:'/Applications/Chromium.app/Contents/MacOS/Chromium'
    }[platform]);
});

test('legacy Chrome settings keep their profile and switching browsers discards the old token', () => {
    expect(extensionArgs(server).at(-1)).toBe('--cdp-endpoint=extension://chrome/Profile%202');
    const changed = configureExtension(server,{browserChannel:'msedge',browserProfile:'Profile 2'});
    expect(extensionArgs(changed).at(-1)).toBe('--cdp-endpoint=extension://msedge/Profile%202');
    expect(changed.environment).toEqual({LANG:'en'});
    expect(changed.chromeProfile).toBeUndefined();
    expect(configureExtension(changed,{browserChannel:'chromium'}).browserProfile).toBe('Default');
});

test('desktop Chromium uses only the host executable and data directory', () => {
    const configured = configureExtension(server,{browserChannel:'chromium',browserProfile:'Profile 3'});
    const installed = jest.spyOn(fs,'existsSync').mockReturnValue(false);
    try {
        expect(() => browserLaunchArgs(configured)).toThrow('Desktop Chromium');
        installed.mockReturnValue(true);
        const endpoint = new URL(browserLaunchArgs(configured).at(-1).split('--cdp-endpoint=')[1]);
        const {root, chromium} = browserLocations('chromium');
        expect(endpoint.hostname).toBe('chromium');
        expect(endpoint.pathname).toBe('/Profile%203');
        expect(endpoint.searchParams.get('userDataDir')).toBe(root);
        expect(endpoint.searchParams.get('executablePath')).toBe(chromium[0]);
    } finally { installed.mockRestore(); }
});

test.each(['firefox','webkit','constructor','__proto__','msedge?userDataDir=x','chrome/Default'])(
    'rejects invalid existing-tab browser %s before discovery or launch', browserChannel => {
        expect(() => browserProfiles(browserChannel)).toThrow(/Choose/);
        expect(() => configureExtension(server,{browserChannel})).toThrow(/Choose/);
    });
