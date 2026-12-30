import { createHash, randomUUID } from 'node:crypto';

// All operations run inside withStore's BEGIN IMMEDIATE transaction. Publication
// history deliberately has no cascading reference to a local report or receipt.
export function installPublications(db) {
    db.exec(`
        ALTER TABLE submissions ADD COLUMN key TEXT;
        ALTER TABLE submissions ADD COLUMN reportId TEXT;
        ALTER TABLE submissions ADD COLUMN associatedUrl TEXT;
        ALTER TABLE submissions ADD COLUMN reportDigest TEXT;
        ALTER TABLE submissions ADD COLUMN revision INTEGER;
        ALTER TABLE submissions ADD COLUMN approval TEXT;
        ALTER TABLE submissions ADD COLUMN digest TEXT;
        ALTER TABLE submissions ADD COLUMN state TEXT NOT NULL DEFAULT 'pending'
            CHECK(state IN ('pending','submitted','associated','legacy'));
        CREATE UNIQUE INDEX submission_keys ON submissions(key);
        CREATE TABLE feedback_profile(id TEXT PRIMARY KEY NOT NULL);
        CREATE TABLE desktop_receipts(
            reportId TEXT PRIMARY KEY REFERENCES reports(id) ON DELETE CASCADE,
            family TEXT NOT NULL, payload BLOB NOT NULL
        );
        CREATE TABLE submission_aliases(
            publication TEXT NOT NULL REFERENCES submissions(key) ON DELETE CASCADE,
            alias TEXT NOT NULL, PRIMARY KEY(publication,alias)
        ) WITHOUT ROWID;
        CREATE INDEX alias_publications ON submission_aliases(alias);
        CREATE VIEW report_aliases AS
            SELECT id,'id:'||lower(id) AS alias FROM reports
            UNION ALL SELECT id,'group:'||coalesce(groupOverride,signature) FROM reports
            UNION ALL SELECT reportId,'family:'||family FROM desktop_receipts;
        CREATE VIEW report_publications AS
            SELECT r.id,a.publication FROM report_aliases r JOIN submission_aliases a USING(alias);
    `);
    db.prepare('INSERT INTO feedback_profile VALUES(?)').run(randomUUID());

    // Old rows know only the destination, marker and possibly a URL. Keep
    // these facts without claiming an exact payload, author or review revision.
    db.exec(`
        UPDATE submissions SET key=lower(hex(randomblob(16))),
            state=CASE WHEN url IS NULL THEN 'pending' ELSE 'legacy' END;
        INSERT INTO submission_aliases SELECT key,'group:'||fingerprint FROM submissions;
        PRAGMA user_version=5;
    `);
    if (db.prepare('SELECT 1 FROM submissions LIMIT 1').get()) {
        for (const { id } of db.prepare('SELECT id FROM reports').all()) bindLegacyMarkers(db, id);
        // v4 never stored a family. Pin the known group members together in one pass.
        db.exec(`INSERT OR IGNORE INTO submission_aliases
            SELECT publication,alias FROM report_publications JOIN report_aliases USING(id)`);
    }
}

function bindLegacyMarkers(db, id) {
    // A v4 report may already have moved away from its old automatic or
    // deterministic "separate" marker. This is a duplicate guard, not proof of authorship.
    db.prepare(`INSERT OR IGNORE INTO submission_aliases
        SELECT key,'id:'||lower(id) FROM submissions JOIN reports ON id=?
        WHERE reportId IS NULL AND fingerprint IN (signature,?)`)
        .run(id, createHash('sha256').update(id).digest('hex'));
}

// Preserve every observed join between a durable publication and a report.
// Call before and after regrouping, at import, and after assigning a host family.
export function bindPublicationAliases(db, id) {
    bindLegacyMarkers(db, id);
    for (const { publication } of db.prepare('SELECT DISTINCT publication FROM report_publications WHERE id=?').all(id)) {
        pinMembers(db, publication);
    }
}

function pinMembers(db, key) {
    // Follow both family and group links even when two reports are connected
    // only through a third. Visit each alias once, even for large groups.
    db.prepare(`WITH RECURSIVE linked(alias) AS (
        SELECT alias FROM submission_aliases WHERE publication=?
        UNION
        SELECT b.alias FROM linked JOIN report_aliases a USING(alias) JOIN report_aliases b ON b.id=a.id
    ) INSERT OR IGNORE INTO submission_aliases
        SELECT ?,alias FROM linked`).run(key, key);
}

// An association describes a link. Only the originating report can show
// a verified creation receipt, even if more reports later join its group.
export function publicationStatus(record,report) {
    if (!record) return;
    const {repo,url,state,reportId} = record;
    const exact = reportId === report.id && record.reportDigest === createHash('sha256').update(JSON.stringify(report)).digest('hex');
    if (!exact && reportId) return {repo,url,state:url ? 'related' : 'related-pending'};
    if (!reportId && !url) return {repo,url,state:'legacy-pending'};
    return {repo,url,state,...(record.associatedUrl && {associatedUrl:record.associatedUrl})};
}

export function publication(db, id, repo) {
    const rows = db.prepare(`SELECT * FROM submissions WHERE repo=?
        AND key IN (SELECT publication FROM report_publications WHERE id=?)`).all(repo.toLowerCase(), id);
    if (rows.length < 2) return rows[0];
    // Existing publications can be grouped after the fact. Do not conflate
    // independent history or guess which pending issue a new member means.
    const own = rows.filter(row => row.reportId === id);
    if (own.length === 1) return own[0];
    throw Error('Multiple publications in this group. Inspect the originating reports.');
}

export function reserve(db, id, repo, { approval, digest }) {
    repo = repo.toLowerCase();
    if (publication(db, id, repo)) throw Error('Publication already reserved');
    const report = db.prepare('SELECT coalesce(groupOverride,signature) AS fingerprint,revision,body FROM reports WHERE id=?').get(id);
    if (!report) throw Error('Unknown feedback report');
    if (db.prepare('SELECT COUNT(*) AS n FROM submissions').get().n >= 2000) throw Error('Publication ledger full');
    const key = randomUUID();
    const reportDigest = createHash('sha256').update(report.body).digest('hex');
    const row = db.prepare(`INSERT INTO submissions(key,repo,fingerprint,reportId,reportDigest,revision,approval,digest)
        VALUES(?,?,?,?,?,?,?,?) RETURNING *`).get(key, repo, report.fingerprint, id, reportDigest, report.revision, approval, digest);
    // UUID spelling is irrelevant to deduplication, but the original bytes and
    // spelling still participate in exact submission and approval checks.
    db.prepare('INSERT INTO submission_aliases VALUES(?,?)').run(key, 'id:' + id.toLowerCase());
    pinMembers(db, key);
    return row;
}

// Conditional updates by random reservation key prevent delayed completions
// from deleting or attaching a URL to a different attempt.
export function release(db, key) {
    return db.prepare("DELETE FROM submissions WHERE key=? AND state='pending' AND url IS NULL AND approval IS NOT NULL")
        .run(key).changes === 1;
}

export function complete(db, key, url, state) {
    if (!['submitted','associated'].includes(state)) throw Error('Invalid publication outcome');
    // A GET can associate an issue while the POST is still in flight. The
    // exact 201 is stronger evidence. Preserve any distinct association.
    const row = db.prepare(`UPDATE submissions
        SET associatedUrl=CASE WHEN state='associated' AND url<>? THEN url END, url=?, state=?
        WHERE key=? AND digest IS NOT NULL AND ((state='pending' AND url IS NULL)
            OR (state='associated' AND ?='submitted')) RETURNING *`).get(url, url, state, key, state);
    if (!row) throw Error('Publication reservation changed');
    return row;
}

export function associate(db, id, repo, url, preview) {
    const row = reserve(db, id, repo, preview);
    return complete(db, row.key, url, 'associated');
}
