const ts = require('registry-typescript');
const path = require('node:path');
const { cases } = require('./private/cases.cjs');
const options = {
    strict: true,
    noUncheckedIndexedAccess: true,
    exactOptionalPropertyTypes: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.CommonJS,
    types: [],
    skipLibCheck: true,
    lib: ['lib.es2022.d.ts'],
};
const base = ts.createCompilerHost(options);
const libraries = new Map();
const cache = new WeakMap();

// A model can wire two existing ports only. Never evaluate its text or
// interpolate unchecked names. The call and import are materialized locally.
function patch(task, edit) {
    if (!edit || Object.keys(edit).sort().join() !== 'field,operation') return null;
    const slot = task.slots.find((x) => x.name === edit.field);
    const port = task.ports.find((x) => x.name === edit.operation);
    if (!slot || !port) return null;
    const files = { ...task.files };
    const adapter = task.name + 'Adapter.ts',
        caller = task.name + '.ts';
    files[adapter] = files[adapter].replace('return JSON.stringify(event);', 'return event.' + slot.name + ';');
    const call = port.name + '(' + (task.side === 'B' ? 'read(event.data)' : 'read(event)') + ',log)';
    const metadata = task.category === 'toolchain' && task.topic === 'optional metadata';
    files[caller] = files[caller]
        .replace('import {legacy} from "./legacy";', 'import { ' + port.name + ' } from "./client";')
        .replace(
            /return legacy\(.*;/,
            metadata
                ? 'const envelope:import("./client").Meta=' + call + '; return JSON.stringify(envelope);'
                : 'return ' + call + ';',
        );
    return files;
}
function compile(files) {
    const emitted = {};
    const host = {
        ...base,
        getCurrentDirectory: () => '/',
        getSourceFile(name, version) {
            const file = path.basename(name);
            if (Object.hasOwn(files, file)) return ts.createSourceFile(name, files[file], version, true);
            if (!/^lib\.[\w.]+\.d\.ts$/.test(file)) return;
            if (!libraries.has(file)) libraries.set(file, base.getSourceFile(name, version));
            return libraries.get(file);
        },
        fileExists: (name) => Object.hasOwn(files, path.basename(name)),
        writeFile: (name, text) => {
            emitted[path.basename(name, '.js')] = text;
        },
    };
    const program = ts.createProgram(
        Object.keys(files).map((f) => '/' + f),
        options,
        host,
    );
    const failure = ts.getPreEmitDiagnostics(program)[0];
    if (failure) return { failure: 'TS' + failure.code };
    program.emit();
    const modules = new Map();
    const load = (name) => {
        const id = name.replace(/^\.\//, '');
        if (!Object.hasOwn(emitted, id)) throw Error('Unexpected dependency');
        if (!modules.has(id)) {
            const exports = {};
            modules.set(id, exports);
            // All emitted code originates from checked-in TypeScript templates.
            new Function('exports', 'require', emitted[id])(exports, load);
        }
        return modules.get(id);
    };
    return { load };
}
function grade(task, edit, { fresh = false } = {}) {
    const files = edit === undefined ? task.files : patch(task, edit);
    if (!files) return 'invalid binding';
    if (!cache.has(task)) cache.set(task, new Map());
    const key = JSON.stringify(files);
    if (!fresh && cache.get(task).has(key)) return cache.get(task).get(key);
    const { load, failure } = compile(files);
    if (failure) {
        cache.get(task).set(key, failure);
        return failure;
    }
    const { dispatch } = load(task.name);
    let result = 'pass';
    for (const { inputs, before, expected, after } of cases(task)) {
        const log = [...before];
        try {
            const actual = inputs.map((values) => {
                const event = Object.fromEntries(task.names.map((name, i) => [name, values[i]]));
                return dispatch(task.side === 'B' ? { data: event } : event, log);
            });
            if (JSON.stringify(log) !== JSON.stringify(after)) result = 'state invariant';
            else if (JSON.stringify(actual) !== JSON.stringify(expected)) result = 'output contract';
        } catch {
            result = 'runtime exception';
        }
        if (result !== 'pass') break;
    }
    cache.get(task).set(key, result);
    return result;
}
// Counterfactual examples use only the trusted public client and fixed
// synthetic inputs. Never sample the hidden oracle or grade another edit.
function publicBehavior(task, inspect) {
    const { load, failure } = compile({ 'client.ts': task.files['client.ts'] });
    if (failure) return;
    const client = load('client');
    const before = ['31', 'held'];
    const inputs = ['17', 'MiX ed/002'];
    const sample = (name, key, initial = before) => {
        const log = [...initial];
        try {
            const value = client[name](key, log);
            return { returned: value === undefined ? { missing: true } : value, after: log };
        } catch {
            return { threw: true, after: log };
        }
    };
    inspect?.(sample);
    const operations = Object.keys(client)
        .sort()
        .map((name) => ({ name, samples: inputs.map((key) => sample(name, key)) }));
    // Fixed examples can alias distinct behaviors (e.g. a signed and an
    // absolute adjustment on positive inputs). Probe boundary values and
    // public dictionary keys. Retain only traces that split a tied pair.
    const signatures = operations.map((row) => JSON.stringify(row.samples));
    const keys = new Set(['', '-2', '0', '1', 'true', '2001-05-03T23:30:00-04:00']);
    const ast = ts.createSourceFile('client.ts', task.files['client.ts'], options.target);
    for (const statement of ast.statements) {
        if (!ts.isVariableStatement(statement)) continue;
        for (const { initializer } of statement.declarationList.declarations) {
            if (!initializer || !ts.isObjectLiteralExpression(initializer)) continue;
            for (const { name } of initializer.properties) if (name && ts.isIdentifier(name)) keys.add(name.text);
        }
    }
    const distinctions = [];
    for (const key of keys) {
        if (new Set(signatures).size === operations.length) break;
        const samples = operations.map((row) => sample(row.name, key));
        const next = signatures.map((s, i) => s + '\n' + JSON.stringify(samples[i]));
        if (new Set(next).size === new Set(signatures).size) continue;
        distinctions.push({ key, samples });
        signatures.splice(0, signatures.length, ...next);
    }
    return { inputs, before, operations, distinctions };
}
// Run both the adapter and caller, changing one binding at a time. Distinct
// public keys expose field choice. A replay exposes state changes on retries.
function probe(task, edit, event, before) {
    const files = patch(task, edit);
    if (!files) throw Error('Undeclared probe');
    const { load, failure } = compile(files);
    if (failure) return { ...edit, failure };
    return { ...edit, replay: exercise(task, load(task.name).dispatch, event, before) };
}
function exercise(task, dispatch, event, before) {
    const log = [...before];
    const replay = [];
    for (let i = 0; i < 2; i++) {
        try {
            const value = dispatch(task.side === 'B' ? { data: event } : event, log);
            replay.push({ returned: value === undefined ? { missing: true } : value, after: [...log] });
        } catch {
            replay.push({ threw: true, after: [...log] });
            break;
        }
    }
    return replay;
}
// Run only the submitted binding, never alternative edits or private cases.
function fieldInfluence(task, edit) {
    const { traceField } = require('../../src/utils/ai/gateway/fieldRole.cjs');
    const files = patch(task, edit);
    if (!files) return;
    const { load } = compile(files);
    if (load)
        return traceField(
            task.slots.map((s) => s.name),
            (event) => exercise(task, load(task.name).dispatch, event, ['held']),
        );
}
module.exports = { grade, patch, publicBehavior, probe, fieldInfluence };
