import {
    captureEvidencePreview,
    draftFromCaptureSeed,
    proposedCaptureEvidence,
    pluginIssueCaptureCreatePayload,
} from '../../src/components/editor/utils/pluginIssueCapture';
import {
    assemblePluginIssueRepairBrief,
    repairBriefTaskPrompt,
} from '../../src/components/editor/utils/pluginIssueRepairBrief';
import {buildSharePreviewItem} from '../../src/utils/persistence/pluginIssueEvidenceHost';
test('redacted diagnostic must not be reintroduced into the repair prompt', () => {
    const seed = {source: 'test', title: 'Failed test', excerpt: 'failed token=FAKE_MARKER /home/example/demo.ts'};
    const preview = captureEvidencePreview(proposedCaptureEvidence(seed)[0]);
    const record = pluginIssueCaptureCreatePayload(draftFromCaptureSeed(seed), 'cmd-1').payload;
    const issue = {...record, id: 'id', number: 1, revision: 1, expected: 'Pass', relativePaths: ['demo.ts']};
    const brief = assemblePluginIssueRepairBrief({
        issue,
        files: [],
        pluginName: 'Example',
        assistant: {provider: 'openai', model: 'mock'},
        evidenceItems: [],
    });
    const prompt = repairBriefTaskPrompt(brief, issue);
    expect(preview).toContain('[redacted]');
    expect(prompt).not.toContain('FAKE_MARKER');
    expect(prompt).not.toContain('/home/example/');
});
test('brief respects the host share preview when redaction is on', () => {
    const text = 'File /home/example/private/demo.ts failed';
    const evidence = {id: 'id', kind: 'diagnostic', shareIncluded: true, shareRedact: true};
    const share = buildSharePreviewItem(evidence, null, text);
    const issue = {title: 'Bug', id: 'issue', number: 1, revision: 1, expected: 'Pass', relativePaths: ['demo.ts']};
    const brief = assemblePluginIssueRepairBrief({
        issue,
        files: [],
        pluginName: 'Example',
        assistant: {provider: 'openai', model: 'mock'},
        evidenceItems: [{evidence, preview: {text}}],
    });
    const prompt = repairBriefTaskPrompt(brief, issue);
    expect(share.text).not.toContain('/home/example/');
    expect(prompt).not.toContain('/home/example/');
});

test('capture masks the entire authorization header before storing the excerpt', () => {
    const seed = {source: 'test', title: 'Failed test', excerpt: 'Authorization: Bearer FAKE_PRIVATE_TOKEN'};
    const preview = captureEvidencePreview(proposedCaptureEvidence(seed)[0]);
    expect(preview).not.toContain('FAKE_PRIVATE_TOKEN');
    expect(preview).toContain('[redacted]');
});
