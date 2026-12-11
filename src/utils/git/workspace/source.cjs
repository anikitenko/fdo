const fs = require('node:fs/promises');
const { watch } = require('node:fs');
const path = require('node:path');
const { filePath, exact, stat, reject } = require('./repository.cjs');
const { readText } = require('./service.cjs');

const { editable, ignored } = require('./editable.cjs');

async function snapshot(root, signal = undefined) {
    const files = [],
        dirs = [];
    let size = 0,
        visited = 0;
    async function visit(dir) {
        await exact(dir);
        if (await stat(path.join(dir, 'fdo.signature'))) return;
        dirs.push(dir);
        if (dirs.length > 256) reject('Choose a smaller plugin source folder.');
        const entries = await fs.opendir(dir);
        for await (const entry of entries) {
            signal?.throwIfAborted();
            if (++visited > 20000) reject('Choose a smaller plugin source folder.');
            if (entry.name.startsWith('.') || ignored.has(entry.name)) continue;
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                if (!(await stat(path.join(full, '.git')))) await visit(full);
            } else if (entry.isFile()) {
                const name = path.relative(root, full).split(path.sep).join('/');
                if (!editable(name)) continue;
                const content = await readText(root, name);
                if (content === null) continue;
                size += Buffer.byteLength(content);
                if (files.length >= 1000 || size > 8 * 1024 * 1024)
                    reject('Choose a smaller plugin source folder.');
                files.push({ name, content });
            }
        }
    }
    await visit(root);
    return { files, dirs };
}

async function save(root, { name, expected, content }) {
    filePath(name);
    if (
        !editable(name) ||
        (content !== null && (typeof content !== 'string' || Buffer.byteLength(content) > 512 * 1024)) ||
        (content === null && expected === null) ||
        !(expected === null || typeof expected === 'string')
    )
        reject('Invalid source edit.');
    const dest = path.join(root, name);
    let parent = await exact(root);
    if (await stat(path.join(root, 'fdo.signature'))) reject('Signed plugin artifacts are read-only.');
    for (const part of name.split('/').slice(0, -1)) {
        parent = path.join(parent, part);
        if (!(await stat(parent))) await fs.mkdir(parent);
        await exact(parent);
        if ((await stat(path.join(parent, 'fdo.signature'))) || (await stat(path.join(parent, '.git'))))
            reject('Select a file in the attached unsigned project.');
    }
    if ((await readText(root, name)) !== expected)
        reject('The disk file changed. Refresh and review both versions.');
    const info = await stat(dest);
    const scratch = await fs.mkdtemp(path.join(parent, '.fdo-edit-'));
    const replacement = path.join(scratch, 'replacement');
    const original = path.join(scratch, 'original');
    let recover = false;
    try {
        if (content !== null)
            await fs.writeFile(replacement, content, { flag: 'wx', mode: info?.mode ?? 0o644 });
        if (expected !== null) {
            await fs.rename(dest, original);
            recover = true;
            if ((await readText(scratch, 'original')) !== expected)
                reject('The disk file changed during save.');
        }
        // Install exclusively so a version created by another writer is preserved.
        if (content !== null) await fs.link(replacement, dest);
        recover = false;
    } catch (error) {
        if (recover) {
            try {
                await fs.link(original, dest);
                recover = false;
            } catch {
                reject(
                    'Concurrent disk edit. Recover the previous version from ' +
                        path.basename(scratch) +
                        '/original beside the file.',
                );
            }
        }
        throw error;
    } finally {
        if (!recover) await fs.rm(scratch, { recursive: true, force: true });
    }
}

function watchWorkspace(notify) {
    const watchers = new Map(),
        changed = new Set();
    let timer;
    function schedule(event) {
        if (changed.size < 32) changed.add(event);
        else changed.add('source');
        if (timer) return;
        timer = setTimeout(() => {
            timer = undefined;
            notify([...changed]);
            changed.clear();
        }, 180);
    }
    return {
        update(dirs, repo) {
            const targets = new Map(dirs.map((dir) => [dir, 'source']));
            if (repo) {
                for (const dir of [repo.gitDir, repo.common, path.join(repo.common, 'refs')])
                    targets.set(dir, 'git');
            }
            for (const [dir, watcher] of watchers)
                if (!targets.has(dir)) {
                    watcher.close();
                    watchers.delete(dir);
                }
            for (const [dir, type] of targets) {
                if (watchers.has(dir)) continue;
                try {
                    const w = watch(
                        dir,
                        { recursive: (repo && dir === path.join(repo.common, 'refs')) || false },
                        (event, filename) => {
                            const name = String(filename || '');
                            if (
                                type === 'git' &&
                                (name.endsWith('.lock') || ['objects', 'logs'].includes(name))
                            )
                                return;
                            if (type === 'source' && (name.startsWith('.fdo-edit-') || ignored.has(name)))
                                return;
                            if (type === 'source' && event === 'change' && name) {
                                const relative = path
                                    .relative(dirs[0], path.join(dir, name))
                                    .split(path.sep)
                                    .join('/');
                                if (editable(relative)) schedule('file:' + relative);
                            } else schedule(type);
                        },
                    );
                    w.on('error', () => {
                        w.close();
                        watchers.delete(dir);
                        schedule('reconnect');
                    });
                    watchers.set(dir, w);
                } catch (e) {
                    if (e.code !== 'ENOENT') throw e;
                }
            }
        },
        close() {
            clearTimeout(timer);
            for (const w of watchers.values()) w.close();
            watchers.clear();
        },
    };
}
module.exports = { snapshot, save, watchWorkspace, editable };
