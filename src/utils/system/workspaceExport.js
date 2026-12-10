import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import esbuild from 'esbuild';
import {prepareWebApplicationExport} from '../plugins/exporting/webApplicationExport';
import {exportArchive} from '../plugins/exporting/exportArchive';
import {preparePublishingFiles, requirePublishingFiles} from '../plugins/publishing/publishingCheck';
import {readPublishingSource} from '../plugins/publishing/publishingDirectory';
import {pluginBuildSource} from '../plugins/runtime/pluginBuildArtifact';
import {inspectSourcePluginCompatibility} from '../sdk/pluginCompatibilityHost';
import {writeNewArtifact} from './cliArtifacts';

export async function exportWorkspaceApplication(directory, output, port, compiler) {
    const {files, notes} = preparePublishingFiles(await readPublishingSource(directory));
    const {proposal} = requirePublishingFiles(files, notes);
    const virtual = Object.fromEntries(Object.entries(files).map(([name, bytes]) => ['/' + name, bytes.toString()]));
    await compiler.build(virtual);
    const snapshot = {virtual, sourceEntry: pluginBuildSource(virtual), sourceCompatibility: inspectSourcePluginCompatibility(virtual['/package.json'])};
    const assets = path.resolve(__dirname, '../main/export-runtime');
    let viewLibrary, runtimeSources;
    try {
        viewLibrary = await fs.readFile(path.join(assets, 'view.js'));
        runtimeSources = JSON.parse(await fs.readFile(path.join(assets, 'runtime-sources.json'), 'utf8'));
    } catch {throw new Error('Build standalone assets with node scripts/build-web-export-assets.cjs before exporting.');}
    const sdkSource = await fs.readFile(require.resolve('@anikitenko/fdo-sdk'), 'utf8');
    const prepared = await prepareWebApplicationExport({plugin: {id: proposal.pluginId, name: proposal.pluginId, capabilities: []},
        snapshot, sdkSource, viewLibrary, runtimeSources, esbuild, port});
    if (!prepared.files || prepared.report.blockers.length) throw Object.assign(new Error(prepared.report.blockers.join('\n')), {code: 'EXPORT_BLOCKED'});
    const archive = await exportArchive(prepared.files);
    await writeNewArtifact(output, archive);
    return {path: output, bytes: archive.length, sha256: createHash('sha256').update(archive).digest('hex'), report: prepared.report};
}
