'use strict';
// Only the study's disposable Electron process is instrumented. Keep the
// production ChildProcess and sandbox. Delay spawn until FDO supplies stdin.
module.exports = function install(electron, { dir, binary, mode, executable, features, metadata }) {
    const fs = process.getBuiltinModule('fs'),
        path = process.getBuiltinModule('path');
    const { ChildProcess } = process.getBuiltinModule('child_process');
    const { PassThrough } = process.getBuiltinModule('stream');
    const gate = globalThis.roseGate,
        { fail, write, hash } = gate;
    const original = ChildProcess.prototype.spawn;
    const fork = electron.utilityProcess.fork;
    electron.utilityProcess.fork = function (module, args, options) {
        if (args?.includes(executable) || options?.serviceName?.startsWith('codex-auth-')) fail('login');
        return fork.call(this, module, args, options);
    };
    if (electron.utilityProcess.fork === fork) fail('login-guard');
    const live = mode === 'live';
    globalThis.fetch = async () => {
        throw Error('Offline');
    };
    globalThis.roseMeter = { posts: [], gets: [], reservedMicros: 0, denied: null };
    const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    ChildProcess.prototype.spawn = function (opt) {
        const args = opt.args;
        if (opt.file === executable || path.basename(opt.file) === 'codex') {
            if (
                opt.file !== executable ||
                ![['--version'], ['exec', '--help'], ['login', 'status'], ['app-server']].some((a) =>
                    eq(a, args.slice(1)),
                ) ||
                hash(fs.readFileSync(opt.file)) !== binary
            )
                fail('metadata');
            gate.check();
            return original.call(this, opt);
        }
        if (opt.file !== '/usr/bin/sandbox-exec' || !args.some((a) => path.basename(a) === 'codex'))
            return original.call(this, opt);
        gate.check();
        if (metadata) fail('metadata-exec');
        const cwd = String(opt.cwd),
            root = path.dirname(cwd);
        const env = Object.fromEntries(
            opt.envPairs.map((s) => [s.split('=')[0], s.slice(s.indexOf('=') + 1)]),
        );
        const home = root + '/home/.codex';
        if (
            !eq(args.slice(0, 4), ['/usr/bin/sandbox-exec', '-f', root + '/isolation.sb', root + '/codex']) ||
            env.CODEX_HOME !== home ||
            env.HOME !== root + '/home' ||
            cwd !== root + '/workspace' ||
            !root.startsWith(fs.realpathSync(process.env.TMPDIR) + '/fdo-plugin-assistant-') ||
            Object.keys(env).some(
                (k) =>
                    ![
                        'HOME',
                        'USERPROFILE',
                        'APPDATA',
                        'LOCALAPPDATA',
                        'CODEX_HOME',
                        'XDG_CONFIG_HOME',
                        'XDG_CACHE_HOME',
                        'TMPDIR',
                        'TEMP',
                        'TMP',
                        'LANG',
                        'PATH',
                        'ELECTRON_RUN_AS_NODE',
                    ].includes(k),
            ) ||
            ['config.toml', 'hooks.json', 'skills'].some((f) => fs.existsSync(home + '/' + f)) ||
            hash(fs.readFileSync(args[3])) !== binary
        )
            fail('isolation');
        const a = args.slice(4);
        const head = [
            'exec',
            '--sandbox',
            'read-only',
            '--skip-git-repo-check',
            '--model',
            'gpt-6.3-astra',
            '--effort',
            'medium',
            '--json',
        ];
        if (!eq(a.splice(0, head.length), head)) fail('argv');
        const schemas = [];
        for (const flag of ['--output-last-message', '--output-schema'])
            if (a[0] === flag) {
                const file = a[1];
                if (
                    path.dirname(file) !== cwd ||
                    !/^fdo-(final|response)-[0-9a-f-]+\.json$/.test(path.basename(file)) ||
                    !fs.lstatSync(file).isFile()
                )
                    fail('schema');
                if (flag === '--output-schema') schemas.push(fs.readFileSync(file, 'utf8'));
                a.splice(0, 2);
            }
        const config = [
            ...['hooks', ...features].map((k) => 'features.' + k + '=false'),
            'features.skip_host_skill_discovery=true',
            'features.daemon_auto_start=false',
            'features.unbounded_connection_retries=false',
            'approval_policy="never"',
            'web_search="disabled"',
        ];
        if (!eq(a, [...config.flatMap((k) => ['-c', k]), '-'])) fail('config');
        const stdout = (this.stdout = new PassThrough()),
            stderr = (this.stderr = new PassThrough());
        const stdin = (this.stdin = new PassThrough());
        const child = this;
        stdin.end = function (text) {
            let receipt;
            try {
                if (typeof text !== 'string') fail('stdin');
                const wire = {
                    bytes: Buffer.byteLength(text),
                    model: head[5],
                    effort: head[7],
                    sdk: Number(text.includes('INSTALLED SDK EVIDENCE')),
                    contract: Number(text.includes('@anikitenko/fdo-sdk')),
                    full: Number(text.includes('Add signed decimal tenths')),
                    focused: Number(text.includes('Focused failure evidence')),
                    decimal: Number(text.includes('/decimal.test.ts')),
                    check: Number(
                        text.includes('"check":"/decimal.test.ts","line":') ||
                            text.includes('"publicBaselineCheck":"/decimal.test.ts","line":'),
                    ),
                };
                if (!wire.sdk || !wire.contract || !wire.decimal) fail('evidence');
                receipt = gate.admit(text, text + schemas.join(''), 8192);
                const n = receipt.dispatch;
                write('exec-' + n + '.json', {
                    ...receipt,
                    binary,
                    wire,
                    model: head[5],
                    effort: head[7],
                    config: hash(JSON.stringify(config)),
                    stdinBytes: Buffer.byteLength(text),
                });
                gate.check();
                child.once('spawn', () => {
                    write('started-' + n + '.json', { dispatch: n, at: Date.now(), tag: receipt.tag });
                    if (live) {
                        write('launch' + n, { dispatch: n });
                        write('dispatch' + n, wire);
                    }
                });
                child.once('close', (code, signal) =>
                    write('exit-' + n + '.json', { dispatch: n, code, signal, at: Date.now() }),
                );
                original.call(child, opt);
                const cancel = () => child.kill('SIGKILL');
                gate.signal.addEventListener('abort', cancel, { once: true });
                child.once('exit', () => gate.signal.removeEventListener('abort', cancel));
                child.stdout.pipe(stdout);
                child.stderr.pipe(stderr);
                child.stdin.on('error', (e) => stdin.emit('error', e));
                child.stdin.end(text);
            } catch {
                process.nextTick(() => {
                    child.emit('error', Error('Rose refused CLI launch'));
                    child.emit('close', 1, null);
                });
            }
            return stdin;
        };
        return 0;
    };
};
