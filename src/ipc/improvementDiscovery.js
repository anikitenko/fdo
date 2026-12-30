import {randomUUID} from 'node:crypto';
import {publishReviewedReport, recordSelection} from './feedbackPublication';
import {dialog} from 'electron';
import {revisionOf} from '../utils/ai/gateway/repairHistory';
import {outcomeFiles} from '../utils/persistence/repairOutcomes';
import {discoveryCommands, updateDiscovery} from '../utils/persistence/improvementReview';
import {buildImprovementReport, improvementFingerprint, reconcileImprovementReport, saveImprovementReport}
    from '../utils/persistence/improvementReport';

const commands = discoveryCommands(outcomeFiles);
const stale = {error:'Memory changed in another operation. Reload before editing.'};

// This nonce is a correlation key for one editor, not dispatch authority.
// Only the host holds the projected input digest and exact approved bytes.
function snapshot(query, result, environment, discovery) {
    return revisionOf([query.files,query.assistantId,query.repairPolicy,environment,discovery,result]);
}

export function offerDiscovery(owner, query, result, environment, discovery, lifetime, frame) {
    if (!discovery || result.error) {
        delete owner.discovery;
        return result;
    }
    const inspection = randomUUID();
    owner.discovery = {inspection, lifetime, frame, stamp:snapshot(query,result,environment,discovery)};
    return {...result,inspection};
}

function selection(candidate, manual) {
    if (!candidate || candidate.dismissed || candidate.snoozeUntil > Date.now()) return;
    if (!manual && !candidate.included) return;
    const roots = manual ? candidate.roots.filter(r => r.id === manual) : candidate.roots;
    if (!roots.length) return;
    const versions = candidate.versions.filter(v => v.cases.some(c => roots.some(r => r.id === c.id)));
    // A single-case report cannot claim checks measured on sibling cases.
    return {...candidate, versions, roots, manual:!!manual,
        ...(manual && {validations:candidate.rootChecks[manual],recoveries:candidate.recoveries.filter(r => r.id === manual)})};
}

function draftReport(binding, input, candidate) {
    const previous = binding.preview;
    if (input.draft && (previous?.key !== input.draft || previous.id !== input.id || previous.completed))
        return stale;
    const manual = input.manual ?? (input.draft ? previous.manual : undefined);
    const selected = selection(candidate,manual);
    if (!selected) return stale;
    if (previous?.partial) {
        if (previous.id !== input.id || previous.manual !== manual)
            return {error:'A file was written for another selection. Check that report before preparing a new one.'};
        return {...previous.response,...previous.partial};
    }
    const signature = revisionOf([input.id,manual,input.edits || {}]);
    if (previous?.signature === signature) return previous.response;
    if (input.draft && previous.manual !== manual) return stale;
    let report;
    try {
        report = buildImprovementReport(selected,input.edits,input.draft ? previous.report : undefined);
    } catch (error) {
        return {error:error.message};
    }
    const key = randomUUID();
    const response = {draft:key, report, fingerprint:improvementFingerprint(report)};
    binding.preview = {key, report, id:input.id, manual, signature, response};
    return response;
}

// Called only after checking the owner, document, frame and inspection.
// Detach the offer before starting a worker read. A later projection can
// reject the action but can never restore its former authority.
export function beginPublication(binding, command) {
    const parsed = commands.safeParse(command);
    if (!parsed.success) return {response:stale};
    const data = parsed.data;
    const offer = binding.busy ? binding.executing : binding.publication;
    const cancel = data.action === 'cancel';
    const replace = data.action === 'prepare';
    const expected = replace ? data.replaces : data.approval;
    if (expected && expected !== offer?.approval) return {response:stale};
    if (offer && (data.id !== offer.id || data.reportId !== offer.reportId || data.token !== offer.token))
        return {response:stale};
    if (binding.busy) {
        if (!offer || (!cancel && !replace)) return {response:{error:'A review is in progress.'}};
        if (offer.dispatched) return {response:{error:'Already dispatched. Check publication status before another action.'}};
        offer.retired = true;
        return {response:cancel ? {cancelled:true} : {error:'Prior approval retired. Prepare a new preview after the current check finishes.'}};
    }
    delete binding.publication;
    return {parsed,offer};
}

export async function actOnDiscovery({command, owner, win, scope, session, current, project, publication}) {
    const parsed = publication?.parsed ?? commands.safeParse(command);
    if (!parsed.success) return {error:'Invalid review or draft. Check the selected evidence and field lengths.'};
    const data = parsed.data;
    const binding = owner.discovery;
    const executing = data.action === 'execute' ? publication?.offer : undefined;
    const active = () => !executing?.retired && binding && owner.discovery === binding && binding.inspection === data.inspection && current();
    if (!active() || binding.busy) return stale;
    const query = {op:'memoryEvolution',files:data.files,assistantId:data.assistantId,repairPolicy:data.repairPolicy};
    const check = async () => {
        const {result,environment,discovery,environmentCurrent} = await project(query);
        if (!discovery || result.error || result.token !== data.token ||
            snapshot(query,result,environment,discovery) !== binding.stamp) return;
        return {result, discovery, environmentCurrent, candidate:result.candidates.find(c => c.id === data.id)};
    };
    binding.busy = true;
    binding.executing = executing;
    if (!publication) delete binding.publication;
    try {
        const checked = await check();
        if (!active() || !checked) return stale;
        const {result,discovery,candidate} = checked;
        if (data.op === 'improvementSettings' || data.op === 'improvementReview') {
            const document = updateDiscovery(discovery,result.candidates,data);
            if (!document) return stale;
            const expires = Math.min(Number.MAX_SAFE_INTEGER,...result.candidates.map(c => c.expiry));
            return await session.saveDiscovery(scope,data.token,document,expires);
        }
        if (!discovery.sharing || !candidate) return stale;
        if (data.op === 'improvementPublication') {
            if (data.action === 'cancel') return {cancelled:true};
            const response = await publishReviewedReport(data,binding,executing,discovery,candidate,selection,
                () => active() && checked.environmentCurrent());
            return active() ? response : stale;
        }
        if (data.op === 'improvementDraft') return draftReport(binding,data,candidate);
        const preview = binding.preview;
        if (!preview || preview.key !== data.draft || preview.id !== data.id) return stale;
        if (preview.completed) return preview.completed;
        const onSave = db => recordSelection(db,preview.report,discovery,selection(candidate,preview.manual),preview.manual);
        const finish = result => {
            if (result.partial) {
                preview.partial = {...result,recovery:randomUUID()};
                return preview.partial;
            }
            delete preview.partial;
            preview.completed = result;
            return result;
        };
        if (preview.partial) {
            // Replaying the file approval must never start a second export
            // or silently authorize a store-only retry.
            if (!data.recovery) return preview.partial;
            if (data.recovery !== preview.partial.recovery || !selection(candidate,preview.manual)) return stale;
            return finish(reconcileImprovementReport(preview.report,onSave));
        }
        if (data.recovery) return stale;
        const choice = await dialog.showSaveDialog(win, {
            title:'Export reviewed report and save in local Developer Feedback',
            defaultPath:'feedback-'+preview.report.id+'.json', filters:[{name:'JSON',extensions:['json']}],
        });
        if (choice.canceled || !choice.filePath) return {cancelled:true};
        // The native picker may have been open across a peer edit, expiry,
        // permission change or another review. No await after the final gate.
        if (!active()) return stale;
        const final = await check();
        if (!active() || !final || !selection(final.candidate,preview.manual)) return stale;
        try {
            return finish(saveImprovementReport(preview.report,choice.filePath,undefined,onSave));
        } catch {
            return {error:'Export failed. Choose a new JSON file and check the private feedback directory. Your draft is still available.'};
        }
    } finally {
        delete binding.executing;
        binding.busy = false;
    }
}
