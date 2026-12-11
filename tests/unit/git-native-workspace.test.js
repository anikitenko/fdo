/** @jest-environment node */
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { workspaceGit } = require('../../src/utils/git/workspace/service.cjs');
const { discover } = require('../../src/utils/git/workspace/repository.cjs');
const { git } = require('../../src/utils/git/workspace/process.cjs');
const { snapshot, save, watchWorkspace } = require('../../src/utils/git/workspace/source.cjs');

let tmp, root;
const request = (action, fields) => workspaceGit(root, root, { action, ...fields });
const external = (args) =>
    execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgSign=false', ...args], {
        cwd: root,
        encoding: 'utf8',
    });
beforeEach(async () => {
    tmp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'fdo-workspace-')));
    root = path.join(tmp, 'source');
    await fs.mkdir(root);
});
afterEach(async () => fs.rm(tmp, { recursive: true, force: true }));
async function init() {
    await request('init');
    external(['config', 'user.name', 'Workspace Test']);
    external(['config', 'user.email', 'test@example.invalid']);
}
async function commit() {
    await fs.writeFile(path.join(root, 'file.ts'), 'one\n');
    await request('stage', { files: ['file.ts'] });
    await request('commit', { message: 'Initial source' });
}
test('discovery leaves ordinary folders alone and initial operations preserve the index', async () => {
    expect(await request('status')).toEqual({ repository: false, files: [] });
    expect(await discover(root)).toBeNull();
    await init();
    await fs.writeFile(path.join(root, 'a b.md'), 'working');
    await request('stage', { files: ['a b.md'] });
    expect(await request('diff', { files: ['a b.md'], staged: true })).toEqual({
        before: '',
        after: 'working',
    });
    await request('unstage', { files: ['a b.md'] });
    expect((await request('status')).files[0].worktree).toBe('?');
});
test('staged and unstaged changes, history, scoped assistant context and discard', async () => {
    await init();
    await commit();
    await fs.writeFile(path.join(root, 'file.ts'), 'two\n');
    await request('stage', { files: ['file.ts'] });
    await fs.writeFile(path.join(root, 'file.ts'), 'three\n');
    expect(await request('diff', { files: ['file.ts'], staged: true })).toEqual({
        before: 'one\n',
        after: 'two\n',
    });
    expect(await request('diff', { files: ['file.ts'] })).toEqual({ before: 'two\n', after: 'three\n' });
    expect((await request('context')).stagedDiff).toContain('+two');
    expect((await request('context')).stagedDiff).not.toContain('three');
    await expect(request('discard', { files: ['file.ts'] })).rejects.toThrow();
    await request('discard', { files: ['file.ts'], confirmed: true });
    expect(await fs.readFile(path.join(root, 'file.ts'), 'utf8')).toBe('two\n');
    expect((await request('history'))[0]).toContain('Initial source');
});
test('branches, nested plugin roots, external worktrees and detached HEAD', async () => {
    await init();
    await commit();
    const initial = (await request('status')).branch;
    await request('branch', { branch: 'topic' });
    expect(await request('branches')).toContain('topic');
    await request('switch', { branch: initial });
    const other = path.join(tmp, 'worktree');
    external(['worktree', 'add', other, 'topic']);
    const sub = path.join(other, 'plugins', 'sample');
    await fs.mkdir(sub, { recursive: true });
    expect(await workspaceGit(sub, other, { action: 'status' })).toMatchObject({
        prefix: 'plugins/sample',
        branch: 'topic',
        upstream: null,
    });
    await expect(workspaceGit(sub, sub, { action: 'status' })).rejects.toThrow('root changed');
    external(['switch', '--detach']);
    expect(await request('status')).toMatchObject({ branch: null, upstream: null });
});
test('conflicting branch switch preserves changes', async () => {
    await init();
    await commit();
    const initial = (await request('status')).branch;
    await request('branch', { branch: 'topic' });
    await fs.writeFile(path.join(root, 'file.ts'), 'topic');
    await request('stage', { files: ['file.ts'] });
    await request('commit', { message: 'Topic' });
    await request('switch', { branch: initial });
    await fs.writeFile(path.join(root, 'file.ts'), 'mine');
    await expect(request('switch', { branch: 'topic' })).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(await fs.readFile(path.join(root, 'file.ts'), 'utf8')).toBe('mine');
});
test('rejects unsafe config, paths, transport and missing executables', async () => {
    await expect(request('clone', { url: 'file:///tmp/example' })).rejects.toThrow('HTTPS');
    await init();
    await expect(request('stage', { files: ['../outside'] })).rejects.toThrow();
    external(['config', 'credential.helper', 'custom']);
    await expect(request('status')).rejects.toMatchObject({ code: 'UNSAFE_WORKSPACE' });
    await expect(git(root, ['status'], { command: path.join(tmp, 'missing') })).rejects.toMatchObject({
        code: 'NO_GIT',
    });
    await expect(git(root, ['status'], { signal: AbortSignal.abort() })).rejects.toMatchObject({
        code: 'CANCELLED',
    });
    await expect(
        git(root, ['-e', 'setTimeout(()=>{},5000)'], { command: process.execPath, timeout: 1 }),
    ).rejects.toMatchObject({ code: 'TIMEOUT' });
});
test('external writes notify and stale saves preserve disk data', async () => {
    const changed = new Promise((resolve, reject) => {
        const watch = watchWorkspace((kinds) => {
            watch.close();
            resolve(kinds);
        });
        watch.update([root], null);
        fs.writeFile(path.join(root, 'demo.ts'), 'external').catch(reject);
    });
    expect(await changed).toContain('source');
    expect((await snapshot(root)).files).toEqual([{ name: 'demo.ts', content: 'external' }]);
    await expect(save(root, { name: 'demo.ts', expected: 'old', content: 'local' })).rejects.toThrow(
        'changed',
    );
    await save(root, { name: 'demo.ts', expected: 'external', content: 'local' });
    await fs.symlink(tmp, path.join(root, 'escape'));
    await expect(
        save(root, { name: 'escape/demo.ts', expected: null, content: 'outside' }),
    ).rejects.toThrow();
    expect(await fs.readFile(path.join(root, 'demo.ts'), 'utf8')).toBe('local');
});

test('workspace snapshot refuses a file with multiple hard links', async () => {
    const shared = path.join(tmp, 'shared.ts');
    await fs.writeFile(shared, 'shared fixture');
    await fs.link(shared, path.join(root, 'alias.ts'));
    await expect(snapshot(root)).rejects.toMatchObject({ code: 'UNSAFE_WORKSPACE' });
});

test('rejects a signed workspace before creating parent directories', async () => {
    await fs.writeFile(path.join(root, 'fdo.signature'), 'signed');
    await expect(save(root, { name: 'new/demo.ts', expected: null, content: 'draft' })).rejects.toThrow(
        'Signed plugin artifacts are read-only.',
    );
    await expect(fs.stat(path.join(root, 'new'))).rejects.toMatchObject({ code: 'ENOENT' });
});

test('prevents writes inside a signed subtree, preserves permissions and creates nested source paths', async () => {
    await save(root, { name: 'src/demo.ts', expected: null, content: 'original' });
    const target = path.join(root, 'src', 'demo.ts');
    await fs.chmod(target, 0o600);
    await save(root, { name: 'src/demo.ts', expected: 'original', content: 'modified' });
    expect((await fs.stat(target)).mode & 0o777).toBe(0o600);
    await fs.writeFile(path.join(root, 'src', 'fdo.signature'), 'signed');
    await expect(
        save(root, { name: 'src/demo.ts', expected: 'modified', content: 'replacement' }),
    ).rejects.toThrow();
    expect(await fs.readFile(target, 'utf8')).toBe('modified');
});
test('reports both sides of staged renames, decorates changed lines and leaves active merges intact', async () => {
    await init();
    await commit();
    external(['mv', 'file.ts', 'renamed.ts']);
    expect((await request('status')).files[0]).toMatchObject({
        name: 'renamed.ts',
        original: 'file.ts',
        index: 'R',
    });
    expect(await request('diff', { staged: true, files: ['renamed.ts'] })).toEqual({
        before: 'one\n',
        after: 'one\n',
    });
    await request('unstage', { files: ['renamed.ts'] });
    external(['restore', 'file.ts']);
    await fs.writeFile(path.join(root, 'file.ts'), 'one\ntwo\n');
    expect(await request('lines', { name: 'file.ts' })).toContainEqual({ line: 2, count: 1, kind: 'added' });
    await fs.writeFile(path.join(root, '.git', 'MERGE_HEAD'), external(['rev-parse', 'HEAD']));
    await expect(request('commit', { message: 'Do not finish a merge' })).rejects.toMatchObject({
        code: 'CONFLICT',
    });
});

// The fixture redirects one HTTPS URL to a private bare repository. The production
// service still validates its remote and constructs the clone/fetch/pull/push arguments.
(process.platform === 'win32' ? test.skip : test)(
    'clone, fetch, pull, push and divergence using a local bare remote',
    async () => {
        await init();
        await commit();
        const remote = path.join(tmp, 'remote.git'),
            copy = path.join(tmp, 'copy');
        external(['clone', '--bare', '.', remote]);
        await fs.mkdir(copy);
        const wrapper = path.join(tmp, 'fixture-git');
        const remoteUrl = 'https://example.invalid/plugin.git';
        const gitPath = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
        const quote = (value) => "'" + value.replace(/'/g, "'\\''") + "'";
        await fs.writeFile(
            wrapper,
            '#!/bin/sh\nexport GIT_ALLOW_PROTOCOL=file\nexec ' +
                quote(gitPath) +
                ' -c ' +
                quote('url.file://' + remote + '.insteadOf=' + remoteUrl) +
                ' "$@"\n',
            { mode: 0o700 },
        );
        const cloned = (action, fields) =>
            workspaceGit(copy, copy, { action, ...fields }, { command: wrapper });
        await cloned('clone', { url: remoteUrl });
        expect((await cloned('status')).upstream).toContain('origin/');
        await fs.writeFile(path.join(root, 'file.ts'), 'upstream\n');
        external(['commit', '-am', 'Advance upstream']);
        external(['push', remote, 'HEAD']);
        await cloned('fetch');
        expect((await cloned('status')).behind).toBe(1);
        await cloned('pull');
        expect(await fs.readFile(path.join(copy, 'file.ts'), 'utf8')).toBe('upstream\n');
        external(['-C', copy, 'config', 'user.name', 'Workspace Test']);
        external(['-C', copy, 'config', 'user.email', 'test@example.invalid']);
        await fs.writeFile(path.join(copy, 'file.ts'), 'from copy\n');
        await cloned('stage', { files: ['file.ts'] });
        await cloned('commit', { message: 'Advance copy' });
        expect((await cloned('status')).ahead).toBe(1);
        await cloned('push');
        expect((await cloned('status')).ahead).toBe(0);
        await fs.writeFile(path.join(root, 'file.ts'), 'diverged\n');
        external(['commit', '-am', 'Diverged']);
        external(['remote', 'add', 'origin', remoteUrl]);
        const branch = (await request('status')).branch;
        external(['config', 'branch.' + branch + '.remote', 'origin']);
        external(['config', 'branch.' + branch + '.merge', 'refs/heads/' + branch]);
        await expect(
            workspaceGit(root, root, { action: 'pull' }, { command: wrapper }),
        ).rejects.toMatchObject({ code: 'CONFLICT' });
        expect(await fs.readFile(path.join(root, 'file.ts'), 'utf8')).toBe('diverged\n');
    },
    20000,
);

test('rejects alternate object stores and non-directories, preserves unstaged changes on an unborn branch', async () => {
    await init();
    const file = path.join(root, 'demo.ts');
    await fs.writeFile(file, 'index');
    await request('stage', { files: ['demo.ts'] });
    await fs.writeFile(file, 'working');
    await request('unstage', { files: ['demo.ts'] });
    expect(await fs.readFile(file, 'utf8')).toBe('working');
    await expect(discover(file)).rejects.toThrow('directory');
    await fs.writeFile(path.join(root, '.git', 'objects', 'info', 'alternates'), tmp);
    await expect(request('status')).rejects.toThrow('Alternate object');
});

test('unmerged index entries are reported and cannot be staged or discarded by the workspace service', async () => {
    await init();
    await commit();
    const initial = (await request('status')).branch;
    await request('branch', { branch: 'conflicting' });
    await fs.writeFile(path.join(root, 'file.ts'), 'side\n');
    external(['commit', '-am', 'Side']);
    await request('switch', { branch: initial });
    await fs.writeFile(path.join(root, 'file.ts'), 'main\n');
    external(['commit', '-am', 'Main']);
    expect(() => external(['merge', 'conflicting'])).toThrow();
    expect((await request('status')).files).toContainEqual(
        expect.objectContaining({ name: 'file.ts', conflict: true }),
    );
    const before = await fs.readFile(path.join(root, 'file.ts'), 'utf8');
    for (const action of ['discard', 'stage'])
        await expect(request(action, { files: ['file.ts'], confirmed: true })).rejects.toThrow();
    expect(await fs.readFile(path.join(root, 'file.ts'), 'utf8')).toBe(before);
});

test('review links use the public HTTPS origin and exclude credentials and lookalike hosts', async () => {
    await init();
    external(['remote', 'add', 'origin', 'https://gitlab.com/group/plugins/editor.git']);
    expect(await request('pullRequests')).toBe('https://gitlab.com/group/plugins/editor/-/merge_requests');
    for (const url of [
        'https://example.com/group/editor',
        'https://user@github.com/org/editor',
        'https://github.com.example.org/org/editor',
    ]) {
        external(['remote', 'set-url', 'origin', url]);
        expect(await request('pullRequests')).toBeNull();
        expect((await request('status')).pullRequests).toBe(false);
    }
});

test('distinguishes unavailable upstream distances from a measured zero', () => {
    const { parseStatus } = require('../../src/utils/git/workspace/service.cjs');
    const upstream = '# branch.upstream origin/main\0';
    expect(parseStatus(upstream).trackingCountsKnown).toBe(false);
    expect(parseStatus(upstream + '# branch.ab +0 -0\0')).toMatchObject({
        trackingCountsKnown: true,
        ahead: 0,
        behind: 0,
    });
});
