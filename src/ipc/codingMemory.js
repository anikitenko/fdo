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
    const current = () => !!owner && !win.isDestroyed() && owner.version === version
        && editorSender(event, win, editorEntry) && event.senderFrame.url === owner.url;
    if (!current()) return;
    const workspace='sandbox_'+owner?.id;
    function generation(assistantId, capture) {
        if (!assistantId || !capture || !current()) return;
        const skills = assigned(assistantId);
        if (skills) return {skills:revisionOf(skillRevisions(skills)), owner:revisionOf([assistantId,capture])};
    }
    return {owner, current, generation, async remember(task,before,proposal,assistantId,assisted,capture) {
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

// Bind once at window creation. The renderer cannot select a plugin by
// supplying a different name, navigating its hash or passing a workspace ID.
export function bindCodingMemory(win, url, plugin, fresh = false) {
    const id = plugin ? plugin.id : win.__fdoPluginId;
    if (!id || typeof id !== 'string' || (plugin && !plugin.home)) return;
    const hash = parts => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
    const generation = plugin
        ? plugin.editorWorkspaceId || hash(['installed', id, plugin.home])
        : draftMemoryScope(hash(['sandbox', id]), fresh);
    const scope = Promise.resolve(generation).then(key => key && hash(['editor', id, key]));
    win.once?.('closed',()=>scope.then(key=>{ if (key) memory?.invalidate?.(key); }).catch(()=>{}));
    owners.set(win, {id, generation, scope, proofs:new Map(),sourceVersion:0,journal: evidenceJournal(), version: 0, url: new URL(url).href});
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

export function registerCodingMemory(entry, directory) {
    editorEntry = entry;
    const services = {
        validator: createInstalledSdkValidator,
        publish: checkPublishingWorkspace,
        host: () => app.getVersion(),
        skills: assigned,
        sdk: files => {
            try { return createInstalledSdkValidator(files).capabilities.fingerprint; }
            catch { return null; }
        },
    };
    memory = openCodingMemory(directory, services);
    ipcMain.handle(AiCodingAgentChannels.MEMORY, async (event, command) => {
        const win = BrowserWindow.fromWebContents(event.sender);
        const owner = owners.get(win);
        const allowed = () => owner && !win.isDestroyed() && editorSender(event, win, entry)
            && event.senderFrame.url === owner.url;
        const denied = {error: 'Open this workspace in its desktop editor to manage memory.'};
        if (!allowed()) return denied;
        const scope = await owner.scope;
        if (!scope) return {error: 'Local memory is unavailable. Reopen the editor to retry.'};
        if (!allowed()) return denied;
        if (command?.op === 'sourceChanged' || command?.op==='lessonSourceChanged') {
            owner.sourceVersion++;
            memory.invalidate?.(scope);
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
        const generation=owner.sourceVersion;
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
        const result = await memory(scope, command, receipt);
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
                if (other === win && !result.changed) continue;
                if (other.webContents.getURL() === peer.url) other.webContents.send(AiCodingAgentChannels.MEMORY_CHANGED);
            }
        }
        return allowed() ? result : denied;
    });
}
