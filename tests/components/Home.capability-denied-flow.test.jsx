import React from "react";
import {fireEvent, render, screen, waitFor} from "@testing-library/react";
import {HotkeysProvider} from "@blueprintjs/core";
import {Home} from "../../src/Home.jsx";

jest.mock("../../src/components/NavigationPluginsButton.jsx", () => ({
    NavigationPluginsButton: ({ capabilityFocusRequest }) => (
        <div data-testid="capability-focus-request">
            {JSON.stringify(capabilityFocusRequest || null)}
        </div>
    ),
}));

jest.mock("../../src/components/CommandBar.jsx", () => ({
    CommandBar: () => null,
}));

jest.mock("../../src/components/NotificationsPanel.jsx", () => ({
    NotificationsPanel: () => null,
}));

jest.mock("../../src/components/settings/SettingsDialog.jsx", () => ({
    SettingsDialog: () => null,
}));

jest.mock("../../src/components/ai-chat/AiChatDialog.jsx", () => ({
    AiChatDialog: () => null,
}));

jest.mock("../../src/components/PluginContainer.jsx", () => ({
    PluginContainer: ({ onCapabilityDenied, plugin }) => (
        <div>
            <div data-testid="plugin-container">{plugin}</div>
            <button
                type="button"
                onClick={() => onCapabilityDenied?.({
                    pluginId: plugin,
                    missingCapabilities: ["system.hosts.write", "system.fs.scope.etc-hosts"],
                    details: 'Capabilities "system.hosts.write" and "system.fs.scope.etc-hosts" are required.',
                })}
            >
                trigger-capability-denied
            </button>
            <button
                type="button"
                onClick={() => onCapabilityDenied?.({
                    pluginId: plugin,
                    missingCapabilities: ["system.hosts.write"],
                    details: 'Capability "system.hosts.write" is required.',
                })}
            >
                trigger-broad-capability-denied
            </button>
            <button
                type="button"
                onClick={() => onCapabilityDenied?.({
                    pluginId: plugin,
                    missingCapabilities: ["system.network"],
                    details: 'Capability "system.network" is required to prefetch original configured repository metadata. Configure PluginRegistry.configureCapabilities({ granted: ["system.network"] }) in the host before plugin initialization.',
                })}
            >
                trigger-network-capability-denied
            </button>
            <button
                type="button"
                onClick={() => onCapabilityDenied?.({
                    pluginId: plugin,
                    missingCapabilities: ["system.process.exec", "system.process.scope.docker-cli"],
                    details: 'Capabilities "system.process.exec" and "system.process.scope.docker-cli" are required.',
                })}
            >
                trigger-process-capability-denied
            </button>
            <button
                type="button"
                onClick={() => onCapabilityDenied?.({
                    pluginId: plugin,
                    details: "Missing required capabilities.",
                    code: "PLUGIN_BACKEND_HANDLER_FAILED",
                    correlationId: "corr-structured-capability",
                    extraDetails: {
                        missingCapabilities: ["system.process.exec", "system.process.scope.docker-cli"],
                    },
                })}
            >
                trigger-structured-capability-denied
            </button>
            <button
                type="button"
                onClick={() => onCapabilityDenied?.({
                    pluginId: plugin,
                    details: 'Host privileged action "action" must be "system.host.write", "system.fs.mutate", "system.process.exec", "system.workflow.run", "system.clipboard.read", or "system.clipboard.write".',
                    code: "PLUGIN_BACKEND_HANDLER_FAILED",
                    correlationId: "corr-validation-shape",
                    extraDetails: {
                        missingCapabilities: [
                            "system.host.write",
                            "system.fs.mutate",
                            "system.process.exec",
                            "system.workflow.run",
                            "system.clipboard.read",
                            "system.clipboard.write",
                        ],
                    },
                })}
            >
                trigger-validation-not-missing
            </button>
            <button
                type="button"
                onClick={() => onCapabilityDenied?.({
                    pluginId: plugin,
                    details: 'Executable "/usr/local/bin/terraform" was not found on the host. Install it on the host or choose an allowlisted path for scope "terraform".',
                    code: "PROCESS_SPAWN_ENOENT",
                    correlationId: "corr-missing-cli",
                    extraDetails: {
                        command: "/usr/local/bin/terraform",
                        scope: "terraform",
                        allowlistedExecutables: ["/usr/local/bin/terraform", "/opt/homebrew/bin/terraform"],
                    },
                })}
            >
                trigger-missing-cli
            </button>
            <button
                type="button"
                onClick={() => onCapabilityDenied?.({
                    pluginId: plugin,
                    details: 'Command "/bin/sh" is not allowed for process scope "terraform".',
                    code: "SCOPE_VIOLATION",
                    correlationId: "corr-policy",
                    extraDetails: {
                        scope: "terraform",
                        command: "/usr/local/bin/terraform",
                        args: ["plan", "-input=false"],
                        cwd: "/tmp/project",
                        allowlistedExecutables: ["/usr/local/bin/terraform", "/opt/homebrew/bin/terraform"],
                        scopeViolation: {
                            reason: "COMMAND_NOT_ALLOWLISTED",
                            message: 'Command "/bin/sh" is not allowed for process scope "terraform".',
                        },
                    },
                })}
            >
                trigger-policy-rejection
            </button>
            <button
                type="button"
                onClick={() => onCapabilityDenied?.({
                    pluginId: plugin,
                    details: 'Working directory "/tmp/project" is outside allowed roots for process scope "terraform".',
                    code: "SCOPE_VIOLATION",
                    correlationId: "corr-policy-cwd",
                    extraDetails: {
                        scope: "terraform",
                        command: "/usr/local/bin/terraform",
                        args: ["plan", "-input=false"],
                        cwd: "/tmp/project",
                        allowlistedExecutables: ["/usr/local/bin/terraform", "/opt/homebrew/bin/terraform"],
                        scopeViolation: {
                            reason: "CWD_OUTSIDE_ALLOWED_ROOTS",
                            message: 'Working directory "/tmp/project" is outside allowed roots for process scope "terraform".',
                            argumentPath: "/tmp/project",
                            pathSource: "cwd",
                        },
                    },
                })}
            >
                trigger-policy-cwd-rejection
            </button>
            <button
                type="button"
                onClick={() => onCapabilityDenied?.({
                    pluginId: plugin,
                    details: "Scope policy violation.",
                    code: "SCOPE_VIOLATION",
                    correlationId: "corr-policy-argument",
                    extraDetails: {
                        scope: "git",
                        command: "/usr/bin/git",
                        args: ["-C", "/tmp/project", "status", "--porcelain=v2", "--branch"],
                        cwd: "/tmp/project",
                        allowlistedExecutables: ["/usr/bin/git", "/usr/local/bin/git", "/opt/homebrew/bin/git"],
                        scopeViolation: {
                            reason: "ARGUMENT_NOT_ALLOWED",
                            message: 'Argument "-C" is not allowed for process scope "git".',
                            argument: "-C",
                            executableName: "git",
                        },
                    },
                })}
            >
                trigger-policy-argument-rejection
            </button>
            <button
                type="button"
                onClick={() => onCapabilityDenied?.({
                    pluginId: plugin,
                    details: "Scope policy violation.",
                    code: "SCOPE_VIOLATION",
                    correlationId: "corr-policy-argument-path",
                    extraDetails: {
                        scope: "git",
                        command: "/usr/bin/git",
                        args: ["-C", "/opt/project", "status", "--porcelain=v2", "--branch"],
                        cwd: "/Users/alexvwan/dev/fdo",
                        allowlistedExecutables: ["/usr/bin/git", "/usr/local/bin/git", "/opt/homebrew/bin/git"],
                        scopeViolation: {
                            reason: "ARGUMENT_PATH_OUTSIDE_ALLOWED_ROOTS",
                            message: 'Argument "-C" path "/opt/project" is outside allowed roots for process scope "git".',
                            argument: "-C",
                            argumentPath: "/opt/project",
                            pathSource: "argument",
                            executableName: "git",
                        },
                    },
                })}
            >
                trigger-policy-argument-path-rejection
            </button>
            <button
                type="button"
                onClick={() => onCapabilityDenied?.({
                    pluginId: plugin,
                    details: 'Environment keys are not allowed for process scope "git": AWS_CLIENT_ID.',
                    code: "SCOPE_VIOLATION",
                    correlationId: "corr-policy-env",
                    extraDetails: {
                        scope: "git",
                        command: "/usr/bin/git",
                        args: ["status", "--porcelain=v2", "--branch"],
                        cwd: "/tmp/project",
                        allowlistedExecutables: ["/usr/bin/git", "/usr/local/bin/git", "/opt/homebrew/bin/git"],
                        scopeViolation: {
                            reason: "ENV_KEYS_NOT_ALLOWED",
                            message: 'Environment keys are not allowed for process scope "git": AWS_CLIENT_ID.',
                            deniedEnvKeys: ["AWS_CLIENT_ID"],
                        },
                    },
                })}
            >
                trigger-policy-env-rejection
            </button>
            <button
                type="button"
                onClick={() => onCapabilityDenied?.({
                    pluginId: plugin,
                    details: 'Unknown or unsupported process scope "internal-runner".',
                    code: "SCOPE_DENIED",
                    correlationId: "corr-scope-missing",
                    extraDetails: {
                        scope: "internal-runner",
                        command: "/usr/local/bin/internal-runner",
                        args: ["status"],
                        cwd: "/tmp/project",
                    },
                })}
            >
                trigger-scope-not-configured
            </button>
            <button
                type="button"
                onClick={() => onCapabilityDenied?.({
                    pluginId: plugin,
                    details: "User cancelled scoped process execution.",
                    code: "CANCELLED",
                    correlationId: "corr-cancelled",
                })}
            >
                trigger-confirmation-rejection
            </button>
            <button
                type="button"
                onClick={() => onCapabilityDenied?.({
                    pluginId: plugin,
                    details: 'Workflow step "apply" exited with code 1.',
                    code: "STEP_FAILED",
                    correlationId: "corr-workflow",
                    extraDetails: {
                        workflowId: "wf-terraform-1",
                        kind: "process-sequence",
                        scope: "terraform",
                        title: "Terraform preview and apply",
                        status: "partial",
                        summary: {
                            totalSteps: 2,
                            completedSteps: 1,
                            failedSteps: 1,
                            skippedSteps: 0,
                        },
                        steps: [
                            {
                                stepId: "plan",
                                title: "Generate plan",
                                status: "ok",
                                correlationId: "corr-workflow:step:1:plan",
                                result: {
                                    command: "/usr/local/bin/terraform",
                                    args: ["plan", "-input=false"],
                                    cwd: "/tmp/project",
                                    exitCode: 0,
                                    stdout: "ok",
                                    stderr: "",
                                    durationMs: 120,
                                    dryRun: false,
                                },
                            },
                            {
                                stepId: "apply",
                                title: "Apply plan",
                                status: "error",
                                code: "EXIT_CODE",
                                error: 'Workflow step "apply" exited with code 1.',
                                correlationId: "corr-workflow:step:2:apply",
                                result: {
                                    command: "/usr/local/bin/terraform",
                                    args: ["apply", "-input=false", "tfplan"],
                                    cwd: "/tmp/project",
                                    exitCode: 1,
                                    stdout: "",
                                    stderr: "apply failed",
                                    durationMs: 340,
                                    dryRun: false,
                                },
                            },
                        ],
                    },
                })}
            >
                trigger-workflow-failure
            </button>
        </div>
    ),
}));

jest.mock("../../src/components/SideBar.jsx", () => ({
    SideBar: ({ position, menuItems = [], click }) => (
        <div data-testid={`sidebar-${position}`}>
            {menuItems.map((item) => (
                <button key={item.id} data-intent={item.intent} onClick={() => click(item.id)}>
                    {item.name || item.id}
                </button>
            ))}
        </div>
    ),
}));

describe("Home capability denied flow", () => {
    function renderHome() {
        return render(
            <HotkeysProvider>
                <Home />
            </HotkeysProvider>
        );
    }

    beforeEach(() => {
        localStorage.clear();
        window.electron.notifications = {
            get: jest.fn().mockResolvedValue([]),
            on: {updated: jest.fn()},
            off: {updated: jest.fn()},
        };

        window.electron.plugin = {
            getAll: jest.fn().mockResolvedValue({
                plugins: [{
                    id: "plugin-1",
                    name: "Plugin One",
                    metadata: {
                        name: "Plugin One",
                        author: "Author",
                        version: "1.0.0",
                        description: "Desc",
                        icon: "cog",
                    },
                }],
            }),
            getActivated: jest.fn().mockResolvedValue({plugins: ["plugin-1"]}),
            getRuntimeStatus: jest.fn().mockResolvedValue({
                success: true,
                statuses: [{
                    id: "plugin-1",
                    loading: false,
                    loaded: true,
                    ready: true,
                    inited: true,
                    privilegedAuditCount: 2,
                    lastPrivilegedAudit: {
                        timestamp: "2026-04-06T10:05:00.000Z",
                        action: "system.workflow.run",
                        success: false,
                        correlationId: "corr-workflow",
                    },
                }],
            }),
            getPrivilegedAudit: jest.fn().mockResolvedValue({
                success: true,
                pluginId: "plugin-1",
                events: [
                    {
                        timestamp: "2026-04-06T10:04:00.000Z",
                        action: "system.process.exec",
                        scope: "terraform",
                        success: true,
                        correlationId: "corr-plan",
                        command: "/usr/local/bin/terraform",
                        args: ["plan", "-input=false"],
                        cwd: "/tmp/project",
                    },
                    {
                        timestamp: "2026-04-06T10:05:00.000Z",
                        action: "system.workflow.run",
                        scope: "terraform",
                        workflowId: "wf-terraform-1",
                        workflowTitle: "Terraform preview and apply",
                        workflowKind: "process-sequence",
                        workflowStatus: "failed",
                        success: false,
                        confirmationDecision: "approved",
                        correlationId: "corr-workflow",
                        stepId: "apply",
                        stepTitle: "Apply plan",
                        stepStatus: "error",
                        stepCorrelationId: "corr-workflow:step:2:apply",
                        command: "/usr/local/bin/terraform",
                        args: ["apply", "-input=false", "tfplan"],
                        cwd: "/tmp/project",
                        error: {
                            code: "STEP_FAILED",
                            message: 'Workflow step "apply" exited with code 1.',
                        },
                    },
                ],
            }),
            uiMessage: jest.fn().mockResolvedValue({
                apiVersion: "1.0.0",
                pluginId: "plugin-1",
                metadata: {
                    name: "Plugin One",
                    version: "1.0.0",
                    author: "Author",
                    description: "Desc",
                    icon: "cog",
                },
                health: {
                    status: "degraded",
                    startedAt: "2026-04-06T10:00:00.000Z",
                    lastErrorAt: "2026-04-06T10:05:00.000Z",
                    lastErrorMessage: "Host privileged action failed.",
                    initCount: 1,
                    renderCount: 1,
                    handlerCount: 1,
                    errorCount: 1,
                },
                capabilities: {
                    diagnosticsHandler: "__sdk.getDiagnostics",
                    registeredHandlers: ["requestPrivilegedAction", "__sdk.getDiagnostics"],
                    registeredStores: [],
                    quickActionsCount: 0,
                    hasSidePanel: false,
                    stores: [],
                    declaration: {
                        declared: ["system.process.exec", "system.process.scope.terraform"],
                        missing: ["system.process.scope.terraform"],
                        undeclaredGranted: [],
                    },
                    permissions: {
                        granted: ["system.process.exec"],
                        usageCount: {},
                        deniedCount: {
                            "system.process.scope.terraform": 1,
                        },
                    },
                },
                notifications: {
                    count: 1,
                    capacity: 20,
                    recent: [
                        {
                            message: "Terraform apply failed",
                            type: "warning",
                            timestamp: "2026-04-06T10:05:00.000Z",
                        },
                    ],
                },
            }),
            activate: jest.fn().mockResolvedValue({success: true}),
            deactivate: jest.fn().mockResolvedValue({success: true}),
            deactivateUsers: jest.fn().mockResolvedValue({success: true}),
            init: jest.fn().mockResolvedValue({success: true}),
            setCapabilities: jest.fn().mockResolvedValue({success: true}),
            allowPluginProcessScopeCwdRoot: jest.fn().mockResolvedValue({
                success: true,
                alreadyPresent: false,
                addedRoot: "/tmp/project",
                scope: {
                    scope: "terraform",
                    allowedCwdRoots: ["/tmp/project"],
                },
            }),
            allowPluginProcessScopeArgument: jest.fn().mockResolvedValue({
                success: true,
                alreadyPresent: false,
                addedArgument: "-C",
                executableName: "git",
                scope: {
                    scope: "git",
                    additionalAllowedFirstArgs: ["-C"],
                },
            }),
            allowPluginProcessScopeEnvKey: jest.fn().mockResolvedValue({
                success: true,
                alreadyPresent: false,
                addedEnvKey: "AWS_CLIENT_ID",
                scope: {
                    scope: "git",
                    allowedEnvKeys: ["AWS_CLIENT_ID"],
                },
            }),
            get: jest.fn().mockResolvedValue({
                success: true,
                plugin: {
                    id: "plugin-1",
                    name: "Plugin One",
                    metadata: {
                        name: "Plugin One",
                        author: "Author",
                        version: "1.0.0",
                        description: "Desc",
                        icon: "cog",
                    },
                },
            }),
            on: {
                ready: jest.fn(),
                init: jest.fn(),
                unloaded: jest.fn(),
                deployFromEditor: jest.fn(),
                uiMessage: jest.fn(),
            },
            off: {
                ready: jest.fn(),
                init: jest.fn(),
                unloaded: jest.fn(),
                deployFromEditor: jest.fn(),
                uiMessage: jest.fn(),
            },
        };
    });

    test("opens capability settings request with missing capability IDs from denied flow", async () => {
        renderHome();

        const pluginButton = await screen.findByRole("button", { name: "Plugin One" });
        fireEvent.click(pluginButton);

        await waitFor(() => {
            expect(screen.getByTestId("plugin-container")).toHaveTextContent("plugin-1");
        });

        fireEvent.click(screen.getByRole("button", {name: "trigger-capability-denied"}));

        await waitFor(() => {
            expect(screen.getByText("Permission Required")).toBeInTheDocument();
            expect(screen.getByText("system.host.write")).toBeInTheDocument();
            expect(screen.getByText("system.fs.scope.etc-hosts")).toBeInTheDocument();
        });

        fireEvent.click(screen.getByRole("button", {name: "Open Capabilities"}));

        await waitFor(() => {
            const requestText = screen.getByTestId("capability-focus-request").textContent || "";
            expect(requestText).toContain("\"pluginId\":\"plugin-1\"");
            expect(requestText).toContain("system.host.write");
            expect(requestText).toContain("system.fs.scope.etc-hosts");
        });
    });

    test("shows friendly process capability remediation for operator-style plugin denials", async () => {
        renderHome();

        const pluginButton = await screen.findByRole("button", {name: "Plugin One"});
        fireEvent.click(pluginButton);

        await waitFor(() => {
            expect(screen.getByTestId("plugin-container")).toHaveTextContent("plugin-1");
        });

        fireEvent.click(screen.getByRole("button", {name: "trigger-process-capability-denied"}));

        await waitFor(() => {
            expect(screen.getByText("Permission Required")).toBeInTheDocument();
            expect(screen.getByText("Allow Scoped Tool Execution")).toBeInTheDocument();
            expect(screen.getByText("Docker CLI Scope")).toBeInTheDocument();
            expect(screen.getByText(/not unrestricted shell access/i)).toBeInTheDocument();
            expect(screen.getByText(/Fix: Grant broad capability "system\.process\.exec" in Manage Plugins -> Capabilities, then add the required narrow scope\./i)).toBeInTheDocument();
            expect(screen.getAllByText("system.process.exec").length).toBeGreaterThan(0);
            expect(screen.getAllByText("system.process.scope.docker-cli").length).toBeGreaterThan(0);
        });

        fireEvent.click(screen.getByRole("button", {name: "More Actions"}));

        await waitFor(() => {
            expect(screen.queryByText("Grant Missing Capabilities")).not.toBeInTheDocument();
            expect(screen.queryByText("Open Plugin Scopes")).not.toBeInTheDocument();
        });

        expect(screen.getByRole("button", {name: "Fix Process Access"})).toBeInTheDocument();
    });

    test("shows capability remediation when missing capabilities arrive via structured details", async () => {
        renderHome();

        const pluginButton = await screen.findByRole("button", {name: "Plugin One"});
        fireEvent.click(pluginButton);

        await waitFor(() => {
            expect(screen.getByTestId("plugin-container")).toHaveTextContent("plugin-1");
        });

        fireEvent.click(screen.getByRole("button", {name: "trigger-structured-capability-denied"}));

        await waitFor(() => {
            expect(screen.getByText("Permission Required")).toBeInTheDocument();
            expect(screen.getByRole("button", {name: "Fix Process Access"})).toBeInTheDocument();
            expect(screen.getAllByText("system.process.exec").length).toBeGreaterThan(0);
            expect(screen.getAllByText("system.process.scope.docker-cli").length).toBeGreaterThan(0);
        });
    });

    test("does not show broad capability list when payload is validation guidance rather than missing-capability error", async () => {
        renderHome();

        const pluginButton = await screen.findByRole("button", {name: "Plugin One"});
        fireEvent.click(pluginButton);

        await waitFor(() => {
            expect(screen.getByTestId("plugin-container")).toHaveTextContent("plugin-1");
        });

        fireEvent.click(screen.getByRole("button", {name: "trigger-validation-not-missing"}));

        await waitFor(() => {
            expect(screen.getByText("Invalid Privileged Request")).toBeInTheDocument();
            expect(screen.queryByText("Missing capabilities:")).not.toBeInTheDocument();
            expect(screen.queryByText("system.host.write")).not.toBeInTheDocument();
            expect(screen.queryByText("system.process.exec")).not.toBeInTheDocument();
        });
    });

    test("keeps one-click grant available only for non-scope capability sets", async () => {
        renderHome();

        const pluginButton = await screen.findByRole("button", {name: "Plugin One"});
        fireEvent.click(pluginButton);

        await waitFor(() => {
            expect(screen.getByTestId("plugin-container")).toHaveTextContent("plugin-1");
        });

        fireEvent.click(screen.getByRole("button", {name: "trigger-broad-capability-denied"}));

        await waitFor(() => {
            expect(screen.getByText("Permission Required")).toBeInTheDocument();
        });

        fireEvent.click(screen.getByRole("button", {name: "More Actions"}));

        await waitFor(() => {
            expect(screen.getByText("Grant Missing Capabilities")).toBeInTheDocument();
        });
    });

    test("passes expanded network capability context into Manage Plugins from network denials", async () => {
        renderHome();

        const pluginButton = await screen.findByRole("button", {name: "Plugin One"});
        fireEvent.click(pluginButton);

        await waitFor(() => {
            expect(screen.getByTestId("plugin-container")).toHaveTextContent("plugin-1");
        });

        fireEvent.click(screen.getByRole("button", {name: "trigger-network-capability-denied"}));

        await waitFor(() => {
            expect(screen.getByText("Permission Required")).toBeInTheDocument();
            expect(screen.getByText("Network access")).toBeInTheDocument();
            expect(screen.getByText("HTTPS requests")).toBeInTheDocument();
            expect(screen.getByText("Secure Public Web Scope")).toBeInTheDocument();
        });

        fireEvent.click(screen.getByRole("button", {name: "Open Capabilities"}));

        await waitFor(() => {
            const requestText = screen.getByTestId("capability-focus-request").textContent || "";
            expect(requestText).toContain("\"pluginId\":\"plugin-1\"");
            expect(requestText).toContain("system.network");
            expect(requestText).toContain("system.network.https");
            expect(requestText).toContain("system.network.scope.public-web-secure");
            expect(requestText).toContain("\"recommendationFamily\":\"network\"");
        });
    });

    test("hides one-click grant when missing set includes filesystem scopes", async () => {
        renderHome();

        const pluginButton = await screen.findByRole("button", {name: "Plugin One"});
        fireEvent.click(pluginButton);

        await waitFor(() => {
            expect(screen.getByTestId("plugin-container")).toHaveTextContent("plugin-1");
        });

        fireEvent.click(screen.getByRole("button", {name: "trigger-capability-denied"}));

        await waitFor(() => {
            expect(screen.getByText("Permission Required")).toBeInTheDocument();
        });

        fireEvent.click(screen.getByRole("button", {name: "More Actions"}));

        await waitFor(() => {
            expect(screen.queryByText("Grant Missing Capabilities")).not.toBeInTheDocument();
        });
    });

    test("shows a dedicated missing-cli dialog with install-oriented remediation", async () => {
        renderHome();

        const pluginButton = await screen.findByRole("button", {name: "Plugin One"});
        fireEvent.click(pluginButton);

        await waitFor(() => {
            expect(screen.getByTestId("plugin-container")).toHaveTextContent("plugin-1");
        });

        fireEvent.click(screen.getByRole("button", {name: "trigger-missing-cli"}));

        await waitFor(() => {
            expect(screen.getByText("Tool Not Installed")).toBeInTheDocument();
            expect(screen.getByText(/host could not find the requested executable/i)).toBeInTheDocument();
            expect(screen.getByText(/Requested executable: "\/usr\/local\/bin\/terraform"/i)).toBeInTheDocument();
            expect(screen.queryByRole("button", {name: "Open Capabilities"})).not.toBeInTheDocument();
            expect(screen.getByText("corr-missing-cli")).toBeInTheDocument();
        });
    });

    test("shows a policy-specific dialog for scope violations", async () => {
        renderHome();

        const pluginButton = await screen.findByRole("button", {name: "Plugin One"});
        fireEvent.click(pluginButton);

        await waitFor(() => {
            expect(screen.getByTestId("plugin-container")).toHaveTextContent("plugin-1");
        });

        fireEvent.click(screen.getByRole("button", {name: "trigger-policy-rejection"}));

        await waitFor(() => {
            expect(screen.getByText("Executable Blocked")).toBeInTheDocument();
            expect(screen.getByText(/executable path does not match an allowed command/i)).toBeInTheDocument();
            expect(screen.queryByRole("button", {name: "Open Capabilities"})).not.toBeInTheDocument();
            expect(screen.queryByRole("button", {name: "Allow This Directory"})).not.toBeInTheDocument();
            expect(screen.queryByRole("button", {name: "Allow This Argument"})).not.toBeInTheDocument();
        });
    });

    test("allows one-click cwd root grant for cwd-outside-roots policy rejection", async () => {
        renderHome();

        const pluginButton = await screen.findByRole("button", {name: "Plugin One"});
        fireEvent.click(pluginButton);

        await waitFor(() => {
            expect(screen.getByTestId("plugin-container")).toHaveTextContent("plugin-1");
        });

        fireEvent.click(screen.getByRole("button", {name: "trigger-policy-cwd-rejection"}));

        await waitFor(() => {
            expect(screen.getByText("Working Directory Blocked")).toBeInTheDocument();
        });

        fireEvent.click(screen.getByRole("button", {name: "Allow This Directory"}));

        await waitFor(() => {
            expect(window.electron.plugin.allowPluginProcessScopeCwdRoot).toHaveBeenCalledWith("plugin-1", "terraform", "/tmp/project");
            expect(screen.queryByText("Working Directory Blocked")).not.toBeInTheDocument();
        });
    });

    test("allows one-click first-argument grant for process scope argument rejection", async () => {
        renderHome();

        const pluginButton = await screen.findByRole("button", {name: "Plugin One"});
        fireEvent.click(pluginButton);

        await waitFor(() => {
            expect(screen.getByTestId("plugin-container")).toHaveTextContent("plugin-1");
        });

        fireEvent.click(screen.getByRole("button", {name: "trigger-policy-argument-rejection"}));

        await waitFor(() => {
            expect(screen.getByText("Blocked By Scope Policy")).toBeInTheDocument();
            expect(screen.getByRole("button", {name: "Allow This Argument"})).toBeInTheDocument();
            expect(screen.getByText(/Blocked argument:/)).toBeInTheDocument();
        });

        fireEvent.click(screen.getByRole("button", {name: "Allow This Argument"}));

        await waitFor(() => {
            expect(window.electron.plugin.allowPluginProcessScopeArgument).toHaveBeenCalledWith("plugin-1", "git", "-C", "git");
            expect(screen.queryByText("Blocked By Scope Policy")).not.toBeInTheDocument();
        });
    });

    test("uses blocked argument path for one-click directory grant when path-restricted option is denied", async () => {
        renderHome();

        const pluginButton = await screen.findByRole("button", {name: "Plugin One"});
        fireEvent.click(pluginButton);

        await waitFor(() => {
            expect(screen.getByTestId("plugin-container")).toHaveTextContent("plugin-1");
        });

        fireEvent.click(screen.getByRole("button", {name: "trigger-policy-argument-path-rejection"}));

        await waitFor(() => {
            expect(screen.getByText("Blocked By Scope Policy")).toBeInTheDocument();
            expect(screen.getByRole("button", {name: "Allow This Directory"})).toBeInTheDocument();
            expect(screen.getByText(/Blocked path value:/)).toBeInTheDocument();
            expect(screen.getByText("/opt/project")).toBeInTheDocument();
        });

        fireEvent.click(screen.getByRole("button", {name: "Allow This Directory"}));

        await waitFor(() => {
            expect(window.electron.plugin.allowPluginProcessScopeCwdRoot).toHaveBeenCalledWith("plugin-1", "git", "/opt/project");
            expect(screen.queryByText("Blocked By Scope Policy")).not.toBeInTheDocument();
        });
    });

    test("shows env-key-specific remediation and allows one-click env key grant", async () => {
        renderHome();

        const pluginButton = await screen.findByRole("button", {name: "Plugin One"});
        fireEvent.click(pluginButton);

        await waitFor(() => {
            expect(screen.getByTestId("plugin-container")).toHaveTextContent("plugin-1");
        });

        fireEvent.click(screen.getByRole("button", {name: "trigger-policy-env-rejection"}));

        await waitFor(() => {
            expect(screen.getByText("Blocked Env Keys")).toBeInTheDocument();
            expect(screen.getByText(/blocked by this scope: AWS_CLIENT_ID/i)).toBeInTheDocument();
            expect(screen.getByRole("button", {name: "Allow This Env Key"})).toBeInTheDocument();
            expect(screen.getByText(/Blocked env key:/)).toBeInTheDocument();
        });

        fireEvent.click(screen.getByRole("button", {name: "Allow This Env Key"}));

        await waitFor(() => {
            expect(window.electron.plugin.allowPluginProcessScopeEnvKey).toHaveBeenCalledWith("plugin-1", "git", "AWS_CLIENT_ID");
            expect(screen.queryByText("Blocked Env Keys")).not.toBeInTheDocument();
        });
    });

    test("surfaces plugin-specific scope setup guidance for unknown host-defined scopes", async () => {
        renderHome();

        const pluginButton = await screen.findByRole("button", {name: "Plugin One"});
        fireEvent.click(pluginButton);

        await waitFor(() => {
            expect(screen.getByTestId("plugin-container")).toHaveTextContent("plugin-1");
        });

        fireEvent.click(screen.getByRole("button", {name: "trigger-scope-not-configured"}));

        await waitFor(() => {
            expect(screen.getByText("Process Scope Not Configured")).toBeInTheDocument();
            expect(screen.getByText("Required Plugin-Specific Process Scope Setup")).toBeInTheDocument();
            expect(screen.getAllByText("internal-runner").length).toBeGreaterThan(0);
            expect(screen.getAllByText("/usr/local/bin/internal-runner").length).toBeGreaterThan(0);
            expect(screen.getByRole("button", {name: "Fix Process Access"})).toBeInTheDocument();
            const missingScopesLine = screen.getByText(/Missing scopes:/);
            expect(missingScopesLine).toHaveTextContent("Missing scopes: internal-runner");
            expect(missingScopesLine).not.toHaveTextContent("internal-runner, internal-runner");
        });

        fireEvent.click(screen.getByRole("button", {name: "Fix Process Access"}));

        await waitFor(() => {
            const requestText = screen.getByTestId("capability-focus-request").textContent || "";
            expect(requestText).toContain("\"pluginId\":\"plugin-1\"");
            expect(requestText).toContain("\"focusSection\":\"pluginScopes\"");
            expect(requestText).toContain("\"scopeIds\":[\"internal-runner\"]");
            expect(requestText).toContain("\"commandPath\":\"/usr/local/bin/internal-runner\"");
        });
    });

    test("shows an approval-specific dialog for confirmation rejection", async () => {
        renderHome();

        const pluginButton = await screen.findByRole("button", {name: "Plugin One"});
        fireEvent.click(pluginButton);

        await waitFor(() => {
            expect(screen.getByTestId("plugin-container")).toHaveTextContent("plugin-1");
        });

        fireEvent.click(screen.getByRole("button", {name: "trigger-confirmation-rejection"}));

        await waitFor(() => {
            expect(screen.getByText("Approval Rejected")).toBeInTheDocument();
            expect(screen.getByText(/confirmation step was declined/i)).toBeInTheDocument();
            expect(screen.queryByRole("button", {name: "Open Capabilities"})).not.toBeInTheDocument();
        });
    });

    test("shows structured workflow troubleshooting details for step failures", async () => {
        renderHome();

        const pluginButton = await screen.findByRole("button", {name: "Plugin One"});
        fireEvent.click(pluginButton);

        await waitFor(() => {
            expect(screen.getByTestId("plugin-container")).toHaveTextContent("plugin-1");
        });

        fireEvent.click(screen.getByRole("button", {name: "trigger-workflow-failure"}));

        await waitFor(() => {
            expect(screen.getByText("Host Execution Failed")).toBeInTheDocument();
            expect(screen.getByText("wf-terraform-1")).toBeInTheDocument();
            expect(screen.getByText(/Terraform preview and apply/)).toBeInTheDocument();
            expect(screen.getByText(/1 completed, 1 failed, 0 skipped, 2 total/i)).toBeInTheDocument();
            expect(screen.getByText(/Apply plan/)).toBeInTheDocument();
            expect(screen.getByText(/corr-workflow:step:2:apply/)).toBeInTheDocument();
            expect(screen.getAllByText(/Exit code:/)).toHaveLength(2);
        });
    });


    test("opens privileged audit trail from a failure dialog", async () => {
        renderHome();

        const pluginButton = await screen.findByRole("button", {name: "Plugin One"});
        fireEvent.click(pluginButton);

        await waitFor(() => {
            expect(screen.getByTestId("plugin-container")).toHaveTextContent("plugin-1");
        });

        fireEvent.click(screen.getByRole("button", {name: "trigger-missing-cli"}));

        await waitFor(() => {
            expect(screen.getByText("Tool Not Installed")).toBeInTheDocument();
        });

        fireEvent.click(screen.getByRole("button", {name: "More Actions"}));
        fireEvent.click(screen.getByText("Open Audit Trail"));

        await waitFor(() => {
            expect(window.electron.plugin.getPrivilegedAudit).toHaveBeenCalledWith("plugin-1", {limit: 40});
            expect(screen.getByText(/Privileged Audit Trail: plugin-1/)).toBeInTheDocument();
        });
    });

    test("opens runtime validation from a failure dialog", async () => {
        renderHome();

        const pluginButton = await screen.findByRole("button", {name: "Plugin One"});
        fireEvent.click(pluginButton);

        await waitFor(() => {
            expect(screen.getByTestId("plugin-container")).toHaveTextContent("plugin-1");
        });

        fireEvent.click(screen.getByRole("button", {name: "trigger-missing-cli"}));

        await waitFor(() => {
            expect(screen.getByText("Tool Not Installed")).toBeInTheDocument();
        });

        fireEvent.click(screen.getByRole("button", {name: "More Actions"}));
        fireEvent.click(screen.getByText("Open Plugin Doctor"));

        await waitFor(() => {
            expect(window.electron.plugin.getPrivilegedAudit).toHaveBeenCalledWith("plugin-1", {limit: 80});
            expect(window.electron.plugin.uiMessage).toHaveBeenCalledWith("plugin-1", expect.objectContaining({
                handler: "__sdk.getDiagnostics",
            }));
            expect(screen.getByText(/Plugin Doctor: plugin-1/)).toBeInTheDocument();
            expect(screen.getByText(/Handshake:/)).toBeInTheDocument();
        });
    });

    test("classifies PROCESS_EXIT_NON_ZERO runtime evidence as execution failure, not capability denial", async () => {
        window.electron.plugin.getPrivilegedAudit.mockResolvedValueOnce({
            success: true,
            pluginId: "plugin-1",
            events: [
                {
                    timestamp: "2026-04-14T09:37:09.927Z",
                    action: "system.process.exec",
                    scope: "git",
                    success: false,
                    correlationId: "corr-git-exit-1",
                    command: "/usr/bin/git",
                    args: ["status"],
                    cwd: "/tmp/missing-repo",
                    error: {
                        code: "PROCESS_EXIT_NON_ZERO",
                        message: 'Process "git" exited with code 1.',
                    },
                },
            ],
        });

        renderHome();

        const pluginButton = await screen.findByRole("button", {name: "Plugin One"});
        fireEvent.click(pluginButton);

        await waitFor(() => {
            expect(screen.getByTestId("plugin-container")).toHaveTextContent("plugin-1");
        });

        fireEvent.click(screen.getByRole("button", {name: "trigger-missing-cli"}));

        await waitFor(() => {
            expect(screen.getByText("Tool Not Installed")).toBeInTheDocument();
        });

        fireEvent.click(screen.getByRole("button", {name: "More Actions"}));
        fireEvent.click(screen.getByText("Open Plugin Doctor"));

        await waitFor(() => {
            expect(screen.getByText(/Plugin Doctor: plugin-1/)).toBeInTheDocument();
            expect(screen.getByText("Process execution failure")).toBeInTheDocument();
            expect(screen.getByText(/not automatically capability-denial issues/i)).toBeInTheDocument();
            expect(screen.getByText("Error codes:")).toBeInTheDocument();
            expect(screen.getAllByText("PROCESS_EXIT_NON_ZERO").length).toBeGreaterThan(0);
        });
    });

    test('opening Doctor acknowledges the viewed failure and only a new failure restores the warning', async () => {
        const first = {id: 'failure-1', timestamp: '2026-10-18T10:00:00Z', correlationId: 'request-1', success: false, action: 'system.process.exec', error: {code: 'CONNECTION_FAILED', message: 'SSH authentication failed.'}};
        const status = {id: 'plugin-1', loaded: true, ready: true, inited: true, diagnosticsSummary: {failureCount: 1, latestFailureId: first.id}};
        window.electron.plugin.getRuntimeStatus.mockResolvedValue({success: true, statuses: [status]});
        window.electron.plugin.getPrivilegedAudit.mockResolvedValue({success: true, events: [first]});
        renderHome();
        const button = await screen.findByRole('button', {name: 'Plugin One'});
        await waitFor(() => expect(button).toHaveAttribute('data-intent', 'warning'));
        fireEvent.click(button);
        fireEvent.click(await screen.findByRole('button', {name: 'trigger-missing-cli'}));
        fireEvent.click(await screen.findByRole('button', {name: 'More Actions'}));
        fireEvent.click(screen.getByText('Open Plugin Doctor'));
        await screen.findByText('SSH authentication failed.');
        await waitFor(() => expect(button).toHaveAttribute('data-intent', 'none'));
        // The count stays at one: a ring buffer can replace the previously reviewed failure.
        window.electron.plugin.getRuntimeStatus.mockResolvedValue({success: true, statuses: [{...status, diagnosticsSummary: {failureCount: 1, latestFailureId: 'failure-2'}}]});
        await waitFor(() => expect(button).toHaveAttribute('data-intent', 'warning'), {timeout: 5000});
    });

});
