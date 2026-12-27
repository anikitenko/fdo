/** @jest-environment node */
import {createCodingGateway, GatewayEvent} from '../../src/utils/ai/gateway/responseProtocol';
import {createCodexAnswerReader} from '../../src/utils/ai/codex/codexCliJson';
import {validateWorkspaceFile} from '../../src/utils/ai/generation/codingWorkspaceGeneration';
import {parseAiWorkspacePlanResponse} from '../../src/components/editor/utils/aiCodingAgentPlanResponse';
import {applyAiSearchReplaceBlocks, parseAiSearchReplaceBlocks} from '../../src/components/editor/utils/aiCodingAgentSearchReplace';
import {exportQuestions, preamble} from './fixtures/exportQuestions';

const path = '/view.ts';
const before = 'const draft = 1;\nexport const answer = draft;';
const after = before.replace('1;', '2;');
const original = {path, content: before};
const replacement = {path, content: after};
const exact = {before: 'draft = 1', after: 'draft = 2'};
const edits = JSON.stringify({path, edits: [exact]});
const anchored = JSON.stringify({edits: [{start: 1, end: 1, after: 'const draft = 2;'}]});
const diff = '--- a/view.ts\n+++ b/view.ts\n@@ -1 +1 @@\n-const draft = 1;\n+const draft = 2;';
const markdown = '### File: /view.ts\n```ts\n' + after + '\n```';
const patch = '```patch\nFile: /view.ts\n<<<<<<< SEARCH\ndraft = 1\n=======\ndraft = 2\n>>>>>>> REPLACE\n```';
const decision = JSON.stringify({developerDecisions: exportQuestions});

function task(options = {}) {
    const events = [];
    const gateway = createCodingGateway({taskId: 'export', files: [original], mode: 'workspace',
        onEvent: item => events.push(item), ...options});
    return {...gateway, events};
}

test('guarded Fix receives only the edit from its own completed attempt', () => {
    const {begin} = task({mode: 'selection', target: path});
    const options = {includeDirectEdit: true};
    const reply = JSON.stringify(replacement);
    expect(begin(options).finish(reply).directEdit).toMatchObject({...replacement, type: 'FILE_EDIT', attempt: 1});
    expect(begin(options).finish(decision).directEdit).toBeUndefined();
    expect(begin().finish(reply)).not.toHaveProperty('directEdit');
});

function replay(provider, schema, question = false) {
    const {begin, events} = task();
    const turn = begin({stepId: 'repair'});
    const reply = question ? decision : schema ? JSON.stringify(replacement) : provider === 'cli' ? diff : edits;
    let answer = '';
    if (provider === 'cli') {
        const reader = createCodexAnswerReader();
        const frame = (type, text) => JSON.stringify({type, item: {type: 'agent_message', id: 'r', text}});
        turn.progress(preamble);
        for (const line of [frame('item.delta', reply.slice(0, 4)), frame('item.completed', reply),
            frame('item.completed', reply), frame('item.delta', 'late')]) answer += reader.read(line);
        expect(reader.complete()).toBe(true);
    } else {
        if (!question) turn.progress(preamble);
        const parts = [question ? preamble + reply.slice(0, 6) : reply.slice(0, 6), reply.slice(6)];
        for (const index of [0, 0, 1, 0]) if (turn.accept(parts[index], index)) answer += parts[index];
    }
    const result = turn.finish(answer);
    expect(turn.finish(answer)).toBeNull();
    expect(turn.accept('late', 2)).toBe(false);
    return {events, result, files: parseAiWorkspacePlanResponse(result.content).files};
}

test.each([true, false])('CLI and API produce identical events and diffs with native schema %s', schema => {
    const expected = replay('api', true);
    expect(replay('cli', schema)).toEqual(expected);
    expect(replay('api', schema)).toEqual(expected);
    expect(expected.files).toEqual([{...replacement, language: 'ts'}]);
    expect(expected.events.map(e => e.type)).toEqual(['PROGRESS', 'FILE_EDIT', 'COMPLETED']);
    expected.events.forEach((item, sequence) => {
        expect(GatewayEvent.parse(item)).toMatchObject({version: 1, taskId: 'export', stepId: 'repair', attempt: 1, sequence});
        expect(GatewayEvent.safeParse({...item, version: 2}).success).toBe(false);
    });
    const ask = replay('cli', schema, true);
    expect(replay('api', schema, true)).toEqual(ask);
    expect(ask.events.map(e => e.type)).toEqual(['PROGRESS', 'DECISION', 'COMPLETED']);
    expect(ask.result).toEqual({content: '', questions: exportQuestions});
    expect(ask.files).toEqual([]);
});

test.each([after, markdown, diff, patch, edits, anchored, JSON.stringify(replacement),
    JSON.stringify({path, lines: after.split('\n')}), '```json\n' + edits + '\n```',
    '```ts\n' + after + '\n```', '```diff\n' + diff + '\n```'])('same staged file from format %#', reply => {
    const {begin, events} = task();
    const output = begin({mode: 'file', target: path, validateWorkspaceFile}).finish(reply);
    expect(JSON.parse(output.content)).toEqual(replacement);
    expect(events[0]).toMatchObject({type: 'FILE_EDIT', ...replacement});
});

const secondPatch = patch.replace('draft = 1', 'answer = draft').replace('draft = 2', 'answer = draft + 1');
const bothChanges = after.replace('answer = draft', 'answer = draft + 1');

test.each([
    [patch + '\n\nUpdated the `draft` value.', after],
    [patch + '\n\n' + secondPatch, bothChanges],
    [patch + '\n' + secondPatch + '\n\n- Updated the draft.\n- Adjusted the answer.', bothChanges],
    [patch.replace('\n```', '\n' + secondPatch.slice('```patch\n'.length)), bothChanges],
])('Edit and Fix accept complete patch groups and trailing explanations (%#)', (reply, expected) => {
    const {begin, events} = task();
    const result = begin({mode: 'selection', target: path}).finish(reply);
    expect(events.map(e => e.type)).toEqual(['FILE_EDIT', 'COMPLETED']);
    expect(events[0].content).toBe(expected);
    expect(applyAiSearchReplaceBlocks(before, parseAiSearchReplaceBlocks(result.content))).toBe(expected);
});

test('direct Fix accepts all 17 separate publishing patches against a large captured view', () => {
    const lines = Array.from({length: 17}, (_, i) => 'window.clearTimeout(' + i + ');');
    const source = '// ' + 'x'.repeat(68000) + '\n' + lines.join('\n');
    const patches = lines.map(line => patch.replace('draft = 1', line).replace('draft = 2', line.slice(7)));
    const run = () => task({files: [{path, content: source}]}).begin({mode: 'selection', target: path});
    const result = run().finish(patches.join('\n'));
    expect(applyAiSearchReplaceBlocks(source, parseAiSearchReplaceBlocks(result.content))).toBe(source.replaceAll('window.', ''));
    expect(() => run().finish([...patches, patches[0]].join('\n'))).toThrow(/overlap/);
    expect(() => run().finish(Array(65).fill(patches[0]).join('\n'))).toThrow(/64 blocks/);
    expect(() => run().finish(patches[0].replace('clearTimeout(0);\n>>>', 'x'.repeat(48001) + '\n>>>'))).toThrow(/48000/);
});

test('direct SEARCH counts replacement text independently of copied source and JSON escaping', () => {
    const source = 'const msg = "' + 'a'.repeat(26000) + '";';
    const replacement = source.replace('msg', 'text');
    const {begin, events} = task({files: [{path, content: source}]});
    begin({mode: 'selection', target: path}).finish(patch.replace('draft = 1', source).replace('draft = 2', replacement));
    expect(events[0].content).toBe(replacement);
    expect(() => begin({mode: 'selection', target: path}).finish(JSON.stringify({edits: [{before: source, after: replacement}]})))
        .toThrow(/response exceeds/);
});

test.each(['\n', '\r\n'])('multiline SEARCH preserves CRLF from gateway to editor (%#)', newline => {
    const source = before.replace(/\n/g, '\r\n') + '\r\n// untouched\r\n';
    const expected = source.replace('1;', '2;');
    const reply = patch.replace('draft = 1', before).replace('draft = 2', after).replace(/\n/g, newline);
    const {begin, events} = task({files: [{path, content: source}]});
    const result = begin({mode: 'selection', target: path}).finish(reply);
    expect(events[0]).toMatchObject({type: 'FILE_EDIT', path, content: expected});
    expect(applyAiSearchReplaceBlocks(source, parseAiSearchReplaceBlocks(result.content))).toBe(expected);
});

test.each([
    secondPatch.slice(0, -3), secondPatch.replace(path, '/other.ts'), patch,
    'Explanation between patches.\n' + secondPatch, markdown, diff, edits, 'FDO_REVISIT: /other.ts',
    '<tool_call>write</tool_call>', '```patch\nFile: /view.ts\n<<<<<<< SEARCH\nanswer = draft\n```\n```patch\n=======\nnew\n>>>>>>> REPLACE\n```',
    '```patch\n<<<<<<< SEARCH\npartial\n```', 'File: /other.ts\n<<<<<<< SEARCH',
])('invalid or mixed patch groups fail atomically (%#)', suffix => {
    const {begin, events} = task();
    expect(() => begin({mode: 'selection', target: path}).finish(patch + '\n' + suffix)).toThrow();
    expect(events.map(e => e.type)).toEqual(['BLOCKED']);
});

test('separate fences use each file’s own newline convention in a batch', () => {
    const other = '/other.ts';
    const crlf = text => text.replace(/\n/g, '\r\n');
    const multiline = patch.replace('draft = 1', before).replace('draft = 2', after);
    const {begin, events} = task({files: [original, {path: other, content: crlf(before)}]});
    begin().finish(crlf(multiline) + '\n' + multiline.replace(path, other));
    expect(events).toMatchObject([
        {type: 'FILE_EDIT', ...replacement},
        {type: 'FILE_EDIT', path: other, content: crlf(after)},
        {type: 'COMPLETED'},
    ]);
});

test('one frozen workspace revision for all files, attempts and selection patches', () => {
    const files = [{...original}];
    const {begin, events, revision} = task({files});
    files[0].content = 'changed';
    const first = begin();
    const second = begin();
    expect(first.finish(edits)).toBeNull();
    const created = {path: '/new.ts', content: 'export const b = 2;'};
    second.finish(markdown + '\n\n### File: /new.ts\n```ts\n' + created.content + '\n```');
    expect(events[0]).toMatchObject({attempt: 2, revision, type: 'FILE_EDIT', ...replacement});
    expect(events[1]).toMatchObject({attempt: 2, revision, type: 'FILE_CREATE', ...created});
    expect(task({files}).revision).not.toEqual(revision);
    const selected = begin({mode: 'selection', target: path}).finish(anchored);
    expect(applyAiSearchReplaceBlocks(before, parseAiSearchReplaceBlocks(selected.content))).toBe(after);
    expect(files[0].content).toBe('changed');
});

test.each([
    '{"path":"/hidden.ts","\\u0070ath":"/view.ts","content":"other"}',
    JSON.stringify({developerDecisions: exportQuestions, ...replacement}),
    JSON.stringify({...replacement, developerDecisions: exportQuestions}),
    JSON.stringify({files: [{path: '/a/b', content: 'b'}, {path: '/a', content: 'a'}]}),
    edits.slice(0, -1), edits + decision, markdown + '\n' + decision,
    markdown + '\n### File: /other.ts\n```ts\npartial', markdown + '\n' + markdown,
    markdown + '\n' + markdown.replace('/view.ts', '/VIEW.ts'), markdown + '\nNow run this command',
    JSON.stringify({...replacement, edits: [exact]}),
    JSON.stringify({path, edits: [exact, {before: '1;', after: '2;'}]}),
    JSON.stringify({path, edits: [{start: 1, end: 2, after: 'x'}, {start: 2, end: 2, after: 'y'}]}),
    JSON.stringify({files: [replacement, {path: '/../bad.ts', content: 'x'}]}),
    JSON.stringify({path: '/missing.ts', edits: [exact]}), JSON.stringify({edits: [exact]}),
    diff.replace('b/view', 'b/index'), diff.replace('1;', '3;'), diff.replace('-1 ', '-1,2 '),
    diff + '\n@@ -1 +1 @@\n-const draft = 1;\n+other', diff + '\nrun', patch + '\n' + markdown,
])('malformed or ambiguous batches block atomically (%#)', reply => {
    const {begin, events} = task();
    const attempt = begin();
    expect(() => attempt.finish(reply)).toThrow();
    expect(attempt.finish(markdown)).toBeNull();
    expect(events.map(e => e.type)).toEqual(['BLOCKED']);
});

test('gaps, conflicts and incomplete CLI items cannot be finalized', () => {
    for (const index of [0, 2]) {
        const attempt = task().begin();
        attempt.accept('a', 0);
        expect(() => attempt.accept('b', index)).toThrow();
        expect(attempt.finish(markdown)).toBeNull();
    }
    const reader = createCodexAnswerReader();
    const item = {type: 'agent_message', id: 'a', text: 'partial'};
    reader.read(JSON.stringify({type: 'item.delta', item}));
    expect(reader.complete()).toBe(false);
    reader.read(JSON.stringify({type: 'item.completed', item}));
    reader.read(JSON.stringify({type: 'item.completed', item: {...item, text: 'conflict'}}));
    expect(reader.complete()).toBe(false);
});

test('review, plan and scope events grant no write or execution rights', () => {
    const {begin, events} = task();
    begin({mode: 'message'}).finish(markdown);
    begin({mode: 'plan'}).finish('{"files":[{"path":"/view.ts","contract":"UI"}]}');
    begin({mode: 'investigation'}).finish('{"status":"continue","actions":[{"tool":"tests"}]}');
    begin().finish(JSON.stringify({developerDecision: {...exportQuestions[0], repairPathsByOption: [[], ['/package.json'], []]}}));
    expect(events.map(e => e.type).filter(type => type !== 'COMPLETED')).toEqual([
        'MESSAGE', 'PLAN', 'DIAGNOSTIC', 'TOOL_REQUEST', 'SCOPE_EXPANSION', 'DECISION',
    ]);
});

test('the editor receives exact boundary whitespace and CRLF after multi-hunk conversion', () => {
    const source = '  a\r\nb\r\nc\r\nd\r\n';
    const turn = task({files: [{path, content: source}]}).begin();
    const reply = turn.finish('--- a/view.ts\n+++ b/view.ts\n@@ -1,2 +1,3 @@\n   a\n-b\n+B\n+more\n@@ -4 +5 @@\n-d\n+D\n');
    expect(parseAiWorkspacePlanResponse(reply.content).files[0].content).toBe('  a\r\nB\r\nmore\r\nc\r\nD\r\n');
});

test('compact repairs keep typed errors for the existing correction budget', () => {
    const {begin} = task({mode: 'file', target: path});
    expect(() => begin({compact: true}).finish('{"edits":[')).toThrow(expect.objectContaining({invalidJson: true}));
    expect(JSON.parse(begin({compact: true}).finish(anchored).content)).toEqual(replacement);
});

test.each(['```ts\nexport const a = 2;\n```\nAlso delete /view.ts',
    '{"path":"/view.ts","lines":["FDO_REVISIT:{}","draft"]}',
    '{"path":"/wrong.ts","lines":["export const a = 2;"]}'])('staged replies reject mixed or conflicting targets %#', reply => {
    const {begin, events} = task({mode: 'file', target: path});
    expect(() => begin({validateWorkspaceFile}).finish(reply)).toThrow();
    expect(events.map(e => e.type)).toEqual(['BLOCKED']);
});

test('locally unwraps only a complete edit after unambiguous progress', () => {
    const {begin, events} = task({mode: 'file', target: path});
    const reply = begin({compact: true}).finish('Inspecting the file.\n' + edits);
    expect(JSON.parse(reply.content)).toEqual(replacement);
    expect(events.map(e => e.type)).toEqual(['PROGRESS', 'FILE_EDIT', 'COMPLETED']);
    expect(() => begin({compact: true}).finish('Delete the manifest.\n' + edits)).toThrow();
    expect(() => begin({compact: true}).finish('Inspecting the file.\n' + edits.slice(0, -1))).toThrow();
    expect(() => begin({compact: true, singleRange: true}).finish(JSON.stringify(replacement))).toThrow();
});

test('numeric HTTP errors can close a turn without masking the provider failure', () => {
    const {begin, events} = task();
    const turn = begin();
    turn.block(429);
    expect(turn.finish(markdown)).toBeNull();
    expect(events).toMatchObject([{type: 'BLOCKED', reason: '429'}]);
});

test('a staged file accepts one explained source block and blocks additional actions', () => {
    const {begin, events} = task({mode: 'file', target: path});
    const fenced = '```ts\n' + after + '\n```';
    const result = begin({validateWorkspaceFile}).finish('The draft now uses two.\n' + fenced + '\nUpdated the requested file.');
    expect(JSON.parse(result.content)).toEqual(replacement);
    for (const suffix of [fenced, 'Run a command.', edits, '<tool_call>write</tool_call>']) {
        expect(() => begin({validateWorkspaceFile}).finish(fenced + '\n' + suffix)).toThrow();
    }
    expect(events.filter(event => event.type === 'FILE_EDIT')).toHaveLength(1);
});

test('malformed file data stays in the local retry context and out of events', () => {
    const {begin, events} = task({mode: 'file', target: path});
    const onFileReply = jest.fn();
    const invalid = '{"path":"/view.ts","lines":["private-draft"';
    expect(() => begin({validateWorkspaceFile, onFileReply}).finish(invalid)).toThrow();
    expect(onFileReply).toHaveBeenCalledWith(invalid);
    const compactDiagnostic = {};
    expect(() => begin({compact: true, compactDiagnostic}).finish('{"edits":[]}')).toThrow();
    expect(compactDiagnostic).toMatchObject({editCount: 0, knownFields: ['edits'], replyShape: 'object'});
    expect(events.map(event => event.type)).toEqual(['BLOCKED', 'BLOCKED']);
    expect(JSON.stringify(events)).not.toContain('private-draft');
});
