import {constants as flags} from 'node:fs';
import {mkdir, open, readFile, realpath, mkdtemp, writeFile, rm} from 'node:fs/promises';
import {dirname, isAbsolute, join, resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

import {desktopEnvironment} from './desktop-environment.cjs';

export const publishingLimits = {
    files: 998,
    pathLength: 1024,
    fileLength: 1024 * 1024,
    sourceBytes: 32 * 1024 * 1024,
} as const;

const run = promisify(execFile);
async function invokeCli(dir: string, args: string[], signal: AbortSignal, cliArgs: string[], publishing = false) {
    const {stdout} = await run(process.execPath, [...cliArgs, '--json', ...args], {
        cwd: dir, env: {...(process.versions.electron ? desktopEnvironment() : {}), FDO_TIMEOUT_MS: '5000', FDO_LOG_LEVEL: 'quiet'}, signal,
        timeout: 7000, maxBuffer: publishing ? 8 * 1024 * 1024 : 65536
    }).catch(error => {
        // Exit 1 can include a completed preflight with validation findings.
        if (publishing && error.code === 1 && error.stdout) return {stdout: error.stdout};
        throw error;
    });
    return JSON.parse(stdout);
}

export async function authorize(root?: string) {
    if (!root) return false;
    if (!flags.O_NOFOLLOW || !isAbsolute(root) || await realpath(root) !== resolve(root)) {
        throw Error('Invalid workspace');
    }
    // Relative opens are anchored to this directory even if it is renamed.
    process.chdir(root);
    if (process.cwd() !== resolve(root)) throw Error('Workspace changed');
    return true;
}

async function snapshot(filename: string, limit: number) {
    const handle = await open(filename, flags.O_RDONLY | flags.O_NOFOLLOW | flags.O_NONBLOCK);
    try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.nlink !== 1 || stat.size > limit) throw Error('Invalid file');
        const bytes = Buffer.alloc(stat.size + 1);
        let offset = 0;
        while (offset < bytes.length) {
            const {bytesRead} = await handle.read(bytes, offset, bytes.length - offset, offset);
            if (!bytesRead) break;
            offset += bytesRead;
        }
        if (offset !== stat.size) throw Error('File changed');
        return bytes.subarray(0, offset);
    } finally { await handle.close(); }
}

export async function inspect() {
    const manifest = JSON.parse((await snapshot('package.json', 65536)).toString('utf8'));
    return {hasFdoManifest: !!manifest?.fdo && typeof manifest.fdo === 'object'};
}

export async function verify(sha256: string, signal: AbortSignal, cliArgs: string[]) {
    const bytes = await snapshot('source.zip', 16 * 1024 * 1024);
    signal.throwIfAborted();
    const dir = await mkdtemp(join(tmpdir(), 'fdo-mcp-'));
    try {
        const artifact = join(dir, 'source.zip');
        await writeFile(artifact, bytes, {mode: 0o600});
        const result = await invokeCli(dir, ['verify', artifact, '--sha256', sha256], signal, cliArgs);
        if (!result.ok || result.data?.sha256 !== sha256) throw Error('Verification failed');
        return {sha256, verification: 'checksum'};
    } finally { await rm(dir, {recursive: true, force: true}); }
}

// Generate official source in private staging. The client receives files for review.
export async function scaffold(name: string, signal: AbortSignal, cliArgs: string[]) {
    const dir = await mkdtemp(join(tmpdir(), 'fdo-starter-'));
    try {
        const report = await invokeCli(dir, ['init', dir, '--name', name, '--template', 'blank'], signal, cliArgs);
        if (!report.ok || !Array.isArray(report.data?.files)) throw Error('Starter unavailable');
        const files: Record<string,string> = {};
        for (const filename of report.data.files) {
            if (!/^[a-zA-Z0-9_.-]+$/.test(filename) || filename.startsWith('.')) throw Error('Unexpected template file');
            files[filename] = await readFile(join(dir, filename), 'utf8');
        }
        return {template: 'blank', files};
    } finally { await rm(dir, {recursive: true, force: true}); }
}

// Project only the standard starter inputs into an isolated CLI working tree.
// The CLI traverses directories, so never point it at the live repository.
export async function validateStarter(signal: AbortSignal, cliArgs: string[]) {
    const dir = await mkdtemp(join(tmpdir(), 'fdo-validation-'));
    try {
        const inputs = ['package.json', 'index.ts', 'render.tsx', 'styles.css'];
        for (const filename of inputs) {
            const bytes = await snapshot(filename, 256 * 1024);
            if (filename === 'package.json') {
                const manifest = JSON.parse(bytes.toString('utf8'));
                if (manifest.source !== 'index.ts' || manifest.main !== 'dist/index.cjs') throw Error('Unsupported layout');
            }
            await writeFile(join(dir, filename), bytes, {mode: 0o600});
        }
        const report = await invokeCli(dir, ['validate', dir], signal, cliArgs);
        if (!report.ok || report.data?.compatibility?.status !== 'compatible') throw Error('Invalid starter');
        return {valid: true, inputs, scope: 'starter-inputs'};
    } finally { await rm(dir, {recursive: true, force: true}); }
}

// Only stage supplied text. Never traverse the live checkout or run plugin code.
export async function validatePublishing(files: Record<string, string>, signal: AbortSignal, cliArgs: string[]) {
    const dir = await mkdtemp(join(tmpdir(), 'fdo-publishing-'));
    try {
        let bytes = 0;
        for (const [name, text] of Object.entries(files)) {
            signal.throwIfAborted();
            const parts = name.split('/');
            if (parts.length > 64 || parts.some(part => !part || /[\\:\x00-\x1f]|[. ]$/.test(part)
                || /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part))) throw Error('Invalid source path');
            bytes += Buffer.byteLength(text);
            if (bytes > publishingLimits.sourceBytes) throw Error('Source too large');
            const path = join(dir, ...parts);
            await mkdir(dirname(path), {recursive: true});
            await writeFile(path, text, {flag: 'wx', mode: 0o600});
        }
        const {data} = await invokeCli(dir, ['validate', dir, '--publishing'], signal, cliArgs, true);
        if (typeof data?.valid !== 'boolean' || !Array.isArray(data.errors) || data.valid !== (data.errors.length === 0))
            throw Error('No publishing report');
        return {valid: data.valid, errors: data.errors, notes: data.notes, scope: 'supplied-source'};
    } finally { await rm(dir, {recursive: true, force: true}); }
}
