#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawn, spawnSync} = require('node:child_process');
const {createInterface} = require('node:readline');

const args = process.argv.slice(2);
const json = args.includes('--json');
const logLevel = process.env.FDO_LOG_LEVEL || 'error';
const timeout = process.env.FDO_TIMEOUT_MS || '300000';
const sensitiveValues = Object.entries(process.env)
    .filter(([key, value]) => /token|password|secret|credential|private.key|api.key/i.test(key) && value.length >= 4)
    .map(([, value]) => value);
function redact(value) {
    for (const secret of sensitiveValues) value = value.split(secret).join('[REDACTED]');
    return value.replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/g, '[REDACTED]')
        .replace(/\b(?:gh[pousr]_[\w]{20,}|AKIA[A-Z0-9]{16}|sk-(?:proj-)?[\w-]{32,})\b/g, '[REDACTED]')
        .replace(/(Bearer\s+|(?:password|token|api[_-]?key|secret)\s*[=:]\s*)[^\s"',}]+/gi, '$1[REDACTED]');
}
// Compare decoded strings before any formatting or line-by-line redaction.
function safePreview(value) {
    return JSON.stringify(value, (_, field) => typeof field === 'string' ? redact(field) : field) === JSON.stringify(value);
}
function logLines(stream, print) {
    let privateKey = false;
    createInterface({input: stream}).on('line', line => {
        if (/-----BEGIN [^-]*PRIVATE KEY-----/.test(line)) {
            privateKey = true;
            print('[REDACTED]');
        }
        if (!privateKey) print(redact(line));
        if (/-----END [^-]*PRIVATE KEY-----/.test(line)) privateKey = false;
    });
}
function emit(result) {
    console.log(JSON.stringify({schemaVersion: 1, ...result}, (_, value) => typeof value === 'string' ? redact(value) : value));
}
function fail(code, message, status) {
    if (json) emit({ok: false, error: {code, message}});
    else console.error(redact(message));
    process.exitCode = status;
}
function run() {
    if (!/^\d+$/.test(timeout) || Number(timeout) < 1 || Number(timeout) > 2147483647 || !['quiet','error','info'].includes(logLevel)) {
        return fail('INVALID_CONFIGURATION', 'Set FDO_TIMEOUT_MS to 1–2147483647 and FDO_LOG_LEVEL to quiet, error or info.', 2);
    }
    let temp;
    try {temp = fs.mkdtempSync(path.join(os.tmpdir(), 'fdo-operation-'));}
    catch (error) {return fail(error.code || 'HOST_UNAVAILABLE', `Unable to create operation temporary directory: ${error.message}`, 1);}
    const env = Object.fromEntries(['PATH','SystemRoot','WINDIR','LANG','LC_ALL','TMPDIR','TEMP','TMP'].filter(key => process.env[key]).map(key => [key, process.env[key]]));
    Object.assign(env, {FDO_OPERATION_TEMP: temp, FDO_SDK_LOG_ROOT: temp});
    const command = args.filter(arg => arg !== '--json');
    // Resolve the parent's profile before stripping HOME from the child environment.
    if (command[0] === 'feedback') env.FDO_FEEDBACK_STORE = path.resolve(process.env.FDO_FEEDBACK_STORE || path.join(os.homedir(), '.fdo-feedback'));
    const feedbackAction = command[1] === '--store' ? command[3] : command[1]?.startsWith('--store=') ? command[2] : command[1];
    // Even "--help" can be an option value. Never stream a possible
    // preview based on the apparent presence of a help flag.
    const preview = command.includes('feedback') && command.includes('issue-preview');
    const remote = command[0] === 'feedback' && ['submit','issue-lookup','reconcile','link'].includes(feedbackAction);
    if (remote && process.env.FDO_FEEDBACK_GITHUB_TOKEN) {
        env.FDO_FEEDBACK_DISCLOSURE_CHECK = '1';
        env.FDO_FEEDBACK_GITHUB_TOKEN = process.env.FDO_FEEDBACK_GITHUB_TOKEN;
    }
    const windows = process.platform === 'win32';
    const stdio = [command[0] === 'feedback' ? 'inherit' : 'ignore','pipe','pipe'];
    if (env.FDO_FEEDBACK_DISCLOSURE_CHECK) stdio.push('ipc');
    const child = spawn(process.execPath, [path.join(__dirname, 'workspace.cjs'), ...args], {
        env, detached: !windows, stdio, windowsHide: true,
    });
    // Recheck a previously issued approval against today's launcher environment.
    // No sensitive values from the parent are forwarded for comparison.
    if (env.FDO_FEEDBACK_DISCLOSURE_CHECK) child.once('message', message => {
        child.send(message?.type === 'publication' && safePreview(message.preview), () => {});
    });
    let failure, output = '', size = 0;
    function stop(code, message, status) {
        if (failure) return;
        failure = [code, message, status];
        if (!child.pid) return;
        if (windows) spawnSync(path.join(process.env.SystemRoot, 'System32', 'taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'], {stdio:'ignore'});
        else try {process.kill(-child.pid, 'SIGKILL');} catch (error) {if (error.code !== 'ESRCH') throw error;}
    }
    const timer = setTimeout(() => stop('TIMEOUT', 'Operation exceeded FDO_TIMEOUT_MS.', 124), Number(timeout));
    process.once('SIGINT', () => stop('CANCELLED', 'Operation cancelled.', 130));
    process.once('SIGTERM', () => stop('CANCELLED', 'Operation terminated.', 143));
    child.stdout.setEncoding('utf8');
    if (json || preview) child.stdout.on('data', chunk => {
        size += Buffer.byteLength(chunk);
        if (size > 8 * 1024 * 1024) stop('OUTPUT_LIMIT', 'Command output exceeded 8 MiB.', 1);
        else output += chunk;
    });
    else logLines(child.stdout, console.log);
    logLines(child.stderr, line => {
        if (logLevel === 'info' || (!json && logLevel === 'error')) console.error(line);
    });
    child.once('error', () => {failure = ['HOST_UNAVAILABLE', 'Unable to launch Node workspace host.', 1];});
    child.once('close', code => {
        clearTimeout(timer);
        fs.rmSync(temp, {recursive: true, force: true});
        if (failure) return fail(...failure);
        process.exitCode = code ?? 1;
        if (!json && (!preview || code !== 0)) return;
        if (!json && output.startsWith('Usage: fdo feedback ')) return process.stdout.write(redact(output));
        try {
            const result = JSON.parse(output);
            if ((preview || result.command === 'feedback issue-preview') && !safePreview(result)) {
                return fail('SENSITIVE_PREVIEW', 'Preview contains sensitive values. Prepare a sanitized report before publication.', 1);
            }
            if (json) emit(result);
            else console.log(JSON.stringify(result,null,2));
        }
        catch {
            if (!code && (args.includes('--help') || args.includes('-h') || args.length === 1)) emit({ok:true, command:'help', data:{text:output}});
            else fail('HOST_ERROR', 'Workspace host failed to return JSON. Rebuild the CLI and use FDO_LOG_LEVEL=info for diagnostics.', code || 1);
        }
    });
}
run();
