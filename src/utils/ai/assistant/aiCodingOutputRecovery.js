import {compactRestart,completionPlan,budgetHint} from '../gateway/completionPolicy.cjs';
export const AI_PROVIDER_EMPTY_RESPONSE = 'AI_PROVIDER_EMPTY_RESPONSE';

export function isAiCodingOutputLimitError(value) {
    if (value?.code === 'CODING_RESPONSE_TOO_LARGE') return true;
    return /^(?:Assistant stream response\.incomplete:\s*)?(?:max_output_tokens|max_tokens)\s*$/i.test(String(value?.message || value || "").trim());
}

// Restart once from the original task. Never concatenate a truncated answer
// with its replacement or quietly increase the provider's token budget.
export async function withCodingOutputRecovery({prompt, run, onRetry, structured=false, limit, canReplay=()=>true, isCancelled = () => false}) {
    try {
        return await run(prompt, 0);
    } catch (error) {
        const exhausted = error?.code===AI_PROVIDER_EMPTY_RESPONSE && error.reasoningOnly && structured;
        if ((!isAiCodingOutputLimitError(error) && !exhausted) || error?.retryable===false || isCancelled() || !canReplay()) throw error;
        await onRetry();
        if (isCancelled()) throw error;
        if (structured) {
            const hint = limit ? budgetHint(completionPlan({limit,answerTokens:Math.ceil(limit/2),recovering:true})) : '';
            return run([prompt,'OUTPUT-LIMIT RECOVERY',compactRestart,hint].filter(Boolean).join('\n'),1);
        }
        return run(`${prompt}\n\nOUTPUT-LIMIT RECOVERY\nThe previous attempt exceeded the response limit and was not applied. Restart from the original task above. Return a compact, complete, self-contained answer within the same output budget. Preserve every requested feature, interaction, validation, style and test. Reduce repetition and explanatory prose; do not replace functionality with placeholders. Follow the originally requested response format: include all required files in full for full-file responses, or all complete patch blocks for patch responses. Do not continue the partial answer or assume any of it was applied.`, 1);
    }
}
