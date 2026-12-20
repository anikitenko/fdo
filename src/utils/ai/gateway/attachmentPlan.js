import {assistantInputCapabilities} from '../assistant/aiAssistantInputCapabilities';
import {prepareMessageContext, sizeOf} from './messageContext';
import {destination, providerProfile, IMAGE_ALLOWANCE} from './providerProfile';

export const DEFAULT_REPLY_TOKENS = 8192;
export const isFreeRouter = a => a?.provider === 'openrouter' && a.model === 'openrouter/free';
export const freeModelId = value => typeof value === 'string' && /^[a-z0-9_.+-]+\/[a-z0-9_.+-]+:free$/i.test(value);

// The host repeats this check against the saved owner and live catalog.
// No alternate provider, key, local policy or fallback chain comes from the UI.
export function taskDestination(owner, routing) {
    if (!routing?.freeModel) return owner;
    if (!isFreeRouter(owner) || !freeModelId(routing.freeModel) || !routing.inspect ||
        routing.enabled || routing.mode !== 'solo' || routing.localOnly || owner.localOnly ||
        routing.primary !== destination({...owner, model: routing.freeModel})) {
        throw new Error('Review the free model and task destination before sending again.');
    }
    return {...owner, model: routing.freeModel, inputCapabilities: undefined, modelMetadata: undefined};
}

// Estimate just the explicit draft, using the gateway's byte-based accounting.
// Automatic project context and tool instructions are admitted on the host.
export function draftRequirement(prompt, entries, image) {
    const references = prepareMessageContext(entries, entries.filter(r => r.type === 'skill'));
    const referenceBytes = references ? sizeOf(references.text) : 0;
    const imageTokens = image ? IMAGE_ALLOWANCE : 0;
    return {hasImage: !!image, input: Math.ceil((sizeOf(prompt.trim()) + referenceBytes) / 3) + imageTokens,
        attachments: Math.ceil(referenceBytes / 3) + imageTokens,
        skills: references?.skills || []};
}

export function assessDraft(a, needs, localOnly = false) {
    const caps = assistantInputCapabilities(a);
    const profile = providerProfile(a);
    const context = needs.hasImage && caps.visionContext
        ? Math.min(caps.visionContext, a.contextLength || Infinity) : profile.context;
    const reply = Math.min(profile.output, DEFAULT_REPLY_TOKENS);
    const reason = (localOnly || a.localOnly) && !profile.local ? 'Local models only'
        : needs.skills.length && a.provider !== 'codex-cli' ? 'Requires assigned Codex skills'
        : needs.hasImage && caps.imageSupport === 'unsupported' ? 'Text only'
        : needs.input + reply > context ? 'Draft exceeds estimated capacity' : '';
    return {context, reply, reason, imageSupport: caps.imageSupport,
        variable: isFreeRouter(a), verified: !needs.hasImage || caps.imageSupport === 'supported'};
}
