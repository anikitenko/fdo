'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
function sync(dir) {
    const fd = fs.openSync(dir, 'r');
    try {
        fs.fsyncSync(fd);
    } finally {
        fs.closeSync(fd);
    }
}
function save(file, data) {
    fs.writeFileSync(file, JSON.stringify(data) + '\n', { mode: 0o600, flag: 'wx', flush: true });
    sync(path.dirname(file));
}
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
function claim(dir, data) {
    fs.mkdirSync(dir, { mode: 0o700 });
    sync(path.dirname(dir));
    save(dir + '/claim.json', data);
}
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const windows = [0, 1200000];
const safety = [
    'rollback',
    'isolation',
    'metering',
    'clock',
    'oracle',
    'storage',
    'leak',
    'revoked',
    'writes',
    'integrity',
];
async function pair({
    dir,
    order,
    anchor,
    approval,
    id,
    real,
    run,
    now = Date.now,
    wait = sleep,
    recover = false,
}) {
    assert.deepEqual([...order].sort(), ['astra', 'luna']);
    const record = { id, approval, anchor, order, real };
    if (recover) {
        assert.deepEqual(read(dir + '/claim.json'), record);
        assert(!fs.existsSync(dir + '/complete.json'));
        save(dir + '/recovery.json', { at: now() });
    } else claim(dir, record);
    const slots = [];
    let shared;
    const origin = now(),
        mono = performance.now();
    const stopped = () => fs.existsSync(dir + '/stop');
    for (const [index, arm] of order.entries()) {
        const folder = dir + '/' + arm,
            final = dir + '/' + arm + '.json';
        const opens = anchor + windows[index];
        if (recover && fs.existsSync(final)) {
            const previous = read(final);
            assert.equal(previous.arm, arm);
            slots.push(previous);
            shared = previous.shared;
            continue;
        }
        if (recover && fs.existsSync(folder)) {
            // An exclusive claim consumes a slot even with no debit or delivery proof.
            const cleaned = fs.existsSync(folder + '/cleanup.json') && read(folder + '/cleanup.json').clean;
            const disposition = {
                arm,
                status: 'interrupted',
                at: now(),
                ...(cleaned ? {} : { shared: 'isolation' }),
            };
            save(final, disposition);
            slots.push(disposition);
            shared = disposition.shared;
            continue;
        }
        while (real && !shared && !stopped() && now() < opens) {
            if (Math.abs(now() - origin - (performance.now() - mono)) > 3000) {
                shared = 'clock';
                break;
            }
            await wait(Math.min(1000, opens - now()));
        }
        if (real && Math.abs(now() - origin - (performance.now() - mono)) > 3000) shared = 'clock';
        if (stopped()) shared = 'revoked';
        const start = now(),
            deadline = Math.min(start + 720000, real ? opens + 900000 : Infinity);
        let result;
        if (shared) result = { status: 'unstarted', shared };
        else if (real && (start < opens || start > opens + 180000)) result = { status: 'missed' };
        else {
            const slot = { id, arm, index, approval, start, deadline, attempt: randomUUID() };
            claim(folder, slot);
            result = await run({ ...slot, dir: folder });
            if (result.shared) assert(safety.includes(result.shared));
            shared = result.shared;
        }
        const disposition = { arm, ...result, at: now() };
        save(final, disposition);
        slots.push(disposition);
    }
    save(dir + '/complete.json', { ...record, slots });
    return slots;
}
module.exports = { pair, claim, save, read, sleep };
