import {OMITTED_PACKAGE_FIELDS} from '../plugins/publishing/publishingSourcePolicy';

const dependencyFields = ['dependencies', 'devDependencies', 'peerDependencies'];
const providedPackages = ['@anikitenko/fdo-sdk', 'react', 'react-dom'];
const registryVersion = /^[~^]?\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export const PLUGIN_PACKAGE_INSTRUCTIONS = [
    'Plugin /package.json is the source manifest. Edit only fields required by the task. Preserve unrelated metadata and existing local tooling. A SKILL.md fingerprint update alone requires no package edit.',
    'For a new plugin use the FDO scaffold: name, source (index.ts), main (dist/index.cjs), and fdo.compatibility from the installed host. Keep entry paths inside the plugin. Preserve existing entries unless changing the entry is requested. Optional version must match plugin metadata. Keep author, description, fdo.displayName, fdo.icon and fdo.category consistent with the plugin.',
    'Add required host flags to fdo.compatibility.features in /package.json, never fdo.features. Use renderOnLoadDeclarativeActions for defineRenderOnLoadActions, renderOnLoadModuleAuthoring for defineRenderOnLoad, aiDesktopSessions for desktop sessions, and privilegedActionTransportPipeline for host privileged requests. Do not copy all flags or use permission IDs. Recheck the complete workspace after edits.',
    'Preserve declared FDO/SDK/API ranges and required features. Declare necessary deployment tools under fdo.deployment using the host catalog. Use fdo.publishing.omitPackageFields only for supported export cleanup. Declare plugin capabilities in source and obtain grants through the host.',
    'Only declare needed host-provided packages in ' + dependencyFields.join(', ') + ': ' + providedPackages.join(', ') + '. Use a numeric x.y.z version, optionally with a prerelease and ^ or ~. Do not add third-party packages, latest, wildcards, Git/URL/file/workspace references or npm aliases. Use the injected frontend libraries without npm dependencies.',
    'Never introduce or rewrite these fields in an AI plugin edit: ' + OMITTED_PACKAGE_FIELDS.join(', ') + '. This includes npm start, build, test, preinstall and postinstall scripts. Use FDO compile/test tooling. Do not add credentials, grants or SDK fingerprints to the manifest. Leave host, installed SDK and generated export manifests outside the plugin edit.',
].join('\n');

function sameValue(left, right) {
    if (left === right) return true;
    if (Array.isArray(left) && Array.isArray(right))
        return left.length === right.length && left.every((value, i) => sameValue(value, right[i]));
    return object(left) && object(right) && Object.keys(left).length === Object.keys(right).length
        && Object.entries(left).every(([key,value]) => Object.hasOwn(right, key) && sameValue(value, right[key]));
}

// Compare edits, not the whole imported workspace. Pre-existing local tooling
// does not become an AI-generated change when other metadata is edited.
export function packageAuthoringErrors(before, after) {
    if (!object(after)) return ['/package.json: Expected a JSON object for the plugin manifest.'];
    const errors = [];
    for (const field of OMITTED_PACKAGE_FIELDS) {
        if (Object.hasOwn(after, field) && !sameValue(before?.[field], after[field]))
            errors.push(`/package.json: AI plugin edits cannot add or rewrite "${field}". Preserve existing local tooling and use FDO compile and test commands.`);
    }
    for (const field of dependencyFields) {
        if (!Object.hasOwn(after, field) || sameValue(before?.[field], after[field])) continue;
        if (!object(after[field])) {
            errors.push(`/package.json: "${field}" must be a package-to-version object.`);
            continue;
        }
        for (const [name, spec] of Object.entries(after[field])) {
            if (sameValue(before?.[field]?.[name], spec)) continue;
            if (!providedPackages.includes(name) || typeof spec !== 'string' || !registryVersion.test(spec))
                errors.push(`/package.json: Invalid ${field} entry "${name}". Use only ${providedPackages.join(', ')} with a version such as 1.2.3, ^1.2.3 or ~1.2.3.`);
        }
    }
    return errors;
}
