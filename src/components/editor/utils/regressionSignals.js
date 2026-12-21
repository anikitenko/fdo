import {isGeneratedTestFile} from '../../../utils/plugins/validation/generatedWorkspaceTestDiagnostics';
import {fingerprintWorkspaceFiles} from './workspaceFingerprint';

// Session-only. A failed staged candidate is relevant to its unchanged base.
// Never run tests as a side effect of opening an inspector.
let last;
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
