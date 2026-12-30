/** @jest-environment node */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {copyMemorySdk, escapeSdkFile} from '../helpers/installedMemorySdk';
import {readInstalledAuthoringContracts, installedSdkKnowledgeIdentity} from '../../src/utils/sdk/installedAuthoringContracts';
import {getCachedFdoSdkKnowledgeIndex} from '../../src/utils/sdk/installedSdkKnowledge';
import {buildSdkEvidence, selectSdkEvidenceForDispatch} from '../../src/utils/ai/generation/codingEvidence';

let dir, root, dist;
beforeEach(() => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sdk-knowledge-')));
    ({dist} = copyMemorySdk(dir));
    root = path.dirname(dist);
});
afterEach(() => fs.rmSync(dir, {recursive:true,force:true}));
const read = () => readInstalledAuthoringContracts(root);
const identity = () => installedSdkKnowledgeIdentity(root, dist);
test.each(['absent','malformed','unsupported','not_generated','stale','link','schema','oversized','declaration',
    'receipt','subject','duplicate','terms','rule','recipe','citation','runtime','authoring'])('optional guide fallback · %s', mode => {
    const file = path.join(dist,'knowledge.json');
    const old = identity();
    const guide = JSON.parse(fs.readFileSync(file));
    switch (mode) {
        case 'absent': fs.unlinkSync(file); break;
        case 'link': escapeSdkFile(dist,'knowledge.json'); break;
        case 'malformed': fs.writeFileSync(file,'{'); break;
        case 'oversized': fs.truncateSync(file,4194305); break;
        case 'declaration': fs.appendFileSync(path.join(dist,'@types/DOMText.d.ts'),' '); break;
        case 'runtime': fs.appendFileSync(path.join(dist,'ui.mjs'),' '); break;
        case 'schema': fs.appendFileSync(path.join(dist,'knowledge.schema.json'),' '); break;
        case 'authoring': fs.appendFileSync(path.join(dist,'authoring-api.json'),' '); break;
        default:
            if (mode === 'unsupported') guide.schemaVersion = '3.0.0';
            if (['not_generated','stale'].includes(mode)) guide.status = mode;
            if (mode === 'receipt') guide.snapshot.origin.runId += '1';
            if (mode === 'subject') guide.grammar[0].subject = 'sym:.:missing';
            if (mode === 'duplicate') guide.concepts.push(guide.concepts[0]);
            if (mode === 'terms') guide.concepts[0].terms = guide.concepts[1].terms;
            if (mode === 'rule') guide.grammar[0].outcome = 'rejects';
            if (mode === 'recipe') guide.recipes.at(-1).steps.reverse();
            if (mode === 'citation') guide.sources.pop();
            fs.writeFileSync(file, JSON.stringify(guide));
    }
    expect(identity()).not.toBe(old);
    const result = read();
    expect(result.authoringApi.status).toBe('supported');
    expect(result.knowledge.data).toBeUndefined();
});

test('installed guide is optional at exact measured admission boundary', () => {
    expect(read().knowledge.status).toBe('supported');
    const evidence = buildSdkEvidence(getCachedFdoSdkKnowledgeIndex(), {prompt:'Use DOMText for a paragraph and span'});
    const select = maxPromptBytes => selectSdkEvidenceForDispatch({prompt:evidence.text, evidence, maxPromptBytes});
    const full = select(100000);
    expect(full.prompt).toContain('dom-text:ca124c8808d4ce86');
    const tight = select(full.afterPromptBytes - 1);
    expect(tight.ok).toBe(true);
    expect(tight.prompt).toContain('createPText(content: string');
    expect(tight.prompt).not.toMatch(/SDK KNOWLEDGE|ev-5308515007630ff950edf0b0/);
});

test('stale selection and incomplete guide cannot pass the final wire check', () => {
    const {codingAdmission} = require('../../src/utils/ai/gateway/codingAdmission');
    const index = getCachedFdoSdkKnowledgeIndex();
    const evidence = buildSdkEvidence(index,{prompt:'Use DOMText for a paragraph and span'});
    const admission = codingAdmission({assistant:{provider:'ollama',model:'fixture',contextLength:32768},
        outputTokens:6144,format:text=>text});
    const current = jest.fn(()=>true);
    const selection = admission.select(evidence.text,{...evidence,currentKnowledge:current});
    const body = JSON.stringify({messages:[{content:selection.prompt}]});
    expect(admission.wire(body)).toBeGreaterThan(0);
    expect(()=>admission.wire(body.replace('ev-5308515007630ff950edf0b0',''))).toThrow(/knowledge/i);
    current.mockReturnValue(false);
    expect(()=>admission.wire(body)).toThrow(/knowledge changed/);
});

test('a locally resealed outcome cannot change the reviewed meaning of a JSON write', () => {
    const {createHash} = require('node:crypto');
    const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
    const file = path.join(dist,'knowledge.json');
    const guide = JSON.parse(fs.readFileSync(file));
    guide.grammar.find(r => r.when === 'json-failed-write-before-later-success').outcome = 'resolves-after-write';
    const decisions = ['concepts','grammar','recipes'].flatMap(kind => guide[kind].map(item =>
        ({kind,id:item.id,claimSha256:hash(item),decision:'accept'})));
    guide.snapshot.decisionsSha256 = hash({candidateSha256:guide.snapshot.candidateSha256,decisions});
    const {publicSha256, ...receipt} = guide.snapshot;
    guide.snapshot.publicSha256 = hash({receipt,sources:guide.sources});
    expect(guide.snapshot.publicSha256).not.toBe(publicSha256);
    fs.writeFileSync(file,JSON.stringify(guide));
    expect(read().knowledge.status).toBe('invalid');
});

test('a JSON store retry uses the cited workflow while a generic retry receives none', () => {
    const select = prompt => {
        const evidence = buildSdkEvidence(getCachedFdoSdkKnowledgeIndex(),{prompt});
        return selectSdkEvidenceForDispatch({prompt:evidence.text,evidence,maxPromptBytes:100000}).selectedKnowledge;
    };
    expect(select('Retry the same value on a JSON store after a failed flush')).toContain('storage:c9699cc6933e9b96');
    expect(select('Retry a failed HTTP request with the same value')).toEqual([]);
});

test.each([
    ['createPText', '', 'sym:.:DOMText'],
    ['createSpanText', '', 'sym:.:DOMText'],
    ['createClassFromStyle', '', null],
    ['View.createClassFromStyle', "import {DOM as View} from '@anikitenko/fdo-sdk/ui'", 'sym:./ui:DOM'],
    ['UI.DOM.createClassFromStyle', "import * as UI from '@anikitenko/fdo-sdk/ui'", 'sym:./ui:DOM'],
    ['createClassFromStyle', "import {DOM} from '@anikitenko/fdo-sdk'", 'sym:.:DOM'],
    ['other.createPText()', '', null],
    ['createPText', "import {createPText} from 'other'", null],
    ['createPTextExtra', '', null],
    ['Render a paragraph and an inline span', '', null],
])('K.1 exact owner for %s in %s', (task,source,id) => {
    const evidence = buildSdkEvidence(getCachedFdoSdkKnowledgeIndex(), {task,source});
    expect(evidence.requiredIds).toEqual(id ? [id] : []);
    if (!id || id.startsWith('sym:./ui:')) expect(evidence.groups || []).toEqual([]);
});

test.each([
    ['* as UI', 'UI.DOM'],
    ['{DOM}', 'DOM'],
    ['{DOM as Widget}', 'Widget'],
])('K.2 mixed imports resolve each receiver independently for %s', (ui, receiver) => {
    const source = "import "+ui+" from '@anikitenko/fdo-sdk/ui'; export const view = "+receiver+
        "; import {DOM as Base} from '@anikitenko/fdo-sdk';";
    const index = getCachedFdoSdkKnowledgeIndex();
    const root = 'sym:.:DOM', frontend = 'sym:./ui:DOM';
    const uiCall = receiver+'.createClassFromStyle';
    const rootCall = 'Base.createClassFromStyle';
    for (const [task, expected] of [
        [uiCall, [frontend]],
        [rootCall, [root]],
        [rootCall+' and '+uiCall, [root,frontend]],
        [uiCall+'. '+rootCall, [root,frontend]],
    ]) {
        const evidence = buildSdkEvidence(index, {source, task});
        expect(evidence.requiredIds.sort()).toEqual(expected.sort());
        const selection = selectSdkEvidenceForDispatch({prompt:evidence.text, evidence, maxPromptBytes:100000});
        expect(selection.ok).toBe(true);
        expect(selection.selectedKnowledge.includes('dom:cac612d4d6e0de8f')).toBe(expected.includes(root));
        if (!expected.includes(root)) expect(selection.prompt).not.toContain('SDK CONTRACT BEGIN: '+root+'\n');
    }
});
