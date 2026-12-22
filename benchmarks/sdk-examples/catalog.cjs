'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const ts = require('registry-typescript');
const dir = path.join(path.dirname(require.resolve('@anikitenko/fdo-sdk/package.json')), 'examples');
const sdk = require('@anikitenko/fdo-sdk/package.json').version;
const digest = (text) => createHash('sha256').update(text).digest('hex');
const paths = fs
    .readdirSync(dir, { recursive: true })
    .map((p) => p.split(path.sep).join('/'))
    .filter((p) => /\.(ts|css)$/.test(p))
    .sort();
const sources = Object.fromEntries(paths.map((p) => [p, fs.readFileSync(path.join(dir, p), 'utf8')]));
const sdkDigest = digest(JSON.stringify(paths.map((p) => [p, digest(sources[p])])));
assert.equal(sdk, '1.15.0');
assert.equal(
    sdkDigest,
    'b9967ca4d2d855b0f67338049b9522aae53aa2211c70bfa482dd659917715a13',
    'SDK examples changed. Review the new cohort before executing or sharing.',
);
// The dispatch token pins the protocol as well as the SDK examples.
const sourcesOfStudy = [
    './catalog.cjs',
    './verify.cjs',
    './run.cjs',
    './report.cjs',
    '../hard/solvers.cjs',
    '../hard/stream.cjs',
    '../../src/utils/ai/gateway/completionPolicy.cjs',
    'openai',
    '../../src/utils/ai/gateway/structuredRepair.cjs',
    '../../src/utils/ai/gateway/transportDeadline.cjs',
    '../../src/utils/ai/codex/codexCli.js',
    '../../src/utils/plugins/security/pluginAssistantIsolation.js',
    '../../src/utils/ai/providers/openRouterProvider.cjs',
    '../../tests/evaluation/openRouter.js',
    '../../tests/longitudinal/adaptive/protocol.json',
];
const fingerprint = digest(
    JSON.stringify([
        sdk,
        sdkDigest,
        ts.version,
        ...sourcesOfStudy.map((file) => digest(fs.readFileSync(require.resolve(file)))),
    ]),
);
const entries = paths.filter((p) => /^\d\d-[^/]+(?:\/index)?\.ts$/.test(p));
const plugins = entries.filter((p) => /export default class |extends FDO_SDK/.test(sources[p]));

// Private mutations. A second valid implementation and a plausible wrong
// implementation exercise behavior grading separately from textual equality.
const seeds = [
    [
        '02',
        '02-interactive-plugin.ts',
        'state',
        'An increment click lowers the counter.',
        'this.counter++;',
        'this.counter -= 1;',
        'this.counter += 1;',
        'this.counter += 2;',
    ],
    [
        '03',
        '03-persistence-plugin.ts',
        'storage',
        'The selected theme disappears after reopening with persistent storage available.',
        'this.preferenceStore.set(this.KEYS.USER_THEME, data.theme);',
        'this.tempStore.set(this.KEYS.USER_THEME, data.theme);',
        'this.preferenceStore.set(this.KEYS.USER_THEME, String(data.theme));',
        'this.preferenceStore.set(this.KEYS.USER_THEME, "light");',
    ],
    [
        '11',
        '11-hosts-manager-plugin/HostsLogic.ts',
        'selection',
        'Disabled environments appear in the list sent for Apply.',
        '.filter(e => e.active)',
        '.filter(e => !e.active)',
        '.filter(e => e.active === true)',
        '.filter(() => true)',
    ],
    [
        '13',
        '13-service-content-hub-plugin.ts',
        'pagination',
        'Continuation breaks on mixed-case cursors.',
        'return String((input as { cursor: string }).cursor).trim();',
        'return String((input as { cursor: string }).cursor).trim().toLowerCase();',
        'return (input as { cursor: string }).cursor.trim();',
        'return String((input as { cursor: string }).cursor).trim().toUpperCase();',
    ],
    [
        '19',
        '19-shared-logic-provider.ts',
        'cancellation',
        'Cancelling the shared request leaves the remote check running.',
        'const signal = context?.signal ?? this.signal;',
        'const signal = this.signal;',
        'const signal = context?.signal || this.signal;',
        'const signal = new AbortController().signal;',
    ],
    [
        '20',
        '20-shared-logic-consumer.ts',
        'service',
        'The consumer cannot reach the installed version of the website status provider.',
        "name:'website-availability',version:1",
        "name:'website-availability',version:2",
        "name:'website-availability',version:0x1",
        "name:'website-availability',version:3",
    ],
    // Each second mutation exercises a different statement or method.
    [
        '02b',
        '02-interactive-plugin.ts',
        'state',
        'One decrement skips a counter value.',
        'this.counter--;',
        'this.counter -= 2;',
        'this.counter -= 1;',
        'this.counter -= 3;',
    ],
    [
        '03b',
        '03-persistence-plugin.ts',
        'storage',
        'Disabling notifications does not survive reopening.',
        'if (data.notificationsEnabled !== undefined) {',
        'if (data.notificationsEnabled) {',
        'if (typeof data.notificationsEnabled === "boolean") {',
        'if (data.notificationsEnabled === true) {',
    ],
    [
        '11b',
        '11-hosts-manager-plugin/HostsLogic.ts',
        'selection',
        'Disabling an active environment leaves it enabled.',
        'env.active = !env.active;',
        'env.active = true;',
        'env.active = env.active === false;',
        'env.active = false;',
    ],
    [
        '13b',
        '13-service-content-hub-plugin.ts',
        'pagination',
        'Nested page tokens disappear when reading a response.',
        'return page.nextCursor.trim();',
        'return String(page.nextCursor.length);',
        'return String(page.nextCursor).trim();',
        'return page.nextCursor.toLowerCase();',
    ],
    [
        '19b',
        '19-shared-logic-provider.ts',
        'service',
        'A failed HTTP response is reported as available.',
        'available:response.ok',
        'available:true',
        'available:Boolean(response.ok)',
        'available:!response.ok',
    ],
    [
        '20b',
        '20-shared-logic-consumer.ts',
        'service',
        'Caller loses the specific service error returned by the provider.',
        "code:code || 'SERVICE_ERROR'",
        "code:'SERVICE_ERROR'",
        "code:code ? code : 'SERVICE_ERROR'",
        "code:'UNAVAILABLE'",
    ],
];
const cases = seeds.map(([id, file, category, symptom, original, mutation, alternative, wrong]) => {
    const example = id.slice(0, 2);
    const source = sources[file];
    assert.equal(source.split(original).length, 2);
    const include = paths.filter((p) => p.startsWith(example + '-') && (!p.startsWith('13-') || p === file));
    if (example === '20') include.push('19-shared-logic-provider.ts');
    // Include imported local helpers for both review and repair. Keep the
    // file list identical across clean, defective and reference variants.
    for (const p of include) {
        if (!p.endsWith('.ts')) continue;
        for (const { fileName } of ts.preProcessFile(sources[p]).importedFiles) {
            if (!fileName.startsWith('.')) continue;
            const name = path.posix.join(path.posix.dirname(p), fileName);
            const dependency = [name, name + '.ts', name + '/index.ts'].find((key) => Object.hasOwn(sources, key));
            assert.ok(dependency, 'Unresolved local SDK dependency');
            if (!include.includes(dependency)) include.push(dependency);
        }
    }
    const files = Object.fromEntries(include.map((p) => [p, sources[p]]));
    function variant(value) {
        return { ...files, [file]: source.replace(original, () => value) };
    }
    assert.equal(variant(mutation)[file].split(mutation).length, 2);
    return {
        id,
        example,
        file,
        category,
        symptom,
        original,
        mutation,
        alternative,
        wrong,
        clean: files,
        broken: variant(mutation),
        variants: [original, alternative, wrong, mutation].map(variant),
    };
});

// Check in-memory overlays against the installed declarations. Never write
// into node_modules or resolve the example tsconfig against unpublished src.
function typecheck(files = {}) {
    const options = {
        target: ts.ScriptTarget.ES2020,
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        experimentalDecorators: true,
        emitDecoratorMetadata: true,
        isolatedModules: true,
        skipLibCheck: true,
        strict: true,
        noEmit: true,
        types: ['node'],
        lib: ['lib.es2020.d.ts', 'lib.dom.d.ts'],
    };
    const host = ts.createCompilerHost(options);
    const get = host.getSourceFile.bind(host);
    host.getSourceFile = (name, ...args) => {
        const key = path.relative(dir, name).split(path.sep).join('/');
        return Object.hasOwn(files, key)
            ? ts.createSourceFile(name, files[key], options.target, true)
            : get(name, ...args);
    };
    const roots = (
        Object.keys(files).length ? Object.keys(files).filter((p) => p.endsWith('.ts')) : entries
    ).concat('styles.d.ts');
    const program = ts.createProgram(
        roots.map((p) => path.join(dir, p)),
        options,
        host,
    );
    return ts.getPreEmitDiagnostics(program).map((d) => d.code);
}
module.exports = { cases, entries, plugins, fingerprint, sdkDigest, sdk, typecheck };
