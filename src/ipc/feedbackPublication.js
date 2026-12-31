import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {revisionOf} from '../utils/ai/gateway/repairHistory';
import {encryptDiagnostic, decryptDiagnostic} from '../utils/persistence/osProtection';
import {details, feedbackDirectory, feedbackIdentity, withStore} from '../../services/feedback/store.mjs';
import {bindPublicationAliases, publication, publicationStatus} from '../../services/feedback/publications.mjs';
import {issuePreview, linkIssue, lookupIssues, reconcileIssue, reviewRequired, submitIssue}
    from '../../services/feedback/github.mjs';

const destinations = ['anikitenko/fdo','anikitenko/fdo-sdk'];
const expired = {error:'Approval expired or the selected evidence changed. Inspect the report again.'};
const unavailable = {error:'Check the saved report ID, feedback profile, evidence and current review.'};

export function selection(candidate, manual) {
    if (!candidate || candidate.dismissed || candidate.snoozeUntil > Date.now()) return;
    if (!manual && !candidate.included) return;
    const roots = manual ? candidate.roots.filter(r => r.id === manual) : candidate.roots;
    if (!roots.length) return;
    const versions = candidate.versions.filter(v => v.cases.some(c => roots.some(r => r.id === c.id)));
    // A single-case report cannot claim checks measured on sibling cases.
    return {...candidate, versions, roots, manual:!!manual,
        ...(manual && {validations:candidate.rootChecks[manual],recoveries:candidate.recoveries.filter(r => r.id === manual)})};
}

// An encrypted local receipt binds the portable report to its actual source.
// Neither this receipt nor the internal family alias enters the issue payload.
export function selectionReceipt(report,profile,discovery,selected,manual) {
    const {scope,capture} = discovery;
    const {id,cause,severity,reviewed,threshold,versions,roots,contrary,recoveries,validations} = selected;
    const ids = rows => rows.map(row=>row.id).sort();
    const stamp = revisionOf([report,profile,scope,capture,id,cause,severity,reviewed,threshold,manual,
        versions.map(v=>[v.key,v.stamp]).sort(),ids(roots),ids(contrary),ids(recoveries),[...validations].sort()]);
    return {version:1,manual,stamp};
}

export function recordSelection(db,report,discovery,selected,manual) {
    const profile = feedbackIdentity(db);
    const family = revisionOf(['local-family-v1',profile,discovery.scope,selected.seed]);
    const payload = selectionReceipt(report,profile,discovery,selected,manual);
    const existing = db.prepare('SELECT * FROM desktop_receipts WHERE reportId=?').get(report.id);
    if (existing) {
        if (existing.family !== family || decryptDiagnostic(existing.payload).stamp !== payload.stamp)
            throw Error('The local selection differs.');
        return;
    }
    db.prepare('INSERT INTO desktop_receipts(reportId,family,payload) VALUES(?,?,?)')
        .run(report.id,family,encryptDiagnostic(payload));
    bindPublicationAliases(db,report.id);
}

function inspect(db,id,discovery,candidate,selection) {
    const stored = db.prepare('SELECT payload FROM desktop_receipts WHERE reportId=?').get(id);
    if (!stored) return;
    const {version,manual,stamp} = decryptDiagnostic(stored.payload);
    const selected = selection(candidate,manual);
    if (version !== 1 || !selected || selected.expiry <= Date.now()) return;
    const data = details(db,id);
    const {report,status,revision} = data;
    if (selectionReceipt(report,feedbackIdentity(db),discovery,selected,manual).stamp !== stamp) return;
    const reason = reviewRequired(data);
    const issues = destinations.map(repo=>publicationStatus(publication(db,id,repo),report)).filter(Boolean);
    return {report,status,revision,eligible:!reason,reason,issues,connected:!!process.env.FDO_FEEDBACK_GITHUB_TOKEN};
}

async function execute(store,data,offer,token,current,eligible) {
    const {repo,purpose,number,reportId:id} = data;
    const guard = {approval:offer.digest,current,eligible};
    // The writer calls this synchronously under its final eligibility
    // check. Once fetch is invoked we must preserve any pending intent.
    const dispatch = (url,options) => {
        offer.dispatched = true;
        return fetch(url,options);
    };
    if (purpose === 'submit') return submitIssue(store,id,repo,offer.digest,token,dispatch,guard);
    if (purpose === 'lookup') return lookupIssues(store,id,repo,token,dispatch,guard);
    const verify = purpose === 'link' ? linkIssue : reconcileIssue;
    return verify(store,id,repo,number,token,dispatch,guard);
}

// The D.1 document owns at most one short-lived, single-use approval offer.
// A renderer can select a destination, never provide issue content or a token.
export async function publishReviewedReport(data,binding,offer,discovery,candidate,selection,active) {
    const {action,repo,purpose,number,reportId:id} = data;
    const route = revisionOf([data.id,id,repo,purpose,number]);
    const token = process.env.FDO_FEEDBACK_GITHUB_TOKEN;
    if (action === 'execute' && (!token || offer?.approval !== data.approval || offer.route !== route ||
        offer.permission !== revisionOf(token) || Date.now() >= offer.expires)) return expired;
    const directory = feedbackDirectory();
    if (!fs.existsSync(path.join(directory,'feedback.sqlite'))) return unavailable;
    const open = fn => withStore(directory,fn,{existing:true});
    const store = fn => open(db=>{
        const record = inspect(db,id,discovery,candidate,selection);
        if (!record) return unavailable;
        if (action !== 'inspect' && !record.eligible) return {error:record.reason};
        return fn(db,record);
    });
    if (action === 'inspect') return store((db,record)=>record);
    if (action === 'prepare') {
        let preview;
        try {
            preview = store(db=>issuePreview(db,id,repo,purpose,number));
        } catch {
            return purpose === 'reconcile' ? {error:'Check the pending submission using its original report and reviewed payload.'} : unavailable;
        }
        if (preview.error) return preview;
        if (['submit','link'].includes(purpose) && preview.publication) return {publication:preview.publication};
        if (purpose === 'reconcile' && preview.publication?.state !== 'pending')
            return {error:'No matching pending submission. Inspect the report again.'};
        const approval = randomUUID();
        binding.publication = {id:data.id,reportId:id,token:data.token,route,approval,digest:preview.approval,permission:token && revisionOf(token),
            expires:Math.min(Date.now()+300000,candidate.expiry)};
        return {...preview,approval,expires:binding.publication.expires};
    }
    const current = () => active() && feedbackDirectory() === directory &&
        token === process.env.FDO_FEEDBACK_GITHUB_TOKEN && Date.now() < offer.expires;
    // A late POST receipt belongs to the original reservation even if a
    // review was revoked in flight. Only a new action requires live evidence.
    const eligible = db => inspect(db,id,discovery,candidate,selection)?.eligible;
    try {
        return await execute(open,data,offer,token,current,eligible);
    } catch (error) {
        if (!current()) return expired;
        // Never expose exception text, request headers or remote error bodies.
        if (purpose === 'submit') {
            const prior = store((db,record)=>publicationStatus(publication(db,id,repo),record.report));
            if (prior) return prior;
            if (/^GitHub rejected the request/.test(error.message))
                return {state:'rejected',message:'GitHub rejected the request. Check permissions and labels before reviewing again.'};
        }
        return {error:purpose === 'submit' ? 'Could not confirm submission. Inspect local status before trying again.' :
            'Could not verify this action. Check permissions, issue details and the latest report review.'};
    }
}
