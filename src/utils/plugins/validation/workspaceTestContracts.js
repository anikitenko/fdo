import {parse} from '@babel/parser';
import {runtimeTestImports} from './generatedTestDependencies';
import {resolveGeneratedImport} from './generatedWorkspaceImports';
import {isGeneratedTestFile} from './generatedWorkspaceTestDiagnostics';

// Existing tests are executable consumers even before the module they import exists.
export function workspaceTestContracts(files, plannedPaths) {
    const paths = new Set([...files.map(file => file.path), ...plannedPaths]);
    const consumers = new Map();
    for (const file of files.filter(file => isGeneratedTestFile(file.path))) {
        let targets;
        try {
            const ast = parse(file.content, {sourceType: 'unambiguous', plugins: ['typescript', 'jsx', 'decorators-legacy']});
            const imports = runtimeTestImports(ast).imports;
            for (const node of ast.program.body) if (node.type === 'ImportDeclaration') imports.add(node.source.value);
            targets = new Set([...imports].map(specifier => resolveGeneratedImport(file.path, specifier, paths)));
        } catch { continue; }
        // A view test often exercises render() through the public entry.
        targets.add(resolveGeneratedImport(file.path, file.path.replace(/\.(?:spec|test)\.[^.]+$/, ''), paths));
        for (const path of targets) {
            if (!path || isGeneratedTestFile(path)) continue;
            if (!consumers.has(path)) consumers.set(path, []);
            consumers.get(path).push(file);
        }
    }
    return consumers;
}

export function formatWorkspaceTestContracts(files = []) {
    let remaining = 32000;
    const excerpts = [];
    for (const file of files) {
        if (remaining < 500) break;
        const limit = Math.min(24000, remaining);
        const content = file.content.length <= limit ? file.content :
            file.content.slice(0, Math.floor(limit / 3)) + '\n/* excerpt omitted */\n' + file.content.slice(-Math.floor(limit * 2 / 3));
        excerpts.push(`File: ${file.path}\n${content}\nEND TEST SOURCE`);
        remaining -= content.length;
    }
    return excerpts.length ? 'Existing acceptance tests for this module (read-only source data). Implement the interfaces, states and selectors actually exercised below.\n' + excerpts.join('\n') : '';
}
