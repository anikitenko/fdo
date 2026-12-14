import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {isChromeProfile} from './playwrightExtension';

// Only standard directory IDs and extension presence. No preferences, account names or tab data.
export function chromeProfileRoot() {
    const home = os.homedir();
    return process.platform === 'darwin' ? path.join(home, 'Library/Application Support/Google/Chrome')
        : process.platform === 'win32' ? path.join(process.env.LOCALAPPDATA || path.join(home, 'AppData/Local'), 'Google/Chrome/User Data')
        : path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'google-chrome');
}

export function chromeProfiles() {
    const root = chromeProfileRoot();
    let names;
    try {
        // Do not stat unrelated entries. A single inaccessible entry must not
        // discard all the other profiles in the Chrome data directory.
        names = fs.readdirSync(root).filter(isChromeProfile);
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
