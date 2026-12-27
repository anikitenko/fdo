// Offline policy fixture. The held-out implementations are fixed, paired
// counterfactuals. Neither the implementations nor their checks enter ranking.
import {createHash} from 'node:crypto';
import {repairOptions} from '../../src/utils/ai/gateway/adaptiveRepair.js';
import {rankStrategies,strategyHistory} from '../../src/utils/ai/gateway/repairRanking.js';

export const now=Date.UTC(2026,11,22);
export const id=value=>createHash('sha256').update(String(value)).digest('hex');

export function training(band='public',at=now-3600000) {
    return Array.from({length:6},(_,i)=>{
        const failure={behavior:{independentOnly:band==='independent',lost:0,replayed:band==='public'},
            family:id('family'+i),respondent:id('route')};
        const attempts=[failure,{...failure,id:'retry',method:'correct',executed:[['a',false]],cost:0.03},
            {id:'done',method:'change',respondent:id('route'),executed:[['a',true]],cost:0.01}];
        const decisions=[{round:1,action:'correct'},
            {round:2,action:'change',delta:{requests:2,elapsed:3000}},
            {round:3,action:'review',delta:{requests:1,elapsed:1100}}];
        const record=strategyHistory({attempts,total:3,best:{id:'done'}},{decisions});
        return {task:id('issue'+i),lineage:id('proof'+i),at,record};
    });
}

export function scenario(method='initial') {
    const current={method,verdict:'improved',family:id('held-out'),executed:[['example',false]],
        behavior:{lost:0},respondent:id('route')};
    const history={attempts:[current]};
    const forecast={cost:0.03,requests:1};
    const focus={symbol:'evaluate',examples:[{expected:'sample'}]};
    return {history,forecast,now,...repairOptions({history,forecast,focus})};
}

const cases=[
    {task:'trim and fold',checks:[[' Hi ','hi'],[' OK','ok']],
        correct:s=>s.trim(),change:s=>s.trim().toLowerCase()},
    {task:'unique labels',checks:[[['a','b','a'],'a,b'],[[],'']],
        correct:items=>items.join(','),change:items=>[...new Set(items)].join(',')},
    {task:'preserve zero',checks:[[0,'0'],[null,'']],
        correct:value=>String(value ?? ''),change:value=>String(value || '')},
    {task:'empty input',checks:[['',0],[' A ',1]],
        correct:s=>s.trim().length,change:s=>s.split(' ').length},
    {task:'already changed approach',method:'change',checks:[[0,0],[-4,4]],
        correct:Math.abs,change:n=>-Math.abs(n)},
];

export function replay(sources=training()) {
    const tasks=cases.map(({task,method,checks,...edits})=>{
        const input=scenario(method);
        const decision=rankStrategies({...input,sources});
        const passes=action=>checks.every(([value,expected])=>edits[action](value)===expected);
        return {task,baseline:input.baseline.action,selected:decision.selected,reason:decision.reason,
            baselinePassed:passes(input.baseline.action),selectedPassed:passes(decision.selected)};
    });
    return {fixture:1,baseline:'phase-5',ranking:1,now,trainingIssues:sources.length,heldOut:tasks.length,
        baselinePassed:tasks.filter(t=>t.baselinePassed).length,selectedPassed:tasks.filter(t=>t.selectedPassed).length,tasks};
}

if (process.argv[1]?.endsWith('repairRankingReplay.js')) console.log(JSON.stringify(replay(),null,2));
