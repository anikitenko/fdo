import React from "react";
import {fireEvent, render, screen, waitFor} from "@testing-library/react";

jest.mock("../../src/components/settings/panels/GeneralPanel.jsx", () => ({
    GeneralPanel: () => <div>General Panel</div>,
}));

jest.mock("../../src/components/settings/panels/CertificatePanel.jsx", () => ({
    CertificatePanel: () => <div>Certificate Panel</div>,
}));

jest.mock("../../src/components/settings/panels/AIAssistantsPanel", () => ({
    __esModule: true,
    default: () => <div>AI Assistants Panel</div>,
}));

jest.mock("../../src/components/settings/panels/AICodingInstructionsPanel", () => ({
    __esModule: true,
    default: () => <div>Coding Instructions Panel</div>,
}));

import {SettingsDialog} from "../../src/components/settings/SettingsDialog.jsx";

describe("SettingsDialog shared process scopes", () => {
    beforeEach(() => {
        localStorage.clear();
        window.electron = {
            plugin: {
                getSharedProcessScopes: jest.fn().mockResolvedValue({
                    success: true,
                    scopes: [
                        {
                            scope: "shared-monitoring",
                            title: "Shared Monitoring",
                            kind: "process",
                            category: "Shared User-Defined Scopes",
                            userDefined: true,
                            shared: true,
                            ownerType: "shared",
                            description: "Shared monitoring tools.",
                            allowedExecutables: ["/usr/local/bin/htop"],
                            allowedCwdRoots: ["/tmp"],
                            allowedEnvKeys: ["PATH"],
                            timeoutCeilingMs: 30000,
                            requireConfirmation: true,
                        },
                    ],
                }),
                getAll: jest.fn().mockResolvedValue({
                    success: true,
                    plugins: [
                        {
                            id: "plugin-a",
                            name: "Plugin A",
                            capabilities: ["system.process.scope.shared-monitoring"],
                        },
                        {
                            id: "plugin-b",
                            name: "Plugin B",
                            capabilities: ["system.fs.scope.shared-workspace-write"],
                        },
                    ],
                }),
                upsertSharedProcessScope: jest.fn().mockResolvedValue({success: true, scopes: []}),
                deleteSharedProcessScope: jest.fn().mockResolvedValue({success: true, scopes: []}),
                getSharedFilesystemScopes: jest.fn().mockResolvedValue({
                    success: true,
                    scopes: [
                        {
                            scope: "shared-workspace-write",
                            title: "Shared Workspace Write",
                            kind: "filesystem",
                            category: "Shared Filesystem Scopes",
                            userDefined: true,
                            shared: true,
                            ownerType: "shared",
                            description: "Shared workspace filesystem scope.",
                            allowedRoots: ["/tmp/workspace"],
                            allowedOperationTypes: ["writeFile", "appendFile"],
                            requireConfirmation: true,
                        },
                    ],
                }),
                upsertSharedFilesystemScope: jest.fn().mockResolvedValue({success: true, scopes: []}),
                deleteSharedFilesystemScope: jest.fn().mockResolvedValue({success: true, scopes: []}),
            },
            settings: {
                certificates: {
                    getRoot: jest.fn().mockResolvedValue([]),
                },
                ai: {
                    getAssistants: jest.fn().mockResolvedValue([]),
                },
            },
            system: {
                isFdoInPath: jest.fn().mockResolvedValue({success: false}),
            },
        };
    });

    test("shows shared scopes under Settings", async () => {
        render(<SettingsDialog showSettingsDialog={true} setShowSettingsDialog={jest.fn()}/>);

        fireEvent.click(screen.getByRole("tab", {name: /Shared Process Scopes/i}));

        await waitFor(() => {
            expect(screen.getByText("Shared Monitoring")).toBeInTheDocument();
        });

        expect(screen.getByText("Shared Monitoring")).toBeInTheDocument();
        expect(screen.getByText(/Granted to plugins: 1/)).toBeInTheDocument();
    });

    test("approval reuse is opt-in and saved on the selected scope", async () => {
        render(<SettingsDialog showSettingsDialog={true} setShowSettingsDialog={jest.fn()}/>);
        fireEvent.click(screen.getByRole("tab", {name: /Shared Process Scopes/i}));
        fireEvent.click(await screen.findByText("Edit"));
        const reuse = await screen.findByLabelText("Reuse administrator approval for this connection");
        expect(reuse).not.toBeChecked();
        expect(reuse).toHaveAccessibleDescription(/Each plugin must declare and receive/);
        fireEvent.click(reuse);
        fireEvent.click(screen.getByText("Save Changes"));
        await waitFor(() => expect(window.electron.plugin.upsertSharedProcessScope).toHaveBeenCalledWith(
            expect.objectContaining({scope:"shared-monitoring", reuseElevation:true})
        ));
    });

    test("hosts without approval reuse explain why the shared scope checkbox is disabled", async () => {
        window.electron.plugin.supportsElevationReuse = false;
        render(<SettingsDialog showSettingsDialog={true} setShowSettingsDialog={jest.fn()}/>);
        fireEvent.click(screen.getByRole("tab", {name: /Shared Process Scopes/i}));
        fireEvent.click(await screen.findByText("Edit"));
        const reuse = await screen.findByLabelText("Reuse administrator approval for this connection");
        expect(reuse).toBeDisabled();
        expect(reuse).toHaveAccessibleDescription(/separate UAC prompt/);
    });

    test("shows shared filesystem scopes under Settings", async () => {
        render(<SettingsDialog showSettingsDialog={true} setShowSettingsDialog={jest.fn()}/>);

        fireEvent.click(screen.getByRole("tab", {name: /Shared FS Scopes/i}));

        await waitFor(() => {
            expect(screen.getByText("Shared Filesystem Scopes")).toBeInTheDocument();
        });

        expect(screen.getByText("Shared Workspace Write")).toBeInTheDocument();
        expect(screen.getByText(/Granted to plugins: 1/)).toBeInTheDocument();
    });
});
