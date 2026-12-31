import {releaseProjection} from './releaseChecks';
import {actOnDiscovery,beginReleaseCheck,beginPublication,offerDiscovery} from './improvementDiscovery';
import {checkIssueReceipt,currentLessonReceipt,readContract} from '../utils/ai/gateway/independentVerification';
import {verifiedRepair,targetEvidence} from '../utils/ai/gateway/verifiedLessons';
import {revisionOf} from '../utils/ai/gateway/repairHistory';
import {workspaceRevision} from '../utils/ai/gateway/coreTasks';
import {skillRevisions} from '../utils/persistence/memoryDependencies';
import {boundGatewayWorkspace,boundPluginIssues} from './pluginIssues';
import {gatewayTasks} from '../utils/ai/gateway/aiGateway';
import {repairOwner} from '../utils/ai/gateway/repairTasks';
import {boundEvidenceRevision} from './pluginIssueEvidence';
import {app, BrowserWindow, ipcMain} from 'electron';
import path from 'node:path';
import {getHostPluginNodeModulesPath} from '../utils/plugins/runtime/pluginRuntimeBundle';
import {installedSdkKnowledgeIdentity} from '../utils/sdk/installedAuthoringContracts';
import {createHash} from 'node:crypto';
import {AiCodingAgentChannels} from './channels';
import {editorSender} from './workspaceGit';
import {draftMemoryScope, openCodingMemory} from '../utils/persistence/codingMemory';
import {checkPublishingWorkspace} from '../utils/plugins/publishing/publishingWorkspace';
import {evidenceJournal, guideDigest} from '../utils/persistence/evidenceLineage';
import {proposeGuidance} from '../utils/ai/gateway/guidanceProposals';
import {selectedCodexSkills} from '../utils/ai/codex/codexSkills';
import {createInstalledSdkValidator} from '../utils/sdk/installedSdkValidation';

const owners = new WeakMap();
let memory, editorEntry;

// Resolve the same frame-bound scope for the gateway and the memory panel.
// A renderer-supplied workspace name is never a read capability.
export function editorContextAccess(event) {
    if (!memory || !event.senderFrame) return;
    const win = BrowserWindow.fromWebContents(event.sender);
    const owner = owners.get(win);
    const version = owner?.version;
    const sourceVersion=owner?.sourceVersion;
    const current = () => !!owner && owners.get(win) === owner && !win.isDestroyed() && owner.version === version
        && editorSender(event, win, editorEntry) && event.senderFrame.url === owner.url;
    if (!current()) return;
    const workspace='sandbox_'+owner?.id;
    function generation(assistantId, capture) {
        if (!assistantId || !capture || !current()) return;
        const skills = assigned(assistantId);
        if (skills) return {skills:revisionOf(skillRevisions(skills)), owner:revisionOf([assistantId,capture])};
    }
    return {owner, current, currentSource: () => owner.sourceVersion === sourceVersion, generation, async remember(task,before,proposal,assistantId,assisted,capture) {
        if (!capture || !current() || task.workspace!==workspace || !assistantId) return;
        const {repair}=task;
        const scope=await owner.scope;
        if (!scope || (await memory(scope,{op:'captureState'}))?.capture!==capture || !current()) return;
        const proof=verifiedRepair({repair,before,proposal,assisted,config:readContract(app.getPath('userData'),workspace)});
        const stamp=generation(assistantId,capture);
        if (!proof || !stamp || proof.generation.skills!==stamp.skills ||
            repair.flow.presented.response.generation.owner!==stamp.owner) return;
        owner.proofs.set(task.id,{assistantId,capture,proof});
        if (owner.proofs.size>64) owner.proofs.delete(owner.proofs.keys().next().value);
    }, dispatch(key, capture, trace) {
        if (current()) owner.journal.dispatch(key, capture, trace);
    }, async library(token, lookup) {
        const scope = await owner.scope;
        if (!scope || !current()) return;
        if (lookup.verifiedOnly) {
            const config=()=>readContract(app.getPath('userData'),workspace);
            const target=targetEvidence(lookup.files,lookup.targets,config(),lookup.verifiedOnly);
            const {assistantId,state}=lookup;
            const skills=assistantId && assigned(assistantId);
            if (!target || !skills) return;
            const stamp=revisionOf(skillRevisions(skills));
            lookup={...lookup,skills,verifiedTarget:{...target,current:workspaceRevision(lookup.files)},
                currentTarget:()=>current() && owner.sourceVersion===sourceVersion && config().revision===target.contract &&
                    generation(assistantId,state.capture)?.skills===stamp};
        }
        const result = await memory.library(scope, token, lookup);
        if (current()) return result;
    }, async read() {
        const scope = await owner.scope;
        if (!scope || !current()) return;
        const state = await memory(scope, {op: 'read'});
        if (current()) return state;
    }};
}

// Clear only derived displays. Peer edits do not change the receiving
// editor's permissions, cancel its unrelated work or open another read.
function notifyInspection(win, owner) {
    if (owners.get(win) === owner && !win.isDestroyed() && win.webContents.getURL() === owner.url) {
        owner.hasInspection = false;
        win.webContents.send(AiCodingAgentChannels.MEMORY_CHANGED, 'inspection');
    }
}

function invalidatePeerViews(win, id, scope) {
    for (const other of BrowserWindow.getAllWindows()) {
        const peer = owners.get(other);
        if (other === win || peer?.id !== id || other.isDestroyed()) continue;
        if (peer.key === scope) notifyInspection(other, peer);
        // Coalesce pending notifications until the exact key is known.
        else if (peer.key === undefined) (peer.pendingViews ??= new Set()).add(scope);
    }
}

// Bind once at window creation. The renderer cannot select a plugin by
// supplying a different name, navigating its hash or passing a workspace ID.
export function bindCodingMemory(win, url, plugin, fresh = false) {
    owners.get(win)?.unbind();
    const id = plugin ? plugin.id : win.__fdoPluginId;
    if (!id || typeof id !== 'string' || (plugin && !plugin.home)) return;
    const hash = parts => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
    const generation = plugin
        ? plugin.editorWorkspaceId || hash(['installed', id, plugin.home])
        : draftMemoryScope(hash(['sandbox', id]), fresh);
    const scope = Promise.resolve(generation).then(key => key && hash(['editor', id, key]));
    const contents = win.webContents;
    const owner = {id, generation, scope, proofs:new Map(),sourceVersion:0,journal: evidenceJournal(), version: 0, url: new URL(url).href};
    // Electron can reuse the main frame and URL across a reload. Retire
    // offers at navigation start and again at commit for reads in between.
    const replaceDocument = () => {
        owner.document = Symbol();
        owner.hasInspection = false;
        owner.discovery?.checking?.controller.abort();
        delete owner.discovery;
    };
    replaceDocument();
    const navigating = details => {
        if (details.isMainFrame && !details.isSameDocument) replaceDocument();
    };
    scope.then(key => {
        owner.key = key;
        if (key && owner.pendingViews?.has(key)) notifyInspection(win, owner);
        delete owner.pendingViews;
    });
    function invalidate(drop) {
        const cancel = key => {
            if (!key) return;
            if (drop) {
                memory?.invalidate(key);
                invalidatePeerViews(win, id, key);
            }
            else {
                // A portal can keep the same React tree across redocking.
                // Clear any displayed opportunity when its inspection retires.
                for (const editor of BrowserWindow.getAllWindows()) {
                    const peer = owners.get(editor);
                    if (peer?.key === key && peer.discovery) notifyInspection(editor, peer);
                }
                memory?.cancelInspections(key);
            }
        };
        if (owner.key) cancel(owner.key);
        else scope.then(cancel);
    }
    const changed = () => invalidate(false);
    // The companion is a portal of this editor. Its own frame never gains
    // authority. Detach/redock must retire reads from the old surface.
    const detach = (child, details) => {
        if (details.frameName !== 'fdo-ai-assistant') return;
        changed();
        child.once('closed', () => { if (owners.get(win) === owner) changed(); });
    };
    owner.unbind = () => {
        owners.delete(win);
        delete owner.pendingViews;
        owner.discovery?.checking?.controller.abort();
        delete owner.discovery;
        memory?.cancelReservations(owner);
        invalidate(true);
        win.removeListener?.('closed', owner.unbind);
        win.removeListener?.('fdo-memory-evidence-changed', changed);
        contents.removeListener?.('did-create-window', detach);
        contents.removeListener?.('did-start-navigation', navigating);
        contents.removeListener?.('did-navigate', replaceDocument);
        contents.removeListener?.('render-process-gone', replaceDocument);
    };
    owners.set(win, owner);
    win.once?.('closed', owner.unbind);
    win.on?.('fdo-memory-evidence-changed', changed);
    contents.on?.('did-create-window', detach);
    contents.on?.('did-start-navigation', navigating);
    contents.on?.('did-navigate', replaceDocument);
    contents.on?.('render-process-gone', replaceDocument);
}

// Only a bound editor can carry its opaque workspace ID into a host registration.
// Never take this ID from the submitted manifest, metadata or renderer payload.
export async function editorWorkspaceId(event, name) {
    if (!event.senderFrame || event.senderFrame !== event.sender?.mainFrame) return;
    const win = BrowserWindow.fromWebContents(event.sender);
    const owner = owners.get(win);
    if (owner && owner.id === name && win.webContents === event.sender && owner.url === event.senderFrame.url) {
        return owner.generation;
    }
}

function assigned(assistantId) {
    try {
        const {settings} = require('../utils/persistence/store');
        return selectedCodexSkills(settings.get('ai.codexSkills', []), assistantId);
    } catch { return null; }
}

// Use the same opaque assistant identity as the protected repair. The
// originating assistant and its assignments never enter a recipient prompt.
function assignmentSnapshot() {
    const {settings} = require('../utils/persistence/store');
    const catalog = structuredClone(settings.get('ai.codexSkills', []));
    const ids = new Map();
    for (const skill of catalog) {
        if (!skill.enabled) continue;
        for (const id of skill.assistantIds) ids.set(revisionOf(id), id);
    }
    return key => ids.has(key) ? skillRevisions(selectedCodexSkills(catalog, ids.get(key))) : [];
}

// Snapshot byte identity, not a cached validator verdict. The projection
// itself validates the selected files against the live SDK and assignments.
function inspectionEnvironment() {
    const root = path.join(getHostPluginNodeModulesPath(), '@anikitenko/fdo-sdk');
    const sdk = installedSdkKnowledgeIdentity(root, path.join(root, 'dist'));
    const assignments = assignmentSnapshot();
    return ids => revisionOf([sdk, [...ids].map(id => assignments(revisionOf(id)))]);
}

// A revoke/restore pair during execution is still a revocation. Compare
// only the selected assistant, including changes that precede a worker reply.
function watchReleaseAssignment({lease,parsed}) {
    const {settings} = require('../utils/persistence/store');
    const key = catalog => revisionOf(skillRevisions(selectedCodexSkills(catalog,parsed.data.assistantId)));
    return settings.onDidChange?.('ai.codexSkills',(next,previous)=>{
        try { if (key(next)===key(previous)) return; }
        catch { /* Invalid assignments also retire this request. */ }
        lease.controller.abort();
    });
}

export function registerCodingMemory(entry, directory) {
    editorEntry = entry;
    function sdkIdentity(files) {
        try {
            const {fingerprint, sdkVersion} = createInstalledSdkValidator(files).capabilities;
            return {fingerprint, sdkVersion};
        } catch { return {fingerprint: null}; }
    }
    const services = {
        release:releaseProjection(app,directory),
        retireDiscovery(scope) {
            for (const win of BrowserWindow.getAllWindows()) {
                const peer = owners.get(win);
                if (peer?.key === scope) {
                    peer.discovery?.checking?.controller.abort();
                    delete peer.discovery;
                }
            }
        },
        validator: createInstalledSdkValidator,
        publish: checkPublishingWorkspace,
        host: () => app.getVersion(),
        skills: assigned,
        assignmentMatches: (key, expected) => revisionOf(assignmentSnapshot()(key)) === revisionOf(expected),
        sdkIdentity,
        sdk: files => sdkIdentity(files).fingerprint,
    };
    const session = openCodingMemory(directory, services);
    const lifetime = Symbol();
    memory = session;
    ipcMain.handle(AiCodingAgentChannels.MEMORY, async (event, command) => {
        const win = BrowserWindow.fromWebContents(event.sender);
        const owner = owners.get(win);
        const allowed = () => owner && owners.get(win) === owner && memory === session && !win.isDestroyed() && editorSender(event, win, entry)
            && event.senderFrame.url === owner.url;
        const denied = {error: 'Open this workspace in its desktop editor to manage memory.'};
        if (!allowed()) return denied;
        const document = owner.document;
        const frame = event.senderFrame;
        const sameDocument = () => document === owner.document && frame === win.webContents.mainFrame;
        const generation=owner.sourceVersion;
        const version=owner.version;
        const reservation = !owner.key && session.reserveInspection(owner, command?.op);
        let scope;
        try {
            scope = owner.key || await owner.scope;
        } finally {
            if (reservation) session.releaseReservation(reservation);
        }
        if (!scope) return {error: 'Local memory is unavailable. Reopen the editor to retry.'};
        if (!allowed()) return denied;
        if (reservation && reservation.retired.has(scope))
            return {error:'Memory changed in another operation. Reload before editing.'};
        if (command?.op === 'sourceChanged' || command?.op==='lessonSourceChanged') {
            owner.sourceVersion++;
            memory.invalidate?.(scope);
            invalidatePeerViews(win, owner.id, scope);
            if (command.op==='lessonSourceChanged') return {};
            owner.version++;
            return {};
        }
        if (command?.op === 'guidance') {
            const access = editorContextAccess(event);
            const state = await access?.read();
            if (!state || !access.current()) return denied;
            try {
                const proposal = proposeGuidance(command, state, services);
                owner.pendingGuide = undefined;
                if (proposal.reverse && !proposal.draftOnly && proposal.delta) {
                    const digest = guideDigest(command.files.find(f => f.path === proposal.path).content);
                    const source = state.entries.find(e => e.guides?.some(g => g.digest === digest));
                    if (source) {
                        proposal.sourceId = source.id;
                        owner.pendingGuide = {token: state.token, id: source.id, reverse: true,
                            revision: source.guides.find(g => g.digest === digest).revision};
                    }
                } else if (!proposal.reverse && !proposal.draftOnly && proposal.delta) {
                    const target = command.files.find(f => f.path === proposal.path);
                    owner.pendingGuide = {token: state.token, id: command.id, revision: proposal.evidence.revision,
                        digest: guideDigest(target.content + proposal.delta)};
                }
                return {proposal};
            } catch (error) {
                return {error: error.name === 'GuidanceError' ? error.message :
                    'Cannot verify the current workspace, SDK or guidance. No changes were made.'};
            }
        }
        // The renderer can correlate a request but cannot submit ancestry or a digest.
        const receipt = command?.op === 'accepted' ?
            {trace: owner.journal.read(command.attemptId, command.capture)} : {guide: owner.pendingGuide};
        if (command?.op === 'linkGuidance') owner.pendingGuide = undefined;
        // Re-read on each operation, including after queued writes. Renderer
        // snapshots cannot grant a verified repair or choose a plugin scope.
        receipt.issues = () => allowed() ? boundPluginIssues(win)?.issues : undefined;
        receipt.evidence = id => allowed() ? boundEvidenceRevision(win, id) : undefined;
        const workspace='sandbox_'+owner.id;
        receipt.current = () => allowed() && generation === owner.sourceVersion && version === owner.version;
        const policy=Array.isArray(command?.repairPolicy) ? revisionOf(command.repairPolicy) : undefined;
        // Resolve the live source task at acceptance and on every later
        // validity check. A replaced or retired task cannot lend its proof.
        const withRepair=(attempt,check)=>{
            if (!allowed() || generation!==owner.sourceVersion || !attempt) return false;
            try {
                const binding=boundGatewayWorkspace(event,workspace);
                const context={workspace,generation:binding.generation};
                const task=gatewayTasks().inspect(repairOwner(context,attempt));
                if (task?.repair?.issueAttempt!==attempt || task.repair.flow?.phase!=='ready') return false;
                return check({...context,taskId:task.id,flow:task.repair.flow},task.repair);
            } catch { return false; } // Missing, expired or unreadable evidence revokes credit.
        };
        receipt.proof=data=>withRepair(data.attemptId,(context,repair)=>{
            const record=owner.proofs.get(context.taskId);
            if (!record || record.capture!==data.capture || record.assistantId!==data.assistantId) return;
            const skills=assigned(data.assistantId);
            if (record.proof.tests!==repair.verification || !skills || record.proof.generation.skills!==revisionOf(skillRevisions(skills)) ||
                record.proof.generation.review!==repair.flow.presented.revision) return;
            checkIssueReceipt(app.getPath('userData'),{...context,files:data.before,sdk:repair.sdk,policy:repair.policy},
                data.attemptId,data.changes,record.proof.contract,repair.flow.presented);
            return record.proof;
        });
        receipt.independent=outcome=>withRepair(outcome.issue.attempt,(context,repair)=>
            repair.verification===outcome.verifiedRepair?.tests && currentLessonReceipt(app.getPath('userData'),context,outcome,policy));
        receipt.watch=outcome=>()=>receipt.independent(outcome);
        const action = typeof command?.op === 'string' && command.op.startsWith('improvement');
        // Reject old sessions and duplicate picker requests before creating a
        // ticket. A second click must not retire the first approved export.
        if (action && (!sameDocument() || owner.discovery?.lifetime !== lifetime ||
            owner.discovery.frame !== frame || (owner.discovery.busy && !['improvementPublication','improvementRelease'].includes(command.op)) ||
            owner.discovery.inspection !== command.inspection))
            return {error:'Memory changed or a review is in progress. Reload before editing.'};
        // A cancellation racing execution must not start a second inspection
        // and retire the original ticket after a request has already left.
        const publication = command?.op === 'improvementPublication' ? beginPublication(owner.discovery,command) : undefined;
        if (publication?.response) return publication.response;
        const release = command?.op === 'improvementRelease' ? beginReleaseCheck(owner.discovery,command) : undefined;
        if (release?.response) return release.response;
        const inspection = session.inspect(scope, action ? 'memoryEvolution' : command?.op, reservation);
        let result, stopWatching;
        if (inspection) {
            try {
                receipt.inspection = inspection;
                if (release) {
                    inspection.onRetire = () => release.lease.controller.abort();
                    stopWatching = watchReleaseAssignment(release);
                }
                const current = () => receipt.current() && sameDocument() && inspection.current();
                const project = async query => {
                    const before = inspectionEnvironment();
                    const result = await session(scope, query, receipt);
                    const environment = inspectionEnvironment()(inspection.assistants);
                    if (before(inspection.assistants) !== environment || !current())
                        return {result:{error:'Memory changed in another operation. Reload before editing.'}};
                    return {result,environment,discovery:inspection.discovery,plans:inspection.plans,
                        environmentCurrent:() => inspectionEnvironment()(inspection.assistants) === environment};
                };
                if (!action) {
                    const view = await project(command);
                    if (!current())
                        return {error:'Memory changed in another operation. Reload before editing.'};
                    // Display lifetime only. A refused write can retire host authority
                    // without notifying the document that still shows the result.
                    if (!view.result.error) owner.hasInspection = true;
                    if (command.op === 'memoryEvolution')
                        return offerDiscovery(owner,command,view.result,view.environment,view.discovery,lifetime,frame);
                    if (!view.result.error) inspection.observe?.();
                    return view.result;
                }
                result = await actOnDiscovery({command,owner,win,scope,session,project,current,publication,release});
            } catch {
                return {error:'Current memory evidence is unavailable. Reload before editing.'};
            } finally {
                stopWatching?.();
                if (release && owner.discovery?.checking === release.lease) delete owner.discovery.checking;
                delete receipt.inspection;
                inspection.release();
            }
        } else result = await memory(scope, command, receipt);
        if (result.changed || (command?.op !== 'read' && result.token && result.token !== command?.token)) {
            // Invalidate other open views without broadcasting IDs, notes or evidence.
            for (const other of BrowserWindow.getAllWindows()) {
                const peer = owners.get(other);
                if (!peer || await peer.scope !== scope || other.isDestroyed()) continue;
                peer.version++;
                if (['forget', 'clear', 'configure', 'learning', 'cleanup', 'retention'].includes(command.op)) {
                    peer.proofs.clear();
                    peer.journal.clear();
                    peer.pendingGuide = undefined;
                }
                if (other === win && !result.changed) {
                    // The writer receives the updated memory view in its reply.
                    // Retire any separate inspection without resetting that write.
                    if (owner.hasInspection && sameDocument()) notifyInspection(win, owner);
                    continue;
                }
                if (other.webContents.getURL() === peer.url) {
                    peer.hasInspection = false;
                    other.webContents.send(AiCodingAgentChannels.MEMORY_CHANGED);
                }
            }
        }
        return allowed() ? result : denied;
    });
}
