import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {revisionOf as hash} from '../utils/ai/gateway/repairHistory';
import {workspaceRevision} from '../utils/ai/gateway/coreTasks';
import {evidenceGraph} from '../utils/persistence/evidenceLineage';
import {revisionLinks} from '../utils/persistence/memoryDependencies';
import {measuredControl,revalidationTicket} from '../utils/persistence/revalidation';
import {controlSource, controlEnvironment, selectedArtifact, releaseControl, measureRelease, takeExecution}
    from '../utils/plugins/publishing/releaseControl';
import {feedbackDirectory,feedbackIdentity,details} from '../../services/feedback/store.mjs';
import {reviewRequired,issuePreview} from '../../services/feedback/github.mjs';
import {publicationStatus} from '../../services/feedback/publications.mjs';
import {decryptDiagnostic} from '../utils/persistence/osProtection';
import {memoryEvolution} from '../utils/persistence/memoryEvolution';
import {selectionReceipt,selection} from './feedbackPublication';

// The trust root is a host release decision, not a convention for trusting
// files under userData. There are no publicly qualified release pairs yet.
const rehearsal = Object.freeze({
    version:1, synthetic:true, maintainerReview:'offline-feature-guard-review-v1',
    repo:'anikitenko/fdo', number:8156, operation:'pluginDoctorReport',
    control:releaseControl,
});
const stale = {error:'Release evidence changed. Reload memory and review the current installation.'};
const last = e => e.history.at(-1);
const stamp = file => {
    const stat=fs.lstatSync(file,{bigint:true});
    return [stat.dev,stat.ino,stat.ctimeNs,stat.mtimeNs].map(String);
};

function installation(directory) {
    const file=path.join(directory,'control.cjs');
    try {
        const identity=()=>hash([fs.realpathSync(directory),stamp(directory),stamp(file)]);
        const generation=identity();
        const artifact=selectedArtifact(directory);
        if (artifact && generation===identity()) return {generation,artifact};
    } catch { /* Missing or replaced installations carry no authority. */ }
}

// Hold the read snapshot through the final memory CAS. No creation,
// migration, submission, or GitHub lookup is performed by these checks.
function withPublication(fix, root, read) {
    let db;
    try {
        const directory=feedbackDirectory();
        if (fix.synthetic && directory!==path.join(fs.realpathSync(path.dirname(root)),'feedback')) return;
        const file=path.join(directory,'feedback.sqlite');
        if (!fs.lstatSync(file).isFile()) return;
        db=new DatabaseSync(file,{readOnly:true});
        db.exec('PRAGMA trusted_schema=OFF; BEGIN');
        if (db.prepare('PRAGMA user_version').get().user_version!==5 ||
            db.prepare('PRAGMA journal_mode').get().journal_mode!=='delete') return;
        const rows=db.prepare("SELECT * FROM submissions WHERE repo=? AND url=? AND state='submitted'")
            .all(fix.repo,'https://github.com/'+fix.repo+'/issues/'+fix.number);
        if (rows.length!==1) return;
        const row=rows[0];
        const data=details(db,row.reportId);
        if (reviewRequired(data) || row.revision!==data.revision ||
            publicationStatus(row,data.report)?.state!=='submitted') return;
        const preview=issuePreview(db,row.reportId,fix.repo);
        const {title,body,labels=[]}=preview.payload;
        if (preview.publication?.url!==row.url || row.approval!==preview.approval ||
            row.digest!==hash([title,body,[...labels].sort()])) return;
        const stored=db.prepare('SELECT * FROM desktop_receipts WHERE reportId=?').get(row.reportId);
        if (!stored) return;
        const origin=decryptDiagnostic(stored.payload);
        const profile=feedbackIdentity(db);
        const review=hash([profile,row,data.report,data.status,data.reviews,stored.family,origin]);
        // profile includes device, inode and the ledger UUID. The selected
        // report revision is monotonic. Other reports may change independently.
        return read({row,origin,profile,review,family:stored.family,report:data.report});
    } catch { return; }
    finally { db?.close(); }
}

function matchesSelection({report,origin,profile,family},discovery,candidate) {
    if (origin.version!==1 || !candidate.reviewed || candidate.cause!=='fdo' || candidate.dismissed ||
        candidate.snoozeUntil>Date.now() || (!origin.manual && !candidate.included) ||
        family!==hash(['local-family-v1',profile,discovery.scope,candidate.seed])) return false;
    const selected=selection(candidate,origin.manual);
    return selected && selectionReceipt(report,profile,discovery,selected,origin.manual).stamp===origin.stamp;
}

function expected(link,artifact,affected) {
    return {...link,criteria:releaseControl.criteria,runner:releaseControl.id,
        environment:controlEnvironment(artifact),affected};
}

function matchesMeasurement(m,link,artifact,affected) {
    return m?.artifact.digest===artifact.digest && m.artifact.version===artifact.version &&
        measuredControl(m.report,expected(link,artifact,affected));
}

function planFor(state,context,result,entry,install,publication,fix,view) {
    const {capture,token,discovery,capacity}=state;
    const {scope,id,release}=entry;
    const {revision,outcome:o}=last(entry);
    const {files,services,assistantId,policy}=context;
    const refuse=reason=>{view.reason=reason;};
    if (!install) return refuse('The installed checker is missing or its digest is not trusted.');
    const pair=controlSource(files);
    if (!pair || workspaceRevision(files)!==o.before || workspaceRevision(pair.after)!==o.candidate)
        return refuse('Open the exact original snapshot without the workaround. No edits will be applied.');
    if (!capture || !discovery.sharing || !publication)
        return refuse('Requires learning, local sharing and an exact reviewed issue receipt for this release.');
    const {row,review}=publication;
    // Removing the local hold in a private comparison restores the original
    // review stamp only. Never hand this comparison to a learning consumer.
    const original={...entry,release:undefined};
    const entries=state.entries.map(e=>e===entry?original:e);
    const history=release?memoryEvolution({...state,entries},context):result;
    const candidate=history.candidates.find(c=>c.operation===fix.operation && c.contrary.some(r=>r.id===id));
    const variant=candidate?.versions.find(v=>v.cases.some(r=>{
        const failure=state.entries.find(e=>e.id===r.id);
        return (!publication.origin.manual || publication.origin.manual===r.id) && failure && last(failure).outcome.before===o.before && candidate.roots.some(root=>root.id===r.id);
    }));
    if (!variant || candidate.versions.length!==1 || !matchesSelection(publication,discovery,candidate))
        return refuse('The reviewed issue does not match this original observation and variant.');
    const decision=discovery.decisions.find(d=>d.variants.includes(variant.key));
    if (!decision?.reviewed || decision.cause!=='fdo' || decision.dismissed)
        return refuse('The local host attribution is missing or withdrawn.');
    // Recheck the retained origin separately from the withdrawal of its
    // influence. Only an independent, host-checked source can be linked.
    const graph=evidenceGraph(entries,{capacity,derived:revisionLinks(entries)});
    if (!graph.independent(original) || o.issue || !o.scoped || !o.protectedTests || !o.checked || !o.applied || o.rejected ||
        o.claim!=='local source pass' || o.initial!==1 || o.remaining!==0 || o.checks.publishing!=='passed' ||
        !o.resolved.includes('feature declarations') || o.observation.before!==hash(fix.operation) ||
        !o.dependencies?.complete || o.dependencies.version!==2 || o.host!==services.host() ||
        o.sdk!==services.sdk(files) || !o.sdk || o.policy!==policy ||
        (o.evolution?.assistant && (o.evolution.assistant!==hash(assistantId) ||
            !services.assignmentMatches(o.evolution.assistant,o.dependencies.skills))))
        return refuse('The source, permissions or retained verification no longer match.');
    const link={version:1,lesson:id,revision,capture,source:o.before,workaround:o.candidate,
        family:candidate.seed,variant:variant.key,oracle:fix.control.oracle,fix:hash(fix),
        repository:fix.repo,issue:fix.number,maintainer:fix.maintainerReview,synthetic:fix.synthetic,
        targetVersion:fix.control.fixed.version,targetDigest:fix.control.fixed.digest,
        reportId:row.reportId,publication:row.key,review,
        binding:hash([scope,id,last(entry),entry.strategy,entry.attribution,entry.guides,decision,variant.stamp,
            context.repairPolicy,assistantId])};
    const {affected,fixed}=fix.control;
    if (release && (!Object.keys(link).every(key=>release[key]===link[key]) ||
        !matchesMeasurement(release.affected,link,affected,true)))
        return refuse('The prior release link or original proof is no longer applicable.');
    if (!release && install.artifact!==affected)
        return refuse('A measured failing original and passing workaround on the affected release are required first.');
    if (release && install.artifact!==fixed) {
        view.phase='linked';
        return refuse('Release linked. The exact fixed checker is not installed. Guidance is withheld.');
    }
    if (release?.status==='retired' && matchesMeasurement(release.latest,link,fixed,false)) {
        view.phase='retired';
        return refuse('The original passed every protected check without the workaround on this build.');
    }
    view.phase=!release?'suggested':release.status==='unresolved'?'unresolved':'eligible';
    view.reason=!release?'Measure the original failure and the applied workaround before linking this reviewed fix.':
        release.unresolved?'The last check was '+release.unresolved+'. Guidance remains withheld.':
            'The approved release matches. The original behavior still needs a fresh check.';
    view.action=release?'check':'link';
    view.authorization=hash([link,release,install,token]);
    return {link,scope,id,entry,token,capture,install,expires:candidate.expiry};
}

export function releaseProjection(app,directory) {
    // The offline control is only installed in an isolated unpackaged test
    // profile. A developer checkout or a package version is never a release.
    if (app?.isPackaged!==false || process.env.FDO_E2E!=='1' || process.env.FDO_E2E_RELEASE_CONTROL!=='1' ||
        process.env.FDO_E2E_USER_DATA_DIR!==directory) return;
    const root=path.join(directory,'release-control');
    const fix=rehearsal;
    return (state,context,result,inspection)=>{
        const cases=state.entries.filter(e=>e.release ||
            (last(e).outcome?.observation?.before===hash(fix.operation) && last(e).outcome.applied));
        inspection.plans=new Map();
        if (!cases.length) return;
        const install=installation(root);
        const publication=state.discovery.sharing && withPublication(fix,root,value=>value);
        result.releaseChecks=cases.map(entry=>{
            const record=entry.release;
            const view={id:entry.id,revision:last(entry).revision,operation:fix.operation,
                phase:record?'unresolved':'unsupported',synthetic:fix.synthetic,issue:fix.repo+'#'+fix.number,
                release:fix.control.fixed.version,installed:install?.artifact.version,artifact:install?.artifact.digest,
                oracle:fix.control.oracle,criteria:fix.control.criteria.map((c,i)=>({...c,
                    baseline:record?.affected.report.criteria[i]?.baseline,workaround:record?.affected.report.criteria[i]?.status,status:record?.latest?.report.criteria[i]?.status}))};
            const plan=planFor(state,context,result,entry,install,publication,fix,view);
            if (plan) inspection.plans.set(entry.id,{...plan,root,fix,storage:inspection.storage,
                original:inspection.originals.get(entry.id)});
            return view;
        });
    };
}

// One explicit decision per host snapshot. The renderer request UUID only
// correlates a cancellation. It is never a measurement or an execution key.
export function beginRelease(binding,parsed) {
    if (!parsed.success) return {response:stale};
    const {id,token,request,action}=parsed.data;
    if (action==='cancel') {
        const running=binding.checking;
        if (!running || running.id!==id || running.token!==token || running.request!==request ||
            running.controller.signal.aborted) return {response:stale};
        running.cancelled=true;
        running.controller.abort();
        return {response:{cancelled:true}};
    }
    if (binding.busy || binding.releaseSpent) return {response:stale};
    binding.releaseSpent=true;
    binding.checking={id,token,request,controller:new AbortController(),generation:randomUUID(),deadline:Date.now()+15000};
    return {parsed,lease:binding.checking};
}

export async function performRelease({checked,check,active,session,data,lease}) {
    const plan=checked.plans?.get(data.id);
    const view=checked.result.releaseChecks?.find(item=>item.id===data.id);
    if (!plan || view?.action!==data.action) return stale;
    const {link,token,capture,id,install,entry,root,fix}=plan;
    const {artifact,generation}=install;
    const affected=data.action==='link';
    const {signal}=lease.controller;
    const ticket=revalidationTicket.parse({
        version:1,id,revision:link.revision,token,capture,request:lease.generation,
        expires:Math.min(plan.expires,lease.deadline),source:link.source,evidence:hash([link,entry.release]),
        permission:hash([plan.scope,data.inspection,data.request,view.authorization,data.action]),
        verification:link.oracle,environment:controlEnvironment(artifact),
    });
    const current=()=>!signal.aborted && active() && checked.environmentCurrent() &&
        installation(root)?.generation===generation && Date.now()<ticket.expires;
    const authorized=receipt=>receipt.review===link.review && current();
    // Both read locks live through the synchronous spawn. Neither database
    // is locked while waiting for the child or for developer interaction.
    const started=Date.now();
    const running=withPublication(fix,root,receipt=>authorized(receipt) &&
        session.startRelease(plan,()=>measureRelease(root,data.files,{signal,current})));
    if (!running) return stale;
    const report=await running;
    const elapsed=Date.now()-started;
    if (lease.cancelled) return {cancelled:true};
    if (!current()) return stale;
    const fresh=await check();
    if (lease.cancelled) return {cancelled:true};
    if (!fresh?.plans?.has(id) || !current()) return stale;
    const authentic=takeExecution(report,signal);
    const passed=authentic && elapsed>=0 && elapsed<3000 && measuredControl(report,expected(link,artifact,affected));
    if (!passed && affected)
        return {error:'Could not verify both the original failure and the workaround. No release was linked.'};
    const measurement={request:ticket.request,at:Date.now(),ticket:hash(ticket),installation:generation,artifact,report};
    let record;
    if (affected) record={...link,status:'linked',affected:measurement};
    else if (passed) record={...link,status:'retired',affected:entry.release.affected,latest:measurement};
    else record={...link,status:'unresolved',affected:entry.release.affected,
        unresolved:elapsed>=3000?'timeout':report?.status==='failed'?'failed':'incomplete'};
    return withPublication(fix,root,receipt=>authorized(receipt) && session.saveRelease(plan,record,current)) || stale;
}
