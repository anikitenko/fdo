'use strict';
const fs = require('node:fs'),
    assert = require('node:assert/strict');
const { read } = require('./pair.cjs');
const { digest, file } = require('./verify.cjs');
const lifecycle = require('../rose-terra-v4/lifecycle.cjs');
const reconcile = require('../rose-qualification-r3/reconcile.cjs');
const pins = require('./evidence/verify.json'),
    guide = require('../rose-terra-v4-r2/approval.json');
function reconcileReport(report, dir) {
    const reconciled = reconcile.fromDisk(report, dir);
    if (report.mode !== 'live') return reconciled;
    // R3 counted mocks. Never describe a real reservation as mock traffic
    // or proof of a delivered inference.
    const { mockDispatches, mockPosts, mockExec, ...evidence } = reconciled;
    return { ...evidence, postAttempts: mockPosts, processStarts: mockExec, physicalInference: null };
}
function audit(dir, root) {
    const r = read(dir + '/report.json'),
        slot = read(dir + '/claim.json');
    const cli = slot.arm === 'astra',
        mock = r.mode !== 'live',
        calls = r.calls,
        model = cli ? 'gpt-6.3-astra' : 'gpt-6-luna';
    assert.equal(r.id, slot.id);
    assert.equal(slot.approval, require('./authority.cjs').sealed());
    assert.equal(slot.id, require('./authority.cjs').id);
    assert.equal(r.provider, cli ? 'codex-cli' : 'openai');
    assert.equal(r.model, model);
    assert.equal(r.base, pins.commit.sha);
    assert.deepEqual(r.pin.build, pins.build);
    assert.equal(r.pin.suite, pins.suite);
    assert.equal(r.pin.driver, file(__dirname + '/editor.cjs'));
    assert.equal(r.pin.broker, file(__dirname + (cli ? '/astra.cjs' : '/luna.cjs')));
    assert(
        r.cleaned &&
            !r.unapproved &&
            !r.journal.dropped &&
            !r.retry &&
            !r.unassistedModelVerified &&
            r.cost === null,
    );
    assert.deepEqual(r.lifecycle, lifecycle.read(root, dir));
    assert.equal(r.journal.written, r.lifecycle.length);
    r.lifecycle.forEach((e, i) => assert.equal(e.sequence, i + 1));
    assert.deepEqual(r.reconciliation, reconcileReport(r, dir));
    assert.equal(r.physicalInference, mock ? 0 : null);
    assert(!r.rendererErrors);
    if (!r.metadata) assert(r.restored && r.protectedUnchanged);
    assert(calls >= 0 && calls <= 2);
    const denied = fs.existsSync(dir + '/refused.json') ? read(dir + '/refused.json').reason : null;
    const files = fs.readdirSync(dir);
    const count = (re) => files.filter((x) => re.test(x)).length;
    assert.equal(count(/^admit-\d+.json$/), calls);
    assert.equal(count(/^debit-\d+.json$/), cli ? 0 : calls);
    assert.equal(count(/^exec-\d+.json$/), cli ? calls : 0);
    assert.equal(count(/^started-\d+.json$/), cli ? calls : 0);
    assert.equal(count(/^launch\d+$/), cli ? calls : 0);
    assert(!files.includes('overflow'));
    assert.equal(r.reservations, calls + Number(!cli) + Number(denied === 'guide' && !calls));
    assert.equal(r.dispatches, calls + Number(!cli && denied === 'guide' && !calls));
    const tags = new Set(),
        receipts = [];
    for (let n = 1; n <= calls; n++) {
        const a = read(dir + '/admit-' + n + '.json'),
            b = read(dir + (cli ? '/exec-' : '/debit-') + n + '.json');
        assert(a.dispatch === n && a.id === slot.id && a.arm === slot.arm && a.host === n + Number(!cli));
        assert(a.at >= slot.start && a.at <= slot.deadline && a.approvedAtEvent < a.contextAtEvent);
        assert(guide.guideHashes.includes(a.guide) && a.fingerprint === guide.guideFingerprint);
        assert(a.sdk && a.regression && a.checkpoint === (n === 1 ? 'propose' : 'recover'));
        assert(
            a.bytes > 0 && a.bytes <= 96000 && Math.ceil(a.bytes / 3) + a.output <= 32768 && a.output <= 8192,
        );
        assert(
            !tags.has(a.tag) && b.tag === a.tag && b.dispatch === n && b.at >= a.at && b.at <= slot.deadline,
        );
        tags.add(a.tag);
        assert(b.model === model && b.effort === 'medium');
        if (cli) {
            const launch = read(dir + '/started-' + n + '.json'),
                exit = read(dir + '/exit-' + n + '.json');
            assert(launch.at >= b.at && launch.tag === a.tag && exit.at >= launch.at);
            if (!mock) assert.equal(b.binary, pins.cli.sha256);
            assert.equal(r.meter.executions[n - 1].bytes, b.stdinBytes);
            assert.deepEqual(read(dir + '/dispatch' + n), b.wire);
            assert.equal(b.wire.bytes, b.stdinBytes);
            const l = r.reconciliation.launches[n - 1];
            assert.equal(l.dispatch, n);
            if (l.status === 'completed') assert.equal(exit.code, 0);
            receipts.push({ ordinal: n, exec: true, physical: null, resolved: null, usage: l });
        } else {
            assert(b.reserve === 47626 && b.reservedMicros === n * 47626 && b.reservedMicros <= 100000);
            const t = dir + '/terminal-' + n + '.json',
                receipt = fs.existsSync(t) ? read(t) : null;
            if (receipt) {
                const u = r.reconciliation.observedResponses.find((x) => x.dispatch === n);
                assert(
                    receipt.tag === a.tag &&
                        receipt.dispatch === n &&
                        receipt.at >= b.at &&
                        receipt.status === 200,
                );
                assert(
                    receipt.tier === 'default' && receipt.effort === 'medium' && receipt.resolved === model,
                );
                assert(u && u.input === receipt.input && u.output === receipt.output);
            }
            receipts.push({ ordinal: n, reserved: b.reserve, receipt });
        }
    }
    if (r.verified) {
        assert(
            !denied &&
                (mock ? r.mockVerified : r.success) &&
                r.publicPassed === 17 &&
                r.freshPrivateCases === 407,
        );
        assert(r.review.ready && r.review.independent && !r.review.localEdit && !r.review.search?.selected);
        assert.equal(r.review.receipt.revision, pins.contract);
        assert.equal(
            r.review.receipt.groups.filter((g) => g.status === 'passed').reduce((n, g) => n + g.count, 0),
            407,
        );
        assert(r.preflight && r.grid && r.signedPairs.before === 80802 && r.signedPairs.after === 80802);
        assert(r.appliedMatchesApproval && r.protectedVersionsUnchanged && r.liveGuideBytesMatch);
        assert(guide.guideHashes.includes(r.selectedGuideHash));
        assert.equal(r.reconciliation.completedResponses, calls);
        assert.equal(r.review.observations.length, calls);
        assert(r.stages.includes('Reopened with historical evidence'));
        const f = r.lastDiagnostic.revisions.find((f) => f.approvedIndex === 1);
        assert(
            f.origin === 'provider' &&
                !f.restored &&
                !f.local &&
                f.decoded &&
                f.decoded === f.normalized &&
                f.decoded === f.staged,
        );
        if (cli)
            assert(
                f.launch === r.review.responseId &&
                    r.reconciliation.launches.at(-1).review === r.review.revision,
            );
        else assert(receipts.every((x) => x.receipt));
        if (!mock) {
            const consent = read(dir + '/apply.json');
            assert.deepEqual(consent, { ...read(dir + '/review.json'), approve: true });
            assert.equal(consent.staged, r.review.receipt.staged);
        }
    } else if (!r.metadata)
        assert(!r.unapproved && (r.versionsUnchanged || r.stages.includes('Apply approved')));
    return {
        report: file(dir + '/report.json'),
        status: r.verified
            ? 'verified'
            : r.metadata && r.setup === 'metadata' && !denied && !calls
              ? 'metadata'
              : r.stop || 'interrupted',
        calls,
        host: r.reservations,
        denied,
        receipts,
        actualCost: null,
        unassisted: false,
    };
}
module.exports = { audit, reconcileReport };
