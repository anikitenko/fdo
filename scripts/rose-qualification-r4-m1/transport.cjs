// Serialized before R4 installs the live broker. The only two network routes
// allowed here are distinct metadata GETs. Synthetic I/O never falls through.
module.exports = function transport(_, { fault }) {
    const { mark, subprocess } = globalThis.metadataLog;
    const cp = process.getBuiltinModule('child_process');
    function simulated() {
        if (['exit', 'timeout', 'spawn', 'overflow', 'signal'].includes(fault)) {
            const code = { timeout: 'ETIMEDOUT', spawn: 'ENOENT', overflow: 'ENOBUFS' }[fault];
            throw Object.assign(Error('synthetic failure'), {
                code,
                status: fault === 'exit' ? 44 : null,
                signal: fault === 'signal' ? 'SIGTERM' : null,
            });
        }
        return fault === 'invalid' ? 'fixture-only' : 'sk-fixture-only';
    }
    const lookup = fault ? simulated : cp.execFileSync;
    const fetch = globalThis.fetch;
    const used = new Set();
    const model = 'gpt-6-luna',
        base = 'https://api.openai.com/v1/models';
    const reject = (stage, code, status) => {
        mark(stage, code, status);
        throw Error('metadata refused');
    };
    let attempted = false;
    function keychain(cmd, args, opts) {
        if (
            cmd !== '/usr/bin/security' ||
            attempted ||
            JSON.stringify(args) !==
                JSON.stringify(['find-generic-password', '-a', 'openai', '-s', 'fdo-sdk-openai-pilot', '-w'])
        )
            return reject('keychain', 'route');
        attempted = true;
        mark('keychain');
        let value;
        try {
            value = lookup(cmd, args, opts);
        } catch (e) {
            subprocess('keychain', e);
            throw Error('keychain failed');
        }
        mark('keychain', 'ok', 0);
        if (!/^sk-[\w-]+$/.test(value.trim())) mark('key-format', 'invalid');
        else mark('key-format', 'ok');
        return value;
    }
    cp.execFileSync = keychain;
    if (process.getBuiltinModule('child_process').execFileSync !== keychain) reject('guards', 'error');
    async function get(url, options) {
        const stage = url === base ? 'list' : url === base + '/' + model ? 'retrieve' : null;
        if (
            !stage ||
            options.method !== 'GET' ||
            options.redirect !== 'error' ||
            options.body != null ||
            used.has(stage) ||
            !attempted
        )
            return reject('transport', 'route');
        used.add(stage);
        mark(stage);
        let r;
        if (fault) {
            if (fault === 'network') return reject(stage, 'error');
            const id = fault === stage ? 'other' : model;
            if (fault === 'malformed') r = new Response('{');
            else
                r = Response.json(stage === 'list' ? { data: [{ id }] } : { id }, {
                    status: fault === 'http' ? 401 : 200,
                });
            Object.defineProperty(r, 'url', { value: fault === 'redirect' ? base + '/other' : url });
        } else {
            try {
                r = await fetch(url, options);
            } catch {
                return reject(stage, 'error');
            }
        }
        if (r.redirected || r.url !== url) return reject(stage, 'redirect', r.status);
        if (r.status !== 200) return reject(stage, 'http', r.status);
        // Defer JSON/catalog acceptance to R4. Wrap the outer fetch below.
        return r;
    }
    globalThis.fetch = get;
    if (globalThis.fetch !== get) reject('guards', 'error');
    globalThis.observeLuna = () => {
        const broker = globalThis.fetch;
        if (broker === get) reject('guards', 'error');
        globalThis.fetch = async (url, options) => {
            const stage =
                String(url) === base ? 'list' : String(url) === base + '/' + model ? 'retrieve' : null;
            const n = used.size;
            let result;
            try {
                result = await broker(url, options);
            } catch {
                // FDO may issue unrelated background requests without the opaque
                // handle. Only classify calls that reached this broker.
                const reason = globalThis.roseMeter.denied;
                if (reason)
                    mark(
                        used.size > n ? stage : 'broker',
                        ['catalog', 'closed', 'metadata', 'credential', 'interrupted', 'redirect'].includes(
                            reason,
                        )
                            ? reason
                            : 'error',
                    );
                throw Error('metadata refused');
            }
            if (!stage || used.size !== n + 1) reject('transport', 'route');
            mark(stage, 'ok', result.status);
            return result;
        };
    };
};
