import {browserProfileRoot, browserProfiles} from '../utils/ai/mcp/browserProfiles';
import {browserName, configureExtension} from '../utils/ai/mcp/playwrightExtension';
import {localCodexSkills} from '../utils/ai/codex/localCodexSkills';
import {validateCodexHook, publicCodexHook} from '../utils/ai/codex/codexHooks';
import {assistantRecords} from '../utils/persistence/aiCredentialSettings.cjs';
import {runCodexHookCommand} from '../utils/ai/codex/codexHookRuntime';
import os from 'node:os';
import {configureMcpCredentialsStore, hasMcpOAuthCredentials, startMcpOAuth} from '../utils/ai/mcp/mcpOAuth';
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {discoverMcpTools, validateMcpServer, publicMcpServer} from '../utils/ai/codex/codexMcp';
import {SettingsChannels} from './channels';
import {codexAssistantChoices, parseCodexSkill, validateCodexSkillAssignments, MAX_CODEX_SKILLS} from '../utils/ai/codex/codexSkills';

export function registerAiExtensionsHandlers({ipcMain, dialog, BrowserWindow, settings, openExternal, bundledSkillRoot, bundledMcp}) {
    const discoverSkills = () => localCodexSkills(bundledSkillRoot);
    const channels = SettingsChannels.ai_assistants;
    const signIns = new Map();
    configureMcpCredentialsStore({get: id => settings.get('ai.codexMcpAuth', {})[id] || {}, save: (id, record, revision) => {
        const current = settings.get('ai.codexMcpServers', []).find(s => s.id === id);
        if (!current || (current.authRevision || '') !== revision) throw new Error('MCP authorization changed. Sign in again.');
        settings.set('ai.codexMcpAuth', {...settings.get('ai.codexMcpAuth', {}), [id]: record});
    }});
    const storedServers = () => {
        const ids = new Set(codexAssistantChoices(assistantRecords(settings, 'coding')).map(a => a.id));
        return settings.get('ai.codexMcpServers', []).map(s => ({...s, assistantIds: s.assistantIds.filter(id => ids.has(id))}));
    };
    const inventory = () => {
        const assistants = codexAssistantChoices(assistantRecords(settings, 'coding'));
        const allowed = new Set(assistants.map(assistant => assistant.id));
        return {bundledMcp, hooks: settings.get('ai.codexHooks', []).map(hook => publicCodexHook({...hook,assistantIds:hook.assistantIds.filter(id=>allowed.has(id))})), mcpServers: storedServers().map(server => ({...publicMcpServer({...server, assistantIds: server.assistantIds.filter(id => allowed.has(id))}), oauthStatus: (signIns.get(server.id)?.status !== 'authorized' ? signIns.get(server.id)?.status : undefined) || (hasMcpOAuthCredentials(server.id) ? 'authorized' : 'signed_out'), oauthMessage: signIns.get(server.id)?.message || ''})), skills: settings.get('ai.codexSkills', []).map(skill => ({...skill, assistantIds: skill.assistantIds.filter(id => allowed.has(id))})), assistants};
    };
    const save = skills => {
        validateCodexSkillAssignments(skills, assistantRecords(settings, 'coding'));
        settings.set('ai.codexSkills', skills);
        for (const window of BrowserWindow.getAllWindows?.() || []) {
            if (!window.isDestroyed()) window.webContents.send(channels.on_off.EXTENSIONS_UPDATED);
        }
        return inventory();
    };
    const notify = () => {
        for (const window of BrowserWindow.getAllWindows?.() || []) {
            if (!window.isDestroyed()) window.webContents.send(channels.on_off.EXTENSIONS_UPDATED);
        }
    };
    const saveServers = servers => {
        if (servers.length > 20) throw new Error('Add at most 20 MCP servers.');
        servers.forEach(server => validateMcpServer(server, assistantRecords(settings, 'coding')));
        settings.set('ai.codexMcpServers', servers); notify(); return inventory();
    };
    const storedHooks = () => {
        const ids = new Set(codexAssistantChoices(assistantRecords(settings, 'coding')).map(a=>a.id));
        return settings.get('ai.codexHooks', []).map(h=>({...h,assistantIds:h.assistantIds.filter(id=>ids.has(id))}));
    };
    const saveHooks = hooks => {
        if(hooks.length>30)throw new Error('Add at most 30 hooks.');
        hooks.forEach(h=>validateCodexHook(h,assistantRecords(settings, 'coding')));
        settings.set('ai.codexHooks',hooks);notify();return inventory();
    };
    ipcMain.handle(channels.ADD_CODEX_HOOK,(_event,input)=>{
        const hooks=storedHooks();
        const hook={id:randomUUID(),name:input.name?.trim(),event:input.event,toolPattern:input.toolPattern || '',command:input.command,args:input.args || [],cwd:input.cwd || '',environment:input.environment || {},timeoutSeconds:input.timeoutSeconds,enabled:false,assistantIds:[]};
        validateCodexHook(hook,assistantRecords(settings, 'coding'));
        if(hooks.some(h=>h.name===hook.name))throw new Error('Choose a unique hook name.');
        return saveHooks([...hooks,hook]);
    });
    ipcMain.handle(channels.UPDATE_CODEX_HOOK,(_event,{id,enabled,assistantIds})=>{
        const hooks=storedHooks();if(!hooks.some(h=>h.id===id))throw new Error('This hook no longer exists. Refresh AI Extensions.');
        return saveHooks(hooks.map(h=>h.id===id?{...h,enabled,assistantIds}:h));
    });
    ipcMain.handle(channels.REMOVE_CODEX_HOOK,(_event,{id})=>saveHooks(storedHooks().filter(h=>h.id!==id)));
    let testingHook=false;
    ipcMain.handle(channels.TEST_CODEX_HOOK,async(_event,{id})=>{
        if(testingHook)throw new Error('A hook test is already running.');
        const hook=storedHooks().find(h=>h.id===id);if(!hook)throw new Error('This hook no longer exists.');
        validateCodexHook(hook,assistantRecords(settings, 'coding'));testingHook=true;
        try {
            const result=await runCodexHookCommand(hook,{hook_event_name:hook.event,session_id:'fdo-hook-test',cwd:hook.cwd||os.homedir(),model:'fdo-hook-test',permission_mode:'plan',prompt:'FDO synthetic hook test',tool_name:'mcp__fdo_probe__test',tool_input:{},tool_response:{},last_assistant_message:'FDO sample response',stop_hook_active:false,source:'startup',reason:'other',trigger:'auto'});
            let output=(result.stdout || result.stderr).slice(0,4000);
            for(const value of Object.values(hook.environment))if(value)output=output.split(value).join('[REDACTED]');
            return {...inventory(),hookTest:{id,exitCode:result.exitCode,durationMs:result.durationMs,output,status:result.exitCode===0?'completed':result.exitCode===2?'blocked':'failed'}};
        }finally{testingHook=false;}
    });
    let checking = false;
    ipcMain.handle(channels.CHECK_CODEX_MCP, async (_event, input) => {
        if (checking) throw new Error('An MCP connection test is already running.');
        const servers = storedServers();
        const previous = input.id ? servers.find(s => s.id === input.id) : undefined;
        if (input.id && !previous) throw new Error('This MCP server no longer exists. Refresh AI Extensions.');
        const server = previous ? {...previous} : configureExtension({id: randomUUID(), name: input.name, url: input.url || '',
            transport: input.transport || 'http', authMode: input.authMode || (input.bearerToken ? 'bearer' : 'none'),
            command: input.command || '', args: input.args || [], cwd: input.cwd || '', environment: input.environment || {}, headers: input.headers || {},
            oauthClientId: input.oauthClientId || '', oauthScopes: input.oauthScopes || '', oauthCallbackPort: input.oauthCallbackPort || 0, authRevision: randomUUID(),
            bearerToken: input.bearerToken || '', enabled: false, assistantIds: [], enabledTools: [], tools: [], checkedAt: ''}, input, true);
        validateMcpServer(server, assistantRecords(settings, 'coding'));
        if (!previous && servers.some(s => s.name === server.name)) throw new Error('Choose a unique MCP server name.');
        if (!previous && server.authMode === 'oauth') return saveServers([...servers, server]);
        checking = true;
        try {
            const tools = await discoverMcpTools(server);
            // Merge into the latest settings so concurrent removal cannot resurrect a connection.
            const current = storedServers();
            if (previous && !current.some(s => s.id === previous.id)) throw new Error('This server was removed during discovery.');
            if (!previous && current.some(s => s.name === server.name)) throw new Error('Choose a unique MCP server name.');
            const latest = current.find(s => s.id === server.id) || server;
            const updated = {...latest, tools, enabledTools: latest.enabledTools.filter(name => tools.some(t => t.name === name)), checkedAt: new Date().toISOString()};
            return saveServers(previous ? current.map(s => s.id === server.id ? updated : s) : [...current, updated]);
        } finally {checking = false;}
    });
    ipcMain.handle(channels.UPDATE_CODEX_MCP, (_event, input) => {
        const {id, enabled, assistantIds, enabledTools} = input;
        const servers = storedServers();
        if (!servers.some(s => s.id === id)) throw new Error('This MCP server no longer exists. Refresh AI Extensions.');
        return saveServers(servers.map(s => s.id === id ? configureExtension({...s, enabled, assistantIds, enabledTools}, input) : s));
    });
    ipcMain.handle(channels.MCP_SIGN_IN, async (_event, {id}) => {
        const server = storedServers().find(s => s.id === id);
        if (!server || server.authMode !== 'oauth') throw new Error('Choose an OAuth HTTP server to sign in.');
        if (signIns.get(id)?.status === 'pending') return inventory();
        signIns.set(id, {status: 'pending', message: 'Waiting for browser sign-in.'}); notify();
        try {
            const session = await startMcpOAuth(server, {openExternal, onFinish: result => {
                const current = storedServers().find(s => s.id === id);
                if (current?.authRevision === server.authRevision) {signIns.set(id, result); notify();}
            }});
            if (signIns.get(id)?.status === 'pending') signIns.get(id).cancel = session.cancel;
        } catch (error) {signIns.set(id, {status: 'error', message: error.message}); notify();}
        return inventory();
    });
    ipcMain.handle(channels.MCP_CANCEL_SIGN_IN, (_event, {id}) => {signIns.get(id)?.cancel?.(); return inventory();});
    ipcMain.handle(channels.MCP_SIGN_OUT, (_event, {id}) => {
        signIns.get(id)?.cancel?.(); signIns.delete(id);
        const auth = {...settings.get('ai.codexMcpAuth', {})}; delete auth[id]; settings.set('ai.codexMcpAuth', auth);
        return saveServers(storedServers().map(s => s.id === id ? {...s, authRevision: randomUUID()} : s));
    });
    ipcMain.handle(channels.REMOVE_CODEX_MCP, (_event, {id}) => {
        signIns.get(id)?.cancel?.(); signIns.delete(id);
        const auth = {...settings.get('ai.codexMcpAuth', {})}; delete auth[id]; settings.set('ai.codexMcpAuth', auth);
        return saveServers(storedServers().filter(s => s.id !== id));
    });
    ipcMain.handle(channels.GET_EXTENSIONS, () => inventory());
    ipcMain.handle(channels.GET_BROWSER_PROFILES, (_event, channel) => browserProfiles(channel));
    ipcMain.handle(channels.ALLOW_BROWSER_PROFILES, async (event, channel) => {
        const name = browserName(channel);
        const root = browserProfileRoot(channel);
        const options = {
            title: `Allow ${name} profile discovery`, defaultPath: root, buttonLabel: 'Allow access',
            message: `Choose the ${name} data folder. FDO checks profile folder names and Playwright extension presence.`,
            properties: ['openDirectory'],
        };
        const owner = BrowserWindow.fromWebContents(event.sender);
        const result = await (owner ? dialog.showOpenDialog(owner, options) : dialog.showOpenDialog(options));
        if (result.canceled) return {canceled: true};
        // Only rescan the platform default. Never accept a renderer-supplied path.
        if (result.filePaths.length !== 1 || path.resolve(result.filePaths[0]) !== path.resolve(root))
            throw new Error('Select the browser data folder shown by FDO, without opening a profile subfolder.');
        const {profiles, scan} = browserProfiles(channel);
        if (scan === 'denied') throw new Error('The OS still blocks browser data. Check privacy permissions for FDO or the app that launched it, then restart FDO.');
        return {profiles, scan};
    });
    ipcMain.handle(channels.LOCAL_CODEX_SKILLS, discoverSkills);
    ipcMain.handle(channels.IMPORT_LOCAL_CODEX_SKILLS, async (_event, keys) => {
        if (!Array.isArray(keys) || !keys.length || keys.length > MAX_CODEX_SKILLS) throw new Error('Select up to 50 skills.');
        const available = await discoverSkills();
        const {skills} = inventory();
        const names = new Set(skills.map(skill => skill.name));
        const additions = keys.map(key => {
            const selected = available.find(skill => skill.key === key);
            if (!selected) throw new Error('A local skill changed. Refresh the preview before importing.');
            if (names.has(selected.name)) throw new Error(`Skill ${selected.name} is already selected or imported.`);
            names.add(selected.name);
            return {...parseCodexSkill(selected.content), id:randomUUID(), enabled:false, assistantIds:[]};
        });
        return save([...skills, ...additions]);
    });
    ipcMain.handle(channels.IMPORT_CODEX_SKILL, async event => {
        const options = {title: 'Import Codex skill instructions', properties: ['openFile'], filters: [{name: 'SKILL.md', extensions: ['md']}]};
        const owner = BrowserWindow.fromWebContents(event.sender);
        const result = await (owner ? dialog.showOpenDialog(owner, options) : dialog.showOpenDialog(options));
        if (result.canceled || !result.filePaths?.length) return {...inventory(), canceled: true};
        const file = result.filePaths[0];
        if (path.basename(file) !== 'SKILL.md') throw new Error('Select the skill’s SKILL.md file. Supporting files are not imported.');
        const handle = await fs.open(file, 'r');
        let content;
        try {
            const stat = await handle.stat();
            if (!stat.isFile() || stat.size > 64000) throw new Error('Select a SKILL.md text file of at most 16000 characters.');
            content = await handle.readFile('utf8');
        } finally {await handle.close();}
        const parsed = parseCodexSkill(content);
        const {skills} = inventory();
        if (skills.length >= MAX_CODEX_SKILLS) throw new Error('Import at most 50 Codex skills.');
        if (skills.some(skill => skill.name === parsed.name)) throw new Error(`Skill ${parsed.name} is already imported. Remove it before importing an updated copy.`);
        return save([...skills, {...parsed, id: randomUUID(), enabled: true, assistantIds: []}]);
    });
    ipcMain.handle(channels.UPDATE_CODEX_SKILL, (_event, {id, enabled, assistantIds}) => {
        const {skills} = inventory();
        if (!skills.some(skill => skill.id === id)) throw new Error('This skill no longer exists. Refresh AI Extensions.');
        return save(skills.map(skill => skill.id === id ? {...skill, enabled, assistantIds} : skill));
    });
    ipcMain.handle(channels.REMOVE_CODEX_SKILL, (_event, {id}) => save(inventory().skills.filter(skill => skill.id !== id)));
}
