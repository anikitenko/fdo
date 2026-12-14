// A folder has a portable, human-readable ID. GitOps scopes that ID to its source.
export const managedPluginId = (sourceId, name) => `gitops_${sourceId}_${name}`;

export function matchesGitOpsId(plugin, id) {
    const source = plugin?.gitops;
    return !!source?.sourceId && source.declaredId === id && plugin.id === managedPluginId(source.sourceId, id);
}
