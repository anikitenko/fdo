import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseReport, jsonSchema, fingerprint } from './contract.mts';
import { save, details, list, summarize, withStore } from './store.mjs';
import { issuePreview, submitIssue } from './github.mjs';

const draft = {
    source: 'agent',
    category: 'sdk-bug',
    component: 'SDK',
    title: 'Fixture loses state',
    description: 'Synthetic SDK fixture',
    versions: { sdk: '1.9.2' },
    expected: 'State survives a reload',
    observed: 'Fixture state is empty',
    evidence: {
        origin: 'agent',
        basis: 'observed',
        errorCode: 'EMPTY',
        symbol: 'fixture.reload',
        tests: ['reload.test'],
    },
};
const make = (extra = {}) => parseReport({ ...draft, ...extra }, true);
function setup(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'feedback-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return { dir, store: (fn) => withStore(dir, fn) };
}
test('portable schema matches validator and provenance cannot assign review status', () => {
    assert.deepEqual(JSON.parse(fs.readFileSync('contracts/developer-feedback-v1.schema.json')), jsonSchema);
    const report = make();
    assert.deepEqual(parseReport(report), report);
    for (const change of [
        { schemaVersion: 2 },
        { status: 'confirmed' },
        { category: 'arbitrary' },
        { createdAt: 'yesterday' },
        { description: 'x'.repeat(33000) },
        { attachments: ['/tmp/private'] },
        { id: null },
    ]) {
        assert.throws(() => parseReport({ ...report, ...change }));
    }
    assert.equal(
        make({ description: 'Bearer fake-token at /Users/private/project' }).description,
        'Bearer REDACTED at HOME/project',
    );
});
test('grouping preserves distinct evidence, version boundaries and replay semantics', (t) => {
    const { store } = setup(t);
    const a = make({ project: 'a' }),
        b = make({ project: 'b', component: 'sdk' }),
        c = make({ versions: { sdk: '2' } });
    for (const r of [a, b, c]) store((db) => save(db, r));
    assert.equal(store((db) => save(db, a)).created, false);
    assert.throws(() => store((db) => save(db, { ...a, title: 'changed' })));
    assert.equal(store((db) => details(db, a.id)).status, 'reported');
    const sum = store((db) => summarize(list(db, {})));
    assert.equal(sum.uniqueGroups, 2);
    assert.equal(sum.groups.find((g) => g.occurrences === 2).projects, 2);
    assert.notEqual(fingerprint(make({ evidence: undefined })), fingerprint(make({ evidence: undefined })));
});
// Represent the existing maintainer workflow, including its durable review event.
function reviewed(db, id, status='accepted') {
    db.prepare("INSERT INTO reviews VALUES(?,1,?,'fixture-test','2026-01-01')").run(id,status);
    db.prepare("UPDATE reports SET status=?,review='fixture-test',revision=1 WHERE id=?").run(status,id);
}

test('approval binds destination and content, confirmed replay makes one request', async (t) => {
    const { store } = setup(t);
    const report = make();
    store((db) => save(db, report));
    assert.throws(() => store((db) => issuePreview(db, report.id, 'owner/repo')));
    store((db) => reviewed(db,report.id,'confirmed'));
    const preview = store((db) => issuePreview(db, report.id, 'owner/repo'));
    await assert.rejects(submitIssue(store, report.id, 'other/repo', preview.approval, 'test', assert.fail));
    assert.deepEqual(store(db => issuePreview(db, report.id, 'anikitenko/fdo')).payload, {...preview.payload, labels:['dev-feedback', 'bug']});
    assert.equal(preview.payload.title, report.title);
    let calls = 0;
    const request = async (url, opts) => {
        calls++;
        assert.deepEqual(JSON.parse(opts.body), preview.payload);
        return { status: 201, json: async () => ({
            ...preview.payload, labels: preview.payload.labels.map(name => ({ name })), number: 8,
            repository_url: 'https://api.github.com/repos/owner/repo',
            html_url: 'https://github.com/owner/repo/issues/8',
        }) };
    };
    const submit = () => submitIssue(store, report.id, 'owner/repo', preview.approval, 'test', request);
    assert.equal((await submit()).created, true);
    assert.equal((await submit()).created, false);
    assert.equal(calls, 1);
    const sec = make({ category: 'security' });
    store((db) => {
        save(db, sec);
        reviewed(db,sec.id);
    });
    assert.throws(() => store((db) => issuePreview(db, sec.id, 'owner/repo')), /private/);
});
test('ambiguous GitHub failures retain reservation', async (t) => {
    const { store } = setup(t),
        r = make();
    store((db) => {
        save(db, r);
        reviewed(db,r.id);
    });
    const { approval } = store((db) => issuePreview(db, r.id, 'owner/repo'));
    await assert.rejects(
        submitIssue(store, r.id, 'owner/repo', approval, 'test', async () => ({ status: 502 })),
        /502/,
    );
    await assert.rejects(submitIssue(store, r.id, 'owner/repo', approval, 'test', assert.fail), /pending/);
});
test('CLI stdin, export, validation, review and deletion use the public envelope', (t) => {
    const { dir } = setup(t);
    function cli(args, input) {
        const child = spawnSync(
            process.execPath,
            ['dist/cli/fdo.cjs', '--json', 'feedback', '--store', dir, ...args],
            { input, encoding: 'utf8' },
        );
        assert.equal(child.status, 0, child.stdout + child.stderr);
        return JSON.parse(child.stdout).data;
    }
    const { id } = cli(['create', '-'], JSON.stringify(draft));
    const file = path.join(dir, 'artifact.json');
    cli(['export', id, '-o', file]);
    assert.equal(cli(['validate', file]).valid, true);
    assert.equal(cli(['import', file]).created, false);
    cli(['review', id, 'resolved', '--evidence', 'fix-1']);
    cli(['review', id, 'regression-verified', '--evidence', 'test-1']);
    assert.equal(cli(['summarize']).counts.status['regression-verified'], 1);
    assert.equal(cli(['delete', id]).deleted, 1);
});

test('transaction rollback, retention, corruption and independent stores', (t) => {
    const { dir, store } = setup(t);
    const report = make();
    assert.throws(() =>
        store((db) => {
            save(db, report);
            throw Error('interrupted');
        }),
    );
    assert.equal(store((db) => list(db, {})).length, 0);
    store((db) => save(db, report));
    assert.equal(withStore(path.join(dir, 'another'), (db) => list(db, {})).length, 0);
    store((db) => db.prepare('UPDATE reports SET received=0').run());
    const result = spawnSync(process.execPath, [
        'dist/cli/fdo.cjs',
        '--json',
        'feedback',
        '--store',
        dir,
        'prune',
        '--days',
        '10',
    ]);
    assert.equal(JSON.parse(result.stdout).data.deleted, 1);
    fs.writeFileSync(path.join(dir, 'feedback.sqlite'), 'invalid database');
    assert.throws(() => store((db) => list(db, {})));
});
test('concurrent imports retain one copy and one receipt', async (t) => {
    const { dir, store } = setup(t);
    const report = make();
    const fixture = path.join(dir, 'observation.json');
    fs.writeFileSync(fixture, JSON.stringify(report));
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const outcomes = await Promise.all(
        Array.from({ length: 4 }, () =>
            promisify(execFile)(process.execPath, [
                'dist/cli/fdo.cjs',
                '--json',
                'feedback',
                '--store',
                dir,
                'import',
                fixture,
            ]),
        ),
    );
    assert.equal(outcomes.filter((x) => JSON.parse(x.stdout).data.created).length, 1);
    assert.equal(store((db) => list(db, {})).length, 1);
});
test('publication errors, labels, changes after approval and issue lookup', async (t) => {
    const { lookupIssues } = await import('./github.mjs');
    const { store } = setup(t),
        r = make();
    store((db) => {
        save(db, r);
        reviewed(db,r.id);
    });
    const preview = store((db) => issuePreview(db, r.id, 'owner/repo'));
    assert.deepEqual(preview.payload.labels, ['bug']);
    for (const status of [401, 403, 429]) {
        await assert.rejects(
            submitIssue(store, r.id, 'owner/repo', preview.approval, 'test', async () => ({ status })),
            new RegExp(String(status)),
        );
    }
    store((db) => db.prepare('UPDATE reports SET revision=revision+1').run());
    await assert.rejects(
        submitIssue(store, r.id, 'owner/repo', preview.approval, 'test', assert.fail),
        /preview/,
    );
    const result = await lookupIssues(store, r.id, 'owner/repo', 'test', async (url) => {
        assert.equal(new URL(url).hostname, 'api.github.com');
        return { ok: true, status: 200, json: async () => ({ items: [{ number: 5 }] }) };
    }, store(db => issuePreview(db,r.id,'owner/repo','lookup')));
    assert.deepEqual(result.candidates, ['https://github.com/owner/repo/issues/5']);
});

test('migrates an existing v1 database while preserving original evidence', async (t) => {
    const { DatabaseSync } = await import('node:sqlite');
    const { dir, store } = setup(t),
        report = make();
    const db = new DatabaseSync(path.join(dir, 'feedback.sqlite'));
    db.exec(
        "CREATE TABLE reports(id TEXT PRIMARY KEY,body TEXT,signature TEXT,status TEXT DEFAULT 'reported',review TEXT,received INTEGER); PRAGMA user_version=1",
    );
    db.prepare('INSERT INTO reports(id,body,signature,received) VALUES(?,?,?,?)').run(
        report.id,
        JSON.stringify(report),
        fingerprint(report),
        1,
    );
    db.close();
    assert.deepEqual(store((conn) => details(conn, report.id)).report, report);
    store((conn) => conn.exec('PRAGMA user_version=999'));
    assert.throws(() => store((conn) => list(conn, {})), /Unsupported/);
});
test('import rejects symlinks and oversized input, and blocks raw private evidence', (t) => {
    const { dir } = setup(t),
        report = make();
    function validate(file) {
        const result = spawnSync(process.execPath, [
            'dist/cli/fdo.cjs',
            '--json',
            'feedback',
            'validate',
            file,
        ]);
        assert.equal(result.status, 1);
        assert.equal(JSON.parse(result.stdout).ok, false);
    }
    const existing = path.join(dir, 'large.json');
    fs.writeFileSync(existing, ' '.repeat(32769));
    validate(existing);
    if (process.platform !== 'win32') {
        fs.writeFileSync(existing, JSON.stringify(report));
        const link = path.join(dir, 'link');
        fs.symlinkSync(existing, link);
        validate(link);
    }
    assert.equal(
        make({ description: '-----BEGIN PRIVATE KEY-----\nfixture\n-----END PRIVATE KEY-----' }).description,
        'REDACTED',
    );
});
test('correcting a candidate group preserves reports and independent evidence', (t) => {
    const { dir, store } = setup(t),
        a = make(),
        b = make();
    store((db) => {
        save(db, a);
        save(db, b);
    });
    for (const [target, groups] of [
        ['separate', 2],
        ['auto', 1],
    ]) {
        const result = spawnSync(process.execPath, [
            'dist/cli/fdo.cjs',
            '--json',
            'feedback',
            '--store',
            dir,
            'group',
            b.id,
            target,
        ]);
        assert.equal(result.status, 0);
        assert.equal(store((db) => summarize(list(db, {}))).uniqueGroups, groups);
        assert.deepEqual(store((db) => details(db, b.id)).report, b);
    }
});

test('an uncertain submission can be reconciled from a matching remote issue', async (t) => {
    const { reconcileIssue } = await import('./github.mjs');
    const { store } = setup(t),
        r = make();
    store((db) => {
        save(db, r);
        reviewed(db,r.id);
    });
    const preview = store((db) => issuePreview(db, r.id, 'owner/repo'));
    await assert.rejects(
        submitIssue(store, r.id, 'owner/repo', preview.approval, 'test', async () => {
            throw Error('timeout');
        }),
    );
    const read = store(db => issuePreview(db,r.id,'owner/repo','reconcile','7'));
    await assert.rejects(
        reconcileIssue(store, r.id, 'owner/repo', '7', 'test', async () => ({
            ok: true, status: 200,
            json: async () => ({ number: 7, body: 'other' }),
        }), read),
    );
    const reconciled = await reconcileIssue(store, r.id, 'owner/repo', '7', 'test', async () => ({
        ok: true, status: 200,
        json: async () => ({
            ...preview.payload, labels: preview.payload.labels.map(name => ({ name })), number: 7,
            repository_url: 'https://api.github.com/repos/owner/repo',
            html_url: 'https://github.com/owner/repo/issues/7',
        }),
    }), read);
    assert.equal(reconciled.url, 'https://github.com/owner/repo/issues/7');
    assert.equal(store((db) => details(db, r.id)).issues[0].url, reconciled.url);
});

test('project-scoped aggregates and paginated details exclude private, unrelated and security evidence', async t=>{
    const {overview,findingPage,findingDetail}=await import('./store.mjs');
    const {store}=setup(t),scope={project:'alpha'};
    const base=make({project:'alpha'});
    const hidden=[make({project:'beta'}),make({project:'alpha',category:'security'}),make({project:'alpha',sensitivity:'private'}),make()];
    store(db=>{
        save(db,base);
        for(let n=0;n<20;n++)save(db,make({project:'alpha'}));
        for(const row of hidden)save(db,row);
        assert.equal(overview(db,{},scope).total,21);
        assert.equal(findingPage(db,{offset:0},scope).findings.length,20);
        assert.equal(findingPage(db,{offset:20},scope).findings.length,1);
        for(const row of hidden)assert.equal(findingDetail(db,row.id,scope),null);
        const detail=findingDetail(db,base.id,scope);
        assert.equal(detail.occurrences,21);
        assert.equal(Object.hasOwn(detail,'evidence'),false);
        assert.equal(overview(db,{since:'2099-01-01'},scope).total,0);
    });
});

test('filter alternatives share project isolation, date and verification constraints with finding pages', async t => {
    const {overview, filterOptions, findingPage} = await import('./store.mjs');
    const {overviewFilters} = await import('./overview.mts');
    const {store} = setup(t);
    store(db => {
        for (const component of ['sdk','cli','docs']) save(db, make({component, project:'alpha'}));
        save(db, make({component:'other-project', project:'beta'}));
        save(db, make({component:'private', project:'alpha', sensitivity:'private'}));
        const scope = {project:'alpha'};
        const options = filterOptions(db,scope);
        assert.deepEqual(options.component,['cli','docs','sdk']);
        const filters = overviewFilters.parse({component:['cli','sdk'], sdk:['1.9.2'], dates:options.dates,
            verification:['unverified','confirmed']});
        assert.equal(overview(db,filters,scope).total,2);
        assert.equal(findingPage(db,{filters},scope).total,2);
        assert.equal(overview(db,{...filters,severity:['critical']},scope).total,0);
        assert.equal(overviewFilters.safeParse({component:Array(9).fill('cli')}).success,false);
    });
});
