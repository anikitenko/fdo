import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { parseReport, fingerprint } from './contract.mts';
import { withStore, feedbackDirectory, feedbackIdentity, details, overview, save } from './store.mjs';
import { bindPublicationAliases, publication, reserve, complete, associate, release } from './publications.mjs';

const run = promisify(execFile);
const repo = 'anikitenko/fdo', sdk = 'anikitenko/fdo-sdk';
const preview = { approval: 'a'.repeat(64), digest: 'd'.repeat(64) };
const issue = 'https://github.com/anikitenko/fdo/issues/42';

function fixture(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'feedback-ledger-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return { dir, file: path.join(dir, 'feedback.sqlite'), store: (fn) => withStore(dir, fn) };
}
function report(component = 'widget') {
    return parseReport({
        category: 'sdk-bug', source: 'human', component, title: 'Synthetic widget', description: 'Widget sizes',
        evidence: { origin: 'user', basis: 'observed', errorCode: 'SIZE', fixture: 'widget' },
    }, true);
}
function regroup(db, id, fingerprint) {
    bindPublicationAliases(db, id);
    db.prepare('UPDATE reports SET groupOverride=?,revision=revision+1 WHERE id=?').run(fingerprint, id);
    bindPublicationAliases(db, id);
}

test('v4 open upgrades URLs and pending in place and does not fabricate sender or payload evidence', t => {
    const { file, store } = fixture(t);
    const known = report(), pending = report('button');
    const old = new DatabaseSync(file);
    old.exec(`CREATE TABLE reports(id TEXT PRIMARY KEY,body TEXT NOT NULL,signature TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'reported',review TEXT,received INTEGER NOT NULL,
        revision INTEGER NOT NULL DEFAULT 0,groupOverride TEXT);
        CREATE TABLE reviews(reportId TEXT REFERENCES reports(id) ON DELETE CASCADE,revision INTEGER,
        status TEXT NOT NULL,evidence TEXT NOT NULL,at TEXT NOT NULL,PRIMARY KEY(reportId,revision));
        CREATE TABLE submissions(repo TEXT NOT NULL,fingerprint TEXT NOT NULL,url TEXT,PRIMARY KEY(repo,fingerprint));
        PRAGMA user_version=4`);
    for (const row of [known, pending]) {
        old.prepare('INSERT INTO reports(id,body,signature,received) VALUES(?,?,?,0)')
            .run(row.id, JSON.stringify(row), fingerprint(row));
        old.prepare('INSERT INTO submissions VALUES(?,?,?)').run(repo, fingerprint(row), row === known ? issue : null);
    }
    old.close();
    assert.throws(() => store(() => { throw Error('interrupted upgrade'); }), /interrupted upgrade/);
    const reopened = new DatabaseSync(file);
    assert.equal(reopened.prepare('PRAGMA user_version').get().user_version, 4);
    assert.equal(reopened.prepare('SELECT count(*) AS n FROM submissions').get().n, 2);
    reopened.close();
    store(db => {
        assert.equal(db.prepare('PRAGMA user_version').get().user_version, 5);
        for (const row of [known, pending]) regroup(db, row.id, row.id);
    });
    for (const row of [known, pending]) {
        const entry = store(db => publication(db, row.id, repo));
        assert.equal(entry.state, row === known ? 'legacy' : 'pending');
        for (const key of ['reportId','reportDigest','approval','digest','revision']) assert.equal(entry[key], null);
        assert.equal(entry.url, row === known ? issue : null);
        assert.throws(() => store(db => reserve(db, row.id, repo, preview)), /already/);
        assert.deepEqual(store(db => details(db, row.id).report), row);
    }
});

test('the same UUID uses one publication even when the portable spelling and fallback fingerprint change', t => {
    const { store } = fixture(t);
    const original = parseReport({ ...report(), id: '11111111-abcd-4abc-abcd-111111111111', evidence: undefined });
    const upper = parseReport({ ...original, id: original.id.toUpperCase() });
    assert.notEqual(fingerprint(original), fingerprint(upper));
    const entry = store(db => {
        save(db, upper);
        return reserve(db,upper.id,repo,preview);
    });
    store(db => {
        db.exec('DELETE FROM reports');
        save(db, original);
        assert.equal(details(db,original.id).report.id, original.id);
        assert.equal(publication(db,original.id,repo)?.key,entry.key);
        assert.throws(() => reserve(db,original.id,repo,preview), /already/);
    });
    const digest = report => createHash('sha256').update(JSON.stringify(report)).digest('hex');
    assert.equal(entry.reportDigest, digest(upper));
    assert.notEqual(entry.reportDigest, digest(original));
});

test('identity survives regroup, receipt deletion, pruning and later imports, without copying local review', t => {
    const { store } = fixture(t);
    const first = report(), peer = report(), variant = report('second');
    const reservation = store(db => {
        for (const row of [first, peer]) save(db, row);
        db.prepare('INSERT INTO desktop_receipts(reportId,family,payload) VALUES(?,?,?)').run(first.id, 'family', Buffer.from('x'));
        db.exec("UPDATE reports SET status='confirmed',revision=3");
        return reserve(db, first.id, repo, preview);
    });
    store(db => {
        regroup(db, first.id, 'a'.repeat(64));
        regroup(db, peer.id, 'b'.repeat(64));
        save(db, variant);
        db.prepare('INSERT INTO desktop_receipts(reportId,family,payload) VALUES(?,?,?)').run(variant.id, 'family', Buffer.from('y'));
        bindPublicationAliases(db, variant.id);
        assert.equal(overview(db, {}).eligible, 0);
        assert.equal(reservation.revision, 3);
        for (const {id} of [first,peer,variant]) assert.equal(publication(db,id,repo).key, reservation.key);
        db.exec('DELETE FROM reports');
        assert.equal(db.prepare('SELECT COUNT(*) AS n FROM desktop_receipts').get().n, 0);
    });
    store(db => {
        for (const row of [first, peer, variant]) {
            save(db, row);
            assert.equal(details(db, row.id).status, 'reported');
            assert.equal(publication(db, row.id, repo).key, reservation.key);
        }
        assert.equal(complete(db, reservation.key, issue, 'submitted').url, issue);
        assert.equal(release(db, reservation.key), false);
        assert.throws(() => complete(db, reservation.key, issue + '1', 'associated'));
    });
    assert.equal(store(db => details(db, variant.id).issues[0].url), issue);
    assert.throws(() => store(db => associate(db, variant.id, repo, issue, preview)), /already/);
    const url = 'https://github.com/anikitenko/fdo-sdk/issues/7';
    assert.equal(store(db => associate(db, variant.id, sdk, url, preview)).state, 'associated');
    assert.equal(store(db => details(db, variant.id).issues.length), 2);
});

test('a late completion or release cannot consume another attempt', t => {
    const { store } = fixture(t);
    const row = report();
    store(db => save(db, row));
    const prior = store(db => reserve(db,row.id,repo,preview));
    assert.equal(store(db => release(db, prior.key)), true);
    const current = store(db => reserve(db,row.id,repo,preview));
    assert.notEqual(current.key, prior.key);
    assert.throws(() => store(db => complete(db, prior.key, issue, 'submitted')));
    assert.equal(store(db => release(db, prior.key)), false);
    assert.equal(store(db => publication(db,row.id,repo)).state, 'pending');
});

test('two actual independent writers to the same profile can acquire only one durable reservation', async t => {
    const { dir, store } = fixture(t);
    const rows = [report(),report()];
    store(db => rows.forEach(row=>save(db,row)));
    const child = `import {withStore} from './store.mjs'; import {reserve} from './publications.mjs';
        withStore(process.argv[1],db=>reserve(db,process.argv[2],process.argv[3],JSON.parse(process.argv[4])));`;
    const results = await Promise.allSettled(rows.map(row => run(process.execPath,
        ['--input-type=module','-e',child,dir,row.id,repo,JSON.stringify(preview)],
        { cwd: import.meta.dirname, env: { HOME:dir } })));
    assert.equal(results.filter(r => r.status==='fulfilled').length, 1);
    assert.match(results.find(r=>r.status==='rejected').reason.stderr, /already/);
    assert.equal(store(db => db.prepare('SELECT COUNT(*) AS n FROM submissions').get().n), 1);
    assert.equal(store(db=>publication(db,rows[0].id,repo).key), store(db=>publication(db,rows[1].id,repo).key));
});

test('feedback identity binds canonical directory, DB and file identity, even for copied profiles', t => {
    const { dir, file, store } = fixture(t);
    const identity = store(feedbackIdentity);
    assert.equal(feedbackDirectory(dir), fs.realpathSync(dir));
    assert.equal(withStore(fs.realpathSync(dir), feedbackIdentity), identity);
    const other = fixture(t);
    fs.copyFileSync(file, other.file);
    assert.notEqual(other.store(feedbackIdentity), identity);
    fs.renameSync(file, file + '.previous');
    fs.copyFileSync(file + '.previous', file);
    assert.notEqual(store(feedbackIdentity), identity);
});

test('launcher resolves default home before stripping environment, and preserves explicit store', async t => {
    const { dir } = fixture(t);
    const launcher = path.join(dir, 'launcher.cjs');
    fs.copyFileSync(path.resolve(import.meta.dirname, '../../scripts/workspace-cli-launcher.cjs'), launcher);
    const storeModule = new URL('./store.mjs', import.meta.url).href;
    fs.writeFileSync(path.join(dir,'workspace.cjs'), `import(${JSON.stringify(storeModule)}).then(m => console.log(m.feedbackDirectory()));`);
    for (const override of [undefined, 'other']) {
        const env = { HOME: dir, USERPROFILE: dir, TMPDIR: dir, FDO_FEEDBACK_STORE: override };
        const child = await run(process.execPath,[launcher,'feedback','list'],{ env, cwd:dir });
        assert.equal(child.stdout.trim(), path.join(fs.realpathSync(dir), override ?? '.fdo-feedback'));
    }
});
