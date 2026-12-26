'use strict';
const ts = require('registry-typescript');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { cases, typecheck } = require('./catalog.cjs');

const FORBIDDEN_IDENTIFIERS = new Set([
    'process',
    'require',
    'module',
    'exports',
    'global',
    'globalThis',
    'Function',
    'eval',
    'Proxy',
    'Reflect',
    'Buffer',
    'WebAssembly',
    'FinalizationRegistry',
    'WeakRef',
    'SharedArrayBuffer',
    'Atomics',
    'setTimeout',
    'setInterval',
    'setImmediate',
    'queueMicrotask',
    'console',
    'document',
    'window',
]);
const FORBIDDEN_PROPERTIES = new Set(['__proto__', 'prototype', 'constructor']);
const ISOLATED_TIMEOUT_MS = 2000;

function parseSource(source) {
    return ts.createSourceFile('plugin.ts', source, ts.ScriptTarget.ES2020, true);
}

// Extract only the methods under test into a standalone class program string.
function extractProgram(source, names, includeTarget = false) {
    const ast = parseSource(source);
    const members = ast.statements.filter(ts.isClassDeclaration).flatMap((c) => Array.from(c.members));
    const selected = names.map((name) => {
        const matches = members.filter((m) => m.name?.getText(ast) === name);
        assert.equal(matches.length, 1);
        const m = matches[0];
        return source.slice(ts.getDecorators(m)?.at(-1)?.end ?? m.getStart(ast), m.end);
    });
    const header = includeTarget
        ? ast.statements
              .find(
                  (s) =>
                      ts.isVariableStatement(s) &&
                      s.declarationList.declarations[0].name.getText(ast) === 'target',
              )
              .getText(ast)
        : '';
    const program = header + '\nclass Subject {\n' + selected.join('\n') + '\n}\nnew Subject();';
    return ts.transpileModule(program, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;
}

function trackInstance(instance, names, onInvoke) {
    if (!onInvoke || !instance || typeof instance !== 'object') return instance;
    const proto = Object.getPrototypeOf(instance);
    for (const name of names) {
        const desc = proto && Object.getOwnPropertyDescriptor(proto, name);
        if (desc && typeof desc.value === 'function') {
            const original = desc.value;
            Object.defineProperty(instance, name, {
                configurable: true,
                writable: true,
                value(...args) {
                    onInvoke(name);
                    return original.apply(this, args);
                },
            });
        }
    }
    return instance;
}

function buildPrograms(example, files, file) {
    const src = files[file];
    switch (example) {
        case '02':
            return {
                primary: { names: ['counter', 'handleIncrement', 'handleDecrement'], code: extractProgram(src, ['counter', 'handleIncrement', 'handleDecrement']) },
            };
        case '03':
            return {
                primary: { names: ['KEYS', 'init', 'initializeSessionData', 'handleSavePreferences'], code: extractProgram(src, ['KEYS', 'init', 'initializeSessionData', 'handleSavePreferences']) },
            };
        case '11':
            return {
                logic: { names: ['environments', 'getEnvironments', 'toggleEnvironment', 'getActiveRecords'], code: extractProgram(src, ['environments', 'getEnvironments', 'toggleEnvironment', 'getActiveRecords']) },
                plugin: { names: ['onHostsManagerPluginAPPLY_HANDLER'], code: extractProgram(files['11-hosts-manager-plugin/index.ts'], ['onHostsManagerPluginAPPLY_HANDLER']) },
            };
        case '13':
            return {
                primary: { names: ['normalizeCursor', 'readResponseCursor'], code: extractProgram(src, ['normalizeCursor', 'readResponseCursor']) },
            };
        case '19':
            return {
                provider: { names: ['check'], code: extractProgram(files['19-shared-logic-provider.ts'], ['check']) },
            };
        case '20':
            return {
                provider: { names: ['check'], code: extractProgram(files['19-shared-logic-provider.ts'], ['check']) },
                consumer: { names: ['checkWebsite'], code: extractProgram(src, ['checkWebsite'], true) },
            };
        default:
            throw Error('Missing independent check');
    }
}

// Single source of truth for behavioral assertions. Executed directly for
// pinned variants and serialized verbatim into the zero-permission worker for
// arbitrary candidate patches so both paths enforce identical contracts.
async function runExampleAssertions(example, programs, instantiate, assert) {
    const noop = () => {};
    switch (example) {
        case '02': {
            const plugin = instantiate(programs.primary, {});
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
                const p = instantiate(programs.primary, { PluginRegistry });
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
            const logic = instantiate(programs.logic, {});
            const plugin = instantiate(programs.plugin, {
                createHostsWriteActionRequest: (x) => x,
                createPrivilegedActionBackendRequest: (x) => x,
            });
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
            const p = instantiate(programs.primary, {});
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
            const provider = instantiate(programs.provider, {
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
            if (example === '19') {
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
                const consumer = instantiate(programs.consumer, { URL });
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

async function check(example, files, file, onInvoke) {
    const programs = buildPrograms(example, files, file);
    const instantiate = (program, globals) =>
        trackInstance(
            vm.runInNewContext(program.code, globals, {
                timeout: 500,
                contextCodeGeneration: { strings: false, wasm: false },
            }),
            program.names,
            onInvoke,
        );
    await runExampleAssertions(example, programs, instantiate, assert);
}

// Structural & static safety gate executed purely over the TypeScript AST
// before any non-predeclared candidate patch reaches the isolated child worker.
function checkPatchSafety(originalSource, candidateSource) {
    const orig = parseSource(originalSource);
    const cand = parseSource(candidateSource);
    if (cand.parseDiagnostics?.length) return { ok: false, reason: 'syntax' };
    if (orig.statements.length !== cand.statements.length) return { ok: false, reason: 'structure' };

    const checkNodeSafe = (root) => {
        let unsafe = null;
        const visit = (node) => {
            if (unsafe) return;
            if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
                unsafe = 'unsafe';
                return;
            }
            if (ts.isPropertyAccessExpression(node) && FORBIDDEN_PROPERTIES.has(node.name.text)) {
                unsafe = 'unsafe';
                return;
            }
            if (
                ts.isElementAccessExpression(node) &&
                ts.isStringLiteralLike(node.argumentExpression) &&
                FORBIDDEN_PROPERTIES.has(node.argumentExpression.text)
            ) {
                unsafe = 'unsafe';
                return;
            }
            if (ts.isIdentifier(node) && FORBIDDEN_IDENTIFIERS.has(node.text)) {
                // Allow harmless property/declaration names like obj.eval or { module: ... }
                // only when they are not standalone value references.
                const p = node.parent;
                const isPropName =
                    (ts.isPropertyAccessExpression(p) && p.name === node) ||
                    (ts.isPropertyAssignment(p) && p.name === node) ||
                    (ts.isPropertyDeclaration(p) && p.name === node) ||
                    (ts.isPropertySignature(p) && p.name === node) ||
                    (ts.isMethodDeclaration(p) && p.name === node) ||
                    (ts.isTypeReferenceNode(p) && p.typeName === node);
                if (!isPropName) {
                    unsafe = 'unsafe';
                    return;
                }
            }
            ts.forEachChild(node, visit);
        };
        visit(root);
        return unsafe;
    };

    for (let i = 0; i < orig.statements.length; i++) {
        const a = orig.statements[i];
        const b = cand.statements[i];
        if (a.kind !== b.kind) return { ok: false, reason: 'structure' };
        if (ts.isClassDeclaration(a) && ts.isClassDeclaration(b)) {
            if (a.name?.text !== b.name?.text) return { ok: false, reason: 'structure' };
            if (a.members.length !== b.members.length) return { ok: false, reason: 'structure' };
            for (let j = 0; j < a.members.length; j++) {
                const ma = a.members[j];
                const mb = b.members[j];
                if (ma.kind !== mb.kind || ma.name?.getText(orig) !== mb.name?.getText(cand))
                    return { ok: false, reason: 'structure' };
                if (ma.getText(orig) !== mb.getText(cand)) {
                    const reason = checkNodeSafe(mb);
                    if (reason) return { ok: false, reason };
                }
            }
            continue;
        }
        if (
            ts.isVariableStatement(a) &&
            ts.isVariableStatement(b) &&
            a.declarationList.declarations.length === 1 &&
            b.declarationList.declarations.length === 1 &&
            a.declarationList.declarations[0].name.getText(orig) === 'target' &&
            b.declarationList.declarations[0].name.getText(cand) === 'target'
        ) {
            if (a.getText(orig) !== b.getText(cand)) {
                const reason = checkNodeSafe(b);
                if (reason) return { ok: false, reason };
            }
            continue;
        }
        if (a.getText(orig) !== b.getText(cand)) return { ok: false, reason: 'structure' };
    }
    return { ok: true };
}

const ISOLATED_WORKER = [
    "const vm = require('node:vm');",
    "const assert = require('node:assert/strict');",
    runExampleAssertions.toString(),
    'async function main() {',
    "  let body = '';",
    "  process.stdin.setEncoding('utf8');",
    '  for await (const chunk of process.stdin) body += chunk;',
    '  const { example, programs } = JSON.parse(body);',
    '  const instantiate = (program, globals) =>',
    '    vm.runInNewContext(program.code, globals, {',
    '      timeout: 500,',
    '      contextCodeGeneration: { strings: false, wasm: false },',
    '    });',
    '  await runExampleAssertions(example, programs, instantiate, assert);',
    "  process.stdout.write(JSON.stringify({ status: 'pass' }));",
    '}',
    'main().catch((error) => {',
    "  const status = error && error.code === 'ERR_ASSERTION' ? 'behavior' : 'unsupported';",
    "  const reason = status === 'unsupported' ? 'runtime-error' : undefined;",
    '  process.stdout.write(JSON.stringify(reason ? { status, reason } : { status }));',
    '});',
].join('\n');

function runIsolatedWorker(example, programs) {
    return new Promise((resolve) => {
        const payload = JSON.stringify({ example, programs });
        if (Buffer.byteLength(payload) > 256 * 1024)
            return resolve({ status: 'unsupported', reason: 'size' });
        const child = execFile(
            process.execPath,
            ['--permission', '--no-addons', '--max-old-space-size=64', '--disable-proto=throw', '-e', ISOLATED_WORKER],
            {
                env: {},
                timeout: ISOLATED_TIMEOUT_MS,
                killSignal: 'SIGKILL',
                maxBuffer: 64 * 1024,
                windowsHide: true,
            },
            (error, stdout) => {
                if (error) {
                    return resolve({
                        status: 'unsupported',
                        reason: error.killed || error.signal === 'SIGKILL' ? 'timeout' : 'unavailable',
                    });
                }
                try {
                    const out = JSON.parse(stdout);
                    if (out?.status === 'pass' || out?.status === 'behavior') return resolve({ status: out.status });
                    if (out?.status === 'unsupported')
                        return resolve({ status: 'unsupported', reason: out.reason || 'runtime-error' });
                } catch {
                    /* fall through */
                }
                resolve({ status: 'unsupported', reason: 'unavailable' });
            },
        );
        child.stdin.on('error', () => resolve({ status: 'unsupported', reason: 'unavailable' }));
        child.stdin.end(payload);
    });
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

async function verifyPatch(id, files, changedPath) {
    const task = cases.find((t) => t.id === id);
    assert.ok(task && typeof changedPath === 'string' && Object.hasOwn(task.broken, changedPath));
    if (!changedPath.endsWith('.ts'))
        return { status: 'unsupported', verification: 'isolated-behavior', reason: 'structure' };
    const safety = checkPatchSafety(task.broken[changedPath], files[changedPath]);
    if (!safety.ok)
        return { status: 'unsupported', verification: 'isolated-behavior', reason: safety.reason };
    const diagnostics = typecheck(files);
    if (diagnostics.length)
        return { status: 'types', diagnostics, verification: 'isolated-behavior' };
    let programs;
    try {
        programs = buildPrograms(task.example, files, task.file);
    } catch {
        return { status: 'unsupported', verification: 'isolated-behavior', reason: 'structure' };
    }
    const outcome = await runIsolatedWorker(task.example, programs);
    return { ...outcome, verification: 'isolated-behavior' };
}

function locateQuote(source, quote) {
    if (typeof quote !== 'string') return { error: 'quote-empty' };
    if (!quote.trim()) return { error: 'quote-empty' };
    if (quote.length > 320) return { error: 'quote-too-long' };
    const exactStart = source.indexOf(quote);
    if (exactStart >= 0) {
        if (source.indexOf(quote, exactStart + 1) >= 0) return { error: 'quote-not-unique' };
        return { start: exactStart, end: exactStart + quote.length, text: quote, matchMode: 'exact' };
    }
    // Zero-regex whitespace-tolerant scan: ignores only indentation/newline
    // differences and still requires exactly one match in the source file.
    const tokens = quote.trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) return { error: 'quote-empty' };
    const isWs = (ch) => ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '\v';
    let found = null;
    for (let i = 0; i < source.length; ) {
        if (!source.startsWith(tokens[0], i)) {
            i++;
            continue;
        }
        let pos = i + tokens[0].length;
        let matched = true;
        for (let t = 1; t < tokens.length; t++) {
            const wsStart = pos;
            while (pos < source.length && isWs(source[pos])) pos++;
            if (pos === wsStart || !source.startsWith(tokens[t], pos)) {
                matched = false;
                break;
            }
            pos += tokens[t].length;
        }
        if (matched) {
            if (found) return { error: 'quote-not-unique' };
            found = { start: i, end: pos, text: source.slice(i, pos), matchMode: 'whitespace' };
        }
        i++;
    }
    return found || { error: 'quote-not-found' };
}

function describeCitation(source, quote) {
    const loc = locateQuote(source, quote);
    assert.ok(!loc.error, loc.error);
    const { start, end: endPos, matchMode } = loc;
    const line = source.slice(0, start).split('\n').length;
    const end = line + loc.text.split('\n').length - 1;
    const ast = parseSource(source);
    let symbol = null;
    for (const stmt of ast.statements) {
        if (ts.isClassDeclaration(stmt)) {
            for (const member of stmt.members) {
                const ms = member.getStart(ast);
                const me = member.end;
                if (ms <= start && endPos <= me && member.name) {
                    symbol = member.name.getText(ast);
                    break;
                }
            }
        } else if (ts.isVariableStatement(stmt)) {
            for (const decl of stmt.declarationList.declarations) {
                if (decl.getStart(ast) <= start && endPos <= decl.end) {
                    symbol = decl.name.getText(ast);
                    break;
                }
            }
        }
        if (symbol) break;
    }
    return { start, endPos, line, end, symbol, matchMode };
}

function oracleCoverage(example, files, file) {
    const programs = buildPrograms(example, files, file);
    const extracted = new Set(Object.values(programs).flatMap((p) => p.names));
    const invoked = new Set();
    return check(example, files, file, (name) => invoked.add(name)).then(() => ({ extracted, invoked }));
}

async function verifyReview(task, files, finding, clean) {
    const cite = describeCitation(files[finding.path], finding.quote);
    const base = {
        path: finding.path,
        category: finding.category,
        line: cite.line,
        end: cite.end,
        ...(cite.symbol ? { symbol: cite.symbol } : {}),
        ...(cite.matchMode === 'whitespace' ? { matchMode: 'whitespace' } : {}),
    };
    if (clean) {
        if (finding.path !== task.file) return { ...base, behavioral: 'outside-oracle' };
        const { extracted, invoked } = await oracleCoverage(task.example, files, task.file);
        const behavioral =
            cite.symbol && invoked.has(cite.symbol)
                ? 'oracle-exercised-clean'
                : cite.symbol && extracted.has(cite.symbol)
                  ? 'oracle-extracted-not-invoked'
                  : 'outside-oracle';
        return { ...base, behavioral };
    }
    const mutStart = task.broken[task.file].indexOf(task.mutation);
    const mutEnd = mutStart + task.mutation.length;
    const siteMatch =
        finding.path === task.file && mutStart >= 0 && cite.start < mutEnd && cite.endPos > mutStart;
    const categoryMatch = finding.category === task.category;
    let reproduced = false;
    if (siteMatch) {
        const cleanOutcome = await verify(task.id, 0);
        const brokenOutcome = await verify(task.id, 3);
        reproduced = cleanOutcome.status === 'pass' && brokenOutcome.status === 'behavior';
    }
    return {
        ...base,
        siteMatch,
        categoryMatch,
        reproduced,
        behavioralVerified: siteMatch && reproduced,
    };
}

module.exports = { verify, verifyPatch, verifyReview, locateQuote };
