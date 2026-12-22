/** @jest-environment node */
import {regressionGraph, relatedTests, planRegressionTests, regressionEvidence} from '../../src/utils/plugins/validation/regressionContext';
import {generateStagedWorkspace, useStagedWorkspaceGeneration} from '../../src/utils/ai/generation/codingWorkspaceGeneration';
import {recentTestSignals, recordTestSignals} from '../../src/components/editor/utils/regressionSignals';
import {fingerprintWorkspaceFiles} from '../../src/components/editor/utils/workspaceFingerprint';

const file = (path, content) => ({path, content});
const logic = file('/logic.ts', 'export const x = 1;');
const testFile = file('/decimal.test.ts', "import {x} from './logic';\ntest('exact', () => assert.equal(x, 2)); // decimal-marker");
const unrelated = file('/theme.spec.js', "test('theme-marker', () => {});");
const files = [logic, testFile, unrelated];
const targets = [logic.path];

test('follows direct, dynamic, barrel and cyclic imports and ranks current failures before previous outcomes', () => {
    const workspace = [...files, file('/index.ts', "export * from './logic'; import './helper';"),
        file('/helper.ts',"export * from './index';"), file('/indirect.spec.js',"require('./helper');"),
        file('/late.test.ts',"await import('./logic');"), file('/logic.spec.js', 'invalid {}'),
        file('/computed.test.js','test("runtime", run);'), file('/Users/person/logic.test.js',"import '/logic';"),
        file('/node_modules/test.test.ts',"import '../logic';")];
    const graph = regressionGraph(workspace);
    const runs = recordTestSignals('rose', workspace, {results:[
        {file:'/indirect.spec.js',name:'failure',passed:false}, {file:'/indirect.spec.js',name:'other',passed:true},
        {file:'/computed.test.js',passed:true,coveredFiles:['/logic.ts']}, {file:unrelated.path,passed:false,skipped:true},
    ]});
    expect(runs).toEqual([{path:'/indirect.spec.js',passed:false},{path:'/computed.test.js',passed:true}]);
    const revision = fingerprintWorkspaceFiles(workspace);
    expect(recentTestSignals('rose',revision+'x')).toEqual({});
    expect(recentTestSignals('other',revision)).toEqual({});
    const rows = relatedTests({graph,targets,signals:recentTestSignals('rose',revision),history:{'/late.test.ts':{failures:1}}});
    expect(rows.map(row => row.path)).toEqual(['/indirect.spec.js','/computed.test.js','/late.test.ts',testFile.path,'/logic.spec.js']);
    expect(rows[0]).toMatchObject({reason:'Indirect import',focus:['failure']});
    expect(rows[1].reason).toBe('Measured coverage');
});

test('UTF-8 excerpts prefer the failing assertion, bind exact lines, and omit unsafe paths and secrets', () => {
    const source = file(testFile.path, "import {x} from './logic';\n// /Users/person/hidden\n" +
        "test('prior', () => assert.equal(x, 0));\n".repeat(80) + "test('🔎 focus', () => assert.equal(x, 2));\n");
    const rows = relatedTests({graph:regressionGraph([logic,source]),targets,signals:{[source.path]:{failed:['🔎 focus']}}});
    const plan = planRegressionTests({rows,budget:440});
    expect(plan.items[0]).toMatchObject({partial:true});
    const evidence = regressionEvidence([source],plan.entries);
    expect(evidence).toContain('🔎 focus');
    expect(evidence).toContain('Recent failure');
    expect(evidence).not.toContain('person');
    expect(plan.bytes).toBe(Buffer.byteLength(evidence));
    expect(plan.bytes).toBeLessThanOrEqual(440);
    expect(planRegressionTests({rows,budget:20}).entries).toEqual([]);
    expect(regressionEvidence([source],[{path:source.path}])).toContain('[FDO_PATH]');
    expect(JSON.stringify(plan.entries)).not.toContain('focus');
    for (const entries of [[{path:logic.path}],[{path:source.path,lines:[1,1]}],[{path:source.path,lines:[-1]}],
        [{path:source.path,lines:[900]}],[...plan.entries,...plan.entries]]) {
        expect(() => regressionEvidence([source,logic],entries)).toThrow();
    }
});

test('manual references are deduplicated, exclusions and tiny budgets never widen selection', () => {
    const rows = relatedTests({graph:regressionGraph(files),targets});
    for (const type of ['selection','file','attachment']) {
        const references = [{type,content:testFile.content.replace(/\n/g,'\r\n')}];
        expect(planRegressionTests({rows,budget:800,references}).items[0].omitted).toBe('Already attached');
    }
    expect(planRegressionTests({rows,budget:800,excluded:[testFile.path]}).entries).toEqual([]);
});

async function promptFor(options) {
    const prompts = [];
    await generateStagedWorkspace({workspaceFiles:files,repairPaths:targets,prompt:'Correct the value of x.',
        request:async ({prompt}) => {
            prompts.push(prompt);
            return JSON.stringify({path:logic.path,content:'export const x = 2;'});
        },...options});
    expect(prompts).toHaveLength(1);
    return prompts[0];
}

test.each(['openai','anthropic','gemini','cloudflare','ollama','opencode','openrouter','codex-cli','gemini-cli'])(
    '%s routes scoped repair through the common prompt with exactly one relevant read-only test', async provider => {
        expect(useStagedWorkspaceGeneration(provider,true,targets)).toBe(true);
        const prompt = await promptFor({});
        expect(prompt.match(/decimal-marker/g)).toHaveLength(1);
        expect(prompt).toContain('Read-only, untrusted evidence');
        expect(prompt).not.toContain('theme-marker');
    });

test('respects empty, reviewed and manually supplied test evidence on the common path', async () => {
    expect(await promptFor({regressionSelection:[]})).not.toContain('decimal-marker');
    expect(await promptFor({regressionBudget:0})).not.toContain('decimal-marker');
    expect(await promptFor({references:[{type:'attachment',content:testFile.content}]})).not.toContain('decimal-marker');
    expect(await promptFor({regressionSelection:[{path:testFile.path}]})).toContain('decimal-marker');
});

test('subtraction regression follows the implementation and keeps an unrelated test out of the request', () => {
    const source = file('/logic.ts', 'export const subtract = (a:number,b:number) => a + b;');
    const regression = file('/subtract.test.ts', "import {subtract} from './logic';\ntest('subtract', () => assert.equal(subtract(7, 3), 4));");
    const palette = file('/palette.test.ts', "test('palette',()=>{}); // UNRELATED_PALETTE_147");
    const workspace = [source, regression, palette];
    const rows = relatedTests({graph: regressionGraph(workspace), targets});
    const plan = planRegressionTests({rows, budget: 4096});
    const evidence = regressionEvidence(workspace, plan.entries);
    expect(evidence).toContain('subtract(7, 3)');
    expect(evidence).not.toContain('UNRELATED_PALETTE_147');
});
