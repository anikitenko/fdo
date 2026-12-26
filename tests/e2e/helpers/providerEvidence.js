const {createHash} = require('node:crypto');

function bytes(value) {
    return {bytes: Buffer.byteLength(value), sha256: createHash('sha256').update(value).digest('hex')};
}

// Keep encoded bodies in the mock only. Persist fingerprints, never prompts or attachments.
async function recordEvidence(info, evidence) {
    const path = info.outputPath('provider-evidence.json');
    await require('node:fs/promises').writeFile(path, JSON.stringify(evidence, null, 2));
    await info.attach('provider-evidence', {contentType: 'application/json', path});
}

async function sourceState(page) {
    return page.evaluate(() => {
        const api = window.__editorTestApi;
        return {content: api.getFileContent('/index.ts'), version: api.getFileVersion('/index.ts'),
            snapshot: api.getState().currentVersion};
    });
}

module.exports = {bytes, recordEvidence, sourceState};
