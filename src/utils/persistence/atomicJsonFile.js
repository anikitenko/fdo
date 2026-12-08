import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';

export function writeAtomicJson(file, data) {
    const directory = path.dirname(file);
    fs.mkdirSync(directory, {recursive: true});
    const temporary = `${file}.${randomUUID()}.tmp`;
    let replaced = false;
    try {
        fs.writeFileSync(temporary, JSON.stringify(data, null, 4), {flag: 'wx', mode: 0o600, flush: true});
        fs.renameSync(temporary, file);
        replaced = true;
    } finally {
        if (!replaced) fs.rmSync(temporary, {force: true});
    }

    // Directory fsync is best-effort after the rename has committed the write.
    if (process.platform !== 'win32') {
        try {
            const fd = fs.openSync(directory, 'r');
            try {fs.fsyncSync(fd);}
            finally {fs.closeSync(fd);}
        } catch (error) {console.error('Could not flush the JSON file directory:', error.code);}
    }
}
