import {workspaceIconIssues, workspaceMetadataContract} from '../../src/utils/ai/generation/workspaceMetadata';
import {createPluginTemplateFiles} from '../../src/components/editor/utils/virtualTemplates';

const baseline = Object.entries(createPluginTemplateFiles({name: 'sstpc-connect'})).map(([path, content]) => ({path, content}));
const entry = baseline.find(file => file.path === '/index.ts');

test('preserves scaffold identity on a regenerated entry and validates the actual metadata getter', () => {
    const contract = workspaceMetadataContract(baseline, 'Do not change the plugin metadata in index.ts.');
    expect(contract.guidance).toContain('sstpc-connect');
    expect(contract.validate([{...entry, content: '\n' + entry.content}])).toEqual([]);
    for (const changed of [entry.content.replace('sstpc-connect', 'renamed'), entry.content.replace('get metadata()', 'get obsoleteMetadata()')]) {
        expect(contract.validate([{...entry, content: changed}])).toEqual([expect.stringContaining('Restore the existing public plugin metadata')]);
    }
});

test('allows an explicitly requested plugin metadata edit', () => {
    const contract = workspaceMetadataContract(baseline, 'Change the plugin name to renamed');
    expect(contract.validate([{...entry, content: entry.content.replace('sstpc-connect', 'renamed')}])).toEqual([]);
});

test('a rename cannot change the author and renaming another object preserves all metadata', () => {
    const rename = workspaceMetadataContract(baseline, 'Rename the plugin.');
    expect(rename.validate([{...entry, content: entry.content.replace('Your team', 'different author')}])).toHaveLength(1);
    const button = workspaceMetadataContract(baseline, 'Rename the status button.');
    expect(button.validate([{...entry, content: entry.content.replace('sstpc-connect', 'different plugin')}])).toHaveLength(1);
});

test('staged generation supplies the entry source and rejects a candidate that drops public metadata', async () => {
    const {generateStagedWorkspace} = require('../../src/utils/ai/generation/codingWorkspaceGeneration');
    const plan = {files: [{path: entry.path, contract: 'Preserve existing plugin behavior and metadata.'}]};
    const request = jest.fn().mockResolvedValueOnce(JSON.stringify(plan)).mockResolvedValue(JSON.stringify({
        path: entry.path, content: entry.content.replace('get metadata()', 'get obsoleteMetadata()'),
    }));
    await expect(generateStagedWorkspace({prompt: 'Update the backend. Keep the metadata.', request, workspaceFiles: baseline}))
        .rejects.toThrow(/metadata/);
    expect(request.mock.calls[0][0].prompt).toContain('sstpc-connect');
    expect(request.mock.calls[1][0].prompt).toContain(entry.content);
});

test('checks Blueprint icons returned from a separate metadata module without executing the plugin', () => {
    const candidate = {
        '/index.ts': 'import {metadata} from "./metadata"; class Plugin {get metadata() {return metadata;}}',
        '/metadata.ts': 'export const metadata = {name:"VPN", version:"1.0.0", author:"Example", description:"VPN", icon:"shield-halved"};',
    };
    expect(workspaceIconIssues(candidate)).toEqual([expect.stringContaining('Invalid metadata.icon')]);
    candidate['/metadata.ts'] = candidate['/metadata.ts'].replace('shield-halved', 'shield');
    expect(workspaceIconIssues(candidate)).toEqual([]);
});
