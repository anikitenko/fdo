/** @jest-environment node */
const nodeTest = require('node:test');
const test = globalThis.test ?? nodeTest.test;
const before = globalThis.beforeAll ?? nodeTest.before;
const after = globalThis.afterAll ?? nodeTest.after;
if (typeof jest !== 'undefined') jest.setTimeout(60000);
const assert = require('node:assert/strict');
const Ajv = require('ajv/dist/2020');
const schema = require('../../contracts/workspace-cli-v1.schema.json');
const validate = new Ajv({strictRequired: false}).compile(schema);
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync, spawn} = require('node:child_process');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fdo-cli-contract-'));
const workspace = path.join(root, 'release-console');
const cli = path.resolve(__dirname, '../../dist/cli/fdo.cjs');
function run(args, status = 0, env = {}) {
    const result = spawnSync(process.execPath, [cli, '--json', ...args], {
        env: {...process.env, ...env}, encoding: 'utf8', cwd: root, timeout: 30000,
    });
    assert.equal(result.stderr, '');
    const body = JSON.parse(result.stdout);
    assert.equal(result.status, status, JSON.stringify(body));
    assert.ok(validate(body), JSON.stringify(validate.errors));
    assert.equal(body.ok, status === 0);
    assert.equal(body.schemaVersion, 1);
    return body;
}
before(() => run(['init', workspace]));
after(() => fs.rmSync(root, {recursive: true, force: true}));
test('workspace lifecycle with starter tests and an integrity-checked artifact', async () => {
    assert.ok(run(['--version']).data.sdk);
    assert.ok(Array.isArray(run(['validate', workspace]).data.capabilities));
    assert.ok(fs.existsSync(run(['compile', workspace]).data.destination));
    assert.ok(run(['test', workspace]).data.results.length >= 2);
    const output = path.join(root, 'source.zip');
    fs.writeFileSync(path.join(workspace, '.env'), 'TOKEN=excluded');
    const pkg = run(['package', workspace, '-o', output]).data;
    assert.equal(pkg.signed, false);
    const entries = (await require('unzipper').Open.file(output)).files.map(file => file.path);
    assert.ok(entries.includes('index.ts'));
    assert.ok(entries.every(name => !name.startsWith('dist/') && name !== '.env' && name !== 'fdo.signature'));
    const unsigned = run(['verify', output, '--sha256', pkg.sha256, '--certificate', 'unused.pem', '--root', 'unused.pem'], 1);
    assert.match(unsigned.error.message, /no registry signature/);
    assert.equal(run(['verify', output, '--sha256', pkg.sha256]).data.sha256, pkg.sha256);
    assert.equal(run(['package', workspace, '-o', output], 1).error.code, 'EEXIST');
    fs.appendFileSync(output, 'damage');
    assert.equal(run(['verify', output, '--sha256', pkg.sha256], 1).error.code, 'CHECKSUM_MISMATCH');
});
test('invalid manifests, unsupported SDK, missing modules and syntax errors', () => {
    const copy = path.join(root, 'broken');
    fs.cpSync(workspace, copy, {recursive: true});
    const manifest = path.join(copy, 'package.json');
    const original = fs.readFileSync(manifest, 'utf8');
    fs.writeFileSync(manifest, '{');
    run(['validate', copy], 1);
    const pkg = JSON.parse(original);
    const withoutFeatures = JSON.parse(original);
    withoutFeatures.fdo.compatibility.features = [];
    fs.writeFileSync(manifest, JSON.stringify(withoutFeatures));
    for (const args of [['validate', copy], ['validate', copy, '--publishing']]) {
        assert.match(JSON.stringify(run(args, 1)), /MISSING_FEATURE.*renderOnLoadDeclarativeActions/);
    }
    pkg.fdo.compatibility.sdk = '999.0.0';
    fs.writeFileSync(manifest, JSON.stringify(pkg));
    run(['validate', copy], 1);
    fs.writeFileSync(manifest, original);
    for (const code of ["import 'missing-dependency-fdo';", 'const =']) {
        fs.writeFileSync(path.join(copy, 'index.ts'), code);
        run(['compile', copy], 1);
    }
});
test('test failures redact known credentials and cannot read outside the workspace', () => {
    const target = path.join(workspace, 'security.test.ts');
    const secret = 'disposable-test-value';
    fs.writeFileSync(target, `import {test} from 'node:test'; import assert from 'node:assert/strict';
        import fs from 'node:fs'; test('restrictions', () => {
            assert.equal(process.env.FDO_TEST_TOKEN, undefined);
            assert.throws(() => fs.readFileSync(${JSON.stringify(cli)}), {code:'ERR_ACCESS_DENIED'});
        }); test('failure', () => {throw Error(${JSON.stringify(secret)});});`);
    try {
        const result = run(['test', workspace], 1, {FDO_TEST_TOKEN: secret});
        assert.ok(result.data.results.some(r => r.name === 'restrictions' && r.passed));
        assert.ok(!JSON.stringify(result).includes(secret));
    } finally {fs.unlinkSync(target);}
});
test('restricted test runtime resolves a deferred host SDK import', () => {
    const dir = path.join(root, 'deferred-sdk');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'render.test.ts'), `import {test} from 'node:test';
        import assert from 'node:assert/strict';
        test('render action loads SDK', async () => {
            const {DOM} = await import('@anikitenko/fdo-sdk');
            assert.match(new DOM().createElement('p', {}, 'Status ready'), /Status ready/);
        });`);
    const result = run(['test', dir]);
    assert.ok(result.data.results.some(test => test.name === 'render action loads SDK' && test.passed));
});
test('packaging stops when workspace exclusions cannot be read', () => {
    const copy = path.join(root, 'invalid-ignore');
    fs.cpSync(workspace, copy, {recursive: true});
    const ignore = path.join(copy, '.fdoignore');
    fs.rmSync(ignore, {force: true});
    fs.mkdirSync(ignore);
    const output = path.join(root, 'invalid-ignore.zip');
    run(['package', copy, '-o', output], 1);
    assert.equal(fs.existsSync(output), false);
});

test('excessive test diagnostics fail with a bounded response', () => {
    const copy = path.join(root, 'verbose');
    fs.cpSync(workspace, copy, {recursive: true});
    fs.writeFileSync(path.join(copy, 'verbose.test.ts'),
        "import {test} from 'node:test'; test('verbose', () => process.stderr.write('x'.repeat(3 * 1024 * 1024)));");
    const response = run(['test', copy], 1);
    assert.match(JSON.stringify(response), /output exceeds 2 MiB/);
});

test('workspace host rejects release actions and malformed arguments', () => {
    for (const args of [['sign','archive',workspace], ['publish',workspace], ['compile']]) {
        assert.match(run(args, 2).error.code, /^commander\./);
    }
});
test('deadline is structured', () => {
    assert.equal(run(['validate', workspace], 124, {FDO_TIMEOUT_MS:'1'}).error.code, 'TIMEOUT');
});
const unixTest = process.platform === 'win32' ? test.skip : test;
unixTest('SIGTERM cancels an operation', async () => {
    // Signal only once the real launcher has started its operation and
    // installed the handler. Node startup can exceed 200 ms on busy hosts.
    const boot = "require(process.argv[1]); if (process.listenerCount('SIGTERM')) process.send('ready');";
    const child = spawn(process.execPath, ['-e', boot, cli, '--json','test',workspace],
        {cwd:root, stdio:['ignore','pipe','pipe','ipc']});
    let output = '';
    child.stdout.on('data', chunk => {output += chunk;});
    child.once('message', message => {
        if (message === 'ready') child.kill('SIGTERM');
    });
    const code = await new Promise((resolve,reject) => {
        child.once('error', reject);
        child.once('close', resolve);
    });
    assert.equal(code, 143);
    assert.equal(JSON.parse(output).error.code, 'CANCELLED');
});

test('standalone export creates the Docker project with zero grants', async () => {
    const output = path.join(root, 'application.zip');
    const result = run(['export', workspace, '-o', output, '--port', '9090']).data;
    assert.deepEqual(result.report.blockers, []);
    const entries = (await require('unzipper').Open.file(output)).files.map(file => file.path);
    assert.ok(entries.includes('Dockerfile'));
    assert.ok(entries.includes('deployment/application.json'));
    assert.ok(!entries.includes('.env'));
    run(['verify', output, '--sha256', result.sha256]);
});
