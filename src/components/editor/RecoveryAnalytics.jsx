import React from 'react';
import {FdoDisclosure} from '../common/FdoDisclosure';
import {FdoButton} from '../common/FdoControls';
import {FdoMetric} from '../common/FdoMetric';
import {FdoEmptyState} from '../common/FdoSections';
import * as s from './KnowledgeWorkspace.module.css';

const labels=new Map([['correct','Focused correction'],['change','Change approach'],
    ['decompose','Separate failing cases'],['restore','Return to saved draft']]);

// This is descriptive local history. A strategy chosen on round r can only
// earn an outcome from the checks on round r+1, never from its own input.
export function measuredRecoveries(attempts,read) {
    if (!read || !attempts?.length) return [];
    const seen=new Set();
    const rows=[];
    for (const {id,number,startedAt,report,status} of read(attempts)) {
        if (seen.has(id) || status!=='completed' || !['ready','blocked','paused'].includes(report?.phase) ||
            !Array.isArray(report.decisions) || !Number.isSafeInteger(startedAt) || startedAt<=0) continue;
        seen.add(id);
        const measured=new Map(report.decisions.filter(d=>d.observation?.total>0).map(d=>[d.round,d]));
        const steps=[];
        for (const decision of report.decisions) {
            if (!labels.has(decision.action)) continue;
            const next=measured.get(decision.round+1);
            if (!next || next.observation.total!==decision.observation?.total) continue;
            steps.push({action:decision.action,regressed:next.broken>0,
                passed:next.action==='review' && report.phase==='ready'});
        }
        if (!steps.length) continue;
        rows.push({id,number,startedAt,steps,passed:steps.some(step=>step.passed),
            requests:report.balance?.requests,regressed:steps.some(step=>step.regressed)});
    }
    return rows.sort((a,b)=>b.startedAt-a.startedAt);
}

export function RecoveryAnalytics({view,read,go}) {
    let rows;
    try {rows=measuredRecoveries(view?.attempts,read);}
    catch {return <small>Local recovery records unavailable.</small>;}
    if (!rows.length) return <FdoEmptyState variant="block" title="No measured retries yet"
        description="A completed repair needs comparable tests before and after a retry. Missing results count as unavailable."/>;
    const count=rows.length;
    const passed=rows.filter(r=>r.passed).length;
    const known=rows.every(r=>Number.isSafeInteger(r.requests) && r.requests>=0);
    const requests=known ? rows.reduce((sum,r)=>sum+r.requests,0) : 'Unavailable';
    const date=r=>new Date(r.startedAt).toLocaleDateString();
    const steps=rows.flatMap(r=>r.steps);
    const first=date(rows.at(-1)),last=date(rows[0]);
    const range=first===last ? first : first+' – '+last;
    const sample=count===1 ? '1 repair' : count+' repairs';
    return <section className={s.outcomes} aria-label="Recovery outcomes">
        <div className={s.row}><strong>Recovery outcomes</strong><small>{range}</small></div>
        <div className={s.recoveryMetrics}>
            <FdoMetric tone="knowledge" label="Reached review" value={Math.round(100*passed/count)+'%'} detail={passed+' of '+sample}/>
            <FdoMetric label="Provider requests" value={requests} detail="Including initial requests and retries"/>
            <FdoMetric label="Regressions" value={rows.filter(r=>r.regressed).length} detail={'Of '+sample}/>
        </div>
        <small>Only completed linked attempts with a measured retry count. Reaching review means passing validation before Apply. Savings unavailable without a measured baseline.</small>
        <FdoDisclosure variant="compact" summary="Strategy outcomes and definitions">
            <p>Each step counts once against its next comparable result. A regression means a previously passing baseline test failed. A repair counts once even if several steps regressed.</p>
            {[...labels].map(([action,name])=>{
                const group=steps.filter(step=>step.action===action);
                return group.length ? <div key={action} className={s.row}>
                    <strong>{name}</strong><span>{group.filter(x=>x.passed).length} of {group.length} reached review · {group.filter(x=>x.regressed).length} regressed</span>
                </div> : null;
            })}
            <small>Stopped, cancelled and missing checkpoints are excluded. These counts describe retained work on this device. They grant no permission to reuse lessons.</small>
        </FdoDisclosure>
        <FdoDisclosure variant="compact" summary={'Recovery evidence · '+count}>
            {rows.map(row=>{
                const lesson=view.lessons?.find(l=>l.attempt===row.id);
                return <section key={row.id} className={s.recoveryRecord}>
                    <strong>Issue #{row.number} · {date(row)} · {row.passed ? 'Checks passed' : 'Needs attention'}</strong>
                    <span>{row.steps.map(step=>labels.get(step.action)).join(' → ')}</span>
                    <small>{row.requests==null ? 'Requests unavailable' : row.requests+(row.requests===1?' request':' requests')}{row.regressed && ' · Regression observed'}</small>
                    {lesson ? <FdoButton onClick={()=>go('inbox',lesson.entryId)}>
                        {lesson.engineering ? 'Inspect or withdraw lesson' : 'Inspect this repair'}
                    </FdoButton> : <small>No retained lesson for this attempt.</small>}
                </section>;
            })}
        </FdoDisclosure>
    </section>;
}
