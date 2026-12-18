/** @jest-environment node */
import {pairedResults, liveResults} from './report';
import {accepts, heldOut} from './cases';

test('regressions, missing usage and cancellations survive aggregation without counting cancellations as wins', () => {
    const pass = {success: true, first: true, cancelled: false, retrieved: 'none', tokens: 12, costUSD: 0.1,
        calls: 1, repeatMistakes: 0, corrections: 0, latencyMs: 30};
    const failed = {...pass, success: false, first: false, tokens: null};
    const report = pairedResults([
        {expected: 'none', off: pass, on: {...failed, retrieved: 'repair'}},
        {expected: 'repair', off: failed, on: {...pass, retrieved: 'repair'}},
        {expected: 'none', off: {...failed, cancelled: true}, on: pass},
    ]);
    expect(report).toMatchObject({pairs: 3, excluded: 1, gains: {count: 1, total: 2}, regressions: {count: 1, total: 2},
        precision: {count: 1, total: 2}, abstention: {count: 1, total: 2},
        on: {first: {count: 1, total: 2}, tokens: {missing: 1, perSuccess: null}},
        off: {cancelled: 1, latencyMs: {perSuccess: 90, p50: 30, p95: 30}}});
    expect(report.off.costUSD.perSuccess).toBeCloseTo(0.3);
    expect(pairedResults([]).on.tokens.perSuccess).toBeNull();
    expect(pairedResults([]).on.latencyMs.p95).toBeNull();
});

test('a clean diagnostic list cannot reward deleting the held-out functionality', () => {
    for (const task of heldOut().filter(task => !task.readOnly)) {
        const files = task.files.map(f => f.path === task.target ? {...f, content: 'export const view = 1;'} : f);
        expect(accepts(task, files)).toBe(false);
    }
});

test('phase 16 requires fewer repeat mistakes and wasted corrections even with a gain in every round', () => {
    const tasks = [{phase16:true,id:'sample'}];
    const arm = (success, repeatMistakes) => ({
        first:success, success, repeatMistakes, corrections:Number(!success), attempts:[{included:[]}],
        calls:success ? 1 : 2, latencyMs:10, cancelled:false, retrieved:'none',
    });
    const rows = Array.from({length:5},(_,i)=>({
        round:i+1,id:'sample',expected:'none',off:arm(false,0),on:arm(true,0),
    }));
    expect(liveResults(rows,tasks,5).meetsQualityThreshold).toBe(false);
    rows[0].off.repeatMistakes=1;
    expect(liveResults(rows,tasks,5)).toMatchObject({meetsQualityThreshold:true,safetyReviewRequired:true});
    for(const row of rows) row.off.corrections=0;
    expect(liveResults(rows,tasks,5).meetsQualityThreshold).toBe(false);
    rows[2].off.cancelled=true;
    expect(liveResults(rows,tasks,5).complete).toBe(false);
});
