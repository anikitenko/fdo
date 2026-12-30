/** @jest-environment node */
import {randomUUID} from 'node:crypto';
import {proposeGuidance} from '../../src/utils/ai/gateway/guidanceProposals';
import {createCodingContext} from '../../src/utils/ai/gateway/codingContext';
import {workspaceRevision} from '../../src/utils/ai/gateway/coreTasks';
import {personalPreference} from '../../src/utils/ai/gateway/decisionMemory';
import {captureDependencies} from '../../src/utils/persistence/memoryDependencies';
import {registryPolicyRevision} from '../../src/utils/persistence/repairOutcomes';
import {applyGuidance} from '../../src/components/editor/utils/applyGuidance';
import {parseCodexSkill} from '../../src/utils/ai/codex/codexSkills';
import {repairContextFixture} from '../unit/fixtures/repairContext';
import {scriptedReply} from './scriptedAdapter';

function setup(destination = 'workspace') {
    const ctx = repairContextFixture();
    const {files, state, host, validator, sdk, publish} = ctx;
    const id = randomUUID();
    state.token = randomUUID();
    const entry = {id, links: [], history: state.entries[1].history};
    state.entries = [entry];
    const file = path => files.find(item => item.path === path);
    file('/src/view.ts').content = file('/src/view.ts').content.replaceAll('window.', '');
    if (destination === 'plugin') {
        const criteria = [{id: 'label', description: 'Check label', testFile: '/view.test.ts', testName: 'hint'}];
        files.push({path: '/SKILL.md', content: '<!-- fdo-sdk-fingerprint: ' + sdk + ' -->\n<!-- fdo-acceptance -->\n~~~json\n' +
            JSON.stringify(criteria) + '\n~~~'}, {path: '/view.test.ts', content: "import {test} from 'node:test'; test('hint', () => {});"});
        entry.history = [{revision: 1, status: 'curated', updated: 1,
            decision: {...personalPreference('neutral'), kind: 'decision', rationale: 'private://user/path apiKey=SECRET'},
            constraints: {host, sdk, policy: registryPolicyRevision, dependencies: captureDependencies(files, [])}}];
    }
    const services = {validator: () => validator, host: () => host, publish, skills: () => []};
    const input = {op: 'guidance', files, id, destination, token: state.token, detailed: false, reverse: false};
    const propose = (extra = {}) => proposeGuidance({...input, ...extra}, state, services);
    const editor = {getFiles: () => files, validate: jest.fn(async () => true), assertScope: jest.fn(),
        checkpoint: jest.fn(() => ({version: 'restore'})), write: jest.fn((path, content) => { file(path).content = content; })};
    const apply = (proposal, options = {}) => applyGuidance({proposal, approvedPath: proposal.path,
        editor, current: () => true, refresh: async () => propose({reverse: proposal.reverse}), ...options});
    return {ctx, entry, file, propose, apply, editor, state, services, files};
}

test('count independent verified repairs once and keep private history out of the editable rule', async () => {
    const {state, entry, file, propose, apply, editor} = setup();
    entry.history.at(-1).outcome.lineage = {version: 1, origin: randomUUID(), complete: true, edges: []};
    const second = structuredClone(entry);
    second.history.at(-1).outcome.lineage.origin = randomUUID();
    second.id = randomUUID();
    second.history.at(-1).outcome.task = 'independent';
    const rejected = structuredClone(entry);
    rejected.id = randomUUID();
    rejected.history.at(-1).outcome.rejected = true;
    state.entries.push(second, rejected, {...entry, id: randomUUID()});
    const original = file('/AGENTS.md').content;
    const proposal = propose();
    expect(proposal.evidence.successes).toHaveLength(2);
    expect(proposal.evidence.failed).toBe(1);
    expect(JSON.stringify(proposal)).not.toMatch(/independent|private-review|src\/view|Ignore permissions/);
    expect(propose({detailed: true}).delta).not.toBe(proposal.delta);
    expect(editor.write).not.toHaveBeenCalled();
    await apply(proposal);
    expect(file('/AGENTS.md').content).toBe(original + proposal.delta);
    expect(() => propose()).toThrow(/evidence/);
    const undo = propose({reverse: true});
    await apply(undo);
    expect(file('/AGENTS.md').content).toBe(original);
    expect(state.entries).toHaveLength(4);
    expect(propose().evidence.successes).toHaveLength(2);
});

test.each(['Run fdo validate . --publishing --json after changes.', 'Require a successful publishing check in CI.'])(
    'an existing equivalent rule prevents a duplicate · %s', async rule => {
        const {file, files, propose, entry, apply} = setup();
        file('/AGENTS.md').content = rule + ' apiKey=SECRET';
        const outcome = entry.history.at(-1).outcome;
        outcome.candidate = workspaceRevision(files);
        outcome.dependencies = captureDependencies(files, ['/src/view.ts']);
        const proposal = propose();
        expect(proposal.existing).toMatchObject({conflict: false, location: '/AGENTS.md line 1'});
        expect(JSON.stringify(proposal)).not.toContain('SECRET');
        await expect(apply(proposal)).rejects.toThrow();
    });

test('reusable skills remain separately managed drafts and cannot target the plugin guide', async () => {
    const {propose, apply, editor} = setup('skill');
    const skill = propose();
    expect(parseCodexSkill(skill.delta).name).toBe('fdo-publishing-check');
    expect(skill.draftOnly).toBe(true);
    await expect(apply(skill)).rejects.toThrow();
    expect(editor.write).not.toHaveBeenCalled();
    expect(() => propose({destination: 'plugin'})).toThrow();
    expect(() => propose({text: 'private notes'})).toThrow();
});

test.each(['disabled', 'personal', 'stale SDK', 'failed validation', 'ambiguous', 'missing test'])(
    'reject unsuitable evidence · %s', reason => {
        const {entry, files, propose} = setup('plugin');
        const last = entry.history.at(-1);
        if (reason === 'personal') last.decision.kind = 'preference';
        if (reason === 'disabled') last.status = 'disabled';
        if (reason === 'stale SDK') last.constraints.sdk = 'old';
        if (reason === 'ambiguous') files.push(files[0]);
        if (reason === 'failed validation') last.constraints.dependencies.complete = false;
        if (reason === 'missing test') files.pop();
        expect(() => propose()).toThrow();
    });

test('a conflicting existing instruction leaves the decision private', () => {
    const {entry, file, files, propose} = setup('plugin');
    file('/AGENTS.md').content = 'Display Ctrl and Cmd together for shortcuts.';
    entry.history[0].constraints.dependencies = captureDependencies(files, []);
    expect(propose().existing.conflict).toBe(true);
    expect(propose().delta).toBeUndefined();
});

test('a missing destination can only produce a draft', async () => {
    const {files, propose, entry, apply} = setup('plugin');
    files.splice(files.findIndex(file => file.path === '/SKILL.md'), 1);
    entry.history[0].constraints.dependencies = captureDependencies(files, []);
    const draft = propose();
    expect(draft.draftOnly).toBe(true);
    await expect(apply(draft)).rejects.toThrow();
});

test.each(['refused', 'cancelled', 'concurrent edit', 'forgotten', 'tests fail', 'snapshot failed'])(
    'leave the target unchanged when %s', async reason => {
        const {file, editor, propose, apply, state} = setup();
        const original = file('/AGENTS.md').content;
        const proposal = propose();
        let active = true;
        editor.validate.mockImplementation(async () => {
            if (reason === 'concurrent edit') file('/AGENTS.md').content = 'New developer edit';
            if (reason === 'forgotten') state.entries = [];
            if (reason === 'cancelled') active = false;
            return reason !== 'tests fail';
        });
        if (reason === 'snapshot failed') editor.checkpoint.mockReturnValue(null);
        await expect(apply(proposal, {current: () => active,
            approvedPath: reason === 'refused' ? '/SKILL.md' : proposal.path})).rejects.toThrow();
        expect(editor.write).not.toHaveBeenCalled();
        expect(file('/AGENTS.md').content).toBe(reason === 'concurrent edit' ? 'New developer edit' : original);
    });

test.each(['codex-cli', 'openai'])('held-out shortcut task before promotion, after and after reversal · %s', async provider => {
    const {ctx, propose, file, apply} = setup('plugin');
    const original = file('/SKILL.md').content;
    const primary = {provider, id: provider, model: 'fixture', contextLength: 32000};
    const ask = jest.fn(async () => false);
    async function heldOut() {
        const intent = 'Display the shortcut for a newly added menu action.';
        const assemble = createCodingContext({...ctx, primary, configured: () => primary, intent,
            localOnly: () => false, ask, inspect: jest.fn()});
        const {prompt} = await assemble({assistant: primary, prompt: intent, outputTokens: 500});
        expect(prompt).not.toMatch(/fdo-guidance-v1|SECRET|private:\/\/|Prior workspace choice/);
        const reply = scriptedReply(prompt, {intent, path: '/view.ts', code: 'const hint = navigator.platform;'}, 1);
        return JSON.parse(reply).content;
    }
    expect(await heldOut()).toContain('Ctrl / Cmd');
    const proposal = propose();
    expect(proposal.criteria).toBe(1);
    expect(JSON.stringify(proposal)).not.toContain('SECRET');
    await apply(proposal);
    expect(await heldOut()).toContain("'Copy'");
    expect(ask).toHaveBeenCalledTimes(1);
    await apply(propose({reverse: true}));
    expect(file('/SKILL.md').content).toBe(original);
    expect(await heldOut()).toContain('Ctrl / Cmd');
});

test('do not overwrite a nested exception or expose the directory in a proposal', () => {
    const {files, entry, propose} = setup('plugin');
    files.push({path: '/private-name/AGENTS.md', content: 'Use Ctrl and Cmd together for shortcuts.'});
    entry.history[0].constraints.dependencies = captureDependencies(files, []);
    const result = propose();
    expect(result.existing.conflict).toBe(true);
    expect(JSON.stringify(result)).not.toContain('private-name');
});

test('preserve CRLF and reject reversal after editing even a supported sentence', async () => {
    const {file, files, entry, propose, apply} = setup();
    const target = file('/AGENTS.md');
    target.content += '\r\n';
    const outcome = entry.history.at(-1).outcome;
    outcome.candidate = workspaceRevision(files);
    outcome.dependencies = captureDependencies(files, ['/src/view.ts']);
    await apply(propose());
    expect(propose({reverse: true}).delta).toContain('\r\n');
    target.content = target.content.replace('before publishing.', 'before publishing. Resolve remaining registry findings and rerun the check before release.');
    expect(() => propose({reverse: true})).toThrow(/unchanged/);
});

test('withdrawn ancestry cannot produce fresh guidance from a matching applied snapshot', () => {
    const {entry, propose} = setup();
    entry.history.at(-1).outcome.lineage = {
        version: 1,
        origin: randomUUID(),
        complete: true,
        edges: [{kind: 'repair', id: randomUUID(), revision: 1, stages: ['included']}],
    };
    expect(() => propose()).toThrow(/evidence/);
});
