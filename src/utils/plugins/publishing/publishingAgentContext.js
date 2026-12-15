import {checkPublishingWorkspace} from './publishingWorkspace';
import {PUBLISHING_FRONTEND_CALLS} from './registryPolicy/typescript-security';

const frontendCallForms = PUBLISHING_FRONTEND_CALLS.map(({path, firstStringArgument}) =>
    path.join('.') + (firstStringArgument === undefined ? '(...)' : `(${JSON.stringify(firstStringArgument)}, ...)`));
const frontendGuidance = `REGISTRY FRONTEND API POLICY
The publishing validator allows these direct calls on document and window in inline defineRenderOnLoad callbacks and defineRenderOnLoadActions setup/handlers. Import the callback factories from @anikitenko/fdo-sdk.
${frontendCallForms.map(form => '- ' + form).join('\n')}
Every proposed plugin must pass the local registry check. Avoid browser globals outside permitted contexts, including navigator, window timers and storage. Preserve requested functionality with supported SDK patterns. If no supported implementation exists, explain the blocker. Never bypass policy or hide source files.
Use dot notation and call the method directly. A supported action callback can receive document and window via its SDK context parameter. Keep these calls in frontend callbacks and use the literal first argument shown for host RPC. This list applies to registry publishing. Other functions available in the live desktop iframe may require a different implementation for a registry release.`;

export function buildPublishingAgentContext(workspaceFiles = []) {
    if (!Array.isArray(workspaceFiles) || !workspaceFiles.length) return frontendGuidance;
    const report = checkPublishingWorkspace(workspaceFiles);
    return `${frontendGuidance}\n\nLOCAL REGISTRY SOURCE PREFLIGHT (supplied workspace before edits)
${report.valid ? 'Source policy passed.' : report.errors.map(error => `- ${error}`).join('\n')}
${report.notes.join('\n')}
No build, signature, account check, server scan or upload was performed. Re-run fdo validate <path> --publishing after edits.`;
}
