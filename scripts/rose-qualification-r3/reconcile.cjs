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
            for (const key of [
                'bytes',
                'model',
                'effort',
                'contract',
                'check',
                'sdk',
                'full',
                'focused',
                'decimal',
            ])
                assert.equal(row[key], receipt[key]);
            assert.equal(receipt.effort, 'medium');
            assert(
                receipt.sdk &&
                    receipt.contract &&
                    (i === 0 ? receipt.full : receipt.focused && receipt.decimal && receipt.check),
            );
            assert(fs.existsSync(dir + '/launch' + row.dispatch));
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
    // Keep individually attributable evidence even when the aggregate is incomplete.
    const observed = new Map();
    for (const { diagnostic: d } of report.lifecycle)
        for (const row of d?.responses || []) {
            assert(d.attempt && rows[row.dispatch - 1]);
            const item = { attempt: d.attempt, ...row };
            const previous = observed.get(row.dispatch);
            if (previous) assert.deepEqual(previous, item);
            else observed.set(row.dispatch, item);
        }
    const launches = new Map();
    if (cli) {
        assert.equal(report.execEvents.length, rows.length);
        assert.equal(report.meter.launches, rows.length);
        for (const { diagnostic: d } of report.lifecycle)
            for (const l of d?.launches || []) {
                const wire = rows[l.dispatch - 1],
                    event = report.execEvents[l.dispatch - 1];
                assert(
                    wire &&
                        event &&
                        event.launch === l.id &&
                        event.requestedModel === wire.model &&
                        event.effort === wire.effort,
                );
                const previous = launches.get(l.id);
                if (previous) {
                    assert.equal(previous.attempt, d.attempt);
                    if (previous.status !== 'launched') {
                        if (l.status === 'launched') continue;
                        for (const key of Object.keys(l))
                            if (key !== 'review' || previous.review) assert.equal(previous[key], l[key]);
                    }
                } else assert.equal(l.status, 'launched');
                launches.set(l.id, { ...previous, attempt: d.attempt, ...l });
            }
        assert.equal(launches.size, rows.length);
        for (const { id, dispatch, status, input, output, review } of launches.values()) {
            if (status === 'completed') {
                const row = observed.get(dispatch);
                assert(
                    row &&
                        row.attempt === launches.get(id).attempt &&
                        row.input === input &&
                        row.output === output,
                );
            } else assert(!observed.has(dispatch) && !review && status === 'interrupted');
            if (review) {
                assert.equal(report.review.responseId, id);
                assert.equal(report.review.revision, review);
                assert(
                    report.lastDiagnostic.revisions.some(
                        (f) =>
                            f.launch === id &&
                            f.decoded &&
                            f.decoded === f.normalized &&
                            f.normalized === f.staged,
                    ),
                );
            }
        }
    }
    return {
        ...summary,
        observedResponses: [...observed.values()],
        ...(cli && { launches: [...launches.values()], resolvedModel: null }),
        mockDispatches,
        mockPosts: cli ? 0 : mockDispatches,
        mockExec: cli ? mockDispatches : 0,
    };
};
