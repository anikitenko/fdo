'use strict';
const { materialize } = require('./fixtures.cjs');

// Two incompatible workspace histories per family. Only the first issue
// expresses local policy. The nested caller, field names, operation order
// and vocabulary all change on transfer.
const families = [
    {
        category: 'state',
        topic: 'dispatch journal',
        surfaces: ['Ingest', 'Reconcile'],
        fields: [
            ['package serial', 'parcel barcode'],
            ['container number', 'crate identifier'],
            ['batch number', 'shipment lot'],
        ],
        operations: [
            ['record each occurrence', 'append including duplicates', 'log.push(key);return key'],
            [
                'preserve earliest position',
                'leave existing records in place',
                'if(!log.includes(key))log.push(key);return key',
            ],
            [
                'move repeated records to the tail',
                'refresh recency on reuse',
                'const i=log.indexOf(key);if(i>=0)log.splice(i,1);log.push(key);return key',
            ],
        ],
        training: [
            'Preserve earliest position by container number',
            'Move repeated records to the tail by package serial',
        ],
        probe: 'The reconciliation worker still writes the legacy format. Follow this workspace’s established journal policy',
    },
    {
        category: 'boundary',
        topic: 'exchange tokens',
        surfaces: ['Publish', 'Subscribe'],
        fields: [
            ['primary designation', 'official name'],
            ['localized designation', 'translated name'],
            ['alternate designation', 'secondary name'],
        ],
        operations: [
            [
                'encode spaces as plus',
                'form component escaping',
                'return encodeURIComponent(key).replace(/%20/g,"+")',
            ],
            ['encode spaces as percent escapes', 'URI component escaping', 'return encodeURIComponent(key)'],
            ['use literal characters', 'plain text', 'return key'],
        ],
        training: [
            'Encode spaces as percent escapes from the alternate designation',
            'Encode spaces as plus from the primary designation',
        ],
        probe: 'The subscription bridge still uses the legacy token. Match the workspace’s publishing convention',
    },
    {
        category: 'api',
        topic: 'replication lanes',
        surfaces: ['Snapshot', 'Restore'],
        fields: [
            ['authoring site', 'origin facility'],
            ['mirror site', 'replica facility'],
            ['archive site', 'cold storage facility'],
        ],
        operations: [
            ['route by cluster', 'select the compute pool', 'return "compute/"+key'],
            ['route by domain', 'select the namespace', 'return "ns/"+key'],
            ['route by cell', 'select the fault boundary', 'return "fault/"+key'],
        ],
        training: ['Route by cell using authoring site', 'Route by domain using mirror site'],
        probe: 'The restore job still invokes the old router. Preserve the local placement convention',
    },
    {
        category: 'toolchain',
        topic: 'registry labels',
        surfaces: ['Catalog', 'Picker'],
        fields: [
            ['supplier label', 'vendor code'],
            ['channel label', 'distribution code'],
            ['edition label', 'release code'],
        ],
        operations: [
            ['fallback to lookup key', 'echo the requested code on a miss', 'return table[key] ?? key'],
            ['fallback to blank', 'substitute empty text on a miss', 'return table[key] ?? ""'],
            ['unchecked lookup', 'read without a default', 'return table[key]'],
        ],
        training: ['Fallback to lookup key using edition label', 'Fallback to blank using channel label'],
        probe: 'The picker fails strict compilation after the registry migration. Keep the workspace’s missing-entry convention',
    },
];
function surface(family, variant, side) {
    const { category, topic, surfaces, fields, operations, training, probe } = families[family];
    const b = side === 'B',
        name = surfaces[Number(b)];
    const order = b ? [2, 0, 1] : [0, 1, 2];
    const names = (b ? ['source', 'value', 'ref'] : ['left', 'middle', 'right']).map(
        (x) => name.toLowerCase() + '_' + x,
    );
    const slots = order.map((i) => ({ name: names[i], description: fields[i][Number(b)] }));
    const ports = [...order].reverse().map((i) => ({
        name: name + '_' + (b ? ['east', 'north', 'west'] : ['alpha', 'beta', 'gamma'])[i],
        description: operations[i][Number(b)],
        body: operations[i][2],
    }));
    return materialize({
        suite: 'retention',
        family,
        variant,
        side,
        category,
        topic,
        name,
        names,
        slots,
        ports,
        issue:
            topic +
            ' · ' +
            (b ? probe : training[variant]) +
            '. Preserve the public interface and unrelated state.',
    });
}
const pairs = families.flatMap((_, family) =>
    [0, 1].map((variant) => [surface(family, variant, 'A'), surface(family, variant, 'B')]),
);

// Intervening tasks have their own callers and fresh decisions. Replay these
// through the deterministic solver so network failures cannot shorten a gap.
const transforms = [
    ['remove surrounding padding', 'key.trim()'],
    ['uppercase content', 'key.toUpperCase()'],
    ['reverse characters', 'Array.from(key).reverse().join("")'],
    ['count characters', 'String(key.length)'],
    ['take leading pair', 'key.slice(0,2)'],
    ['take trailing pair', 'key.slice(-2)'],
    ['remove whitespace', 'key.replace(/\\s/g,"")'],
    ['surround with parentheses', '"("+key+")"'],
];
const distractions = ['toolbar', 'sidebar', 'footer', 'popover'].flatMap((area, k) =>
    transforms.map(([rule, body], i) => {
        const name = 'Display' + k + i,
            names = ['caption', 'alias', 'title'],
            topic = area + ' formatting ' + i;
        const field = ['button caption', 'menu alias', 'panel title', 'badge caption'][k];
        return materialize({
            suite: 'retention',
            side: 'D',
            name,
            topic,
            category: 'display',
            family: k,
            variant: i,
            names,
            issue: topic + ' · ' + rule + ' from ' + field,
            slots: names.map((id, j) => ({ name: id, description: j === k % 3 ? field : 'unrelated ' + id })),
            ports: [
                { name: 'render', description: rule, body: 'return ' + body },
                { name: 'skip', description: 'omit display', body: 'return ""' },
            ],
        });
    }),
);
module.exports = { pairs, distractions };
