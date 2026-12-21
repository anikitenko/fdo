import React from "react";
import {act, fireEvent, render, screen, waitFor, within} from "@testing-library/react";
import BuildOutputTerminalComponent from "../../../src/components/editor/BuildOutputTerminalComponent.js";
import AiCodingActivity from "../../../src/components/editor/AiCodingActivity.jsx";
import virtualFS from "../../../src/components/editor/utils/VirtualFS";

let mockReportAiActivity;
let mockShowTests;

jest.mock("../../../src/components/editor/AiCodingAgentPanel.jsx", () => function MockAiCodingAgentPanel(props) {
    const React = require("react");
    React.useEffect(() => {
        mockReportAiActivity = props.onActivityChange;
        mockShowTests = props.onShowTests;
        props.onActivityChange?.({
            isLoading: true,
            hasResponse: false,
            error: "",
            latestStatus: "Generating the implementation response.",
            stage: "Generating plugin code",
            elapsedMs: 42000,
            stageElapsedMs: 12000,
            verification: {checks: [{id: "types", label: "TypeScript", status: "running"}]},
            entries: [
                {id: 0, message: "Codex started reasoning.", metadata: {phase: "reasoning"}},
                {id: 1, message: "Read /src/render.tsx", metadata: {phase: "file-read", paths: ["/src/render.tsx", "/src/shared.ts"]}},
                {id: 2, message: 'Searched Found "SEARCH|search|REPLACE"', metadata: {phase: "codex-search"}},
                {id: 3, message: "Read /src/shared.ts", metadata: {phase: "file-read", paths: ["/src/shared.ts", "/tests/render.test.ts"]}},
                {id: 4, message: "Loading assigned Codex skill instructions.", metadata: {phase: "skill-load", paths: ["review/SKILL.md"]}},
                {id: 5, message: "Could not read /src/unavailable.ts", metadata: {phase: "file-read", success: false, paths: ["/src/unavailable.ts"]}},
            ],
        });
    }, []);
    return <div>AI Coding Assistant Panel</div>;
});

describe("BuildOutputTerminalComponent", () => {
    test("keeps one action as a row, pairs its result, and groups it when another action starts", () => {
        const readStart = {id: 1, message: "Running readFiles.", metadata: {
            phase: "investigation-action", tool: "readFiles", paths: ["/index.ts"],
        }};
        const readResult = {id: 2, message: "Read 1 workspace file.", metadata: {
            phase: "file-read", paths: ["/index.ts"],
        }};
        const searchStart = {id: 3, message: "Running search.", metadata: {
            phase: "investigation-action", tool: "search", query: "token",
        }};
        const {rerender} = render(<AiCodingActivity entries={[readStart]}/>);
        const timeline = screen.getByRole("list", {name: "Coding activity"});
        expect(screen.queryByTestId("ai-activity-group")).toBeNull();
        expect(timeline.children).toHaveLength(1);
        expect(timeline.children[0]).toHaveTextContent("Reading /index.ts");

        rerender(<AiCodingActivity entries={[readStart, readResult]}/>);
        expect(screen.queryByTestId("ai-activity-group")).toBeNull();
        expect(timeline.children).toHaveLength(1);
        expect(timeline.children[0]).toHaveTextContent("Read /index.ts");

        rerender(<AiCodingActivity entries={[readStart, readResult, searchStart]}/>);
        const group = screen.getByTestId("ai-activity-group");
        expect(group.querySelector("[data-fdo-trigger]")).toHaveTextContent("Read 1 file, 1 search in progress");
        fireEvent.click(group.querySelector("[data-fdo-trigger]"));
        expect(group).toHaveTextContent("/index.ts");
        expect(group).toHaveTextContent("Searching for “token”…");
    });

    test("shows standalone search details and first-answer timing as secondary text", () => {
        const searchStart = {id: 1, message: "Running search.", metadata: {
            phase: "investigation-action", tool: "search", query: "needle",
        }};
        const firstResponse = {id: 2, message: "First answer received.", metadata: {
            phase: "first-content", elapsedMs: 42000,
        }};
        const {rerender} = render(<AiCodingActivity entries={[searchStart]}/>);
        const timeline = screen.getByRole("list", {name: "Coding activity"});
        expect(screen.queryByTestId("ai-activity-group")).toBeNull();
        expect(timeline.children[0]).toHaveTextContent("Searching for “needle”…");

        rerender(<AiCodingActivity entries={[firstResponse]}/>);
        expect(timeline.children[0].querySelector("strong")).toHaveTextContent("Answer");
        expect(timeline.children[0]).toHaveTextContent("First answer received.");
        expect(timeline.querySelector("time")).toHaveTextContent("42 seconds to first answer");
        expect(timeline.querySelector("time")).toHaveAttribute("aria-label", "First response after 42 seconds");
    });

    test("splits a long consecutive action burst into groups of at most six without dropping events", () => {
        const entries = Array.from({length: 51}, (_, index) => {
            const path = `/src/file-${index + 1}.ts`;
            return {id: index + 1, message: `Read ${path}`, metadata: {phase: "file-read", paths: [path]}};
        });
        render(<AiCodingActivity entries={entries}/>);
        const groups = screen.getAllByTestId("ai-activity-group");
        expect(groups).toHaveLength(9);
        groups.forEach(group => fireEvent.click(group.querySelector("[data-fdo-trigger]")));
        const details = groups.flatMap(group => [...group.querySelectorAll("ol > li")]);
        expect(details).toHaveLength(51);
        expect(Math.max(...groups.map(group => group.querySelectorAll("ol > li").length))).toBeLessThanOrEqual(6);
        expect(details.map(detail => detail.querySelector("code")?.textContent))
            .toEqual(entries.map(entry => entry.metadata.paths[0]));
    });

    test("groups consecutive Codex generation waits with latest elapsed time and ordered details", () => {
        const wait = (id, elapsedSeconds) => ({
            id,
            message: `Codex is still working; waiting for answer text within the generation budget (${elapsedSeconds}s elapsed).`,
            metadata: {phase: "generation-wait", elapsedMs: elapsedSeconds * 1000},
        });
        const first = wait(1, 10);
        const second = wait(2, 20);
        const third = wait(3, 30);
        const {rerender} = render(<AiCodingActivity entries={[first]}/>);
        const timeline = screen.getByRole("list", {name: "Coding activity"});

        expect(screen.queryByTestId("ai-activity-group")).toBeNull();
        expect(timeline.children[0]).toHaveTextContent("10s elapsed");

        rerender(<AiCodingActivity entries={[first, second]}/>);
        let group = screen.getByTestId("ai-activity-group");
        expect(group.querySelector("[data-fdo-trigger]")).toHaveTextContent("Waiting for generated answer 2 updates · 20s elapsed");
        fireEvent.click(group.querySelector("[data-fdo-trigger]"));

        rerender(<AiCodingActivity entries={[first, second, third]}/>);
        group = screen.getByTestId("ai-activity-group");
        expect(group).toHaveAttribute("data-expanded", "true");
        expect(group.querySelector("[data-fdo-trigger]")).toHaveTextContent("Waiting for generated answer 3 updates · 30s elapsed");
        expect([...group.querySelectorAll("ol > li")].map(detail => detail.textContent))
            .toEqual([first.message, second.message, third.message]);
    });

    test("groups first-response waits and model reasoning separately with readable elapsed summaries", () => {
        const status = (id, phase, label, elapsedSeconds) => ({
            id,
            message: `${label} (${elapsedSeconds}s elapsed).`,
            metadata: {phase, elapsedMs: elapsedSeconds * 1000},
        });
        const waiting = [10, 20, 30].map((elapsed, index) => status(index + 1,
            "waiting-for-first-content", "Waiting for a response", elapsed));
        const reasoning = [10, 20, 30].map((elapsed, index) => status(index + 4,
            "reasoning", "The model is producing reasoning", elapsed));
        const {rerender} = render(<AiCodingActivity entries={[waiting[0]]} running/>);
        const timeline = screen.getByRole("list", {name: "Coding activity"});

        expect(screen.queryByTestId("ai-activity-group")).toBeNull();
        expect(timeline.children[0]).toHaveTextContent("Waiting for a response (10s elapsed)");

        rerender(<AiCodingActivity entries={waiting.slice(0, 2)} running/>);
        let groups = screen.getAllByTestId("ai-activity-group");
        expect(groups).toHaveLength(1);
        expect(groups[0].querySelector("[data-fdo-trigger]")).toHaveTextContent("Waiting for response 2 updates · 20s elapsed");
        fireEvent.click(groups[0].querySelector("[data-fdo-trigger]"));

        rerender(<AiCodingActivity entries={[...waiting, ...reasoning.slice(0, 2)]} running/>);
        groups = screen.getAllByTestId("ai-activity-group");
        expect(groups).toHaveLength(2);
        expect(groups[0]).toHaveAttribute("data-expanded", "true");
        expect(groups[0].querySelector("[data-fdo-trigger]")).toHaveTextContent("Waiting for response 3 updates · 30s elapsed");
        expect(groups[1].querySelector("[data-fdo-trigger]")).toHaveTextContent("Model reasoning 2 updates · 20s elapsed");

        rerender(<AiCodingActivity entries={[...waiting, ...reasoning]} running/>);
        groups = screen.getAllByTestId("ai-activity-group");
        expect(groups[1].querySelector("[data-fdo-trigger]")).toHaveTextContent("Model reasoning 3 updates · 30s elapsed");
        expect([...groups[1].querySelectorAll("ol > li")].map(detail => detail.textContent))
            .toEqual(reasoning.map(entry => entry.message));
    });

    test("marks only the latest working row, including standalone rows, and stops for terminal states", () => {
        const entry = (id, phase, message, elapsedSeconds) => ({
            id,
            message: `${message} (${elapsedSeconds}s elapsed).`,
            metadata: {phase, elapsedMs: elapsedSeconds * 1000},
        });
        const waiting = [
            entry(1, "waiting-for-first-content", "Waiting for a response", 10),
            entry(2, "waiting-for-first-content", "Waiting for a response", 20),
        ];
        const reasoning = [
            entry(3, "reasoning", "The model is producing reasoning", 10),
            entry(4, "reasoning", "The model is producing reasoning", 20),
        ];
        const {rerender} = render(<AiCodingActivity entries={waiting} running/>);
        let groups = screen.getAllByTestId("ai-activity-group");
        expect(groups[0].parentElement).toHaveAttribute("data-active", "true");

        rerender(<AiCodingActivity entries={[...waiting, ...reasoning]} running/>);
        groups = screen.getAllByTestId("ai-activity-group");
        expect(groups[0].parentElement).not.toHaveAttribute("data-active", "true");
        expect(groups[1].parentElement).toHaveAttribute("data-active", "true");

        rerender(<AiCodingActivity entries={[...waiting, ...reasoning]} running={false}/>);
        groups.forEach(group => expect(group.parentElement).not.toHaveAttribute("data-active", "true"));

        rerender(<AiCodingActivity entries={[...waiting, ...reasoning, {
            id: 5, message: "Processing the response.", metadata: {phase: "generation"},
        }]} running/>);
        const timeline = screen.getByRole("list", {name: "Coding activity"});
        expect(timeline.querySelectorAll('[data-active="true"]')).toHaveLength(1);
        expect(timeline.lastElementChild).toHaveAttribute("data-active", "true");
        expect(timeline.lastElementChild).toHaveTextContent("Working: Generating Processing the response.");
        expect(timeline.lastElementChild.querySelector('[aria-label="Working"]')).toBeNull();
        expect(timeline).toHaveAttribute("aria-live", "off");

        rerender(<AiCodingActivity entries={[...waiting, {
            id: 6, message: "Could not read the file.", metadata: {phase: "file-read", success: false},
        }]} running/>);
        expect(timeline.querySelector('[data-active="true"]')).toBeNull();

        rerender(<AiCodingActivity entries={waiting} running highlightActive={false}/>);
        expect(timeline.querySelector('[data-active="true"]')).toBeNull();

        rerender(<AiCodingActivity entries={waiting} running highlightActive={false} awaitingUser/>);
        expect(timeline.lastElementChild).toHaveAttribute("data-state", "attention");
        expect(timeline.lastElementChild).toHaveTextContent("Action required");

        rerender(<AiCodingActivity entries={[...waiting, {
            id: 7, message: "First answer received.", metadata: {phase: "first-content"},
        }]} running/>);
        expect(timeline.querySelector('[data-active="true"]')).toBeNull();

        rerender(<AiCodingActivity entries={[{
            id: 10, message: "Request cancelled.", metadata: {phase: "generation", state: "cancelled"},
        }]} running/>);
        expect(timeline.lastElementChild).toHaveAttribute("data-state", "cancelled");
        expect(timeline.querySelector('[data-active="true"]')).toBeNull();

        rerender(<AiCodingActivity entries={[{
            id: 11, message: "Queued for execution.", metadata: {phase: "generation", state: "pending"},
        }]} running/>);
        expect(timeline.lastElementChild).toHaveAttribute("data-state", "pending");
        expect(timeline.querySelector('[data-active="true"]')).toBeNull();

        rerender(<AiCodingActivity entries={[{
            id: 12, message: "Analyzing request context.", metadata: {phase: "retrieval"},
        }]} running/>);
        expect(timeline.lastElementChild).toHaveAttribute("data-state", "active");
        rerender(<AiCodingActivity entries={[{
            id: 12, message: "Analyzing request context.", metadata: {phase: "retrieval"},
        }]} requestStopped/>);
        expect(timeline.lastElementChild).toHaveAttribute("data-state", "cancelled");
        expect(timeline.lastElementChild).toHaveTextContent("Cancelled");

        const operation = {id: 8, message: "Running tests.", metadata: {
            operation: {id: "test", state: "running", label: "Tests"},
        }};
        rerender(<AiCodingActivity entries={[operation]} running/>);
        expect(timeline.lastElementChild).toHaveAttribute("data-active", "true");
        rerender(<AiCodingActivity entries={[{...operation, metadata: {
            operation: {...operation.metadata.operation, state: "completed"},
        }}]} running/>);
        expect(timeline.querySelector('[data-active="true"]')).toBeNull();

        rerender(<AiCodingActivity entries={[{
            id: 9, message: "Review and approve the guide.", metadata: {phase: "guide-review"},
        }]} running/>);
        expect(timeline.lastElementChild).toHaveAttribute("data-state", "attention");
        expect(timeline.querySelector('[data-active="true"]')).toBeNull();
        rerender(<AiCodingActivity entries={[{
            id: 9, message: "Review and approve the guide.", metadata: {phase: "guide-review"},
        }, {id: 10, message: "Generating files.", metadata: {phase: "generation"}}]} running/>);
        expect(timeline.firstElementChild).toHaveAttribute("data-state", "completed");
        expect(timeline.lastElementChild).toHaveAttribute("data-state", "active");
    });

    test("does not repeat the activity type in a description", () => {
        render(<AiCodingActivity entries={[{
            id: 1, message: "Generating the implementation response.", metadata: {phase: "generation"},
        }]} running/>);
        expect(screen.getByRole("list", {name: "Coding activity"}))
            .toHaveTextContent("Generating the implementation response.");
        expect(screen.getByRole("list", {name: "Coding activity"}))
            .not.toHaveTextContent("Generating Generating");
    });

    test("splits generation-wait bursts at six and does not group across other activity", () => {
        const wait = (id, elapsedSeconds) => ({
            id,
            message: `Codex is still working; waiting for answer text within the generation budget (${elapsedSeconds}s elapsed).`,
            metadata: {phase: "generation-wait", elapsedMs: elapsedSeconds * 1000},
        });
        const waits = Array.from({length: 7}, (_, index) => wait(index + 1, (index + 1) * 10));
        const {rerender} = render(<AiCodingActivity entries={waits}/>);
        const groups = screen.getAllByTestId("ai-activity-group");
        expect(groups).toHaveLength(1);
        expect(groups[0].querySelectorAll("ol > li")).toHaveLength(6);
        const timeline = screen.getByRole("list", {name: "Coding activity"});
        expect(timeline.children).toHaveLength(2);
        expect(timeline.children[1]).toHaveTextContent("70s elapsed");

        rerender(<AiCodingActivity entries={[waits[0], {
            id: 8,
            message: "Codex started its turn.",
            metadata: {phase: "generation"},
        }, waits[1]]}/>);
        expect(screen.queryByTestId("ai-activity-group")).toBeNull();
        expect(timeline.children).toHaveLength(3);
    });

    test("preserves manual activity scroll when an existing entry updates and follows again on request", () => {
        const first = {id: 1, message: "Reading /index.ts", metadata: {phase: "file-read"}};
        const second = {id: 2, message: "Working", metadata: {phase: "generation"}};
        const {rerender} = render(<AiCodingActivity entries={[first, second]} running/>);
        const list = screen.getByRole("list", {name: "Coding activity"});
        Object.defineProperties(list, {
            clientHeight: {configurable: true, value: 100},
            scrollHeight: {configurable: true, value: 500},
        });
        list.scrollTop = 100;
        fireEvent.scroll(list);
        expect(screen.getByRole("button", {name: "Jump to latest"})).toBeVisible();
        rerender(<AiCodingActivity entries={[{...first}, second, {id: 3, message: "Still working", metadata: {phase: "generation"}}]} running/>);
        expect(list.scrollTop).toBe(100);
        fireEvent.click(screen.getByRole("button", {name: "Jump to latest"}));
        expect(list.scrollTop).toBe(500);
        expect(screen.queryByRole("button", {name: "Jump to latest"})).toBeNull();
    });

    test('Live UI selection opens only its workspace assistant and cleans up the subscription', () => {
        let receive;
        const unsubscribe = jest.fn();
        const original = virtualFS.notifications.subscribe;
        const spy = jest.spyOn(virtualFS.notifications, 'subscribe').mockImplementation(function(name, callback) {
            if (name === 'liveUiAiSelection') {receive = callback; return unsubscribe;}
            return original.call(this, name, callback);
        });
        const select = jest.fn();
        const {unmount} = render(<BuildOutputTerminalComponent selectedTabId="output" setSelectedTabId={select} codeEditor={null}/>);
        try {
            act(() => receive({workspaceId: 'foreign-workspace'}));
            expect(select).not.toHaveBeenCalled();
            act(() => receive({workspaceId: virtualFS.sandboxName}));
            expect(select).toHaveBeenCalledWith('ai-agent');
        } finally {unmount(); spy.mockRestore();}
        expect(unsubscribe).toHaveBeenCalledTimes(1);
    });
    test('tray activation selects the agent tab, opens progress, and unsubscribes on unmount', async () => {
        const previous = window.electron.aiCodingAgent;
        let open;
        const unsubscribe = jest.fn();
        window.electron.aiCodingAgent = {onOpenActivity: callback => { open = callback; return unsubscribe; }};
        const setSelectedTabId = jest.fn();
        const {unmount} = render(<BuildOutputTerminalComponent selectedTabId="output" setSelectedTabId={setSelectedTabId} codeEditor={null}/>);
        try {
            act(() => open());
            expect(setSelectedTabId).toHaveBeenCalledWith('ai-agent');
            expect(await screen.findByRole('dialog', {name: 'AI Coding Assistant status'})).toHaveTextContent('Generating plugin code');
            fireEvent.click(screen.getByTestId('ai-agent-status-trigger'));
            await waitFor(() => expect(screen.queryByRole('dialog', {name: 'AI Coding Assistant status'})).not.toBeInTheDocument());
            act(() => open());
            expect(await screen.findByRole('dialog', {name: 'AI Coding Assistant status'})).toBeVisible();
        } finally {
            unmount();
            window.electron.aiCodingAgent = previous;
        }
        expect(unsubscribe).toHaveBeenCalledTimes(1);
    });
    beforeEach(() => {
        virtualFS.notifications.reset();
        virtualFS.build.history = [
            {
                kind: "build",
                error: true,
                message: "Build failed: syntax error",
                ts: Date.UTC(2024, 2, 9, 16, 0, 0),
            },
            {
                kind: "test",
                error: true,
                message: "Assertion failed in /index.test.ts",
                ts: Date.UTC(2024, 2, 9, 16, 1, 0),
            },
        ];
        virtualFS.build.message = {kind: "build", error: false, message: "", ts: 0};
        virtualFS.build.inProgress = false;
        virtualFS.tabs.listMarkers = jest.fn(() => []);
    });

    test("renders separate Build and Tests tabs with timestamped entries", async () => {
        const setSelectedTabId = jest.fn();
        const {rerender} = render(
            <BuildOutputTerminalComponent
                selectedTabId="output"
                setSelectedTabId={setSelectedTabId}
                codeEditor={null}
            />
        );

        expect(screen.getByRole("tab", {name: /Build/i})).toBeTruthy();
        expect(screen.getByRole("tab", {name: "Test", exact: true})).toBeTruthy();
        expect(screen.getByTestId("ai-agent-working-dots")).toBeVisible();
        expect(screen.getByRole("tab", {name: /AI Coding Assistant/}).querySelectorAll(".fdo-ai-mark")).toHaveLength(0);
        expect(screen.getByTestId("ai-agent-status-trigger").querySelector(".fdo-ai-mark")).toBeNull();
        expect(screen.getByTestId("ai-agent-status-trigger")).toHaveTextContent("42s");
        expect(screen.queryByTestId("ai-agent-tab-activity")).toBeNull();
        expect(screen.getByText(/Build failed: syntax error/i)).toBeTruthy();
        expect(screen.getByText(/\d{2}:\d{2}:\d{2}/)).toBeTruthy();
        expect(screen.getByRole("button", {name: "Show AI Coding Assistant status"}).tagName).toBe("BUTTON");
        expect(screen.getByRole("button", {name: "Show AI Coding Assistant status"})).toHaveAttribute("aria-expanded", "true");
        expect(screen.getByTestId("ai-agent-status-popover")).toHaveTextContent("Generating plugin code");
        const timeline = screen.getByRole("list", {name: "Coding activity"});
        expect(timeline.children[0]).toHaveTextContent("Thinking Codex started reasoning.");
        const group = screen.getByTestId("ai-activity-group");
        expect(group.querySelector("[data-fdo-trigger]")).toHaveTextContent("Read 3 files, ran 1 search");
        expect(group).toHaveAttribute("data-expanded", "false");
        fireEvent.click(group.querySelector("[data-fdo-trigger]"));
        expect([...group.querySelectorAll("code")].map(node => node.textContent)).toEqual([
            "/src/render.tsx", "/src/shared.ts", "/src/shared.ts", "/tests/render.test.ts",
        ]);
        expect(timeline.children[2]).toHaveTextContent("review/SKILL.md");
        expect(timeline.children[3]).toHaveTextContent("Failed Could not read /src/unavailable.ts");
        expect(screen.getByTestId("ai-agent-status-popover")).toHaveTextContent("TypeScriptRunning");
        expect(screen.getByTestId("ai-agent-status-popover")).not.toHaveTextContent("Verification confidence");
        expect(screen.getByTestId("ai-agent-status-popover")).toHaveTextContent("12s elapsed");
        expect(screen.getByTestId("ai-agent-status-popover")).not.toHaveTextContent("Overall:");
        expect(setSelectedTabId).not.toHaveBeenCalled();
        fireEvent.mouseDown(document.body);
        await waitFor(() => expect(screen.queryByTestId("ai-agent-status-popover")).toBeNull());
        fireEvent.click(screen.getByRole("tab", {name: /AI Coding Assistant/i}));
        expect(setSelectedTabId.mock.calls.some(([tabId]) => tabId === "ai-agent")).toBe(true);

        rerender(
            <BuildOutputTerminalComponent
                selectedTabId="tests"
                setSelectedTabId={setSelectedTabId}
                codeEditor={null}
            />
        );

        expect(screen.getByText(/Assertion failed in \/index\.test\.ts/i)).toBeTruthy();
        expect(screen.getAllByText(/\d{2}:\d{2}:\d{2}/).length).toBeGreaterThan(0);
    });

    test("animates only the tab for the active build or test operation", () => {
        virtualFS.build.inProgress = true;
        virtualFS.build.message = {kind: "test", error: false, message: "Running plugin tests", ts: Date.now()};
        const {unmount} = render(
            <BuildOutputTerminalComponent selectedTabId="tests" setSelectedTabId={jest.fn()} codeEditor={null}/>
        );
        expect(screen.getByTestId("test-working-dots")).toBeTruthy();
        expect(screen.queryByTestId("build-working-dots")).toBeNull();

        virtualFS.build.message = {kind: "build", error: false, message: "Building plugin", ts: Date.now()};
        unmount();
        render(<BuildOutputTerminalComponent selectedTabId="output" setSelectedTabId={jest.fn()} codeEditor={null}/>);
        expect(screen.getByTestId("build-working-dots")).toBeTruthy();
        expect(screen.queryByTestId("test-working-dots")).toBeNull();
    });

    test.each([['build', 'Build'], ['test', 'Test']])("opens %s progress without changing tabs and dismisses on Escape", async (kind, label) => {
        virtualFS.build.inProgress = true;
        virtualFS.build.message = {kind, error: false, message: `${label} is running`, ts: Date.now()};
        const setSelectedTabId = jest.fn();
        render(<BuildOutputTerminalComponent selectedTabId="ai-agent" setSelectedTabId={setSelectedTabId} codeEditor={null}/>);
        const button = screen.getByRole("button", {name: `Show ${label} status`});
        expect(button).toHaveAttribute("type", "button");
        expect(button).toHaveAttribute("aria-expanded", "false");
        fireEvent.click(button);
        expect(screen.getByRole("dialog", {name: `${label} status`})).toHaveTextContent(`${label} is running`);
        expect(screen.getByRole("dialog", {name: `${label} status`})).toHaveTextContent("0 seconds elapsed");
        expect(setSelectedTabId).not.toHaveBeenCalled();
        fireEvent.keyDown(screen.getByRole("dialog", {name: `${label} status`}), {key: "Escape", keyCode: 27});
        await waitFor(() => expect(screen.queryByRole("dialog", {name: `${label} status`})).toBeNull());
        expect(button).toHaveAttribute("aria-expanded", "false");
    });

    test.each([["Enter", 13], [" ", 32]])("keeps %s activation on the status button instead of selecting its tab", (key, charCode) => {
        const setSelectedTabId = jest.fn();
        render(<BuildOutputTerminalComponent selectedTabId="output" setSelectedTabId={setSelectedTabId} codeEditor={null}/>);
        const button = screen.getByRole("button", {name: "Show AI Coding Assistant status"});
        fireEvent.click(button);
        button.focus();
        fireEvent.keyDown(button, {key, keyCode: charCode});
        expect(fireEvent.keyPress(button, {key, charCode})).toBe(true);
        fireEvent.keyUp(button, {key, keyCode: charCode});
        // jsdom does not synthesize the native keyboard click.
        fireEvent.click(button, {detail: 0});
        expect(button).toHaveAttribute("aria-expanded", "true");
        expect(screen.getByRole("dialog", {name: "AI Coding Assistant status"})).toHaveTextContent("12s elapsed");
        expect(setSelectedTabId).not.toHaveBeenCalled();
    });
});


test("keeps the status popover mounted through phase changes and completion until dismissed", async () => {
    render(<BuildOutputTerminalComponent selectedTabId="ai-agent" setSelectedTabId={jest.fn()} codeEditor={null}/>);
    const dialog = screen.getByRole("dialog", {name: "AI Coding Assistant status"});
    for (const [stage, elapsedMs, isLoading] of [
        ["Generating file 2", 51000, true], ["Retrying the provider", 58000, true],
        ["Validating changes", 65000, true], ["Request finished", 65000, false],
    ]) {
        act(() => mockReportAiActivity({stage, elapsedMs, stageElapsedMs: isLoading ? 0 : 7000, isLoading, latestStatus: stage}));
        expect(screen.getByRole("dialog", {name: "AI Coding Assistant status"})).toBe(dialog);
        expect(dialog).toHaveTextContent(stage);
        expect(screen.getByTestId("ai-agent-status-trigger")).toHaveAttribute("aria-expanded", "true");
    }
    expect(dialog).toHaveTextContent("7s elapsed");
    expect(screen.getByTestId("ai-agent-status-trigger")).toHaveTextContent("1m 5s");
    expect(screen.queryByTestId("ai-agent-working-dots")).toBeNull();
    fireEvent.mouseDown(document.body);
    await waitFor(() => expect(screen.queryByRole("dialog", {name: "AI Coding Assistant status"})).toBeNull());
    act(() => mockReportAiActivity({isLoading: true, elapsedMs: 0, stage: "Starting a new request"}));
    expect(screen.getByTestId("ai-agent-status-trigger")).toHaveTextContent("0s");
    expect(screen.getByTestId("ai-agent-status-trigger")).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(screen.getByRole("button", {name: "Close AI Coding Assistant status"}));
    act(() => mockReportAiActivity({isLoading: true, elapsedMs: 1000, stage: "Still working"}));
    expect(screen.getByTestId("ai-agent-status-trigger")).toHaveAttribute("aria-expanded", "false");
});

test('a proposal releases the docked toolbar for review and keeps the log available', () => {
    render(<BuildOutputTerminalComponent selectedTabId="ai-agent" setSelectedTabId={jest.fn()}/>);
    act(() => mockReportAiActivity({isLoading: true, stage: 'Planning'}));
    act(() => mockReportAiActivity({isLoading: false, needsReview: true, entries: [{message: 'Ready'}]}));
    expect(screen.getByTestId('ai-agent-status-trigger')).toHaveAttribute('aria-expanded', 'false');
});

test('a saved workspace review releases the docked toolbar and keeps the log available', () => {
    render(<BuildOutputTerminalComponent selectedTabId="ai-agent" setSelectedTabId={jest.fn()}/>);
    act(() => mockReportAiActivity({isLoading: true, stage: 'Analyzing evidence and choosing the next useful check.'}));
    act(() => mockReportAiActivity({isLoading: false, hasReviewRecovery: true, entries: [{message: 'Analyzing evidence and choosing the next useful check.'}]}));
    expect(screen.getByTestId('ai-agent-status-trigger')).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(screen.getByTestId('ai-agent-status-trigger'));
    expect(screen.getByTestId('ai-agent-status-popover')).toHaveTextContent('Analyzing evidence and choosing the next useful check.');
});

test('candidate testing selects the Tests tab', () => {
    const select = jest.fn();
    render(<BuildOutputTerminalComponent selectedTabId="ai-agent" setSelectedTabId={select}/>);
    act(() => mockShowTests());
    expect(select).toHaveBeenCalledWith('tests');
});
test('the active tab highlight excludes the timer and stays stable when completed progress closes', () => {
    const select = jest.fn();
    const {container} = render(<BuildOutputTerminalComponent selectedTabId="ai-agent" setSelectedTabId={select}/>);
    const tab = container.querySelector('[role="tab"][data-tab-id="ai-agent"]');
    Object.defineProperty(tab, 'clientWidth', {get: () => tab.querySelector('button') ? 240 : 160});
    act(() => mockReportAiActivity({isLoading: false, stage: 'Finished', elapsedMs: 42000}));
    const indicator = container.querySelector('.bp6-tab-indicator-wrapper');
    expect(screen.getByTestId('ai-agent-status-trigger')).toBeInTheDocument();
    expect(indicator.style.width).toBe('160px');
    fireEvent.click(screen.getByRole('button', {name: 'Close AI Coding Assistant status'}));
    expect(screen.queryByTestId('ai-agent-status-trigger')).toBeNull();
    expect(indicator.style.width).toBe('160px');
    expect(tab).toHaveAttribute('aria-selected', 'true');
    expect(select).not.toHaveBeenCalled();
});

test('guide approval closes open progress and prevents tray requests from reopening it', async () => {
    const previous = window.electron.aiCodingAgent;
    let open;
    window.electron.aiCodingAgent = {onOpenActivity: callback => { open = callback; return () => {}; }};
    const {unmount} = render(<BuildOutputTerminalComponent selectedTabId="ai-agent" setSelectedTabId={jest.fn()} codeEditor={null}/>);
    try {
        act(() => open());
        expect(await screen.findByRole('dialog', {name: 'AI Coding Assistant status'})).toBeVisible();
        act(() => mockReportAiActivity({isLoading: true, guideReviewPending: true, stage: 'Waiting for plugin guide approval'}));
        await waitFor(() => expect(screen.queryByRole('dialog', {name: 'AI Coding Assistant status'})).toBeNull());
        expect(screen.getByTestId('ai-agent-status-trigger')).toBeDisabled();
        act(() => open());
        expect(screen.queryByRole('dialog', {name: 'AI Coding Assistant status'})).toBeNull();
        act(() => mockReportAiActivity({isLoading: true, guideReviewPending: false, stage: 'Generating files'}));
        expect(screen.getByTestId('ai-agent-status-trigger')).toBeEnabled();
        expect(screen.queryByRole('dialog', {name: 'AI Coding Assistant status'})).toBeNull();
        fireEvent.click(screen.getByTestId('ai-agent-status-trigger'));
        expect(await screen.findByRole('dialog', {name: 'AI Coding Assistant status'})).toBeVisible();
        fireEvent.click(screen.getByRole('button', {name: 'Close AI Coding Assistant status'}));
        await waitFor(() => expect(screen.queryByRole('dialog', {name: 'AI Coding Assistant status'})).toBeNull());
    } finally {
        unmount();
        window.electron.aiCodingAgent = previous;
    }
});

test('test output follows the latest appended result without waiting for smooth scroll animation', async () => {
    render(<BuildOutputTerminalComponent selectedTabId="tests" setSelectedTabId={jest.fn()} codeEditor={null}/>);
    const output=screen.getByRole('region',{name:'Plugin test output'});
    Object.defineProperty(output,'scrollHeight',{configurable:true,value:1000});
    act(()=>virtualFS.build.addMessage('First result',false,'test'));
    await waitFor(()=>expect(output.scrollTop).toBe(1000));
    output.scrollTop=100;
    Object.defineProperty(output,'scrollHeight',{configurable:true,value:1800});
    act(()=>virtualFS.build.addMessage('Latest result',false,'test'));
    await waitFor(()=>expect(output.scrollTop).toBe(1800));
    expect(output).toHaveTextContent('Latest result');
});

test('Live activity supports Escape from the timer and updates its accessible time without replacing the trigger', () => {
    const select = jest.fn();
    render(<BuildOutputTerminalComponent selectedTabId="output" setSelectedTabId={select}/>);
    const trigger = screen.getByTestId('ai-agent-status-trigger');
    trigger.focus();
    expect(trigger).toHaveAccessibleDescription('Total elapsed time: 42 seconds');
    act(() => mockReportAiActivity({isLoading: true, elapsedMs: 63000, stage: 'Checking the candidate'}));
    expect(screen.getByTestId('ai-agent-status-trigger')).toBe(trigger);
    expect(trigger).toHaveAccessibleDescription('Total elapsed time: 1 minute 3 seconds');
    expect(trigger).toHaveFocus();
    fireEvent.keyDown(trigger, {key: 'Escape', keyCode: 27});
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(select).not.toHaveBeenCalled();
});

test('keyboard activation focuses the named activity close button and Escape returns to the timer', async () => {
    const select = jest.fn();
    render(<BuildOutputTerminalComponent selectedTabId="output" setSelectedTabId={select}/>);
    const timer = screen.getByTestId('ai-agent-status-trigger');
    expect(timer.closest('[role="tablist"]')).toBeNull();
    const close = () => screen.getByRole('button', {name: 'Close AI Coding Assistant status'});
    expect(close()).not.toHaveFocus();
    timer.focus();
    fireEvent.keyDown(timer, {key: 'Escape'});
    await waitFor(() => expect(screen.queryByTestId('ai-agent-status-popover')).toBeNull());
    fireEvent.click(timer, {detail: 1});
    await waitFor(() => expect(close()).toBeVisible());
    expect(timer).toHaveFocus();
    fireEvent.keyDown(timer, {key: 'Escape'});
    await waitFor(() => expect(screen.queryByTestId('ai-agent-status-popover')).toBeNull());
    fireEvent.click(timer, {detail: 0});
    await waitFor(() => expect(close()).toHaveFocus());
    fireEvent.keyDown(close(), {key: 'Escape'});
    expect(timer).toHaveFocus();
    expect(timer).toHaveAttribute('aria-expanded', 'false');
    expect(select).not.toHaveBeenCalled();
});

test('the editor timer follows the live task independently of an approval in another session', () => {
    render(<BuildOutputTerminalComponent selectedTabId="ai-agent" setSelectedTabId={jest.fn()}/>);
    const first = mockReportAiActivity;
    const trigger = () => screen.getByTestId('ai-agent-status-trigger');
    act(() => first({taskTitle: 'Check SDK', runId: 'A', isLoading: true, elapsedMs: 42000, guideReviewPending: true}));
    expect(trigger()).toBeDisabled();
    const rail = within(screen.getByLabelText('Assistant tasks'));
    fireEvent.click(rail.getByRole('button', {name: 'New task'}));
    const second = mockReportAiActivity;
    act(() => second({taskTitle: 'Read report', runId: 'B', isLoading: true, elapsedMs: 7000}));
    expect(trigger()).toBeEnabled();
    expect(trigger()).toHaveTextContent('7s');
    expect(screen.getByTestId('ai-agent-status-popover')).toHaveTextContent('Read report');
    act(() => second({taskTitle: 'Read report', runId: 'B', hasResponse: true, entries: [{message: 'Done'}]}));
    expect(trigger()).toBeDisabled();
    act(() => first({taskTitle: 'Check SDK', runId: 'A', hasResponse: true, entries: [{message: 'Approved'}]}));
    expect(trigger()).toHaveTextContent('7s');
    fireEvent.click(rail.getByRole('button', {name: /Check SDK/}));
    expect(trigger()).toHaveTextContent('42s');
    fireEvent.click(rail.getByRole('button', {name: /Read report/}));
    expect(trigger()).toHaveTextContent('7s');
});
