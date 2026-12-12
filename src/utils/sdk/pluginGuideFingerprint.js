export const readSkillFingerprint = content => /<!-- fdo-sdk-fingerprint: ([a-f0-9]{64}) -->/.exec(content || '')?.[1] || null;
export const stampSkillFingerprint = (content, fingerprint) => content.replace(/<!-- fdo-sdk-fingerprint: [^\n]*? -->[ \t]*(?:\r?\n)?/g, '').trimEnd()
    + `\n\n<!-- fdo-sdk-fingerprint: ${fingerprint} -->\n`;
