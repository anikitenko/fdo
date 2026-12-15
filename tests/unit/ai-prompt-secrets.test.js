/** @jest-environment node */
import {maskPromptSecrets, MASKED_SECRET} from '../../src/utils/ai/gateway/promptSecrets';
import {conversation} from '../../src/utils/ai/providers/messages';
import AiProviderClient from '../../src/utils/ai/providers/aiProviderClient';
import {createCodingGateway} from '../../src/utils/ai/gateway/responseProtocol';

test.each([
    'my API key is hunter123', 'GITHUB_TOKEN=hunter123', 'apiKey="hunter123', 'password=hunter123', 'my password is hunter123', '--password hunter123',
    'apiKey: "hunter123"', "client_secret = 'hunter123'", 'token=hunter123&keep=1',
    'AWS_SECRET_ACCESS_KEY=hunter123', '{"access_token":"hunter123"}',
    'Authorization: Bearer hunter123', 'authorization: Basic hunter123==',
    'https://user:hunter123@example.com/path', 'postgres://user:hunter123@localhost/db',
    'sk-proj-hunter123testing', 'ghp_hunter123testing', 'github_pat_hunter123',
    'xoxb-hunter123testing', 'eyJhbGciOiJSUzI1NiJ9.hunter123.signature',
    '-----BEGIN OPENSSH PRIVATE KEY-----\nhunter123\n-----END OPENSSH PRIVATE KEY-----',
    '-----BEGIN PRIVATE KEY-----\nhunter123',
    JSON.stringify({source: 'const password = "hunter123";'}),
    'password="a hunter123 with spaces and an apostrophe\'s"',
])('masks a credential on repeated passes (%#)', secret => {
    const masked = maskPromptSecrets('Explain this ' + secret);
    expect(masked).toContain(MASKED_SECRET);
    expect(masked).not.toContain('hunter123');
    expect(maskPromptSecrets(masked)).toBe(masked);
});

test('keeps configuration expressions and ordinary prose usable', () => {
    const input = [
        'new Client({apiKey: config.apiKey})',
        'const password = await sdk.secrets.get("password")',
        'Authorization: `Bearer ${accessToken}`',
        'Fix the secret store and list the API keys.',
        'const token = process.env.API_TOKEN;',
    ].join('\n');
    expect(maskPromptSecrets(input)).toBe(input);
});

test('native history text is filtered without rewriting input messages or attachment data', () => {
    const native = {gemini: [{content: [{type: 'text', text: 'password=hunter123'}]}]};
    const original = [{role: 'assistant', content: 'password=hunter123', native}];
    const attachments = [{data: 'binary', mediaType: 'image/png'}];
    const outgoing = conversation(original, 'please review', attachments);
    expect(JSON.stringify(outgoing)).not.toContain('hunter123');
    expect(original[0].native.gemini[0].content[0].text).toContain('hunter123');
    expect(outgoing.messages[1].attachments).toEqual(attachments);
});

test('repeated provider calls filter the complete text body but preserve transport authentication', async () => {
    const apiKey = 'configured-provider-key';
    const fetchImpl = jest.fn(async () => Response.json({id: 'fixture', status: 'completed',
        output: [{type: 'message', content: [{type: 'output_text', text: 'ok'}]}]}));
    const client = new AiProviderClient({service: 'openai', model: 'gpt-5', apiKey, fetchImpl});
    client.system('Environment: password=hunter123');
    client.user('Previous Bearer previous123');
    client.assistant('Use apiKey="sample123"');
    for (let i = 0; i < 2; i++) await client.chat('Explain ' + apiKey + ' and ?token=other123');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    for (const [, init] of fetchImpl.mock.calls) {
        expect(new Headers(init.headers).get('authorization')).toBe('Bearer ' + apiKey);
        expect(init.body).toContain(MASKED_SECRET);
        expect(init.body).not.toMatch(/configured-provider-key|hunter123|previous123|sample123|other123/);
    }
});

test('a model cannot write the mask into a replacement file', () => {
    const path = '/index.ts';
    const gateway = createCodingGateway({taskId: 'guard', mode: 'workspace', files: [{path, content: 'let x;'}]});
    const turn = gateway.begin();
    expect(() => turn.finish(JSON.stringify({path, content: 'const x = "' + MASKED_SECRET + '";'}))).toThrow(/masked secret/);
});
