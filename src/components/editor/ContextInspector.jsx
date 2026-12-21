import ContextRecovery from './ContextRecovery';
import {FdoDisclosure} from '../common/FdoDisclosure';
import {FdoSectionHeader} from '../common/FdoSections';
import React, {useState} from 'react';
import {FdoButton, FdoSegmentedControl} from '../common/FdoControls';
import {Icon} from '@blueprintjs/core';
import {label, modes} from './utils/assistantPolicy';
import * as s from './AssistantSettings.module.css';

// The gateway emits one current coding report, separately from the receipt
// history. Its destination can also include the provider's endpoint.
function matchesLatestReport(report, receipt) {
    if (!report || !receipt || receipt.draft || !receipt.destination) return false;
    if (report.destination !== receipt.destination && !report.destination?.startsWith(receipt.destination + ' · ')) return false;
    const revision = items => items?.find(item => item.source === 'request')?.revision;
    return revision(report.items) === revision(receipt.items);
}

export default function ContextInspector({policy, draft, back, backLabel, running, report, go, children, regression,
    contextRecovery, assistant, recoveryDestinationMatches, onRecoveryChange, onRecoverySend, onRecoveryCompress, onRecoveryCancel, onRecoveryStop, onChooseAssistant}) {
    const [tab, select] = useState(0);
    const [choice, choose] = useState('');
    if (contextRecovery) return <ContextRecovery draft={contextRecovery} assistant={assistant} running={running}
        matches={recoveryDestinationMatches} change={onRecoveryChange} send={onRecoverySend} edit={onRecoveryCancel}
        summarize={onRecoveryCompress} stop={onRecoveryStop} chooseAssistant={onChooseAssistant}/>;
    const history = policy.receipts;
    const latest = history.at(-1);
    const selected = choice === 'draft' ? draft : (choice ? history.find(item => item.id === choice) : latest) || draft;
    const showReport = selected === latest && matchesLatestReport(report, selected);
    const items = selected.items || [];
    const inside = items.filter(item => item.action === 'included');
    const outside = items.filter(item => !['included', 'pending'].includes(item.action));
    const tabs = ['Included ' + inside.length, 'Kept out ' + outside.length, 'Request text'];
    const route = policy.value.mode;
    return <section className={s.settings} aria-label="Context inspector">
        <FdoSectionHeader title={selected.draft ? 'Before dispatch' : 'Context inspector'}
            meta={selected.bytes.toLocaleString('en-US') + ' bytes · UTF-8'}/>
        <div className={s.target}><Icon icon="arrow-top-right" size={14}/>
            <strong>{selected.destination}</strong>
            {selected.draft && route !== 'solo' && <small>{modes[route]} · {label(policy.team.secondary)}</small>}
            {!!history.length && <select aria-label="Inspect request" value={selected.draft ? 'draft' : selected.id}
                onChange={e => choose(e.target.value)}>
                <option value="draft">Current draft</option>
                {history.map((receipt,i) => <option key={receipt.id} value={receipt.id}>{receipt.kind} · {i + 1}</option>)}
            </select>}
        </div>
        {regression}
        <FdoSegmentedControl label="Inspect sources" className={s.choices} items={tabs}
            value={tabs[tab]} onChange={name => select(tabs.indexOf(name))}/>
        {tab === 2 ? <pre>{selected.text || 'No request text yet.'}</pre> :
            <div key={selected.id || 'draft'}>{(tab ? outside : inside).map((row,i) =>
                <FdoDisclosure key={row.source + i} className={s.source} summary={<>
                        <Icon icon={row.action === 'local' ? 'lock' : 'document'} size={13}/>
                        <strong>{row.source}</strong><small>{row.scope || row.action}</small>
                        {Number.isFinite(row.bytes) && <code>{row.bytes.toLocaleString('en-US')} B</code>}
                    </>}>
                    <div><p>{row.reason || row.use}</p>
                        {row.revision && <small>Revision {String(row.revision).slice(0, 16)}</small>}
                        {row.text && <pre>{row.text}</pre>}
                        {['repair','library','decision'].includes(row.source) &&
                            <button onClick={() => go('Memory & Knowledge', row.source === 'library' ?
                                {page: 'patterns'} : {page: 'map', revision: row.revision})}>Trace source</button>}
                    </div>
                </FdoDisclosure>)}</div>}
        <p className={s.hint}>{selected.draft ? 'Preview of selected inputs. The gateway assembles the final prompt, including guidance and retrieval, at dispatch.' :
            'Filtered prompt at dispatch. Byte count excludes image data and transport overhead. Private evidence and secret values are masked.'}
            {selected.truncated && ' Only the first part is shown.'}</p>
        {items.filter(item => item.action === 'pending').map(item => <p className={s.hint} key={item.source}>{item.reason}</p>)}
        {showReport && <FdoDisclosure key={'report-' + selected.id} summary={<>Latest request · Coding context · {report.destination}</>}>
            {report.items.map((item,i) => <p key={i}>{item.source} · {item.action} · {item.reason} · {item.bytes} bytes</p>)}
            {children}
        </FdoDisclosure>}
        {report && !selected.draft && !showReport && <p className={s.hint}>No separate coding report is available for this request.</p>}
        {!report && children}
        <footer><FdoButton onClick={back}>{backLabel}</FdoButton>
            <FdoButton onClick={() => {policy.setPage('Collaboration'); go('Agent settings');}}>Collaboration</FdoButton>
            {(running || !!history.length) && <FdoButton primary onClick={() => go('Agent execution')}>View execution</FdoButton>}
        </footer>
    </section>;
}
