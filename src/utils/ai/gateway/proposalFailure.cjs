'use strict';

// Only host observations can select a remedy. A rejected response has no
// behavioral score. Never use arbitrary diagnostics or model text as a key.
const remedies = {
    format: 'The reply failed JSON validation. Return only the requested path and an array of individual source lines. Escape JSON strings.',
    shape: 'Return exactly two keys, path and lines. Use the approved path and a nonempty array of source lines. Omit all other fields.',
    syntax: 'The declaration could not be parsed. Check closing delimiters and return a complete function with its original signature.',
    identifier:
        'Keep strict checks. Use the exact function and parameter names from the retained declaration. Define local variables before use.',
    types: 'Keep strict checks. Match the declared return type and narrow inputs before using them. Preserve the public signature.',
    declaration:
        'Return one complete exported function matching the retained declaration, with all local helpers inside its body.',
};
const kinds = [...Object.keys(remedies), 'scope', 'source', 'unknown'];
function classifyProposal(issue, previous, protocol = 'declaration') {
    const kind = kinds.includes(issue?.kind) ? issue.kind : 'unknown';
    const fields =
        protocol === 'bindings' && kind === 'identifier'
            ? ['operation', 'field'].filter((key) => issue.keys?.includes(key))
            : [];
    const key = [kind, ...fields].join('/');
    if (!Object.hasOwn(remedies, kind)) return { kind, key, stop: 'unsupported' };
    if (previous.has(key)) return { kind, key, stop: 'repeat' };
    let hint = remedies[kind];
    if (protocol === 'bindings') {
        hint = fields.length
            ? 'Undeclared identifier for ' +
              fields.join(' and ') +
              '. Copy the exact case-sensitive name from allowed. Recheck both stages against the last measured failure.'
            : 'Return only one JSON object with operation and field as strings from allowed. No other keys.';
    }
    return { kind, key, hint };
}
module.exports = { classifyProposal, kinds };
