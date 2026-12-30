const {DatabaseSync} = require('node:sqlite');
const {randomUUID} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const limits = require('./codingMemoryLimits.cjs');

// Only opaque identifiers, retention metadata and OS-protected envelopes cross
// this boundary. All revisions of an entry live and expire together.
function openCodingMemoryDatabase(filename) {
    fs.mkdirSync(path.dirname(filename), {recursive: true});
    const db = new DatabaseSync(filename);
    function transaction(fn) {
        db.exec('BEGIN IMMEDIATE');
        try {
            const result = fn();
            db.exec('COMMIT');
            return result;
        } catch (error) {
            db.exec('ROLLBACK');
            throw error;
        }
    }
    try {
        fs.chmodSync(filename, 0o600);
        db.exec('PRAGMA busy_timeout = 5000; PRAGMA secure_delete = ON; PRAGMA foreign_keys = ON');
        transaction(() => {
            const version = db.prepare('PRAGMA user_version').get().user_version;
            if (version > 4) throw new Error('Unsupported coding memory version');
            if (!version) db.exec(`
                CREATE TABLE draft_scopes (
                    sandbox TEXT PRIMARY KEY, scope TEXT NOT NULL
                ) STRICT;
                CREATE TABLE workspaces (
                    scope TEXT PRIMARY KEY, enabled INTEGER NOT NULL, token TEXT NOT NULL
                ) STRICT;
                CREATE TABLE entries (
                    scope TEXT REFERENCES workspaces(scope) ON DELETE CASCADE,
                    id TEXT NOT NULL, updated INTEGER NOT NULL, payload BLOB NOT NULL,
                    PRIMARY KEY(scope, id)
                ) STRICT;
                CREATE INDEX expiration ON entries(updated);
            `);
            if (version < 2) db.exec(`
                ALTER TABLE workspaces ADD COLUMN capture TEXT;
                PRAGMA user_version = 2;
            `);
            if (version < 3) db.exec(`
                ALTER TABLE entries ADD COLUMN slot TEXT;
                ALTER TABLE entries ADD COLUMN expires INTEGER;
                UPDATE entries SET expires = updated + 90 * 86400000;
                DROP INDEX expiration;
                CREATE INDEX expiration ON entries(expires);
                ALTER TABLE workspaces ADD COLUMN policy BLOB;
                PRAGMA user_version = 3;
            `);
            // No backfill. A contribution lives and dies with one protected
            // case, without extending its deadline or consuming another slot.
            if (version < 4) db.exec(`
                ALTER TABLE workspaces ADD COLUMN subscriptions BLOB;
                ALTER TABLE entries ADD COLUMN contribution BLOB;
                CREATE INDEX contributions ON entries(expires) WHERE contribution IS NOT NULL;
                PRAGMA user_version = 4;
            `);
        });
    } catch (error) {
        db.close();
        throw error;
    }

    const storage = storageIdentity(filename);
    const state = scope => db.prepare('SELECT * FROM workspaces WHERE scope=?').get(scope)
        || {enabled: 0, token: null};
    // Optional v1 protected document, added only on the first explicit
    // decision. Earlier schema-4 readers select their own named columns.
    const resetDiscovery = current => Object.hasOwn(current, 'discovery') ? ', discovery=NULL' : '';
    const count = scope => db.prepare('SELECT count(DISTINCT coalesce(slot,id)) AS n FROM entries WHERE scope=?').get(scope).n;
    function prune(now) {
        const cutoff = now;
        for (const {scope} of db.prepare('SELECT DISTINCT scope FROM entries WHERE expires<=?').all(cutoff)) {
            db.prepare('UPDATE workspaces SET token=?, capture=CASE WHEN capture IS NOT NULL THEN ? END' + resetDiscovery(state(scope)) + ' WHERE scope=?').run(randomUUID(), randomUUID(), scope);
        }
        db.prepare('DELETE FROM entries WHERE expires<=?').run(cutoff);
    }
    function execute(operation, {scope, pinStorage, token, id, payload, enabled, fresh, ids, policy, deadlines, expires, days = limits.days, preserve, invalidateLessons} = {}, now = Date.now()) {
        return transaction(() => {
            prune(now);
            if (operation === 'prune') return true;
            if (operation === 'draft') {
                // A released sandbox ID can be used by a completely new plugin.
                // Keep already open windows bound to their own generation.
                const existing = db.prepare('SELECT scope FROM draft_scopes WHERE sandbox=?').get(scope);
                if (existing && !fresh) return existing.scope;
                const generation = randomUUID();
                db.prepare('INSERT OR REPLACE INTO draft_scopes VALUES (?,?)').run(scope, generation);
                return generation;
            }
            const current = state(scope);
            if (operation === 'captureState') return {
                capture: current.enabled && current.capture || null,
                ...(token !== undefined && {current: token === current.token}),
            };
            if (operation === 'read') {
                const rows = current.enabled ? db.prepare(
                    'SELECT id, updated, expires, slot, payload, contribution FROM entries WHERE scope=? ORDER BY updated DESC, id'
                ).all(scope) : [];
                return {...(pinStorage && {storage}), ...(current.enabled && current.discovery && {discovery:current.discovery}), subscriptions: current.enabled ? current.subscriptions : null, enabled: !!current.enabled, capture: current.capture || null, token: current.token, count: count(scope), policy: current.enabled ? current.policy : null, rows, now};
            }
            // A write always consumes its read token, even for clear/disable.
            // A stale create cannot repopulate a forgotten workspace.
            if (current.token !== token) return 'stale';
            if (operation === 'catalog') {
                if (!current.enabled || !current.subscriptions) return;
                const grants = db.prepare(`SELECT e.scope, e.id, e.expires, e.contribution, w.token AS sourceToken
                    FROM entries AS e INDEXED BY contributions JOIN workspaces w ON w.scope=e.scope
                    WHERE e.contribution IS NOT NULL AND e.scope<>? AND w.enabled=1 AND e.expires>? ORDER BY e.expires DESC`).all(scope, now);
                return {subscriptions: current.subscriptions, grants, now};
            }
            if (operation === 'discovery') {
                if (!current.enabled || !current.capture || !payload || !Number.isSafeInteger(expires) || now >= expires) return 'stale';
                if (!Object.hasOwn(current, 'discovery')) db.exec('ALTER TABLE workspaces ADD COLUMN discovery BLOB');
                db.prepare('UPDATE workspaces SET token=?, discovery=? WHERE scope=?').run(randomUUID(), payload, scope);
                return 'ok';
            }
            if (operation === 'configure') {
                db.prepare('UPDATE entries SET contribution=NULL WHERE scope=?').run(scope);
                db.prepare(`INSERT INTO workspaces (scope, enabled, token) VALUES (?,?,?)
                    ON CONFLICT(scope) DO UPDATE SET enabled=excluded.enabled, token=excluded.token, capture=NULL, subscriptions=NULL${resetDiscovery(current)}`)
                    .run(scope, Number(enabled), randomUUID());
                return 'ok';
            }
            // Invalidate in-flight captures on deletion, without coupling successive
            // checks in one task to unrelated note edits.
            if (operation === 'learning') {
                if (!current.enabled) return 'stale';
                db.prepare('UPDATE workspaces SET capture=?, token=?' + resetDiscovery(current) + ' WHERE scope=?')
                    .run(enabled ? randomUUID() : null, randomUUID(), scope);
                return 'ok';
            }
            if (operation === 'clear') {
                db.prepare('DELETE FROM entries WHERE scope=?').run(scope);
                db.prepare('UPDATE workspaces SET policy=NULL, subscriptions=NULL WHERE scope=?').run(scope);
            } else {
                if (!current.enabled) return 'stale';
                if (operation === 'subscribe') {
                    db.prepare('UPDATE workspaces SET subscriptions=? WHERE scope=?').run(payload, scope);
                } else if (operation === 'publishLesson' || operation === 'withdrawLesson') {
                    if (!db.prepare('UPDATE entries SET contribution=? WHERE scope=? AND id=?')
                        .run(operation === 'publishLesson' ? payload : null, scope, id).changes) return 'stale';
                } else if (operation === 'retention') {
                    db.prepare('UPDATE workspaces SET policy=? WHERE scope=?').run(policy, scope);
                    const set = db.prepare('UPDATE entries SET expires=?, contribution=NULL WHERE scope=? AND id=?');
                    for (const item of deadlines) {
                        if (!set.run(item.expires, scope, item.id).changes) throw new Error('Missing source');
                    }
                    db.prepare('DELETE FROM entries WHERE scope=? AND expires<=?').run(scope, now);
                } else if (operation === 'cleanup' || operation === 'combine' || operation === 'separate') {
                    const slot = operation === 'combine' ? randomUUID() : null;
                    for (const key of ids) {
                        const changed = operation === 'cleanup'
                            ? db.prepare('DELETE FROM entries WHERE scope=? AND id=?').run(scope, key)
                            : db.prepare('UPDATE entries SET slot=? WHERE scope=? AND id=?').run(slot, scope, key);
                        if (!changed.changes) throw new Error('Missing source');
                    }
                } else if (operation === 'forget') {
                    if (!db.prepare('DELETE FROM entries WHERE scope=? AND id=?').run(scope, id).changes) return 'stale';
                } else if (operation === 'create') {
                    if (count(scope) >= limits.entries) return 'full';
                    if (db.prepare('SELECT count(*) AS n FROM entries WHERE scope=?').get(scope).n >= limits.sources) return 'full';
                    db.prepare('INSERT INTO entries(scope,id,updated,payload,expires) VALUES (?,?,?,?,?)')
                        .run(scope, id, now, payload, now + days * 86400000);
                } else if (operation === 'revise') {
                    const updated = preserve
                        ? db.prepare('UPDATE entries SET payload=?, contribution=NULL, slot=NULL WHERE scope=? AND id=?').run(payload, scope, id)
                        : db.prepare('UPDATE entries SET updated=?, expires=?, payload=?, contribution=NULL, slot=NULL WHERE scope=? AND id=?')
                            .run(now, now + days * 86400000, payload, scope, id);
                    if (!updated.changes) return 'stale';
                } else throw new Error('Unknown memory operation');
            }
            if (invalidateLessons) db.prepare('UPDATE entries SET contribution=NULL WHERE scope=?').run(scope);
            const rotate = current.capture && ['clear', 'forget', 'cleanup', 'retention'].includes(operation);
            db.prepare('UPDATE workspaces SET token=?, capture=?' + (rotate ? resetDiscovery(current) : '') + ' WHERE scope=?')
                .run(randomUUID(), rotate ? randomUUID() : current.capture, scope);
            return 'ok';
        });
    }
    return {execute, close: () => db.close()};
}

function storageIdentity(filename) {
    try {
        const stat = fs.lstatSync(filename,{bigint:true});
        if (stat.isFile()) return JSON.stringify([fs.realpathSync(filename),String(stat.dev),String(stat.ino)]);
    } catch { return; }
}
module.exports = {openCodingMemoryDatabase, storageIdentity};

// Both admission and final commit check the actual worker's store. The
// callback either starts the bounded child synchronously or validates a
// short, no-wait CAS. Never queue a verdict on a disconnected worker.
function releaseBoundary(filename, {scope,token,capture,id,original,payload,expires,storage}, current, readOnly) {
    if (!Number.isSafeInteger(expires) || !storage || storageIdentity(filename)!==storage) return false;
    const db = new DatabaseSync(filename,{readOnly});
    try {
        db.exec('PRAGMA busy_timeout=0; PRAGMA trusted_schema=OFF;');
        db.exec(readOnly ? 'BEGIN' : 'BEGIN IMMEDIATE');
        const now = Date.now();
        if (db.prepare('PRAGMA user_version').get().user_version!==4) return false;
        const workspace = db.prepare('SELECT enabled,token,capture FROM workspaces WHERE scope=?').get(scope);
        if (!workspace?.enabled || !capture || capture !== workspace.capture || token !== workspace.token ||
            !(expires > now) || db.prepare('SELECT 1 FROM entries WHERE scope=? AND expires<=?').get(scope,now)) return false;
        if (readOnly) {
            const present = db.prepare('SELECT 1 FROM entries WHERE scope=? AND id=? AND payload=?').get(scope,id,original);
            return !!present && storageIdentity(filename)===storage && current();
        }
        const updated = db.prepare('UPDATE entries SET payload=?,contribution=NULL WHERE scope=? AND id=? AND payload=?')
            .run(payload,scope,id,original);
        if (updated.changes !== 1) return false;
        db.prepare('UPDATE workspaces SET token=? WHERE scope=?').run(randomUUID(),scope);
        if (!current() || storageIdentity(filename)!==storage || Date.now() >= expires) return false;
        db.exec('COMMIT');
        return true;
    } finally {
        // Closing an uncommitted transaction rolls it back, including when
        // the final host validation or COMMIT itself fails.
        db.close();
    }
}
module.exports.commitRelease = (file, binding, current) => releaseBoundary(file, binding, current, false);
module.exports.startRelease = (file, binding, start) => releaseBoundary(file, binding, start, true);
