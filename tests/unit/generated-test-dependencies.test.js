import {failingTestImports} from '../../src/utils/plugins/validation/generatedTestDependencies';
const source = `import {it} from 'node:test';
import {analyzeHtml} from './html';
import {formatJson} from './json';
import {fixture} from './fixtures';
const helper = () => analyzeHtml(fixture);
it('HTML', () => { helper(); });
it('JSON', () => { formatJson('{}'); });`;
test('follows callback helpers and fixtures without unrelated imports', () => {
    expect([...failingTestImports(source, [6])].sort()).toEqual(['./fixtures', './html']);
    expect([...failingTestImports(source, [7])]).toEqual(['./json']);
});
test('unmapped locations and mutable hook state use the conservative fallback', () => {
    expect(failingTestImports(source, [99])).toBeNull();
    expect(failingTestImports(`import {it} from 'node:test';\nlet value; value = 2;\nit('state', () => value);`, [3])).toBeNull();
});

test('traces dynamic local imports used by the failing callback only', () => {
    const code = `import test from 'node:test';
const load = async () => import('./actions');
test('click', async () => { await load(); require('./render'); });
test('other', async () => { await import('./other'); });`;
    expect([...failingTestImports(code, [3])].sort()).toEqual(['./actions', './render']);
});
