const fs = require('node:fs/promises');
const path = require('node:path');
const { constants } = require('node:fs');
const { git, WorkspaceError } = require('./process.cjs');
const {
    discover,
    inside,
    inspectConfig,
    filePath,
    httpsUrl,
    reject,
    stat,
    exact,
} = require('./repository.cjs');

function parseStatus(output) {
    const status = { branch: null, oid: null, upstream: null, ahead: 0, behind: 0, trackingCountsKnown: false, files: [] };
    const records = output.split('\0');
    for (let i = 0; i < records.length; i++) {
        const record = records[i];
        if (!record) continue;
        if (status.files.length >= 2500)
            throw new WorkspaceError(
                'LIMIT',
                'More than 2500 changed paths. Review this repository in your external Git client.',
            );
        if (record.startsWith('# branch.')) {
            const [, key, value] = /^# branch\.(\w+) (.*)$/.exec(record);
            if (key === 'head' && value !== '(detached)') status.branch = value;
            if (key === 'oid' && value !== '(initial)') status.oid = value;
            if (key === 'upstream') status.upstream = value;
            if (key === 'ab' && /^\+\d+ -\d+$/.test(value)) {
                [status.ahead, status.behind] = value.split(' ').map((n) => Math.abs(Number(n)));
                status.trackingCountsKnown = true;
            }
            continue;
        }
        if (record.startsWith('? ')) {
            status.files.push({ name: record.slice(2), index: '.', worktree: '?', conflict: false });
            continue;
        }
        const fields = record.split(' ');
        const kind = fields[0];
        const offset = { 1: 8, 2: 9, u: 10 }[kind];
        if (!offset) continue;
        status.files.push({
            name: fields.slice(offset).join(' '),
            index: fields[1][0],
            worktree: fields[1][1],
            conflict: kind === 'u',
            original: kind === '2' ? records[++i] : undefined,
        });
    }
    return status;
}

async function readText(root, name) {
    const target = path.join(root, filePath(name));
    const info = await stat(target);
    if (!info) return null;
    await exact(target);
    if (!info.isFile() || info.size > 512 * 1024)
        reject('Only regular text files under 512 KiB can be opened.');
    const handle = await fs.open(
        target,
        constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0),
    );
    try {
        const current = await handle.stat();
        if (current.nlink !== 1) reject('Use an independent copy of each source file. Hard links are unsupported.');
        if (
            !current.isFile() ||
            current.dev !== info.dev ||
            current.ino !== info.ino ||
            current.size > 512 * 1024
        )
            reject('The source file changed while opening. Refresh and try again.');
        await exact(target);
        const buffer = Buffer.alloc(current.size + 1);
        let offset = 0;
        while (offset < buffer.length) {
            const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, null);
            if (!bytesRead) break;
            offset += bytesRead;
        }
        const after = await handle.stat();
        if (offset !== current.size || after.mtimeMs !== current.mtimeMs)
            reject('File changed while reading. Refresh and retry.');
        const data = buffer.subarray(0, offset);
        if (data.includes(0)) reject('Binary files must be reviewed externally.');
        return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data);
    } finally {
        await handle.close();
    }
}

async function checkUnsignedPaths(root, names) {
    const checked = new Set();
    for (const name of names) {
        if (!name) continue;
        let dir = path.dirname(path.join(root, filePath(name)));
        while (!checked.has(dir)) {
            if (await stat(path.join(dir, 'fdo.signature')))
                reject('Git would modify a signed artifact. Use a source checkout.');
            checked.add(dir);
            if (dir === root) break;
            dir = path.dirname(dir);
        }
    }
}

function pullRequestsUrl(config) {
    const urls = config.get('remote.origin.url');
    if (urls?.length !== 1) return null;
    const match = /^https:\/\/(github\.com|gitlab\.com|bitbucket\.org)\/([\w.-]+(?:\/[\w.-]+)+?)\/?$/i.exec(
        urls[0],
    );
    if (!match || match[2].split('/').some((part) => part === '.' || part === '..')) return null;
    const host = match[1].toLowerCase();
    const endpoint = {
        'github.com': 'pulls',
        'gitlab.com': '-/merge_requests',
        'bitbucket.org': 'pull-requests',
    }[host];
    return 'https://' + host + '/' + match[2].replace(/\.git$/i, '') + '/' + endpoint;
}

/** @param {string} source Canonical, user-selected plugin source directory.
 * @param {string|null} approvedRoot Repository root authorized by the host dialog.
 * @param {import('./types').GitRequest} request
 * @param {{signal?: AbortSignal}} options */
async function workspaceGit(source, approvedRoot, request, options = {}) {
    const transport = process.platform === 'darwin' ? ['-c', 'credential.helper=osxkeychain'] : [];
    const repo = await discover(source);
    if (repo && repo.root !== approvedRoot) reject('Repository root changed. Reconnect the source folder.');
    if (!repo) {
        if (request.action === 'status') return { repository: false, files: [] };
        if (request.action === 'init') return git(source, ['init', '--template=', '.'], options);
        if (request.action === 'clone') {
            if ((await fs.readdir(source)).length) reject('Select an empty folder for cloning.');
            return git(
                source,
                [
                    ...transport,
                    'clone',
                    '--no-recurse-submodules',
                    '--template=',
                    '--',
                    httpsUrl(request.url),
                    '.',
                ],
                options,
            );
        }
        throw new WorkspaceError('NO_REPOSITORY', 'Initialize or connect a Git repository first.');
    }
    const config = await inspectConfig(repo, options);
    if (request.action === 'pullRequests') return pullRequestsUrl(config);
    const run = (args) => git(repo.root, args, options);
    if (request.action === 'branches')
        return (await run(['for-each-ref', '--format=%(refname:short)', 'refs/heads']))
            .trimEnd()
            .split('\n')
            .filter(Boolean);
    const getStatus = async () =>
        parseStatus(
            await run(['status', '--porcelain=v2', '--branch', '-z', '-uall', '--ignore-submodules=all']),
        );
    if (request.action === 'history') {
        if (!(await run(['rev-parse', '--revs-only', 'HEAD'])).trim()) return [];
        return (await run(['log', '-25', '--no-show-signature', '--format=%h %s'])).trimEnd().split('\n');
    }
    const status = await getStatus();
    const prefix = path.relative(repo.root, source).split(path.sep).join('/');
    if (request.action === 'status')
        return {
            repository: true,
            rootName: path.basename(repo.root),
            prefix,
            pullRequests: !!pullRequestsUrl(config),
            ...status,
        };
    if (request.action === 'context') {
        const scoped = status.files.filter((f) => inside(source, path.join(repo.root, f.name)));
        const staged = scoped
            .filter(
                (f) =>
                    f.index !== '.' &&
                    !f.conflict &&
                    !f.name.split('/').some((p) => p.startsWith('.')) &&
                    /\.(?:[cm]?[jt]sx?|css|md|html?)$/i.test(f.name),
            )
            .slice(0, 20);
        const patch = staged.length
            ? await run([
                  'diff',
                  '--cached',
                  '--no-ext-diff',
                  '--no-textconv',
                  '--no-color',
                  '--',
                  ...staged.map((f) => filePath(f.name)),
              ])
            : '';
        return {
            branch: status.branch,
            upstream: status.upstream,
            ahead: status.ahead,
            behind: status.behind,
            changes: scoped.slice(0, 100).map(({ name, index, worktree }) => ({ name, index, worktree })),
            history: status.oid
                ? (await run(['log', '-5', '--format=%h %s', '--', prefix || '.'])).slice(0, 1200)
                : '',
            stagedDiff: patch.slice(0, 12000),
        };
    }
    if (request.action === 'lines') {
        const name = filePath(request.name);
        const file = status.files.find((f) => f.name === name);
        if (!file) return [];
        if (file.worktree === '?' || file.index === 'A')
            return [
                {
                    line: 1,
                    count: ((await readText(repo.root, name)) || '').split('\n').length,
                    kind: 'added',
                },
            ];
        const patch = await run([
            'diff',
            '--no-ext-diff',
            '--no-textconv',
            '--no-color',
            '-U0',
            ...(status.oid ? ['HEAD'] : []),
            '--',
            name,
        ]);
        return [...patch.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)].map((m) => ({
            line: Math.max(1, Number(m[3])),
            count: Math.max(1, Number(m[4] ?? 1)),
            kind: m[4] === '0' ? 'deleted' : m[2] === '0' ? 'added' : 'modified',
        }));
    }
    if (
        request.action === 'stage' ||
        request.action === 'unstage' ||
        request.action === 'discard' ||
        request.action === 'diff'
    ) {
        if (!Array.isArray(request.files) || !request.files.length || request.files.length > 256)
            reject('Select 1 to 256 files.');
        const selected = request.files.map((name) => {
            filePath(name);
            const entry = status.files.find((f) => f.name === name);
            if (!entry || entry.conflict) reject('Refresh the file list or resolve conflicts externally.');
            return entry;
        });
        const names = selected.flatMap((f) =>
            f.original && request.action === 'unstage' ? [f.name, filePath(f.original)] : [f.name],
        );
        if (request.action === 'stage') return run(['add', '--', ...names]);
        if (request.action === 'unstage')
            return run(
                status.oid
                    ? ['restore', '--staged', '--', ...names]
                    : ['rm', '--cached', '--force', '--', ...names],
            );
        if (request.action === 'discard') {
            if (!request.confirmed || selected.some((f) => !['M', 'D'].includes(f.worktree)))
                reject('Only confirmed tracked changes can be discarded.');
            await checkUnsignedPaths(repo.root, names);
            return run(['restore', '--worktree', '--', ...names]);
        }
        const file = selected[0];
        const blob = async (spec) => {
            const value = await run(['show', spec]);
            if (value.includes('\0')) reject('Open binary changes externally.');
            return value;
        };
        if (request.action === 'diff' && request.staged)
            return {
                before:
                    status.oid && !['A', '?'].includes(file.index)
                        ? await blob('HEAD:' + (file.original || file.name))
                        : '',
                after: file.index === 'D' ? '' : await blob(':' + file.name),
            };
        return {
            before: ['?', 'A'].includes(file.worktree) ? '' : await blob(':' + file.name),
            after: (await readText(repo.root, file.name)) ?? '',
        };
    }
    const inProgress = [
        'MERGE_HEAD',
        'CHERRY_PICK_HEAD',
        'REVERT_HEAD',
        'rebase-merge',
        'rebase-apply',
        'sequencer',
    ];
    for (const marker of inProgress) {
        if (await stat(path.join(repo.gitDir, marker)))
            throw new WorkspaceError('CONFLICT', 'Finish the operation in your external Git client.');
    }
    if (status.files.some((f) => f.conflict))
        throw new WorkspaceError('CONFLICT', 'Resolve conflicted files in your IDE.');
    if (request.action === 'branch' || request.action === 'switch') {
        if (typeof request.branch !== 'string' || !/^[\w][\w./-]{0,199}$/.test(request.branch))
            reject('Enter a valid branch name.');
        await run(['check-ref-format', '--branch', request.branch]);
        if (request.action === 'switch') {
            const changed = await run([
                'diff',
                '--name-only',
                '--no-renames',
                '-z',
                'refs/heads/' + request.branch,
                '--',
            ]);
            await checkUnsignedPaths(repo.root, changed.split('\0'));
        }
        return run(
            request.action === 'branch'
                ? ['switch', '--no-overwrite-ignore', '-c', request.branch]
                : ['switch', '--no-overwrite-ignore', '--no-guess', request.branch],
        );
    }
    if (request.action === 'commit') {
        if (
            typeof request.message !== 'string' ||
            !request.message.trim() ||
            request.message.length > 8192 ||
            request.message.includes('\0')
        )
            reject('Enter a commit message under 8192 characters.');
        const args = [];
        for (const key of ['user.name', 'user.email']) {
            if (config.has(key)) continue;
            const value = await git(repo.root, ['config', '--global', '--no-includes', '--get', key], {
                ...options,
                identity: true,
            }).catch(() => '');
            if (!value.trim()) reject('Configure your Git user.name and user.email before committing.');
            args.push('-c', key + '=' + value.trim());
        }
        return run([...args, 'commit', '--no-gpg-sign', '-m', request.message]);
    }
    if (['fetch', 'pull', 'push'].includes(request.action)) {
        const remote = config.get('branch.' + status.branch + '.remote')?.[0] || 'origin';
        if (!/^[\w][\w.-]*$/.test(remote)) reject('Configure a named HTTPS remote.');
        const urls = config.get('remote.' + remote + '.url');
        if (urls?.length !== 1) reject('Configure a single HTTPS remote URL.');
        httpsUrl(urls[0]);
        const fetchSpec = config.get('remote.' + remote + '.fetch') || [];
        if (fetchSpec.some((s) => s !== '+refs/heads/*:refs/remotes/' + remote + '/*'))
            reject('Custom fetch mappings require external Git.');
        const upstream = config.get('branch.' + status.branch + '.merge')?.[0];
        if (request.action !== 'fetch' && (!status.branch || !upstream?.startsWith('refs/heads/')))
            reject('Set a branch upstream in your external IDE.');
        if (request.action === 'fetch')
            return run([...transport, 'fetch', '--no-tags', '--no-recurse-submodules', remote]);
        if (request.action === 'pull') {
            await run([...transport, 'fetch', '--no-recurse-submodules', '--no-tags', remote, upstream]);
            if ((await run(['symbolic-ref', '--short', 'HEAD'])).trimEnd() !== status.branch)
                reject('Current branch changed during fetch. Refresh before pulling.');
            const changed = await run([
                'diff',
                '--name-only',
                '--no-renames',
                '-z',
                'HEAD',
                'FETCH_HEAD',
                '--',
            ]);
            await checkUnsignedPaths(repo.root, changed.split('\0'));
            return run(['merge', '--ff-only', '--no-overwrite-ignore', '--no-autostash', 'FETCH_HEAD']);
        }
        return run([...transport, 'push', '--no-recurse-submodules', remote, 'HEAD:' + upstream]);
    }
    reject('Unknown workspace action.');
}

module.exports = { workspaceGit, parseStatus, readText };
