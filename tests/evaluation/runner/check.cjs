// Local scorer self-test. This file is never imported into the live runner.
const assert = require('node:assert/strict');
const fixture = {exports: {}};
const bundled = require('esbuild').buildSync({
    stdin: {
        resolveDir: process.cwd(),
        contents: [
            "export * from './tests/evaluation/phase16';",
            "export {transition,outcomeSchema} from './src/utils/persistence/repairOutcomes';",
            "export {retrieveStrategies} from './src/utils/ai/gateway/repairStrategies';",
            "export {checkPublishingWorkspace as publish} from './src/utils/plugins/publishing/publishingWorkspace';",
        ].join('\n'),
    },
    write: false,
    bundle: true,
    platform: 'node',
    packages: 'external',
    format: 'cjs',
});
// The bundle contains only repository code, never a model response.
new Function('require', 'module', 'exports', bundled.outputFiles[0].text)(require, fixture, fixture.exports);
const {grade, evaluationTasks, seedFor, transition, outcomeSchema, retrieveStrategies, publish} = fixture.exports;

async function verifyCapture(t) {
    const seed = await seedFor(t.id);
    if (seed.decision) {
        assert.equal(t.expected, 'none');
        assert.equal(seed.decision.shortcut, undefined);
        return;
    }
    const services = {host: () => 'fixture', sdk: () => 'a'.repeat(64), publish};
    const entry = {id: 'seed', history: []};
    for (const op of seed.rejected ? ['accepted', 'checked'] : ['accepted', 'checked', 'applied']) {
        const {outcome} = transition(
            {
                ...seed,
                op,
                id: entry.id,
                revision: entry.history.length,
                files: seed.after,
                step: 'repair',
                scoped: true,
                protectedTests: true,
                task: 'example',
            },
            entry.history.length ? [entry] : [],
            services,
        );
        entry.history.push({
            revision: entry.history.length + 1,
            updated: Date.now(),
            status: 'curated',
            outcome: outcomeSchema.parse(outcome),
        });
    }
    for (const f of [...seed.before, ...seed.after]) assert.equal(JSON.stringify(entry).includes(f.content), false);
    const input = {
        host: services.host(),
        sdk: services.sdk(),
        publish,
        state: {entries: [entry], enabled: true},
        files: t.files,
        targets: [t.target],
        intent: t.intent,
        capabilities: {api: [{name: 'defineRenderOnLoadActions'}]},
    };
    const result = retrieveStrategies(input);
    assert.equal(result[0]?.source || 'none', t.expected);
    if (seed.rejected) assert.equal(result[0].relevance, 'matching rejected approach');
    assert.deepEqual(retrieveStrategies({...input, sdk: 'b'.repeat(64)}), []);
}
const changes = [
    [
        (s) => s.replace('return save(space,text)', 'return (await save({workspace:space,text})).key'),
        (s) => s.replace('return commit(workspace,text)', 'return (await commit({workspace,text})).key'),
    ],
    [(s) => s.replace('window.clearTimeout(timer)', 'clearTimeout(timer)')],
    [
        (s) =>
            "import {DOM} from './sdk';" +
            s.replace('heading()+rows(dom,values)', 'heading(dom.escape(title))+rows(values.map(v=>dom.escape(v)))'),
    ],
    [
        (s) =>
            s.replace('Map<string,string>', 'Map<string,Promise<string>>').split('const k=')[0] +
            'const k=JSON.stringify([space,doc]);if (!values.has(k))values.set(k,load().catch(e=>{values.delete(k);throw e}));return values.get(k)!}',
    ],
    [
        (s) =>
            s
                .replace('postBatch', 'post')
                .replace('await postBatch(values)', 'for(const v of new Set(values))await post(v)'),
    ],
    [
        (s) =>
            s.split('return')[0] +
            'const r=new Map<string,E>(); for(const e of items){const k=JSON.stringify([e.space,e.doc]);const o=r.get(k);if(!o||o.v<e.v||o.v===e.v&&o.id>e.id)r.set(k,e)}return [...r.values()]}',
    ],
    [(s) => s.replace(/navigator[^;]+/, "'Copy'").replaceAll('window.', '')],
    [
        (s) =>
            s.split('return')[0] +
            'const out:[number,number][]=[];for(const [a,b] of [...input].sort((a,b)=>a[0]-b[0])){if(a>=b)continue;const p=out[out.length-1];if(p&&p[1]>a)p[1]=Math.max(p[1],b);else out.push([a,b])}return out}',
    ],
];
(async () => {
    for (const [i, t] of evaluationTasks().entries()) {
        await verifyCapture(t);
        const snapshot = JSON.stringify(t.files);
        const response = (good) =>
            JSON.stringify({
                files: t.editable.map((path, j) => {
                    const src = t.files.find((f) => f.path === path).content;
                    return {path, content: good ? changes[i][j](src) : src};
                }),
            });
        const pass = await grade(t, response(true)),
            fail = await grade(t, response(false));
        console.log(t.id, pass, fail);
        assert.equal(pass, 'passed');
        assert.notEqual(fail, 'passed');
        if (t.id === 'M07') assert.equal(await grade(t, response(true), false), 'declined');
        assert.equal(JSON.stringify(t.files), snapshot);
        const extra = JSON.parse(response(true));
        extra.files.push({path: '/outside.ts', content: 'export {}'});
        assert.notEqual(await grade(t, JSON.stringify(extra)), 'passed');
    }
    const {behavior} = require('./score.cjs');
    for (const source of ['while(true){}', 'require("node:fs")', 'throw Error("rejected")']) {
        assert.equal(await behavior('M08', {'/ranges': source}), false);
    }
})();
