import {OMITTED_PACKAGE_FIELDS} from './publishingSourcePolicy';
import {isUtf8} from 'node:buffer';
import {sourcePathProblem, sourceFileProblem} from './registryPolicy/archive-path';
import {validateSourceFiles, MAX_ENTRIES, MAX_FILE_BYTES, MAX_EXPANDED_BYTES} from './registryPolicy/source-archive';
import provenance from './registryPolicy/provenance.json';
import {FeatureRequirementsError} from './registryPolicy/fdo-source-package';
import {scanTypeScript} from './registryPolicy/typescript-security';

const CAPABILITY_FORMS = [
    "Supported forms: string literals, constants (const / readonly fields), spreads of those, and SDK helpers imported from '@anikitenko/fdo-sdk' called with constant arguments.",
    "Helpers: createFilesystemScopeCapability, createProcessScopeCapability, createNetworkScopeCapability, create{Capability,Filesystem,Process,Workflow,Storage,AI,Secrets,SSH}CapabilityBundle, createOperatorToolCapabilityPreset, createAICapabilityPreset, createStorageCapabilityPreset, sharedLogicCapability, and createNetworkCapabilityBundle(['https']) or createNetworkCapabilityBundle({transports: ['https'], scopeId: 'my-scope'}).",
];
const GUIDANCE = [
    [/Cannot resolve FDO capabilities/, [
        'The registry derives capabilities by reading your source; it never runs plugin or SDK code, so every value must be statically resolvable.',
        'Replace values computed at runtime (process.env, Math.random, your own functions, constructor arguments, mutable `let` variables, other runtime calls) with constants.',
        'Make sure the referenced constant is declared with `const` (or a readonly class field) inside the archive, and that SDK helpers are imported from @anikitenko/fdo-sdk and not redefined locally.',
        ...CAPABILITY_FORMS]],
    [/declareCapabilities\(\) must contain only optional const/, [
        'Keep declareCapabilities() to optional `const` declarations followed by a single final `return`. Remove if/loops/other statements.',
        'Move conditional logic out: declare every capability the plugin may need; the host still decides what is granted.']],
    [/one statically inspectable declareCapabilities/, [
        'Declare declareCapabilities() exactly once as a class method with a body in the plugin entry file.']],
    [/network transport|createNetworkCapabilityBundle|scopeId/i, [
        "Pass createNetworkCapabilityBundle a constant array or {transports, scopeId} object. Transports: https, http, websocket, tcp, udp, dns (at least one). scopeId is optional and must be a constant string with a letter or digit."]],
    [/requires the capabilities system\.network/, [
        "Declare 'system.network', the transport capability for that module and a scope, e.g. createNetworkCapabilityBundle({transports: ['tcp'], scopeId: 'my-scope'}).",
        'Transports by module: net/tls = tcp, dgram = udp, dns = dns, http = http, https/http2 = https.']],
    [/Reference to (fetch|WebSocket) is forbidden/, [
        "Use fetch with 'system.network' + 'system.network.http' or 'system.network.https', or WebSocket with 'system.network.websocket'; either also needs a 'system.network.scope.<id>' capability (see createNetworkCapabilityBundle).",
        'Network calls are only allowed in backend code, not inside UI action handlers; move them into a plugin method.']],
    [/Import ".*" is not a host-provided module/, [
        "Import only '@anikitenko/fdo-sdk', 'react', 'react-dom', your own relative files, or Node network modules (net, tls, dgram, dns, http, https, http2) with matching network capabilities.",
        'File, process and shell access must use the SDK scope helpers instead of node:fs or node:child_process.']],
    [/metadata or complete package metadata is required/, ['Add the missing fields (e.g. author, description) to package.json, or declare them in the plugin metadata.']],
    [/ambiguous metadata declarations/, ['Declare each FDO metadata field (name, version, author, etc.) once, using constant values.']],
    [/package\.json name cannot be converted/, ['Set a package.json "name" containing letters or digits, e.g. "my-company-plugin".']],
    [/is reserved for examples/, ['Rename the package in package.json to a distinctive name.']],
    [/Set package\.json source/, ['Add "source": "index.ts" to package.json or place index.ts / src/index.ts in the plugin root.']],
    [/fdo\.compatibility/, ['Add "fdo": {"compatibility": {"fdo": ">=1.0.0", "sdk": "^1.0.0", "api": "^1.0.0"}} to package.json using valid semver ranges.']],
    [/Only versioned host-provided/, ['Keep only @anikitenko/fdo-sdk, react and react-dom in dependencies, pinned like "^1.2.3".']],
    [/version conflicts/, ['Make package.json "version" equal the version declared in the plugin metadata.']],
];

export function explainPublishingError(message) {
    if (/^(?:MISSING_FEATURE|UNKNOWN_FEATURE|MISPLACED_FEATURES|INVALID_FEATURES):/.test(message)) return message;
    const hint = GUIDANCE.find(([pattern]) => pattern.test(message));
    return hint ? `${message}\n  How to fix:\n${hint[1].map((line, i) => `    ${i + 1}. ${line}`).join('\n')}` : message;
}

const PROTECTED_PACKAGE_FIELDS = new Set(['name', 'version', 'author', 'description', 'source', 'main',
    'module', 'fdo', 'dependencies', 'peerDependencies']);

export function preparePublishingFiles(files) {
    const unchanged = {files, notes: []};
    const manifest = files['package.json'];
    if (manifest === undefined) return unchanged;
    const bytes = Buffer.isBuffer(manifest) ? manifest : Buffer.from(manifest);
    if (bytes.length > MAX_FILE_BYTES || !isUtf8(bytes) || bytes.includes(0)) return unchanged;
    let pkg;
    try {pkg = JSON.parse(bytes.toString('utf8'));}
    catch {return unchanged;}
    if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) return unchanged;

    const publishing = pkg.fdo?.publishing;
    const configured = publishing != null && Object.hasOwn(publishing, 'omitPackageFields');
    const custom = configured ? publishing.omitPackageFields : [];
    if (!Array.isArray(custom) || custom.some(field => typeof field !== 'string' || !field.trim()))
        throw new Error('package.json fdo.publishing.omitPackageFields must be an array of non-empty top-level field names.');
    const protectedField = custom.find(field => PROTECTED_PACKAGE_FIELDS.has(field));
    if (protectedField)
        throw new Error(`package.json fdo.publishing.omitPackageFields cannot omit "${protectedField}" because it describes the plugin or its runtime requirements.`);

    const removed = [...new Set([...OMITTED_PACKAGE_FIELDS, ...custom])].filter(field => Object.hasOwn(pkg, field));
    if (!removed.length && !configured) return unchanged;
    for (const field of removed) delete pkg[field];
    if (configured) {
        delete publishing.omitPackageFields;
        if (!Object.keys(publishing).length) delete pkg.fdo.publishing;
    }
    const names = removed.map(field => OMITTED_PACKAGE_FIELDS.includes(field) ? field : JSON.stringify(field));
    return {
        files: {...files, 'package.json': Buffer.from(JSON.stringify(pkg, null, 2) + '\n')},
        notes: names.length ? [`Omitted package.json fields from the registry publishing copy: ${names.join(', ')}.`] : [],
    };
}

// This consumes inert source data only. Registry validation never imports or runs a plugin.
export function checkPublishingFiles(files, preparationNotes = []) {
    const errors = [], names = new Set(), text = new Map();
    const entries = Object.entries(files);
    let total = 0;
    if (entries.length + 2 > MAX_ENTRIES) errors.push('Registry archives allow at most 1,000 files including signing files.');
    for (const [name, value] of entries) {
        const problem = sourcePathProblem(name) || sourceFileProblem(name, true);
        if (problem) errors.push(problem);
        if (names.has(name.toLowerCase())) errors.push(`Case-colliding source path: ${JSON.stringify(name)}`);
        names.add(name.toLowerCase());
        const bytes = Buffer.isBuffer(value) ? value : Buffer.from(String(value));
        total += bytes.length;
        if (bytes.length > MAX_FILE_BYTES) errors.push(`File exceeds 1 MiB: ${JSON.stringify(name)}`);
        if (!isUtf8(bytes) || bytes.includes(0)) errors.push(`Binary or non-UTF-8 source: ${JSON.stringify(name)}`);
        if (name === 'fdo.meta.json' || name === 'fdo.signature') errors.push('Remove stale signing files before checking the publishing source copy.');
        text.set(name, bytes.toString('utf8'));
    }
    if (total > MAX_EXPANDED_BYTES) errors.push('Registry source exceeds 32 MiB.');
    let proposal;
    if (!errors.length) {
        let scan;
        try {
            const archive = validateSourceFiles(Buffer.alloc(0), text, undefined, true);
            proposal = archive.proposal;
            scan = {files: archive.files, manifest: {capabilities: proposal?.capabilities || []}};
        } catch (error) {
            if (error instanceof FeatureRequirementsError) {
                errors.push(...error.issues);
                // A missing manifest flag must not mask source errors in the editor.
                scan = {files: text, manifest: {capabilities: error.capabilities}};
            } else errors.push(explainPublishingError(error.message));
        }
        if (scan) {
            try {
                const security = scanTypeScript(scan);
                errors.push(...security.findings.map(finding => explainPublishingError(`${finding.code}: ${finding.message}`)));
            } catch (error) {errors.push(explainPublishingError(error.message));}
        }
    }
    return {valid: !errors.length, errors, fileCount: entries.length, sourceBytes: total,
        ...(proposal ? {proposal} : {}), policy: provenance,
        notes: [...preparationNotes, ...(proposal?.reviewMessages || []).filter(note => note.startsWith('Guarded feature ')), 'Local source preflight only. The registry rechecks signatures, certificate status, account ownership, reserved IDs, release versions and server-side scans on upload.']};
}

export function requirePublishingFiles(files, preparationNotes) {
    const report = checkPublishingFiles(files, preparationNotes);
    if (!report.valid) throw Object.assign(new Error('Registry publishing check failed:\n' + report.errors.map(error => `- ${error}`).join('\n')), {code: 'PUBLISHING_CHECK_FAILED', report});
    return report;
}
