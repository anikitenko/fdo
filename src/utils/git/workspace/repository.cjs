const fs = require('node:fs/promises');
const path = require('node:path');
const { git, WorkspaceError } = require('./process.cjs');

function reject(message) {
    throw new WorkspaceError('UNSAFE_WORKSPACE', message);
}
function inside(base, candidate) {
    const rel = path.relative(base, candidate);
    return rel === '' || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep));
}
async function stat(file) {
    try {
        return await fs.lstat(file);
    } catch (e) {
        if (e.code !== 'ENOENT') throw e;
    }
}
async function exact(file) {
    if ((await fs.realpath(file)) !== file) reject('Symbolic links in workspace paths are unsupported.');
    return file;
}
async function pointer(file) {
    const info = await stat(file);
    if (!info?.isFile() || info.size > 8192) reject('Invalid Git worktree metadata.');
    return (await fs.readFile(file, 'utf8')).trimEnd();
}
async function discover(source) {
    await exact(source);
    if (!(await stat(source))?.isDirectory()) reject('Select a source directory.');
    for (let root = source; ; root = path.dirname(root)) {
        const marker = path.join(root, '.git');
        const info = await stat(marker);
        if (info) {
            if (info.isDirectory()) return { root, gitDir: marker, common: marker };
            const match = /^gitdir: (.+)$/.exec(await pointer(marker));
            if (!match) reject('Invalid Git directory pointer.');
            const gitDir = await exact(path.resolve(root, match[1]));
            const common = await exact(path.resolve(gitDir, await pointer(path.join(gitDir, 'commondir'))));
            if (
                path.dirname(gitDir) !== path.join(common, 'worktrees') ||
                path.resolve(gitDir, await pointer(path.join(gitDir, 'gitdir'))) !== marker
            )
                reject('The Git worktree registration does not match the selected project.');
            return { root, gitDir, common };
        }
        if (path.dirname(root) === root) return null;
    }
}

// Only passive repository settings are accepted. Unknown settings require external Git.
const passive =
    /^(core\.(repositoryformatversion|filemode|bare|logallrefupdates|ignorecase|precomposeunicode|autocrlf|symlinks)|user\.(name|email)|remote\.[\w./-]+\.(url|fetch)|branch\.[\w./-]+\.(remote|merge|vscode-merge-base)|extensions\.objectformat)$/i;
async function inspectConfig(repo, options) {
    for (const target of [
        path.join(repo.gitDir, 'HEAD'),
        path.join(repo.common, 'objects'),
        path.join(repo.common, 'refs'),
    ])
        await exact(target);
    for (const name of ['alternates', 'http-alternates']) {
        if (await stat(path.join(repo.common, 'objects', 'info', name)))
            reject('Alternate object stores require external Git.');
    }
    const file = await exact(path.join(repo.common, 'config'));
    const entries = await git(
        repo.root,
        ['config', '--file', file, '--no-includes', '--null', '--list'],
        options,
    );
    const config = new Map();
    for (const entry of entries.split('\0').filter(Boolean)) {
        const separator = entry.indexOf('\n');
        if (separator < 0) reject('Unsupported Git configuration.');
        const key = entry.slice(0, separator);
        if (!config.has(key)) config.set(key, []);
        config.get(key).push(entry.slice(separator + 1));
    }
    if (
        [...config.keys()].some((key) => !passive.test(key)) ||
        config.get('core.bare')?.includes('true') ||
        ((await stat(path.join(repo.gitDir, 'commondir'))) && repo.common === repo.gitDir)
    )
        reject('This repository uses configuration that requires external Git.');
    return config;
}

function filePath(name) {
    if (
        typeof name !== 'string' ||
        name.length > 2048 ||
        /[\\:\x00-\x1f]/.test(name) ||
        name
            .split('/')
            .some(
                (p) =>
                    !p ||
                    p === '.' ||
                    p === '..' ||
                    /^(?:\.git|git~[0-9]+|con|prn|aux|nul|com[1-9]|lpt[1-9])(?:$|\.)/i.test(p) ||
                    /[. ]$/.test(p),
            )
    )
        reject('Select a valid workspace file.');
    return name;
}
function httpsUrl(value) {
    if (
        typeof value !== 'string' ||
        !value.startsWith('https://') ||
        /[\\\s\x00-\x1f]/.test(value) ||
        value.length > 4096
    )
        reject('Enter an HTTPS repository URL.');
    let u;
    try {
        u = new URL(value);
    } catch {
        reject('Enter an HTTPS repository URL.');
    }
    if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash)
        reject('Use a credential-free HTTPS repository URL.');
    return u.href;
}
module.exports = { discover, inside, inspectConfig, filePath, httpsUrl, reject, stat, exact };
