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
            if (version > 2) throw new Error('Unsupported coding memory version');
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
        });
    } catch (error) {
        db.close();
        throw error;
    }

    const state = scope => db.prepare('SELECT enabled, token, capture FROM workspaces WHERE scope=?').get(scope)
        || {enabled: 0, token: null};
    const count = scope => db.prepare('SELECT count(*) AS n FROM entries WHERE scope=?').get(scope).n;
    function prune(now) {
        const cutoff = now - limits.days * 86400000;
        for (const {scope} of db.prepare('SELECT DISTINCT scope FROM entries WHERE updated<=?').all(cutoff)) {
            db.prepare('UPDATE workspaces SET token=?, capture=CASE WHEN capture IS NOT NULL THEN ? END WHERE scope=?').run(randomUUID(), randomUUID(), scope);
        }
        db.prepare('DELETE FROM entries WHERE updated<=?').run(cutoff);
    }
    function execute(operation, {scope, token, id, payload, enabled, fresh} = {}, now = Date.now()) {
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
            if (operation === 'captureState') return {capture: current.enabled && current.capture || null};
            if (operation === 'read') {
                const rows = current.enabled ? db.prepare(
                    'SELECT id, updated, payload FROM entries WHERE scope=? ORDER BY updated DESC, id'
                ).all(scope) : [];
                return {enabled: !!current.enabled, capture: current.capture || null, token: current.token, count: count(scope), rows};
            }
            // A write always consumes its read token, even for clear/disable.
            // A stale create cannot repopulate a forgotten workspace.
            if (current.token !== token) return 'stale';
            if (operation === 'configure') {
                db.prepare(`INSERT INTO workspaces (scope, enabled, token) VALUES (?,?,?)
                    ON CONFLICT(scope) DO UPDATE SET enabled=excluded.enabled, token=excluded.token, capture=NULL`)
                    .run(scope, Number(enabled), randomUUID());
                return 'ok';
            }
            // Invalidate in-flight captures on deletion, without coupling successive
            // checks in one task to unrelated note edits.
            if (operation === 'learning') {
                if (!current.enabled) return 'stale';
                db.prepare('UPDATE workspaces SET capture=?, token=? WHERE scope=?')
                    .run(enabled ? randomUUID() : null, randomUUID(), scope);
                return 'ok';
            }
            if (operation === 'clear') {
                db.prepare('DELETE FROM entries WHERE scope=?').run(scope);
            } else {
                if (!current.enabled) return 'stale';
                if (operation === 'forget') {
                    if (!db.prepare('DELETE FROM entries WHERE scope=? AND id=?').run(scope, id).changes) return 'stale';
                } else if (operation === 'create') {
                    if (count(scope) >= limits.entries) return 'full';
                    db.prepare('INSERT INTO entries VALUES (?,?,?,?)').run(scope, id, now, payload);
                } else if (operation === 'revise') {
                    if (!db.prepare('UPDATE entries SET updated=?, payload=? WHERE scope=? AND id=?')
                        .run(now, payload, scope, id).changes) return 'stale';
                } else throw new Error('Unknown memory operation');
            }
            const rotate = current.capture && (operation === 'clear' || operation === 'forget');
            db.prepare('UPDATE workspaces SET token=?, capture=? WHERE scope=?')
                .run(randomUUID(), rotate ? randomUUID() : current.capture, scope);
            return 'ok';
        });
    }
    return {execute, close: () => db.close()};
}

module.exports = {openCodingMemoryDatabase};
