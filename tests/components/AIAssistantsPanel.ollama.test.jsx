import React from 'react';
import {fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import AIAssistantsPanel from '../../src/components/settings/panels/AIAssistantsPanel';

jest.mock('../../src/components/AppToaster', () => ({AppToaster: {show: jest.fn()}}));

test('model discovery shows a readable HTML response error with diagnostic details', async () => {
    const message = 'Ollama returned an HTML page instead of API data. (GET https://ollama.example.test · HTTP 502 · Content-Type text/html · request ID req_123)';
    window.electron = {settings: {ai: {
        getAssistants: jest.fn().mockResolvedValue([]),
        getAvailableModels: jest.fn().mockRejectedValue(new Error(`Error invoking remote method 'settings:ai-assistants:get-available-models': Error: ${message}`)),
    }}};
    render(<AIAssistantsPanel />);
    await screen.findByText('No AI Assistants yet');
    fireEvent.click(screen.getByRole('button', {name: 'Add Assistant'}));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Provider'), {target: {value: 'ollama'}});
    expect(await dialog.findByText(message)).toBeVisible();
});

test('checks image support automatically when choosing a coding model in Settings', async () => {
    const ai = {getAssistants: jest.fn().mockResolvedValue([]),
        getAvailableModels: jest.fn().mockResolvedValue([{label: 'North Mini Code', value: 'cohere/north-mini-code:free', provider: 'openrouter'}]),
        getInputCapabilities: jest.fn().mockResolvedValue({provider: 'openrouter', model: 'cohere/north-mini-code:free',
            imageSupport: 'unsupported', source: 'provider-metadata', reason: 'Provider metadata does not advertise image input.'})};
    window.electron = {settings: {ai}};
    render(<AIAssistantsPanel />);
    await screen.findByText('No AI Assistants yet');
    fireEvent.click(screen.getByRole('button', {name: 'Add Assistant'}));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Provider'), {target: {value: 'openrouter'}});
    fireEvent.change(dialog.getByLabelText('API Key'), {target: {value: 'test-token'}});
    await dialog.findByText('Text only');
    expect(ai.getInputCapabilities).toHaveBeenCalledWith(expect.objectContaining({provider: 'openrouter', model: 'cohere/north-mini-code:free'}));
});

test.each(['chat', 'coding'])('Gemini API can be saved for %s without CLI or local server fields', async purpose => {
    const ai = {getAssistants: jest.fn().mockResolvedValue([]),
        getAvailableModels: jest.fn().mockResolvedValue([{label: 'Gemini', value: 'gemini-test', provider: 'gemini'}]),
        addAssistant: jest.fn().mockResolvedValue({})};
    window.electron = {settings: {ai}};
    render(<AIAssistantsPanel />);
    await screen.findByText('No AI Assistants yet');
    fireEvent.click(screen.getByRole('button', {name: 'Add Assistant'}));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Provider'), {target: {value: 'gemini'}});
    fireEvent.change(dialog.getByLabelText('API Key'), {target: {value: 'test-token'}});
    await waitFor(() => expect(dialog.getByLabelText('Model')).toHaveValue('gemini-test'));
    expect(dialog.getByLabelText('Purpose')).not.toBeDisabled();
    fireEvent.change(dialog.getByLabelText('Purpose'), {target: {value: purpose}});
    fireEvent.change(dialog.getByLabelText('Name'), {target: {value: 'Gemini API'}});
    fireEvent.click(dialog.getByRole('button', {name: 'Add Assistant'}));
    await waitFor(() => expect(ai.addAssistant).toHaveBeenCalledTimes(1));
    expect(ai.addAssistant.mock.calls[0][0]).toMatchObject({provider: 'gemini', purpose, model: 'gemini-test', apiKey: 'test-token'});
    expect(ai.addAssistant.mock.calls[0][0]).not.toHaveProperty('baseUrl');
    expect(ai.addAssistant.mock.calls[0][0]).not.toHaveProperty('executablePath');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

test('hosted assistants do not receive local-only form fields', async () => {
    const ai = {
        getAssistants: jest.fn().mockResolvedValue([]),
        getAvailableModels: jest.fn().mockResolvedValue([{label: 'hosted-model', value: 'hosted-model', provider: 'openai'}]),
        addAssistant: jest.fn().mockResolvedValue({}),
    };
    window.electron = {settings: {ai}};
    render(<AIAssistantsPanel />);
    await screen.findByText('No AI Assistants yet');
    fireEvent.click(screen.getByRole('button', {name: 'Add Assistant'}));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Name'), {target: {value: 'Hosted chat'}});
    fireEvent.change(dialog.getByLabelText('API Key'), {target: {value: 'test-only'}});
    await waitFor(() => expect(dialog.getByLabelText('Model')).toHaveValue('hosted-model'));
    fireEvent.click(dialog.getByRole('button', {name: 'Add Assistant'}));
    await waitFor(() => expect(ai.addAssistant).toHaveBeenCalledTimes(1));
    const payload = ai.addAssistant.mock.calls[0][0];
    expect(payload).toMatchObject({provider: 'openai', purpose: 'chat'});
    expect(payload).not.toHaveProperty('baseUrl');
    expect(payload).not.toHaveProperty('contextLength');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

test.each(['chat', 'coding'])('adds a remote %s assistant with endpoint, context and bearer token', async purpose => {
    const ai = {
        getAssistants: jest.fn().mockResolvedValue([]),
        getAvailableModels: jest.fn().mockResolvedValue([{label: 'local:8b', value: 'local:8b', provider: 'ollama'}]),
        addAssistant: jest.fn().mockResolvedValue({}),
    };
    window.electron = {settings: {ai}};
    render(<AIAssistantsPanel />);
    await screen.findByText('No AI Assistants yet');
    fireEvent.click(screen.getByRole('button', {name: 'Add Assistant'}));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Provider'), {target: {value: 'ollama'}});
    await waitFor(() => expect(dialog.getByLabelText('Model')).toHaveValue('local:8b'));
    expect(dialog.getByRole('checkbox', {name: 'Use OpenAI-compatible API'})).toBeChecked();
    expect(ai.getAvailableModels).toHaveBeenCalledWith('ollama', '', 'http://127.0.0.1:11434', undefined, undefined, true);
    expect(dialog.queryByLabelText('API Key')).toBeNull();
    expect(dialog.getByLabelText('Purpose')).not.toBeDisabled();
    fireEvent.change(dialog.getByLabelText('Purpose'), {target: {value: purpose}});
    fireEvent.change(dialog.getByLabelText('Name'), {target: {value: 'Remote Ollama'}});
    fireEvent.change(dialog.getByLabelText('Ollama server URL'), {target: {value: 'https://ollama.example.com'}});
    fireEvent.change(dialog.getByLabelText('Access token (optional)'), {target: {value: 'secret'}});
    await waitFor(() => expect(ai.getAvailableModels).toHaveBeenLastCalledWith('ollama', 'secret', 'https://ollama.example.com', undefined, undefined, true));
    await waitFor(() => expect(dialog.getByLabelText('Model')).not.toBeDisabled());
    fireEvent.click(dialog.getByRole('checkbox', {name: 'Use OpenAI-compatible API'}));
    await waitFor(() => expect(ai.getAvailableModels).toHaveBeenLastCalledWith('ollama', 'secret', 'https://ollama.example.com', undefined, undefined, false));
    fireEvent.change(dialog.getByLabelText('Context length (tokens)'), {target: {value: '16384'}});
    fireEvent.click(dialog.getByRole('button', {name: 'Add Assistant'}));
    await waitFor(() => expect(ai.addAssistant).toHaveBeenCalledWith(expect.objectContaining({
        name: 'Remote Ollama', provider: 'ollama', model: 'local:8b', purpose,
        apiKey: 'secret', baseUrl: 'https://ollama.example.com', contextLength: '16384', ollamaOpenAICompatible: false,
    })));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

test('switches the saved Ollama API mode without selecting the card', async () => {
    const assistant = {id: 'o1', name: 'Local', provider: 'ollama', purpose: 'chat', model: 'm', baseUrl: 'http://localhost:11434'};
    const ai = {getAssistants: jest.fn().mockResolvedValueOnce([assistant]).mockResolvedValue([{...assistant, ollamaOpenAICompatible: true}]),
        updateOllamaMode: jest.fn().mockResolvedValue(true), setDefaultAssistant: jest.fn()};
    window.electron = {settings: {ai}};
    render(<AIAssistantsPanel/>);
    const checkbox = await screen.findByRole('checkbox', {name: 'Use OpenAI-compatible API'});
    expect(checkbox).not.toBeChecked();
    fireEvent.click(checkbox);
    await waitFor(() => expect(ai.updateOllamaMode).toHaveBeenCalledWith('o1', true));
    await waitFor(() => expect(checkbox).toBeChecked());
    expect(ai.setDefaultAssistant).not.toHaveBeenCalled();
});

test('new Ollama assistants save OpenAI compatibility by default', async () => {
    const ai = {getAssistants: jest.fn().mockResolvedValue([]), addAssistant: jest.fn().mockResolvedValue({}),
        getAvailableModels: jest.fn().mockResolvedValue([{label: 'm', value: 'm', provider: 'ollama'}])};
    window.electron = {settings: {ai}};
    render(<AIAssistantsPanel/>);
    await screen.findByText('No AI Assistants yet');
    fireEvent.click(screen.getByRole('button', {name: 'Add Assistant'}));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Provider'), {target: {value: 'ollama'}});
    await waitFor(() => expect(dialog.getByLabelText('Model')).toHaveValue('m'));
    fireEvent.change(dialog.getByLabelText('Name'), {target: {value: 'Default Ollama'}});
    fireEvent.click(dialog.getByRole('button', {name: 'Add Assistant'}));
    await waitFor(() => expect(ai.addAssistant).toHaveBeenCalledWith(expect.objectContaining({ollamaOpenAICompatible: true})));
});
test('Cloudflare loads models after account and token, and saves coding-only account settings', async () => {
    const ai = {getAssistants: jest.fn().mockResolvedValue([]),
        getAvailableModels: jest.fn().mockResolvedValue([{label: '@cf/test/model', value: '@cf/test/model', provider: 'cloudflare'}]),
        addAssistant: jest.fn().mockResolvedValue({})};
    window.electron = {settings: {ai}};
    render(<AIAssistantsPanel />);
    await screen.findByText('No AI Assistants yet');
    fireEvent.click(screen.getByRole('button', {name: 'Add Assistant'}));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Provider'), {target: {value: 'cloudflare'}});
    fireEvent.change(dialog.getByLabelText('API Token'), {target: {value: 'test-token'}});
    expect(ai.getAvailableModels).not.toHaveBeenCalled();
    fireEvent.change(dialog.getByLabelText('Cloudflare account ID'), {target: {value: 'a'.repeat(32)}});
    await waitFor(() => expect(dialog.getByLabelText('Model')).toHaveValue('@cf/test/model'));
    expect(ai.getAvailableModels).toHaveBeenCalledWith('cloudflare', 'test-token', 'http://127.0.0.1:11434', 'a'.repeat(32));
    expect(dialog.getByLabelText('Purpose')).toBeDisabled();
    expect(dialog.getByLabelText('First answer timeout (seconds)')).toHaveAttribute('placeholder', '300');
    fireEvent.change(dialog.getByLabelText('First answer timeout (seconds)'), {target: {value: '420'}});
    fireEvent.change(dialog.getByLabelText('Name'), {target: {value: 'Workers coding'}});
    fireEvent.click(dialog.getByRole('button', {name: 'Add Assistant'}));
    await waitFor(() => expect(ai.addAssistant).toHaveBeenCalledTimes(1));
    expect(ai.addAssistant.mock.calls[0][0]).toMatchObject({provider: 'cloudflare', purpose: 'coding', accountId: 'a'.repeat(32), apiKey: 'test-token', firstResponseTimeoutMs: 420000});
    expect(ai.addAssistant.mock.calls[0][0]).not.toHaveProperty('baseUrl');
    expect(ai.addAssistant.mock.calls[0][0]).not.toHaveProperty('contextLength');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

test('Amazon Bedrock discovers models with an AWS profile and saves without an API key', async () => {
    const ai = {getAssistants: jest.fn().mockResolvedValue([]),
        getAvailableModels: jest.fn().mockResolvedValue([{label: 'Claude 3 Haiku', value: 'anthropic.claude-3-haiku-20240307-v1:0', provider: 'bedrock'}]),
        getInputCapabilities: jest.fn().mockResolvedValue({imageSupport: 'supported'}), addAssistant: jest.fn().mockResolvedValue({})};
    window.electron = {settings: {ai}};
    render(<AIAssistantsPanel/>);
    await screen.findByText('No AI Assistants yet');
    fireEvent.click(screen.getByRole('button', {name: 'Add Assistant'}));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Provider'), {target: {value: 'bedrock'}});
    await waitFor(() => expect(dialog.getByLabelText('Model')).toHaveValue('anthropic.claude-3-haiku-20240307-v1:0'));
    expect(dialog.queryByLabelText('API Key')).toBeNull();
    expect(dialog.queryByRole('button', {name: 'Reload Bedrock models'})).toBeNull();
    expect(ai.getAvailableModels).toHaveBeenCalledWith('bedrock', '', undefined, undefined, undefined, undefined, 'us-east-1', '');
    fireEvent.change(dialog.getByLabelText('Name'), {target: {value: 'Bedrock chat'}});
    fireEvent.change(dialog.getByLabelText('AWS region'), {target: {value: 'eu-west-1'}});
    await waitFor(() => expect(ai.getAvailableModels).toHaveBeenLastCalledWith('bedrock', '', undefined, undefined, undefined, undefined, 'eu-west-1', ''));
    fireEvent.change(dialog.getByLabelText('AWS profile (optional)'), {target: {value: 'work'} });
    await waitFor(() => expect(ai.getAvailableModels).toHaveBeenLastCalledWith('bedrock', '', undefined, undefined, undefined, undefined, 'eu-west-1', 'work'));
    fireEvent.click(dialog.getByRole('button', {name: 'Add Assistant'}));
    await waitFor(() => expect(ai.addAssistant).toHaveBeenCalledWith(expect.objectContaining({
        provider: 'bedrock', model: 'anthropic.claude-3-haiku-20240307-v1:0', purpose: 'chat',
        awsRegion: 'eu-west-1', awsProfile: 'work', apiKey: '',
    })));
    expect(ai.addAssistant.mock.calls[0][0]).not.toHaveProperty('baseUrl');
    expect(ai.addAssistant.mock.calls[0][0]).not.toHaveProperty('modelMetadata');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});


test('changes an Ollama assistant server URL from its card', async () => {
    const assistant = {id: 'o1', name: 'Remote', provider: 'ollama', purpose: 'chat', model: 'm', baseUrl: 'http://127.0.0.1:11434', defaultThinkingMode: 'auto'};
    const ai = {getAssistants: jest.fn().mockResolvedValueOnce([assistant]).mockResolvedValue([{...assistant, baseUrl: 'https://ollama.example.com'}]),
        updateOllamaUrl: jest.fn().mockResolvedValue('https://ollama.example.com')};
    window.electron = {settings: {ai}};
    render(<AIAssistantsPanel />);
    fireEvent.click(await screen.findByRole('button', {name: 'Change'}));
    fireEvent.change(screen.getByLabelText('Ollama server URL'), {target: {value: ' https://ollama.example.com '}});
    fireEvent.click(screen.getByRole('button', {name: 'Save'}));
    await waitFor(() => expect(ai.updateOllamaUrl).toHaveBeenCalledWith('o1', 'https://ollama.example.com'));
    expect(await screen.findByText(/https:\/\/ollama\.example\.com/)).toBeTruthy();
});

test.each(['gemini', 'cloudflare', 'openai', 'anthropic', 'opencode', 'openrouter', 'ollama', 'bedrock', 'codex-cli'])(
    'changes the saved %s model using the shared model editor', async provider => {
        const purpose = ['cloudflare', 'opencode', 'openrouter', 'codex-cli'].includes(provider) ? 'coding' : 'chat';
        const assistant = {id: `${provider}-1`, name: `${provider} assistant`, provider, purpose, model: 'model-old',
            codexAuth: provider === 'codex-cli' ? {status: 'authorized'} : undefined};
        const identity = {id: assistant.id, name: assistant.name, provider, purpose};
        const ai = {
            getAssistants: jest.fn().mockResolvedValue([assistant]),
            getAssistantModels: jest.fn().mockResolvedValue([
                {label: 'Old model', value: 'model-old'}, {label: 'New model', value: 'model-new'},
            ]),
            updateAssistantModel: jest.fn().mockResolvedValue('model-new'),
        };
        window.electron = {settings: {ai}};
        render(<AIAssistantsPanel/>);

        fireEvent.click(await screen.findByRole('button', {name: 'Change model'}));
        const modelSelect = await screen.findByLabelText(`${assistant.name} model`);
        await waitFor(() => expect(modelSelect).toHaveValue('model-old'));
        expect(screen.getByRole('button', {name: 'Save model'}).parentElement)
            .toBe(screen.getByRole('button', {name: 'Cancel'}).parentElement);
        fireEvent.change(modelSelect, {target: {value: 'model-new'}});
        fireEvent.click(screen.getByRole('button', {name: 'Save model'}));

        await waitFor(() => expect(ai.getAssistantModels).toHaveBeenCalledWith(identity));
        await waitFor(() => expect(ai.updateAssistantModel).toHaveBeenCalledWith(identity, 'model-new'));
    });

test.each(['openrouter', 'opencode'])('%s keeps free and paid model choices separate when adding an assistant', async provider => {
    const models = [
        {label: `${provider}-free`, value: `${provider}-free`, provider, free: true},
        {label: `${provider}-paid`, value: `${provider}-paid`, provider, free: false},
    ];
    const ai = {getAssistants: jest.fn().mockResolvedValue([]),
        getAvailableModels: jest.fn().mockResolvedValue(models), addAssistant: jest.fn().mockResolvedValue({})};
    window.electron = {settings: {ai}};
    render(<AIAssistantsPanel/>);
    await screen.findByText('No AI Assistants yet');
    fireEvent.click(screen.getByRole('button', {name: 'Add Assistant'}));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Provider'), {target: {value: provider}});
    fireEvent.change(dialog.getByLabelText('API Key'), {target: {value: 'test-token'}});
    await waitFor(() => expect(dialog.getByLabelText('Model')).toHaveValue(`${provider}-free`));
    fireEvent.change(dialog.getByLabelText('Model pricing'), {target: {value: 'paid'}});
    expect(dialog.getByLabelText('Model')).toHaveValue(`${provider}-paid`);
    fireEvent.change(dialog.getByLabelText('Name'), {target: {value: `${provider} paid assistant`}});
    fireEvent.click(dialog.getByRole('button', {name: 'Add Assistant'}));
    await waitFor(() => expect(ai.addAssistant).toHaveBeenCalledWith(expect.objectContaining({
        provider, model: `${provider}-paid`, purpose: 'coding',
    })));
});

test.each(['openrouter', 'opencode'])('%s saved-model editor can switch between free and paid models', async provider => {
    const assistant = {id: `${provider}-1`, name: `${provider} assistant`, provider, purpose: 'coding', model: `${provider}-paid`};
    const ai = {getAssistants: jest.fn().mockResolvedValue([assistant]),
        getAssistantModels: jest.fn().mockResolvedValue([
            {label: `${provider}-free`, value: `${provider}-free`, free: true},
            {label: `${provider}-paid`, value: `${provider}-paid`, free: false},
        ]), updateAssistantModel: jest.fn().mockResolvedValue(`${provider}-free`)};
    window.electron = {settings: {ai}};
    render(<AIAssistantsPanel/>);
    fireEvent.click(await screen.findByRole('button', {name: 'Change model'}));
    const tierSelect = await screen.findByLabelText(`${assistant.name} model pricing`);
    const modelSelect = screen.getByLabelText(`${assistant.name} model`);
    await waitFor(() => expect(tierSelect).toHaveValue('paid'));
    expect(modelSelect).toHaveValue(`${provider}-paid`);
    fireEvent.change(tierSelect, {target: {value: 'free'}});
    expect(modelSelect).toHaveValue(`${provider}-free`);
    fireEvent.click(screen.getByRole('button', {name: 'Save model'}));
    await waitFor(() => expect(ai.updateAssistantModel).toHaveBeenCalledWith(
        {id: assistant.id, name: assistant.name, provider, purpose: 'coding'}, `${provider}-free`));
});
