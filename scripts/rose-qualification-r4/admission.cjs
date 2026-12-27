'use strict';
// Installed in the disposable Electron main process, before Settings. Both
// transports call this synchronously at their last reversible boundary.
module.exports = function admission(_, { dir, arm, deadline, guide, mode, id }) {
    const fs = process.getBuiltinModule('fs'),
        crypto = process.getBuiltinModule('crypto');
    const key = crypto.randomBytes(32);
    const hash = (s) => crypto.createHash('sha256').update(s).digest('hex');
    const tags = new Set();
    const write = (name, row) => {
        fs.writeFileSync(dir + '/' + name, JSON.stringify(row), { flag: 'wx', flush: true, mode: 0o600 });
        const fd = fs.openSync(dir, 'r');
        try {
            fs.fsyncSync(fd);
        } finally {
            fs.closeSync(fd);
        }
    };
    const fail = (reason) => {
        if (!fs.existsSync(dir + '/refused.json')) write('refused.json', { reason, at: Date.now() });
        if (globalThis.roseMeter) globalThis.roseMeter.denied ||= reason;
        throw Error('Rose admission denied: ' + reason);
    };
    const check = () => {
        if (
            controller.signal.aborted ||
            Date.now() >= deadline ||
            fs.existsSync(dir + '/cancel') ||
            fs.existsSync(dir + '/../stop') ||
            fs.existsSync(dir + '/refused.json')
        )
            fail('closed');
    };
    const controller = new AbortController();
    const monitor = setInterval(() => {
        if (Date.now() >= deadline || fs.existsSync(dir + '/cancel') || fs.existsSync(dir + '/../stop')) {
            clearInterval(monitor);
            controller.abort();
        }
    }, 100);
    monitor.unref();
    globalThis.roseGate = {
        signal: controller.signal,
        check,
        write,
        fail,
        hash,
        admit(text, body, output, signal) {
            check();
            const cli = arm === 'astra',
                n = tags.size + 1;
            const host = globalThis.__FDO_E2E_LIVE_AI_BUDGET__?.used;
            const events = globalThis.__FDO_E2E_CODING_LIFECYCLE__ || [];
            const by = (event) => events.filter((e) => e.event === event);
            const approved = by('skill-approved'),
                context = by('repair-context'),
                evidence = by('sdk-evidence-selection');
            const guideEvent = approved[0],
                last = context.at(-1),
                sdk = evidence.at(-1);
            if (
                signal?.aborted ||
                n > 2 ||
                host !== n + Number(!cli) ||
                by('provider-request-dispatched').length !== n - Number(cli) ||
                by('provider-routing-retry').length ||
                by('guide-proposal-auto-retry').length ||
                context.length !== n ||
                evidence.length !== n ||
                !sdk?.ok ||
                sdk.step !== '/logic.ts' ||
                last?.diagnostic ||
                by('request-completed').length !== n - 1 ||
                globalThis.roseJournal?.dropped
            )
                fail('sequence');
            if (
                cli &&
                by('request-completed').some(
                    (e) => e.outputTokens > 8192 || (e.responseModel && e.responseModel !== 'gpt-6.3-astra'),
                )
            )
                fail('service');
            if (n === 2) {
                const phases = by('repair-phase').map((e) => e.phase);
                if (
                    phases.lastIndexOf('recover') <= phases.lastIndexOf('validate') ||
                    !phases.includes('validate') ||
                    by('workspace-file-validation').length
                )
                    fail('unmeasured');
            }
            const match = [...text.matchAll(/<plugin-skill>\n([\s\S]*?)\n<\/plugin-skill>/g)];
            const bytes = Buffer.byteLength(body);
            if (
                match.length !== 1 ||
                approved.length !== 1 ||
                !guideEvent.automatic ||
                guideEvent.fingerprint !== guide.guideFingerprint ||
                events.indexOf(guideEvent) >= events.indexOf(context[0]) ||
                !guide.guideHashes.includes(hash(match[0][1] + (mode === 'badguide' ? ' ' : '')))
            )
                fail('guide');
            const markers = globalThis.__FDO_E2E_DISPATCH_MARKERS__;
            const section = text.indexOf('INSTALLED SDK EVIDENCE FOR /logic.ts');
            const shared = text.slice(section);
            const hits = last.hits;
            if (
                section < 0 ||
                markers?.length !== 11 ||
                hits?.length !== 11 ||
                hits.slice(4).some(Boolean) ||
                markers.slice(4).some((m) => text.includes(m)) ||
                ![7, 9, 10].every((i) => shared.includes('SDK evidence: types.d.ts#' + i + '\n')) ||
                !(n === 1
                    ? hits[0] && last.regressionBlocks === 2 && text.includes(markers[0])
                    : hits[3] &&
                      text.includes(markers[3]) &&
                      [1, 2].some((i) => hits[i] && text.includes(markers[i])))
            )
                fail('evidence');
            if (!(
                bytes > 0 &&
                bytes <= 96000 &&
                Number.isSafeInteger(output) &&
                output > 0 &&
                output <= 8192 &&
                Math.ceil(bytes / 3) + output <= 32768
            ))
                fail('size');
            const tag = crypto.createHmac('sha256', key).update(body).digest('hex');
            if (tags.has(tag)) fail('duplicate');
            const entry = {
                id,
                arm,
                dispatch: n,
                host,
                bytes,
                output,
                tag,
                guide: hash(match[0][1]),
                fingerprint: guideEvent.fingerprint,
                approvedAtEvent: events.indexOf(guideEvent),
                contextAtEvent: events.indexOf(last),
                checkpoint: n === 1 ? 'propose' : 'recover',
                sdk: true,
                regression: true,
                at: Date.now(),
                ...(mode !== 'live' && { shared: hash(shared) }),
            };
            check();
            write('admit-' + n + '.json', entry);
            tags.add(tag);
            return entry;
        },
    };
};
