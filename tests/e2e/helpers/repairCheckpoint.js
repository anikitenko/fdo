const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {expect} = require('@playwright/test');

// Inspect the isolated profile, including linked tasks hidden from editor inspect.
async function repairCheckpoint(app) {
    const root = await app.evaluate(({app}) => app.getPath('userData'));
    const directory = path.join(root, 'core-gateway', 'tasks');
    const files = fs.readdirSync(directory).filter(name => name.endsWith('.json'));
    expect(files).toHaveLength(1);
    return JSON.parse(fs.readFileSync(path.join(directory, files[0]), 'utf8')).data;
}

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function candidateId(path, content) {
    return digest([digest([[path, content]]), {requiredInteractionPaths: [], requiredTestRuns: []}]);
}

module.exports = {repairCheckpoint, candidateId};
