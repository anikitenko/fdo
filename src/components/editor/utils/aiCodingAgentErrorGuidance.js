export function getAiCodingAgentErrorGuidance(value) {
    const message = String(value || '').trim();
    const budget = message.match(/Automatic recovery stopped at the (token|request|time|estimated cost) limit/i);
    if (budget) {
        return {
            intent: 'warning',
            icon: 'pause',
            title: 'Automatic repair paused',
            recovery: 'recovery-budget',
            explanation: 'This task reached its cumulative ' + budget[1] + ' limit for retries. No changes were applied.',
            nextStep: 'Review the saved work before starting a smaller task. Changing assistants or summarizing the conversation cannot reset this limit.',
        };
    }
    if (/assistant configuration changed/i.test(message)) {
        return {
            intent: 'warning',
            icon: 'people',
            title: 'Assistant destination changed',
            recovery: 'destination',
            explanation: 'The selected assistant or its provider settings changed before this request could be sent.',
            nextStep: 'Review the assistant in the composer or Agent settings, then submit again. No request was sent.',
        };
    }
    if (/plugin guide sdk fingerprint is missing or stale/i.test(message)) {
        return {
            intent: 'warning',
            icon: 'manual',
            title: 'The plugin guide needs an SDK update',
            explanation: 'The guide no longer matches the SDK installed in this workspace.',
            nextStep: 'Update and approve /SKILL.md for the installed SDK, then resume the repair below. No workspace files were applied.',
        };
    }
    if (/required coding context and response allowance exceed this assistant(?:’s|\x27s) context limit/i.test(message)) {
        return {
            intent: 'warning',
            icon: 'compressed',
            title: 'This request needs a smaller context',
            explanation: 'This step needs more room for input and a reply. FDO stopped it before dispatch.',
            nextStep: 'No provider request was sent. Reduce the input and continue with this assistant.',
            recovery: 'context-limit',
        };
    }
    // Keep output exhaustion and rate limits on their own recovery paths.
    if (/\b(?:context_length_exceeded|context_window_exceeded|maximum (?:context|input|prompt) (?:length|tokens?)|(?:input|prompt|context(?: window)?) (?:is |has |was )?(?:exceed(?:s|ed)?|too (?:large|long|big)|over (?:the )?limit|full|exhausted)|(?:exceed(?:s|ed)?|does not fit|too many tokens|r(?:a|u)n out of room).{0,72}(?:context (?:window|limit|length)|input token limit))\b/i.test(message)) {
        return {
            intent: 'warning',
            icon: 'compressed',
            title: 'This request needs a smaller context',
            explanation: 'The provider rejected this step because its input exceeded the available context.',
            nextStep: 'The request was sent and may count toward usage. No workspace files were changed by this failed step.',
            recovery: 'context-limit',
        };
    }
    return null;
}

// The summary request never contains the new draft or a project file bundle.
export function summarySource(draft) {
    return [draft.historyContext, draft.evidence].filter(Boolean).join('\n\n');
}
