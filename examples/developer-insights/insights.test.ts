import test from 'node:test';
import assert from 'node:assert/strict';
import { issuePage, commentPage, draftFields, feedbackTemplate } from './github';
import { Render } from './render';

const repo = 'https://api.github.com/repos/anikitenko/fdo';
const sample = {
    repository_url: repo,
    number: 42,
    title: 'A normal title',
    state: 'open',
    labels: [{ name: 'dev-feedback' }],
    body: '<img> & details',
    comments: 1,
};
const payload = (issue = sample) => ({ total_count: 30, incomplete_results: false, items: [issue] });

test('list loads one explicit anonymous HTTPS page scoped to the repo, issue type and label', async () => {
    const result = await issuePage(2, async (url, opts) => {
        const endpoint = new URL(String(url));
        assert.equal(endpoint.origin, 'https://api.github.com');
        assert.equal(endpoint.searchParams.get('q'), 'repo:anikitenko/fdo is:issue label:dev-feedback');
        assert.equal(endpoint.searchParams.get('page'), '2');
        assert.equal(opts?.credentials, 'omit');
        assert.equal(opts?.redirect, 'error');
        assert.equal(opts?.method, 'GET');
        return Response.json(payload());
    });
    assert.equal(result.more, false);
    assert.equal(result.issues[0].description, sample.body);
    assert.equal(result.issues[0].title, sample.title);
});
test('rejects unexpected issues, oversized payloads, invalid pages and GitHub rate limits', async () => {
    for (const extra of [
        { repository_url: 'somewhere-else' },
        { labels: [] },
        { pull_request: {} },
        { comments: -2 },
    ])
        await assert.rejects(
            issuePage(1, async () => Response.json(payload({ ...sample, ...extra }))),
            /Unexpected issue/,
        );
    await assert.rejects(
        issuePage(0, async () => assert.fail()),
        /page/,
    );
    await assert.rejects(
        issuePage(1, async () => new Response('a'.repeat(2097153))),
        /too large/,
    );
    await assert.rejects(
        issuePage(1, async () => new Response(null, { status: 429 })),
        /rate-limited/,
    );
});
test('discussion reads bounded comments for the selected issue only', async () => {
    const url = repo + '/issues/42';
    const data = await commentPage(42, 2, async (target) => {
        assert.equal(target, url + '/comments?per_page=10&page=2');
        return Response.json(
            [{ issue_url: url, user: { login: 'reviewer' }, body: '<script>plain text</script>' }],
            { headers: { Link: '<next>; rel="next"' } },
        );
    });
    assert.deepEqual(data, {
        comments: [{ author: 'reviewer', body: '<script>plain text</script>' }],
        more: true,
    });
    await assert.rejects(
        commentPage(42, 1, async () => Response.json([{ issue_url: repo + '/issues/24', body: 'other' }])),
        /Unexpected GitHub comment/,
    );
    await assert.rejects(
        commentPage(-1, 1, async () => assert.fail()),
        /Invalid discussion/,
    );
});
test('the dashboard starts idle, with accessible dialogs and every template field', () => {
    const html = Render();
    assert.match(html, /Load issues/);
    assert.match(html, /role="status"/);
    assert.match(html, /<dialog/);
    assert.ok(html.includes(feedbackTemplate));
    for (const [id] of draftFields) assert.ok(html.includes('for="draft-' + id + '"'));
    assert.doesNotMatch(html, /feedback-source|feedback-frequency|snapshot|type="file"/);
});
