/** @jest-environment node */
import {rankStrategies,strategyHistory} from '../../src/utils/ai/gateway/repairRanking';
import {repairOptions} from '../../src/utils/ai/gateway/adaptiveRepair';
import {training,scenario,now,id,replay} from '../evaluation/repairRankingReplay';

const rank=(sources,overrides={})=>rankStrategies({...scenario(),sources,...overrides});
const baseline=reason=>({selected:'correct',reason});

test('the frozen paired replay includes wins, losses and a popular but incompatible method',()=>{
    const result=replay();
    expect(result).toEqual(replay(training().reverse()));
    expect(result).toMatchObject({fixture:1,baseline:'phase-5',ranking:1,heldOut:5,baselinePassed:3,selectedPassed:3});
    expect(result.tasks.at(-1)).toMatchObject({...baseline('incompatible'),selectedPassed:true});
    expect(result.tasks.filter(t=>t.selectedPassed && !t.baselinePassed)).toHaveLength(2);
    expect(result.tasks.filter(t=>!t.selectedPassed && t.baselinePassed)).toHaveLength(2);
});

test('a current comparative signal can change the default and disappears on withdrawal or expiry',()=>{
    const rows=training();
    expect(rank([])).toMatchObject(baseline('cold'));
    expect(rank(rows)).toMatchObject({reason:'verified',selected:'change',alternative:'correct',
        comparisons:[{tasks:6,families:6,successes:6,matched:6},{tasks:6,successes:0}]});
    expect(rank(rows.slice(0,3))).toMatchObject(baseline('uncertain'));
    expect(rank(rows,{now:now+7*86400000})).toMatchObject(baseline('cold'));
    expect(rank(rows,{reason:'disabled'})).toMatchObject({...baseline('disabled'),comparisons:[]});
    expect(rank(rows,{reason:'unavailable'})).toMatchObject(baseline('unavailable'));
    expect(JSON.stringify(rank(rows))).not.toContain(rows[0].lineage);
});

test('one lucky measurement, duplicated grants, one issue and one failure family cannot decide',()=>{
    const rows=training();
    expect(rank(rows.slice(0,1))).toMatchObject(baseline('sparse'));
    for (const key of ['task','lineage']) {
        expect(rank(rows.map(row=>({...row,[key]:rows[0][key]})))).toMatchObject(baseline('sparse'));
    }
    for (const row of rows) for (const step of row.record.steps) step.family=id('same');
    expect(rank(rows)).toMatchObject({...baseline('sparse'),comparisons:[{families:1},{families:1}]});
});

test('conflicting observations fall back even when the same strategy is retried many times',()=>{
    const rows=training();
    for (const row of rows.slice(0,3)) {
        const [a,b]=row.record.steps;
        a.result='verified';
        b.result='unresolved';
        row.record.steps.push(...Array(25).fill({...b,result:'verified'}));
    }
    expect(rank(rows)).toMatchObject({...baseline('uncertain'),comparisons:[{successes:3,tasks:6},{successes:3,tasks:6}]});
});

test('a new respondent uses common evidence, unknown stays unknown and mixed routes abstain',()=>{
    const {history}=scenario();
    const rows=training();
    const current=history.attempts[0];
    current.respondent=id('new provider');
    expect(rank(rows,{history})).toMatchObject({selected:'change',attribution:'observed',
        comparisons:[{matched:0},{matched:0}]});
    history.attempts.unshift({...current,respondent:id('different')});
    expect(rank(rows,{history})).toMatchObject(baseline('unstable'));
    current.respondent=null;
    expect(rank(rows,{history})).toMatchObject({attribution:'unknown',comparisons:[{matched:0},{matched:0}]});
    current.unstable=true;
    expect(rank(rows,{history})).toMatchObject(baseline('unstable'));
});

test('quality, cost, elapsed time, requests, recency and regressions affect scores without imputing prices',()=>{
    const score=rows=>rank(rows).comparisons.find(c=>c.action==='change').score;
    const high=score(training());
    for (const patch of [{cost:1},{elapsed:60000},{requests:5},{replayed:false},{result:'partial'},{result:'regression'}]) {
        const rows=training();
        rows.forEach(row=>Object.assign(row.record.steps[1],patch));
        expect(score(rows)).toBeLessThan(high);
    }
    expect(score(training('public',now-5*86400000))).toBeLessThan(high);
    const rows=training();
    rows[0].record.steps[1].cost=null;
    const unpriced=rank(rows,{forecast:{cost:null}});
    expect(unpriced).toMatchObject({estimate:null,comparisons:[{cost:null},{cost:0.03}]});
    rows[1].record.steps[0].cost=500;
    expect(rank(rows).comparisons[1].score).toBe(unpriced.comparisons[1].score);
});

test.each([{restricted:true},{restored:true},{denied:'checks'},{missing:true},{forecast:{limit:'time'}},
    {forecast:{limit:'request'}},{forecast:{limit:'estimated cost'}}])('the host vetoes %j before comparing',flags=>{
    const options=repairOptions({...scenario(),...flags});
    expect(options.alternatives).toEqual([]);
    expect(options.baseline.reason).toBeTruthy();
});

test('credit requires a measured adjacent candidate and a stable route, with no transport or peer contamination',()=>{
    const previous={family:id(1),behavior:{replayed:true},respondent:id('same')};
    const last={id:'b',method:'change',executed:[['test',true]],respondent:id('same'),cost:0.04};
    const capture=(patch={},spend={})=>strategyHistory({attempts:[previous,{...last,...patch}],total:2,best:{id:'b'}},
        {decisions:[{round:1,action:'change'},{round:2,action:'review',delta:{requests:1,elapsed:2,...spend}}]}).steps;
    expect(capture()).toMatchObject([{action:'change',result:'verified',cost:0.04}]);
    expect(capture({},{unpriced:1})[0].cost).toBeNull();
    for (const spend of [{requests:0},{transports:1},{diagnostics:1},{collaborators:1}]) expect(capture({},spend)).toEqual([]);
    for (const patch of [{id:'superseded'},{respondent:id('switch')},{unstable:true},{executed:null},{method:'initial'}])
        expect(capture(patch)).toEqual([]);
    expect(capture({id:'earlier',behavior:{lost:1}})[0].result).toBe('regression');
    expect(capture({id:'earlier',behavior:{lost:0},verdict:'improved'})[0].result).toBe('partial');
});

test('all six-issue outcome splits resist duplicate evidence, ordering and incompatible choices',()=>{
    // Vary the winner for each issue and collapse the six issues into 1–6 patterns.
    const counts={};
    for (let mask=0;mask<64;mask++) for (let n=1;n<=6;n++) {
        const rows=training();
        for (const [i,row] of rows.entries()) {
            const [left,right]=row.record.steps;
            left.family=right.family=id('f'+(i%n));
            if (mask & (1<<i)) [left.result,right.result]=[right.result,left.result];
        }
        const decision=rank(rows);
        counts[decision.reason]=(counts[decision.reason] || 0)+1;
        expect(rank(rows.slice().reverse())).toEqual(decision);
        expect(rank([...rows,...rows,...rows])).toEqual(decision);
        expect(rank(rows,scenario('change')).selected).toBe('correct');
        if (n<=3) expect(decision.selected).toBe('correct');
        if (decision.selected==='change')
            expect(decision.comparisons[0].lower).toBeGreaterThan(decision.comparisons[1].upper);
    }
    expect(counts).toEqual({sparse:128,uncertain:250,verified:3,baseline:3});
});

test('dispatch and experiment aliases form one vote even when a bridge is read last',()=>{
    const rows=training().map((row,i)=>({...row,dispatch:id('dispatch'+i)}));
    const bridge={...rows[0],dispatch:rows[1].dispatch};
    const sources=[rows[0],rows[1],bridge,rows[2]];
    for (const order of [sources,[...sources].reverse()]) {
        expect(rank(order)).toMatchObject({reason:'sparse',comparisons:[{tasks:2},{tasks:2}]});
    }
});

test('A.2 an aged measurement still joins trustworthy aliases at the seven-day boundary',()=>{
    const [a,b,control,expired] = training().map((row,i)=>({...row, dispatch:id('dispatch'+i)}));
    const cutoff = now - 7*86400000;
    const bridge = {...a, dispatch:b.dispatch, at:cutoff};
    const rows = [a,b,control,{...expired,at:cutoff},bridge];
    for (const at of [now-1, now, now+1]) {
        const result=rank(rows,{now:at});
        expect(result.comparisons.map(row=>row.tasks)).toEqual(at<now ? [3,3] : [2,2]);
    }
    expect(rank([bridge],{now})).toMatchObject(baseline('cold'));
    expect(rank([a,b,control,{...bridge,record:{version:0}}]).comparisons.map(row=>row.tasks)).toEqual([3,3]);
});
