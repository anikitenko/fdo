// Loaded in Node and serialized into the disposable Electron main process.
// Fixed vocabulary only. Do not forward exceptions, command output or IPC data.
module.exports = function journal(_, { dir, attempt, role }) {
    const fs = process.getBuiltinModule('fs');
    const stages =
        'worker grant auth-owner auth-read auth-json auth-schema auth-copy resolver binary status-home status-process status-format editor-start bridge editor launch guards addAssistant getAssistants picker verify cleanup keychain key-format list retrieve transport broker worker-exit'.split(
            ' ',
        );
    const codes =
        'begin ok error schema invalid conflict pin timeout overflow spawn exit signal rejected route cancelled malformed http catalog redirect closed interrupted credential metadata incomplete denied cleanup'.split(
            ' ',
        );
    const file = dir + '/failure.json';
    let seq = 0;
    function append(name, data) {
        fs.writeFileSync(dir + '/' + name + '.json', JSON.stringify(data) + '\n', {
            flag: 'wx',
            flush: true,
            mode: 0o600,
        });
        const fd = fs.openSync(dir, 'r');
        try {
            fs.fsyncSync(fd);
        } finally {
            fs.closeSync(fd);
        }
    }
    function mark(stage, code = 'begin', status = null) {
        if (
            !stages.includes(stage) ||
            !codes.includes(code) ||
            !['node', 'electron', 'parent'].includes(role)
        )
            throw Error('invalid diagnostic');
        const row = {
            attempt,
            role,
            seq: ++seq,
            stage,
            code,
            at: Date.now(),
            status: Number.isInteger(status) && status >= 0 && status <= 599 ? status : null,
        };
        append(role + '-' + String(seq).padStart(3, '0'), row);
        if (!['begin', 'ok'].includes(code) && !fs.existsSync(file)) {
            try {
                append('failure', row);
            } catch (e) {
                if (e.code !== 'EEXIST') throw e;
            }
        }
    }
    function subprocess(stage, r) {
        const error = r.error || r;
        const code =
            error.code === 'ETIMEDOUT'
                ? 'timeout'
                : error.code === 'ENOBUFS'
                  ? 'overflow'
                  : r.signal
                    ? 'signal'
                    : Number.isInteger(r.status)
                      ? 'exit'
                      : 'spawn';
        mark(stage, code, r.status);
    }
    globalThis.metadataLog = { mark, subprocess };
};
