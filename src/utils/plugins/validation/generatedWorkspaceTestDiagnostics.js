import {parse} from '@babel/parser';
import {failingTestImports, runtimeTestImports} from './generatedTestDependencies';
import {resolveGeneratedImport} from './generatedWorkspaceImports';

export const isGeneratedTestFile = path => /(?:^|\/)__tests__\/.+\.[cm]?[jt]sx?$|\.(?:test|spec)\.[cm]?[jt]sx?$/.test(path);

// Fixtures, snapshots and test helpers describe the expected behavior too.
export function isImplementationRepairPath(path) {
    return /\.(?:[cm]?[jt]sx?|css)$/i.test(path) && !isGeneratedTestFile(path)
        && !/(?:^|\/)(?:__tests__|tests?|fixtures?|mocks?|snapshots?|__fixtures__|__mocks__|__snapshots__|node_modules|dist)\//i.test(path)
        && !/(?:^|[/.])(?:fixtures?|mocks?|snapshots?|snap|test[-_.]?(?:helpers?|utils?|setup)|setupTests|d)\.(?:[cm]?[jt]sx?|css)$/i.test(path);
}

export const isMissingTestSdk = output => /\bError(?: \[ERR_MODULE_NOT_FOUND\])?: Cannot find (?:package|module) ['"]@anikitenko\/fdo-sdk['"]/.test(output);

// Translate bundled Node test locations back to unique virtual paths. Include
// direct implementation dependencies so assertion failures can repair behavior.
// Unmapped failures must stop rather than authorize a guessed workspace rewrite.
export function generatedWorkspaceTestDiagnostics(result, files) {
    const output = String(result?.output || result?.error || 'Test runner returned no successful result.').replace(/\x1b\[[0-9;]*m/g, '');
    const paths = new Set(files.map(file => file.path));
    const stackOwners = new Map();
    const virtualSource = location => {
        const normalized = location.replace(/\\/g, '/');
        const source = normalized.includes('/workspace/') ? '/' + normalized.split('/workspace/').pop() : normalized;
        return paths.has(source) ? source : null;
    };
    const tests = files.filter(file => isGeneratedTestFile(file.path));
    const sections = ('\n' + output).split(/\n(?=test at )/);
    const blocks = sections.slice(1);
    const diagnostics = new Map();
    const frameLocations = new Map();
    const testLines = new Map();
    const startup = sections[0];
    const causes = [...new Set(startup.match(/^(?:\w*Error:|\s*(?:ReferenceError|TypeError)[^\n]*:)[^\n]*/gm) || [])].slice(0, 8).join('\n');
    if (isMissingTestSdk(output))
        return ['Candidate workspace test runner could not load the host SDK. Check the FDO runtime installation before retrying.\n' + output.slice(-6000)];
    if (!blocks.length) return [`Candidate workspace tests failed: ${output.slice(0, 8000)}`];
    for (const block of blocks) {
        const location = /^test at (.+?):\d+:\d+/.exec(block)?.[1]?.replace(/\\/g, '/');
        const relative = location?.includes('/compiled/') ? location.split('/compiled/').pop() : location?.replace(/^\//, '');
        const matches = tests.filter(file => file.path === virtualSource(location || '') || ['.js', '.cjs'].some(extension => file.path.slice(1).replace(/\.[cm]?[jt]sx?$/, extension) === relative));
        if (matches.length !== 1) return [`Candidate workspace tests failed with unmapped locations: ${causes}\n${output.slice(-8000)}`];
        const file = matches[0];
        if (!frameLocations.has(file.path)) frameLocations.set(file.path, new Map());
        const line = virtualSource(location || '') === file.path ? Number(/^test at .+?:(\d+):\d+/.exec(block)?.[1]) : null;
        testLines.set(file.path, [...(testLines.get(file.path) || []), line]);
        let frameCount = 0;
        const caseFrames = new Set();
        const detail = block.split('\n').flatMap(line => {
            if (!/^\s+at /.test(line)) return [line];
            const match = /(?:\(|\s)([^\s()]+):(\d+):(\d+)\)?$/.exec(line);
            const owner = match && virtualSource(match[1]);
            if (!owner) return [];
            const frame = owner + ':' + match[2] + ':' + match[3];
            caseFrames.add(frame);
            if (isImplementationRepairPath(owner)) {
                if (!stackOwners.has(file.path)) stackOwners.set(file.path, new Set());
                stackOwners.get(file.path).add(owner);
            }
            return frameCount++ < 5 ? [line.replace(match[1], owner)] : [];
        }).join('\n').slice(0, 1600);
        const frequencies = frameLocations.get(file.path);
        for (const frame of caseFrames) frequencies.set(frame, 1 + (frequencies.get(frame) || 0));
        const previous = diagnostics.get(file.path) || [];
        previous.push(detail);
        diagnostics.set(file.path, previous);
    }
    const errors = [...diagnostics].map(([path, details]) => {
        const budget = Math.max(160, Math.floor(6000 / details.length));
        const excerpts = details.map(detail => detail.length <= budget ? detail
            : detail.slice(0, Math.floor(budget * 0.7)) + '\n[assertion excerpt shortened]\n' + detail.slice(-Math.floor(budget * 0.3)));
        const ranked = [...frameLocations.get(path)].sort((a, b) => b[1] - a[1]);
        const frames = ranked.slice(0, 8).map(([location]) => location);
        const shared = details.length > 1 && ranked[0]?.[1] === details.length
            ? `\nAll ${details.length} failing cases reached ${ranked[0][0]}. Trace this shared failure before diagnosing later steps.` : '';
        const frameSummary = frames.length ? '\nWorkspace stack locations: ' + frames.join(', ') : '';
        return `${path}: Generated tests failed (${details.length}). ${causes}${shared}${frameSummary}\n${excerpts.join('\n\n')}`;
    });
    const dependencies = new Set();
    for (const file of tests.filter(file => diagnostics.has(file.path))) {
        const stack = stackOwners.get(file.path);
        if (stack) for (const path of stack) dependencies.add(path);
        const lines = testLines.get(file.path);
        const selected = lines?.every(Boolean) ? failingTestImports(file.content, lines) : null;
        try {
            // When a compiled location cannot identify a callback, only an
            // unambiguous source dependency is useful as a fallback.
            const fallback = selected === null ? runtimeTestImports(parse(file.content, {
                sourceType: 'unambiguous', plugins: ['typescript', 'jsx', 'decorators-legacy'],
            })) : null;
            if (fallback?.unknown) continue;
            const imports = selected ?? fallback.imports;
            if (fallback && [...imports].some(specifier => specifier.startsWith('.') && !resolveGeneratedImport(file.path, specifier, paths))) continue;
            const targets = new Set([...imports].map(specifier => resolveGeneratedImport(file.path, specifier, paths))
                .filter(path => path && isImplementationRepairPath(path)));
            if (selected || (!stack && targets.size === 1)) for (const path of targets) dependencies.add(path);
        } catch { /* Keep unmapped diagnostics available for review. */ }
    }
    dependencies.forEach(path => errors.push(`${path}: Implementation referenced by a failing test or its stack; inspect the diagnostics above and correct implementation behavior where needed. Preserve meaningful assertions and unrelated behavior.`));
    return errors;
}
