import {isExactRegistryVersion, isRegistryPluginId, isRegistryStackId} from '../../system/deepLinks';

export function validateStackInstallPlan(plan, {stackId, id, version}) {
    const invalid = () => new Error('The registry returned an invalid stack installation plan.');
    if (!isRegistryStackId(stackId) || plan?.schemaVersion !== 1 || plan.stackId !== stackId ||
        plan.target?.pluginId !== id || plan.target?.version !== version ||
        !Array.isArray(plan.releases) || !plan.releases.length || plan.releases.length > 20)
        throw invalid();

    const pins = new Map(), required = new Set([id]);
    for (const member of plan.releases) {
        if (!isRegistryPluginId(member?.pluginId) || !isExactRegistryVersion(member.version) ||
            pins.has(member.pluginId) || !Array.isArray(member.dependencies) || member.dependencies.length > 19)
            throw invalid();
        const seen = new Set();
        for (const dependency of member.dependencies) {
            if (!dependency || !pins.has(dependency.pluginId) || pins.get(dependency.pluginId) !== dependency.version ||
                seen.has(dependency.pluginId)) throw invalid();
            seen.add(dependency.pluginId);
        }
        pins.set(member.pluginId, member.version);
    }
    if (pins.get(id) !== version) throw invalid();
    for (const member of [...plan.releases].reverse()) {
        if (!required.has(member.pluginId)) throw invalid();
        for (const dependency of member.dependencies) required.add(dependency.pluginId);
    }
    return plan.releases;
}

export function assertStackProviderDeclarations(member, proposal, providers) {
    const calls = new Set(proposal.capabilities.filter(capability => capability.startsWith('plugins.shared.call.')));
    for (const {pluginId, version} of member.dependencies) {
        const provider = providers.get(pluginId);
        if (!provider) throw new Error(`Required provider ${pluginId}@${version} is blocked.`);
        const supported = (provider.sharedFunctions || []).map(({service, version: major}) =>
            `plugins.shared.call.${pluginId}.${service}.v${major}`);
        const matches = supported.filter(capability => calls.has(capability));
        if (!matches.length) throw new Error(`Signed source declares no matching shared-function call to ${pluginId}@${version}.`);
        for (const match of matches) calls.delete(match);
    }
    if (calls.size) throw new Error(`The stack has no pinned provider for ${[...calls].join(', ')}.`);
}
