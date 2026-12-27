'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const fields = ['input', 'output', 'cached', 'cacheWrite', 'reasoning'];
function sameRevision(a, b) {
    if (
        !a?.epoch ||
        !a.attempt ||
        a.attempt !== b?.attempt ||
        a.epoch !== b.epoch ||
        !a.revision ||
        !b.revision
    )
        return null;
    return a.revision === b.revision;
}

// A response can appear in multiple rounds and epochs. A dispatch belongs to
// one attempt, regardless of the epoch used to tag that attempt's files.
function reconcile(events, debits) {
    const ids = debits.map((d) => d.dispatch);
    assert.deepEqual(
        ids,
        Array.from({ length: debits.length }, (_, i) => i + 1),
    );
    assert(ids.length <= 2);
    const attempts = new Set(),
        responses = new Map(),
        comparisons = [];
    let conflict = false;
    for (const { diagnostic: d } of events || []) {
        if (!d) continue;
        for (const u of d.responses || []) {
            if (!d.attempt || !ids.includes(u.dispatch)) {
                conflict = true;
                continue;
            }
            attempts.add(d.attempt);
            const key = d.attempt + '/' + u.dispatch;
            const row = responses.get(key) || { dispatch: u.dispatch, actualCost: null };
            for (const field of fields) {
                const n = u[field];
                if (n != null && row[field] != null && n !== row[field]) conflict = true;
                row[field] ??= n ?? null;
            }
            responses.set(key, row);
        }
        if (!d.dispatch || !ids.includes(d.dispatch)) continue;
        for (const f of d.revisions || []) {
            const tag = (revision) => ({ attempt: d.attempt, epoch: d.epoch, revision });
            comparisons.push({
                dispatch: d.dispatch,
                approvedIndex: f.approvedIndex,
                decodedNormalized: sameRevision(tag(f.decoded), tag(f.normalized)),
                normalizedStaged: sameRevision(tag(f.normalized), tag(f.staged)),
            });
        }
    }
    const available = !conflict && attempts.size === 1 && responses.size === ids.length;
    const rows = available ? [...responses.values()].sort((a, b) => a.dispatch - b.dispatch) : null;
    const totals = Object.fromEntries(
        fields.map((k) => [
            k,
            rows?.every((r) => r[k] != null) ? rows.reduce((sum, r) => sum + r[k], 0) : null,
        ]),
    );
    return {
        physicalPosts: ids.length,
        reservedMicros: debits.reduce((n, d) => n + d.reserve, 0),
        attribution: available ? 'available' : 'attribution-unavailable',
        usage: totals.input == null || totals.output == null ? 'unknown-usage' : 'reported',
        completedResponses: rows?.length ?? null,
        responses: rows,
        totals,
        actualCost: null,
        comparisons: available ? comparisons : [],
        verdict: null,
    };
}
function fromDisk(report, dir, prefix = '') {
    const names = fs
        .readdirSync(dir)
        .filter((n) => n.startsWith(prefix) && /^debit-\d+\.json$/.test(n.slice(prefix.length)))
        .sort();
    const debits = names.map((name, i) => {
        const d = JSON.parse(fs.readFileSync(path.join(dir, name)));
        assert.equal(name, prefix + 'debit-' + (i + 1) + '.json');
        assert.equal(d.reserve, 476256);
        assert.equal(d.reservedMicros, 476256 * (i + 1));
        assert.equal(d.bytes, report.meter.posts[i].bytes);
        assert.equal(d.dispatch, report.meter.posts[i].dispatch);
        return d;
    });
    assert.equal(report.meter.posts.length, debits.length);
    return reconcile(report.lifecycle, debits);
}
module.exports = { sameRevision, reconcile, fromDisk };
