import React from "react";
import {act, fireEvent, render, screen, waitFor} from "@testing-library/react";
import {AppToaster} from "../../../src/components/AppToaster.jsx";
import {PluginContainer} from "../../../src/components/PluginContainer.jsx";

jest.mock("../../../src/components/plugin/utils/useBabelWorker", () => ({
    useBabelWorker: () => ({
        transform: jest.fn(async (code) => code),
    }),
}));

jest.mock("../../../src/components/AppToaster.jsx", () => ({
    AppToaster: {
        show: jest.fn(),
        dismiss: jest.fn(),
    },
}));

describe("PluginContainer message hardening", () => {
    let uiMessageHandler;
    let renderHandler;
    let runtimeStatusResponses;

    beforeEach(() => {
        uiMessageHandler = null;
        renderHandler = null;
        runtimeStatusResponses = [
            { success: true, statuses: [{ id: "example-plugin", inited: true }] },
        ];
        window.fetch = jest.fn().mockResolvedValue({
            text: jest.fn().mockResolvedValue(/* language=TEXT */ `
                <!DOCTYPE html>
                <html lang="en">
                    <head>
                        <script defer src="./plugin_host.test.js"></script>
                    </head>
                    <body>
                        <div id="plugin-root"></div>
                    </body>
                </html>
            `),
        });
        window.electron.plugin = {
            render: jest.fn().mockResolvedValue(undefined),
            init: jest.fn().mockResolvedValue(undefined),
            getRuntimeStatus: jest.fn(() => Promise.resolve(runtimeStatusResponses.shift() || runtimeStatusResponses[0] || {
                success: true,
                statuses: [{ id: "example-plugin", inited: true }],
            })),
            uiMessage: jest.fn().mockResolvedValue({ ok: true }),
            on: {
                render: jest.fn((handler) => {
                    renderHandler = handler;
                }),
                uiMessage: jest.fn((handler) => {
                    uiMessageHandler = handler;
                }),
            },
            off: {
                render: jest.fn(),
                uiMessage: jest.fn(),
            },
        };

        window.electron.system.openExternal = jest.fn();
    });

    test("preserves the frame for equivalent permissions and resets for changed permissions", async () => {
        const {container, rerender} = render(<PluginContainer plugin="example-plugin" capabilities={[]} />);
        await waitFor(() => expect(container.querySelector("iframe").srcdoc).toContain("plugin_host.test.js"));
        const iframe = container.querySelector("iframe");
        const hostDocument = iframe.srcdoc;

        for (let i = 0; i < 3; i += 1) {
            rerender(<PluginContainer plugin="example-plugin" capabilities={[]} />);
            await act(async () => {});
        }
        expect(window.fetch).toHaveBeenCalledTimes(1);
        expect(container.querySelector("iframe")).toBe(iframe);
        expect(iframe.srcdoc).toBe(hostDocument);

        rerender(<PluginContainer plugin="example-plugin" capabilities={["system.network", "system.network.https"]} />);
        await waitFor(() => expect(window.fetch).toHaveBeenCalledTimes(2));
        const replacement = container.querySelector("iframe");
        expect(replacement).not.toBe(iframe);
        expect(iframe.isConnected).toBe(false);
        await waitFor(() => expect(replacement.srcdoc).toContain("system.network.https"));
        rerender(<PluginContainer plugin="example-plugin" capabilities={["system.network.https", "system.network", "system.network"]} />);
        await act(async () => {});
        expect(container.querySelector("iframe")).toBe(replacement);
        expect(window.fetch).toHaveBeenCalledTimes(2);
    });

    test("permission changes restart runtime polling and request fresh content", async () => {
        const {rerender} = render(<PluginContainer plugin="example-plugin" capabilities={[]}/>);
        await waitFor(() => expect(window.electron.plugin.render).toHaveBeenCalledTimes(1));
        act(() => renderHandler({id:'example-plugin', content:{render:'<h1>Original</h1>', onLoad:'() => {}'}}));
        await act(async () => {});
        window.electron.plugin.getRuntimeStatus.mockClear();
        window.electron.plugin.render.mockClear();
        rerender(<PluginContainer plugin="example-plugin" capabilities={['ssh.use']}/>);
        await waitFor(() => expect(window.electron.plugin.getRuntimeStatus).toHaveBeenCalled());
        await waitFor(() => expect(window.electron.plugin.render).toHaveBeenCalledWith('example-plugin'));
    });

    test("manual frame recovery requests the unchanged runtime payload again", async () => {
        window.electron.plugin.render.mockImplementation(async () => {
            renderHandler({id:'example-plugin', content:{render:'<h1>Recovered</h1>', onLoad:'() => {}'}});
            return {success:true};
        });
        const {container} = render(<PluginContainer plugin="example-plugin"/>);
        await waitFor(() => expect(window.electron.plugin.render).toHaveBeenCalledTimes(1));
        const oldFrame = container.querySelector('iframe');
        act(() => window.dispatchEvent(new MessageEvent('message', {
            source:oldFrame.contentWindow, data:{type:'PLUGIN_STAGE',stage:'iframe-render-crashed',message:'Stale frame'},
        })));
        fireEvent.click(await screen.findByRole('button', {name:'Reload plugin frame'}));
        await waitFor(() => expect(window.electron.plugin.render).toHaveBeenCalledTimes(2));
        const frame = container.querySelector('iframe');
        await waitFor(() => expect(frame.srcdoc).toContain('plugin_host.test.js'));
        const post = jest.spyOn(frame.contentWindow, 'postMessage');
        fireEvent.load(frame);
        act(() => {
            window.dispatchEvent(new MessageEvent('message', {source:frame.contentWindow,data:{type:'PLUGIN_HELLO'}}));
            window.dispatchEvent(new MessageEvent('message', {source:frame.contentWindow,data:{type:'PLUGIN_LAYOUT_READY',layout:{docElRect:{width:100,height:100},bodyRect:{width:100,height:100},rootRect:{width:100,height:100}}}}));
        });
        await waitFor(() => expect(post).toHaveBeenCalledWith(expect.objectContaining({type:'PLUGIN_RENDER'}), '*'));
        post.mockRestore();
    });

    test("does not start handshake recovery for an empty frame while host HTML is loading", async () => {
        jest.useFakeTimers();
        let finish;
        window.fetch = jest.fn(() => new Promise(resolve => {finish = resolve;}));
        try {
            const {container} = render(<PluginContainer plugin="example-plugin"/>);
            await act(async () => {});
            const iframe = container.querySelector('iframe');
            fireEvent.load(iframe); // Browser's initial about:blank load.
            await act(async () => {jest.advanceTimersByTime(3000);});
            expect(container.querySelector('iframe')).toBe(iframe);
            expect(window.fetch).toHaveBeenCalledTimes(1);
            await act(async () => {finish({text: async () => '<main>Host</main>'});});
            expect(iframe.srcdoc).toContain('<main>Host</main>');
        } finally {jest.useRealTimers();}
    });

    test("a mounted component is not reloaded while its later styles/paint signal is delayed", async () => {
        jest.useFakeTimers();
        try {
            const {container} = render(<PluginContainer plugin="example-plugin"/>);
            await act(async () => {});
            const iframe = container.querySelector('iframe');
            const iframeWindow = {postMessage: jest.fn()};
            Object.defineProperty(iframe, 'contentWindow', {configurable: true, value: iframeWindow});
            fireEvent.load(iframe);
            act(() => {
                window.dispatchEvent(new MessageEvent('message', {source: iframeWindow, data: {type: 'PLUGIN_HELLO'}}));
                window.dispatchEvent(new MessageEvent('message', {source: iframeWindow, data: {type: 'PLUGIN_LAYOUT_READY', layout: {
                    docElRect: {width: 800, height: 600}, bodyRect: {width: 800, height: 600}, rootRect: {width: 800, height: 600},
                }}}));
                renderHandler({id: 'example-plugin', content: {html: '<h1>Mounted</h1>'}});
            });
            act(() => window.dispatchEvent(new MessageEvent('message', {source: iframeWindow,
                data: {type: 'PLUGIN_STAGE', stage: 'iframe-component-mounted'}})));
            await act(async () => {jest.advanceTimersByTime(6000);});
            expect(container.querySelector('iframe')).toBe(iframe);
            expect(screen.queryByText('Plugin UI failed to load')).not.toBeInTheDocument();
            expect(iframeWindow.postMessage.mock.calls.filter(([message]) => message.type === 'PLUGIN_RENDER')).toHaveLength(1);
        } finally {jest.useRealTimers();}
    });

    test("automatic handshake recovery stops after two retries and manual retry starts a new budget", async () => {
        jest.useFakeTimers();
        try {
            const {container} = render(<PluginContainer plugin="example-plugin"/>);
            await act(async () => {});
            for (let attempt = 0; attempt < 3; attempt++) {
                const iframe = container.querySelector('iframe');
                fireEvent.load(iframe);
                await act(async () => {jest.advanceTimersByTime(2300);});
                if (attempt < 2) expect(container.querySelector('iframe')).not.toBe(iframe);
                else expect(container.querySelector('iframe')).toBe(iframe);
            }
            expect(screen.getByText('Plugin UI failed to load')).toBeInTheDocument();
            expect(window.fetch).toHaveBeenCalledTimes(3);
            fireEvent.click(screen.getByRole('button', {name: 'Reload plugin frame'}));
            await act(async () => {});
            expect(screen.queryByText('Plugin UI failed to load')).not.toBeInTheDocument();
            const iframe = container.querySelector('iframe');
            fireEvent.load(iframe);
            await act(async () => {jest.advanceTimersByTime(2300);});
            expect(container.querySelector('iframe')).not.toBe(iframe);
        } finally {jest.useRealTimers();}
    });

    test("accepts external-link requests only from the mounted plugin iframe and only for http(s) URLs", async () => {
        const { container } = render(<PluginContainer plugin="example-plugin" />);
        const iframe = container.querySelector("iframe");
        const iframeWindow = {
            postMessage: jest.fn(),
        };

        Object.defineProperty(iframe, "contentWindow", {
            configurable: true,
            value: iframeWindow,
        });

        await waitFor(() => {
            expect(window.electron.plugin.on.uiMessage).toHaveBeenCalled();
        });

        window.dispatchEvent(new MessageEvent("message", {
            data: { type: "OPEN_EXTERNAL_LINK", url: "https://example.com" },
            source: {},
        }));
        expect(window.electron.system.openExternal).not.toHaveBeenCalled();

        window.dispatchEvent(new MessageEvent("message", {
            data: { type: "OPEN_EXTERNAL_LINK", url: "javascript:alert(1)" },
            source: iframeWindow,
        }));
        expect(window.electron.system.openExternal).not.toHaveBeenCalled();

        window.dispatchEvent(new MessageEvent("message", {
            data: { type: "OPEN_EXTERNAL_LINK", url: "https://example.com/docs" },
            source: iframeWindow,
        }));
        expect(window.electron.system.openExternal).toHaveBeenCalledWith("https://example.com/docs");

        uiMessageHandler?.({ id: "other-plugin", content: { ok: false } });
        expect(iframeWindow.postMessage).not.toHaveBeenCalled();

        uiMessageHandler?.({ id: "example-plugin", content: { ok: true } });
        expect(iframeWindow.postMessage).toHaveBeenCalledWith({ type: "UI_MESSAGE", content: { ok: true } }, "*");
    });

    test("registers the render listener before requesting plugin render", async () => {
        const { container } = render(<PluginContainer plugin="example-plugin" capabilities={["system.network", "system.network.https"]} />);

        await waitFor(() => {
            expect(window.electron.plugin.render).toHaveBeenCalled();
        });

        expect(window.fetch).toHaveBeenCalledWith("static://host/plugin_host.html", {signal: expect.any(AbortSignal),cache:'no-store'});
        expect(container.querySelector("iframe")?.getAttribute("srcdoc")).toContain('src="static://host/plugin_host.test.js"');
        expect(container.querySelector("iframe")?.getAttribute("srcdoc")).toContain('name="fdo-plugin-capabilities"');
        expect(container.querySelector("iframe")?.getAttribute("srcdoc")).toContain('system.network.https');
        expect(container.querySelector("iframe")?.getAttribute("sandbox")).toBe("allow-scripts");
        expect(window.electron.plugin.on.render.mock.invocationCallOrder[0]).toBeLessThan(
            window.electron.plugin.render.mock.invocationCallOrder[0]
        );
        expect(renderHandler).toEqual(expect.any(Function));
    });

    test("opens the host command bar when the plugin iframe sends the shortcut message", async () => {
        const onRequestCommandBar = jest.fn();
        const { container } = render(<PluginContainer plugin="example-plugin" onRequestCommandBar={onRequestCommandBar} />);
        const iframe = container.querySelector("iframe");
        const iframeWindow = {
            postMessage: jest.fn(),
        };

        Object.defineProperty(iframe, "contentWindow", {
            configurable: true,
            value: iframeWindow,
        });

        await waitFor(() => {
            expect(window.electron.plugin.on.uiMessage).toHaveBeenCalled();
        });

        window.dispatchEvent(new MessageEvent("message", {
            data: { type: "PLUGIN_SHORTCUT", shortcut: "command-bar" },
            source: iframeWindow,
        }));

        expect(onRequestCommandBar).toHaveBeenCalled();
    });

    test("waits for plugin init before requesting render", async () => {
        runtimeStatusResponses = [
            { success: true, statuses: [{ id: "example-plugin", ready: true, inited: false }] },
            { success: true, statuses: [{ id: "example-plugin", inited: true }] },
        ];

        render(<PluginContainer plugin="example-plugin" />);

        await waitFor(() => {
            expect(window.electron.plugin.getRuntimeStatus).toHaveBeenCalled();
        });

        expect(window.electron.plugin.render).not.toHaveBeenCalled();

        await waitFor(() => {
            expect(window.electron.plugin.init).toHaveBeenCalledWith("example-plugin");
        });

        await waitFor(() => {
            expect(window.electron.plugin.render).toHaveBeenCalledWith("example-plugin");
        });
    });

    test("blocks plugin boot when handshake compatibility is incompatible", async () => {
        runtimeStatusResponses = [
            {
                success: true,
                statuses: [{
                    id: "example-plugin",
                    ready: true,
                    inited: false,
                    handshakeCompatibility: {
                        status: "incompatible",
                        summary: "Handshake contract is incompatible with the current host.",
                        findings: [{
                            code: "HANDSHAKE_API_INCOMPATIBLE",
                            severity: "error",
                            message: "Plugin API major 2 is incompatible with host API major 1.",
                        }],
                    },
                }],
            },
        ];

        render(<PluginContainer plugin="example-plugin" />);

        expect(await screen.findByText("Plugin UI failed to load")).toBeInTheDocument();
        expect(await screen.findByText(/Plugin API major 2 is incompatible with host API major 1/i)).toBeInTheDocument();
        expect(window.electron.plugin.init).not.toHaveBeenCalled();
        expect(window.electron.plugin.render).not.toHaveBeenCalled();
    });

    test("ignores render payloads from other plugins", async () => {
        render(<PluginContainer plugin="example-plugin" />);

        await waitFor(() => {
            expect(window.electron.plugin.render).toHaveBeenCalledWith("example-plugin");
        });

        renderHandler?.({ id: "other-plugin", content: { render: JSON.stringify("<div>wrong</div>"), onLoad: JSON.stringify("null") } });

        renderHandler?.({ id: "example-plugin", content: { render: JSON.stringify("<div>ok</div>"), onLoad: JSON.stringify("null") } });

        await waitFor(() => {
            expect(renderHandler).toEqual(expect.any(Function));
        });
    });

    test("continues runtime-status polling after transient failures and eventually requests render", async () => {
        runtimeStatusResponses = [
            { success: false, statuses: [] },
            { success: true, statuses: [{ id: "example-plugin", inited: true }] },
        ];

        render(<PluginContainer plugin="example-plugin" />);

        await waitFor(() => {
            expect(window.electron.plugin.getRuntimeStatus.mock.calls.length).toBeGreaterThanOrEqual(2);
            expect(window.electron.plugin.render).toHaveBeenCalledWith("example-plugin");
        });
    });

    test("retries render request when first request is not accepted by runtime", async () => {
        jest.useFakeTimers();
        window.electron.plugin.render = jest.fn()
            .mockResolvedValueOnce({ success: false, error: "Plugin is not ready" })
            .mockResolvedValueOnce({ success: true });

        try {
            render(<PluginContainer plugin="example-plugin" />);

            await waitFor(() => {
                expect(window.electron.plugin.render).toHaveBeenCalledTimes(1);
            });

            await act(async () => {
                jest.advanceTimersByTime(1700);
            });

            await waitFor(() => {
                expect(window.electron.plugin.render.mock.calls.length).toBeGreaterThanOrEqual(2);
            });
        } finally {
            jest.useRealTimers();
        }
    });

    test("replays cached render content when a new iframe document announces readiness", async () => {
        const {container} = render(<PluginContainer plugin="example-plugin" />);
        await waitFor(() => expect(window.electron.plugin.render).toHaveBeenCalledTimes(1));
        const iframe = container.querySelector("iframe");
        const iframeWindow = {postMessage: jest.fn()};
        Object.defineProperty(iframe, "contentWindow", {configurable: true, value: iframeWindow});
        const announceReady = () => {
            window.dispatchEvent(new MessageEvent("message", {
                source: iframeWindow, data: {type: "PLUGIN_HELLO"},
            }));
            window.dispatchEvent(new MessageEvent("message", {
                source: iframeWindow, data: {type: "PLUGIN_LAYOUT_READY", layout: {
                    docElRect: {width: 800, height: 600}, bodyRect: {width: 800, height: 600},
                    rootRect: {width: 800, height: 600},
                }},
            }));
        };
        fireEvent.load(iframe);
        act(() => {
            announceReady();
            renderHandler({id: "example-plugin", content: {html: "<h1>Minimal fixture</h1>"}});
        });
        const renderMessages = () => iframeWindow.postMessage.mock.calls.filter(([message]) => message.type === "PLUGIN_RENDER");
        await waitFor(() => expect(renderMessages()).toHaveLength(1));
        // Browsers keep the WindowProxy when a srcdoc document is replaced.
        fireEvent.load(iframe);
        act(announceReady);
        await waitFor(() => expect(renderMessages()).toHaveLength(2));
        expect(renderMessages()[1]).toEqual(renderMessages()[0]);
        expect(window.electron.plugin.render).toHaveBeenCalledTimes(1);
    });

    test("renders error text with explicit high-contrast colors", async () => {
        render(<PluginContainer plugin="example-plugin" />);

        await waitFor(() => {
            expect(window.electron.plugin.render).toHaveBeenCalledWith("example-plugin");
            expect(renderHandler).toEqual(expect.any(Function));
        });

        act(() => {
            renderHandler?.({ id: "example-plugin", content: null });
        });

        const heading = await screen.findByText("Plugin UI failed to load");
        expect(heading.getAttribute("style")).toContain("color: rgb(31, 41, 51)");
        expect(screen.getByText(/Invalid plugin render payload/i).getAttribute("style"))
            .toContain("color: rgb(57, 75, 89)");
    });

    test("contains rejected render sources in the plugin recovery panel", async () => {
        const {container} = render(<PluginContainer plugin="example-plugin" />);
        await waitFor(() => expect(window.electron.plugin.render).toHaveBeenCalledWith("example-plugin"));
        const iframe = container.querySelector("iframe");
        const iframeWindow = {postMessage: jest.fn()};
        Object.defineProperty(iframe, "contentWindow", {configurable: true, value: iframeWindow});
        fireEvent.load(iframe);
        act(() => {
            window.dispatchEvent(new MessageEvent("message", {
                source: iframeWindow, data: {type: "PLUGIN_HELLO"},
            }));
            window.dispatchEvent(new MessageEvent("message", {
                source: iframeWindow, data: {type: "PLUGIN_LAYOUT_READY", layout: {
                    docElRect: {width: 800, height: 600}, bodyRect: {width: 800, height: 600},
                    rootRect: {width: 800, height: 600},
                }},
            }));
            renderHandler({id: "example-plugin", content: {
                render: JSON.stringify("<div>Tool</div>"), onLoad: JSON.stringify("process.exit(1)"),
            }});
        });
        expect(await screen.findByText("Plugin UI failed to load")).toBeInTheDocument();
        expect(screen.getByText(/blocked Node process access/)).toBeInTheDocument();
        expect(screen.getByRole("button", {name: "Reload plugin frame"})).toBeInTheDocument();
        expect(container.querySelector("iframe")).toBe(iframe);
        expect(iframeWindow.postMessage).not.toHaveBeenCalledWith(expect.objectContaining({type: "PLUGIN_RENDER"}), "*");
    });

    test("backs off repeated status failures and clears one actionable toast on recovery", async () => {
        const request = jest.fn().mockResolvedValue({ok:false, code:"PLUGIN_BACKEND_TIMEOUT"});
        window.electron.plugin.uiMessage = request;
        const {container} = render(<PluginContainer plugin="example-plugin"/>);
        const iframeWindow = {postMessage: jest.fn()};
        Object.defineProperty(container.querySelector("iframe"), "contentWindow", {
            configurable:true, value:iframeWindow,
        });
        await waitFor(() => expect(window.electron.plugin.on.uiMessage).toHaveBeenCalled());
        const poll = id => act(async () => {
            window.dispatchEvent(new MessageEvent("message", {
                data: {type:"UI_MESSAGE_REQUEST", requestId:String(id), message:{handler:"service.status", content:{}}},
                source: iframeWindow,
            }));
        });
        AppToaster.show.mockClear();
        AppToaster.dismiss.mockClear();
        const clock = jest.spyOn(Date, "now").mockReturnValue(100000);
        try {
            await poll(1);
            await poll(2);
            expect(request).toHaveBeenCalledTimes(1);
            clock.mockReturnValue(102001);
            await poll(3);
            expect(request).toHaveBeenCalledTimes(2);
            expect(AppToaster.show).toHaveBeenCalledTimes(1);
            expect(AppToaster.show).toHaveBeenCalledWith(expect.objectContaining({
                action:expect.objectContaining({text:"Reload view"}),
            }), "backend-example-plugin");
            clock.mockReturnValue(106002);
            request.mockResolvedValue({ok:true, code:"READY"});
            await poll(4);
            expect(AppToaster.dismiss).toHaveBeenCalledWith("backend-example-plugin");
            await poll(5);
            expect(request).toHaveBeenCalledTimes(4);
        } finally {
            clock.mockRestore();
        }
    });

    test("does not route non-privileged backend handler failures into capability-denied flow", async () => {
        window.electron.plugin.uiMessage = jest.fn().mockResolvedValue({
            ok: false,
            code: "PLUGIN_BACKEND_HANDLER_FAILED",
            error: "Simulated backend handler failure",
            correlationId: "corr-handler-failed",
        });
        const onCapabilityDenied = jest.fn();
        const {container} = render(
            <PluginContainer plugin="example-plugin" onCapabilityDenied={onCapabilityDenied}/>
        );
        const iframe = container.querySelector("iframe");
        const iframeWindow = {postMessage: jest.fn()};
        Object.defineProperty(iframe, "contentWindow", {
            configurable: true,
            value: iframeWindow,
        });

        await waitFor(() => {
            expect(window.electron.plugin.on.uiMessage).toHaveBeenCalled();
        });

        act(() => {
            window.dispatchEvent(new MessageEvent("message", {
                data: {
                    type: "UI_MESSAGE_REQUEST",
                    requestId: "req-1",
                    message: {handler: "simulateError", content: {}},
                },
                source: iframeWindow,
            }));
        });

        await waitFor(() => {
            expect(window.electron.plugin.uiMessage).toHaveBeenCalledWith("example-plugin", {
                handler: "simulateError",
                content: {},
            });
            expect(onCapabilityDenied).not.toHaveBeenCalled();
            expect(iframeWindow.postMessage).toHaveBeenCalledWith({
                type: "UI_MESSAGE_RESPONSE",
                requestId: "req-1",
                content: expect.objectContaining({
                    ok: false,
                    code: "PLUGIN_BACKEND_HANDLER_FAILED",
                }),
            }, "*");
        });
    });

    test("routes plugin backend empty responses into dialog flow with explicit remediation", async () => {
        window.electron.plugin.uiMessage = jest.fn().mockResolvedValue({
            ok: false,
            code: "PLUGIN_BACKEND_EMPTY_RESPONSE",
            error: 'Plugin backend handler "systemFile.v1.buildMotdDryRunRequest" returned no response.',
            correlationId: "corr-empty-response",
        });
        const onCapabilityDenied = jest.fn();
        const {container} = render(
            <PluginContainer plugin="example-plugin" onCapabilityDenied={onCapabilityDenied}/>
        );
        const iframe = container.querySelector("iframe");
        const iframeWindow = {postMessage: jest.fn()};
        Object.defineProperty(iframe, "contentWindow", {
            configurable: true,
            value: iframeWindow,
        });

        await waitFor(() => {
            expect(window.electron.plugin.on.uiMessage).toHaveBeenCalled();
        });

        act(() => {
            window.dispatchEvent(new MessageEvent("message", {
                data: {
                    type: "UI_MESSAGE_REQUEST",
                    requestId: "req-empty-response",
                    message: {handler: "systemFile.v1.buildMotdDryRunRequest", content: {}},
                },
                source: iframeWindow,
            }));
        });

        await waitFor(() => {
            expect(onCapabilityDenied).toHaveBeenCalledWith(expect.objectContaining({
                pluginId: "example-plugin",
                code: "PLUGIN_BACKEND_EMPTY_RESPONSE",
                correlationId: "corr-empty-response",
            }));
        });
    });

    test("routes capability-denied failures into capability-denied flow", async () => {
        window.electron.plugin.uiMessage = jest.fn().mockResolvedValue({
            ok: false,
            code: "CAPABILITY_DENIED",
            error: 'Missing capability "system.process.exec"',
            correlationId: "corr-cap-denied",
        });
        const onCapabilityDenied = jest.fn();
        const {container} = render(
            <PluginContainer plugin="example-plugin" onCapabilityDenied={onCapabilityDenied}/>
        );
        const iframe = container.querySelector("iframe");
        const iframeWindow = {postMessage: jest.fn()};
        Object.defineProperty(iframe, "contentWindow", {
            configurable: true,
            value: iframeWindow,
        });

        await waitFor(() => {
            expect(window.electron.plugin.on.uiMessage).toHaveBeenCalled();
        });

        act(() => {
            window.dispatchEvent(new MessageEvent("message", {
                data: {
                    type: "UI_MESSAGE_REQUEST",
                    requestId: "req-2",
                    message: {handler: "terraform.previewPlan", content: {}},
                },
                source: iframeWindow,
            }));
        });

        await waitFor(() => {
            expect(onCapabilityDenied).toHaveBeenCalledWith(expect.objectContaining({
                pluginId: "example-plugin",
                code: "CAPABILITY_DENIED",
                correlationId: "corr-cap-denied",
            }));
        });
    });

    test("does not route host privileged-action validation failures into capability dialog flow", async () => {
        window.electron.plugin.uiMessage = jest.fn().mockResolvedValue({
            ok: false,
            code: "VALIDATION_FAILED",
            error: 'Host privileged action "action" must be "system.host.write", "system.fs.mutate", "system.process.exec", "system.workflow.run", "system.clipboard.read", or "system.clipboard.write".',
            correlationId: "corr-validation-failed",
        });
        const onCapabilityDenied = jest.fn();
        const {container} = render(
            <PluginContainer plugin="example-plugin" onCapabilityDenied={onCapabilityDenied}/>
        );
        const iframe = container.querySelector("iframe");
        const iframeWindow = {postMessage: jest.fn()};
        Object.defineProperty(iframe, "contentWindow", {
            configurable: true,
            value: iframeWindow,
        });

        await waitFor(() => {
            expect(window.electron.plugin.on.uiMessage).toHaveBeenCalled();
        });

        act(() => {
            window.dispatchEvent(new MessageEvent("message", {
                data: {
                    type: "UI_MESSAGE_REQUEST",
                    requestId: "req-validation",
                    message: {handler: "system.file.write", content: {}},
                },
                source: iframeWindow,
            }));
        });

        await waitFor(() => {
            expect(onCapabilityDenied).not.toHaveBeenCalled();
            expect(iframeWindow.postMessage).toHaveBeenCalledWith({
                type: "UI_MESSAGE_RESPONSE",
                requestId: "req-validation",
                content: expect.objectContaining({
                    ok: false,
                    code: "VALIDATION_FAILED",
                }),
            }, "*");
        });
    });

    test("does not route privileged handler validation failures when response uses success:false shape", async () => {
        window.electron.plugin.uiMessage = jest.fn().mockResolvedValue({
            success: false,
            code: "VALIDATION_FAILED",
            error: 'Host privileged action "action" must be "system.host.write", "system.fs.mutate", "system.process.exec", "system.workflow.run", "system.clipboard.read", or "system.clipboard.write".',
            correlationId: "corr-validation-success-false",
        });
        const onCapabilityDenied = jest.fn();
        const {container} = render(
            <PluginContainer plugin="example-plugin" onCapabilityDenied={onCapabilityDenied}/>
        );
        const iframe = container.querySelector("iframe");
        const iframeWindow = {postMessage: jest.fn()};
        Object.defineProperty(iframe, "contentWindow", {
            configurable: true,
            value: iframeWindow,
        });

        await waitFor(() => {
            expect(window.electron.plugin.on.uiMessage).toHaveBeenCalled();
        });

        act(() => {
            window.dispatchEvent(new MessageEvent("message", {
                data: {
                    type: "UI_MESSAGE_REQUEST",
                    requestId: "req-validation-success-false",
                    message: {handler: "requestPrivilegedAction", content: {}},
                },
                source: iframeWindow,
            }));
        });

        await waitFor(() => {
            expect(onCapabilityDenied).not.toHaveBeenCalled();
            expect(iframeWindow.postMessage).toHaveBeenCalledWith({
                type: "UI_MESSAGE_RESPONSE",
                requestId: "req-validation-success-false",
                content: expect.objectContaining({
                    success: false,
                    code: "VALIDATION_FAILED",
                }),
            }, "*");
        });
    });

    test("does not route scoped process execution errors into capability-denied flow", async () => {
        window.electron.plugin.uiMessage = jest.fn().mockResolvedValue({
            ok: false,
            code: "PROCESS_EXIT_NON_ZERO",
            error: 'Process "git" exited with code 128.',
            correlationId: "corr-process-exit-non-zero",
            result: {
                command: "/usr/bin/git",
                args: ["status"],
                cwd: "/tmp/not-a-repo",
                exitCode: 128,
            },
        });
        const onCapabilityDenied = jest.fn();
        const {container} = render(
            <PluginContainer plugin="example-plugin" onCapabilityDenied={onCapabilityDenied}/>
        );
        const iframe = container.querySelector("iframe");
        const iframeWindow = {postMessage: jest.fn()};
        Object.defineProperty(iframe, "contentWindow", {
            configurable: true,
            value: iframeWindow,
        });

        await waitFor(() => {
            expect(window.electron.plugin.on.uiMessage).toHaveBeenCalled();
        });

        act(() => {
            window.dispatchEvent(new MessageEvent("message", {
                data: {
                    type: "UI_MESSAGE_REQUEST",
                    requestId: "req-process-exit-non-zero",
                    message: {handler: "requestPrivilegedAction", content: {}},
                },
                source: iframeWindow,
            }));
        });

        await waitFor(() => {
            expect(onCapabilityDenied).not.toHaveBeenCalled();
            expect(iframeWindow.postMessage).toHaveBeenCalledWith({
                type: "UI_MESSAGE_RESPONSE",
                requestId: "req-process-exit-non-zero",
                content: expect.objectContaining({
                    ok: false,
                    code: "PROCESS_EXIT_NON_ZERO",
                }),
            }, "*");
        });
    });

    test("routes privileged handler bridge exceptions into capability dialog flow", async () => {
        window.electron.plugin.uiMessage = jest.fn().mockRejectedValue(
            Object.assign(new Error("IPC bridge rejected privileged request"), {code: "IPC_FAILURE"})
        );
        const onCapabilityDenied = jest.fn();
        const {container} = render(
            <PluginContainer plugin="example-plugin" onCapabilityDenied={onCapabilityDenied}/>
        );
        const iframe = container.querySelector("iframe");
        const iframeWindow = {postMessage: jest.fn()};
        Object.defineProperty(iframe, "contentWindow", {
            configurable: true,
            value: iframeWindow,
        });

        await waitFor(() => {
            expect(window.electron.plugin.on.uiMessage).toHaveBeenCalled();
        });

        act(() => {
            window.dispatchEvent(new MessageEvent("message", {
                data: {
                    type: "UI_MESSAGE_REQUEST",
                    requestId: "req-bridge-reject",
                    message: {handler: "requestPrivilegedAction", content: {}},
                },
                source: iframeWindow,
            }));
        });

        await waitFor(() => {
            expect(onCapabilityDenied).toHaveBeenCalledWith(expect.objectContaining({
                pluginId: "example-plugin",
                code: "IPC_FAILURE",
            }));
        });
    });

    test("surfaces unsupported custom process scopes from the latest privileged audit entry", async () => {
        runtimeStatusResponses = [
            {
                success: true,
                statuses: [{
                    id: "example-plugin",
                    inited: true,
                    lastPrivilegedAudit: {
                        success: false,
                        scope: "internal-runner",
                        command: "/usr/local/bin/internal-runner",
                        args: ["status"],
                        cwd: "/tmp/project",
                        correlationId: "corr-scope-denied",
                        error: {
                            code: "SCOPE_DENIED",
                            message: 'Unknown or unsupported process scope "internal-runner".',
                        },
                    },
                }],
            },
        ];

        const onCapabilityDenied = jest.fn();
        render(<PluginContainer plugin="example-plugin" onCapabilityDenied={onCapabilityDenied}/>);

        await waitFor(() => {
            expect(onCapabilityDenied).toHaveBeenCalledWith(expect.objectContaining({
                pluginId: "example-plugin",
                code: "SCOPE_DENIED",
                correlationId: "corr-scope-denied",
                extraDetails: expect.objectContaining({
                    scope: "internal-runner",
                    command: "/usr/local/bin/internal-runner",
                    cwd: "/tmp/project",
                }),
            }));
        });
    });
});
