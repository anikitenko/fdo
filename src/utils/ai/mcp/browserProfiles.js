import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {browserName, extensionArgs, isBrowserProfile} from './playwrightExtension';

// Platform paths are resolved by the host. Renderer input is limited to a browser ID.
export function browserLocations(channel = 'chrome', platform = process.platform, home = os.homedir(), env = process.env) {
    browserName(channel);
    const {join} = platform === 'win32' ? path.win32 : path.posix;
    if (platform === 'darwin') {
        const folder = {chrome:'Google/Chrome', msedge:'Microsoft Edge', chromium:'Chromium'}[channel];
        return {
            root: join(home, 'Library/Application Support', folder),
            chromium: ['/Applications/Chromium.app/Contents/MacOS/Chromium', join(home,'Applications/Chromium.app/Contents/MacOS/Chromium')],
        };
    }
    if (platform === 'win32') {
        const folder = {chrome:'Google/Chrome', msedge:'Microsoft/Edge', chromium:'Chromium'}[channel];
        const local = env.LOCALAPPDATA || join(home, 'AppData/Local');
        return {
            root: join(local, folder, 'User Data'),
            chromium: [local, env.ProgramFiles, env['ProgramFiles(x86)']].filter(Boolean)
                .map(dir => join(dir, 'Chromium/Application/chrome.exe')),
        };
    }
    const folder = {chrome:'google-chrome', msedge:'microsoft-edge', chromium:'chromium'}[channel];
    return {
        root: join(env.XDG_CONFIG_HOME || join(home, '.config'), folder),
        chromium: ['/usr/bin/chromium', '/usr/bin/chromium-browser'],
    };
}

export function browserProfileRoot(channel) {
    return browserLocations(channel).root;
}

// Playwright's Chromium alias normally launches its managed test binary.
// Explicitly target the desktop installation and matching profile root.
export function browserLaunchArgs(server) {
    const args = extensionArgs(server);
    const desktop = server.browserChannel === 'chromium';
    const customRoot = process.platform === 'linux' && process.env.XDG_CONFIG_HOME;
    if (!desktop && (!customRoot || !server.browserChannel)) return args;
    if (!args.some(arg => arg.startsWith('--cdp-endpoint=extension://'))) return args;
    const {root, chromium} = browserLocations(server.browserChannel);
    const executable = desktop && chromium.find(file => fs.existsSync(file));
    if (desktop && !executable) throw new Error('Desktop Chromium was not found in a standard installation folder.');
    return args.map(arg => {
        if (!arg.startsWith('--cdp-endpoint=extension://')) return arg;
        const url = new URL(arg.slice('--cdp-endpoint='.length));
        url.searchParams.set('userDataDir', root);
        if (desktop) url.searchParams.set('executablePath', executable);
        return '--cdp-endpoint=' + url.href;
    });
}

export function browserProfiles(channel) {
    const root = browserProfileRoot(channel);
    let names;
    try {
        // Do not stat unrelated entries. A single inaccessible entry must not
        // discard all the other profiles in the browser data directory.
        names = fs.readdirSync(root).filter(isBrowserProfile);
    } catch (error) {
        const scan = ['EACCES', 'EPERM'].includes(error.code) ? 'denied'
            : error.code === 'ENOENT' ? 'missing' : 'unavailable';
        return {profiles: [], scan};
    }
    const profiles = names.sort((a,b) => a.localeCompare(b, 'en', {numeric:true}))
        .map(id => {
            let installed;
            try {
                installed = fs.statSync(path.join(root, id, 'Extensions/mmlmfjhmonkocbjadbfplnigmagldckm')).isDirectory();
            } catch (error) {
                installed = error.code === 'ENOENT' ? false : null;
            }
            return {id, installed};
        });
    return {profiles, scan: profiles.length ? 'ready' : 'missing'};
}
