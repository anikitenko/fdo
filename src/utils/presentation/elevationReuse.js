import {lt, valid} from "semver";
import {getCapabilityPresentation} from "./capabilityPresentation";

export const REUSE_GRANT = "system.process.session.elevated";
const prerequisites = ["system.process.exec", "system.process.start", "system.process.start.elevated"];
const grants = [...prerequisites, REUSE_GRANT];

export const unsupportedPlatform = "Approval reuse is available on macOS and Linux. Windows requires a separate UAC prompt for each elevated command.";

// A legacy plugin may run against the host's newer SDK. Neither a version
// number nor an existing grant is evidence that the plugin opted in.
function pluginBlocker(status) {
    if (!status || status.loaded === false || status.loading) {
        return "Start the plugin and reopen Manage Plugins so FDO can check its SDK and declared permissions.";
    }
    const version = valid(status.handshake?.sdkVersion);
    if (version && lt(version, "1.12.0")) {
        return `This plugin reports SDK ${version}. Update it to use the scoped operation API in SDK 1.12.0 or later. Separate commands request approval individually.`;
    }
    if (!version && !status.capabilityIntent?.declared?.length) {
        return "FDO could not read the plugin SDK and permissions. Restart the plugin and reopen Manage Plugins.";
    }
    if (!status.capabilityIntent?.declared?.includes(REUSE_GRANT)) {
        return `This plugin does not declare approval reuse (${REUSE_GRANT}). Install an update that uses the SDK 1.12.0+ operation API. Separate commands request approval individually.`;
    }
    if (!version) {
        return "FDO could not verify the plugin SDK. Restart the plugin and check that it uses SDK 1.12.0 or later.";
    }
    return "";
}

// Selecting a grant is a draft change. Scope policy is saved separately.
export function elevationReuseBlockers(status, saved = [], draft = [], platformSupported = true) {
    const unsupported = platformSupported ? pluginBlocker(status) : unsupportedPlatform;
    if (unsupported) return {grant: unsupported, scope: unsupported};

    const missing = prerequisites.find(id => !draft.includes(id));
    const grant = missing ? `Enable “${getCapabilityPresentation(missing).title}” first.` : "";
    const required = grants.find(id => !draft.includes(id) || !saved.includes(id));
    let scope = "";
    if (required) {
        scope = `In Capabilities, enable “${getCapabilityPresentation(required).title}” and select Save Capabilities before editing this scope.`;
    } else if (grants.some(id => !status.capabilityIntent.granted?.includes(id))) {
        scope = "The running plugin has not received the saved permissions. Restart the plugin and reopen Manage Plugins.";
    }
    return {grant, scope};
}
