import {FdoCodeBlock} from '../../common/FdoCodeBlock';
import {FdoDialog, FdoNotification, FdoProgress} from '../../common/FdoFeedback';
import {FdoActionBar} from '../../common/FdoActionBar';
import {FdoButton} from '../../common/FdoControls';
import CodexSetup from './CodexSetup';
import {diagnosticText, operationError} from '../../../utils/desktop/notificationContent';
import React, { useState, useEffect } from "react";
import {
    Button,
    Card,
    ControlGroup,
    Callout,
    Checkbox,
    Dialog,
    FormGroup,
    InputGroup,
    HTMLSelect,
    H2,
    NonIdealState,
    Spinner, Tag
} from "@blueprintjs/core";
import * as styles from "../../css/SettingsDialog.module.css";
import {AppToaster} from "../../AppToaster";
import {assistantInputCapabilities, imageSupportLabel, imageSupportOptionSuffix} from '../../../utils/ai/assistant/aiAssistantInputCapabilities';

const isCli = assistant => assistant.provider === "codex-cli";
const cliKey = ({id, provider, executablePath}) => JSON.stringify([id, provider, executablePath]);

const PROVIDERS = [
    {label: "Gemini API (Google)", value: "gemini"},
    {label: "Cloudflare Workers AI", value: "cloudflare"},
    { label: "OpenAI", value: "openai" },
    { label: "Anthropic", value: "anthropic" },
    { label: "OpenCode Zen (free and paid models)", value: "opencode" },
    { label: "OpenRouter (free and paid models)", value: "openrouter" },
    { label: "Ollama (local or remote)", value: "ollama" },
    {label: "Amazon Bedrock", value: "bedrock"},
    { label: "Codex CLI (separate installation)", value: "codex-cli" },
]

const MODEL_TIER_PROVIDERS = ["opencode", "openrouter"];
const MODEL_TIERS = [
    {label: "Free models", value: "free"},
    {label: "Paid models", value: "paid"},
];

function modelsForTier(models, provider, tier) {
    return MODEL_TIER_PROVIDERS.includes(provider)
        ? models.filter(model => tier === "free" ? model.free !== false : model.free === false)
        : models;
}

const PURPOSES = [
    { label: "Chat Assistant", value: "chat" },
    { label: "Coding Assistant", value: "coding" },
];

const THINKING_DEFAULTS = [
    { label: "Auto", value: "auto" },
    { label: "On", value: "on" },
    { label: "Off", value: "off" },
];

const EMPTY_CODEX_AUTH_DIALOG = {
    open: false,
    assistant: null,
    loading: false,
    action: "",
    autoCloseOnAuthorized: false,
};

function CliUpgradeGuide({guide}) {
    return <section className={styles.cliUpgrade} aria-label={guide.platform + " update instructions"}>
        <strong>{guide.platform} · {guide.shell}</strong>
        <ol>
            <li>{guide.instruction}
                {guide.command && <FdoCodeBlock command code={guide.command}/>}
            </li>
            <li>Find the updated executable.
                <FdoCodeBlock command code={guide.locate}/>
            </li>
            <li>{guide.select}</li>
        </ol>
    </section>;
}

export default function AIAssistantsPanel() {
    const [assistants, setAssistants] = useState([]);
    const [isLoading, setIsLoading] = useState(true);
    const [isSecuringCredentials, setIsSecuringCredentials] = useState(false);
    const [isDialogOpen, setIsDialogOpen] = useState(false);
    const [providerModels, setProviderModels] = useState([]);
    const [isLoadingModels, setIsLoadingModels] = useState(false);
    const [modelReload, setModelReload] = useState(0);
    const [modelsError, setModelsError] = useState("");
    const [modelInputCapabilities, setModelInputCapabilities] = useState(null);
    const [loadingInputCapabilities, setLoadingInputCapabilities] = useState(false);
    const [ollamaUrlEdit, setOllamaUrlEdit] = useState(null);
    const [assistantModelEdit, setAssistantModelEdit] = useState(null);
    const [savingOllamaMode, setSavingOllamaMode] = useState(null);
    const [codexAuthDialog, setCodexAuthDialog] = useState(EMPTY_CODEX_AUTH_DIALOG);

    const [form, setForm] = useState({
        name: "",
        provider: "openai",
        model: "",
        modelTier: "free",
        purpose: "chat",
        apiKey: "",
        baseUrl: "http://127.0.0.1:11434",
        contextLength: 32768,
        ollamaOpenAICompatible: true,
        accountId: "",
        awsRegion: "us-east-1",
        awsProfile: "",
        executablePath: "",
        defaultThinkingMode: "auto",
        firstResponseTimeoutMs: "",
    });

    const filteredModels = modelsForTier(providerModels, form.provider, form.modelTier);
    const displayedInputCapabilities = assistantInputCapabilities({provider: form.provider, model: form.model},
        modelInputCapabilities || providerModels.find(model => model.value === form.model)?.modelMetadata || {});

    useEffect(() => {
        let cancelled = false;
        setModelInputCapabilities(null);
        setLoadingInputCapabilities(false);
        if (!isDialogOpen || !form.model || form.purpose !== 'coding') return;
        const config = {provider: form.provider, model: form.model, apiKey: form.apiKey,
            baseUrl: form.baseUrl, accountId: form.accountId, ollamaOpenAICompatible: form.ollamaOpenAICompatible,
            awsRegion: form.awsRegion, awsProfile: form.awsProfile};
        const fallback = assistantInputCapabilities(config);
        if (fallback.source === 'integration') { setModelInputCapabilities(fallback); return; }
        if (typeof window.electron.settings.ai.getInputCapabilities !== 'function') return;
        setLoadingInputCapabilities(true);
        const timer = setTimeout(() => {
            window.electron.settings.ai.getInputCapabilities(config).then(capabilities => {
                if (!cancelled) setModelInputCapabilities(capabilities);
            }).catch(() => {
                if (!cancelled) setModelInputCapabilities({...fallback, reason: 'Capability metadata could not be checked. Image support remains unknown.'});
            }).finally(() => { if (!cancelled) setLoadingInputCapabilities(false); });
        }, 250);
        return () => { cancelled = true; clearTimeout(timer); };
    }, [isDialogOpen, form.provider, form.model, form.purpose, form.apiKey, form.baseUrl, form.accountId,
        form.ollamaOpenAICompatible, form.awsRegion, form.awsProfile]);

    useEffect(() => {
        if (!isDialogOpen) {
            setProviderModels([]);
            setIsLoadingModels(false);
            setModelsError("");
            return;
        }

        if (form.provider === "codex-cli") {
            let cancelled = false;

            (async () => {
                try {
                    setIsLoadingModels(true);
                    setModelsError("");
                    const models = await window.electron.settings.ai.getAvailableModels(form.provider, "", undefined, undefined, form.executablePath);
                    if (cancelled) return;
                    setProviderModels(models);
                    setForm(prev => ({...prev, model: prev.model || models[0]?.value || "", purpose: "coding"}));
                } catch (err) {
                    if (cancelled) return;
                    setProviderModels([]);
                    setModelsError(err.message || "Failed to load Codex models.");
                    setForm((prev) => ({ ...prev, purpose: "coding" }));
                } finally {
                    if (!cancelled) {
                        setIsLoadingModels(false);
                    }
                }
            })();

            return () => {
                cancelled = true;
            };
        }

        const apiKey = form.apiKey.trim();
        if ((!apiKey && !["ollama", "bedrock"].includes(form.provider)) || (form.provider === "cloudflare" && !/^[a-f0-9]{32}$/i.test(form.accountId.trim()))) {
            setProviderModels([]);
            setIsLoadingModels(false);
            setModelsError("");
            if (form.model) {
                setForm((prev) => ({ ...prev, model: "" }));
            }
            return;
        }

        let cancelled = false;

        (async () => {
            try {
                setIsLoadingModels(true);
                setModelsError("");
                const models = form.provider === "bedrock"
                    ? await window.electron.settings.ai.getAvailableModels(form.provider, "", undefined, undefined, undefined, undefined, form.awsRegion, form.awsProfile)
                    : form.provider === "ollama"
                    ? await window.electron.settings.ai.getAvailableModels(form.provider, apiKey, form.baseUrl, undefined, undefined, form.ollamaOpenAICompatible)
                    : await window.electron.settings.ai.getAvailableModels(form.provider, apiKey, form.baseUrl,
                        ...(form.provider === "cloudflare" ? [form.accountId.trim()] : []));
                if (cancelled) return;

                setProviderModels(models);
                setForm((prev) => {
                    const availableModels = modelsForTier(models, form.provider, prev.modelTier);
                    const hasCurrentModel = availableModels.some((model) => model.value === prev.model);
                    return {
                        ...prev,
                        model: hasCurrentModel ? prev.model : (availableModels[0]?.value || ""),
                    };
                });
            } catch (err) {
                if (cancelled) return;
                setProviderModels([]);
                setModelsError(diagnosticText(err.message) || `Failed to load ${form.provider} models.`);
                setForm((prev) => ({ ...prev, model: "" }));
            } finally {
                if (!cancelled) {
                    setIsLoadingModels(false);
                }
            }
        })();

        return () => {
            cancelled = true;
        };
    }, [form.apiKey, form.provider, form.baseUrl, form.accountId, form.executablePath, form.ollamaOpenAICompatible,
        form.awsRegion, form.awsProfile, isDialogOpen, modelReload]);

    useEffect(() => {
        (async () => {
            try {
                const list = await window.electron.settings.ai.getAssistants();
                setAssistants(list);
            } catch (e) {
                console.error(e);
            } finally {
                setIsLoading(false);
            }
        })();

        // Listen for real-time updates from the main process
        const handleUpdate = (_, updatedList) => {
            setAssistants(updatedList);
        };

        if (window.electron.settings.ai.on?.updated) {
            window.electron.settings.ai.on.updated(handleUpdate);
            return () => {
                window.electron.settings.ai.off?.updated?.(handleUpdate);
            };
        }
    }, []);

    const authRequest = React.useRef(0);
    // A settings broadcast from one check must not restart every other check.
    const probes = React.useRef(new Map());
    const [checked, setChecked] = useState({});
    useEffect(() => {
        const keys = new Set(assistants.filter(isCli).map(cliKey));
        for (const key of probes.current.keys()) {
            if (!keys.has(key)) probes.current.delete(key);
        }
        for (const assistant of assistants.filter(isCli)) {
            const key = cliKey(assistant);
            if (probes.current.has(key) || assistant.codexAuth?.status === "pending" ||
                (codexAuthDialog.open && codexAuthDialog.assistant?.id === assistant.id)) continue;
            const token = {};
            probes.current.set(key, token);
            const check = async () => {
                let auth;
                try {
                    auth = await window.electron.settings.ai.getCodexAuthStatus(assistant.id);
                    if (!auth?.status) throw Error();
                } catch {
                    auth = {status: "error", message: "Could not verify this CLI. Open Manage Auth to retry."};
                }
                if (probes.current.get(key) !== token) return;
                setAssistants(list => list.map(item => cliKey(item) === key ? {...item, codexAuth: auth} : item));
                setChecked(prev => ({...prev, [key]: auth}));
            };
            void check();
        }
    }, [assistants, codexAuthDialog]);

    useEffect(() => {
        if (!codexAuthDialog.open || codexAuthDialog.loading ||
            codexAuthDialog.assistant?.codexAuth?.status !== "pending") return;
        const timer = setTimeout(() => runCodexAuthAction("check"), 2000);
        return () => clearTimeout(timer);
    }, [codexAuthDialog]);

    const handleAdd = async () => {
        const validationError = !form.name.trim() ? "Assistant name is required."
            : !["codex-cli", "ollama", "bedrock"].includes(form.provider) && !form.apiKey.trim() ? "API key is required." : "";
        if (validationError) {
            AppToaster.show({message: validationError, intent: "danger"});
            return;
        }
        try {
            setIsLoading(true);
            const {reasoningEffort, baseUrl, contextLength, ollamaOpenAICompatible, accountId, awsRegion, awsProfile, firstResponseTimeoutMs, executablePath, ...assistantForm} = form;
            const nextForm = {
                ...assistantForm,
                ...(form.provider === "codex-cli" ? {executablePath, reasoningEffort: reasoningEffort || null} : {}),
                ...(form.provider === "ollama" ? {baseUrl, contextLength, ollamaOpenAICompatible} : {}),
                ...(form.provider === "cloudflare" ? {accountId: accountId.trim()} : {}),
                ...(form.provider === "bedrock" ? {awsRegion: awsRegion.trim(), awsProfile: awsProfile.trim()} : {}),
                ...(form.purpose === "coding" && firstResponseTimeoutMs !== "" ? {firstResponseTimeoutMs} : {}),
                default: true,
                apiKey: ["codex-cli", "bedrock"].includes(form.provider) ? "" : form.apiKey,
                purpose: ["codex-cli", "cloudflare", "opencode", "openrouter"].includes(form.provider) ? "coding" : form.purpose,
                defaultThinkingMode: form.defaultThinkingMode || "auto",
            };
            await window.electron.settings.ai.addAssistant(nextForm);
            const updated = await refreshAssistants();
            const addedAssistant = updated.find((item) =>
                item.name === form.name &&
                item.provider === form.provider &&
                item.purpose === (["codex-cli", "openrouter"].includes(form.provider) ? "coding" : form.purpose)
            );

            if (form.provider === "codex-cli" && addedAssistant) {
                if (addedAssistant.codexAuth?.status !== "authorized") {
                    setCodexAuthDialog({
                        open: true,
                        assistant: addedAssistant,
                        loading: false,
                        action: addedAssistant.codexAuth?.status === "pending" ? "login" : "",
                        autoCloseOnAuthorized: true,
                    });
                }
                AppToaster.show({
                    message: addedAssistant.codexAuth?.status === "authorized"
                        ? `AI Assistant “${form.name}” added successfully.`
                        : `AI Assistant “${form.name}” added and Codex authentication started.`,
                    intent: "success",
                });
            } else {
                AppToaster.show({
                    message: `AI Assistant “${form.name}” added successfully.`,
                    intent: "success",
                });
            }

            setIsDialogOpen(false);
            setForm({
                name: "",
                provider: "openai",
                model: "",
                modelTier: "free",
                purpose: "chat",
                apiKey: "",
                baseUrl: "http://127.0.0.1:11434",
                contextLength: 32768,
                ollamaOpenAICompatible: true,
                accountId: "",
                awsRegion: "us-east-1",
                awsProfile: "",
                executablePath: "",
                defaultThinkingMode: "auto",
                firstResponseTimeoutMs: "",
            });
        } catch (err) {
            AppToaster.show({ message: operationError("Could not add the AI assistant", err, "Review the assistant configuration and try again."), intent: "danger" });
        } finally {
            setIsLoading(false);
        }
    };

    const setDefault = async (name, purpose) => {
        try {
            await window.electron.settings.ai.setDefaultAssistant({name, purpose});
            const list = await window.electron.settings.ai.getAssistants();
            setAssistants(list);
        } catch (err) {
            AppToaster.show({ message: operationError("Could not change the default AI assistant", err, "Review the assistant configuration and try again."), intent: "danger" });
        }
    };

    const saveOllamaUrl = async () => {
        const {id, value} = ollamaUrlEdit;
        setOllamaUrlEdit({...ollamaUrlEdit, saving: true});
        try {
            await window.electron.settings.ai.updateOllamaUrl(id, value.trim());
            setOllamaUrlEdit(null);
            await refreshAssistants();
            AppToaster.show({message: "Ollama server URL updated.", intent: "success"});
        } catch (error) {
            setOllamaUrlEdit(current => current && {...current, saving: false});
            AppToaster.show({message: diagnosticText(error.message) || "Could not update the Ollama server URL.", intent: "danger"});
        }
    };

    const startAssistantModelEdit = async assistant => {
        const identity = {id: assistant.id, name: assistant.name, provider: assistant.provider, purpose: assistant.purpose};
        const matches = current => current?.assistant?.purpose === identity.purpose &&
            (identity.id ? current.assistant.id === identity.id : current.assistant.name === identity.name && current.assistant.provider === identity.provider);
        setAssistantModelEdit({assistant: identity, model: "", models: [], tier: "free", loading: true, saving: false, error: ""});
        try {
            const models = await window.electron.settings.ai.getAssistantModels(identity);
            const selectedModel = models.find(model => model.value === assistant.model);
            setAssistantModelEdit(current => matches(current) ? {...current, models, loading: false,
                tier: selectedModel?.free === false ? "paid" : "free",
                model: selectedModel ? assistant.model : ""} : current);
        } catch (error) {
            setAssistantModelEdit(current => matches(current) ? {...current, loading: false,
                error: diagnosticText(error.message) || "Could not load this assistant's available models."} : current);
        }
    };

    const saveAssistantModel = async () => {
        const edit = assistantModelEdit;
        if (!edit?.model || !edit.assistant) return;
        setAssistantModelEdit(current => current?.assistant === edit.assistant ? {...current, saving: true, error: ""} : current);
        try {
            await window.electron.settings.ai.updateAssistantModel(edit.assistant, edit.model);
            setAssistantModelEdit(null);
            await refreshAssistants();
            AppToaster.show({message: "AI assistant model updated.", intent: "success"});
        } catch (error) {
            setAssistantModelEdit(current => current?.assistant === edit.assistant ? {...current, saving: false,
                error: diagnosticText(error.message) || "Could not update this assistant's model."} : current);
        }
    };

    const saveOllamaMode = async (id, enabled) => {
        setSavingOllamaMode(id);
        try {
            await window.electron.settings.ai.updateOllamaMode(id, enabled);
            await refreshAssistants();
        } catch (error) {
            AppToaster.show({message: diagnosticText(error.message) || "Could not change the Ollama API mode.", intent: "danger"});
        } finally {
            setSavingOllamaMode(null);
        }
    };

    const handleDelete = async (data) => {
        try {
            await window.electron.settings.ai.removeAssistant(data);
            const list = await window.electron.settings.ai.getAssistants();
            setAssistants(list);
            AppToaster.show({ message: `AI Assistant “${data.name}” removed.`, intent: "success" });
        } catch (err) {
            AppToaster.show({ message: operationError("Could not remove the AI assistant", err, "Review the assistant configuration and try again."), intent: "danger" });
        }
    };

    const refreshAssistants = async () => {
        const list = await window.electron.settings.ai.getAssistants();
        setAssistants(list);
        return list;
    };

    const closeCodexAuthDialog = () => {
        authRequest.current++;
        setCodexAuthDialog(EMPTY_CODEX_AUTH_DIALOG);
    };

    const openCodexAuthDialog = (assistant, action = "check") => {
        setCodexAuthDialog({...EMPTY_CODEX_AUTH_DIALOG, open: true, assistant});
        if (assistant.codexAuth?.status !== "pending") void runCodexAuthAction(action, assistant);
    };

    const runCodexAuthAction = async (action, assistant = codexAuthDialog.assistant) => {
        const id = assistant?.id;
        if (!id) return;
        const request = ++authRequest.current;

        setCodexAuthDialog(prev => ({...prev, loading: true, action}));
        const ai = window.electron.settings.ai;
        let latest = assistant;
        let auth;
        try {
            if (action === "check") auth = await ai.getCodexAuthStatus(id);
            if (action === "choose") auth = await ai.chooseCodexExecutable(id);
            if (action === "login") auth = (await ai.startCodexLogin(id))?.auth;
            if (action === "logout") auth = await ai.codexLogout(id);
            if (action === "cancel") auth = await ai.cancelCodexAuth(id);
            if (request !== authRequest.current) return;
            latest = (await refreshAssistants()).find(item => item.id === id);
            if (!latest || latest.provider !== assistant.provider) throw Error();
            if (action === "choose" && !auth) auth = await ai.getCodexAuthStatus(id);
            if (!auth?.status) throw Error();
        } catch {
            auth = {status: "error", message: "Unable to confirm authentication. Check your CLI installation and try again."};
        }
        if (request !== authRequest.current) return;
        const key = cliKey(latest || assistant);
        probes.current.set(key, {});
        if (!auth.rejectedPath) setChecked(prev => ({...prev, [key]: auth}));
        if (!auth.rejectedPath) setAssistants(list => list.map(item => cliKey(item) === key ? {...item, codexAuth: auth} : item));
        setCodexAuthDialog(prev => ({
            ...prev, loading: false, action: "",
            assistant: {...(latest || assistant), codexAuth: auth},
            autoCloseOnAuthorized: action === "login" || (prev.autoCloseOnAuthorized && action === "check"),
        }));
    };

    useEffect(() => {
        if (!codexAuthDialog.open || codexAuthDialog.loading) return;
        if (!codexAuthDialog.autoCloseOnAuthorized) return;
        if (codexAuthDialog.assistant?.codexAuth?.status !== "authorized") return;
        const timeout = setTimeout(() => {
            closeCodexAuthDialog();
            AppToaster.show({ message: `Codex is authenticated and ready for AI Coding Assistant.`, intent: "success" });
        }, 1500);
        return () => clearTimeout(timeout);
    }, [codexAuthDialog.open, codexAuthDialog.loading, codexAuthDialog.autoCloseOnAuthorized, codexAuthDialog.assistant?.codexAuth?.status]);

    const formatCodexAuthLabel = (status) => {
        switch (status) {
            case "checking": return "Checking…";
            case "authorized":
                return "Authenticated";
            case "pending":
                return "Authentication in progress";
            case "unauthorized":
                return "Sign-in required";
            case "timeout":
                return "Authentication timed out";
            case "interrupted":
                return "Authentication interrupted";
            case "cancelled":
                return "Authentication cancelled";
            case "error":
                return "Authentication error";
            default:
                return "Could not confirm sign-in";
        }
    };

    const formatCheckedAt = (checkedAt) => {
        if (!checkedAt) return "Not checked yet";
        const time = new Date(checkedAt).getTime();
        if (!Number.isFinite(time)) return "Not checked yet";
        const diffMs = Date.now() - time;
        if (diffMs < 60_000) return "Last checked just now";
        const diffMin = Math.round(diffMs / 60_000);
        if (diffMin < 60) return `Last checked ${diffMin} min ago`;
        const diffHr = Math.round(diffMin / 60);
        if (diffHr < 24) return `Last checked ${diffHr} hr ago`;
        return `Last checked ${new Date(checkedAt).toLocaleString()}`;
    };

    const formatCodexAuthCardMessage = (assistant) => {
        const status = assistant?.codexAuth?.status || "unknown";
        const message = String(assistant?.codexAuth?.message || "").trim();
        if (message) return message;
        if (status === "authorized") return `Codex authentication is active.`;
        if (status === "pending") return `Codex login is in progress.`;
        if (status === "unauthorized") return "Sign in is required.";
        return "Open Manage Auth to check the installation and try again.";
    };

    const authRuntime = codexAuthDialog.assistant?.codexRuntime;

    const codexAuthStatus = codexAuthDialog.assistant?.codexAuth?.status || "unknown";
    const rejectedPath = codexAuthDialog.assistant?.codexAuth?.rejectedPath;
    const busy = codexAuthDialog.loading;
    const pending = codexAuthStatus === "pending";
    const authorized = codexAuthStatus === "authorized" && !busy;
    const progressLabel = ({
        login: "Starting sign-in…", logout: "Signing out…", cancel: "Cancelling sign-in…",
        choose: "Checking installation…", check: "Checking authentication…",
    })[codexAuthDialog.action];

    return (
        <div className={styles["card-panel"]}>
            <div className={styles["card-setting-header"]}>
                <H2 style={{ margin: 0 }}>AI Assistants</H2>
                <div style={{ display: "flex", gap: "8px", marginLeft: "auto", borderRadius: "6px" }}>
                    <Button
                        icon="add"
                        text="Add Assistant"
                        intent="primary"
                        onClick={() => setIsDialogOpen(true)}
                    />
                </div>
            </div>

            <Callout icon="lock" style={{marginBottom: 16}}
                intent={assistants.some(assistant => assistant.credentialMigrationPending) ? 'warning' : 'none'}
                title={assistants.some(assistant => assistant.credentialMigrationPending) ? 'Credential migration needs your keychain' : 'OS-protected credentials'}>
                {assistants.some(assistant => assistant.credentialMigrationPending)
                    ? 'Existing API keys still need OS protection. Legacy values are removed only after verified migration succeeds.'
                    : 'Saved API keys use your operating system credential store and are never returned in the assistant list.'}
                {' '}CLI providers manage their own sign-in credentials. Amazon Bedrock uses your AWS SDK credential chain or a named AWS profile; FDO does not store AWS keys.
                {assistants.some(assistant => assistant.credentialMigrationPending) && <>
                    <p>Existing keys are preserved. Unlock your system keychain, then retry migration.</p>
                    <Button icon="refresh" text="Retry credential migration" loading={isSecuringCredentials} onClick={async () => {
                        setIsSecuringCredentials(true);
                        try {await window.electron.settings.ai.secureCredentials();await refreshAssistants();}
                        catch (error) {AppToaster.show({message: operationError('Could not secure AI credentials', error, 'Unlock or configure your system keychain, then retry.'), intent:'danger'});}
                        finally {setIsSecuringCredentials(false);}
                    }}/>
                </>}
            </Callout>
            {isLoading ? (
                <Spinner />
            ) : assistants.length === 0 ? (
                <NonIdealState
                    icon="manual"
                    title="No AI Assistants yet"
                    description="Add your first AI Assistant to integrate intelligent collaboration into your workflow."
                />
            ) : (
                <div>
                    {assistants.map((record) => {
                        const cli = isCli(record);
                        const managing = busy && codexAuthDialog.assistant?.id === record.id;
                        const checking = cli && (managing || (!checked[cliKey(record)] && record.codexAuth?.status !== "pending"));
                        const result = checked[cliKey(record)];
                        const upgrade = cli && !checking && record.codexAuth?.status === "error" &&
                            result?.checkedAt === record.codexAuth.checkedAt && result?.upgradeGuide;
                        const ready = !cli || (!checking && record.codexAuth?.status === "authorized");
                        const a = checking ? {...record, codexAuth: {status: "checking"}} : record;
                        const editingModel = !!assistantModelEdit?.assistant && assistantModelEdit.assistant.purpose === a.purpose &&
                            (assistantModelEdit.assistant.id ? assistantModelEdit.assistant.id === a.id : !a.id &&
                                assistantModelEdit.assistant.name === a.name && assistantModelEdit.assistant.provider === a.provider);
                        const editableModels = modelsForTier(assistantModelEdit?.models || [], a.provider, assistantModelEdit?.tier);
                        return (
                        <Card key={a.id || a.name} style={{padding: "12px 16px"}} interactive={ready}
                            onClick={ready ? event => {
                                if (!event.target.closest("button, input, a, select")) void setDefault(a.name, a.purpose);
                            } : undefined}>
                            <div>
                                <H2 style={{ margin: 0 }}>{a.name} {a.default === true && <Tag intent={"success"}>default</Tag>}</H2>
                                <Button
                                    icon="trash"
                                    variant={"minimal"}
                                    intent="danger"
                                    style={{ float: "right" }}
                                    onClick={(e) => { e.stopPropagation(); void handleDelete({name: a.name, purpose: a.purpose, id: a.id}); }}
                                />
                            </div>
                            <p>
                                <b>Provider:</b> {PROVIDERS.find((m) => m.value === a.provider)?.label || a.provider}
                            </p>
                            {editingModel ? (
                                <>
                                    {MODEL_TIER_PROVIDERS.includes(a.provider) && <div className={styles["assistant-model-tier"]} onClick={e => e.stopPropagation()}>
                                        <b>Model pricing:</b>
                                        <HTMLSelect aria-label={`${a.name} model pricing`} value={assistantModelEdit.tier}
                                            disabled={assistantModelEdit.loading || assistantModelEdit.saving}
                                            options={MODEL_TIERS}
                                            onChange={event => setAssistantModelEdit(current => {
                                                const tier = event.target.value;
                                                const models = modelsForTier(current.models, a.provider, tier);
                                                return {...current, tier, model: models.some(model => model.value === current.model)
                                                    ? current.model : (models[0]?.value || "")};
                                            })}/>
                                    </div>}
                                    <div className={styles["assistant-model-editor"]} onClick={e => e.stopPropagation()}>
                                        <b className={styles["assistant-model-label"]}>Model:</b>
                                        <HTMLSelect fill aria-label={`${a.name} model`} value={assistantModelEdit.model}
                                            disabled={assistantModelEdit.loading || assistantModelEdit.saving || editableModels.length === 0}
                                            options={assistantModelEdit.loading ? [{label: "Loading models…", value: ""}] : [
                                                {label: "Select a model", value: ""},
                                                ...editableModels.map(model => ({label: model.label || model.value, value: model.value})),
                                            ]}
                                            onChange={event => setAssistantModelEdit(current => ({...current, model: event.target.value}))}/>
                                        <div className={styles["assistant-model-actions"]}>
                                            <Button size="small" intent="primary" text="Save model" loading={assistantModelEdit.saving}
                                                disabled={assistantModelEdit.loading || !assistantModelEdit.model || assistantModelEdit.model === a.model}
                                                onClick={() => void saveAssistantModel()}/>
                                            <Button size="small" text="Cancel" disabled={assistantModelEdit.saving}
                                                onClick={() => setAssistantModelEdit(null)}/>
                                        </div>
                                        {assistantModelEdit.error && <span className={styles["assistant-model-error"]} role="alert">{assistantModelEdit.error}</span>}
                                    </div>
                                </>
                            ) : (
                                <p>
                                    <b>Model:</b> {a.model}{" "}
                                    <Button size="small" variant="minimal" icon="edit" text="Change model"
                                        onClick={e => {e.stopPropagation(); void startAssistantModelEdit(a);}}/>
                                </p>
                            )}
                            {a.provider === "bedrock" && <p>
                                <b>AWS region:</b> {a.awsRegion || "us-east-1"}{a.awsProfile ? ` · profile ${a.awsProfile}` : " · default credential chain"}
                            </p>}
                            {a.provider === "ollama" && (ollamaUrlEdit?.id === a.id ? (
                                <div style={{display: "flex", gap: 8, alignItems: "center", marginBottom: 8}} onClick={e => e.stopPropagation()}>
                                    <b>Server URL:</b>
                                    <InputGroup aria-label="Ollama server URL" style={{minWidth: 280}} value={ollamaUrlEdit.value} autoFocus
                                        onChange={e => setOllamaUrlEdit({...ollamaUrlEdit, value: e.target.value})}
                                        onKeyDown={e => { if (e.key === "Enter") void saveOllamaUrl(); if (e.key === "Escape") setOllamaUrlEdit(null); }} />
                                    <Button size="small" intent="primary" text="Save" loading={ollamaUrlEdit.saving} onClick={() => void saveOllamaUrl()} />
                                    <Button size="small" text="Cancel" disabled={ollamaUrlEdit.saving} onClick={() => setOllamaUrlEdit(null)} />
                                </div>
                            ) : (
                                <p>
                                    <b>Server URL:</b> {a.baseUrl}{" "}
                                    <Button size="small" variant="minimal" icon="edit" text="Change"
                                        onClick={e => { e.stopPropagation(); setOllamaUrlEdit({id: a.id, value: a.baseUrl || "", saving: false}); }} />
                                </p>
                            ))}
                            {a.provider === "ollama" && <div onClick={e => e.stopPropagation()}>
                                <Checkbox label="Use OpenAI-compatible API"
                                    checked={a.ollamaOpenAICompatible ?? /\/v1\/?$/.test(a.baseUrl || "")}
                                    disabled={savingOllamaMode === a.id}
                                    onChange={e => void saveOllamaMode(a.id, e.target.checked)}/>
                            </div>}
                            {a.purpose === 'coding' && <p><b>Screenshots:</b> {imageSupportLabel(assistantInputCapabilities(a))}</p>}
                            <p>
                                {a.provider === "codex-cli" ? <><b>Reasoning effort</b> {a.reasoningEffort || "CLI default"}</> : <>
                                <b>Default Thinking:</b>{" "}
                                {THINKING_DEFAULTS.find((item) => item.value === (a.defaultThinkingMode || "auto"))?.label || "Auto"}</>}
                            </p>
                            <p>
                                <b>Purpose:</b>{" "}
                                {PURPOSES.find((p) => p.value === a.purpose)?.label || a.purpose}
                            </p>
                    {a.provider === "codex-cli" && <CodexSetup assistant={a} busy={checking} onCheck={() => openCodexAuthDialog(a)} onChoose={() => openCodexAuthDialog(a, "choose")}/>}
                    {cli ? (
                                <>
                                    <div className={styles["assistant-meta-row"]}>
                                        <div className={styles["assistant-meta-label"]}>Executable:</div>
                                        <div className={styles["assistant-meta-value"]}>
                                            <span className={styles["dialog-code-value"]}>{a.executablePath || "Auto-detected"}</span>
                                        </div>
                                        {!checking && a.codexRuntime && !a.codexRuntime.bundled ? (
                                            <>
                                                <div className={styles["assistant-meta-label"]}>Runtime:</div>
                                                <div className={styles["assistant-meta-value"]}>
                                                    <span className={styles["dialog-code-value"]}>
                                                        {a.codexRuntime.source}
                                                        {a.codexRuntime.version ? ` (${a.codexRuntime.version})` : ""}
                                                        {a.codexRuntime.bundled ? " [bundled]" : ""}
                                                    </span>
                                                </div>
                                            </>
                                        ) : null}
                                        {a.provider === "codex-cli" ? (
                                            <>
                                                <div className={styles["assistant-meta-label"]}>Auth:</div>
                                                <div className={styles["assistant-meta-value"]}>
                                                    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, marginBottom: 6 }}>
                                                        <Tag intent={
                                                            (a.codexAuth?.status || "unknown") === "authorized" ? "success" :
                                                                (a.codexAuth?.status || "unknown") === "pending" ? "warning" :
                                                                    (a.codexAuth?.status || "unknown") === "unauthorized" ? "danger" : "none"
                                                        }>
                                                            {formatCodexAuthLabel(a.codexAuth?.status || "unknown")}
                                                        </Tag>
                                                        {a.codexAuth?.checkedAt ? (
                                                            <span style={{ color: "var(--bp6-text-color-muted, #5f6b7c)", fontSize: 12 }}>
                                                                {formatCheckedAt(a.codexAuth.checkedAt)}
                                                            </span>
                                                        ) : null}
                                                    </div>
                                                    {checking ? <FdoProgress label={`${a.name} · ${managing ? progressLabel : "Checking authentication"}`}/> :
                                                        <span role="status">{formatCodexAuthCardMessage(a)}</span>}
                                                    {upgrade && <CliUpgradeGuide guide={upgrade}/>}
                                                </div>
                                            </>
                                        ) : null}
                                    </div>
                                    {a.provider === "codex-cli" ? (
                                        <div className={styles["assistant-card-actions"]}>
                                            <Button
                                                size="small"
                                                text="Manage Auth" disabled={checking}
                                                icon="key"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    openCodexAuthDialog(a);
                                                }}
                                            />
                                        </div>
                                    ) : null}
                                </>
                            ) : null}
                        </Card>
                    );})}
                </div>
            )}

            {/* Dialog */}
            <Dialog
                isOpen={isDialogOpen}
                onClose={() => setIsDialogOpen(false)}
                title="Add AI Assistant"
                canOutsideClickClose={!isLoading}
            >
                <div className="bp6-dialog-body">

                    <FormGroup label="Name" labelFor="ai-name">
                        <InputGroup
                            id="ai-name"
                            placeholder="e.g. Project Advisor"
                            value={form.name}
                            onChange={(e) => setForm({ ...form, name: e.target.value })}
                        />
                    </FormGroup>

                    <FormGroup label="Provider" labelFor="ai-provider">
                        <HTMLSelect
                            id="ai-provider"
                            options={PROVIDERS}
                            value={form.provider}
                            onChange={(e) => {
                                const provider = e.target.value;
                                setForm({
                                    ...form,
                                    provider, reasoningEffort: "",
                                    purpose: ["codex-cli", "cloudflare", "opencode", "openrouter"].includes(provider) ? "coding" : form.purpose,
                                    model: "",
                                    modelTier: "free",
                                    firstResponseTimeoutMs: "",
                                });
                            }}
                        />
                    </FormGroup>

                    {form.provider === "cloudflare" ? (
                        <FormGroup label="Cloudflare account ID" labelFor="ai-cloudflare-account"
                            helperText="Use an account-scoped Workers AI API token below. Screenshot requests need a vision model.">
                            <InputGroup id="ai-cloudflare-account" value={form.accountId} placeholder="32-character account ID"
                                onChange={e => setForm({...form, accountId: e.target.value})} />
                        </FormGroup>
                    ) : null}

                    {form.provider === "bedrock" && <>
                        <FormGroup label="AWS region" labelFor="ai-bedrock-region"
                            helperText="Region used for model discovery and inference; for example, us-east-1.">
                            <InputGroup id="ai-bedrock-region" value={form.awsRegion}
                                onChange={e => setForm({...form, awsRegion: e.target.value})} />
                        </FormGroup>
                        <FormGroup label="AWS profile (optional)" labelFor="ai-bedrock-profile"
                            helperText="Leave empty to use the standard AWS SDK credential chain, including environment credentials and attached IAM roles.">
                            <InputGroup id="ai-bedrock-profile" value={form.awsProfile} placeholder="default"
                                onChange={e => setForm({...form, awsProfile: e.target.value})} />
                        </FormGroup>
                    </>}

                    {MODEL_TIER_PROVIDERS.includes(form.provider) && <FormGroup label="Model pricing" labelFor="ai-model-tier"
                        helperText="Choose whether to browse free or paid models.">
                        <HTMLSelect id="ai-model-tier" options={MODEL_TIERS} value={form.modelTier}
                            onChange={event => {
                                const modelTier = event.target.value;
                                const models = modelsForTier(providerModels, form.provider, modelTier);
                                setForm(current => ({...current, modelTier,
                                    model: models.some(model => model.value === current.model)
                                        ? current.model : (models[0]?.value || "")}));
                            }}/>
                    </FormGroup>}

                    <FormGroup label={form.provider === "codex-cli" ? "Codex Model" : "Model"} labelFor="ai-model">
                        <HTMLSelect
                            id="ai-model"
                            options={
                                isLoadingModels
                                    ? [{ label: `Loading ${PROVIDERS.find((p) => p.value === form.provider)?.label || form.provider} models...`, value: "" }]
                                    : filteredModels.length > 0
                                        ? filteredModels.map(model => ({label: form.purpose === 'coding' ? `${model.label}${imageSupportOptionSuffix(
                                            model.value === form.model && modelInputCapabilities ? modelInputCapabilities
                                                : assistantInputCapabilities({provider: form.provider, model: model.value}, model.modelMetadata || model))}` : model.label, value: model.value}))
                                        : [{ label: form.provider === "codex-cli"
                                            ? "No Codex models available"
                                            : form.provider === "bedrock" ? "Configure AWS credentials to discover models"
                                                : ((form.apiKey.trim() || form.provider === "ollama") ? `No ${PROVIDERS.find((p) => p.value === form.provider)?.label || form.provider} models available` : `Enter API key to load ${PROVIDERS.find((p) => p.value === form.provider)?.label || form.provider} models`), value: "" }]
                            }
                            value={form.model}
                            disabled={isLoadingModels || filteredModels.length === 0}
                            onChange={(e) =>
                                setForm({ ...form, model: e.target.value, reasoningEffort: "" })
                            }
                        />
                        {modelsError ? (
                            <div style={{ marginTop: "6px", color: "var(--bp6-text-color-muted, #5f6b7c)", fontSize: "12px" }}>
                                {modelsError}
                            </div>
                        ) : null}
                        {form.purpose === 'coding' && form.model && <div style={{marginTop: '8px'}} role="status">
                            <Tag>{loadingInputCapabilities ? 'Checking image support…' : imageSupportLabel(displayedInputCapabilities)}</Tag>
                            {displayedInputCapabilities.reason && <p>{displayedInputCapabilities.reason}</p>}
                        </div>}
                        {form.provider === "codex-cli" ? (
                            <div style={{ marginTop: "6px", color: "var(--bp6-text-color-muted, #5f6b7c)", fontSize: "12px" }}>
                                Install Codex CLI separately to use this coding assistant. FDO loads models from your local installation. Saving checks the model catalog without running an AI request. Sign-in opens automatically when authentication is needed.
                            </div>
                        ) : null}
                    </FormGroup>

                    <FormGroup label="Purpose" labelFor="ai-purpose">
                        <HTMLSelect
                            id="ai-purpose"
                            options={PURPOSES}
                            value={form.purpose}
                            disabled={["codex-cli", "cloudflare", "opencode", "openrouter"].includes(form.provider)}
                            onChange={(e) => setForm({ ...form, purpose: e.target.value })}
                        />
                    </FormGroup>

                    {form.purpose === "coding" ? (
                        <FormGroup label="First answer timeout (seconds)" labelFor="ai-first-response-timeout"
                            helperText="Initial wait for answer text; confirmed reasoning or buffered generation can use up to 3× this time. Blank uses 240 seconds (300 for local, routed, and CLI providers); 10–600 seconds. Stop remains available.">
                            <InputGroup id="ai-first-response-timeout" type="number" min="10" max="600" step="1"
                                placeholder={["cloudflare", "ollama", "opencode", "openrouter", "codex-cli"].includes(form.provider) ? "300" : "240"}
                                value={form.firstResponseTimeoutMs === "" ? "" : Number(form.firstResponseTimeoutMs) / 1000}
                                onChange={e => setForm({...form, firstResponseTimeoutMs: e.target.value === "" ? "" : Number(e.target.value) * 1000})} />
                        </FormGroup>
                    ) : null}

                    {form.provider === "codex-cli" ? (
                        <FormGroup label="Reasoning effort" labelFor="codex-effort">
                            <HTMLSelect id="codex-effort" value={form.reasoningEffort || ""}
                                options={[{value:"",label:"CLI default"}, ...(filteredModels.find(m => m.value === form.model)?.efforts || [])]}
                                onChange={e => setForm({...form, reasoningEffort:e.target.value})}/>
                        </FormGroup>
                    ) : <FormGroup label="Default Thinking Mode" labelFor="ai-thinking-default">
                        <HTMLSelect
                            id="ai-thinking-default"
                            options={THINKING_DEFAULTS}
                            value={form.defaultThinkingMode || "auto"}
                            onChange={(e) => setForm({ ...form, defaultThinkingMode: e.target.value })}
                        />
                    </FormGroup>}

                    {form.provider === "codex-cli" ? (
                        <>
                            <FormGroup label="Codex CLI location" labelFor="ai-codex-path"
                                helperText="Codex CLI is not bundled with FDO. Leave empty to find 'codex' on your PATH, or type/paste the full path (for example ~/.npm-global/bin/codex). Hidden folders are fine when typing the path.">
                                <ControlGroup fill>
                                    <InputGroup id="ai-codex-path" fill placeholder="Auto-detect 'codex' from PATH"
                                        value={form.executablePath}
                                        onChange={e => setForm({...form, executablePath: e.target.value})}/>
                                    <Button text="Browse…" onClick={async () => {
                                        const file = await window.electron.system.openFileDialog({title:'Choose Codex CLI executable',properties:['openFile','showHiddenFiles'],defaultPath:undefined});
                                        if (file) setForm(previous => ({...previous, executablePath:file}));
                                    }}/>
                                </ControlGroup>
                                <div style={{marginTop: '8px', display: 'flex', gap: '8px', alignItems: 'center'}}>
                                    <Button text="Test Codex CLI" loading={isLoadingModels} onClick={() => setModelReload(value => value + 1)}/>
                                    <Button variant="minimal" text="Installation guide" onClick={() => window.electron.system.openExternal('https://developers.openai.com/codex/cli/')}/>
                                </div>
                                <div style={{marginTop: '6px', fontSize: '12px'}} role="status">
                                    {isLoadingModels ? 'Looking for Codex CLI…'
                                        : modelsError ? `Codex CLI not usable: ${modelsError}`
                                        : providerModels.length ? 'Codex CLI found and ready.' : ''}
                                </div>
                            </FormGroup>
                        </>
                    ) : form.provider === "ollama" ? (
                        <>
                            <Checkbox label="Use OpenAI-compatible API" checked={form.ollamaOpenAICompatible}
                                onChange={e => setForm({...form, ollamaOpenAICompatible: e.target.checked})}/>
                            <FormGroup label="Ollama server URL" labelFor="ai-ollama-url">
                                <InputGroup id="ai-ollama-url" value={form.baseUrl}
                                    onChange={e => setForm({...form, baseUrl: e.target.value})} />
                            </FormGroup>
                            {!form.ollamaOpenAICompatible && <FormGroup label="Context length (tokens)" labelFor="ai-ollama-context"
                                helperText="Maximum context window for requests. Requests that do not fit are rejected without shortening the input. Larger contexts need more memory. Screenshot requests require a model with vision support.">
                                <InputGroup id="ai-ollama-context" type="number" min="4096" max="262144" value={form.contextLength}
                                    onChange={e => setForm({...form, contextLength: e.target.value})} />
                            </FormGroup>}
                            {form.ollamaOpenAICompatible && <p>Context length and thinking are configured on the server for OpenAI-compatible requests.</p>}
                            <FormGroup label="Access token (optional)" labelFor="ai-ollama-token"
                                helperText="Sent as “Authorization: Bearer <token>” for servers or proxies that require it. Leave empty for a local server. Tokens are sent only over HTTPS or to localhost.">
                                <InputGroup id="ai-ollama-token" type="password" autoComplete="off" value={form.apiKey}
                                    onChange={e => setForm({...form, apiKey: e.target.value})} />
                            </FormGroup>
                            <p>Uses models available on your local or remote Ollama server, for chat and coding.</p>
                        </>
                    ) : form.provider === "bedrock" ? (
                        <p>Model discovery uses AWS Bedrock metadata only. Requests use the selected model’s Converse API with the AWS SDK credential chain.</p>
                    ) : (
                        <FormGroup
                            label={form.provider === "cloudflare" ? "API Token" : "API Key"}
                            labelFor={"ai-key"}
                        >
                            <InputGroup
                                id="ai-key"
                                placeholder={form.provider === "cloudflare" ? "Cloudflare API token" : form.provider === "gemini" ? "Google AI Studio API key" : form.provider === "opencode" ? "OpenCode Zen key (sk-...)" : form.provider === "openrouter" ? "OpenRouter key (sk-or-...)" : "sk-..."}
                                type="password"
                                value={form.apiKey}
                                onChange={(e) => {
                                    const value = e.target.value;
                                    setForm({
                                        ...form,
                                        apiKey: value,
                                    });
                                }}
                            />
                        </FormGroup>
                    )}

                </div>

                <div className="bp6-dialog-footer">
                    <div className="bp6-dialog-footer-actions">
                        <Button text="Cancel" onClick={() => setIsDialogOpen(false)} disabled={isLoading} />
                        <Button
                            intent="primary"
                            text="Add Assistant"
                            onClick={handleAdd}
                            loading={isLoading}
                            disabled={!form.model || !form.name.trim() || (form.provider === "codex-cli" &&
                                !filteredModels.some(m => m.value === form.model && (!form.reasoningEffort || m.efforts?.includes(form.reasoningEffort))))}
                        />
                    </div>
                </div>
            </Dialog>
            <FdoDialog isOpen={codexAuthDialog.open} onClose={closeCodexAuthDialog}
                title="Manage Codex Auth" style={{width: "min(540px, calc(100vw - 24px))"}}>
                {codexAuthDialog.assistant && <div className={styles.cliAuth}>
                    <section>
                        <strong>{codexAuthDialog.assistant.name}</strong>
                        <span>Codex CLI {!busy && codexAuthStatus !== "error" && authRuntime?.version}</span>
                        <small>Saved executable</small>
                        <code>{codexAuthDialog.assistant.executablePath || "Auto-detected"}</code>
                    </section>
                    <FdoNotification intent={busy ? "primary" : authorized ? "success" : codexAuthStatus === "error" ? "danger" : "none"}>
                        {busy ? <><strong>{progressLabel}</strong><FdoProgress label={progressLabel}/></> : <>
                            {rejectedPath ? <section>
                                <strong>Selected CLI could not be saved</strong>
                                <code>{rejectedPath}</code>
                            </section> : <strong>{formatCodexAuthLabel(codexAuthStatus)}</strong>}
                            <div>{pending ? "Finish signing in outside FDO. We’ll check automatically." :
                                formatCodexAuthCardMessage(codexAuthDialog.assistant)}</div>
                            {codexAuthDialog.assistant.codexAuth?.upgradeGuide &&
                                <CliUpgradeGuide guide={codexAuthDialog.assistant.codexAuth.upgradeGuide}/>}
                            {rejectedPath && <small>Your saved executable is unchanged.</small>}
                            {codexAuthDialog.assistant.codexAuth?.checkedAt &&
                                <small>{formatCheckedAt(codexAuthDialog.assistant.codexAuth.checkedAt)}</small>}
                        </>}
                    </FdoNotification>
                    <FdoActionBar label="Authentication actions" primary={
                        authorized ? <FdoButton primary onClick={closeCodexAuthDialog}>Done</FdoButton> :
                        pending ? <FdoButton disabled={busy} onClick={() => runCodexAuthAction("cancel")}>Cancel sign-in</FdoButton> :
                        ["error", "unknown"].includes(codexAuthStatus) ? <FdoButton primary disabled={busy} onClick={() => runCodexAuthAction("choose")}>Choose CLI…</FdoButton> :
                        <FdoButton primary disabled={busy || codexAuthStatus === "unknown"} onClick={() => runCodexAuthAction("login")}>Sign in</FdoButton>
                    }>
                        <FdoButton disabled={busy} onClick={() => runCodexAuthAction("check")}>{rejectedPath ? "Check saved CLI" : "Check auth"}</FdoButton>
                        {authorized && <FdoButton variant="danger" onClick={() => runCodexAuthAction("logout")}>Sign out</FdoButton>}
                    </FdoActionBar>
                </div>}
            </FdoDialog>
        </div>
    );
}
