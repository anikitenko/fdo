/** @jest-environment node */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {extractFdoCapabilities} from '../../src/utils/plugins/publishing/registryPolicy/fdo-capabilities';
import {load} from 'js-yaml';
import {localCodexSkills} from '../../src/utils/ai/codex/localCodexSkills';
import {PLUGIN_TEMPLATES} from '../../src/utils/plugins/authoring/pluginTemplateCatalog';

const sensitiveContent = /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----|ghp_[A-Za-z0-9]{36}|AKIA[0-9A-Z]{16}/;
const toolkit = path.resolve('plugin-development');
const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'fdo-toolkit-'));
afterAll(() => fs.rmSync(workspaceRoot, {recursive: true, force: true}));

function cli(...args) {
    const result = spawnSync(process.execPath, [path.resolve('dist/cli/fdo.cjs'), '--json', ...args], {
        encoding: 'utf8', timeout: 60000,
    });
    if (result.status !== 0) throw new Error(result.stderr || result.stdout || String(result.error));
    return JSON.parse(result.stdout).data;
}

test('official skill passes the desktop importer and matches the pinned tools', async () => {
    const skills = await localCodexSkills(path.join(toolkit, 'skills'));
    const skill = skills.find(item => item.file.startsWith(toolkit + path.sep));
    expect(skill.name).toBe('fdo-plugin-development');
    const {metadata} = load(skill.content.split('---')[1]);
    expect(metadata.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(metadata).toMatchObject(cli('--version'));
});

test('toolkit Markdown references resolve and contains only instruction files', () => {
    for (const name of fs.readdirSync(toolkit, {recursive: true})) {
        const file = path.join(toolkit, name);
        if (fs.statSync(file).isDirectory()) continue;
        expect(name).toMatch(/\.md$/);
        const source = fs.readFileSync(file, 'utf8');
        expect(source).not.toMatch(sensitiveContent);
        for (const [, target] of source.matchAll(/\]\(([^)]+)\)/g)) {
            expect(fs.existsSync(path.resolve(path.dirname(file), target))).toBe(true);
        }
    }
});

const privileges = {
    api: ['system.network', 'system.network.https', 'system.network.scope.public-web-secure'],
    ai: ['system.ai', 'system.ai.request'],
    ssh: ['ssh.use', 'ssh.exec', 'ssh.profiles.list', 'secrets.use', 'secrets.consume'],
    gitSsh: ['system.process.exec', 'system.process.scope.git', 'ssh.use', 'ssh.exec', 'secrets.use', 'secrets.consume'],
};

test.each(PLUGIN_TEMPLATES)('$value passes CLI validation, build and tests with reviewed grants', ({value, registryWarning}) => {
    const workspace = path.join(workspaceRoot, value);
    const {files} = cli('init', workspace, '--template', value, '--name', 'toolkit-example-' + value.toLowerCase());
    const report = cli('validate', workspace);
    expect(report.compatibility.status).toBe('compatible');
    const expected = [...(privileges[value] || [])].sort();
    const sources = new Map(files.map(name => [name, fs.readFileSync(path.join(workspace, name), 'utf8')]));
    for (const [name, source] of sources) {
        expect(name).not.toMatch(/(^|[/\\])(\.env(\..*)?|id_(rsa|ed25519)|[^/]+\.(pem|p12|key))$/i);
        expect(source).not.toMatch(sensitiveContent);
    }
    expect(extractFdoCapabilities(sources, report.source).sort()).toEqual(expected);
    if (report.capabilities !== null) expect(report.capabilities.sort()).toEqual(expected);
    if (!registryWarning) expect(cli('validate', workspace, '--publishing').valid).toBe(true);
    else expect(sources.get('README.md')).toContain(registryWarning);
    expect(fs.existsSync(cli('compile', workspace).destination)).toBe(true);
    const {results} = cli('test', workspace);
    expect(results.length).toBeGreaterThan(0);
    expect(results.every(test => test.passed && !test.skipped)).toBe(true);
}, 120000);
