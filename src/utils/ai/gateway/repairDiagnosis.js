import {z} from 'zod';
import {rejectDuplicateKeys} from './fileActions';
import {RepairObservation} from './repairObservations';

// Only host vocabulary crosses the diagnosis boundary. No generated code,
// free text, instructions or claims of approval can enter the next edit.
const causes = ['precision loss','boundary handling','input conversion','lost data','wrong branch',
    'wrong operation','scale mismatch','sign handling','type mismatch','contract mismatch','unclear'];
const alternatives = {
    'exact representation':'Use a lossless representation for intermediate values and convert once at the output boundary.',
    'align scales':'Express operands in the same unit before combining them. Preserve sign and all significant digits, account for exponents, and convert back only once.',
    'preserve inputs':'Preserve the complete input and avoid destructive normalization or filtering.',
    'separate domains':'Handle boundary and out-of-domain cases separately before transforming ordinary inputs.',
    'correct branch':'Trace the failing branch and change only the incorrect decision or operation.',
    'align types':'Use the installed declarations and narrow the input before invoking the operation.',
    'clarify':'Ask for clarification.',
};
const alias=z.string().regex(/^E[1-8]$/);
const hypothesis=z.strictObject({
    cause:z.enum(causes), supports:z.array(alias).min(1).max(4), contradicts:z.array(alias).max(4),
});
const response=z.strictObject({
    causes:z.array(hypothesis).min(1).max(3), uncertainty:z.enum(['low','medium','high']),
    alternative:z.enum(Object.keys(alternatives)),
    verify:z.strictObject({observation:alias,expect:z.literal('pass'),preserve:z.literal('all')}),
});
const model=z.string().regex(/^[a-zA-Z0-9_@./:~-]{1,160}$/);
export const diagnosisSchema=z.strictObject({
    status:z.enum(['pending','proposed','disagreement','uncertain','invalid','unavailable','budget','changed','interrupted']),
    round:z.int().positive(),
    observations:z.array(z.strictObject({key:alias,id:RepairObservation.shape.id,stage:RepairObservation.shape.stage,
        outcome:z.enum(['failed','passed'])})).max(8),
    calls:z.array(z.strictObject({role:z.enum(['Primary','Reviewer']),provider:model,model,
        returned:model.optional(),request:z.int().positive().optional(),cost:z.number().nonnegative().nullable(),
        result:response.optional()})).max(2),
});

export function shouldDiagnose(plan,history,measurements,focus) {
    if (plan.action==='diagnose') return true;
    if (plan.action!=='change' || history.total<2) return false;
    // A simple repeated wrong value already has a direct correction path.
    return measurements.broken>0 || measurements.independent?.status==='failed' ||
        (!focus?.verified && plan.cause==='stalled') ||
        (plan.cause==='cycle' && focus?.examples?.length>1 && measurements.remaining>1);
}

const numeric = value=>typeof value==='string' && /^[\d.eE+,\[\] -]{1,150}$/.test(value);
export function diagnosisInput(rows,focus,round) {
    const eligible=rows.map(row=>RepairObservation.safeParse(row)).filter(item=>item.success).map(item=>item.data)
        .filter(row=>['tests','types','source','build','contracts','acceptance'].includes(row.stage) &&
            ['runner','validator','compiler'].includes(row.origin) && ['failed','passed'].includes(row.outcome));
    const exampleFor=({comparison,check})=>comparison?.actual.type==='number' && comparison.expected.type==='number' &&
        focus?.examples?.find(e=>e.check===check && e.actual===comparison.actual.value && e.expected===comparison.expected.value);
    const priority=row=>exampleFor(row) ? 3 : row.diagnostic ? 2 : row.origin==='runner' ? 1 : 0;
    const failures=eligible.filter(row=>row.outcome==='failed').sort((a,b)=>priority(b)-priority(a));
    if (!failures.length || focus?.reason==='omitted') return;
    const selected=[...failures.slice(0,6),...eligible.filter(row=>row.outcome==='passed').sort((a,b)=>priority(b)-priority(a)).slice(0,2)];
    const observations=selected.map(({id,stage,outcome},index)=>({id,key:'E'+(index+1),stage,outcome}));
    const facts=selected.map(({category,diagnostic,comparison},i)=>{
        const {key,stage,outcome}=observations[i];
        // Only selected, attributable public numeric checks can supply operands.
        const example=exampleFor(selected[i]);
        const args=example && (example.input || example.literal);
        return {key,stage,outcome,category,compiler:diagnostic?.code,
            ...(example && {expected:comparison.expected.value,observed:comparison.actual.value,
                input:numeric(args) ? args : undefined, replayed:!!example.verified})};
    });
    const passingControls=focus?.invariants?.filter(([args,expected])=>numeric(args) && numeric(expected)).slice(0,4);
    const prompt=[
        'READ-ONLY REPAIR DIAGNOSIS. Use only these measured facts. Give no explanation, reasoning, code or permissions.',
        'Return only a JSON object matching this shape. Replace the choices with one allowed value. Cite only supplied keys.',
        '{"causes":[{"cause":"<cause>","supports":["E1"],"contradicts":[]}],"uncertainty":"<level>","alternative":"<alternative>","verify":{"observation":"E1","expect":"pass","preserve":"all"}}',
        'Choose 1-3 causes from '+causes.join(', ')+'. Uncertainty: low, medium or high.',
        'Choose one alternative from '+Object.keys(alternatives).join(', ')+'. If unsupported choose clarify.',
        'Use exact strings from those lists, with no extra fields. supports and contradicts are arrays of keys like ["E1"]. Use [] when there is no counterevidence.',
        'Each cause needs a failing observation as support. Cite any counterevidence. Verify one supported failure by rerunning it while preserving all protected checks.',
        'Compare failed inputs with passing controls [inputs, expected]. Choose a specific mechanism consistent with both. Operations show syntax only. An acceptance failure means private checks failed after visible tests passed.',
        JSON.stringify({facts,passingControls,operations:focus?.operations?.filter(op=>/^(?:[+*/%-]{1,2}|BigInt|Number|String|parseInt|parseFloat|\.(?:round|floor|ceil|trunc|pow|toFixed|toPrecision|filter|map|reduce|sort|slice))$/.test(op)).slice(0,16)}),
    ].join('\n');
    return {prompt,report:{round,observations,calls:[],status:'pending'}};
}

export function parseDiagnosis(text,observations) {
    if (typeof text!=='string' || Buffer.byteLength(text)>4096) return;
    try {
        // One Markdown envelope is unambiguous. Never search surrounding
        // prose for JSON or silently discard a second response.
        const fenced = /^\x60{3}(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n\x60{3}$/i.exec(text.trim());
        if (fenced) text=fenced[1];
        rejectDuplicateKeys(text);
        const result=response.parse(JSON.parse(text));
        const known=new Map(observations.map(row=>[row.key,row.outcome]));
        if (known.get(result.verify.observation)!=='failed' ||
            !result.causes[0].supports.includes(result.verify.observation)) return;
        if (new Set(result.causes.map(row=>row.cause)).size!==result.causes.length) return;
        for (const {supports,contradicts} of result.causes) {
            const ids=[...supports,...contradicts];
            if (new Set(ids).size!==ids.length || ids.some(id=>!known.has(id)) ||
                !supports.some(id=>known.get(id)==='failed')) return;
        }
        return result;
    } catch { return; }
}

export async function diagnoseRepair({report,prompt,participants,budget,guard,save,send}) {
    const finish=status=>({...report,status});
    try {
        const targets=participants.map(person=>person.target(prompt));
        const reservation=budget.diagnosisPlan(targets);
        if (!reservation || reservation.limit) return finish('budget');
        for (const [i,person] of participants.entries()) {
            await guard('retry');
            await guard('send');
            const target=targets[i];
            const call={role:i ? 'Reviewer':'Primary',provider:target.provider,model:target.model,cost:null};
            if (![call.provider,call.model].every(value=>model.safeParse(value).success)) return finish('unavailable');
            report={...report,calls:[...report.calls,call]};
            save(report);
            const start=budget.balance();
            let reply, admitted=false;
            try {
                reply=await budget.run('diagnosis-'+i,target.output,admit=>send(person,prompt,target.output,(bytes,retry,identity)=>{
                    if (retry || admitted) throw Error();
                    admitted=true;
                    participants.forEach(peer=>peer.verify());
                    return admit(bytes,false,identity);
                }),person.cancel,{...target,diagnostic:true,collaborator:i>0,peers:[...targets.slice(i+1),...reservation.required]});
            } finally {
                const end=budget.balance();
                if (end.requests>start.requests) {
                    call.request=end.requests;
                    if (end.unpriced===start.unpriced) call.cost=Math.max(0,end.cost-start.cost);
                }
                save(report);
            }
            await guard('read');
            participants.forEach(peer=>peer.verify());
            if (reply?.responseModel && model.safeParse(reply.responseModel).success) call.returned=reply.responseModel;
            if (!call.request || !reply?.success) return finish('unavailable');
            const result=parseDiagnosis(reply.content,report.observations);
            if (!result) return finish('invalid');
            call.result=result;
            if (result.uncertainty==='high' || result.alternative==='clarify' || result.causes[0].cause==='unclear')
                return finish('uncertain');
        }
        const [first,peer]=report.calls.map(call=>call.result);
        if (peer && (first.alternative!==peer.alternative || first.causes[0].cause!==peer.causes[0].cause ||
            first.causes[0].contradicts.includes(peer.verify.observation) || peer.causes[0].contradicts.includes(first.verify.observation)))
            return finish('disagreement');
        return finish('proposed');
    } catch (error) {
        if (error.pause || error.name==='AiCodingRequestCancelledError') throw error;
        return finish(error.code==='AI_RECOVERY_LIMIT' ? 'budget' : error.changed ? 'changed' : 'unavailable');
    }
}

export function diagnosisFeedback(report) {
    const result=report.calls[0].result;
    const observation=report.observations.find(row=>row.key===result.verify.observation);
    const possibilities=result.causes.map(row=>row.cause).join(', ');
    return 'Unverified hypothesis: '+possibilities+'. '+alternatives[result.alternative]+
        ' The failed '+observation.stage+' check must pass on rerun without breaking any protected pass. Avoid special cases.';
}
