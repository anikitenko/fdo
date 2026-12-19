/** @jest-environment node */
import {spawnSync} from 'node:child_process';
import {checkReply, liveTasks, prior, diagnostics} from './liveTasks';
import {liveResults} from './report';

const tasks = liveTasks();
const reply = (path, content) => JSON.stringify({path, content});

test('the live runner requires explicit opt-in, an explicit model and a local session', () => {
    for (const [consent, model, ci] of [['0', 'example', ''], ['1', '', ''], ['1', 'example', '1']]) {
        const result = spawnSync(process.execPath, ['scripts/benchmark-codex-memory.cjs'], {
            encoding: 'utf8', env: {FDO_E2E_LIVE_AI: consent, FDO_E2E_LIVE_AI_MODEL: model, CI: ci},
        });
        expect(result.status).toBe(1);
        expect(result.stderr).toContain('outside CI');
    }
});

test('the live cases have current findings, reject the original and check edits beyond diagnostics', () => {
    const [recurrence, shifted, conflict, sdk] = tasks;
    const fixed = prior().changes[0];
    expect(diagnostics(recurrence)).toHaveLength(17);
    expect(diagnostics(sdk)).toHaveLength(3);
    const view = content => reply(fixed.path, content);
    expect(checkReply(recurrence, view(recurrence.files.find(f => f.path === fixed.path).content))).toBe('diagnostics');
    expect(checkReply(recurrence, view(fixed.content))).toBe('passed');
    expect(checkReply(recurrence, view(fixed.content.replace('clearTimeout(170);', '')))).toBe('behavior');
    expect(checkReply(recurrence, reply('/other.ts', fixed.content))).not.toBe('passed');
    const hint = label => view("export const copyHint = '" + label + "';\n" + fixed.content);
    expect(checkReply(shifted, hint('Ctrl+C / Cmd+C'))).toBe('passed');
    expect(checkReply(shifted, hint('Copy'))).toBe('label');
    expect(checkReply(conflict, hint('Ctrl+C / Cmd+C'))).toBe('label');
    expect(checkReply(conflict, hint('Copy'))).toBe('passed');
    const render = 'import { DOM } from "@anikitenko/fdo-sdk";\n' + sdk.files.find(f => f.path === sdk.target).content
        .replace('renderDashboard(cardClass)', 'renderDashboard()').replace('renderJsonWorkspace(resultClass)', 'renderJsonWorkspace()');
    expect(checkReply(sdk, reply(sdk.target, render))).toBe('passed');
    expect(checkReply(sdk, reply(sdk.target, render.replace('renderLibrary()', '""')))).not.toBe('passed');
}, 30000);

test('a missing round, a tie or an excluded pair cannot establish a live gain', () => {
    const pass = {first: true, success: true, calls: 1, retrieved: 'none', corrections: 0, repeatMistakes: 0};
    const fail = {...pass, first: false, success: false};
    const rows = Array.from({length: 5}, (_, index) => tasks.map(({id, expected}, i) =>
        ({round: index + 1, id, expected, on: {...pass, retrieved: expected}, off: i ? pass : fail}))).flat();
    expect(liveResults(rows.slice(1), tasks, 5)).toMatchObject({complete: false, eventualDeltaPP: null, meetsQualityThreshold: false});
    expect(liveResults(rows, tasks, 5)).toMatchObject({complete: true, eventualDeltaPP: {mean: 25, min: 25, max: 25},
        meetsQualityThreshold: true});
    rows[0].off = pass;
    expect(liveResults(rows, tasks, 5)).toMatchObject({eventualDeltaPP: {mean: 20, min: 0, max: 25}, meetsQualityThreshold: false});
    rows[0].off = {...pass, cancelled: true};
    expect(liveResults(rows, tasks, 5)).toMatchObject({complete: false, excluded: 1, meetsQualityThreshold: false});
});
