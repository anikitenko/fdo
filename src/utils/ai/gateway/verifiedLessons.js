import {verificationRoles} from './protectedVerification';
import {assessApplication} from './knowledgeApplication.cjs';
import {strategyHistory,strategyRecord} from './repairRanking';
import {parse} from '@babel/parser';
import {traverseFast} from '@babel/types';
import {z} from 'zod';
import {assertionSite} from './repairExamples';
import {behaviorSchema} from './repairBehavior';
import {revisionOf, testIdentity, testRevision, preservesVerification} from './repairHistory';
import {workspaceRevision} from './coreTasks';
import {isGeneratedTestFile} from '../../plugins/validation/generatedWorkspaceTestDiagnostics';
import {lessonText} from '../../persistence/lessonText';

const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const verifiedKind = z.enum(['decimal','normalization']);
export const verifiedProof = z.strictObject({
    version:z.literal(1), kind:verifiedKind, contract:digest, policy:digest, scope:digest,
    before:digest, after:digest, tests:digest, lineage:digest, evidence:digest, wording:digest,
    // Optional on read for local history created before dispatch attribution.
    generation:z.strictObject({skills:digest,dispatch:z.uuid(),candidate:digest,review:digest}).optional(),
    criteria:z.int().positive(), repaired:z.int().positive(),
    ranking:strategyRecord.optional(),
    failures:z.array(behaviorSchema).max(8), assisted:z.boolean(),
});
export const lessonDecision = z.enum(['reviewed','restricted','rejected']);
export const lessonReview = z.strictObject({
    decision:lessonDecision, revision:z.int().positive(), verification:digest, updated:z.int().nonnegative(),
    correction:z.string().max(320),
});

const ast = file=>parse(file.content,{sourceType:'module',plugins:['typescript','jsx']}).program.body;
const member = node=>node?.type==='CallExpression' && node.callee.type==='MemberExpression' &&
    !node.callee.computed && node.callee.property.name;
function declaration(file,symbol) {
    if (!file || Buffer.byteLength(file.content)>128000) return;
    const matches=ast(file).filter(n=>n.type==='ExportNamedDeclaration' &&
        n.declaration?.type==='FunctionDeclaration' && n.declaration.id.name===symbol);
    return matches.length===1 ? matches[0].declaration : undefined;
}

// These are closed descriptions of observed techniques. A classifier can
// narrow eligibility, never stand in for a failing and then passing check.
function classify(node) {
    if (!node || node.async || node.generator) return;
    const statements=node.body.body;
    const expr=statements.length===1 && statements[0].type==='ReturnStatement' && statements[0].argument;
    if (node.params.length===1 && ['toLowerCase','toUpperCase'].includes(member(expr)) &&
        member(expr.callee.object)==='trim' && expr.callee.object.callee.object.type==='Identifier' &&
        expr.callee.object.callee.object.name===node.params[0].name) return 'normalization';
    if (node.params.length!==2) return;
    const calls=new Set();
    let exponent=false, integer=false, scaled=false;
    traverseFast(node.body,n=>{
        const name=member(n);
        if (name) calls.add(name);
        if (n.type==='CallExpression' && n.callee.type==='Identifier') calls.add(n.callee.name);
        if (n.type==='BigIntLiteral') integer=true;
        if (n.type==='StringLiteral' && /^[eE]$/.test(n.value)) exponent=true;
        if (n.type==='BinaryExpression' && n.operator==='**') scaled=true;
    });
    if (exponent && calls.has('Number') && (calls.has('toString') || calls.has('String')) &&
        ((scaled && (integer || calls.has('BigInt'))) || (calls.has('repeat') && calls.has('slice')))) return 'decimal';
}

// A permitted technique is a hypothesis. Report resemblance separately
// from proof that this exact candidate satisfies the current contract.
export function checkApplication({lesson,config,files,workspace,evidence,suitePassed,publicFailure}) {
    try {
        if (!lesson?.valid() || !verifiedKind.safeParse(lesson.kind).success || !config?.contract ||
            !config.revision || config.revision!==evidence?.revision ||
            evidence.baseline!==workspaceRevision(workspace) ||
            evidence.staged!==workspaceRevision([...new Map([...workspace,...files].map(f=>[f.path,f])).values()])) return;
        const {path,symbol}=config.contract;
        const targets=files.filter(f=>f.path===path);
        if (targets.length!==1) return;
        const observed=classify(declaration(targets[0],symbol));
        const measured=evidence.reason==='measured' && evidence.criteria?.length>0;
        return assessApplication({expected:lesson.kind,observed,
            passed:suitePassed && measured && evidence.status==='passed' &&
                evidence.criteria.every(c=>c.status==='passed'),
            failed:publicFailure || (measured && evidence.status==='failed')});
    } catch { /* No attribution when a source, grant or check cannot be validated. */ }
}

function attribution(files,contract,history,kind) {
    const failed=new Map(history.baselineChecks);
    const passed=new Map(history.best.executed);
    for (const file of files.filter(f=>isGeneratedTestFile(f.path))) {
        if (Buffer.byteLength(file.content)>64000) continue;
        for (const node of ast(file)) {
            const name=node.expression?.arguments?.[0]?.value;
            if (typeof name!=='string') continue;
            const key=testIdentity({file:file.path,name});
            if (failed.get(key)!==false || !passed.get(key)) continue;
            const site=assertionSite(file,{name},files,contract.path);
            if (site?.name!==contract.symbol) continue;
            const literal=kind==='decimal' ? 'NumericLiteral' : 'StringLiteral';
            if (site.calls.some(({call,expected})=>expected.type===literal &&
                call.arguments.length===(kind==='decimal' ? 2 : 1) &&
                call.arguments.every(n=>n.type===literal) &&
                (kind!=='decimal' || call.arguments.some(n=>!Number.isInteger(n.value))))) return key;
        }
    }
}

// Only the main process can issue this proof. No proposal text, test
// payload, private label, task title or error message enters the record.
export function verifiedRepair({repair,before,proposal,config,assisted=false}) {
    const {history,flow,policy}=repair;
    const report=flow?.independent;
    const {contract,revision}=config;
    const best=history?.best;
    const measured=history?.attempts.at(-1);
    const response=measured?.response;
    const stamp=response?.generation;
    if (!stamp || response.revision!==workspaceRevision(proposal) ||
        !measured.candidate || measured.candidate!==best?.candidate ||
        measured.candidate!==flow?.measuredCandidate || measured.candidate!==flow.presented?.candidate ||
        !flow.presented.revision || measured.id!==flow.presented.attempt ||
        revisionOf(response)!==revisionOf(flow.presented.response ?? null)) return;
    if (!contract || !policy || flow?.phase!=='ready' || report?.status!=='passed' ||
        report.reason!=='measured' || report.revision!==revision || !best ||
        best.id!==history.attempts.at(-1)?.id || !best.executed.every(([,ok])=>ok) ||
        !report.criteria.length || !report.criteria.every(row=>row.status==='passed') ||
        !report.criteria.some(row=>row.baseline==='failed') ||
        workspaceRevision(best.files)!==workspaceRevision(proposal)) return;
    const targets=proposal.filter(f=>f.path!=='/SKILL.md');
    if (targets.length!==1 || targets[0].path!==contract.path) return;
    const original=before.find(f=>f.path===contract.path);
    const prior=declaration(original,contract.symbol);
    const current=declaration(targets[0],contract.symbol);
    const kind=classify(current);
    if (!prior || !kind || classify(prior)===kind ||
        original.content.slice(0,prior.body.start)!==targets[0].content.slice(0,current.body.start) ||
        original.content.slice(prior.body.end).trim()!==targets[0].content.slice(current.body.end).trim()) return;
    const evidence=attribution(before,contract,history,kind);
    if (!evidence) return;
    const baseline=workspaceRevision(before);
    const after=workspaceRevision([...new Map([...before,...proposal].map(f=>[f.path,f])).values()]);
    if (report.baseline!==baseline || report.staged!==after) return;
    const roles=verificationRoles(before);
    const tests=testRevision(before,roles);
    if (roles.get(contract.path)?.role!=='subject' || repair.verification!==tests || history.tests!==tests ||
        measured.tests!==tests || flow.presented.tests!==tests || !preservesVerification(before,proposal,tests)) return;
    const scope=workspaceRevision([original]);
    const generation={skills:stamp.skills,dispatch:response.id,candidate:measured.candidate,review:flow.presented.revision};
    const comparable=!history.retired?.length && history.attempts.every(row=>
        row.response?.generation?.skills===stamp.skills && row.response.generation.owner===stamp.owner);
    return verifiedProof.parse({version:1,kind,contract:revision,policy,scope,tests,evidence,generation,
        ranking:comparable ? strategyHistory(history,flow) : undefined,
        before:baseline,after,assisted:assisted || !!flow.decisions?.some(d=>d.ranking?.reason==='verified'),
        wording:revisionOf(lessonText(kind,true)),
        lineage:revisionOf([best.id,scope,tests,revision]),
        criteria:report.criteria.length,repaired:report.criteria.filter(c=>c.baseline==='failed').length,
        failures:comparable ? history.attempts.slice(0,-1).flatMap(row=>row.behavior ? [row.behavior] : []).slice(-8) : []});
}

export function targetEvidence(files,targets,config,policy) {
    const path=config?.contract?.path;
    if (!path || !policy || targets.length!==1 || targets[0]!==path) return;
    const file=files.find(f=>f.path===path);
    const roles=verificationRoles(files);
    if (!file || roles.get(path)?.role!=='subject') return;
    return {contract:config.revision,policy,scope:workspaceRevision([file]),
        tests:testRevision(files,roles)};
}

export function lessonMatches(proof,target) {
    return !!target && ['contract','policy','tests','scope'].every(key=>proof[key]===target[key]) &&
        proof.wording===revisionOf(lessonText(proof.kind,true));
}
