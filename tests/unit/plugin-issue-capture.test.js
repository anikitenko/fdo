import {
    captureEvidencePreview,
    draftFromCaptureSeed,
    emptyCaptureEvidence,
    linkedCaptureIssue,
    meaningfulCaptureTitle,
    pluginIssueCaptureCreatePayload,
    pluginIssueCaptureSourceKey,
    proposedCaptureEvidence,
    redactCaptureText,
    rememberCaptureLink,
    requestOpenPluginIssue,
    savePluginIssueCapture,
} from '../../src/components/editor/utils/pluginIssueCapture';
import {readPluginIssuesUi} from '../../src/components/editor/utils/pluginIssuesWorkspace';
import {createPluginIssueFixtureClient, createPluginIssueEvidenceFixtureClient} from '../fixtures/plugin-issues/workspace-fixture';

beforeEach(() => localStorage.clear());

test('prefills a meaningful title and uses only the selected source excerpt', () => {
    expect(meaningfulCaptureTitle({excerpt: '0.1 + 0.2 shows 0.30000000000000004'})).toMatch(/0\.1 \+ 0\.2/);
    const seed = {
        source: 'review',
        originId: 'review:/src/calculator.js:decimal drift',
        title: 'Decimal drift',
        excerpt: 'display shows 0.30000000000000004',
        file: 'src/calculator.js',
        expected: 'Show 0.3',
    };
    expect(pluginIssueCaptureSourceKey(seed)).toBe('review:review:/src/calculator.js:decimal drift');
    expect(draftFromCaptureSeed(seed)).toMatchObject({
        title: 'Decimal drift',
        observed: 'display shows 0.30000000000000004',
        expected: 'Show 0.3',
        paths: 'src/calculator.js',
        source: 'review',
    });
    const evidence = proposedCaptureEvidence(seed);
    expect(evidence).toHaveLength(1);
    expect(evidence[0].kind).toBe('review_excerpt');
    expect(evidence[0].excerpt).toBe('display shows 0.30000000000000004');
});

test('redacts secrets and local paths and keeps a title-only payload valid', () => {
    expect(redactCaptureText('token=abc123 /home/alex/secret.txt')).toContain('[redacted]');
    expect(captureEvidencePreview({excerpt: 'password=hunter2', redact: true})).toContain('[redacted]');
    const payload = pluginIssueCaptureCreatePayload({title: 'Title only', source: 'preview'}, 'cmd-1');
    expect(payload).toMatchObject({ok: true, payload: {op: 'create', title: 'Title only', source: 'preview'}});
});

test('repeat capture finds the linked issue and never silently merges a distinct report', async () => {
    const client = createPluginIssueFixtureClient([]);
    const evidenceClient = createPluginIssueEvidenceFixtureClient(client, []);
    const first = await savePluginIssueCapture({
        draft: {title: 'Preview overlap', source: 'preview', observed: 'History covers equals'},
        evidence: proposedCaptureEvidence({source: 'preview', originId: 'preview:history', excerpt: 'History covers equals'}),
        commandId: 'capture-1',
        issueClient: client,
        evidenceClient,
    });
    expect(first.ok).toBe(true);
    rememberCaptureLink('sandbox_rose', 'preview:preview:history', first.issue);
    const listed = await client.command({op: 'list'});
    expect(linkedCaptureIssue('sandbox_rose', 'preview:preview:history', listed.issues).id).toBe(first.issue.id);
    const distinct = await savePluginIssueCapture({
        draft: {title: 'Distinct preview report', source: 'preview'},
        evidence: [],
        commandId: 'capture-2',
        issueClient: client,
        evidenceClient,
    });
    expect(distinct.issue.id).not.toBe(first.issue.id);
    expect((await client.command({op: 'list'})).issues).toHaveLength(2);
});

test('save stays local, retryable and without write or provider authority', async () => {
    const client = createPluginIssueFixtureClient([]);
    const evidenceClient = createPluginIssueEvidenceFixtureClient(client, []);
    client.failNext({ok: false, code: 'io_failed', error: 'The issue could not be saved.'});
    const failed = await savePluginIssueCapture({
        draft: {title: 'Offline save', source: 'manual'},
        evidence: [],
        commandId: 'offline-1',
        issueClient: client,
        evidenceClient,
    });
    expect(failed).toMatchObject({ok: false, draft: true});
    const saved = await savePluginIssueCapture({
        draft: {title: 'Offline save', source: 'manual'},
        evidence: [],
        commandId: 'offline-1',
        issueClient: client,
        evidenceClient,
    });
    expect(saved).toMatchObject({ok: true, providerRequest: false, writeAuthority: false});
    expect(saved.issue.title).toBe('Offline save');
});

test('conversation evidence clips observed text to the evidence contract before save', async () => {
    const longMessage = 'The sum drifted. ' + 'x'.repeat(8100);
    const evidence = proposedCaptureEvidence({
        source: 'conversation',
        originId: 'msg:long',
        excerpt: longMessage,
        observed: longMessage,
        message: longMessage,
    });
    expect(evidence[0].excerpt).toHaveLength(8000);
    expect(evidence[0].observed).toHaveLength(8000);
    const client = createPluginIssueFixtureClient([]);
    const evidenceClient = createPluginIssueEvidenceFixtureClient(client, []);
    const saved = await savePluginIssueCapture({
        draft: draftFromCaptureSeed({title: 'Long conversation', source: 'conversation', observed: longMessage}),
        evidence: [{...evidence[0], observed: longMessage, excerpt: longMessage, text: longMessage}],
        commandId: 'long-1',
        issueClient: client,
        evidenceClient,
    });
    expect(saved.ok).toBe(true);
    const listed = await evidenceClient.command({op: 'list', issueId: saved.issue.id});
    expect(listed.evidence).toHaveLength(1);
    expect(listed.evidence[0].observed).toHaveLength(8000);
});

test('retry after a later evidence failure keeps saved items and finishes', async () => {
    const client = createPluginIssueFixtureClient([]);
    const inner = createPluginIssueEvidenceFixtureClient(client, []);
    let captures = 0;
    const evidenceClient = {
        command: async payload => {
            if (payload.op === 'capture') {
                captures += 1;
                if (captures === 2) return {ok: false, code: 'io_failed', error: 'Evidence could not be saved.'};
            }
            return inner.command(payload);
        },
        subscribe: inner.subscribe.bind(inner),
    };
    const evidence = [
        emptyCaptureEvidence({
            id: '11111111-1111-4111-8111-111111111111',
            kind: 'diagnostic', excerpt: 'first excerpt', observed: 'first excerpt', redact: false,
        }),
        emptyCaptureEvidence({
            id: '22222222-2222-4222-8222-222222222222',
            kind: 'diagnostic', excerpt: 'second excerpt', observed: 'second excerpt', redact: false,
        }),
    ];
    const first = await savePluginIssueCapture({
        draft: {title: 'Partial evidence', source: 'preview'},
        evidence,
        commandId: 'partial-1',
        issueClient: client,
        evidenceClient,
    });
    expect(first).toMatchObject({ok: false, draft: true});
    expect(first.issue?.id).toBeTruthy();
    expect((await inner.command({op: 'list', issueId: first.issue.id})).evidence).toHaveLength(1);
    const retry = await savePluginIssueCapture({
        draft: {title: 'Partial evidence', source: 'preview'},
        evidence,
        commandId: 'partial-1',
        issueClient: client,
        evidenceClient,
    });
    expect(retry.ok).toBe(true);
    expect((await client.command({op: 'list'})).issues).toHaveLength(1);
    expect((await inner.command({op: 'list', issueId: retry.issue.id})).evidence).toHaveLength(2);
});

test('opening a saved issue selects it in the origin plugin workspace', () => {
    requestOpenPluginIssue('sandbox_rose', {id: 'issue-1', number: 1, title: 'Preview overlap'});
    expect(readPluginIssuesUi('sandbox_rose')).toMatchObject({
        surface: 'issues', selectedId: 'issue-1', pane: 'detail', composing: false,
    });
});
