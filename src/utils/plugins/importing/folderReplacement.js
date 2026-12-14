import {matchesGitOpsId} from '../../gitops/managedPluginId';

// Never pick a replacement by display name or guess between repositories.
export function folderReplacement(plugins, id) {
    const matches = plugins.filter(plugin => plugin.id === id || matchesGitOpsId(plugin, id));
    if (matches.length > 1) return {blocked: 'Multiple installations use this ID. Review their sources in Manage Plugins before replacing.'};
    const existing = matches[0];
    if (existing?.registry) return {existing, blocked: 'Update this plugin through its registry or choose another ID.'};
    if (existing?.gitops) {
        if (!matchesGitOpsId(existing, id)) return {existing, blocked: 'Update managed plugins through their original source.'};
        if (existing.gitops.paused !== true) return {existing, blocked: 'Pause GitOps sync for this plugin before replacing it from a folder.'};
        if (existing.gitops.pendingUpdate) return {existing, blocked: 'Resolve the pending GitOps update before replacing this plugin.'};
    }
    return {existing};
}
