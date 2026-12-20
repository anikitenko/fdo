/** @jest-environment node */
import {assessDraft, draftRequirement, taskDestination} from '../../src/utils/ai/gateway/attachmentPlan';
import {assistantInputCapabilities} from '../../src/utils/ai/assistant/aiAssistantInputCapabilities';
import {providerProfile, destination} from '../../src/utils/ai/gateway/providerProfile';
import {inspectOpenRouterModel} from '../../src/utils/ai/providers/openRouterProvider.cjs';

const owner = {id:'saved', provider:'openrouter', model:'openrouter/free'};
const needs = draftRequirement('Summarize', [{type:'attachment', name:'a.txt', content:'hello'}], true);
const candidate = (id, context_length, vision = false) => ({id, context_length, pricing:{prompt:'0',completion:'0'},
    architecture:{input_modalities:vision ? ['text','image'] : ['text']}});

test.each(['openai','anthropic','gemini','ollama','openrouter','opencode','cloudflare','codex-cli','gemini-cli'])(
    '%s uses shared estimates with provider and runtime limits', provider => {
        const a = {id:'a', provider, model:'example', codexRuntime:{supportsImage:true}};
        a.inputCapabilities = assistantInputCapabilities(a, {input_modalities:['text','image'],context_length:96000});
        const plan = assessDraft(a, needs);
        expect(plan.verified).toBe(provider !== 'gemini-cli');
        expect(plan.reason).toBe(provider === 'gemini-cli' ? 'Text only' : '');
        if (!provider.endsWith('-cli')) expect(plan.context).toBe(96000);
        expect(assessDraft({...a,contextLength:4000}, needs).reason).toBeTruthy();
    });

test('router windows use matching models, excluding paid and text-only routes for images', async () => {
    const data = [candidate(owner.model,200000,true), candidate('other/text:free',16000),
        candidate('other/vision:free',96000,true),candidate('other/big:free',160000,true),
        {...candidate('other/paid',2000,true), pricing:{prompt:'0.5',completion:'0.6'}}];
    const fetchImpl = async url => String(url).endsWith('/auth/key') ? Response.json({data:{}}) : Response.json({data});
    const config = {...owner,apiKey:'fixture'};
    const metadata = await inspectOpenRouterModel(config,{fetchImpl});
    expect(metadata).toMatchObject({context_length:16000,routerCeiling:200000,visionContext:96000});
    const a = {...owner, inputCapabilities:assistantInputCapabilities(owner,metadata)};
    expect(assessDraft(a,needs).context).toBe(96000);
    const live = await inspectOpenRouterModel(config,{fetchImpl,requireVision:true});
    expect(providerProfile({...a,modelMetadata:live}).context).toBe(96000);
    data.pop(); data.pop(); data.pop();
    expect((await inspectOpenRouterModel(config,{fetchImpl,requireVision:true})).context_length).toBe(32768);
});

test('only explicit, current, solo free model selections may replace the router', () => {
    const model = 'vendor/coder:free';
    const route = {mode:'solo', freeModel:model, inspect:true, primary:destination({...owner,model})};
    expect(taskDestination(owner,route).model).toBe(model);
    for (const invalid of [{enabled:true},{mode:'fallback'},{localOnly:true},{primary:'stale'},
        {inspect:false},{freeModel:'vendor/paid'},{freeModel:'other/free:free'}]) {
        expect(() => taskDestination(owner,{...route,...invalid})).toThrow();
    }
    expect(() => taskDestination({...owner,provider:'openai'},route)).toThrow();
    expect(owner.model).toBe('openrouter/free');
});

test('unknown image input cannot qualify for automatic routing, local-only and assigned skills are honored', () => {
    expect(assessDraft(owner,needs).verified).toBe(false);
    expect(providerProfile(owner).images).toBe(false);
    expect(assessDraft(owner,needs,true).reason).toContain('Local');
    expect(assessDraft(owner,{...needs,skills:['tool']}).reason).toContain('Codex');
    expect(needs.input).toBeGreaterThan(needs.attachments);
    expect(needs.attachments).toBeGreaterThan(1500);
});

test.each([{inputTokenLimit:65536,outputTokenLimit:4096},{max_input_tokens:65536,max_tokens:4096},
    {context_length:65536,top_provider:{max_completion_tokens:4096}}])('smaller configured limits win over the model window', metadata => {
    const inputCapabilities = assistantInputCapabilities(owner,metadata);
    expect(providerProfile({...owner,contextLength:48000,inputCapabilities})).toMatchObject({context:48000,output:4096});
    expect(providerProfile({...owner,model:'unrelated',inputCapabilities}).context).toBe(32768);
});
