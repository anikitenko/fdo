import {extractFdoMetadata} from '../../plugins/publishing/registryPolicy/fdo-metadata';
import {resolveBlueprintIcon} from '../../presentation/blueprintIcons';

// A metadata getter may return a value imported from another workspace file.
export function workspaceIconIssues(candidate) {
    const entry = Object.keys(candidate).find(name => /^\/index\.tsx?$/.test(name));
    if (!entry) return [];
    const sources = new Map(Object.entries(candidate).map(([name, content]) => [name.slice(1), content]));
    let metadata;
    try { metadata = extractFdoMetadata(sources, entry.slice(1), {}); }
    catch { return []; } // Partial edits may not contain statically resolvable metadata.
    return resolveBlueprintIcon(metadata.icon).usedFallback
        ? [entry + ': Invalid metadata.icon. Use a verified Blueprint v6 icon such as "shield" or "cog" in the metadata module.']
        : [];
}

// Use the registry's static resolver. Never import or execute the plugin to
// discover its identity, and never substitute package defaults for a lost getter.
export function workspaceMetadataContract(files, requirements) {
    const entry = files.find(file => /^\/index\.tsx?$/.test(file.path));
    if (!entry) return;
    const sources = new Map(files.map(file => [file.path.slice(1), file.content]));
    const read = snapshot => extractFdoMetadata(snapshot, entry.path.slice(1), {});
    let original;
    try { original = read(sources); } catch { return; }
    const preserve = /(?:preserve|retain|unchanged|keep|do not change|don't change|no need to change)[^.\n]{0,60}\bmetadata\b|\bmetadata\b[^.\n]{0,25}\bunchanged\b/i.test(requirements);
    const editable = new Set();
    if (!preserve) {
        for (const key of Object.keys(original)) {
            const target = new RegExp(`\\b(?:change|update|set|edit|bump)\\s+(?:the |my )?(?:plugin(?:'s)? |metadata[. ])${key}\\b`, 'i');
            if (target.test(requirements)) editable.add(key);
        }
        if (/\brename (?:the |my |this )?plugin\b/i.test(requirements)) editable.add('name');
        if (!editable.size && /\b(?:change|update|set|edit) (?:the |my )?(?:plugin )?metadata\b/i.test(requirements)) {
            for (const key of Object.keys(original)) editable.add(key);
        }
    }
    return {
        guidance: `Existing plugin metadata in ${entry.path} (workspace source of truth): ${JSON.stringify(original)}. Preserve the public metadata and these values${editable.size ? ' except for explicitly requested changes to ' + [...editable].join(', ') : ' exactly'}. When testing metadata, assert the expected values on the plugin instance.`,
        validate(changes) {
            const snapshot = new Map(sources);
            for (const file of changes) snapshot.set(file.path.slice(1), file.content);
            try {
                const actual = read(snapshot);
                if (Object.keys(original).every(key => editable.has(key) || actual[key] === original[key])) return [];
            } catch { /* Use the same actionable diagnostic for missing or unreadable metadata. */ }
            return [`${entry.path}: Restore the existing public plugin metadata: ${JSON.stringify(original)}.`];
        },
        entry: entry.path,
    };
}
