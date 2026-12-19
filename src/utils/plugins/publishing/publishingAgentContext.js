import {checkPublishingWorkspace} from './publishingWorkspace';
import {SDK_FEATURES} from './registryPolicy/fdo-features';
import {HOST_FEATURES} from './registryPolicy/fdo-host-features';
import {PUBLISHING_FRONTEND_CALLS} from './registryPolicy/typescript-security';

const frontendCallForms = PUBLISHING_FRONTEND_CALLS.map(({path, firstStringArgument, invocation}) =>
    (invocation === 'new' ? 'new ' : '') + path.join('.') + (firstStringArgument === undefined ? '(...)' : `(${JSON.stringify(firstStringArgument)}, ...)`));
const frontendGuidance = `REGISTRY FRONTEND API POLICY
The publishing validator allows these direct calls on document and window in inline defineRenderOnLoad callbacks and defineRenderOnLoadActions setup/handlers. Import the callback factories from @anikitenko/fdo-sdk.
${frontendCallForms.map(form => '- ' + form).join('\n')}
Declare required host features in package.json fdo.compatibility.features, never fdo.features. Known flags: ${HOST_FEATURES.join(', ')}.
Required SDK calls: ${Object.entries(SDK_FEATURES).map(([method, feature]) => method + ' requires ' + feature).join(', ')}.
The built-in requestPrivilegedAction handler requires privilegedActionTransportPipeline. Shared requestAccess requires sharedPluginLogicRequests and publishing explicit shared contracts requires sharedPluginLogicContracts. Preserve existing required features and version ranges. Review optional guarded fallbacks separately. No flag grants permissions.
Keep injected editors and other widgets. Call window.ace.edit(element) directly, disable Ace workers, and dispose the editor on cleanup. Do not extract a library object. Avoid script injection and global event helpers. Goober css and keyframes also accept tagged templates. Pure CSS and Font Awesome markup need no script access.
For a host action, use window.createBackendReq('UI_MESSAGE', {handler: 'requestPrivilegedAction', content: {correlationId, request}}). FDO handles this built-in name without a plugin handler. Preserve one-click Copy with request.action = 'system.clipboard.write' and payload {text, reason}. Verify system.host.write and system.clipboard.write grants separately. Never grant permissions automatically.
Use unqualified setTimeout/clearTimeout and setInterval/clearInterval in UI callbacks with function callbacks, typed handles and cleanup. Replace numeric timer variables with ReturnType<typeof setTimeout> | undefined (or the setInterval equivalent) so both browser and Node typings work. Use platform-neutral labels instead of reading navigator.platform.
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
