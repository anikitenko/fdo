import {cliUpgradeGuide} from '../utils/ai/cliUpgrade';
import {desktopEnvironment} from '../../services/plugin-mcp/desktop-environment.cjs';
import {cliExecutable} from '../utils/system/installFDOCLI';
import {importRootCertificate} from '../utils/system/certificateImports';
import {registerRegistryCertificateHandlers} from './registryCertificates';
import {NotificationCenter} from '../utils/desktop/NotificationCenter';
import {listGeminiModels} from "../utils/ai/providers/geminiProvider.cjs";
import {listAnthropicModels} from "../utils/ai/providers/catalog";
import {codingFirstResponseTimeoutMs} from "../utils/ai/generation/codingRequestPolicy.cjs";
import {listCloudflareModels, inspectCloudflareModel, cloudflareAccountId} from "../utils/ai/providers/cloudflareProvider.cjs";
import {listOllamaModels, inspectOllamaModel, ollamaLlmOptions} from "../utils/ai/providers/ollamaProvider.cjs";
import {listOpenCodeModels, inspectOpenCodeModel} from "../utils/ai/providers/opencodeProvider.cjs";
import {listOpenRouterModels, inspectOpenRouterModel} from "../utils/ai/providers/openRouterProvider.cjs";
import {listBedrockModels} from "../utils/ai/providers/bedrock";
import {reserveLiveAiTestRequest} from "../utils/ai/testing/liveAiTestBudget";
import {listCodexModels, codexEffort, codexModelArgs} from "../utils/ai/codex/codexModels";
import {discoverAssistantInputCapabilities} from './assistantInputCapabilities';
import {assistantInputCapabilities} from '../utils/ai/assistant/aiAssistantInputCapabilities';
import {refreshCodexRuntime} from "../utils/ai/codex/refreshCodexRuntime";
import {app, ipcMain, utilityProcess, BrowserWindow, dialog, shell} from "electron";
import {registerAiExtensionsHandlers} from './aiExtensions';
import {SettingsChannels} from "./channels";
import {settings} from "../utils/persistence/store";
import {assistantRecords, assistantMetadata, assistantCredentials} from '../utils/persistence/aiCredentialSettings.cjs';
import {Certs} from "../utils/system/certs";
import {certificateStorage} from "../utils/persistence/certificateStorage";
import LLM from "../utils/ai/providers/aiProviderClient"
import { fetchOpenAICapabilities } from "./ai/model_capabilities/fetchers/openai_fetcher";
import { readCodexAuthStatus, resolveCodexCliInvocation, runCodexLogout } from "../utils/ai/codex/codexCli.js";
import path from "node:path";
import {normalizeAiProviderInstructionMap} from "../utils/ai/assistant/aiProviderInstructions";
import {removeRetiredProviderData} from "../utils/ai/assistant/retiredProviders.cjs";
import {mergeVerifiedAssistantRecord} from "./aiAssistantUpdateGuard";

const activeCodexAuthProcesses = new Map();
const CODEX_AUTH_TIMEOUT_MS = 5 * 60 * 1000;

function broadcastAIAssistantsUpdate() {
    const chat = assistantMetadata(settings, 'chat');
    const coding = assistantMetadata(settings, 'coding');
    const fullList = [
        ...chat.map(a => ({ ...a, purpose: 'chat' })),
        ...coding.map(a => ({ ...a, purpose: 'coding' })),
    ].sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt));

    // Notify all windows that assistants have been updated
    const windows = BrowserWindow.getAllWindows();
    for (const win of windows) {
        if (!win.isDestroyed()) {
            win.webContents.send(SettingsChannels.ai_assistants.on_off.UPDATED, fullList);
        }
    }
}

function updateCodexAssistantState(assistantId, patch = {}) {
    const list = assistantRecords(settings, 'coding');
    const index = list.findIndex((item) => item.id === assistantId);
    if (index === -1) return null;
    list[index] = {
        ...list[index],
        ...patch,
        updatedAt: new Date().toISOString(),
    };
    settings.set("ai.coding", list);
    broadcastAIAssistantsUpdate();
    return list[index];
}

function getCodexAuthWorkerPath() {
    return path.join(__dirname, "workers", "codexAuthWorker.js");
}

function stopCodexAuthProcess(assistantId, { status = "cancelled", message = "Codex authentication was cancelled." } = {}) {
    const active = activeCodexAuthProcesses.get(assistantId);
    if (!active) {
        updateCodexAssistantState(assistantId, {
            codexAuth: {
                status,
                message,
                checkedAt: new Date().toISOString(),
            },
        });
        return false;
    }

    if (active.timeoutId) {
        clearTimeout(active.timeoutId);
    }
    activeCodexAuthProcesses.delete(assistantId);
    try {
        active.child?.kill?.();
    } catch {
        // ignore
    }
    updateCodexAssistantState(assistantId, {
        codexAuth: {
            status,
            message,
            checkedAt: new Date().toISOString(),
        },
    });
    return true;
}

export function interruptAllCodexAuthProcesses(reason = "Authentication was interrupted because FDO is shutting down.") {
    const codexAssistantIds = Array.from(activeCodexAuthProcesses.keys());
    for (const assistantId of codexAssistantIds) {
        stopCodexAuthProcess(assistantId, {
            status: "interrupted",
            message: reason,
        });
    }
}

function launchCodexLoginUtilityProcess(assistant, invocation) {
    if (activeCodexAuthProcesses.has(assistant.id)) {
        return { started: true, mode: "utilityProcess", alreadyRunning: true };
    }

    const child = utilityProcess.fork(getCodexAuthWorkerPath(), [
        invocation.command,
        "login",
        JSON.stringify(invocation.args || []),
        JSON.stringify(invocation.env || {}),
    ], {
        serviceName: `codex-auth-${assistant.id}`,
        env: {
            ...process.env,
            ...(invocation.env || {}),
        },
    });
    const timeoutId = setTimeout(() => {
        stopCodexAuthProcess(assistant.id, {
            status: "timeout",
            message: "Codex authentication timed out. You can retry Sign in when ready.",
        });
    }, CODEX_AUTH_TIMEOUT_MS);
    activeCodexAuthProcesses.set(assistant.id, { child, timeoutId });

    child.on("message", async (message) => {
        if (!message) return;
        if (message.type === "exit") {
            const active = activeCodexAuthProcesses.get(assistant.id);
            if (active?.timeoutId) clearTimeout(active.timeoutId);
            activeCodexAuthProcesses.delete(assistant.id);
            const authStatus = await readCodexAuthStatus(invocation);
            updateCodexAssistantState(assistant.id, {
                codexAuth: {
                    status: authStatus.status,
                    message: authStatus.message || null,
                    checkedAt: new Date().toISOString(),
                },
            });
        }
        if (message.type === "error") {
            updateCodexAssistantState(assistant.id, {
                codexAuth: {
                    status: "error",
                    message: message.error,
                    checkedAt: new Date().toISOString(),
                },
            });
        }
    });

    child.on("exit", async () => {
        const active = activeCodexAuthProcesses.get(assistant.id);
        if (active?.timeoutId) clearTimeout(active.timeoutId);
        activeCodexAuthProcesses.delete(assistant.id);
        const authStatus = await readCodexAuthStatus(invocation);
        updateCodexAssistantState(assistant.id, {
            codexAuth: {
                status: authStatus.status,
                message: authStatus.message || null,
                checkedAt: new Date().toISOString(),
            },
        });
    });

    child.on("error", (error) => {
        const active = activeCodexAuthProcesses.get(assistant.id);
        if (active?.timeoutId) clearTimeout(active.timeoutId);
        activeCodexAuthProcesses.delete(assistant.id);
        updateCodexAssistantState(assistant.id, {
            codexAuth: {
                status: "error",
                message: error.message,
                checkedAt: new Date().toISOString(),
            },
        });
    });

    return { started: true, mode: "utilityProcess", alreadyRunning: false };
}

async function listAvailableModelsForProvider(provider, config = {}) {
    const apiKey = String(config.apiKey || "").trim();
    if (provider === "opencode") return listOpenCodeModels(apiKey);
    if (provider === "openrouter") return listOpenRouterModels(apiKey, {includePaid: true});
    if (provider === "cloudflare") return listCloudflareModels({accountId: config.accountId, apiKey});
    if (provider === "ollama") return listOllamaModels(config.baseUrl, {apiKey,
        ollamaOpenAICompatible: config.ollamaOpenAICompatible});
    if (provider === "gemini") return listGeminiModels(apiKey);
    if (provider === "anthropic") return listAnthropicModels(apiKey);
    if (provider === "bedrock") return listBedrockModels({awsRegion: config.awsRegion, awsProfile: config.awsProfile});
    if (provider === "codex-cli") {
        const invocation = await resolveCodexCliInvocation({configuredPath: config.executablePath});
        return listCodexModels(invocation);
    }
    if (provider === "openai" && apiKey) {
        const models = await fetchOpenAICapabilities(apiKey, {throwOnError: true});
        return models.map(model => ({label: model.id, value: model.id, provider})).sort((a, b) => a.label.localeCompare(b.label));
    }
    return [];
}

function assistantMatchesIdentity(record, identity) {
    if (identity?.id) return record.id === identity.id && record.provider === identity.provider;
    return !record.id && record.name === identity?.name && record.provider === identity?.provider;
}

export function registerSettingsHandlers() {
    let retired = 0;
    try {retired = removeRetiredProviderData(settings);}
    catch {/* Retried on the next start; the credential-store warning below covers a locked keychain. */}
    // Removal can move the default to another provider, so never do it silently.
    if (retired) NotificationCenter.addNotification({source: 'ai', type: 'warning',
        title: 'Unsupported AI assistants removed',
        message: 'FDO no longer supports the provider used by ' + retired + ' saved assistant' + (retired === 1 ? '' : 's') +
            '. Check your default assistant in Settings → AI Assistants.',
        actions: [{kind: 'view-settings', tab: 'ai-assistants'}]});
    try {settings.migrateAiCredentials?.();}
    catch {
        NotificationCenter.addNotification({source: 'security', type: 'warning',
            title: 'AI credential migration paused',
            message: 'Unlock or configure your OS credential store, then retry an AI action. Existing credentials have been preserved; FDO will not save new AI secrets without OS protection.'});
    }
    ipcMain.handle(SettingsChannels.ai_assistants.SECURE_CREDENTIALS, () => {
        const migrated = settings.migrateAiCredentials?.() || 0;
        broadcastAIAssistantsUpdate();
        return {migrated};
    });
    registerAiExtensionsHandlers({
        ipcMain, dialog, BrowserWindow, settings,
        bundledMcp: {
            command: cliExecutable({osType: process.platform, packaged: app.isPackaged}),
            args: app.isPackaged ? ['mcp'] : [app.getAppPath(), 'mcp'],
            environment: desktopEnvironment(),
        },
        bundledSkillRoot: path.join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'plugin-development', 'skills'),
        openExternal: url => shell.openExternal(url),
    });
    registerRegistryCertificateHandlers();
    ipcMain.handle(SettingsChannels.certificates.GET_SIGNING, () => certificateStorage.list().filter(entry =>
        entry.hasPrivateKey && (entry.scope === 'root' || ['registry', 'org'].includes(entry.scope) && entry.kind === 'developer' && (entry.scope !== 'org' || entry.registryId))));
    ipcMain.handle(SettingsChannels.certificates.GET_ROOT, async () => {
        return certificateStorage.list('root');
    });

    ipcMain.handle(SettingsChannels.certificates.CREATE, async (_event, requestedLabel) => {
        const label = typeof requestedLabel === 'string' && /^[\w .-]{1,64}$/.test(requestedLabel)
            ? requestedLabel : (Math.random() + 1).toString(36).substring(2);
        await Certs.generateRootCA(label);
    });

    ipcMain.handle(SettingsChannels.certificates.RENAME, async (event, oldName, newName) => {
        if (newName) {
            Certs.setLabel(oldName, newName);
        }
    });

    ipcMain.handle(SettingsChannels.certificates.EXPORT, async (event, id) => {
        if (id) {
            const data = Certs.export(id);
            return data.cert
        }
    });

    ipcMain.handle(SettingsChannels.certificates.IMPORT, async (event, file) => {
        if (file) {
            return await importRootCertificate(file);
        }
    });

    ipcMain.handle(SettingsChannels.certificates.DELETE, async (event, id) => {
        if (id) {
            const certificate = certificateStorage.list('root').find(entry => entry.id === id);
            certificateStorage.remove(id);
            if (certificate) NotificationCenter.addNotification({source: 'security', title: `Certificate “${certificate.label}” removed`, type: 'success',
                message: 'This signer is no longer trusted. Plugins signed by it may fail verification until you import the certificate again.',
                actions: [{kind: 'view-settings', tab: 'certificates'}]});
        }
    });

    ipcMain.handle(SettingsChannels.certificates.RENEW, async (event, label) => {
        await Certs.generateRootCA(label, true);
    });

    const checkCli = async (id, choose = false) => {
        const find = () => assistantRecords(settings, 'coding').find(item => item.id === id);
        const assistant = find();
        if (assistant?.provider !== 'codex-cli')
            throw new Error('CLI assistant not found.');
        const processes = activeCodexAuthProcesses;
        let configuredPath = assistant.executablePath;
        if (choose) {
            if (processes.has(id)) throw new Error('Cancel sign-in before changing the CLI.');
            const selected = await dialog.showOpenDialog({title: 'Choose Codex CLI executable',
                properties: ['openFile', 'showHiddenFiles']});
            if (selected.canceled || !selected.filePaths.length) return;
            configuredPath = selected.filePaths[0];
        }

        let runtime, auth;
        try {
            runtime = await resolveCodexCliInvocation({configuredPath});
            auth = await readCodexAuthStatus(runtime);
        } catch (error) {
            const missing = /not found|ENOENT|does not exist/i.test(error.message);
            let message;
            if (error.code === 'CLI_RUNTIME_INVALID') message = error.message;
            else if (error.killed) message = 'Codex CLI timed out. Run its version command in Terminal and retry.';
            else if (['EACCES', 'EPERM'].includes(error.code)) message = 'Permission denied while launching Codex CLI. Choose an executable you can run.';
            else if (Number.isInteger(error.code)) message = 'Codex CLI exited with code ' + error.code + ' during the version check. Run the executable with --version in Terminal.';
            else message = missing
                ? 'Codex CLI was not found. Choose the installed executable or reinstall the CLI, then check again.'
                : 'Could not verify Codex CLI. Run the executable with --version in Terminal to check the installation.';
            auth = {status: 'error', message};
            if (error.upgradePath) auth.upgradeGuide = cliUpgradeGuide(assistant.provider, error.upgradePath);
            // A rejected selection must never replace the configured path.
            if (choose) return {...auth, rejectedPath: configuredPath};
        }

        const current = find();
        if (!current || current.provider !== assistant.provider || current.executablePath !== assistant.executablePath)
            return {status: 'error', message: 'The assistant changed. Reopen its authentication settings.'};
        if (current.codexAuth?.checkedAt !== assistant.codexAuth?.checkedAt || (choose && processes.has(id)))
            return current.codexAuth;
        if (processes.has(id) && auth.status !== 'authorized' && auth.status !== 'error')
            return current.codexAuth;

        const updated = {status: auth.status, message: auth.message || null, checkedAt: new Date().toISOString()};
        const patch = {
            codexAuth: updated,
            ...(choose && {executablePath: runtime.entrypoint || runtime.command}),
            codexRuntime: runtime
                ? {source: runtime.source, version: runtime.version || '', bundled: !!runtime.bundled}
                : null,
        };
        if (choose) updateCodexAssistantState(id, patch);
        else {
            // Checking availability does not change the assistant destination.
            const records = assistantRecords(settings, 'coding');
            settings.set('ai.coding', records.map(item => item.id === id ? {...item, ...patch} : item));
            broadcastAIAssistantsUpdate();
        }
        // Guidance belongs to the current check only, never to persisted account state.
        return auth.upgradeGuide ? {...updated, upgradeGuide: auth.upgradeGuide} : updated;
    };
    ipcMain.handle(SettingsChannels.ai_assistants.CHOOSE_CODEX_EXECUTABLE, (_, id) => checkCli(id, true));

    ipcMain.handle(SettingsChannels.ai_assistants.UPDATE_OLLAMA_URL, async (_event, id, baseUrl) => {
        for (const purpose of ['chat', 'coding']) {
            const records = assistantRecords(settings, purpose);
            const record = records.find(a => a.id === id && a.provider === 'ollama');
            if (!record) continue;
            const credentials = assistantCredentials(settings, purpose, record);
            const options = ollamaLlmOptions({...credentials, baseUrl,
                ollamaOpenAICompatible: ollamaLlmOptions(credentials).ollamaOpenAICompatible});
            // The saved model must exist on the new server before the URL is replaced.
            const metadata = await inspectOllamaModel(options.baseUrl, record.model, {apiKey: options.apiKey,
                ollamaOpenAICompatible: options.ollamaOpenAICompatible});
            const inputCapabilities = purpose === 'coding' ? {...assistantInputCapabilities({...record, inputCapabilities: undefined}, metadata),
                checkedAt: new Date().toISOString()} : undefined;
            const latestRecords = assistantRecords(settings, purpose);
            const latest = mergeVerifiedAssistantRecord(latestRecords, id, record, {baseUrl: options.baseUrl,
                ollamaOpenAICompatible: options.ollamaOpenAICompatible, ...(inputCapabilities ? {inputCapabilities} : {}),
                updatedAt: new Date().toISOString()});
            settings.set(`ai.${purpose}`, latest);
            broadcastAIAssistantsUpdate();
            return options.baseUrl;
        }
        throw new Error('Ollama assistant no longer exists.');
    });

    ipcMain.handle(SettingsChannels.ai_assistants.UPDATE_OLLAMA_MODE, async (_event, id, enabled) => {
        if (typeof enabled !== 'boolean') throw new Error('Ollama OpenAI compatibility must be enabled or disabled.');
        for (const purpose of ['chat', 'coding']) {
            const records = assistantRecords(settings, purpose);
            const record = records.find(a => a.id === id && a.provider === 'ollama');
            if (!record) continue;
            const credentials = assistantCredentials(settings, purpose, record);
            const options = ollamaLlmOptions({...credentials, ollamaOpenAICompatible: enabled});
            const metadata = await inspectOllamaModel(options.baseUrl, record.model, {apiKey: options.apiKey,
                ollamaOpenAICompatible: enabled});
            const inputCapabilities = purpose === 'coding' ? {...assistantInputCapabilities({...record, inputCapabilities: undefined}, metadata),
                checkedAt: new Date().toISOString()} : undefined;
            const latestRecords = assistantRecords(settings, purpose);
            const latest = mergeVerifiedAssistantRecord(latestRecords, id, record, {ollamaOpenAICompatible: enabled,
                ...(inputCapabilities ? {inputCapabilities} : {}), updatedAt: new Date().toISOString()});
            settings.set(`ai.${purpose}`, latest);
            broadcastAIAssistantsUpdate();
            return enabled;
        }
        throw new Error('Ollama assistant no longer exists.');
    });

    ipcMain.handle(SettingsChannels.ai_assistants.GET, async () => {
        const chat = assistantMetadata(settings, 'chat');
        const coding = assistantMetadata(settings, 'coding');

        const currentCoding = await Promise.all(coding.map(assistant =>
            refreshCodexRuntime(assistant, resolveCodexCliInvocation)
        ));
        return [
            ...chat.map(a => ({...a, purpose: 'chat'})),
            ...currentCoding.map(a => ({...a, purpose: 'coding'})),
        ].sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt));
    });

    ipcMain.handle(SettingsChannels.ai_assistants.GET_PROVIDER_INSTRUCTIONS, async () => {
        return normalizeAiProviderInstructionMap(settings.get("ai.providerInstructions", {}));
    });

    ipcMain.handle(SettingsChannels.ai_assistants.SET_PROVIDER_INSTRUCTIONS, async (_, instructions) => {
        const normalized = normalizeAiProviderInstructionMap(instructions);
        settings.set("ai.providerInstructions", normalized);
        return normalized;
    });

    ipcMain.handle(SettingsChannels.ai_assistants.GET_AVAILABLE_MODELS, async (_, provider, apiKey, baseUrl, accountId, executablePath, ollamaOpenAICompatible, awsRegion, awsProfile) =>
        listAvailableModelsForProvider(provider, {apiKey, baseUrl, accountId, executablePath, ollamaOpenAICompatible, awsRegion, awsProfile}));

    ipcMain.handle(SettingsChannels.ai_assistants.GET_ASSISTANT_MODELS, async (_, identity) => {
        if (!['chat', 'coding'].includes(identity?.purpose)) throw new Error('Invalid assistant purpose.');
        const assistant = assistantRecords(settings, identity.purpose).find(record => assistantMatchesIdentity(record, identity));
        if (!assistant) throw new Error('AI assistant no longer exists.');
        const credentials = assistantCredentials(settings, identity.purpose, assistant);
        return listAvailableModelsForProvider(assistant.provider, credentials);
    });

    ipcMain.handle(SettingsChannels.ai_assistants.UPDATE_ASSISTANT_MODEL, async (_, identity, model) => {
        if (!['chat', 'coding'].includes(identity?.purpose)) throw new Error('Invalid assistant purpose.');
        if (typeof model !== 'string' || !model.trim()) throw new Error('Choose a model from the available models.');
        const purpose = identity.purpose;
        const records = assistantRecords(settings, purpose);
        const assistant = records.find(record => assistantMatchesIdentity(record, identity));
        if (!assistant) throw new Error('AI assistant no longer exists.');
        const credentials = assistantCredentials(settings, purpose, assistant);
        const models = await listAvailableModelsForProvider(assistant.provider, credentials);
        const selected = models.find(candidate => candidate.value === model);
        if (!selected) throw new Error(`Model ${model} is not in this assistant's available model catalog.`);

        const nextModelMetadata = selected.modelMetadata;
        let inputCapabilities;
        if (purpose === 'coding') {
            const config = {...credentials, model, inputCapabilities: undefined,
                ...(nextModelMetadata ? {modelMetadata: nextModelMetadata} : {modelMetadata: undefined})};
            try { inputCapabilities = await discoverAssistantInputCapabilities(config); }
            catch { inputCapabilities = assistantInputCapabilities(config); }
        }

        const patch = {model, updatedAt: new Date().toISOString(),
            ...(nextModelMetadata ? {modelMetadata: nextModelMetadata} : {}),
            ...(inputCapabilities ? {inputCapabilities: {...inputCapabilities, checkedAt: new Date().toISOString()}} : {})};
        const latest = mergeVerifiedAssistantRecord(assistantRecords(settings, purpose), identity, assistant, patch, 'AI assistant');
        if (!nextModelMetadata) {
            const updated = latest.find(record => assistantMatchesIdentity(record, identity));
            if (updated) delete updated.modelMetadata;
        }
        settings.set(`ai.${purpose}`, latest);
        broadcastAIAssistantsUpdate();
        return model;
    });

    ipcMain.handle(SettingsChannels.ai_assistants.GET_INPUT_CAPABILITIES, (_event, config) => {
        if (!config?.id) return discoverAssistantInputCapabilities(config);
        // Resolve the entire saved record. Never send stored credentials to
        // a URL, model or account supplied by the renderer.
        const record = assistantRecords(settings, 'coding').find(a => a.id === config.id);
        if (!record || record.provider !== config.provider || record.model !== config.model) {
            throw new Error('Assistant changed. Refresh the assistant list.');
        }
        return discoverAssistantInputCapabilities(assistantCredentials(settings, 'coding', record));
    });

    ipcMain.handle(SettingsChannels.ai_assistants.ADD, async (_, data) => {
        // Local inference options must not leak from the shared Settings form
        // into hosted/CLI assistant records (including Chat assistants).
        if (data.provider !== "ollama") {
            delete data.baseUrl;
            delete data.contextLength;
            delete data.ollamaOpenAICompatible;
        }
        if (data.provider !== "cloudflare") delete data.accountId;
        if (data.provider !== "bedrock") {
            delete data.awsRegion;
            delete data.awsProfile;
            delete data.modelMetadata;
        } else {
            data.awsRegion = String(data.awsRegion || "us-east-1").trim() || "us-east-1";
            data.awsProfile = String(data.awsProfile || "").trim();
            data.apiKey = "";
        }
        if (data.purpose === "coding") {
            data.firstResponseTimeoutMs = codingFirstResponseTimeoutMs(data);
        } else {
            delete data.firstResponseTimeoutMs;
        }
        if (data.provider === 'codex-cli') {
            const effort = codexEffort(data);
            if (effort) data.reasoningEffort = effort;
            // An omitted preference preserves the configured value on upsert.
            // Only the explicit CLI-default selection sends null.
        } else delete data.reasoningEffort;
        data.defaultThinkingMode = ["auto", "on", "off"].includes(String(data?.defaultThinkingMode || "").toLowerCase())
            ? String(data.defaultThinkingMode).toLowerCase()
            : "auto";
        let resolvedInvocation = null;
        if (data.provider === "cloudflare") {
            if (data.purpose !== "coding") throw new Error("Cloudflare Workers AI is currently supported for Coding Assistant purpose.");
            data.accountId = cloudflareAccountId(data.accountId);
            data.apiKey = String(data.apiKey || "").trim();
            await inspectCloudflareModel(data);
        } else if (data.provider === "ollama") {
            const options = ollamaLlmOptions(data);
            await inspectOllamaModel(options.baseUrl, data.model, {apiKey: options.apiKey,
                ollamaOpenAICompatible: options.ollamaOpenAICompatible});
            data.baseUrl = options.baseUrl;
            data.contextLength = options.options.num_ctx;
            data.ollamaOpenAICompatible = options.ollamaOpenAICompatible;
            data.apiKey = options.apiKey;
        } else if (data.provider === "bedrock") {
            const models = await listBedrockModels({awsRegion: data.awsRegion, awsProfile: data.awsProfile});
            const selected = models.find(model => model.value === data.model);
            if (!selected) throw new Error(`Amazon Bedrock model ${data.model || '(empty)'} is not in this region's selectable catalog. Reload the model list and select an offered model.`);
            data.modelMetadata = selected.modelMetadata;
        } else if (data.provider === "codex-cli") {
            if (data.purpose !== "coding") {
                throw new Error("Codex CLI is supported only for Coding Assistant purpose.");
            }
            // Validation failures intentionally share this boundary with operation failures.
            try {
                const invocation = await resolveCodexCliInvocation({configuredPath: data.executablePath});
                resolvedInvocation = invocation;
                data.executablePath = invocation.entrypoint || invocation.command;
                data.codexRuntime = {
                    source: invocation.source,
                    version: invocation.version || "",
                    bundled: !!invocation.bundled,
                };
                const authStatus = await readCodexAuthStatus(invocation);
                data.codexAuth = {
                    status: authStatus.status,
                    message: authStatus.message || null,
                    checkedAt: new Date().toISOString(),
                };
                if (authStatus.status === "authorized") {
                    // Saving configuration must not depend on inference latency.
                    // Authentication and model discovery are separate from an AI request.
                    const models = await listCodexModels(invocation);
                    if (!models.some(model => model.value === data.model)) {
                        //noinspection ExceptionCaughtLocallyJS
                        throw new Error(`Model ${data.model || '(empty)'} is not in this Codex runtime's selectable catalog. Reload the model list and select an offered model.`);
                    }
                    if (data.reasoningEffort) codexModelArgs(invocation, data, models);
                }
            } catch (error) {
                throw new Error(`Codex CLI verification failed. ${error?.message || error}`);
            }
            data.apiKey = "";
            if (!data.model) throw new Error('Select a Codex model.');
        } else if (data.provider === "opencode") {
            if (data.purpose !== "coding") {
                throw new Error("OpenCode Zen is currently supported for Coding Assistant purpose.");
            }
            data.apiKey = String(data.apiKey || "").trim();
            // Key and model are validated against the live Zen catalog; this
            // is a metadata request and does not generate tokens.
            await inspectOpenCodeModel({apiKey: data.apiKey, model: data.model});
        } else if (data.provider === "openrouter") {
            if (data.purpose !== "coding") {
                throw new Error("OpenRouter is currently supported for Coding Assistant purpose.");
            }
            data.apiKey = String(data.apiKey || "").trim();
            // Key and model are validated against live catalog metadata only;
            // no tokens are generated, keeping free-tier request budgets intact.
            await inspectOpenRouterModel({apiKey: data.apiKey, model: data.model});
        } else {
            const llm = new LLM({
                service: data.provider,
                apiKey: data.apiKey,
                model: data.model,
            });
            reserveLiveAiTestRequest();
            const isConnected = await llm.verifyConnection();
            if (!isConnected) {
                throw new Error(`API Key verification failed for ${data.provider} and model ${data.model}. Please check your API key and model.`);
            }
        }
        if (data.purpose === 'coding') {
            try { data.inputCapabilities = await discoverAssistantInputCapabilities(data); }
            catch { data.inputCapabilities = assistantInputCapabilities({...data, inputCapabilities: undefined}); }
        } else delete data.inputCapabilities;
        // Upsert assistant WITHOUT touching `default`
// (unless it's a brand-new item, and you want the very first one to be default)
        const key = `ai.${data.purpose}`;
        const now = new Date().toISOString();
        const list = assistantRecords(settings, data.purpose).slice();

        const norm = v => String(v ?? "").trim().toLowerCase();
        const target = norm(data.name);

        const i = list.findIndex(a => norm(a.name) === target);

        const {purpose, ...cleanData} = data;

        if (i >= 0) {
            const previous = list[i];
            if (previous?.provider === "codex-cli" && data.provider === "codex-cli") {
                const executableChanged = String(previous.executablePath || "") !== String(cleanData.executablePath || "");
                const runtimeChanged = String(previous.codexRuntime?.version || "") !== String(cleanData.codexRuntime?.version || "");
                if (executableChanged || runtimeChanged) {
                    stopCodexAuthProcess(previous.id, {
                        status: "interrupted",
                        message: "Codex authentication was reset because the executable or runtime changed.",
                    });
                }
            }
            list[i] = { ...list[i], ...cleanData, updatedAt: now };
            if (previous.provider === 'codex-cli' && data.provider !== 'codex-cli') delete list[i].reasoningEffort;
            if (data.provider !== "cloudflare") delete list[i].accountId;
            if (data.provider !== "ollama") {
                delete list[i].baseUrl;
                delete list[i].contextLength;
                delete list[i].ollamaOpenAICompatible;
            }
        } else {
            list.push({
                id: crypto.randomUUID(),
                ...cleanData,
                // optional: first ever becomes default
                default: list.length === 0,
                createdAt: now,
                updatedAt: now,
            });
        }

        settings.set(key, list);
        broadcastAIAssistantsUpdate();

        if (data.provider === "codex-cli") {
            const storedAssistant = list.find((item) => norm(item.name) === target);
            if (storedAssistant?.codexAuth?.status !== "authorized") {
                const invocation = resolvedInvocation || await resolveCodexCliInvocation({configuredPath: storedAssistant?.executablePath});
                updateCodexAssistantState(storedAssistant.id, {
                    codexAuth: {
                        status: "pending",
                        message: "Codex login started automatically. Complete the flow to authenticate.",
                        checkedAt: new Date().toISOString(),
                    },
                });
                launchCodexLoginUtilityProcess(storedAssistant, invocation);
            }
        }
    });

    ipcMain.handle(SettingsChannels.ai_assistants.CODEX_AUTH_STATUS, (_, id) => checkCli(id));

    ipcMain.handle(SettingsChannels.ai_assistants.CODEX_AUTH_LOGIN, async (_, assistantId) => {
        const list = assistantRecords(settings, 'coding');
        const assistant = list.find((item) => item.id === assistantId);
        if (assistant?.provider !== "codex-cli") {
            throw new Error("CLI assistant not found.");
        }

        // Set status to pending immediately so UI knows we started
        const startStatus = {
            status: "pending",
            message: "Starting Codex login...",
            checkedAt: new Date().toISOString(),
        };
        updateCodexAssistantState(assistant.id, { codexAuth: startStatus });

        const invocation = await resolveCodexCliInvocation({configuredPath: assistant.executablePath});
        const result = launchCodexLoginUtilityProcess(assistant, invocation);

        const latest = (assistantRecords(settings, 'coding')).find((item) => item.id === assistant.id);
        return {
            ...result,
            auth: latest?.codexAuth || startStatus,
        };
    });

    ipcMain.handle(SettingsChannels.ai_assistants.CODEX_AUTH_LOGOUT, async (_, assistantId) => {
        const list = assistantRecords(settings, 'coding');
        const assistant = list.find((item) => item.id === assistantId);
        if (assistant?.provider !== "codex-cli") {
            throw new Error("CLI assistant not found.");
        }
        stopCodexAuthProcess(assistant.id, {
            status: "cancelled",
            message: "Codex authentication was cancelled before sign out.",
        });
        const invocation = await resolveCodexCliInvocation({configuredPath: assistant.executablePath});
        const authStatus = await runCodexLogout(invocation);
        const updated = {
            status: authStatus.status,
            message: authStatus.message || null,
            checkedAt: new Date().toISOString(),
        };
        const nextList = list.map((item) => item.id === assistant.id ? { ...item, codexAuth: updated } : item);
        settings.set("ai.coding", nextList);
        broadcastAIAssistantsUpdate();
        return updated;
    });

    ipcMain.handle(SettingsChannels.ai_assistants.CODEX_AUTH_CANCEL, async (_, assistantId) => {
        const list = assistantRecords(settings, 'coding');
        const assistant = list.find((item) => item.id === assistantId);
        if (assistant?.provider !== "codex-cli") {
            throw new Error("CLI assistant not found.");
        }
        const message = "Codex authentication was cancelled.";
        stopCodexAuthProcess(assistant.id, {status: "cancelled", message});
        return {
            status: "cancelled",
            message,
            checkedAt: new Date().toISOString(),
        };
    });

    ipcMain.handle(SettingsChannels.ai_assistants.SET_DEFAULT, async (_, data) => {
        // Make exactly one assistant default by name (case-insensitive)
        const key = `ai.${data.purpose}`;
        const list = assistantRecords(settings, data.purpose).map(a => ({
            ...a,
            default: false,
        }));

        const norm = v => String(v ?? "").trim().toLowerCase();
        const idx = list.findIndex(a => norm(a.name) === norm(data.name));
        if (idx >= 0) {
            list[idx] = { ...list[idx], default: true, updatedAt: new Date().toISOString() };
        }
        settings.set(key, list);
        broadcastAIAssistantsUpdate();
    });

    ipcMain.handle(SettingsChannels.ai_assistants.REMOVE, async (_, data) => {
        const key = `ai.${data.purpose}`;
        const raw = assistantRecords(settings, data.purpose);

        if (!['chat', 'coding'].includes(data.purpose)) {
            throw new Error(`[REMOVE] invalid purpose "${data.purpose}"`);
        }
        console.log('[REMOVE] key', key, 'payload', { purpose: data.purpose, id: data.id, name: data.name });

        // --- helpers ---
        const norm = v => String(v ?? '').trim().toLowerCase();
        const sameId = (a, id) => id && a.id === id;
        const sameName = (a, name) => name && norm(a.name) === norm(name);
        const toMillis = v => {
            const t = new Date(v || 0).getTime();
            return Number.isFinite(t) ? t : 0;
        };
        const coerceDefault = v => v === true || v === 'true'; // booleanize

        // Normalize booleans (in case something stored strings)
        const list = raw.map(a => ({ ...a, default: coerceDefault(a.default) }));

        // --- locate item to remove ---
        const idx = list.findIndex(a => sameId(a, data.id) || sameName(a, data.name));
        if (idx === -1) {
            return list;
        }

        const [removed] = list.splice(idx, 1);

        if (data.purpose === "coding" && removed?.provider === "codex-cli") {
            stopCodexAuthProcess(removed.id, {
                status: "cancelled",
                message: "Codex authentication was cancelled because the assistant was removed.",
            });
        }

        // If nothing left, just save empty
        if (list.length === 0) {
            settings.set(key, []);
            broadcastAIAssistantsUpdate();
            return [];
        }

        // Do we still have a default after removal?
        let hasDefaultLeft = list.some(a => a.default);

        // If we removed a default OR no default exists, choose the most-recent one
        if (coerceDefault(removed?.default) || !hasDefaultLeft) {
            // pick most-recent by updatedAt (fallback createdAt)
            let bestIdx = 0;
            let bestT = toMillis(list[0].updatedAt || list[0].createdAt);

            for (let i = 1; i < list.length; i++) {
                const t = toMillis(list[i].updatedAt || list[i].createdAt);
                if (t > bestT) {
                    bestT = t;
                    bestIdx = i;
                }
            }

            // Flip defaults so exactly one is true
            const now = new Date().toISOString();
            for (let i = 0; i < list.length; i++) {
                list[i] = {
                    ...list[i],
                    default: i === bestIdx,
                    // bump recency for the chosen default so ordering is consistent
                    updatedAt: i === bestIdx ? now : list[i].updatedAt,
                };
            }
        }

        // Final guard: ensure exactly one default (in case upstream data was weird)
        if (!list.some(a => a.default)) {
            // choose most-recent defensively
            let bestIdx = 0;
            let bestT = toMillis(list[0].updatedAt || list[0].createdAt);
            for (let i = 1; i < list.length; i++) {
                const t = toMillis(list[i].updatedAt || list[i].createdAt);
                if (t > bestT) { bestT = t; bestIdx = i; }
            }
            list[bestIdx] = { ...list[bestIdx], default: true, updatedAt: new Date().toISOString() };
        } else {
            // normalize: if multiple defaults slipped in somehow, keep the most-recent one
            const defaultIdxs = list
                .map((a, i) => ({ i, t: toMillis(a.updatedAt || a.createdAt), d: a.default }))
                .filter(x => x.d)
                .sort((x, y) => y.t - x.t) // most recent first
                .map(x => x.i);

            if (defaultIdxs.length > 1) {
                for (let k = 1; k < defaultIdxs.length; k++) {
                    const i = defaultIdxs[k];
                    list[i] = { ...list[i], default: false };
                }
            }
        }

        settings.set(key, list);
        broadcastAIAssistantsUpdate();
    });
}
