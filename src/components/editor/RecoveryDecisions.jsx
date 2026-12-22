import React from 'react';
import {FdoDisclosure} from '../common/FdoDisclosure';
import {FdoMetric} from '../common/FdoMetric';
import * as styles from './RecoveryDecisions.module.css';

const actions = {
    review:'Ready for review', correct:'Focused correction', restore:'Return to saved draft',
    change:'Change approach', decompose:'Separate failing cases', diagnose:'Request diagnosis',
    pause:'Pause recovery', stop:'Stop recovery',
};
const causes = {
    'new-stage':'The repair reached a different check.', first:'The first proposal exposed a specific failure.',
    progress:'The draft fixed checks without breaking a protected pass.',
    regression:'A passing check broke. The next correction starts from a stronger draft.',
    patch:'The same implementation has already failed.', cycle:'The same checks still fail.',
    stalled:'The changes did not improve the saved result.', separable:'The failing behavior can be isolated from passing cases.',
    uncertain:'The evidence does not support another edit.', passed:'All required checks passed.',
    scope:'The proposed change needs a new approval.', budget:'The next step would exceed the available budget.',
    checks:'Automatic recovery is unavailable for this review.', unavailable:'Required checks are unavailable.',
    rejected:'Recovery stopped before the new draft could be tested.', context:'Required context does not fit.',
    permission:'Authorization is required.',
};
const kinds = {initial:'Proposal',continuation:'Developer answer',correction:'Correction',transport:'Transport retry',collaborator:'Collaborator',diagnosis:'Diagnosis'};
const time = ms=>Math.ceil(ms/1000).toLocaleString()+' s';
const usd = cost=>cost==null ? 'Price unknown' : '$'+cost.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:6});
const count = value=>value.toLocaleString();

const outcomes = {
    pending:'Waiting for a read-only assessment.',
    interrupted:'Diagnosis was interrupted. Inspect the saved checks before retrying.',
    proposed:'A hypothesis guided the next correction. Only local verification can establish success.',
    disagreement:'The assistants disagreed. Clarify the expected behavior in Request changes before another attempt.',
    uncertain:'Evidence was inconclusive. Provide a distinguishing example in Request changes.',
    invalid:'The diagnosis did not match the evidence. Review the failing checks.',
    unavailable:'Diagnosis was unavailable. Review the saved draft and assistant settings.',
    changed:'The destination changed. Review the assistant before starting a fresh repair.',
    budget:'The remaining allowance could not cover diagnosis and a complete correction.',
};

export function RepairDiagnosis({report}) {
    const diagnosis=report.diagnosis;
    if (!diagnosis) return null;
    return <FdoDisclosure variant="compact" summary="Targeted diagnosis" resetKey={report.transition}
        defaultOpen={report.reason==='diagnosis'}>
        <div className={styles.content}>
            <strong>Attempt {diagnosis.round} · Read-only</strong>
            <span>{outcomes[diagnosis.status]}</span>
            <ol aria-label="Diagnostic requests">
                {diagnosis.calls.map(({role,provider,model,returned,request,cost,result})=><li key={role}>
                    <strong>{role} · {provider} · {model}</strong>
                    {returned && returned!==model && <span>Responding model · {returned}</span>}
                    <span>{request ? 'Request '+request+' · '+usd(cost) : 'No recorded dispatch'}</span>
                    {result && <>
                        <span>Uncertainty · {result.uncertainty}</span>
                        {result.causes.map(({cause,supports,contradicts},i)=><span key={i}>
                            Possible cause · {cause} · Supported by {supports.join(', ')}
                            {contradicts.length>0 && ' · Contradicted by '+contradicts.join(', ')}
                        </span>)}
                        <span>Alternative · {result.alternative}</span>
                        <span>Recheck {result.verify.observation} and preserve every passing check.</span>
                    </>}
                </li>)}
            </ol>
            <FdoDisclosure variant="compact" summary="Cited observations">
                <ol>{diagnosis.observations.map(row=><li key={row.key}>
                    {row.key} · {row.stage} · {row.outcome} · {row.id}
                </li>)}</ol>
            </FdoDisclosure>
        </div>
    </FdoDisclosure>;
}

const reasons = {
    disabled:'Learning is off for this repair.',
    unavailable:'Current verified history could not be confirmed.',
    cold:'No matching verified history yet.',
    sparse:'Too few independent failures for a reliable comparison.',
    uncertain:'The evidence overlaps or the difference is too small.',
    baseline:'Verified history supports the default strategy.',
    verified:'Verified history favors a different strategy.',
    limited:'The remaining allowance cannot cover the alternative.',
    unstable:'A transport retry or model change makes this comparison unreliable.',
    incompatible:'No comparable alternative fits these checks.',
};

function StrategyComparison({ranking}) {
    const {baseline,selected,alternative,reason,attribution,estimate,comparisons}=ranking;
    const learned=reason==='verified';
    return <FdoDisclosure variant="compact" summary={learned ? 'Verified strategy' : 'Default strategy'}>
        <div className={styles.comparison}>
            <strong>{actions[selected]} · {estimate==null ? 'Price unknown' : 'Estimated '+usd(estimate)}</strong>
            <span>{reasons[reason]}</span>
            <span>{learned ? 'Default · '+actions[baseline] : alternative ? 'Alternative · '+actions[alternative] : 'No eligible alternative'}</span>
            <span>Responding model · {attribution} · Ranking v{ranking.version}</span>
            {comparisons.length>0 && <>
                <ul aria-label="Verified history by strategy">
                    {comparisons.map(row=><li key={row.action}>
                        <strong>{actions[row.action]}</strong>
                        <span>{row.successes} of {row.tasks} issues verified on this step · {row.regressions} regressions</span>
                        <span>{row.families} failure patterns · {row.matched} model matches</span>
                        <span>Completion range {Math.floor(row.lower*100)}–{Math.ceil(row.upper*100)}% · Score {row.score.toFixed(2)}</span>
                        <span>Average · {Number(row.requests.toFixed(1))} {row.requests===1 ? 'request' : 'requests'} · {time(row.elapsed)} · {usd(row.cost)}</span>
                        <span>Evidence · {row.refs.join(' · ')}</span>
                    </li>)}
                </ul>
                <span>Each failure pattern counts equally. Ranges describe uncertainty in verified history.</span>
            </>}
        </div>
    </FdoDisclosure>;
}

export default function RecoveryDecisions({report,execution}) {
    const {decisions, balance, admissions} = report;
    if (!decisions?.length) return null;
    const last = decisions.at(-1);
    return <FdoDisclosure variant="compact" summary="Recovery decisions" defaultOpen={execution} resetKey={execution ? undefined : report.transition}>
        <div className={styles.content}>
            <strong>{last.checkpoint ? 'Best saved draft · Attempt '+last.checkpoint : 'Original workspace preserved'}</strong>
            {balance && <div className={styles.metrics}>
                <FdoMetric label="Requests used" value={count(balance.requests)} detail={count(balance.remainingRequests)+' left'}/>
                <FdoMetric label="Tokens reserved" value={count(balance.tokens)} detail={count(balance.remainingTokens)+' left'}/>
                <FdoMetric label="Active time" value={time(balance.elapsed)} detail={time(balance.remainingMs)+' left'}/>
                <FdoMetric label="Estimated spend" value={balance.unpriced ? 'Price unknown' : usd(balance.cost)}
                    detail={balance.remainingUsd==null ? 'No dollar cap' : usd(balance.remainingUsd)+' left'}/>
            </div>}
            <ol aria-label="Repair decisions">
                {decisions.map(({round,action,cause,remaining,broken,independentFailures,behavior,delta,forecast,ranking,observation},i)=>
                    <li key={i}>
                        <strong>{cause==='rejected' ? 'Correction rejected' : round ? 'Attempt '+round+' · '+actions[action] : actions[action]}</strong>
                        <span>{ranking?.reason==='verified' ? reasons.verified : causes[cause]} {forecast?.limit && 'Limit reached · '+forecast.limit}</span>
                        {observation && <>
                            <span>{observation.total ? observation.passed+' of '+observation.total+' tests passing' : 'Comparable tests unavailable'}
                                {observation.discarded && ' · Discarded draft'}</span>
                            <span>Responding model · {observation.model || 'Unknown'}{observation.unstable && ' · Route interrupted or changed'}</span>
                            <span>{observation.omitted==null ? 'Context omissions unavailable' : 'Context items kept out · '+observation.omitted}</span>
                        </>}
                        {!!round && <span>{cause==='rejected' && 'Last checked draft · Attempt '+round+' · '}{remaining} failing · {broken} new</span>}
                        {!!independentFailures && <span>{independentFailures} independent {independentFailures===1 ? 'criterion' : 'criteria'} failed</span>}
                        {behavior && decisions[i-1]?.round!==round && <>
                            <span>Compared with the prior checkpoint · {behavior.lost} lost · {behavior.unresolved} unresolved · {behavior.gained} gained</span>
                            {behavior.technique!=='unknown' && <span>Observed {behavior.technique}{behavior.repeated ? ' again with the same failures' : ''}. Cause unconfirmed.</span>}
                            {behavior.independentOnly ? <span>Public checks passed. Independent evidence stays private. This draft cannot be applied.</span>
                                : behavior.replayed ? <span>Public failure reproduced · {behavior.probes} additional diagnostic {behavior.probes===1 ? 'example' : 'examples'}</span>
                                    : <span>Safe replay unavailable. Only measured checks count.</span>}
                        </>}
                        {ranking && <StrategyComparison ranking={ranking}/>}
                        {delta && <span>+{delta.requests} {delta.requests===1 ? 'request' : 'requests'} · +{count(delta.tokens)} tokens reserved · {time(delta.elapsed)} · {usd(delta.unpriced ? null : delta.cost)}</span>}
                    </li>)}
            </ol>
            {!!admissions?.length && <FdoDisclosure variant="compact" summary="Request estimates">
                <p>Conservative reservations include the full reply allowance. Actual billed usage may differ.</p>
                <ol aria-label="Request estimates">
                    {admissions.map(row=><li key={row.number}>
                        <strong>Request {row.number} · {kinds[row.kind]}</strong>
                        <span>{count(row.input)} input bytes · {count(row.output)} reply tokens · {usd(row.cost)}</span>
                        <span>{row.needed} planned · {time(row.ms)} forecast including {time(row.verifyMs)} for checks</span>
                    </li>)}
                </ol>
            </FdoDisclosure>}
        </div>
    </FdoDisclosure>;
}
