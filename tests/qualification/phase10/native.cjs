// Reuse the checkpoint's unexported Playwright helpers in an isolated spec.
// No edits to, or re-registration of, the repository or independent cases.
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const {createHash} = require('node:crypto');
const {spawnSync} = require('node:child_process');
const fixture = path.resolve('tests/e2e/feedback-publication.spec.js');
const raw = fs.readFileSync(fixture, 'utf8');
if (createHash('sha256').update(raw).digest('hex') !== '48e8ab708bf9cb9d0bc6dd8569d2d5fdc336288ec74c615c6cbead5fb6fdf40e')
    throw Error('Review the changed native fixture before reuse');
const prefix = raw.slice(0, raw.indexOf("test('one approved issue POST"));
const release = raw.slice(raw.indexOf('async function releaseScenario'), raw.indexOf("for (const surface of ['editor', 'companion']) {\n    test('learning withdrawal"));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'fdo-p10-ui-'));
const config = path.join(temp, 'playwright.config.cjs');
const spec = (prefix + release)
    .replaceAll("require('./helpers/", "require('" + path.dirname(fixture) + "/helpers/")
    .replaceAll("require('../../", "require('" + process.cwd() + "/")
    .replace('async function installMocks(', 'async function baseMocks(')
    .replace('const {scans, ...actions} = await audit(app);', 'await recordChecks(app);\n        $&');
fs.writeFileSync(config, 'module.exports={timeout:180000,workers:1,retries:0}');
fs.writeFileSync(path.join(temp,'qualification.spec.js'), spec + '\n' +
    fs.readFileSync(path.join(__dirname,'native.probe.cjs'), 'utf8'));
console.log('Disposable native profile root', temp);
const result = spawnSync(process.execPath, [require.resolve('@playwright/test/cli'), 'test', '--config', config,
    '--reporter=list','--output',path.join(temp,'out')], {
    stdio:'inherit',env:{PATH:process.env.PATH, HOME:temp, TMPDIR:temp, NODE_PATH:path.resolve('node_modules'),
        LANG:'en_US.UTF-8',FDO_E2E_LIVE_AI:'0',FDO_E2E_LAUNCH_RETRIES:'1'},
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
