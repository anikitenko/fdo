// Isolated Issues workspace fixtures for #120 and #121. Sample records stay in
// tests. They never ship with Electron. Evidence bytes stay in this fixture
// store and never enter plugin source or provider requests.

const PNG_1X1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const PLUGIN_ISSUE_DEFAULTS = {status: 'open', priority: 'normal', source: 'manual'};
const PLUGIN_ISSUE_ERROR = {
    INVALID: 'invalid',
    NOT_FOUND: 'not_found',
    CONFLICT: 'conflict',
    ILLEGAL_TRANSITION: 'illegal_transition',
};

const now = 1_700_000_000_000;

function activity(kind, revision, extra = {}) {
    return {sequence: revision, at: now + revision, actor: 'developer', kind, revision, ...extra};
}

export function fixtureIssue(overrides = {}) {
    const number = overrides.number || 1;
    return {
        schema: 1,
        id: overrides.id || ('11111111-1111-4111-8111-' + String(number).padStart(12, '0')),
        number,
        title: overrides.title || 'Untitled issue',
        priority: overrides.priority || PLUGIN_ISSUE_DEFAULTS.priority,
        source: overrides.source || PLUGIN_ISSUE_DEFAULTS.source,
        relativePaths: overrides.relativePaths || [],
        status: overrides.status || PLUGIN_ISSUE_DEFAULTS.status,
        revision: overrides.revision || 1,
        createdAt: overrides.createdAt || now,
        updatedAt: overrides.updatedAt || now,
        evidenceRefs: overrides.evidenceRefs || [],
        attempts: overrides.attempts || [],
        activity: overrides.activity || [activity('created', 1, {toStatus: overrides.status || 'open'})],
        ...('observed' in overrides ? {observed: overrides.observed} : {}),
        ...('expected' in overrides ? {expected: overrides.expected} : {}),
    };
}

export const ROSE_CALCULATOR_ISSUES = [
    fixtureIssue({
        number: 1,
        title: '0.1 + 0.2 shows 0.30000000000000004',
        observed: 'Adding 0.1 and 0.2 displays 0.30000000000000004.',
        expected: 'The display shows 0.3 and whole-number sums stay unchanged.',
        priority: 'high',
        relativePaths: ['src/calculator.js'],
        evidenceRefs: [{
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
            kind: 'screenshot',
            capturedAt: now,
            snapshot: true,
        }],
    }),
    fixtureIssue({
        number: 2,
        id: '11111111-1111-4111-8111-000000000002',
        title: 'Second decimal point is accepted',
        status: 'queued',
        relativePaths: ['src/keys.js'],
        activity: [
            activity('created', 1, {toStatus: 'open'}),
            activity('transitioned', 2, {fromStatus: 'open', toStatus: 'queued'}),
        ],
        revision: 2,
    }),
    fixtureIssue({
        number: 3,
        id: '11111111-1111-4111-8111-000000000003',
        title: 'History panel overlaps the keypad',
        status: 'needs_review',
        source: 'preview',
        observed: 'The history drawer covers the equals key.',
        expected: 'History stays beside the keypad.',
        evidenceRefs: [{
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
            kind: 'diagnostic',
            capturedAt: now,
            snapshot: false,
        }],
        revision: 3,
        activity: [
            activity('created', 1, {toStatus: 'open'}),
            activity('transitioned', 2, {fromStatus: 'open', toStatus: 'in_progress'}),
            activity('transitioned', 3, {fromStatus: 'in_progress', toStatus: 'needs_review'}),
        ],
    }),
    fixtureIssue({
        number: 4,
        id: '11111111-1111-4111-8111-000000000004',
        title: 'Paused repair of the sign toggle',
        status: 'paused',
        revision: 2,
        activity: [
            activity('created', 1, {toStatus: 'open'}),
            activity('transitioned', 2, {fromStatus: 'in_progress', toStatus: 'paused'}),
        ],
    }),
    fixtureIssue({
        number: 5,
        id: '11111111-1111-4111-8111-000000000005',
        title: 'Closed theme contrast issue',
        status: 'closed',
        revision: 2,
        activity: [
            activity('created', 1, {toStatus: 'open'}),
            activity('transitioned', 2, {fromStatus: 'open', toStatus: 'closed'}),
        ],
    }),
    fixtureIssue({
        number: 6,
        id: '11111111-1111-4111-8111-000000000006',
        title: 'Long path stays readable in the detail pane',
        relativePaths: ['src/features/calculator/history/panels/overflow/really-long-file-name-for-wrapping.js'],
        observed: 'A nested history module fails to wrap.',
        evidenceRefs: [{
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6',
            kind: 'file_range',
            capturedAt: now,
            snapshot: false,
        }],
    }),
];

export const AWS_FINOPS_ISSUES = [
    fixtureIssue({
        number: 1,
        id: '22222222-2222-4222-8222-000000000001',
        title: 'Zero-cost AWS services disappear from the report',
        observed: 'Rows with amount 0 are dropped.',
        expected: 'Keep every row with a defined amount.',
        relativePaths: ['costs.ts'],
        priority: 'high',
    }),
];

export function createPluginIssueFixtureClient(seed = []) {
    const clone = value => JSON.parse(JSON.stringify(value));
    let issues = seed.map(issue => clone(issue));
    let nextNumber = issues.reduce((max, issue) => Math.max(max, issue.number), 0) + 1;
    const receipts = new Map();
    const listeners = new Set();
    let failNext = null;
    let listDelay = 0;
    let revision = issues.reduce((max, issue) => Math.max(max, issue.revision), 0);

    const notify = () => {
        revision += 1;
        for (const listener of listeners) listener({revision});
    };
    const find = id => issues.find(issue => issue.id === id);

    return {
        failNext(result) { failNext = result; },
        delayList(ms) { listDelay = ms; },
        replace(next) { issues = next.map(issue => clone(issue)); notify(); },
        snapshot() { return clone(issues); },
        command(payload) {
            const run = async () => {
                if (listDelay && payload?.op === 'list') {
                    await new Promise(resolve => setTimeout(resolve, listDelay));
                }
                if (failNext) {
                    const failure = failNext;
                    failNext = null;
                    return failure;
                }
                if (!payload || typeof payload !== 'object') {
                    return {ok: false, code: PLUGIN_ISSUE_ERROR.INVALID, error: 'Invalid plugin issue command.'};
                }
                if (payload.op === 'list') return {ok: true, issues: clone(issues).sort((a, b) => a.number - b.number)};
                if (payload.op === 'get') {
                    const issue = payload.id ? find(payload.id) : issues.find(item => item.number === payload.number);
                    return issue ? {ok: true, issue: clone(issue)} :
                        {ok: false, code: PLUGIN_ISSUE_ERROR.NOT_FOUND, error: 'That plugin issue was not found.'};
                }
                if (payload.commandId && receipts.has(payload.commandId)) {
                    return {ok: true, issue: clone(receipts.get(payload.commandId)), replayed: true};
                }
                if (payload.op === 'create') {
                    const title = String(payload.title || '').trim();
                    if (!title) return {ok: false, code: PLUGIN_ISSUE_ERROR.INVALID, error: 'Enter an issue title.'};
                    const issue = fixtureIssue({
                        id: crypto.randomUUID(),
                        number: nextNumber++,
                        title,
                        priority: payload.priority,
                        source: payload.source,
                        relativePaths: payload.relativePaths || [],
                        ...('observed' in payload ? {observed: payload.observed} : {}),
                        ...('expected' in payload ? {expected: payload.expected} : {}),
                    });
                    issues.push(issue);
                    receipts.set(payload.commandId, clone(issue));
                    notify();
                    return {ok: true, issue: clone(issue)};
                }
                const current = find(payload.id);
                if (!current) return {ok: false, code: PLUGIN_ISSUE_ERROR.NOT_FOUND, error: 'That plugin issue was not found.'};
                if (payload.expectedRevision !== current.revision) {
                    return {
                        ok: false,
                        code: PLUGIN_ISSUE_ERROR.CONFLICT,
                        error: 'The plugin issue changed. Reload before editing.',
                        current: clone(current),
                    };
                }
                if (payload.op === 'edit') {
                    if (payload.title != null) current.title = String(payload.title).trim();
                    if (payload.priority) current.priority = payload.priority;
                    if (payload.relativePaths) current.relativePaths = [...payload.relativePaths];
                    if (payload.observed === null) delete current.observed;
                    else if (payload.observed !== undefined) current.observed = payload.observed;
                    if (payload.expected === null) delete current.expected;
                    else if (payload.expected !== undefined) current.expected = payload.expected;
                    current.revision += 1;
                    current.updatedAt = now + current.revision;
                    current.activity = [...current.activity, activity('edited', current.revision)];
                    receipts.set(payload.commandId, clone(current));
                    notify();
                    return {ok: true, issue: clone(current)};
                }
                if (payload.op === 'unlinkEvidence') {
                    current.evidenceRefs = (current.evidenceRefs || []).filter(ref => ref.id !== payload.evidenceId);
                    current.revision += 1;
                    current.updatedAt = now + current.revision;
                    current.activity = [...current.activity, activity('evidence_unlinked', current.revision, {evidenceId: payload.evidenceId})];
                    receipts.set(payload.commandId, clone(current));
                    notify();
                    return {ok: true, issue: clone(current)};
                }
                if (payload.op === 'linkEvidence') {
                    current.evidenceRefs = [...(current.evidenceRefs || []).filter(ref => ref.id !== payload.evidence?.id), payload.evidence];
                    current.revision += 1;
                    current.updatedAt = now + current.revision;
                    current.activity = [...current.activity, activity('evidence_linked', current.revision, {evidenceId: payload.evidence?.id})];
                    receipts.set(payload.commandId, clone(current));
                    notify();
                    return {ok: true, issue: clone(current)};
                }
                if (payload.op === 'linkAttempt') {
                    if ((current.attempts || []).some(item => item.id === payload.attempt?.id)) {
                        return {ok: true, issue: clone(current), replayed: true};
                    }
                    current.attempts = [...(current.attempts || []), payload.attempt];
                    current.revision += 1;
                    current.updatedAt = now + current.revision;
                    current.activity = [...current.activity, activity('attempt_linked', current.revision, {attemptId: payload.attempt?.id})];
                    receipts.set(payload.commandId, clone(current));
                    notify();
                    return {ok: true, issue: clone(current)};
                }
                    if (payload.op === 'transition') {
                    const allowed = {
                        open: ['queued', 'in_progress', 'closed'],
                        queued: ['open', 'in_progress', 'closed'],
                        in_progress: ['paused', 'needs_review', 'queued'],
                        paused: ['in_progress', 'queued', 'needs_review'],
                        needs_review: ['in_progress', 'verified', 'closed', 'paused'],
                        verified: ['closed', 'in_progress', 'needs_review'],
                        closed: ['open'],
                    };
                    if (!allowed[current.status]?.includes(payload.to)) {
                        return {ok: false, code: PLUGIN_ISSUE_ERROR.ILLEGAL_TRANSITION, error: 'That status change is not available here.'};
                    }
                    const approval = (current.status === 'needs_review' && (payload.to === 'verified' || payload.to === 'closed'))
                        || (current.status === 'verified' && payload.to === 'closed');
                    if (approval && payload.verifiedRevision !== current.revision) {
                        return {ok: false, code: 'stale_approval', error: 'Verification must match the current issue revision.'};
                    }
                    const from = current.status;
                    current.status = payload.to;
                    current.revision += 1;
                    if (payload.to === 'verified' || (payload.to === 'closed' && from === 'needs_review')) {
                        current.verifiedRevision = from === 'needs_review' ? current.revision - 1 : current.revision;
                    }
                    if (payload.to === 'open' && from === 'closed') delete current.verifiedRevision;
                    current.activity = [...current.activity, activity('transitioned', current.revision, {fromStatus: from, toStatus: payload.to})];
                    receipts.set(payload.commandId, clone(current));
                    notify();
                    return {ok: true, issue: clone(current)};
                }
                if (payload.op === 'updateAttempt') {
                    const attempt = (current.attempts || []).find(item => item.id === payload.attemptId);
                    if (!attempt) return {ok: false, code: PLUGIN_ISSUE_ERROR.NOT_FOUND, error: 'That attempt was not found.'};
                    current.attempts = current.attempts.map(item => item.id !== payload.attemptId ? item : {
                        ...item, status: payload.status, updatedAt: now + current.revision + 1,
                    });
                    current.revision += 1;
                    current.updatedAt = now + current.revision;
                    current.activity = [...current.activity, activity('attempt_updated', current.revision, {attemptId: payload.attemptId})];
                    receipts.set(payload.commandId, clone(current));
                    notify();
                    return {ok: true, issue: clone(current)};
                }
                return {ok: false, code: PLUGIN_ISSUE_ERROR.INVALID, error: 'This workspace fixture does not store evidence or dispatch repairs.'};
            };
            return run();
        },
        subscribe(callback) {
            listeners.add(callback);
            return () => listeners.delete(callback);
        },
    };
}

function evidenceRecord(overrides) {
    return {
        schema: 1,
        pluginId: 'rose',
        capturedAt: now,
        revision: 1,
        mediaType: 'text/plain',
        byteLength: 12,
        contentHash: 'a'.repeat(64),
        status: 'available',
        shareIncluded: false,
        shareRedact: true,
        omitted: false,
        updatedAt: now,
        ...overrides,
    };
}

export const ROSE_CALCULATOR_EVIDENCE = [
    {
        issueId: ROSE_CALCULATOR_ISSUES[0].id,
        evidence: evidenceRecord({
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
            kind: 'screenshot',
            source: 'preview',
            snapshot: true,
            mediaType: 'image/png',
            description: 'Calculator showing 0.30000000000000004',
            input: '0.1 + 0.2',
            observed: '0.30000000000000004',
            expected: '0.3',
        }),
        preview: {
            mediaType: 'image/png',
            imageBase64: PNG_1X1,
            description: 'Calculator showing 0.30000000000000004',
            accessibleText: 'Calculator showing 0.30000000000000004',
        },
    },
    {
        issueId: ROSE_CALCULATOR_ISSUES[2].id,
        evidence: evidenceRecord({
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
            kind: 'diagnostic',
            source: 'preview',
            snapshot: false,
            relativePath: 'src/history.js',
            excerpt: 'history drawer covers equals',
            input: 'open history',
            observed: 'equals covered',
            expected: 'equals visible',
            status: 'changed',
        }),
        preview: {text: 'history drawer covers equals', excerpt: 'history drawer covers equals'},
        live: {status: 'changed', newerPreview: {text: 'history drawer stays beside keypad'}},
    },
    {
        issueId: ROSE_CALCULATOR_ISSUES[5].id,
        evidence: evidenceRecord({
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6',
            kind: 'file_range',
            source: 'file',
            snapshot: false,
            relativePath: 'src/missing-history.js',
            excerpt: 'stored overflow range',
            status: 'moved',
        }),
        preview: {text: 'stored overflow range', excerpt: 'stored overflow range'},
        live: {status: 'moved'},
    },
];

export function createPluginIssueEvidenceFixtureClient(issueClient, seed = ROSE_CALCULATOR_EVIDENCE) {
    const clone = value => JSON.parse(JSON.stringify(value));
    let items = seed.map(item => clone(item));
    const receipts = new Map();
    const listeners = new Set();
    let revision = 1;
    const notify = () => {
        revision += 1;
        for (const listener of listeners) listener({revision});
    };
    const find = id => items.find(item => item.evidence.id === id);
    const inspectOf = item => ({
        ok: true,
        evidence: clone(item.evidence),
        preview: clone(item.preview),
        live: clone(item.live || {status: item.evidence.status}),
        comparison: {
            input: item.evidence.input,
            observed: item.evidence.observed,
            expected: item.evidence.expected,
        },
        revision,
        instructions: false,
        providerRequest: false,
    });

    return {
        snapshot() { return clone(items); },
        command(payload) {
            const run = async () => {
                if (!payload || typeof payload !== 'object') {
                    return {ok: false, code: 'invalid', error: 'Invalid plugin issue evidence command.'};
                }
                if (payload.op === 'list') {
                    const evidence = items
                        .filter(item => !payload.issueId || item.issueId === payload.issueId)
                        .map(item => clone(item.evidence));
                    return {ok: true, evidence, revision, providerRequest: false, instructions: false};
                }
                if (payload.op === 'get' || payload.op === 'inspect') {
                    const item = find(payload.id);
                    return item ? inspectOf(item) :
                        {ok: false, code: 'not_found', error: 'That evidence was not found.'};
                }
                if (payload.op === 'sharePreview') {
                    const preview = items
                        .filter(item => !payload.issueId || item.issueId === payload.issueId)
                        .map(item => ({
                            id: item.evidence.id,
                            included: item.evidence.shareIncluded === true,
                            localOnly: item.evidence.shareIncluded !== true,
                            text: item.evidence.shareIncluded ? (item.preview.text || item.evidence.description || '') : undefined,
                        }));
                    return {
                        ok: true, preview, localOnly: preview.every(entry => entry.localOnly),
                        providerRequest: false, analytics: false, memory: false, revision,
                    };
                }
                if (payload.commandId && receipts.has(payload.commandId)) {
                    return {...clone(receipts.get(payload.commandId)), replayed: true};
                }
                const item = payload.id ? find(payload.id) : null;
                if (payload.op !== 'list' && payload.id && !item) {
                    return {ok: false, code: 'not_found', error: 'That evidence was not found.'};
                }
                if (payload.op === 'setShare') {
                    item.evidence.shareIncluded = payload.included === true;
                    item.evidence.shareRedact = payload.redact !== false;
                    item.evidence.revision += 1;
                    const result = {ok: true, evidence: clone(item.evidence), revision};
                    receipts.set(payload.commandId, result);
                    notify();
                    return result;
                }
                if (payload.op === 'relink') {
                    item.evidence.relativePath = payload.relativePath;
                    item.evidence.status = 'available';
                    item.evidence.revision += 1;
                    item.live = {status: 'available'};
                    const result = inspectOf(item);
                    receipts.set(payload.commandId, result);
                    notify();
                    return result;
                }
                if (payload.op === 'replace') {
                    if (item.evidence.status === 'changed' && payload.acceptNewer !== true && !payload.relativePath) {
                        return {ok: false, code: 'conflict', error: 'The live source changed. Choose the newer content before replacing the stored snapshot.'};
                    }
                    if (payload.acceptNewer && item.live?.newerPreview?.text) {
                        item.preview = {text: item.live.newerPreview.text, excerpt: item.live.newerPreview.text};
                        item.evidence.excerpt = item.live.newerPreview.text;
                    } else if (payload.relativePath) {
                        item.evidence.relativePath = payload.relativePath;
                        item.preview = {text: 'replaced from ' + payload.relativePath, excerpt: 'replaced from ' + payload.relativePath};
                        item.evidence.excerpt = item.preview.excerpt;
                    }
                    item.evidence.status = 'available';
                    item.evidence.snapshot = payload.acceptNewer ? item.evidence.snapshot : true;
                    item.evidence.revision += 1;
                    item.live = {status: 'available'};
                    const result = inspectOf(item);
                    receipts.set(payload.commandId, result);
                    notify();
                    return result;
                }
                if (payload.op === 'capture') {
                    const overLimit = ['excerpt', 'text', 'input', 'observed', 'expected']
                        .find(field => typeof payload[field] === 'string' && payload[field].length > 8000);
                    if (overLimit) {
                        return {ok: false, code: 'limit', error: 'That evidence field exceeds the 8,000 character limit.'};
                    }
                    if (typeof payload.description === 'string' && payload.description.length > 500) {
                        return {ok: false, code: 'limit', error: 'That evidence description exceeds the 500 character limit.'};
                    }
                    const id = payload.id || crypto.randomUUID();
                    const record = evidenceRecord({
                        id,
                        kind: payload.kind || 'manual',
                        source: payload.source || 'manual',
                        snapshot: payload.snapshot !== false,
                        mediaType: payload.mediaType || (payload.bytesBase64 ? 'image/png' : 'text/plain'),
                        description: payload.description,
                        excerpt: payload.excerpt || payload.text || '',
                        relativePath: payload.relativePath,
                        input: payload.input,
                        observed: payload.observed,
                        expected: payload.expected,
                    });
                    const item = {
                        issueId: payload.issueId || null,
                        evidence: record,
                        preview: payload.bytesBase64
                            ? {mediaType: record.mediaType, imageBase64: payload.bytesBase64, description: record.description, accessibleText: record.description || 'Screenshot evidence'}
                            : {text: record.excerpt, excerpt: record.excerpt},
                    };
                    items.push(item);
                    if (payload.issueId && issueClient) {
                        const current = await issueClient.command({op: 'get', id: payload.issueId});
                        if (current?.ok) {
                            const linked = await issueClient.command({
                                op: 'linkEvidence',
                                commandId: payload.commandId,
                                id: payload.issueId,
                                expectedRevision: payload.expectedRevision || current.issue.revision,
                                evidence: {id: record.id, kind: record.kind, capturedAt: record.capturedAt, snapshot: record.snapshot},
                            });
                            if (!linked?.ok) {
                                items.pop();
                                return linked;
                            }
                        }
                    }
                    const latest = payload.issueId && issueClient ? await issueClient.command({op: 'get', id: payload.issueId}) : null;
                    const result = {ok: true, evidence: clone(record), issue: latest?.issue, revision, providerRequest: false, instructions: false};
                    receipts.set(payload.commandId, result);
                    notify();
                    return result;
                }
                if (payload.op === 'remove' || payload.op === 'omit') {
                    if (payload.issueId && issueClient) {
                        const unlinked = await issueClient.command({
                            op: 'unlinkEvidence',
                            commandId: payload.commandId,
                            id: payload.issueId,
                            expectedRevision: payload.expectedRevision,
                            evidenceId: payload.id,
                        });
                        if (!unlinked?.ok) return unlinked;
                    }
                    items = items.filter(entry => entry.evidence.id !== payload.id);
                    const result = {ok: true, revision, issueRevision: payload.expectedRevision};
                    receipts.set(payload.commandId, result);
                    notify();
                    return result;
                }
                return {ok: false, code: 'invalid', error: 'This evidence fixture does not capture new attachments or dispatch repairs.'};
            };
            return run();
        },
        subscribe(callback) {
            listeners.add(callback);
            return () => listeners.delete(callback);
        },
    };
}

export function createPluginIssueWorkspaceClients(issues = ROSE_CALCULATOR_ISSUES, evidence = ROSE_CALCULATOR_EVIDENCE) {
    const client = createPluginIssueFixtureClient(issues);
    return {client, evidenceClient: createPluginIssueEvidenceFixtureClient(client, evidence)};
}

export const DECIMAL_REVIEW_FILES = [
    {path: '/src/calculator.js', content: 'export function add(a, b) { return a + b; }\nexport function show(value) { return String(value); }'},
];

export const DECIMAL_REVIEW_PROPOSAL = [
    {path: '/src/calculator.js', content: 'export function add(a, b) { return Number((a + b).toFixed(12)); }\nexport function show(value) { return String(value); }'},
];

export const DECIMAL_AMENDED_PROPOSAL = [
    {path: '/src/calculator.js', content: 'export function add(a, b) { return Number((a + b).toFixed(10)); }\nexport function show(value) { return Number.isInteger(a) && Number.isInteger(b) ? String(a + b) : String(Number((a + b).toFixed(10))); }'},
];

export const DECIMAL_REVIEW_CRITERIA = [
    {id: 'display', text: 'The display shows 0.3', checkId: 'regression'},
    {id: 'whole', text: 'Whole-number sums stay unchanged', checkId: 'required-test'},
    {id: 'manual', text: 'Developer confirms the original reproduction now meets the expected outcome', manual: true},
];

export const DECIMAL_REVIEW_CHECKS = [
    {id: 'build', label: 'Build', status: 'passed', required: true, detail: 'Plugin build passed.'},
    {id: 'regression', label: 'Decimal regression', status: 'failed', required: true, criterionId: 'display', detail: '0.1 + 0.2 still shows 0.30000000000000004.'},
    {id: 'required-test', label: 'Whole-number sums', status: 'never-run', required: true, criterionId: 'whole', detail: 'Required test never ran.'},
    {id: 'skipped-lint', label: 'Optional lint', status: 'skipped', required: false, detail: 'Lint was skipped.'},
    {id: 'unrelated-finops', label: 'AWS FinOps totals', status: 'passed', unrelated: true, issueId: '22222222-2222-4222-8222-000000000001'},
];

export function decimalReviewIssue(overrides = {}) {
    return fixtureIssue({
        ...ROSE_CALCULATOR_ISSUES[0],
        status: 'needs_review',
        revision: 3,
        attempts: [{
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa9',
            taskId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb9',
            taskLink: 'linked',
            status: 'completed',
            issueRevisionAtStart: 1,
            createdAt: now,
            updatedAt: now + 3,
        }],
        activity: [
            activity('created', 1, {toStatus: 'open'}),
            activity('transitioned', 2, {fromStatus: 'open', toStatus: 'in_progress'}),
            activity('transitioned', 3, {fromStatus: 'in_progress', toStatus: 'needs_review'}),
        ],
        ...overrides,
    });
}
