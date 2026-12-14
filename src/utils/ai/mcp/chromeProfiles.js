import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {isChromeProfile} from './playwrightExtension';

// Only standard directory IDs and extension presence. No preferences, account names or tab data.
export function chromeProfiles() {
    const home = os.homedir();
    const root = process.platform === 'darwin' ? path.join(home, 'Library/Application Support/Google/Chrome')
        : process.platform === 'win32' ? path.join(process.env.LOCALAPPDATA || path.join(home, 'AppData/Local'), 'Google/Chrome/User Data')
        : path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'google-chrome');
    try {
        const names = fs.readdirSync(root, {withFileTypes: true})
            .filter(entry => entry.isDirectory() && isChromeProfile(entry.name)).map(entry => entry.name);
        return [...new Set(['Default', ...names])].sort((a,b) => a.localeCompare(b, 'en', {numeric:true}))
            .map(id => ({id, installed: fs.existsSync(path.join(root, id, 'Extensions/mmlmfjhmonkocbjadbfplnigmagldckm'))}));
    } catch {
        return [{id:'Default', installed:false}];
    }
}
