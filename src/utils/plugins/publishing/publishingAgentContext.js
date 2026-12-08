import ignore from 'ignore';
import {checkPublishingFiles, preparePublishingFiles} from './publishingCheck';
import {PUBLISHING_EXCLUSIONS} from './publishingSourcePolicy';
import {PUBLISHING_FRONTEND_CALLS} from './registryPolicy/typescript-security';

const frontendCallForms = PUBLISHING_FRONTEND_CALLS.map(({path, firstStringArgument}) =>
    path.join('.') + (firstStringArgument === undefined ? '(...)' : `(${JSON.stringify(firstStringArgument)}, ...)`));
const frontendGuidance = `REGISTRY FRONTEND API POLICY
The publishing validator allows these direct calls on document and window in inline defineRenderOnLoad callbacks and defineRenderOnLoadActions setup/handlers. Import the callback factories from @anikitenko/fdo-sdk.
${frontendCallForms.map(form => '- ' + form).join('\n')}
Use dot notation and call the method directly. A supported action callback can receive document and window via its SDK context parameter. Keep these calls in frontend callbacks and use the literal first argument shown for host RPC. This list applies to registry publishing. Other functions available in the live desktop iframe may require a different implementation for a registry release.`;

export function buildPublishingAgentContext(workspaceFiles = []) {
    if (!Array.isArray(workspaceFiles) || !workspaceFiles.length) return frontendGuidance;
    const excluded = ignore();
    const patterns = workspaceFiles.find(file => file.path === '/.fdoignore' || file.path === '.fdoignore')?.content;
    if (typeof patterns === 'string') excluded.add(patterns);
    excluded.add(PUBLISHING_EXCLUSIONS);
    const files = Object.fromEntries(workspaceFiles.filter(file => typeof file.path === 'string' && typeof file.content === 'string')
        .map(file => [file.path.replace(/^\//, ''), file.content])
        .filter(([name]) => name && !name.startsWith('../') && !excluded.ignores(name)));
    // This never receives profile/certificate data and never executes generated code.
    let report;
    try {
        const prepared = preparePublishingFiles(files);
        report = checkPublishingFiles(prepared.files, prepared.notes);
    } catch (error) {
        report = {valid: false, errors: [error.message], notes: []};
    }
    return `${frontendGuidance}\n\nLOCAL REGISTRY SOURCE PREFLIGHT (supplied workspace only; advisory for generic requests)
${report.valid ? 'Source policy passed.' : report.errors.slice(0, 12).map(error => `- ${error}`).join('\n')}
${report.notes.join('\n')}
No build, signature, account check, server scan or upload was performed. Re-run fdo validate <path> --publishing after edits.`;
}
