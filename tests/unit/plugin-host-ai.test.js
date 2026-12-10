jest.mock("../../src/utils/persistence/store", () => ({
    settings: {
        get: jest.fn(),
    },
}));

const mockChat = jest.fn(async () => ({content: "ok"}));

jest.mock("../../src/utils/ai/providers/aiProviderClient", () => {
    return jest.fn().mockImplementation(() => ({
        chat: mockChat,
    }));
});

import {settings} from "../../src/utils/persistence/store";
import LLM from '../../src/utils/ai/providers/aiProviderClient';
import {
    handleHostAiAssistantsListRequest,
    handleHostAiRequest,
    listHostAiAssistants,
} from "../../src/utils/plugins/runtime/pluginHostAi";

describe("plugin host ai", () => {
    beforeEach(() => {
        jest.clearAllMocks();
        settings.get.mockImplementation((key) => {
            if (key === "ai.chat") {
                return [
                    {id: "chat-2", name: "Zulu", provider: "openai", model: "gpt-4.1", default: false, updatedAt: "2026-01-01T00:00:00.000Z"},
                    {id: "chat-1", name: "Alpha", provider: "openai", model: "gpt-4.1", default: true, updatedAt: "2026-01-02T00:00:00.000Z"},
                ];
            }
            if (key === "ai.coding") {
                return [
                    {id: "code-1", name: "Builder", provider: "anthropic", model: "claude-3-7-sonnet", default: false, updatedAt: "2026-01-01T00:00:00.000Z", apiKey: "k-1"},
                ];
            }
            return [];
        });
    });

    test("lists assistants with deterministic default-first ordering", async () => {
        const assistants = listHostAiAssistants({});
        expect(assistants.map((item) => item.id)).toEqual(["chat-1", "code-1", "chat-2"]);
    });

    test("enforces capabilities for assistants list handler", async () => {
        const denied = await handleHostAiAssistantsListRequest({}, {grantedCapabilities: []});
        expect(denied).toEqual(expect.objectContaining({
            ok: false,
            code: "AI_CAPABILITY_DENIED",
        }));
    });

    test("routes request to assistant selected by assistantId and returns task-shaped payload", async () => {
        mockChat.mockResolvedValueOnce({content: "feat: add AI bridge"});
        settings.resolveAiAssistant = jest.fn((_purpose, record) => ({...record,apiKey:'decrypted-fixture-key'}));
        try {
            const response = await handleHostAiRequest({
            task: "commit-message",
            assistantId: "chat-1",
            prompt: "Generate commit message",
        }, {
            grantedCapabilities: ["system.ai", "system.ai.request"],
        });

            expect(response).toEqual(expect.objectContaining({
                ok: true,
                commitMessage: "feat: add AI bridge",
                assistantId: "chat-1",
            }));
            expect(settings.resolveAiAssistant).toHaveBeenCalledTimes(1);
            expect(settings.resolveAiAssistant).toHaveBeenCalledWith('chat', expect.objectContaining({id:'chat-1'}));
            expect(LLM).toHaveBeenCalledWith(expect.objectContaining({apiKey:'decrypted-fixture-key'}));
            expect(JSON.stringify(response)).not.toContain('decrypted-fixture-key');
        } finally {delete settings.resolveAiAssistant;}
    });

    test("returns degraded response when provider is unavailable for request routing", async () => {
        settings.get.mockImplementation((key) => {
            if (key === "ai.chat") return [];
            if (key === "ai.coding") {
                return [
                    {id: "code-codex", name: "Codex", provider: "codex-cli", model: "gpt-5-codex", default: true},
                ];
            }
            return [];
        });

        const response = await handleHostAiRequest({
            task: "summarize-command-output",
            assistantId: "code-codex",
        }, {
            grantedCapabilities: ["system.ai", "system.ai.request"],
        });

        expect(response).toEqual(expect.objectContaining({
            ok: false,
            code: "AI_PROVIDER_UNAVAILABLE",
            degraded: true,
        }));
    });

    test.each([true, false])('passes the configured Ollama API mode %s to plugin requests', async ollamaOpenAICompatible => {
        settings.get.mockImplementation(key => key === 'ai.chat'
            ? [{id: 'local', name: 'Local', provider: 'ollama', model: 'm', baseUrl: 'http://localhost:11434',
                ollamaOpenAICompatible, apiKey: ''}] : []);
        const response = await handleHostAiRequest({task: 'summarize', assistantId: 'local'},
            {grantedCapabilities: ['system.ai', 'system.ai.request']});
        expect(response.ok).toBe(true);
        expect(LLM).toHaveBeenCalledWith(expect.objectContaining({service: 'ollama', ollamaOpenAICompatible}));
    });

    test('reports a locked credential store without sending a provider request or exposing key material', async () => {
        settings.resolveAiAssistant = () => {throw Object.assign(new Error('synthetic-private-detail'), {code:'AI_CREDENTIAL_STORE_LOCKED'});};
        try {
            const response = await handleHostAiRequest({task:'summarize',assistantId:'chat-1'}, {
                grantedCapabilities:['system.ai','system.ai.request'],
            });
            expect(response).toMatchObject({ok:false,code:'AI_CREDENTIALS_UNAVAILABLE'});
            expect(JSON.stringify(response)).not.toContain('synthetic-private-detail');
            expect(mockChat).not.toHaveBeenCalled();
        } finally {delete settings.resolveAiAssistant;}
    });

    test("treats Gemini CLI as unavailable for host-side plugin AI routing", async () => {
        settings.get.mockImplementation((key) => {
            if (key === "ai.chat") return [];
            if (key === "ai.coding") {
                return [
                    {id: "code-gemini", name: "Gemini CLI", provider: "gemini-cli", model: "gemini-2.5-pro", default: true},
                ];
            }
            return [];
        });

        const response = await handleHostAiRequest({
            task: "summarize-command-output",
            assistantId: "code-gemini",
        }, {
            grantedCapabilities: ["system.ai", "system.ai.request"],
        });

        expect(response).toEqual(expect.objectContaining({
            ok: false,
            code: "AI_PROVIDER_UNAVAILABLE",
            degraded: true,
        }));
    });
});
