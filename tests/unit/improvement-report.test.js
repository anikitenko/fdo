/** @jest-environment node */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fingerprint, parseReport} from '../../services/feedback/contract.mts';
import {details, save, withStore} from '../../services/feedback/store.mjs';
import {buildImprovementReport, saveImprovementReport} from '../../src/utils/persistence/improvementReport';

const marker = 'private-marker@example.test /Users/Someone/private.txt Bearer synthetic-secret';
const candidate = {
    operation:'window.clearTimeout', diagnostic:'DANGEROUS_RUNTIME_API', cause:'unknown', severity:'high',
    versions:[{host:'1.0.7', sdkVersion:'1.17.0', model:marker, sdk:marker}],
    roots:[marker], recoveries:[], validations:[], contrary:[], manual:true, expiry:Date.now()+3600000,
    id:marker, project:marker, issue:marker, error:marker, helper:marker, raw:marker, paths:[marker],
};
let dir, file, store;
beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(),'opportunity-feedback-'));
    file = path.join(dir,'observation.json');
    store = path.join(dir,'sender');
});
afterEach(() => fs.rmSync(dir,{recursive:true,force:true}));

test('manual observation includes only a closed finding and public versions with a fresh portable identity', () => {
    const report = buildImprovementReport(candidate);
    expect(report).toMatchObject({schemaVersion:1, source:'human', severity:'high',
        versions:{fdo:'1.0.7', sdk:'1.17.0'}, evidence:{errorCode:'DANGEROUS_RUNTIME_API', basis:'observed'}});
    expect(report.description).toMatch(/manual/i);
    expect(report.evidence.reproduction).toContain('window.clearTimeout');
    expect(JSON.stringify(report)).not.toMatch(/private|Bearer|Users|secret|example.test|project|lineage|model|status|attachment/i);
    expect(parseReport(report)).toEqual(report);
    expect(fs.readdirSync(dir)).toEqual([]);
    const other = buildImprovementReport({...candidate,id:'other'});
    expect(report.id).not.toEqual(other.id);
    expect(fingerprint(report)).toBe(fingerprint(other));
});

test.each(['decimal','normalization','pluginDoctorReport','window.fetch'])('synthetic %s reproduction avoids inventing a version, fault or workaround', operation => {
    const report = buildImprovementReport({...candidate, operation, diagnostic:undefined, manual:false,
        versions:[{host:'1.0.7',sdkVersion:'1.17.0'},{host:'1.0.8',sdkVersion:marker}]});
    expect(report.versions).toBeUndefined();
    expect(report.evidence.reproduction).toBeTruthy();
    expect(report.regressionTest).toBeTruthy();
    expect(report.workaround).toBeUndefined();
    expect(report.description.length).toBeLessThanOrEqual(512);
    expect(report.evidence.reproduction.length).toBeLessThanOrEqual(512);
    expect(report.category).toBe('other');
});

test('synthetic edits keep the reviewed ID. Unapproved text, private data, unknown fields and sensitive reports cannot pass', () => {
    const draft = buildImprovementReport(candidate);
    const edits = {description:draft.description+' Check the result twice.', reproduction:'Repeat with an empty input.'};
    const next = buildImprovementReport(candidate,edits,draft);
    expect(next).toMatchObject({description:edits.description,id:draft.id,createdAt:draft.createdAt,
        evidence:{reproduction:edits.reproduction}});
    for (const value of [marker,'token=abc','Alice Example','private-project', 'x'.repeat(65), 'sk-'+'x'.repeat(24),
        'sample.test','case.example','TESTCASE','try.workspace','...','https://example.test','ghp_fake',
        'const value = 1','malware','security vulnerability','test '.repeat(200),'',null]) {
        for (const field of ['description','reproduction'])
            expect(() => buildImprovementReport(candidate,{[field]:value})).toThrow();
    }
    expect(() => buildImprovementReport(candidate,{project:'project'})).toThrow();
    for (const extra of [{cause:'security'},{operation:marker},{cause:'__proto__'},{roots:[]},{severity:marker}])
        expect(() => buildImprovementReport({...candidate,...extra})).toThrow();
    expect(fs.readdirSync(dir)).toEqual([]);
});

test('a single eligible root cannot imply recurrence. A synthetic edit cannot remove manual selection or attribution uncertainty', () => {
    const edits = {description:'Try a new timer.'};
    const manual = buildImprovementReport({...candidate,cause:'fdo'},edits);
    expect(manual.description).toBe(edits.description);
    expect(manual.limitations).toMatch(/manual.*suspected/i);
    const threshold = buildImprovementReport({...candidate,manual:false});
    expect(threshold.description).not.toMatch(/recurring/i);
    expect(threshold.limitations).toMatch(/threshold/i);
    expect(threshold.regressionTest).toMatch(/proposed/i);
});

test('export matches the exact local review, imports reported in a fresh store and never overwrites or duplicates a report', () => {
    const report = buildImprovementReport(candidate);
    expect(saveImprovementReport(report,file,store)).toMatchObject({id:report.id,created:true,exported:true});
    const incoming = parseReport(JSON.parse(fs.readFileSync(file,'utf8')));
    expect(incoming).toEqual(report);
    expect(withStore(store,db => details(db,report.id))).toMatchObject({report,status:'reported',reviews:[]});
    const recipient = path.join(dir,'recipient');
    withStore(recipient, db => {
        expect(save(db,incoming).created).toBe(true);
        expect(save(db,incoming).created).toBe(false);
        expect(details(db,report.id)).toMatchObject({status:'reported',report});
    });
    expect(() => saveImprovementReport(report,file,store)).toThrow();
    expect(saveImprovementReport(report,path.join(dir,'copy.json'),store).created).toBe(false);
    const revised = buildImprovementReport(candidate,{description:'Check the result twice.'},report);
    const target = path.join(dir,'conflict.json');
    expect(() => saveImprovementReport(revised,target,store)).toThrow();
    expect(fs.existsSync(target)).toBe(false);
    expect(withStore(store,db => details(db,report.id)).report).toEqual(report);
});

test('tampered, oversized and malformed exports cannot open a store or create a file', () => {
    const report = buildImprovementReport(candidate);
    for (const patch of [{project:'private'}, {description:'x'.repeat(33000)}, {schemaVersion:2}, {sensitivity:'private'}])
        expect(() => saveImprovementReport({...report,...patch},file,store)).toThrow();
    expect(() => saveImprovementReport(report,file+'.txt',store)).toThrow();
    report.description='Changed';
    expect(() => saveImprovementReport(report,file,store)).toThrow();
    expect(fs.readdirSync(dir)).toEqual([]);
});

test('evidence expiring before export or during the feedback lock cannot commit a report', () => {
    const preview = buildImprovementReport(candidate);
    const clock = jest.spyOn(Date,'now').mockReturnValue(candidate.expiry);
    try {
        expect(() => saveImprovementReport(preview,file,store)).toThrow(/expired/i);
        expect(fs.readdirSync(dir)).toEqual([]);
        clock.mockReturnValueOnce(candidate.expiry-1);
        expect(() => saveImprovementReport(preview,file,store)).toThrow(/expired/i);
        expect(fs.existsSync(file)).toBe(false);
        expect(withStore(store,db => db.prepare('SELECT count(*) AS n FROM reports').get().n)).toBe(0);
    } finally { clock.mockRestore(); }
});

test('the actual feedback CLI imports the portable observation once and refuses an unconfirmed preview', () => {
    const report = buildImprovementReport(candidate);
    saveImprovementReport(report,file,store);
    const recipient = path.join(dir,'receiver');
    // Use the same command registrar as the CLI launcher without requiring
    // generated dist files for regular Jest runs.
    const source = `
        import {Command} from 'commander';
        import {registerFeedback} from './services/feedback/cli.mjs';
        const program = new Command();
        registerFeedback(program, (_, data) => console.log(JSON.stringify(data)), {});
        await program.parseAsync(process.argv.slice(1), {from:'user'});
    `;
    const cli = (...args) => JSON.parse(execFileSync(process.execPath,
        ['--input-type=module','-e',source,'feedback','--store',recipient,...args],
        {encoding:'utf8',env:{HOME:dir},stdio:['ignore','pipe','pipe']}));
    expect(cli('validate',file)).toEqual({valid:true});
    expect(fs.existsSync(recipient)).toBe(false);
    expect(cli('import',file)).toEqual({id:report.id,created:true});
    expect(cli('import',file)).toEqual({id:report.id,created:false});
    expect(cli('inspect',report.id)).toMatchObject({status:'reported',report,revision:0,reviews:[],issues:[]});
    expect(() => cli('issue-preview',report.id,'--repo','owner/repo')).toThrow(/Maintainer review required/);
},15000);
