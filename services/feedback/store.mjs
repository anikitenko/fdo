import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { fingerprint, parseReport } from './contract.mts';
import { bindPublicationAliases, installPublications, publicationStatus } from './publications.mjs';

export const statuses = [
    'reported',
    'needs-reproduction',
    'reproduced',
    'confirmed',
    'accepted',
    'rejected',
    'duplicate',
    'deferred',
    'resolved',
    'regression-verified',
];
// Resolve the same profile even before its first use, without creating it on
// inspection. Preserve the restriction against a symlink at the chosen leaf.
export function feedbackDirectory(directory) {
    const target = path.resolve(directory || process.env.FDO_FEEDBACK_STORE || path.join(os.homedir(), '.fdo-feedback'));
    let parent = target;
    while (!fs.lstatSync(parent, { throwIfNoEntry: false })) {
        const next = path.dirname(parent);
        if (next === parent) throw Error('Unavailable feedback directory');
        parent = next;
    }
    if (target === parent && !fs.lstatSync(target).isDirectory())
        throw Error('Use a private owner-only feedback directory');
    return path.join(fs.realpathSync(parent), path.relative(parent, target));
}

export function feedbackIdentity(db) {
    const file = fs.realpathSync(db.prepare('PRAGMA database_list').all().find(entry => entry.name === 'main').file);
    const stat = fs.statSync(file, { bigint: true });
    const id = db.prepare('SELECT id FROM feedback_profile').get().id;
    return createHash('sha256').update(JSON.stringify([id, file, String(stat.dev), String(stat.ino)])).digest('hex');
}

export function withStore(directory, operation, {existing=false}={}) {
    directory = feedbackDirectory(directory);
    if (!existing) fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const st = fs.lstatSync(directory);
    if (!st.isDirectory() || (process.getuid && (st.uid !== process.getuid() || st.mode & 0o077)))
        throw Error('Use a private owner-only feedback directory');
    const file = path.join(directory, 'feedback.sqlite');
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (existing && !stat) throw Error('Existing feedback database required');
    if (stat) {
        if (!stat.isFile() || stat.nlink !== 1) throw Error('Unsafe database file');
    }
    for (const suffix of ['-journal', '-wal', '-shm']) {
        const sidecar = fs.lstatSync(file + suffix, { throwIfNoEntry: false });
        if (sidecar && (!sidecar.isFile() || sidecar.nlink !== 1)) throw Error('Unsafe database sidecar');
    }
    const db = new DatabaseSync(file);
    try {
        fs.chmodSync(file, 0o600);
        db.exec(
            'PRAGMA busy_timeout=3000; PRAGMA secure_delete=ON; PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF; PRAGMA max_page_count=32768; BEGIN IMMEDIATE',
        );
        const version = db.prepare('PRAGMA user_version').get().user_version;
        if (version === 0)
            db.exec(`CREATE TABLE reports(id TEXT PRIMARY KEY, body TEXT NOT NULL, signature TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'reported', review TEXT, received INTEGER NOT NULL); PRAGMA user_version=1`);
        if (version <= 1)
            db.exec(
                'CREATE TABLE submissions(repo TEXT NOT NULL,fingerprint TEXT NOT NULL,url TEXT,PRIMARY KEY(repo,fingerprint)); PRAGMA user_version=2',
            );
        if (version <= 2)
            db.exec(
                'ALTER TABLE reports ADD COLUMN revision INTEGER NOT NULL DEFAULT 0; ALTER TABLE reports ADD COLUMN groupOverride TEXT; PRAGMA user_version=3',
            );
        if (version <= 3)
            db.exec(`CREATE TABLE reviews(reportId TEXT REFERENCES reports(id) ON DELETE CASCADE,revision INTEGER,status TEXT NOT NULL,
            evidence TEXT NOT NULL,at TEXT NOT NULL,PRIMARY KEY(reportId,revision));
            CREATE INDEX reports_category ON reports(json_extract(body,'$.category'));
            CREATE INDEX reports_component ON reports(json_extract(body,'$.component'));
            CREATE INDEX reports_sdk ON reports(json_extract(body,'$.versions.sdk'));
            CREATE INDEX reports_status ON reports(status);
            CREATE INDEX reports_group ON reports(coalesce(groupOverride,signature));
            PRAGMA user_version=4`);
        if (version <= 4) installPublications(db);
        if (version > 5) throw Error('Unsupported feedback store version');
        const result = operation(db);
        db.exec('COMMIT');
        return result;
    } finally {
        db.close();
    }
}
export function save(db, report) {
    const body = JSON.stringify(report);
    const existing = db.prepare('SELECT body FROM reports WHERE id=?').get(report.id);
    if (existing && existing.body !== body) throw Error('Report identifier conflict');
    if (!existing) {
        if (db.prepare('SELECT COUNT(*) AS n FROM reports').get().n >= 1000)
            throw Error('Store full. Export and prune reviewed reports.');
        db.prepare('INSERT INTO reports(id,body,signature,received) VALUES(?,?,?,?)').run(
            report.id,
            body,
            fingerprint(report),
            Date.now(),
        );
        bindPublicationAliases(db, report.id);
    }
    return { id: report.id, created: !existing };
}
export function details(db, id) {
    const row = db.prepare('SELECT * FROM reports WHERE id=?').get(id);
    if (!row) throw Error('Unknown feedback report');
    const signature = row.groupOverride ?? row.signature;
    const related = db
        .prepare('SELECT id FROM reports WHERE coalesce(groupOverride,signature)=? AND id<>? ORDER BY id')
        .all(signature, id)
        .map((item) => item.id);
    const report = parseReport(JSON.parse(row.body));
    const submissions = db
        .prepare('SELECT * FROM submissions WHERE key IN (SELECT publication FROM report_publications WHERE id=?) ORDER BY repo')
        .all(id);
    const reviews = db
        .prepare('SELECT status,evidence,at FROM reviews WHERE reportId=? ORDER BY revision')
        .all(id);
    return {
        related,
        issues: submissions.map(({repo,url})=>({repo,url})),
        publications: submissions.map(item=>({...publicationStatus(item,report),key:item.key,
            reportId:item.reportId,revision:item.revision})),
        reviews,
        report,
        fingerprint: row.groupOverride ?? row.signature,
        status: row.status,
        review: row.review,
        revision: row.revision,
    };
}
export function list(db, filters, scope) {
    const columns = {
        category: "json_extract(body,'$.category')",
        component: "json_extract(body,'$.component')",
        sdk: "json_extract(body,'$.versions.sdk')",
        status: 'status',
        dates: "substr(json_extract(body,'$.createdAt'),1,10)",
        severity: "json_extract(body,'$.severity')",
    };
    const keys = Object.keys(columns).filter((key) => filters[key] !== undefined);
    const terms = [];
    const params = [];
    for (const key of keys) {
        const values = Array.isArray(filters[key]) ? filters[key] : [filters[key]];
        terms.push(columns[key] + ' IN (' + values.map(() => '?').join(',') + ')');
        params.push(...values);
    }
    const verification = new Set([filters.verification].flat());
    if (scope) {
        terms.push(
            "json_extract(body,'$.project') IS ?",
            "json_extract(body,'$.sensitivity') IS NOT 'private'",
            columns.category + " NOT IN ('isolation','security')",
        );
        params.push(scope.project);
    }
    for (const [key, op] of [
        ['since', '>='],
        ['until', '<='],
    ]) {
        if (filters[key]) {
            terms.push("substr(json_extract(body,'$.createdAt'),1,10) " + op + ' ?');
            params.push(filters[key]);
        }
    }
    const where = terms.length ? ' WHERE ' + terms.join(' AND ') : '';
    return db
        .prepare(
            `SELECT id,json_extract(body,'$.title') AS title,${columns.component} AS component,
        ${columns.category} AS category,${columns.sdk} AS sdk,json_extract(body,'$.project') AS project,
        coalesce(groupOverride,signature) AS fingerprint,status,
        json_type(body,'$.workaround') IS NOT NULL AS hasWorkaround,
        CASE WHEN status='regression-verified' THEN 'regression-verified'
            WHEN status IN ('reported','rejected','needs-reproduction') THEN 'unverified'
            ELSE coalesce((SELECT status FROM reviews WHERE reportId=reports.id AND status IN ('confirmed','reproduced')
                AND revision > coalesce((SELECT max(revision) FROM reviews WHERE reportId=reports.id AND status IN ('reported','rejected','needs-reproduction')), -1)
                ORDER BY revision DESC LIMIT 1),
                CASE WHEN status IN ('confirmed','reproduced') THEN status ELSE 'unverified' END) END AS verification,
        json_extract(body,'$.createdAt') AS createdAt
        FROM reports${where} ORDER BY received,id`,
        )
        .all(...params)
        .filter((row) => !filters.verification || verification.has(row.verification));
}
export function summarize(rows) {
    const groups = new Map();
    const counts = {};
    for (const key of ['category', 'component', 'sdk', 'status', 'verification']) {
        const values = new Map();
        for (const row of rows) {
            const v = row[key] ?? '(unknown)';
            values.set(v, (values.get(v) ?? 0) + 1);
        }
        counts[key] = Object.fromEntries(values);
    }
    for (const r of rows) {
        const g = groups.get(r.fingerprint) ?? {
            fingerprint: r.fingerprint,
            occurrences: 0,
            projects: new Set(),
            workarounds: 0,
            confirmed: 0,
            first: r.createdAt,
            last: r.createdAt,
        };
        g.occurrences++;
        g.workarounds += Number(r.hasWorkaround);
        if (r.verification === 'confirmed') g.confirmed++;
        if (r.project) g.projects.add(r.project);
        if (Date.parse(r.createdAt) < Date.parse(g.first)) g.first = r.createdAt;
        if (Date.parse(r.createdAt) > Date.parse(g.last)) g.last = r.createdAt;
        groups.set(r.fingerprint, g);
    }
    const candidates = [...groups.values()]
        .filter((g) => g.confirmed || g.projects.size > 1)
        .map((g) => ({
            fingerprint: g.fingerprint,
            reasons: [
                ...(g.confirmed ? [g.confirmed + ' currently confirmed observations'] : []),
                ...(g.projects.size > 1 ? [g.projects.size + ' reported project identifiers'] : []),
                ...(g.workarounds ? [g.workarounds + ' observations describe a workaround'] : []),
            ],
        }));
    return {
        total: rows.length,
        candidates,
        uniqueGroups: groups.size,
        counts,
        groups: [...groups.values()].map((g) => ({ ...g, projects: g.projects.size || null })),
    };
}

// A bounded presentation snapshot. Project IDs, report bodies and evidence stay in the store.
export function overview(db, filters, scope) {
    const rows = list(db, filters, scope);
    const summary = summarize(rows);
    const reserved = new Set(
        db
            .prepare(`SELECT DISTINCT coalesce(groupOverride,signature) AS fingerprint
                FROM reports WHERE id IN (SELECT id FROM report_publications)`)
            .all()
            .map((row) => row.fingerprint),
    );
    const privateIds = new Set(
        db
            .prepare("SELECT id FROM reports WHERE json_extract(body,'$.sensitivity')='private'")
            .all()
            .map((row) => row.id),
    );
    const confirmed = new Set(),
        verified = new Set(),
        eligible = new Set();
    const defectCategories = new Set([
        'sdk-bug',
        'core-defect',
        'runtime-defect',
        'cli-defect',
        'mcp-defect',
        'security',
        'isolation',
    ]);
    const representatives = new Map();
    for (const row of rows) {
        const key = row.fingerprint;
        const active = !['resolved', 'regression-verified', 'rejected', 'duplicate', 'deferred'].includes(
            row.status,
        );
        if (active && (!representatives.has(key) || row.verification === 'confirmed'))
            representatives.set(key, row);
        if (row.verification === 'confirmed' && defectCategories.has(row.category)) confirmed.add(key);
        if (row.verification === 'regression-verified') verified.add(key);
        if (
            ['accepted', 'confirmed'].includes(row.status) &&
            !['security', 'isolation'].includes(row.category) &&
            !privateIds.has(row.id) &&
            !reserved.has(key)
        )
            eligible.add(key);
    }
    const candidates = summary.groups
        .filter(
            (g) =>
                representatives.has(g.fingerprint) &&
                (representatives.get(g.fingerprint).verification === 'confirmed' || g.projects > 1),
        )
        .sort(
            (a, b) =>
                b.confirmed - a.confirmed ||
                b.occurrences - a.occurrences ||
                a.fingerprint.localeCompare(b.fingerprint),
        );
    return {
        version: 1,
        total: rows.length,
        unique: summary.uniqueGroups,
        confirmed: confirmed.size,
        verified: verified.size,
        eligible: eligible.size,
        components: Object.entries(summary.counts.component)
            .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
            .slice(0, 12)
            .map(([name, count]) => ({ name, count })),
        candidates: candidates.slice(0, 12).map((g) => {
            const row = representatives.get(g.fingerprint);
            return {
                group: g.fingerprint,
                title: row.title,
                component: row.component,
                projects: g.projects,
                reports: g.occurrences,
                status: row.status,
            };
        }),
    };
}

// Suggestions use the same project and sensitivity rules as the overview. Limit each vocabulary.
export function filterOptions(db, scope) {
    const rows = list(db, {}, scope);
    const values = (items) => [...new Set(items.filter(Boolean))].sort();
    return {
        component: values(rows.map(row => row.component)).slice(0, 48),
        sdk: values(rows.map(row => row.sdk)).slice(0, 48),
        dates: values(rows.map(row => row.createdAt.slice(0, 10))).reverse().slice(0, 48),
    };
}

export function findingPage(db, { filters = {}, offset = 0, group }, scope) {
    const rows = list(db, filters, scope).filter((r) => !group || r.fingerprint === group);
    return {
        total: rows.length,
        offset,
        findings: rows
            .slice(offset, offset + 20)
            .map(({ id, title, category, component, status, verification, sdk }) => ({
                id,
                title,
                category,
                component,
                status,
                verification,
                sdk,
            })),
    };
}
export function findingDetail(db, id, scope) {
    const rows = list(db, {}, scope);
    const row = rows.find((r) => r.id === id);
    if (!row) return null;
    const { report } = details(db, id);
    const group = rows.filter((r) => r.fingerprint === row.fingerprint);
    const observed = group.map((r) => r.createdAt).sort((a, b) => Date.parse(a) - Date.parse(b));
    return {
        id,
        title: row.title,
        category: row.category,
        component: row.component,
        status: row.status,
        verification: row.verification,
        sdk: row.sdk,
        description: report.description,
        expected: report.expected ?? null,
        observed: report.observed ?? null,
        workaround: report.workaround ?? null,
        suggestion: report.suggestion ?? null,
        occurrences: group.length,
        first: observed[0],
        last: observed.at(-1),
    };
}
