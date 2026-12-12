import { createHash } from 'node:crypto';
import { details } from './store.mjs';

export function issuePreview(db, id, repo) {
    if (repo.length > 160 || !/^[a-z\d-]+\/[\w.-]+$/i.test(repo) || ['.', '..'].includes(repo.split('/')[1]))
        throw Error('Invalid GitHub repository');
    const { report, status, fingerprint, review, revision } = details(db, id);
    if (report.category === 'security' || report.category === 'isolation' || report.sensitivity === 'private')
        throw Error('Use the private process in SECURITY.md');
    if (!['confirmed', 'accepted'].includes(status)) throw Error('Maintainer review required');
    const fields = {
        category: report.category,
        component: report.component,
        description: report.description,
        impact: report.impact,
        versions: report.versions,
        expected: report.expected,
        observed: report.observed,
        reproduction: report.evidence?.reproduction,
        errorCode: report.evidence?.errorCode,
        symbol: report.evidence?.symbol,
        improvement: report.suggestion,
        regression: report.regressionTest,
        fingerprint,
    };
    const body = Object.entries(fields)
        .filter(([, v]) => v !== undefined)
        .map(
            ([k, v]) =>
                k + '\n\n    ' + (typeof v === 'string' ? v : JSON.stringify(v)).replace(/\n/g, '\n    '),
        )
        .join('\n\n');
    const labels = {
        'sdk-bug': 'bug',
        'core-defect': 'bug',
        'runtime-defect': 'bug',
        'documentation-gap': 'documentation',
        'documentation-error': 'documentation',
        feature: 'enhancement',
        'sdk-capability': 'enhancement',
    };
    const label = labels[report.category];
    const issueLabels = [...(repo.toLowerCase() === 'anikitenko/fdo' ? ['dev-feedback'] : []), ...(label ? [label] : [])];
    const payload = {title:report.title,body,...(issueLabels.length ? {labels:issueLabels} : {})};
    const destination = 'https://github.com/' + repo + '/issues';
    const approval = createHash('sha256')
        .update(JSON.stringify([destination, payload, report, status, review, revision]))
        .digest('hex');
    return { destination, payload, approval };
}

// The durable reservation survives ambiguous network failures and process interruption.
export async function submitIssue(store, id, repo, approval, token, request = fetch) {
    if (!token) throw Error('Set FDO_FEEDBACK_GITHUB_TOKEN for this operation');
    const { preview, existing, fingerprint } = store((db) => {
        const preview = issuePreview(db, id, repo);
        if (preview.approval !== approval) throw Error('Review the current preview and exact destination');
        const fingerprint = details(db, id).fingerprint;
        const previous = db
            .prepare('SELECT url FROM submissions WHERE repo=? AND fingerprint=?')
            .get(repo.toLowerCase(), fingerprint);
        if (previous && !previous.url)
            throw Error('Submission outcome pending. Inspect the destination before reconciliation.');
        if (!previous && db.prepare('SELECT COUNT(*) AS n FROM submissions').get().n >= 2000)
            throw Error('Publication ledger full');
        if (!previous)
            db.prepare('INSERT INTO submissions(repo,fingerprint) VALUES(?,?)').run(
                repo.toLowerCase(),
                fingerprint,
            );
        return { preview, fingerprint, existing: previous?.url };
    });
    if (existing) return { url: existing, created: false };
    const response = await request('https://api.github.com/repos/' + repo + '/issues', {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
        headers: {
            Authorization: 'Bearer ' + token,
            Accept: 'application/vnd.github+json',
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(preview.payload),
    });
    if ([401, 403, 404, 422, 429].includes(response.status)) {
        store((db) =>
            db
                .prepare('DELETE FROM submissions WHERE repo=? AND fingerprint=? AND url IS NULL')
                .run(repo.toLowerCase(), fingerprint),
        );
        throw Error(
            'GitHub rejected the request (HTTP ' +
                response.status +
                '). Check permissions, labels and rate limits before retrying.',
        );
    }
    if (response.status !== 201)
        throw Error(
            'GitHub submission failed (HTTP ' + response.status + '). Check the repository and reservation.',
        );
    const { number } = await response.json();
    if (!Number.isSafeInteger(number) || number < 1)
        throw Error('Unexpected GitHub response. Check the repository.');
    const url = preview.destination + '/' + number;
    store((db) =>
        db
            .prepare('UPDATE submissions SET url=? WHERE repo=? AND fingerprint=?')
            .run(url, repo.toLowerCase(), fingerprint),
    );
    return { url, created: true };
}

export async function lookupIssues(store, id, repo, token, request = fetch) {
    if (!token) throw Error('Set FDO_FEEDBACK_GITHUB_TOKEN for this operation');
    const fingerprint = store((db) => {
        issuePreview(db, id, repo);
        return details(db, id).fingerprint;
    });
    const query = new URLSearchParams({
        q: 'repo:' + repo + ' is:issue in:body ' + fingerprint,
        per_page: '10',
    });
    const response = await request('https://api.github.com/search/issues?' + query, {
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
        headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json' },
    });
    if (!response.ok) throw Error('Issue lookup failed (HTTP ' + response.status + ')');
    const { items } = await response.json();
    if (!Array.isArray(items)) throw Error('Unexpected issue search response');
    return {
        candidates: items
            .slice(0, 10)
            .filter((i) => Number.isSafeInteger(i.number) && i.number > 0)
            .map((i) => 'https://github.com/' + repo + '/issues/' + i.number),
    };
}

export async function reconcileIssue(store, id, repo, number, token, request = fetch) {
    if (!token || !/^[1-9]\d{0,9}$/.test(number)) throw Error('A scoped token and issue number are required');
    const signature = store((db) => {
        issuePreview(db, id, repo);
        return details(db, id).fingerprint;
    });
    const url = 'https://github.com/' + repo + '/issues/' + number;
    const response = await request('https://api.github.com/repos/' + repo + '/issues/' + number, {
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
        headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json' },
    });
    if (!response.ok) throw Error('Unable to verify issue (HTTP ' + response.status + ')');
    const issue = await response.json();
    if (
        issue.number !== Number(number) ||
        issue.pull_request ||
        !issue.body?.includes('fingerprint\n\n    ' + signature)
    )
        throw Error('Issue does not reference this feedback group');
    return store((db) => {
        if (details(db, id).fingerprint !== signature) throw Error('Group changed during lookup');
        const linked = db
            .prepare('SELECT url FROM submissions WHERE repo=? AND fingerprint=?')
            .get(repo.toLowerCase(), signature);
        if (!linked || (linked.url && linked.url !== url)) throw Error('No matching pending reservation');
        db.prepare('UPDATE submissions SET url=? WHERE repo=? AND fingerprint=?').run(
            url,
            repo.toLowerCase(),
            signature,
        );
        return { url, created: false };
    });
}
