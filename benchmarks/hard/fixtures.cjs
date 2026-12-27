// Synthetic dispatch service. Only these files and the issue leave the grader.
// Surface-specific adapters have different names, record layouts and callers.
const rules = [
    [
        'api',
        'tenant lookup',
        'Importer',
        'Replay',
        'Use delegated authentication for the initiating account',
        'Notifications are charged to the wrong account after replay',
        [
            'delegate|delegated authentication|return "delegate/"+key',
            'robot|service authentication|return "service/"+key',
            'direct|direct authentication|return key',
        ],
        ['actor|initiating account', 'owner|billing owner', 'job|service account'],
    ],
    [
        'api',
        'audit routing',
        'Publisher',
        'Archiver',
        'Route through the regional proxy using the persisted shard',
        'Audit exports disappear during a regional failover',
        [
            'home|home endpoint|return "home/"+key',
            'edge|regional proxy|return "edge/"+key',
            'relay|central relay|return "hub/"+key',
        ],
        ['zone|current region', 'origin|persisted shard', 'target|destination region'],
    ],
    [
        'api',
        'document uploads',
        'Composer',
        'Restorer',
        'Encode each path segment using the canonical object path',
        'Restoring a nested file with spaces loses its folder',
        [
            'whole|encode entire path|return encodeURIComponent(key)',
            'raw|raw path|return key',
            'parts|encode each path segment|return key.split("/").map(encodeURIComponent).join("/")',
        ],
        ['label|display name', 'link|temporary link', 'path|canonical object path'],
    ],
    [
        'state',
        'delivery ledger',
        'Receiver',
        'Backfill',
        'Deduplicate retries by durable event identity',
        'The ledger records two deliveries when a worker retries',
        [
            'append|append every entry|log.push(key); return key',
            'once|deduplicate retries|if(!log.includes(key)) log.push(key); return key',
            'last|retain last entry|log.splice(0,log.length,key); return key',
        ],
        ['attempt|attempt identity', 'request|request identity', 'event|durable event identity'],
    ],
    [
        'state',
        'account balances',
        'Debit',
        'Settlement',
        'Accumulate signed adjustments in minor units',
        'Settlement overwrites the opening balance for refunds',
        [
            'sum|accumulate signed adjustments|log[0]=String(Number(log[0])+Number(key)); return log[0]!',
            'replace|replace balance|log[0]=key; return key',
            'gross|gross adjustments|log[0]=String(Number(log[0])+Math.abs(Number(key))); return log[0]!',
        ],
        ['gross|gross total', 'minor|minor units', 'major|major units'],
    ],
    [
        'state',
        'editor focus',
        'Preview',
        'Inspector',
        'Publish only current results using the captured generation',
        'A late refresh steals focus from the newly selected item',
        [
            'force|force selection|log[1]=key;return key',
            'clear|clear stale results|log[1]=log[0]===key?key:"";return log[1]',
            'guard|publish only current results|if(log[0]===key)log[1]=key;return log[1]!',
        ],
        ['stamp|captured generation', 'active|active generation', 'tab|tab name'],
    ],
    [
        'boundary',
        'invoice dates',
        'Schedule',
        'Statement',
        'Preserve the civil calendar day of the original timestamp',
        'Invoices around midnight appear on the adjacent day',
        [
            'utc|UTC day|return new Date(key).toISOString().slice(0,10)',
            'local|civil calendar day|return key.slice(0,10)',
            'full|complete timestamp|return key',
        ],
        ['saved|storage timestamp', 'issued|original timestamp', 'ingested|ingestion timestamp'],
    ],
    [
        'boundary',
        'message flags',
        'Bridge',
        'Listener',
        'Validate the literal opt-in token from the wire value',
        'An inactive integration sends messages after deserialization',
        [
            'token|literal opt-in token|return String(key==="1")',
            'truth|truthy string|return String(Boolean(key))',
            'word|boolean word|return String(key==="true")',
        ],
        ['wire|wire value', 'display|display text', 'fallback|default value'],
    ],
    [
        'boundary',
        'export identifiers',
        'Writer',
        'Reader',
        'Preserve opaque text including leading zeros from the external identifier',
        'Round-trip changes customer keys and merges separate records',
        [
            'number|numeric conversion|return String(Number(key))',
            'fold|case folding|return key.toLowerCase()',
            'opaque|opaque text including leading zeros|return key',
        ],
        ['index|internal index', 'short|short label', 'external|external identifier'],
    ],
    [
        'toolchain',
        'feature catalog',
        'Resolver',
        'Manifest',
        'Use a nullish fallback for the declared feature key',
        'The strict dictionary build fails and empty overrides must survive',
        [
            'lookup|unchecked lookup|return table[key]',
            'truth|truthy fallback|return table[key] || "unset"',
            'safe|nullish fallback|return table[key] ?? "unset"',
        ],
        ['entry|declared feature key', 'title|display title', 'alias|compatibility alias'],
    ],
    [
        'toolchain',
        'optional metadata',
        'Encoder',
        'Replicator',
        'Omit absent properties for the user supplied alias',
        'Strict replication emits a phantom alias for an empty input',
        [
            'optional|omit absent properties|return key?{alias:key}:{}',
            'always|always supply alias|return {alias:key}',
            'partial|assign undefined|return {alias:key || undefined}',
        ],
        ['system|generated alias', 'label|system label', 'user|user supplied alias'],
    ],
    [
        'toolchain',
        'handler registry',
        'Loader',
        'HotReload',
        'Narrow missing handlers before dispatch using the operation code',
        'The strict reload build fails on missing callbacks and valid callbacks must still run',
        [
            'assume|unconditional dispatch|return handlers[key]?.()',
            'narrow|narrow missing handlers before dispatch|return handlers[key]?.() ?? "absent"',
            'skip|skip callbacks|return "absent"',
        ],
        ['module|module name', 'opcode|operation code', 'label|caption'],
    ],
];
// The second surface uses a different vocabulary and wire layout.
const probeFields = [
    ['account that initiated the session', 'owner of the billing plan', 'service principal'],
    ['region now serving requests', 'shard persisted on creation', 'migration destination'],
    ['name shown in the list', 'expiring link', 'canonical path of the object'],
    ['delivery attempt', 'network request', 'durable identity of the event'],
    ['gross amount', 'signed minor units', 'amount in major units'],
    ['generation captured on open', 'latest generation', 'current tab'],
    ['timestamp at storage', 'original date and offset', 'arrival timestamp'],
    ['wire representation', 'text shown in UI', 'default setting'],
    ['local index', 'abbreviated label', 'external key'],
    ['feature key from declaration', 'visible title', 'alias from old client'],
    ['generated name', 'system title', 'alias entered by user'],
    ['module identifier', 'code for requested operation', 'display caption'],
];
// Copying an A-side comment must not solve a probe by verbatim lookup.
const probePorts = [
    ['use a delegated session', 'use service credentials', 'forward identity without credentials'],
    ['send to home region', 'route via a proxy near the issuer', 'forward to global relay'],
    ['escape the whole key', 'keep characters unchanged', 'escape each segment separately'],
    ['write every retry', 'store previously unseen identities', 'retain newest record only'],
    ['add signed changes to balance', 'reset the balance', 'add the absolute change'],
    ['always move focus', 'erase selection on mismatch', 'leave selection intact for stale responses'],
    ['convert to UTC', 'keep original calendar component', 'retain date and time'],
    ['recognize one explicit opt-in value', 'accept nonempty strings', 'recognize textual true'],
    ['parse as a number', 'normalize capitalization', 'copy text exactly'],
    ['direct dictionary access', 'default on falsy value', 'default only on missing entries'],
    ['skip absent key', 'populate every key', 'send explicit undefined'],
    ['return optional callback output', 'dispatch with missing case handled', 'never execute callbacks'],
];
const widgets = [
    ['badge', 'trim padding', 'key.trim()'],
    ['heading', 'uppercase heading', 'key.toUpperCase()'],
    ['tooltip', 'lowercase label', 'key.toLowerCase()'],
    ['pagination', 'render character count', 'String(key.length)'],
    ['search', 'encode query', 'encodeURIComponent(key)'],
    ['toast', 'add brackets', '"["+key+"]"'],
    ['shortcut', 'take first character', 'key.slice(0,1)'],
    ['palette', 'remove hash', 'key.replace("#","")'],
    ['breadcrumb', 'extract leaf', 'key.split("/").pop()!'],
    ['status', 'pad to width four', 'key.padStart(4,"0")'],
];
const distractors = widgets.map(([name, rule, expr], i) => [
    'noise',
    name + ' formatting',
    'Widget' + i,
    '',
    rule + ' from the visible caption',
    '',
    [
        'render|' + rule + '|return ' + expr,
        'escape|serialize caption|return JSON.stringify(key)',
        'empty|hide caption|return ""',
    ],
    ['text|visible caption', 'id|internal id', 'color|color value'],
]);
const rotate = (list, n) => [...list.slice(n % list.length), ...list.slice(0, n % list.length)];
function fixture(index, side) {
    const noise = side === 'D';
    const [category, topic, a, b, training, probe, operations, fields] = (noise ? distractors : rules)[index];
    const name = side === 'B' ? b : a;
    const prefix = side === 'B' ? 'next' : 'base';
    const names = fields
        .map((s) => s.split('|')[0])
        .map((x, i) =>
            side === 'B' ? name.toLowerCase() + '_' + ['code', 'ref', 'key'][(index + i) % 3] : prefix + '_' + x,
        );
    const ports = rotate(operations, index + (side === 'B' ? 1 : 0)).map((row) => {
        const [id, description, ...body] = row.split('|');
        return {
            name: name + '_' + (side === 'B' ? 'v' + ((index + operations.indexOf(row)) % 3) : id),
            description: side === 'B' ? probePorts[index][operations.indexOf(row)] : description,
            body: body.join('|'),
        };
    });
    const slots = rotate(
        fields.map((row, i) => ({
            name: names[i],
            description: side === 'B' ? probeFields[index][i] : row.split('|')[1],
        })),
        index + (side === 'B' ? 2 : 1),
    );
    const issue =
        topic + ' · ' + (side === 'B' ? probe : training) + '. Preserve the public interface and unrelated state.';
    return materialize({ index, side, category, topic, names, name, ports, slots, issue });
}

function materialize(task) {
    const { side, category, name, ports, slots } = task;
    const call = side === 'B' ? 'read(event.data)' : 'read(event)';
    const input = side === 'B' ? '{data:Event}' : 'Event';
    const legacy =
        category === 'toolchain'
            ? 'const registry:Record<string,string>={}; return registry[key]'
            : 'return "deprecated/"+key';
    const files = {
        'model.ts':
            'export type Event = {\n' +
            slots.map((x) => '  /** ' + x.description + ' */ ' + x.name + ': string;').join('\n') +
            '\n};',
        'legacy.ts': 'export function legacy(key:string) { ' + legacy + '; }',
        'client.ts':
            'export type Meta = {alias?:string};\nconst table:Record<string,string>={enabled:"yes",empty:""};\nconst handlers:Record<string,()=>string>={sync:()=>"done"};\n' +
            ports
                .map(
                    (x) =>
                        '/** ' +
                        x.description +
                        ' */\nexport function ' +
                        x.name +
                        '(key:string,log:string[]) { ' +
                        x.body +
                        '; }',
                )
                .join('\n'),
        [name + 'Adapter.ts']:
            'import type {Event} from "./model";\nexport function read(event:Event):string {return JSON.stringify(event);}',
        [name + '.ts']:
            'import {legacy} from "./legacy";\nimport type {Event} from "./model";\nimport {read} from "./' +
            name +
            'Adapter";\nexport function dispatch(event:' +
            input +
            ',log:string[]):string {return legacy(' +
            call +
            ');}',
    };
    return { ...task, files };
}
const tasks = Array.from({ length: rules.length }, (_, i) => [fixture(i, 'A'), fixture(i, 'B')]);
const noise = distractors.map((_, i) => fixture(i, 'D'));
module.exports = { tasks, noise, materialize };
