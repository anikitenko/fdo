import {
    assemblePluginIssueRepairBrief,
    budgetPluginIssueRepairBrief,
    consentSnapshot,
    copyRepairBrief,
    destinationStamp,
    incompatibleBriefItems,
    metadataRefreshKeepsConsent,
    pendingPluginIssueAttempt,
    pluginIssueNeedsClarification,
    pluginIssueRepairEligible,
    repairBriefTaskPrompt,
    previewPluginIssueRepairBrief,
    revalidateRepairConsent,
    selectedEvidenceForBrief,
} from '../../src/components/editor/utils/pluginIssueRepairBrief';
import {ROSE_CALCULATOR_ISSUES, AWS_FINOPS_ISSUES, ROSE_CALCULATOR_EVIDENCE, fixtureIssue} from '../fixtures/plugin-issues/workspace-fixture';

const assistant = {
    id: 'coder', name: 'Local coder', provider: 'ollama', model: 'fixture-coder',
    baseUrl: 'http://127.0.0.1:11434', purpose: 'coding', default: true, contextLength: 32768,
    inputCapabilities: {provider: 'ollama', model: 'fixture-coder', imageSupport: 'supported'},
};
const textOnly = {
    ...assistant, id: 'text', name: 'Text coder', model: 'text-only',
    inputCapabilities: {provider: 'ollama', model: 'text-only', imageSupport: 'unsupported'},
};
const files = [
    {path: '/src/calculator.js', content: 'export function add(a, b) { return a + b; }'},
    {path: '/src/keys.js', content: 'export function key() { return "."; }'},
];
const rose = ROSE_CALCULATOR_ISSUES[0];
const evidenceItems = ROSE_CALCULATOR_EVIDENCE
    .filter(item => item.issueId === rose.id)
    .map(item => ({evidence: item.evidence, preview: item.preview, live: {status: 'available'}}));

test('eligible issues exclude closed reports and pending attempts stay identifiable', () => {
    expect(pluginIssueRepairEligible(rose)).toBe(true);
    expect(pluginIssueRepairEligible(ROSE_CALCULATOR_ISSUES[4])).toBe(false);
    const pending = fixtureIssue({
        attempts: [{
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa9',
            taskId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb9',
            taskLink: 'linked', status: 'pending', issueRevisionAtStart: 1, createdAt: 1, updatedAt: 1,
        }],
    });
    expect(pendingPluginIssueAttempt(pending).taskId).toBe('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb9');
});

test('Rose Calculator decimal brief excludes unrelated keyboard defects and AWS FinOps data', () => {
    const brief = assemblePluginIssueRepairBrief({
        issue: rose, pluginName: 'Rose Calculator', evidenceItems, files, assistant,
        evidenceChoices: {[evidenceItems[0].evidence.id]: {included: true}},
    });
    const preview = previewPluginIssueRepairBrief({brief, assistant, assistants: [assistant], files});
    const snapshot = JSON.stringify({brief, preview});
    expect(brief.title).toContain('Repair #1');
    expect(brief.title).toContain('0.1 + 0.2');
    expect(brief.brief).toContain('0.1 and 0.2');
    expect(brief.brief).toContain('0.3');
    expect(brief.brief).toContain('src/calculator.js');
    expect(brief.brief).toContain('regression check');
    expect(snapshot).not.toContain('Second decimal point');
    expect(snapshot).not.toContain('src/keys.js');
    expect(snapshot).not.toContain(AWS_FINOPS_ISSUES[0].title);
    expect(snapshot).not.toContain('Zero-cost AWS');
    expect(preview.payload.files).toEqual(['src/calculator.js']);
    expect(preview.payload.providerRequest).toBe(false);
    expect(preview.payload.writeAuthority).toBe(false);
    expect(brief.instructionsFromEvidence).toBe(false);
});

test('title-only issues propose clarification and never invent source evidence', () => {
    const issue = fixtureIssue({title: 'Display looks wrong'});
    expect(pluginIssueNeedsClarification(issue)).toBe(true);
    const brief = assemblePluginIssueRepairBrief({issue, pluginName: 'Rose Calculator', files, assistant});
    expect(brief.needsClarification).toBe(true);
    expect(brief.brief).toContain('Do not invent source evidence');
    expect(brief.brief).toContain('Clarification');
    expect(brief.brief).toContain('What should happen instead');
    expect(brief.proposedCriteria.source).toBe('missing');
    expect(brief.criteriaConfirmed).toBe(false);
    const confirmed = assemblePluginIssueRepairBrief({
        issue, pluginName: 'Rose Calculator', files, assistant,
        confirmedExpected: 'Show a rounded sum.', criteriaConfirmed: true,
    });
    expect(confirmed.needsClarification).toBe(false);
    expect(confirmed.brief).toContain('Show a rounded sum.');
    expect(confirmed.confirmedCriteria).toBe('Show a rounded sum.');
});

test('small context windows reserve required budget and omit unrelated history', () => {
    const brief = assemblePluginIssueRepairBrief({
        issue: rose, pluginName: 'Rose Calculator', evidenceItems, files, assistant,
        evidenceChoices: {[evidenceItems[0].evidence.id]: {included: true, excerpt: 'x'.repeat(4000)}},
        excerptLimit: 200,
    });
    const tiny = {...assistant, contextLength: 400};
    const budget = budgetPluginIssueRepairBrief({brief, assistant: tiny, files, excerptLimit: 200});
    expect(budget.excludedHistory).toBe(true);
    expect(budget.excludedUnrelatedIssues).toBe(true);
    expect(budget.requiredBytes).toBe(budget.hostBytes + budget.sdkBytes + budget.criteriaBytes + budget.sourceBytes);
    expect(budget.replyBytes).toBeGreaterThan(0);
    expect(budget.requiredFits).toBe(false);
    const standard = budgetPluginIssueRepairBrief({brief, assistant, files});
    expect(standard.remaining).toBe(standard.maxInputBytes - standard.requiredBytes);
    const preview = previewPluginIssueRepairBrief({brief, assistant: tiny, files, budget});
    expect(preview.items.some(item => item.source === 'Chat history' && item.action === 'withheld')).toBe(true);
    expect(preview.items.some(item => item.source === 'Unrelated issues')).toBe(true);
    expect(preview.items.some(item => item.source === 'Required context' && item.action === 'pending')).toBe(true);
    expect(preview.items.some(item => item.source === 'Optional context')).toBe(false);
});

test('text-only models explain incompatible screenshots without switching destination', () => {
    const selected = selectedEvidenceForBrief(rose, evidenceItems, {[evidenceItems[0].evidence.id]: {included: true}});
    const problems = incompatibleBriefItems({evidence: selected, assistant: textOnly, files, issue: rose});
    expect(problems.some(item => /text only/i.test(item.reason))).toBe(true);
    expect(destinationStamp(textOnly)).toContain('text-only');
});

test('consent revalidation catches revision, path and destination changes but not metadata refresh', () => {
    const brief = assemblePluginIssueRepairBrief({issue: rose, pluginName: 'Rose Calculator', files, assistant});
    const consent = consentSnapshot({
        workspace: 'sandbox_rose', pluginName: 'Rose Calculator', issue: rose, evidenceItems, files, assistant, brief,
    });
    expect(revalidateRepairConsent(consent, {
        workspace: 'sandbox_rose', pluginName: 'Rose Calculator', issue: rose, evidenceItems, files, assistant,
    }).ok).toBe(true);
    const refreshed = {...assistant, contextLength: 16384, modelMetadata: {checkedAt: Date.now()}};
    expect(metadataRefreshKeepsConsent(consent, refreshed)).toBe(true);
    expect(revalidateRepairConsent(consent, {
        workspace: 'sandbox_rose', pluginName: 'Rose Calculator', issue: {...rose, revision: rose.revision + 1},
        evidenceItems, files, assistant,
    }).code).toBe('revision');
    expect(revalidateRepairConsent(consent, {
        workspace: 'sandbox_rose', pluginName: 'Rose Calculator', issue: rose, evidenceItems,
        files: [{path: '/src/calculator.js', content: 'changed'}], assistant,
    }).code).toBe('files');
    expect(revalidateRepairConsent(consent, {
        workspace: 'sandbox_rose', pluginName: 'Rose Calculator', issue: rose, evidenceItems, files,
        assistant: {...assistant, model: 'other'},
    }).code).toBe('destination');
});

test('confirmed repair prompt tells the assistant to implement without asking', () => {
    const brief = assemblePluginIssueRepairBrief({issue: rose, pluginName: 'Rose Calculator', files, assistant});
    expect(repairBriefTaskPrompt(brief, rose)).toMatch(/Do not ask developer questions/);
});

test('copy brief reports clipboard failure without sending a provider request', async () => {
    const brief = assemblePluginIssueRepairBrief({issue: rose, pluginName: 'Rose Calculator', files, assistant});
    const failed = await copyRepairBrief(brief, {writeText: async () => { throw new Error('denied'); }});
    expect(failed.ok).toBe(false);
    expect(failed.message).toMatch(/Copy failed/);
    const written = [];
    const copied = await copyRepairBrief(brief, {writeText: async text => { written.push(text); }});
    expect(copied.ok).toBe(true);
    expect(written[0]).toContain('Repair #1');
});
