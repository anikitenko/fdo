import {safeBriefText} from '../../../utils/persistence/pluginIssueRedaction';
import {typeScriptRecovery} from '../../../utils/ai/generation/typeScriptRecovery';
import {isImplementationRepairPath} from '../../../utils/plugins/validation/generatedWorkspaceTestDiagnostics';
import {sanitizeVirtualWorkspacePath} from "./aiCodingAgentWorkspacePath";
import {parseAiWorkspacePlanResponse} from "./aiCodingAgentPlanResponse";

export function getValidationRepairPaths(errors, files, protectTests = false) {
    const available = new Set(files.map(file => file.path));
    const owners = errors.map(error => /^(\/[^:\n]+):/.exec(String(error))?.[1]);
    if (!owners.length || !owners.every(path => available.has(path))) return [];
    const paths = [...new Set(owners)];
    const runtimeFailures = errors.some(error => /^\/[^:\n]+: Generated tests failed\b/.test(String(error)));
    return protectTests || runtimeFailures ? paths.filter(isImplementationRepairPath) : paths;
}

export function mergeValidationRepairResponse(originalFiles, response, repairPaths) {
    const parsed = parseAiWorkspacePlanResponse(response);
    if (parsed.invalidPaths.length || parsed.files.some(file => !repairPaths.includes(file.path))
        || new Set(parsed.files.map(file => file.path)).size !== parsed.files.length
        || repairPaths.some(path => !parsed.files.some(file => file.path === path))) {
        throw new Error('Validation repair must return exactly the requested files. No generated files were applied.');
    }
    const merged = new Map(originalFiles.map(file => [file.path, file]));
    parsed.files.forEach(file => merged.set(file.path, file));
    return formatPlanFiles([...merged.values()]);
}

export function formatPlanFiles(files) {
    return files.map(file => `### File: ${file.path}\n\`\`\`${file.language || ''}\n${file.content}\n\`\`\``).join('\n\n');
}

// Only diagnostic owners in the current virtual workspace are repair targets.
// Paths merely mentioned inside diagnostic prose are context, not edit grants.
export function getProblemsRepairPaths(problemsContext, workspaceFiles = []) {
    const available = new Set(workspaceFiles.map(file => file.path));
    return [...new Set(String(problemsContext || "").split("\n").flatMap(line => {
        const path = /^(\/[^:\n]+):\d+:\d+\s+\[\d+\]/.exec(line)?.[1];
        return path && sanitizeVirtualWorkspacePath(path) === path && available.has(path) ? [path] : [];
    }))];
}

export function buildExecutablePlanRetryPrompt({
    originalPrompt = "",
    invalidResponse = "",
} = {}) {
    const trimmedInvalidResponse = String(invalidResponse || "").trim();
    const invalidPreview = trimmedInvalidResponse.length > 4000
        ? `${trimmedInvalidResponse.slice(0, 4000)}\n...[truncated]`
        : trimmedInvalidResponse;

    return `${originalPrompt}

IMPORTANT RETRY INSTRUCTION:
Your previous response was not valid for FDO plan execution because it did not return executable workspace file sections.

Previous invalid response:
${invalidPreview}

You must now return ONLY executable workspace file sections in this format:

### File: /path/to/file
\`\`\`typescript
...complete file content...
\`\`\`

Do not return prose, bullets, explanations, or plan overviews.
Do not return partial snippets.
Do not omit required files if the implementation depends on them.
Use only virtual workspace paths.`;
}

export function buildValidationRepairPlanPrompt({
    originalPrompt = "",
    invalidResponse = "",
    validationErrors = [],
    repairPaths = [],
    protectTests = false,
    generatedTestRetry = false,
} = {}) {
    const trimmedInvalidResponse = String(invalidResponse || "").trim();
    const invalidPreview = trimmedInvalidResponse.length > 4000
        ? `${trimmedInvalidResponse.slice(0, 4000)}\n...[truncated]`
        : trimmedInvalidResponse;
    const compiler = typeScriptRecovery(Array.isArray(validationErrors) ? validationErrors : [], repairPaths);
    const normalizedErrors = Array.isArray(validationErrors)
        ? validationErrors.filter(Boolean).map((entry) => `- ${safeBriefText(String(entry))}`)
        : [];
    const errorsBlock = normalizedErrors.length > 0
        ? normalizedErrors.join("\n")
        : "- Unknown validation error";

    return `${originalPrompt}

IMPORTANT RETRY INSTRUCTION:
Your previous response failed FDO plugin validation and must be corrected.

Validation errors:
${errorsBlock}
${compiler?.guidance || ''}

${repairPaths.length ? `Candidate workspace source is supplied separately. Repair only these diagnostic owners: ${JSON.stringify(repairPaths)}. All other candidate files are retained unchanged. Do not replan the workspace or create files. Preserve every requested feature and existing public interface.` : `Previous invalid response:\n${invalidPreview}`}

${repairPaths.length ? 'Follow the response format supplied by the host for this repair step.' : `Return ONLY executable workspace file sections:

### File: /path/to/file
\`\`\`typescript
...complete file content...
\`\`\``}

Hard requirements:
- Do not import FDO host/editor implementation files (components/editor/*, components/plugin/*, ipc/*, VirtualFS.js, PluginContainer.jsx, PluginPage.jsx, pluginTestRunner.js, validateGeneratedPluginFiles.js).
${generatedTestRetry ? `- Only the new test failed without an identified implementation owner. Trace the failure against the actual implementation. Correct only a demonstrable fixture, selector or input setup defect. Preserve all test names, assertions in order and exact expected arguments. Never skip a test, substitute constants for measured values or weaken checks. If the implementation is wrong or uncertain, stop for review.
- DOM textContent concatenates adjacent elements without separators. For boundary-sensitive checks read the specific element or individual text nodes. Keep the original expected pattern.` : ''}
${protectTests ? `- The failing tests, fixtures, snapshots and acceptance criteria are read-only evidence. Trace each failure through the real inputs and the original requirements. Correct the underlying implementation and preserve its public contract across inputs.
- If several tests stop in the same click helper, compare its selector and event with the candidate's renderOnLoad bindings, then trace the handler through createBackendReq to the registered backend operation. Identify the first missing step. A passing status action establishes only its own binding.
- Never hard-code a test result, skip a check or move expected behavior into a test-only code path. If the assertion contradicts the documented behavior, or the runner itself failed, stop and identify the discrepancy for review instead of proposing edits.` : `- When the diagnostic identifies an invalid test import, incompatible API call or missing setup, repair that specific defect and preserve the asserted behavior. Use the documented contract and literal inputs to establish expected values.
- Browser and Electron test fixtures must supply the globals used by the code under test. Install and restore fixtures explicitly and retain meaningful behavioral assertions.`}
- TypeScript errors must be fixed against the installed SDK declarations. Preserve strict checking: no any casts, @ts-ignore, dummy reads, or disabling compiler checks. For unused symbols, wire intended functionality or remove genuinely obsolete declarations while retaining initializer side effects. For union properties, narrow to the response variant that actually supplies the property before reading it.
- Do not redeclare SDK-owned Window bridge properties with different types or optional modifiers; use the installed ambient declaration. SDK interface implementations need compatible method return types (for example, annotate declareCapabilities with the imported PluginCapability[] type and use only valid capabilities, rather than widening literals to string[]).
- PluginRegistry is an SDK export, not a global. Import runtime values explicitly; typeof import(...) supplies types only.
- Node tests have no Electron process.parentPort bridge. Prefer testing pure render/logic modules. If testing a plugin class, establish a faithful bridge fixture before dynamically importing its entry; static entry imports execute the plugin before test hooks.
- Plugin tests must use node:test imports and node:assert/strict assertions.
- Do not use Jest/Vitest globals or expect().
- Use virtual workspace paths only.
- Do not return prose, bullets, explanations, or partial snippets.`;
}

export function buildProblemsRepairPlanPrompt({
    originalPrompt = "",
    previousResponse = "",
    problemsContext = "",
    workspaceFiles,
} = {}) {
    const response = String(previousResponse || "").trim();
    const diagnostics = String(problemsContext || "").trim() || "Current editor problems were reported without diagnostic text.";

    const repairPaths = getProblemsRepairPaths(diagnostics, workspaceFiles);
    const currentSource = Array.isArray(workspaceFiles)
        ? `Workspace source is supplied separately by the host. Existing paths: ${JSON.stringify(workspaceFiles.map(file => file.path))}.`
        : response;
    return `EXECUTION MODE: WORKSPACE TASK IMPLEMENTATION

IMPORTANT REPAIR INSTRUCTION:
The workspace files from your previous response were applied, and the Editor Problems panel now reports errors. Correct every listed error while preserving the requested plugin behavior.
This is a focused repair of the existing workspace, not a new scaffold. Use the installed @anikitenko/fdo-sdk for every plugin API. Return only files that must change to resolve the diagnostics, including directly affected dependencies. Keep unaffected files and their public interfaces unchanged. Do not regenerate the entire workspace or add a new feature-module architecture. Complete any missing implementations required by the diagnostics; do not replace them with stubs.

${repairPaths.length ? `Host-selected repair files: ${JSON.stringify(repairPaths)}. Return only these files. Other files remain immutable; do not re-plan, split or regenerate their code or styles.` : ''}

Problems panel diagnostics:
${diagnostics}

Complete previously applied workspace response (retain unchanged files; this is the latest source for these paths and supersedes older context):
${currentSource}

Original acceptance requirements (reference only, NOT a request to rebuild the workspace):
${originalPrompt}

${repairPaths.length ? 'Follow the response format supplied by the host for this repair step.' : `Return ONLY complete executable workspace file sections for every file you change:

### File: /path/to/file
\`\`\`typescript
...complete file content...
\`\`\``}

Do not return prose, partial snippets, host/editor imports, Jest/Vitest globals, or external dependencies. Plugin tests must use node:test and node:assert/strict.`;
}
