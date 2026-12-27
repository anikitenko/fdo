import React from 'react';
import {FdoField} from '../common/FdoField';
import {FdoSectionGroup} from '../common/FdoSections';
import {FdoButton} from '../common/FdoControls';
import {FdoIconButton} from '../common/FdoIconButton';
import {AssistantInput} from './AssistantInput';
import WorkspacePathInput from './WorkspacePathInput';
import {newCase,newCriterion} from './utils/evaluationDraft';
import * as s from './ContractDesigner.module.css';

const replace=(rows,index,value)=>rows.map((row,i)=>i===index ? value : row);
const remove=(rows,index)=>rows.filter((_,i)=>i!==index);
function Value({label,item,onChange,onRemove}) {
    return <div className={s.value}>
        <FdoField label={label+' type'}>
            <AssistantInput as="select" value={item.type} onChange={event=>{
                const type=event.target.value;
                onChange({type,text:type==='Boolean' ? 'true' : ''});
            }}>{['Number','Text','Boolean','Null'].map(type=><option key={type}>{type}</option>)}</AssistantInput>
        </FdoField>
        {item.type!=='Null' && <FdoField label={label}>
            {item.type==='Boolean' ? <AssistantInput as="select" value={item.text} onChange={e=>onChange({...item,text:e.target.value})}>
                <option>true</option><option>false</option>
            </AssistantInput> : <AssistantInput as={item.type==='Text' ? 'textarea' : 'input'} rows={1}
                autoComplete="off" spellCheck={false} maxLength={2048} value={item.text}
                onChange={e=>onChange({...item,text:e.target.value})}/>}
        </FdoField>}
        {onRemove && <FdoIconButton icon="minus" label={'Remove '+label} onClick={onRemove}/>}
    </div>;
}

export default function EvaluationForm({draft,files,change}) {
    const patch=fields=>change({...draft,...fields});
    const count=draft.criteria.reduce((n,row)=>n+row.cases.length,0);
    return <>
        <FdoSectionGroup title="Verification target" icon="code">
            <FdoField label="Suite name"><AssistantInput autoComplete="off" maxLength={64} placeholder="e.g. Price calculation v1"
                value={draft.source} onChange={e=>patch({source:e.target.value})}/></FdoField>
            <div className={s.pair}>
                <FdoField label="Module"><WorkspacePathInput files={files} value={draft.path} placeholder="Find a file"
                    onChange={path=>patch({path})}/></FdoField>
                <FdoField label="Export"><AssistantInput value={draft.symbol} autoComplete="off" placeholder="Function name"
                    onChange={e=>patch({symbol:e.target.value})}/></FdoField>
            </div>
            <FdoField label="Seed" description="Keeps the case order reproducible across repairs.">
                <AssistantInput inputMode="numeric" value={draft.seed} onChange={e=>patch({seed:e.target.value})}/>
            </FdoField>
        </FdoSectionGroup>
        {draft.criteria.map((group,index)=>{
            const update=fields=>patch({criteria:replace(draft.criteria,index,{...group,...fields})});
            return <FdoSectionGroup key={index} title={'Criterion '+(index+1)} icon="properties">
                <div className={s.pair}>
                    <FdoField label="Criterion name"><AssistantInput value={group.name} autoComplete="off" maxLength={64}
                        placeholder="e.g. Negative inputs" onChange={e=>update({name:e.target.value})}/></FdoField>
                    <FdoField label="Check type"><AssistantInput as="select" value={group.kind} onChange={e=>update({kind:e.target.value})}>
                        <option value="boundary">Boundary</option><option value="property">Property</option>
                        <option value="differential">Differential</option>
                    </AssistantInput></FdoField>
                </div>
                {group.cases.map((row,i)=>{
                    const edit=fields=>update({cases:replace(group.cases,i,{...row,...fields})});
                    return <div key={i} role="group" aria-label={'Case '+(i+1)} className={s.example}>
                        <div className={s.line}><strong>Case {i+1}</strong>
                            {group.cases.length>1 && <FdoIconButton icon="cross" label={'Remove case '+(i+1)}
                                onClick={()=>update({cases:remove(group.cases,i)})}/>}</div>
                        {row.args.map((item,k)=><Value key={k} item={item} label={'Input '+(k+1)}
                            onChange={next=>edit({args:replace(row.args,k,next)})} onRemove={()=>edit({args:remove(row.args,k)})}/>)}
                        <div><FdoButton variant="quiet" disabled={row.args.length>=8}
                            onClick={()=>edit({args:[...row.args,...newCase().args]})}>+ Add input</FdoButton></div>
                        <Value label="Expected result" item={row.expected} onChange={expected=>edit({expected})}/>
                    </div>;
                })}
                <div className={s.line}>
                    <FdoButton disabled={count>=1024} onClick={()=>update({cases:[...group.cases,newCase()]})}>+ Add case</FdoButton>
                    {draft.criteria.length>1 && <FdoButton variant="quiet" onClick={()=>patch({criteria:remove(draft.criteria,index)})}>Remove criterion</FdoButton>}
                </div>
            </FdoSectionGroup>;
        })}
        <div className={s.line}>
            <FdoButton disabled={draft.criteria.length>=16 || count>=1024}
                onClick={()=>patch({criteria:[...draft.criteria,newCriterion()]})}>+ Add criterion</FdoButton>
            <small>{count} of 1,024 cases</small>
        </div>
    </>;
}
