import { createHash } from 'node:crypto';
import zlib from 'node:zlib';
import { details, feedbackIdentity } from './store.mjs';
import { publication, publicationStatus, reserve, complete, associate, release } from './publications.mjs';

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const validNumber = value => typeof value === 'string' && /^[1-9]\d{0,9}$/.test(value);
const payloadDigest = ({title,body,labels=[]}) => hash([title,body,[...labels].sort()]);
const api = 'https://api.github.com';
const pending = 'Submission outcome pending. Inspect the destination before reconciliation.';

export function reviewRequired({report,status,review,revision,reviews}) {
    if (report.category === 'security' || report.category === 'isolation' || report.sensitivity === 'private')
        return 'Use the private process in SECURITY.md';
    const last = reviews.at(-1);
    if (!['confirmed','accepted'].includes(status) || !review || last?.status !== status ||
        last.evidence !== review || revision < 1) return 'Maintainer review required';
}

export function issuePreview(db, id, repo, purpose='submit', number) {
    if (typeof repo !== 'string' || repo.length > 160 || !/^[a-z\d-]+\/[\w.-]+$/i.test(repo) ||
        ['.', '..'].includes(repo.split('/')[1])) throw Error('Invalid GitHub repository');
    const numbered = ['reconcile','link'].includes(purpose);
    if (numbered ? !validNumber(number) : number !== undefined || !['submit','lookup'].includes(purpose))
        throw Error('Invalid GitHub action or issue number');
    repo = repo.toLowerCase();
    const data = details(db,id);
    const reason = reviewRequired(data);
    if (reason) throw Error(reason);
    const {report,status,review,revision} = data;
    const prior = publication(db,id,repo);
    // Preserve the exact original marker when reconciling a regrouped report.
    const fingerprint = (purpose === 'lookup' || purpose === 'reconcile') && prior
        ? prior.fingerprint : data.fingerprint;
    const fields = {
        category: report.category,
        component: report.component,
        description: report.description,
        impact: report.impact,
        versions: report.versions,
        expected: report.expected,
        observed: report.observed,
        reproduction: report.evidence?.reproduction,
        errorCode: report.evidence?.errorCode,
        symbol: report.evidence?.symbol,
        improvement: report.suggestion,
        regression: report.regressionTest,
        fingerprint,
    };
    const body = Object.entries(fields)
        .filter(([, v]) => v !== undefined)
        .map(
            ([k, v]) =>
                k + '\n\n    ' + (typeof v === 'string' ? v : JSON.stringify(v)).replace(/\n/g, '\n    '),
        )
        .join('\n\n');
    const labels = {
        'sdk-bug': 'bug',
        'core-defect': 'bug',
        'runtime-defect': 'bug',
        'documentation-gap': 'documentation',
        'documentation-error': 'documentation',
        feature: 'enhancement',
        'sdk-capability': 'enhancement',
    };
    const label = labels[report.category];
    const issueLabels = [...(repo.toLowerCase() === 'anikitenko/fdo' ? ['dev-feedback'] : []), ...(label ? [label] : [])];
    const payload = {title:report.title,body,...(issueLabels.length ? {labels:issueLabels} : {})};
    if (purpose === 'reconcile' && prior?.state === 'pending' &&
        (prior.reportId !== id || prior.reportDigest !== hash(report) || prior.digest !== payloadDigest(payload)))
        throw Error('Reconciliation requires the original report and approved payload.');
    const destination = 'https://github.com/' + repo + '/issues';
    const method = purpose === 'submit' ? 'POST' : 'GET';
    const query = purpose === 'lookup' ? 'repo:' + repo + ' is:issue in:body ' + fingerprint : undefined;
    const endpoint = query ? api+'/search/issues?'+new URLSearchParams({q:query,per_page:'10'})
        : api+'/repos/'+repo+'/issues'+(numbered ? '/'+number : '');
    const approval = hash(['github-api-v2',feedbackIdentity(db),purpose,method,endpoint,destination,payload,
        report,status,review,revision,data.reviews,data.fingerprint,
        purpose === 'submit' ? null : prior?.key]);
    return {destination,payload,approval,method,endpoint,repo,purpose,number,query,
        publication:publicationStatus(prior,report)};
}

function requireCurrent(guard) {
    if (guard.current && !guard.current()) throw Error('Permission or selection expired. Review again.');
}
function checked(db,id,repo,purpose,number,guard) {
    if (guard.eligible && !guard.eligible(db)) throw Error('Review the current evidence selection.');
    const preview = issuePreview(db,id,repo,purpose,number);
    if (preview.approval !== guard.approval)
        throw Error('Review the current preview and exact destination');
    requireCurrent(guard);
    return preview;
}

const maxResponseBytes = 2 * 1024 * 1024;

// Node Fetch uses permissive decompression and can return complete JSON even
// when a gzip trailer is missing. Keep the configured Undici transport and
// cancellation, but withhold Content-Encoding from Fetch for this GET only.
// Capture it out of band so no server-supplied header can assert raw access.
function wireReader(upstream) {
    const codings = [];
    // Hosts without Node's versioned dispatcher still negotiate identity.
    if (typeof upstream?.dispatch !== 'function') return {codings};
    const dispatcher = {
        dispatch(options, handler) {
            const onHeaders = handler.onHeaders;
            handler.onHeaders = function(status, headers, ...rest) {
                if (status !== 200) return onHeaders.call(this,status,headers,...rest);
                const filtered = [];
                for (let i=0;i<headers.length;i+=2) {
                    if (String(headers[i]).toLowerCase() === 'content-encoding')
                        codings.push(String(headers[i+1]).replace(/^[ \t]+|[ \t]+$/g,'').toLowerCase());
                    else filtered.push(headers[i],headers[i+1]);
                }
                return onHeaders.call(this,status,filtered,...rest);
            };
            return upstream.dispatch(options,handler);
        }
    };
    return {dispatcher,codings};
}

function decodeWire(bytes,coding) {
    const decode = coding === 'gzip' || coding === 'x-gzip' ? zlib.gunzipSync :
        coding === 'deflate' ? zlib.inflateSync : undefined;
    if (!decode) return;
    // Default Z_FINISH validates the trailer. Reject unconsumed input too.
    const {buffer,engine} = decode(bytes,{info:true,maxOutputLength:maxResponseBytes});
    if (engine.bytesWritten === bytes.length) return buffer;
}

async function responseJson(response, representation) {
    // Search and issue responses may contain long third-party discussions.
    // Bound real network reads and never relay remote prose or error bodies.
    if (!response.body?.getReader) return response.json();
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
        const {value,done} = await reader.read();
        if (done) break;
        size += value.length;
        if (size > maxResponseBytes) {
            await reader.cancel();
            throw Error('GitHub response too large');
        }
        chunks.push(Buffer.from(value));
    }
    if (representation?.length !== undefined && size !== representation.length) return null;
    const wire = Buffer.concat(chunks);
    const bytes = representation?.coding ? decodeWire(wire,representation.coding) : wire;
    if (!bytes) return null;
    return JSON.parse(representation ? new TextDecoder('utf-8',{fatal:true}).decode(bytes) : bytes.toString('utf8'));
}
function headers(token) {
    return {Authorization:'Bearer '+token,Accept:'application/vnd.github+json','User-Agent':'FDO-Developer-Feedback'};
}
function issueURL(issue,repo,number) {
    if (!issue || typeof issue !== 'object' || !validNumber(String(issue.number)) || typeof issue.number !== 'number' ||
        'pull_request' in issue || (number && String(issue.number) !== number)) return;
    const url = 'https://github.com/'+repo+'/issues/'+issue.number;
    if (typeof issue.repository_url === 'string' && typeof issue.html_url === 'string' &&
        issue.repository_url.toLowerCase() === api+'/repos/'+repo && issue.html_url?.toLowerCase() === url)
        return url;
}
function matches(issue,digest) {
    if (typeof issue.title !== 'string' || typeof issue.body !== 'string' || !Array.isArray(issue.labels)) return false;
    const labels = issue.labels.map(label=>typeof label === 'string' ? label : label?.name);
    return labels.every(label=>typeof label === 'string') &&
        payloadDigest({title:issue.title,body:issue.body,labels}) === digest;
}

// The existing API writer is the only code path that creates a GitHub issue.
// A committed intent must survive interruption before, during or after fetch.
export async function submitIssue(store,id,repo,approval,token,request=fetch,guard={}) {
    if (!approval) throw Error('Review the current preview and exact destination');
    guard = {...guard,approval};
    const {preview,entry,known,profile} = store(db=>{
        const preview = checked(db,id,repo,'submit',undefined,guard);
        const known = preview.publication;
        if (known && !known.url) throw Error(pending);
        if (known) return {preview,known};
        if (!token) throw Error('Set FDO_FEEDBACK_GITHUB_TOKEN for this operation');
        const entry = reserve(db,id,preview.repo,{approval,digest:payloadDigest(preview.payload)});
        return {preview,entry,profile:feedbackIdentity(db)};
    });
    if (known) return {...known,created:false};

    // Re-read after COMMIT, before the physical POST. No asynchronous gap
    // between the final host check and invocation of the transport.
    const originalStore = fn => store(db=>{
        if (feedbackIdentity(db) !== profile) throw Error(pending);
        return fn(db);
    });
    const releaseUnsent = () => {
        try {
            return originalStore(db=>release(db,entry.key));
        } catch {
            return false;
        }
    };
    const options = {
        method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
        headers:{...headers(token),'Content-Type':'application/json'},
        body:JSON.stringify(preview.payload),
    };
    let started = false, delivery;
    try {
        originalStore(db=>{
            const current = publication(db,id,preview.repo);
            if (current?.key !== entry.key || current.state !== 'pending') throw Error(pending);
            checked(db,id,repo,'submit',undefined,guard);
            // Serialize the start of the request with review/revoke, never
            // hold a SQLite transaction across a network await.
            started = true;
            delivery = Promise.resolve(request(preview.endpoint,options)).catch(()=>null);
        });
    } catch (error) {
        if (started || !releaseUnsent()) throw Error(pending);
        throw error;
    }
    const response = await delivery;
    if (!response) throw Error(pending);
    // Only explicit GitHub non-creation responses release this exact key.
    if ([401,403,404,422,429].includes(response.status)) {
        if (!releaseUnsent()) throw Error(pending);
        throw Error('GitHub rejected the request (HTTP '+response.status+'). Review permissions and labels.');
    }
    if (response.status !== 201) throw Error('GitHub HTTP '+response.status+'. '+pending);
    let issue;
    try {
        issue = await responseJson(response);
    } catch {
        throw Error(pending);
    }
    const url = issueURL(issue,preview.repo);
    if (!url || !matches(issue,entry.digest)) throw Error(pending);
    // A verified remote fact survives local revocation. Never use it to
    // initiate a follow-up request or attach it to a different reservation.
    let receipt;
    try {
        receipt = originalStore(db=>complete(db,entry.key,url,'submitted'));
    } catch {
        throw Error(pending);
    }
    requireCurrent(guard);
    return {url,state:'submitted',created:true,...(receipt.associatedUrl && {associatedUrl:receipt.associatedUrl})};
}

async function readRemote(preview,token,request) {
    if (!token) return null;
    let response;
    try {
        // Constructing Headers also initializes Node's lazy Fetch globals.
        const outgoing = new Headers(headers(token));
        outgoing.set('Accept-Encoding','identity');
        const {dispatcher,codings} = wireReader(globalThis[Symbol.for('undici.globalDispatcher.1')]);
        response = await request(preview.endpoint,{method:'GET',redirect:'error',dispatcher,
            signal:AbortSignal.timeout(10000),headers:outgoing});
        if (!response.ok || response.status !== 200) return null;
        const metadata = new Headers(response.headers);
        if (metadata.has('content-range') || /^multipart\/byteranges/i.test(metadata.get('content-type'))) return null;
        // A transport that replaced the dispatcher may have decoded the body.
        // Only identity is verifiable in that case.
        if (codings.length > 1 || (metadata.get('content-encoding')?.toLowerCase() ?? 'identity') !== 'identity') return null;
        const coding = codings[0] ?? 'identity';
        if (!['identity','gzip','x-gzip','deflate'].includes(coding)) return null;
        const declared = metadata.get('content-length');
        const length = declared === null ? undefined : Number(declared);
        if (declared !== null && (!/^\d+$/.test(declared) || !Number.isSafeInteger(length) || length === 0)) return null;
        if (length > maxResponseBytes || ((coding !== 'identity' || declared !== null) && !response.body?.getReader)) return null;
        return await responseJson(response, {length,coding:coding === 'identity' ? undefined : coding});
    } catch {
        // Transport diagnostics can include credentials or private URLs.
    } finally {
        // Stop receiving rejected representations, including oversized ones.
        if (response?.body && !response.bodyUsed && !response.body.locked)
            response.body.cancel?.().catch(()=>{});
    }
    return null;
}

export async function lookupIssues(store,id,repo,token,request=fetch,guard={}) {
    const {preview,reading} = store(db=>{
        const preview = checked(db,id,repo,'lookup',undefined,guard);
        return {preview,reading:readRemote(preview,token,request)};
    });
    const result = await reading;
    store(db=>checked(db,id,repo,'lookup',undefined,{...guard,approval:preview.approval}));
    if (!Array.isArray(result?.items) ||
        result.items.some(item=>!Number.isSafeInteger(item?.number) || item.number <= 0) ||
        (result.incomplete_results !== undefined && typeof result.incomplete_results !== 'boolean') ||
        (result.total_count !== undefined && (!Number.isSafeInteger(result.total_count) || result.total_count < 0)))
        throw Error('GitHub search failed. Check connectivity and permissions.');
    const total = result.total_count ?? null;
    const candidates = result.items.slice(0,10)
        .filter(i=>!('pull_request' in i) &&
            (!i.repository_url || typeof i.repository_url === 'string' && i.repository_url.toLowerCase() === api+'/repos/'+preview.repo))
        .map(i=>preview.destination+'/'+i.number);
    return {state:'lookup',candidates,total,incomplete:result.incomplete_results !== false,
        truncated:total === null || total > candidates.length || result.items.length > candidates.length,
        message:'Suggestions only. Empty results cannot rule out an existing issue.'};
}

async function verifyIssue(store,id,repo,number,token,request,guard,purpose) {
    const linking = purpose === 'link';
    const {preview,reading} = store(db=>{
        const view = checked(db,id,repo,purpose,number,guard);
        if (linking && view.publication) throw Error('An existing reservation cannot be replaced.');
        if (!linking && !view.publication) throw Error('No matching pending reservation');
        return {preview:view, reading:view.publication?.url ? undefined : readRemote(view,token,request)};
    });
    if (preview.publication?.url) return {...preview.publication,created:false};
    const issue = await reading;
    if (!issue) throw Error('GitHub read failed. Check connectivity and permissions.');
    const url = issueURL(issue,preview.repo,number);
    if (!url) throw Error('Could not verify the repository and issue number.');
    return store(db=>{
        checked(db,id,repo,purpose,number,{...guard,approval:preview.approval});
        if (linking) {
            // User-selected corroboration. No assertion of content equality.
            associate(db,id,preview.repo,url,{approval:preview.approval,digest:payloadDigest(preview.payload)});
        } else {
            const row = publication(db,id,preview.repo);
            if (row?.state !== 'pending' || row.reportId !== id || !row.digest || !matches(issue,row.digest))
                throw Error('Approved issue content could not be verified. Keep the reservation pending.');
            complete(db,row.key,url,'associated');
        }
        return {url,state:'associated',created:false};
    });
}
export function reconcileIssue(store,id,repo,number,token,request=fetch,guard={}) {
    return verifyIssue(store,id,repo,number,token,request,guard,'reconcile');
}
export function linkIssue(store,id,repo,number,token,request=fetch,guard={}) {
    if (!guard.approval) throw Error('Review the issue link first');
    return verifyIssue(store,id,repo,number,token,request,guard,'link');
}
