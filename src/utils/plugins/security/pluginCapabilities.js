import {isCapability as isSharedLogicCapability} from '../runtime/sharedLogicContracts.cjs';
import {getGrantedNetworkScopePolicies, isNetworkScopeCapabilityId} from "./networkScopeRegistry";
import HOST_SERVICE_CAPABILITIES from '../../hostServices/capabilities.json';

export const HOST_WRITE_CAPABILITY = "system.host.write";
export const HOST_WRITE_CAPABILITY_LEGACY = "system.hosts.write";
export const STORAGE_CAPABILITY = "storage";
export const STORAGE_JSON_CAPABILITY = "storage.json";
export const NETWORK_CAPABILITY = "system.network";
export const NETWORK_HTTPS_CAPABILITY = "system.network.https";
export const NETWORK_HTTP_CAPABILITY = "system.network.http";
export const NETWORK_WEBSOCKET_CAPABILITY = "system.network.websocket";
export const NETWORK_TCP_CAPABILITY = "system.network.tcp";
export const NETWORK_UDP_CAPABILITY = "system.network.udp";
export const NETWORK_DNS_CAPABILITY = "system.network.dns";
export const SYSTEM_AI_CAPABILITY = "system.ai";
export const SYSTEM_AI_ASSISTANTS_LIST_CAPABILITY = "system.ai.assistants.list";
export const SYSTEM_AI_REQUEST_CAPABILITY = "system.ai.request";
export const AI_GATEWAY_HISTORY = 'system.ai.gateway.history';
export const AI_GATEWAY_TASKS = 'system.ai.gateway.tasks';
export const AI_DESKTOP = "system.ai.desktop";
export const AI_INSPECT = "system.ai.browser.inspect";
export const AI_LAUNCH = "system.ai.browser.launch";
export const AI_INTERACT = "system.ai.browser.interact";

const CAPABILITY_ALIAS_TO_CANONICAL = Object.freeze({
    [HOST_WRITE_CAPABILITY_LEGACY]: HOST_WRITE_CAPABILITY,
});

const CANONICAL_TO_ALIAS = Object.freeze(
    Object.entries(CAPABILITY_ALIAS_TO_CANONICAL).reduce((acc, [alias, canonical]) => {
        acc[canonical] = Array.isArray(acc[canonical]) ? [...acc[canonical], alias] : [alias];
        return acc;
    }, {})
);

export const PLUGIN_CAPABILITY_DEFINITIONS = Object.freeze({
    'plugins.shared.provide': Object.freeze({description: 'Export named plugin services for explicitly approved consumers.'}),
    'plugins.shared.use': Object.freeze({description: 'Discover public exported services; calls additionally require an exact provider/service/version grant.'}),
    ...Object.fromEntries(HOST_SERVICE_CAPABILITIES.map(id => [id, Object.freeze({description: `Host-managed ${id}. Requires explicit base and operation grants.`})])),
    "system.tray": Object.freeze({
        description: "Allows a plugin-owned system tray icon and menu actions while the plugin is running.",
    }),
    [STORAGE_CAPABILITY]: Object.freeze({
        description: "Allows storage capability family grants for plugin persistence features.",
    }),
    [STORAGE_JSON_CAPABILITY]: Object.freeze({
        description: "Allows persistent JSON storage usage in SDK.",
    }),
    [NETWORK_CAPABILITY]: Object.freeze({
        description: "Allows network capability family grants for plugin connectivity features.",
    }),
    [NETWORK_HTTPS_CAPABILITY]: Object.freeze({
        description: "Allows outbound HTTPS requests through host-approved runtime network APIs.",
    }),
    [NETWORK_HTTP_CAPABILITY]: Object.freeze({
        description: "Allows outbound plaintext HTTP requests through host-approved runtime network APIs.",
    }),
    [NETWORK_WEBSOCKET_CAPABILITY]: Object.freeze({
        description: "Allows outbound WebSocket connections through host-approved runtime network APIs.",
    }),
    [NETWORK_TCP_CAPABILITY]: Object.freeze({
        description: "Allows raw TCP socket access through runtime network APIs.",
    }),
    [NETWORK_UDP_CAPABILITY]: Object.freeze({
        description: "Allows raw UDP socket access through runtime network APIs.",
    }),
    [NETWORK_DNS_CAPABILITY]: Object.freeze({
        description: "Allows direct DNS resolution APIs through runtime network modules.",
    }),
    [SYSTEM_AI_CAPABILITY]: Object.freeze({
        description: "Allows host AI capability family grants for plugin AI workflows.",
    }),
    [SYSTEM_AI_ASSISTANTS_LIST_CAPABILITY]: Object.freeze({
        description: "Allows listing host-configured assistants for plugin AI assistant selection UX.",
    }),
    [SYSTEM_AI_REQUEST_CAPABILITY]: Object.freeze({
        description: "Allows sending AI requests through host-managed assistant routing.",
    }),
    [AI_GATEWAY_HISTORY]: Object.freeze({description: 'Read this plugin’s local task, including its request, findings, answers and completed steps. Excludes chats, editor repairs and other plugins.'}),
    [AI_GATEWAY_TASKS]: Object.freeze({description: 'Create, update, resume or delete this plugin’s local task. Requires task history. Sending prompts needs a separate AI request grant.'}),
    [AI_DESKTOP]: Object.freeze({description: "Request approved desktop sessions with one assigned MCP server."}),
    [AI_INSPECT]: Object.freeze({description: "Request read-only analysis of an approved browser tab."}),
    [AI_LAUNCH]: Object.freeze({description: "Request an isolated Firefox or WebKit session with your approval."}),
    [AI_INTERACT]: Object.freeze({description: "Request separately approved actions in the selected browser tab."}),
    [HOST_WRITE_CAPABILITY]: Object.freeze({
        description: "Allows host-mediated privileged filesystem and host-side write actions.",
    }),
    "system.process.exec": Object.freeze({
        description: "Allows host-mediated scoped process execution with explicit host-side policy checks.",
    }),
    "system.process.session.elevated": Object.freeze({
        description: "Request reuse of administrator approval for one fixed process operation through cleanup.",
    }),
    "system.process.start.elevated": Object.freeze({
        description: "Allows requests for administrator approval when starting a scoped process session.",
    }),
    "system.process.start": Object.freeze({
        description: "Allows backend foreground process sessions. Also requires Exec and a narrow process scope.",
    }),
    "system.clipboard.read": Object.freeze({
        description: "Allows host-mediated clipboard reads through the trusted host boundary.",
    }),
    "system.clipboard.write": Object.freeze({
        description: "Allows host-mediated clipboard writes through the trusted host boundary.",
    }),
    "sudo.prompt": Object.freeze({
        description: "Allows elevated operations and privileged process modules.",
        grants: Object.freeze({
            modules: Object.freeze(["@expo/sudo-prompt", "child_process", "node:child_process"]),
        }),
    }),
});

export const KNOWN_PLUGIN_CAPABILITIES = Object.freeze(Object.keys(PLUGIN_CAPABILITY_DEFINITIONS));

export function toCanonicalCapabilityId(capability = "") {
    const normalizedCapability = String(capability || "").trim();
    if (!normalizedCapability) {
        return "";
    }
    return CAPABILITY_ALIAS_TO_CANONICAL[normalizedCapability] || normalizedCapability;
}

export function getCapabilityAliases(canonicalCapability = "") {
    const normalizedCanonicalCapability = toCanonicalCapabilityId(canonicalCapability);
    if (!normalizedCanonicalCapability) {
        return [];
    }
    return CANONICAL_TO_ALIAS[normalizedCanonicalCapability] || [];
}

export function hasCapability(capabilities = [], targetCapability = "") {
    const normalizedTargetCapability = toCanonicalCapabilityId(targetCapability);
    if (!normalizedTargetCapability) {
        return false;
    }
    return (Array.isArray(capabilities) ? capabilities : [])
        .some((capability) => toCanonicalCapabilityId(capability) === normalizedTargetCapability);
}

export function normalizeCapabilityList(input) {
    const requested = Array.isArray(input)
        ? input.filter((entry) => typeof entry === "string")
        : [];
    const unique = [...new Set(
        requested
            .map((entry) => toCanonicalCapabilityId(entry))
            .filter(Boolean)
    )];
    return unique.filter((capability) => (
        KNOWN_PLUGIN_CAPABILITIES.includes(capability)
        || isSharedLogicCapability(capability)
        || capability.startsWith("system.fs.scope.")
        || capability.startsWith("system.process.scope.")
        || isNetworkScopeCapabilityId(capability)
    ));
}

export function buildRuntimeSecurityPolicy(grantedCapabilities = []) {
    const granted = normalizeCapabilityList(grantedCapabilities);
    const grantedSet = new Set(granted);

    const privilegedModules = new Set();
    for (const [capability, definition] of Object.entries(PLUGIN_CAPABILITY_DEFINITIONS)) {
        if (grantedSet.has(capability)) {
            continue;
        }
        const modules = definition?.grants?.modules || [];
        modules.forEach((entry) => privilegedModules.add(entry));
    }

    return {
        grantedCapabilities: granted,
        blockedModules: [...privilegedModules].sort((left, right) => left.localeCompare(right)),
        networkAccess: Object.freeze({
            https: grantedSet.has(NETWORK_HTTPS_CAPABILITY),
            http: grantedSet.has(NETWORK_HTTP_CAPABILITY),
            websocket: grantedSet.has(NETWORK_WEBSOCKET_CAPABILITY),
            tcp: grantedSet.has(NETWORK_TCP_CAPABILITY),
            udp: grantedSet.has(NETWORK_UDP_CAPABILITY),
            dns: grantedSet.has(NETWORK_DNS_CAPABILITY),
        }),
        networkScopes: Object.freeze(getGrantedNetworkScopePolicies(granted)),
    };
}
