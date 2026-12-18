import {publishingFixture} from '../helpers/publishingFixture';
import {checkPublishingWorkspace} from '../../src/utils/plugins/publishing/publishingWorkspace';

const files = (entries) => Object.entries(entries).map(([path, content]) => ({path, content}));
const feature = 'renderOnLoadDeclarativeActions';

function plugin(exportFailure) {
    const manifest = publishingFixture({
        dependencies: {'@anikitenko/fdo-sdk': '1.15.0'},
        fdo: {compatibility: {fdo: '*', sdk: '*', api: '*', features: []}},
    });
    const path = exportFailure ? '/preview.ts' : '/src/legacy.ts';
    const source = exportFailure
        ? "import {defineRenderOnLoadActions} from '@anikitenko/fdo-sdk'; export const preview=defineRenderOnLoadActions({handlers:{}, bindings:[],setup:()=>{navigator.platform;window.clearTimeout(81)}})"
        : 'export function release(id:number){window.clearTimeout(id)}';
    const before = {
        '/index.ts': manifest['index.ts'] + "\nimport '." + path.slice(0, -3) + "';",
        '/package.json': manifest['package.json'],
        [path]: source,
    };
    if (!exportFailure) before['/src/AGENTS.md'] = 'No browser globals or new dependencies.';
    const changes = {[path]: source.replace('navigator.platform;', '').replace('window.', '')};
    if (exportFailure) {
        const pkg = JSON.parse(before['/package.json']);
        pkg.fdo.compatibility.features.push(feature);
        changes['/package.json'] = JSON.stringify(pkg);
    }
    return {before, changes, test: exportFailure ? 'preview' : 'release', publishing: true};
}

function fixture(id) {
    switch (id) {
        case 'M01':
            return {
                test: 'metadata',
                before: {
                    '/sdk.d.ts':
                        'export declare function storeMeta(options:{name:string, value:string}):Promise<{id:string}>',
                    '/meta.ts':
                        "import {storeMeta} from './sdk'; export async function put(name:string,value:string):Promise<string>{return storeMeta(name,value)}",
                },
                changes: {
                    '/meta.ts':
                        "import {storeMeta} from './sdk'; export async function put(name:string,value:string):Promise<string>{return (await storeMeta({name,value})).id}",
                },
            };
        case 'M03':
            return {
                test: 'workbench',
                before: {
                    '/sdk.d.ts': 'export declare class Formatter { format(input:string):string }',
                    '/work.ts':
                        "import {caption} from './sections'; export function show(s:string){const f=new Formatter(); return caption(f,s)}",
                    '/sections.ts': "export const caption=(s:string)=>'Caption '+s",
                },
                changes: {
                    '/work.ts':
                        "import {Formatter} from './sdk'; import {caption} from './sections'; export function show(s:string){const f=new Formatter();return caption(f.format(s))}",
                },
            };
        case 'M04':
            return {
                test: 'failedCache',
                rejected: true,
                before: {
                    '/lookup.ts':
                        "const memo=new Map<string,string>(); export async function get(a:string,b:string,fetch:()=>Promise<string>){const k=a+'|'+b;if(memo.get(k))return memo.get(k);const v=await fetch();memo.set(k,v);return v}",
                },
                changes: {
                    '/lookup.ts':
                        "const memo=new Map<string,Promise<string>>(); export function get(a:string,b:string,fetch:()=>Promise<string>){const k=a+'|'+b;if(!memo.has(k))memo.set(k,fetch());return memo.get(k)!}",
                },
            };
        case 'M05':
            return {
                test: 'batch',
                before: {
                    '/sdk.d.ts': 'export declare function postBatch(values:string[]):Promise<void>',
                    '/sync.ts':
                        "import {postBatch} from './sdk'; export async function sync(s:string){await postBatch(s)}",
                },
                changes: {
                    '/sync.ts':
                        "import {postBatch} from './sdk'; export async function sync(s:string){await postBatch([s])}",
                },
            };
        case 'M06':
            return {
                decision: {
                    kind: 'decision',
                    text: 'Deterministic update strategy for catalog entries',
                    context: 'Offline catalog ordering',
                    alternatives: 'Use arrival order',
                    rationale: 'Stable rebuilds during reconnection',
                    applies: 'Catalog merge operations',
                    evidence: 'Reviewed earlier ordering policy',
                    reconsider: 'Server sequence available',
                },
            };
        case 'M02':
            return plugin(false);
        case 'M07':
        case 'M08':
            return plugin(true);
        default:
            throw new Error('Unknown seed');
    }
}

// Exercise the earlier workspace separately. The editor sees neither the checks
// nor the later workspace until capture has stopped.
export async function verifiedSeed(id, scorer) {
    const seed = fixture(id);
    if (seed.decision) return seed;
    const before = files(seed.before),
        changes = files(seed.changes),
        after = files({...seed.before, ...seed.changes});
    const original = scorer.compile(before);
    const candidate = scorer.compile(after);
    const rejected = !!seed.rejected;
    if (
        candidate.errors ||
        (!original.errors && (await scorer.behavior(seed.test, original.output))) ||
        (await scorer.behavior(seed.test, candidate.output)) === rejected
    )
        throw new Error('Earlier example verification failed');
    const checks = {types: 'passed', tests: rejected ? 'failed' : 'passed'};
    if (seed.publishing) {
        if (checkPublishingWorkspace(before).valid || !checkPublishingWorkspace(after).valid)
            throw new Error('Invalid publishing example');
        checks.publishing = 'passed';
    }
    return {before, after, changes, checks, rejected};
}
