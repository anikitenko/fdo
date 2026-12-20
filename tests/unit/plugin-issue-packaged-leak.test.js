/** @jest-environment node */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {PLUGIN_ISSUE_STORE_DIRNAME, pluginIssueStoreKeyParts} from '../../src/utils/persistence/pluginIssueContract';
import {openPluginIssueStore} from '../../src/utils/persistence/pluginIssueStore';

const fixture = JSON.parse(fs.readFileSync(
    path.join(process.cwd(), 'tests/fixtures/plugin-issues/packaged-leak.json'),
    'utf8',
));

function writeTree(root, files) {
    for (const [relative, content] of Object.entries(files)) {
        const target = path.join(root, relative);
        fs.mkdirSync(path.dirname(target), {recursive: true});
        fs.writeFileSync(target, content);
    }
}

function containsMarker(root, marker) {
    if (!fs.existsSync(root)) return false;
    const stack = [root];
    while (stack.length) {
        const current = stack.pop();
        const stat = fs.statSync(current);
        if (stat.isDirectory()) {
            for (const name of fs.readdirSync(current)) stack.push(path.join(current, name));
        } else if (fs.readFileSync(current, 'utf8').includes(marker)) {
            return true;
        }
    }
    return false;
}

test('packaged leak fixture names the host store and the forbidden artifact trees', () => {
    expect(fixture.schema).toBe(1);
    expect(fixture.marker).toBe('FDO_PLUGIN_ISSUE_LEAK_MARKER_7f3c9e2a');
    expect(fixture.storeDirname).toBe(PLUGIN_ISSUE_STORE_DIRNAME);
    expect(fixture.forbiddenTrees).toEqual(['generated-plugin', 'git-working-tree', 'published-artifact']);
    expect(fixture.allowedRelativeRoots).toEqual(['userData/plugin-issues']);
});

test('issue markers stay out of generated code, Git working trees and published artifacts', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fdo-plugin-issue-leak-'));
    try {
        const userData = path.join(root, 'userData');
        const generated = path.join(root, 'generated-plugin');
        const gitTree = path.join(root, 'git-working-tree');
        const published = path.join(root, 'published-artifact');
        writeTree(generated, {'index.ts': 'export const sum = (a, b) => a + b;\n', 'manifest.json': '{"name":"rose"}\n'});
        writeTree(gitTree, {'.git/HEAD': 'ref: refs/heads/main\n', 'index.ts': 'export const sum = (a, b) => a + b;\n'});
        writeTree(published, {'package/plugin.json': '{"name":"rose"}\n', 'package/index.ts': 'export {}\n'});

        const store = openPluginIssueStore(pluginIssueStoreKeyParts({
            pluginId: 'rose', home: generated, displayName: 'Rose Calculator',
        }), {userDataRoot: userData});
        await store.apply({op: 'create', commandId: 'leak-1', title: fixture.marker});
        await store.close?.();
        expect(containsMarker(path.join(userData, PLUGIN_ISSUE_STORE_DIRNAME), fixture.marker)).toBe(true);

        expect(containsMarker(generated, fixture.marker)).toBe(false);
        expect(containsMarker(gitTree, fixture.marker)).toBe(false);
        expect(containsMarker(published, fixture.marker)).toBe(false);
        expect(containsMarker(path.join(process.cwd(), 'src'), fixture.marker)).toBe(false);
        expect(containsMarker(path.join(process.cwd(), 'website'), fixture.marker)).toBe(false);
    } finally {
        fs.rmSync(root, {recursive: true, force: true});
    }
});
