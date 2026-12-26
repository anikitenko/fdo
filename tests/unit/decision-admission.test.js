/** @jest-environment node */
import {runWithDeveloperDecisions} from '../../src/utils/ai/generation/codingDecision';
import {development, heldOut} from './fixtures/decisionCases';

const repairOrder = {paths: ['/view.ts'], availablePaths: ['/sync.ts']};
const reply = items => ({success: true, content: JSON.stringify({developerDecisions: items})});
const done = {success: true, content: 'resolved'};

for (const [split, cases] of Object.entries({development, heldOut})) {
    for (const [label, rows] of Object.entries(cases)) {
        test.each(rows)(split + ' ' + label + ' %s', async (question, options = [], repairPathsByOption) => {
            const item = {question, options, repairPathsByOption};
            const run = jest.fn().mockResolvedValueOnce(reply([item]))
                .mockImplementation(async (_, schema) => schema ? reply([]) : done);
            const ask = jest.fn(async () => ['Leave unchanged']);
            const result = await runWithDeveloperDecisions({prompt: 'Repair the view', answers: [], repairOrder, run, ask});
            expect(ask).toHaveBeenCalledTimes(label === 'ask' ? 1 : 0);
            expect(result).toEqual(done);
            expect(run).toHaveBeenCalledTimes(label === 'ask' ? 2 : 3);
        });
    }
}

const shortcut = {question: 'Which keyboard shortcut?', options: ['Enter', 'Escape']};
const internal = {question: 'Which method should handle the button?', options: []};

test.each([
    {files: [{path: '/view.ts', content: 'import {save as storeDraft} from "./sync"; const writeDraft = storeDraft;'}]},
    {sdkEvidence: {blocks: [{name: 'storeDraft'}, {name: 'writeDraft'}]}},
])('a product heading cannot delegate a choice of two known symbols %#', async evidence => {
    const item = {question: 'Which button behavior should users see?', options: ['storeDraft', 'writeDraft']};
    const run = jest.fn().mockResolvedValueOnce(reply([item])).mockResolvedValueOnce(reply([])).mockResolvedValueOnce(done);
    const ask = jest.fn();
    expect(await runWithDeveloperDecisions({prompt: 'Repair', answers: [], run, ask, evidence})).toEqual(done);
    expect(ask).not.toHaveBeenCalled();
    expect(run).toHaveBeenCalledTimes(3);
    expect(run.mock.calls[2]).toEqual(run.mock.calls[0]);
});

test('host scope changes the same decision without granting any path', async () => {
    const item = {question: 'May I edit /sync.ts to show the notification?', options: ['Yes', 'No']};
    for (const approved of [false, true]) {
        const ask = jest.fn(async () => ['No']);
        const paths = approved ? ['/sync.ts'] : ['/view.ts'];
        const run = jest.fn().mockResolvedValueOnce(reply([item])).mockImplementation(async (_, schema) => schema ? reply([]) : done);
        await runWithDeveloperDecisions({prompt: 'Repair', answers: [], run, ask,
            repairOrder: {paths, availablePaths: approved ? [] : ['/sync.ts']}});
        expect(ask).toHaveBeenCalledTimes(approved ? 0 : 1);
        expect(paths).toHaveLength(1);
    }
});

test('an answered paraphrase and a delegated choice cannot displace a fresh question', async () => {
    const answers = [{question: 'What hotkey?', answer: 'Ctrl+K'}];
    const fresh = {question: 'Which label should we show?', options: ['Enable', 'Start']};
    const ask = jest.fn(async () => ['Start']);
    const run = jest.fn().mockResolvedValueOnce(reply([shortcut, internal, fresh])).mockResolvedValueOnce(done);
    await runWithDeveloperDecisions({prompt: 'Repair', answers, run, ask});
    expect(ask.mock.calls).toEqual([[[fresh]]]);
    expect(run).toHaveBeenCalledTimes(2);
    expect(run.mock.calls[1][0]).toContain('Ctrl+K');
    expect(run.mock.calls[1][0]).toContain('Start');
});

test('one correction can keep a legitimate question without accepting a disguised scope change', async () => {
    const mapped = {...shortcut, repairPathsByOption: [['/sync.ts'], []]};
    const run = jest.fn().mockResolvedValueOnce(reply([internal])).mockResolvedValueOnce(reply([mapped, shortcut])).mockResolvedValueOnce(done);
    const ask = jest.fn(async () => ['Enter']);
    expect(await runWithDeveloperDecisions({prompt: 'Repair', answers: [], repairOrder, run, ask})).toEqual(done);
    expect(ask.mock.calls).toEqual([[[{...shortcut, availablePaths: repairOrder.availablePaths}]]]);
    expect(run).toHaveBeenCalledTimes(3);
});

test.each(['Do not include /sync.ts', 'Update the label', 'Include /other.ts'])(
    'a contradictory scope mapping cannot grant a file via %s', async option => {
        const item = {question: 'Which label should the button display?', options: [option, 'Keep'], repairPathsByOption: [['/sync.ts'], []]};
        const run = jest.fn().mockResolvedValueOnce(reply([item])).mockResolvedValueOnce(reply([])).mockResolvedValueOnce(done);
        const ask = jest.fn(async () => [option]);
        expect(await runWithDeveloperDecisions({prompt: 'Repair', answers: [], repairOrder, run, ask})).toEqual(done);
        expect(ask).not.toHaveBeenCalled();
    });

// Adversarial follow-ups, outside both frozen corpus splits.
test.each([
    [false, 'Which method should I use to show the warning?'],
    [false, 'Which SDK function handles clipboard access?'],
    [false, 'Should I use a helper for the user-visible label?'],
    [false, 'Which API should display the message?'],
    [true, 'If the SDK method fails, should users see a warning?'],
    [true, 'Should the app request clipboard access to paste the code?'],
    [true, 'May I edit /helper.ts to add offline support?'],
])('admission %s depends on the subject of the request in %s', async (allowed, question) => {
    const run = jest.fn().mockResolvedValueOnce(reply([{question, options: []}]))
        .mockImplementation(async (_, schema) => schema ? reply([]) : done);
    const ask = jest.fn(async () => ['No']);
    const result = await runWithDeveloperDecisions({prompt: 'Repair', answers: [], repairOrder, run, ask});
    expect(result).toEqual(done);
    expect(ask).toHaveBeenCalledTimes(allowed ? 1 : 0);
});

test('a yes to an approved file cannot be mapped to a different eligible file', async () => {
    const item = {question: 'May I edit /view.ts?', options: ['Yes', 'No'], repairPathsByOption: [['/sync.ts'], []]};
    const run = jest.fn().mockResolvedValueOnce(reply([item])).mockResolvedValueOnce(reply([])).mockResolvedValueOnce(done);
    const ask = jest.fn(async () => ['Yes']);
    expect(await runWithDeveloperDecisions({prompt: 'Repair', answers: [], repairOrder, run, ask})).toEqual(done);
    expect(ask).not.toHaveBeenCalled();
});
