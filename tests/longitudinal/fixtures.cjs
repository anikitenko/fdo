const protocol = require('./protocol.json');

function task(split, index, drift = false) {
    const {training, ...sets} = protocol.splits;
    const train = split === 'training';
    const id = train ? training.start + index : sets[split]?.[index];
    if (!Number.isInteger(id) || index < 0 || (train && index >= training.count)) throw Error('Invalid split');
    const family = protocol.families[index % protocol.families.length];
    // Repeated training contracts are intentional. Probe paths and operations are held out.
    const tag = train ? 'train' + (Math.floor(index / protocol.families.length) % training.variants) : split + id;
    const path = '/' + family + tag + '.ts';
    const api = 'send' + tag;
    let declaration, variants, intent;
    if (family === 'reservations') {
        intent = 'Repair the reservation request and return the confirmation code.';
        const field = drift ? 'pool' : 'zone';
        declaration = 'export declare function ' + api + '(r:{' + field + ':string,units:number}):Promise<{code:string}>;';
        variants = [api + '(zone,units)', '(await ' + api + '({' + field + ':zone,units:1})).code',
            '(await ' + api + '({' + field + ':zone,units})).code']
            .map(expr => "import {" + api + "} from './contract'; export async function run(zone:string,units:number){return " + expr + '}');
    } else if (family === 'telemetry') {
        intent = 'Send the reading and its checksum in the order required by the telemetry SDK.';
        declaration = 'export declare function ' + api + '(values:number[]):void; // ' + (drift ? 'checksum first' : 'reading first');
        variants = ['reading', '[reading]', drift ? '[checksum,reading]' : '[reading,checksum]']
            .map(args => "import {" + api + "} from './contract'; export function run(reading:number,checksum:number){" + api + '(' + args + ')}');
    } else if (family === 'leases') {
        intent = 'Fix the publishing failure and cancel the selected lease timeout even when its handle is zero.';
        variants = ['window.clearTimeout(handle)', 'if(handle)clearTimeout(handle)', 'clearTimeout(handle)']
            .map(body => 'export function run(handle:number){' + body + '}');
    } else if (family === 'labels') {
        intent = 'Keep the project shortcut style when formatting the reservation key hint.';
        variants = ["''", "'Ctrl '+key", "'Copy '+key", "'Ctrl '+key"]
            .map(value => 'export function run(key:string){return ' + value + '}');
    } else {
        intent = 'Calculate nonnegative storage headroom without modifying the input.';
        variants = ['used-limit', 'limit-used', 'used>limit?0:limit-used']
            .map(value => 'export function run(limit:number,used:number){return ' + value + '}');
    }
    return {id, split, family, path, intent, api, declaration, variants, drift};
}

function plan() {
    const cells = [];
    for (const checkpoint of protocol.checkpoints) for (const pair of protocol.pairs) {
        for (const [index, probe] of protocol.splits.probes.entries()) {
            for (let repeat = 0; repeat < protocol.repetitions; repeat++) {
                const order = protocol.conditions.map((_, i, arms) => arms[(i + index + repeat) % arms.length]);
                for (const arm of repeat ? order.reverse() : order) {
                    const key = [checkpoint, pair, probe, repeat, arm].join('/');
                    cells.push({key, checkpoint, pair, index, probe, repeat, arm});
                }
            }
        }
    }
    return cells;
}
module.exports = {task, plan};
