const { execFile } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const { promisify } = require('node:util');
const execute = promisify(execFile);

class WorkspaceError extends Error {
    constructor(code, message) {
        super(message);
        this.code = code;
    }
}

const nil = process.platform === 'win32' ? 'NUL' : '/dev/null';
const settings = [
    'core.hooksPath=' + nil,
    'core.fsmonitor=false',
    'gc.auto=0',
    'maintenance.auto=false',
    'submodule.recurse=false',
    'commit.gpgSign=false',
    'tag.gpgSign=false',
    'credential.interactive=false',
    'http.followRedirects=false',
    'fetch.writeCommitGraph=false',
    'push.followTags=false',
];

/** @param {string} cwd @param {string[]} args
 * @param {{signal?: AbortSignal, timeout?: number, command?: string, identity?: boolean}} options */
async function git(cwd, args, { signal, timeout = 30000, command = 'git', identity = false } = {}) {
    const dirs = (process.env.PATH || '').split(path.delimiter).filter((dir) => {
        if (!path.isAbsolute(dir)) return false;
        const relative = path.relative(cwd, dir);
        return path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep);
    });
    if (command === 'git') {
        const executable = process.platform === 'win32' ? 'git.exe' : 'git';
        let installed;
        for (const dir of dirs) {
            const candidate = path.join(dir, executable);
            try {
                await fs.access(candidate, constants.X_OK);
                installed = candidate;
                break;
            } catch {
                /* Continue along the host PATH. */
            }
        }
        if (!installed) throw new WorkspaceError('NO_GIT', 'Install Git and restart FDO.');
        command = installed;
    }
    const env = {
        PATH: dirs.join(path.delimiter),
        HOME: process.env.HOME,
        USERPROFILE: process.env.USERPROFILE,
        SystemRoot: process.env.SystemRoot,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_TERMINAL_PROMPT: '0',
        GIT_ALLOW_PROTOCOL: 'https',
        GIT_OPTIONAL_LOCKS: '0',
        GIT_ATTR_NOSYSTEM: '1',
        LC_ALL: 'C',
    };
    if (!identity) env.GIT_CONFIG_GLOBAL = nil;
    try {
        const result = await execute(
            command,
            [
                '--no-pager',
                '--literal-pathspecs',
                '--no-replace-objects',
                ...settings.flatMap((value) => ['-c', value]),
                ...args,
            ],
            {
                cwd,
                env,
                signal,
                timeout,
                maxBuffer: 2 * 1024 * 1024,
                windowsHide: true,
                killSignal: 'SIGKILL',
            },
        );
        return result.stdout;
    } catch (e) {
        if (e.code === 'ENOENT') throw new WorkspaceError('NO_GIT', 'Install Git and restart FDO.');
        if (signal?.aborted)
            throw new WorkspaceError('CANCELLED', 'Operation cancelled. Refresh the workspace.');
        if (e.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER')
            throw new WorkspaceError('LIMIT', 'Git output exceeds the editor limit.');
        if (e.killed)
            throw new WorkspaceError('TIMEOUT', 'Git timed out. Check repository state before retrying.');
        const stderr = String(e.stderr || '');
        if (
            /conflict|would be overwritten|not possible to fast-forward|non-fast-forward|divergent/i.test(
                stderr,
            )
        )
            throw new WorkspaceError(
                'CONFLICT',
                'Git could not proceed safely. Review changes and resolve divergence externally.',
            );
        if (/authentication|could not read Username|credentials/i.test(stderr))
            throw new WorkspaceError(
                'AUTH',
                'Git authentication failed. Authenticate or run the remote operation in your IDE.',
            );
        if (/index.lock|another git process/i.test(stderr))
            throw new WorkspaceError('LOCKED', 'Another Git operation is active.');
        throw new WorkspaceError(
            'GIT_FAILED',
            'Git declined this operation. Inspect the repository in your IDE.',
        );
    }
}

module.exports = { git, WorkspaceError };
