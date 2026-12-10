import {test} from 'node:test';
import assert from 'node:assert/strict';
import {loadServiceStatus, readEnvironment} from './logic';
test('demo status reflects the selected environment', async () => { const result = await loadServiceStatus('staging'); assert.equal(result.mode, 'demo'); assert.equal(result.services[1].status, 'Maintenance'); assert.equal((await loadServiceStatus('production')).services[1].status, 'Healthy'); });
test('unsupported environments are rejected', () => { assert.throws(() => readEnvironment('unknown'), /Choose staging/); });
import {Render} from './render';
test('render contains accessible action targets and emits styles', () => {
    const html = Render('<Unsafe & name>');
    assert.match(html, /data-role="run"/); assert.match(html, /aria-live="polite"/);
    assert.ok(html.includes('&lt;Unsafe &amp; name&gt;')); assert.ok(!html.includes('<Unsafe & name>'));
    assert.match(html, /<style/); assert.ok(html.includes('#101820'));
});
