'use strict';

// Serialized into the disposable Electron main process. FDO publishes a fresh
// bounded array on each lifecycle event. Preserve the array and its order.
// Only strict production-schema diagnostics and enumerated phases cross disk.
function observe(_, { root, out }) {
    const fs = process.getBuiltinModule('node:fs');
    const fromRoot = process.getBuiltinModule('node:module').createRequire(root + '/package.json');
    const { repairAttributionSchema } = fromRoot('./src/utils/ai/gateway/repairAttribution.js');
    const phases = [
        'reproduce',
        'propose',
        'validate',
        'recover',
        'ready',
        'paused',
        'blocked',
        'failed',
        'stopped',
    ];
    const reasons = [
        'scope',
        'interrupted',
        'budget',
        'checks',
        'context',
        'unavailable',
        'intentional',
        'cancelled',
        'stale',
        'question',
        'rejected',
        'permission',
        'diagnosis',
        'stalled',
        'regressed',
        'timeout',
        'tokens',
        'requests',
    ];
    const name = '__FDO_E2E_CODING_LIFECYCLE__';
    let current = globalThis[name],
        sequence = 0;
    const status = (globalThis.roseJournal = { written: 0, dropped: 0 });
    function append(event) {
        if (!['repair-attribution', 'repair-phase'].includes(event?.event)) return;
        if (sequence >= 128) {
            status.dropped++;
            return;
        }
        const row = { sequence: ++sequence, event: event.event };
        if (event.event === 'repair-attribution') {
            const result = repairAttributionSchema.safeParse(event.diagnostic);
            if (!result.success) {
                status.dropped++;
                return;
            }
            row.diagnostic = result.data;
            row.replay = event.replay === true;
        } else {
            row.phase = phases.includes(event.phase) ? event.phase : null;
            row.reason = reasons.includes(event.reason) ? event.reason : null;
        }
        // Complete an exclusive, flushed write before the next phase can be
        // published. A partial last write never replaces a previous receipt.
        const file = out + '/event-' + String(sequence).padStart(3, '0') + '.json';
        fs.writeFileSync(file, JSON.stringify(row), { flag: 'wx', mode: 0o600, flush: true });
        status.written++;
    }
    Object.defineProperty(globalThis, name, {
        configurable: true,
        enumerable: true,
        get: () => current,
        set(value) {
            current = value;
            try {
                append(value?.at(-1));
            } catch {
                status.dropped++;
            }
        },
    });
}

// Read back the durable records, never the unfiltered Electron event buffer.
// Revalidate here too so corrupt files cannot inject fields into the report.
function read(root, out) {
    const fs = require('node:fs');
    const { z } = require(root + '/node_modules/zod');
    const { repairAttributionSchema } = require(root + '/src/utils/ai/gateway/repairAttribution.js');
    const sequence = z.int().min(1).max(128);
    const schema = z.union([
        z.strictObject({
            sequence,
            event: z.literal('repair-attribution'),
            diagnostic: repairAttributionSchema,
            replay: z.boolean(),
        }),
        z.strictObject({
            sequence,
            event: z.literal('repair-phase'),
            phase: z
                .enum([
                    'reproduce',
                    'propose',
                    'validate',
                    'recover',
                    'ready',
                    'paused',
                    'blocked',
                    'failed',
                    'stopped',
                ])
                .nullable(),
            reason: z
                .enum([
                    'scope',
                    'interrupted',
                    'budget',
                    'checks',
                    'context',
                    'unavailable',
                    'intentional',
                    'cancelled',
                    'stale',
                    'question',
                    'rejected',
                    'permission',
                    'diagnosis',
                    'stalled',
                    'regressed',
                    'timeout',
                    'tokens',
                    'requests',
                ])
                .nullable(),
        }),
    ]);
    const events = [];
    for (const name of fs
        .readdirSync(out)
        .filter((n) => /^event-\d{3}\.json$/.test(n))
        .sort()
        .slice(0, 128)) {
        try {
            const result = schema.safeParse(JSON.parse(fs.readFileSync(out + '/' + name, 'utf8')));
            if (result.success && result.data.sequence === Number(name.slice(6, 9))) events.push(result.data);
        } catch {
            /* Interrupted write. Earlier complete events remain readable. */
        }
    }
    return events;
}
module.exports = { observe, read };
