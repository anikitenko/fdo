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
    stalled:'The changes did not improve the saved result.', separable:'Several examples can be isolated.',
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

export default function RecoveryDecisions({report}) {
    const {decisions, balance, admissions} = report;
    if (!decisions?.length) return null;
    const last = decisions.at(-1);
    return <FdoDisclosure variant="compact" summary="Recovery decisions" resetKey={report.transition}>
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
                {decisions.map(({round,action,cause,remaining,broken,independentFailures,delta,forecast},i)=>
                    <li key={i}>
                        <strong>{cause==='rejected' ? 'Correction rejected' : round ? 'Attempt '+round+' · '+actions[action] : actions[action]}</strong>
                        <span>{causes[cause]} {forecast?.limit && 'Limit reached · '+forecast.limit}</span>
                        {!!round && <span>{cause==='rejected' && 'Last checked draft · Attempt '+round+' · '}{remaining} failing · {broken} new</span>}
                        {!!independentFailures && <span>{independentFailures} independent {independentFailures===1 ? 'criterion' : 'criteria'} failed</span>}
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
