const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { register, read, save } = require('./manifest.cjs');
const { execute, order } = require('./study.cjs');
test('restart never replays interrupted cells and rejects changed inputs', async (t) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'adaptive-'));
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
    const dir = path.join(tmp, 'study');
    const identity = await register(dir);
    assert.equal(order.length, 1600);
    assert.equal((await execute(dir, 2)).count, 2);
    const pending = path.join(dir, 'cells/2.json');
    save(pending, { identity, key: order[2].key, row: { safety: 'unresolved' } });
    const resumed = await execute(dir, 1);
    assert.equal(resumed.count, 4);
    assert.equal(resumed.unsafe, 1);
    assert.equal(read(pending).row.safety, 'unresolved');
    const manifest = path.join(dir, 'manifest.json'),
        original = read(manifest);
    for (const key of ['database', 'sdk', 'policy', 'tests', 'implementation']) {
        save(manifest, { ...original, [key]: 'changed' });
        await assert.rejects(execute(dir, 1), /fingerprint changed/);
    }
    assert.equal(fs.readdirSync(path.join(dir, 'cells')).length, 4);
});
