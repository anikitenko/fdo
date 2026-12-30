import fs from 'node:fs';
import path from 'node:path';

// Follow Node's ordered conditional objects. An unmatched nested condition
// falls through. A blocked or unsupported target must stop resolution.
function select(target, conditions) {
    if (typeof target === 'string') return target;
    if (!target || typeof target !== 'object' || Array.isArray(target)) return null;
    const keys = Object.keys(target);
    if (keys.some(key => /^\d+$/.test(key))) return null;
    for (const key of keys) {
        if (!conditions.includes(key)) continue;
        const selected = select(target[key], conditions);
        if (selected !== undefined) return selected;
    }
}

export function sdkTargets(entry) {
    const common = ['node', 'default'];
    if (!process.execArgv.includes('--no-addons')) common.push('node-addons');
    if (process.features.require_module) common.push('module-sync');
    const target = (format, types = false) =>
        select(entry, types ? ['types', 'node', format, 'default'] : [...common, format]);
    const types = target('import', true);
    return {import:target('import'), require:target('require'), types:types === target('require', true) ? types : null};
}

// The root is canonicalized once by the caller. A symlink, even to the
// same bytes, does not establish ownership at the declared package path.
export function sdkFile(root, relative) {
    if (typeof relative !== 'string') return;
    const file = path.resolve(root, relative);
    if (!file.startsWith(root + path.sep)) return;
    try {
        if (fs.realpathSync(file) === file && fs.statSync(file).isFile()) return file;
    } catch { /* Missing, cyclic or inaccessible path. */ }
}

export function readSdkBytes(root, name, maximum = 4 * 1024 * 1024) {
    const file = sdkFile(root, name);
    if (!file) return;
    const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    try {
        const stat = fs.fstatSync(fd);
        if (!stat.isFile() || stat.size > maximum) return;
        const bytes = Buffer.alloc(stat.size);
        if (fs.readSync(fd, bytes) === stat.size && fs.fstatSync(fd).size === stat.size) return bytes;
    } finally { fs.closeSync(fd); }
}

export function sdkManifest(root) {
    const file = readSdkBytes(root, 'package.json', 1024 * 1024);
    if (!file) throw new Error('Cannot verify the installed SDK manifest.');
    return JSON.parse(file.toString('utf8'));
}

export function sdkDeclarations(root) {
    const files = [];
    function visit(directory) {
        for (const entry of fs.readdirSync(directory, {withFileTypes:true})) {
            const file = path.join(directory, entry.name);
            if (entry.isDirectory()) visit(file);
            else if (entry.isFile() && file.endsWith('.d.ts')) files.push(file);
        }
    }
    const directory = path.join(root, 'dist', '@types');
    if (fs.existsSync(directory) && fs.realpathSync(directory) === directory && fs.statSync(directory).isDirectory())
        visit(directory);
    return files.sort();
}

export function hostSdkRoot(modules, resolve) {
    const root = fs.realpathSync(path.join(modules, '@anikitenko/fdo-sdk'));
    const manifest = sdkManifest(root);
    const main = sdkFile(root, manifest.main);
    // Check the fresh manifest before loading the backend, even if Node
    // already cached an earlier resolution. Never execute a redirected UI.
    if (!main || manifest.name !== '@anikitenko/fdo-sdk' ||
        sdkTargets(manifest.exports?.['.']).require !== './' + manifest.main ||
        resolve.resolve('@anikitenko/fdo-sdk') !== main)
        throw new Error('Cannot verify the installed SDK backend entrypoint.');
    return root;
}
