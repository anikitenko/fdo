import {isGeneratedTestFile} from '../../../utils/plugins/validation/generatedWorkspaceTestDiagnostics';
import {fingerprintWorkspaceFiles} from './workspaceFingerprint';

// Session-only. A failed staged candidate is relevant to its unchanged base.
// Never run tests as a side effect of opening an inspector.
let last, baseline;

// Keep the last explicit workspace execution separate from candidate signals.
// Only case identities and outcomes cross the local checkpoint boundary.
export function testOutcomes(result) {
    if (result?.skipped || result?.runnerUnavailable || !Array.isArray(result?.results)) return [];
    return result.results.map(row=>({file:row?.file, name:row?.name, passed:row?.passed,
        skipped:!!row?.skipped, todo:!!row?.todo}));
}

export function recordWorkspaceTests(workspace, files, result) {
    baseline = {workspace, revision:fingerprintWorkspaceFiles(files), results:testOutcomes(result)};
    return recordTestSignals(workspace, files, result);
}

export function workspaceTestBaseline(workspace, files) {
    return baseline && workspace && baseline.workspace === workspace && baseline.revision === fingerprintWorkspaceFiles(files)
        ? baseline.results : undefined;
}

export function recordTestSignals(workspace, files, result) {
    if (!workspace || !Array.isArray(result?.results) || result.skipped) return [];
    const paths = new Set(files.map(file => file.path));
    const signals = {};
    for (const test of result.results) {
        if (!test || test.skipped || test.todo || typeof test.passed !== 'boolean' ||
            !paths.has(test.file) || !isGeneratedTestFile(test.file)) continue;
        const signal = signals[test.file] ||= {failed:[], covers:[]};
        if (!test.passed) signal.failed.push(String(test.name || 'Unnamed check'));
        // Only per-test coverage identifies a relationship. Suite percentages
        // and filenames in arbitrary console output are not coverage data.
        const coverage = result.coverageByTest?.[test.file] || test.coveredFiles;
        if (Array.isArray(coverage)) signal.covers = [...new Set([...signal.covers, ...coverage.filter(path => paths.has(path))])];
    }
    last = {workspace, revision:fingerprintWorkspaceFiles(files), signals};
    return Object.entries(signals).map(([path, signal]) => ({path, passed:!signal.failed.length}));
}

export function recentTestSignals(workspace, revision) {
    return last?.workspace === workspace && last?.revision === revision ? last.signals : {};
}
