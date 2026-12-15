// Local, one-way filtering. Never give a provider a lookup table or put a
// recovered secret into model output. Work on text copies, not transport config.
export const MASKED_SECRET = '[FDO_REDACTED]';

const privateKey = /-----BEGIN [\w ]*PRIVATE KEY-----[\s\S]*?(?:-----END [\w ]*PRIVATE KEY-----|$)/gi;
const token = /\b(?:sk-[\w-]{12,}|gh[pousr]_[\w-]{12,}|github_pat_\w+|(?:AKIA|ASIA)[A-Z0-9]{16}|AIza[\w-]{30,}|xox[baprs]-[\w-]{10,}|glpat-[\w-]{12,}|eyJ[\w-]{8,}\.[\w-]+\.[\w-]+)/gi;
const userInfo = /(\b[a-z][a-z0-9+.-]*:\/\/)[^/\s:@]+:[^/\s@]+@/gi;
const authorization = /\b(Bearer|Authorization:[ \t]*Basic)([ \t]+)([a-z0-9._~+/-]{6,}=*)/gi;
// Match ordinary assignments, quoted JSON keys, command flags and escaped
// quotes from source snippets packed into a JSON prompt.
const assignment = /((?:password|passwd|api[ _-]?key|access[ _-]?token|refresh[ _-]?token|client[ _-]?secret|authorization|private[ _-]?key|secret[ _-]?access[ _-]?key|(?:_|\b)token|\bsecret)(?:\\?["'])?[ \t]*(?:[:=][ \t]*|\bis[ \t]+)|--(?:password|api-key|token|client-secret)[ \t]+)(?:(\\?["'`])((?:(?!\2)[^\r\n])+)(\2|(?=\r?\n|$))|([^\s,;}"'`&]+))/gi;
const reference = /^(?:await\b|null\b|undefined\b|true\b|false\b|string\b|process\.env\b|import\.meta\.env\b|(?:config|settings|credentials|secrets|options|sdk|this)\??\.|[\w$.]+\(|\$\{|\$[A-Z_]|<|\[FDO_REDACTED\])/i;

export function maskPromptSecrets(text, {apiKey, source = false} = {}) {
    if (typeof text !== 'string' || !text) return text;
    if (typeof apiKey === 'string' && apiKey.length >= 8) text = text.replaceAll(apiKey, MASKED_SECRET);
    text = text.replace(privateKey, MASKED_SECRET).replace(userInfo, '$1' + MASKED_SECRET + '@')
        .replace(token, MASKED_SECRET)
        .replace(authorization, '$1$2' + MASKED_SECRET);
    return text.replace(assignment, (match, prefix, quote, literal, closing, bare, offset) => {
        const value = literal || bare;
        if (quote === '`' && /^\${[^}]+}$/.test(value)) return match;
        if (value === MASKED_SECRET || /^(?:Bearer|Basic)$/i.test(value) ||
            /^(?:Bearer|Basic) (?:\$\{.*\}|\[FDO_REDACTED\])$/i.test(value)) return match;
        if (bare && reference.test(bare)) return match;
        // Preserve variable references in JS/TS without exempting URL query values.
        if (bare && source && !/^\d+$/.test(bare) && !/[?&]/.test(text[offset - 1])) return match;
        return prefix + (quote || '') + MASKED_SECRET + (closing || '');
    });
}
