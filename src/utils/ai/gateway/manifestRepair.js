import {pluginAuthoringHost, validateAiPackageChanges} from '../../sdk/pluginAuthoringContract';
import {rejectDuplicateKeys} from './fileActions';

const manifestPath = '/package.json';
const missing = /^MISSING_FEATURE: package\.json: Add "(\w+)" to fdo\.compatibility\.features \(used at (.+):(\d+):(\d+)\)\. Preserve existing requirements\.$/;
const misplaced = 'MISPLACED_FEATURES: package.json: Move fdo.features to fdo.compatibility.features.';

// For a mixed local report, reserve only host-repairable feature declarations
// for the post-edit check. Never apply inferred features from the old source.
export function providerPublishingFindings(files, report) {
    const errors = report?.errors || [];
    const features = errors.filter(error => error === misplaced || missing.test(error));
    if (!features.length || features.length === errors.length || !manifestRepair(files, {errors: features})) return errors;
    return errors.filter(error => !features.includes(error));
}

// Only consume the local publishing check for this exact candidate. The synced
// scanner owns reachability, SDK bindings, guarded calls and injected globals.
export function manifestRepair(files, report) {
    const source = files.find(file => file.path === manifestPath)?.content;
    if (!source || !report?.errors?.length) return null;
    const evidence = [];
    const host = pluginAuthoringHost();
    let move = false;
    for (const issue of report.errors) {
        if (issue === misplaced) {
            move = true;
            continue;
        }
        const match = missing.exec(issue);
        if (!match) return null;
        const [, feature, owner, line, column] = match;
        const path = '/' + owner;
        if (host.features[feature] !== true || !files.some(file => file.path === path)) return null;
        evidence.push({feature, location: path + ':' + line + ':' + column});
    }

    // Work on the editor manifest, never the stripped publishing copy.
    rejectDuplicateKeys(source);
    const pkg = JSON.parse(source);
    const compatibility = pkg.fdo?.compatibility;
    if (!compatibility || typeof compatibility !== 'object' || Array.isArray(compatibility)) return null;
    const declared = compatibility.features ?? [];
    const legacy = move ? pkg.fdo.features : [];
    if (![declared, legacy].every(list => Array.isArray(list) &&
        list.every(name => typeof name === 'string' && host.features[name] === true))) return null;
    const additions = [...new Set([...legacy, ...evidence.map(item => item.feature)])].filter(name => !declared.includes(name));
    if (!move && !additions.length) return null;
    compatibility.features = [...declared, ...additions];
    if (move) delete pkg.fdo.features;
    const indent = /\n([ \t]+)"/.exec(source)?.[1] || (source.includes('\n') ? '  ' : '');
    const newline = source.includes('\r\n') ? '\r\n' : '\n';
    const content = JSON.stringify(pkg, null, indent).replace(/\n/g, newline) + (source.endsWith('\n') ? newline : '');
    const errors = validateAiPackageChanges(source, content, host);
    if (errors.length) throw new Error(errors.join('\n'));
    return {file: {path: manifestPath, content, language: 'json'}, evidence, additions, move};
}

// Scope approval covers this exact local correction only. It never authorizes
// the provider to edit package.json or expands the next request's allowlist.
export async function stageManifestRepair({workspace, files, scope, check, approve, assertCurrent}) {
    if (scope && files.some(file => !scope.includes(file.path))) {
        throw new Error('The proposed files are outside the approved repair scope. No changes were applied.');
    }
    if (new Set(files.map(file => file.path)).size !== files.length) {
        throw new Error('Duplicate generated workspace path. No changes were applied.');
    }
    const candidate = [...new Map([...workspace, ...files].map(file => [file.path, file])).values()];
    if (!candidate.some(file => file.path === manifestPath)) return {files};
    const report = await check(candidate);
    assertCurrent();
    const repair = manifestRepair(candidate, report);
    if (!repair) return {files, report};
    if (scope && !scope.includes(manifestPath)) {
        const accepted = await approve(repair);
        assertCurrent();
        if (accepted !== true) throw new Error('Manifest repair declined. /package.json still needs fdo.compatibility.features. No changes were applied.\n' + report.errors.join('\n'));
    }
    const corrected = candidate.map(file => file.path === manifestPath ? repair.file : file);
    const verified = await check(corrected);
    assertCurrent();
    if (!verified.valid) throw new Error('Registry validation failed after the manifest correction. No changes were applied.\n' + verified.errors.join('\n'));
    return {files: [...files.filter(file => file.path !== manifestPath), repair.file], report: verified, repair};
}
