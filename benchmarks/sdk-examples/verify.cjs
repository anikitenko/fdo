'use strict';
const ts = require('registry-typescript');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { cases, typecheck } = require('./catalog.cjs');

// Extract only the methods under test from predeclared, pinned variants.
// No plugin module initialization, SDK transport, or provider text runs here.
function fixture(source, names, globals = {}, target = false) {
    const ast = ts.createSourceFile('plugin.ts', source, ts.ScriptTarget.ES2020, true);
    const members = ast.statements.filter(ts.isClassDeclaration).flatMap((c) => Array.from(c.members));
    const selected = names.map((name) => {
        const matches = members.filter((m) => m.name?.getText(ast) === name);
        assert.equal(matches.length, 1);
        const m = matches[0];
        return source.slice(ts.getDecorators(m)?.at(-1)?.end ?? m.getStart(ast), m.end);
    });
    const header = target
        ? ast.statements
              .find(
                  (s) =>
                      ts.isVariableStatement(s) &&
                      s.declarationList.declarations[0].name.getText(ast) === 'target',
              )
              .getText(ast)
        : '';
    const program = header + '\nclass Subject {\n' + selected.join('\n') + '\n}\nnew Subject();';
    const code = ts.transpileModule(program, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;
    return vm.runInNewContext(code, globals, {
        timeout: 500,
        contextCodeGeneration: { strings: false, wasm: false },
    });
}
const noop = () => {};
async function check(id, files, file) {
    const src = files[file];
    switch (id) {
        case '02': {
            const plugin = fixture(src, ['counter', 'handleIncrement', 'handleDecrement']);
            plugin.log = noop;
            let expected = 0;
            for (const step of [1, 1, -1, -1, -1, 1]) {
                const result = step === 1 ? plugin.handleIncrement({}) : plugin.handleDecrement({});
                assert.equal(result.success, true);
                assert.equal(result.counter, (expected += step));
            }
            break;
        }
        case '03': {
            const persistent = new Map();
            const open = (enabled) => {
                const session = new Map();
                const PluginRegistry = {
                    useStore(kind) {
                        if (kind === 'default') return session;
                        if (!enabled) throw Error('unavailable');
                        return persistent;
                    },
                };
                const p = fixture(src, ['KEYS', 'init', 'initializeSessionData', 'handleSavePreferences'], {
                    PluginRegistry,
                });
                p.log = p.warn = p.info = noop;
                p.init();
                return p;
            };
            assert.ok(open(true).handleSavePreferences({ theme: 'dark', notificationsEnabled: false }).success);
            const reopened = open(true);
            assert.equal(reopened.preferenceStore.get(reopened.KEYS.USER_THEME), 'dark');
            assert.equal(reopened.preferenceStore.get(reopened.KEYS.NOTIFICATIONS_ENABLED), false);
            const temp = open(false);
            assert.equal(temp.handleSavePreferences({ theme: 'auto' }).persistence, 'session-fallback');
            assert.equal(temp.preferenceStore.get(temp.KEYS.USER_THEME), 'auto');
            assert.equal(open(true).preferenceStore.get(temp.KEYS.USER_THEME), 'dark');
            break;
        }
        case '11': {
            const logic = fixture(src, [
                'environments',
                'getEnvironments',
                'toggleEnvironment',
                'getActiveRecords',
            ]);
            const plugin = fixture(
                files['11-hosts-manager-plugin/index.ts'],
                ['onHostsManagerPluginAPPLY_HANDLER'],
                { createHostsWriteActionRequest: (x) => x, createPrivilegedActionBackendRequest: (x) => x },
            );
            plugin.logic = logic;
            const [first, second] = logic.getEnvironments();
            for (const [toggle, expected] of [
                [null, first.records],
                [second.id, [...first.records, ...second.records]],
                [first.id, second.records],
                [second.id, []],
            ]) {
                if (toggle) logic.toggleEnvironment(toggle);
                const request = plugin.onHostsManagerPluginAPPLY_HANDLER();
                assert.equal(request.action, 'system.hosts.write');
                assert.equal(JSON.stringify(request.payload.records), JSON.stringify(expected));
            }
            break;
        }
        case '13': {
            const p = fixture(src, ['normalizeCursor', 'readResponseCursor']);
            for (const cursor of ['AbC+9/==', 'Xyz-09']) {
                const nextCursor = ' ' + cursor + ' ';
                for (const response of [
                    { page: { nextCursor } },
                    { nextCursor },
                    { '@odata.nextLink': nextCursor },
                ]) {
                    const token = p.readResponseCursor(response);
                    assert.equal(p.normalizeCursor({ cursor: token }), cursor);
                }
            }
            assert.equal(p.readResponseCursor({ page: { nextCursor: 42 } }), '');
            for (const cursor of ['AbC+9/==', 'sEcOnD%20page', 'xY/9?a=bC']) {
                assert.equal(p.normalizeCursor({ cursor: '  ' + cursor + ' ' }), cursor);
            }
            assert.equal(p.normalizeCursor({ cursor: 7 }), '');
            break;
        }
        case '19':
        case '20': {
            const calls = [];
            class SharedLogicError extends Error {
                constructor(code) {
                    super(code);
                    this.code = code;
                }
            }
            const provider = fixture(files['19-shared-logic-provider.ts'], ['check'], {
                SharedLogicError,
                URL,
                AbortController,
                fetch: async (url, opts) => {
                    calls.push({ url, ...opts });
                    return url.endsWith('/missing') ? { ok: false, status: 404 } : { ok: true, status: 204 };
                },
            });
            provider.signal = new AbortController().signal;
            const controller = new AbortController();
            const input = { url: 'https://example.invalid/' };
            if (id === '19') {
                await provider.check(input, { signal: controller.signal });
                assert.equal(calls[0].signal, controller.signal);
                controller.abort();
                await assert.rejects(provider.check(input, { signal: controller.signal }), { code: 'CANCELLED' });
                await provider.check(input);
                assert.equal(calls[1].signal, provider.signal);
                assert.equal(calls.length, 2);
                const missing = await provider.check({ url: 'https://example.invalid/missing' });
                assert.equal(missing.available, false);
                assert.equal(missing.status, 404);
                assert.equal((await provider.check(input)).available, true);
            } else {
                const consumer = fixture(src, ['checkWebsite'], { URL }, true);
                consumer.shared = {
                    client(target) {
                        return {
                            async call(method, data) {
                                if (
                                    target.name !== 'website-availability' ||
                                    target.version !== 1 ||
                                    method !== 'check'
                                )
                                    throw new SharedLogicError('UNAVAILABLE');
                                return provider.check(data, { signal: controller.signal });
                            },
                        };
                    },
                };
                assert.equal((await consumer.checkWebsite(input)).status, 204);
                assert.equal((await consumer.checkWebsite({ url: 'bad' })).code, 'INVALID_REQUEST');
                assert.equal(calls.length, 1);
                assert.equal(calls[0].method, 'HEAD');
                for (const code of ['CANCELLED', 'ACCESS_DENIED', undefined]) {
                    consumer.shared.client = () => ({
                        call: async () => {
                            throw new SharedLogicError(code);
                        },
                    });
                    assert.equal((await consumer.checkWebsite(input)).code, code || 'SERVICE_ERROR');
                }
                assert.equal(calls.length, 1);
            }
            break;
        }
        default:
            throw Error('Missing independent check');
    }
}

async function verify(id, index) {
    const task = cases.find((t) => t.id === id);
    assert.ok(task && Number.isInteger(index) && Object.hasOwn(task.variants, index));
    const files = task.variants[index];
    const diagnostics = typecheck(files);
    if (diagnostics.length) return { status: 'types', diagnostics };
    try {
        await check(task.example, files, task.file);
        return { status: 'pass' };
    } catch (error) {
        if (error.code !== 'ERR_ASSERTION') throw error;
        return { status: 'behavior' };
    }
}
module.exports = { verify };
