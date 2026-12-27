const fs = require('node:fs');
const assert = require('node:assert/strict');
const { reconcile } = require('../rose-terra-v4-r2/reconcile.cjs');
exports.fromDisk = (report, dir) => {
    const cli = report.provider === 'codex-cli';
    const rows = cli ? report.meter.executions : report.meter.posts;
    assert.equal(
        fs.readdirSync(dir).filter((n) => /^(dispatch\d+|debit-\d+.json)$/.test(n)).length,
        rows.length,
    );
    const debits = rows.map((row, i) => {
        assert.equal(row.dispatch, i + 1);
        assert.equal(row.model, report.model);
        if (cli) {
            const receipt = JSON.parse(fs.readFileSync(dir + '/dispatch' + row.dispatch));
            for (const key of ['bytes', 'model', 'sdk', 'full', 'focused', 'decimal'])
                assert.equal(row[key], receipt[key]);
            return { ...row, reserve: 0 };
        }
        const d = JSON.parse(fs.readFileSync(dir + '/debit-' + row.dispatch + '.json'));
        assert.equal(d.reserve, 47626);
        assert.equal(d.reservedMicros, 47626 * row.dispatch);
        assert.equal(d.effort, 'medium');
        for (const k of Object.keys(d))
            if (!['at', 'status', 'reservedMicros'].includes(k)) assert.deepEqual(d[k], row[k]);
        return d;
    });
    const { physicalPosts: mockDispatches, ...summary } = reconcile(report.lifecycle, debits);
    return {
        ...summary,
        mockDispatches,
        mockPosts: cli ? 0 : mockDispatches,
        mockExec: cli ? mockDispatches : 0,
    };
};
