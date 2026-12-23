import React from "react";
import {fireEvent, render, screen, waitFor} from "@testing-library/react";
import AIAssistantsPanel from "../../src/components/settings/panels/AIAssistantsPanel";

jest.mock("../../src/components/AppToaster", () => ({AppToaster: {show: jest.fn()}}));

test.each(["codex-cli", "gemini-cli"])("%s waits for a fresh check and recovers from a stale installation", async provider => {
    const assistant = {id: "test", name: "Local", purpose: "coding", provider, executablePath: "/old/cli",
        codexAuth: {status: "authorized", checkedAt: "2026-04-17T20:32:33.000Z"}};
    let finish;
    const ai = {
        getAssistants: async () => [assistant],
        getCodexAuthStatus: jest.fn(() => new Promise(resolve => {finish = resolve;})),
        chooseCodexExecutable: async () => {
            assistant.executablePath = "/new/cli";
            assistant.codexAuth = {status: "authorized", checkedAt: new Date().toISOString()};
            return assistant.codexAuth;
        },
    };
    window.electron = {settings: {ai}};
    render(<AIAssistantsPanel/>);
    const manage = await screen.findByText("Manage Auth");
    expect(manage.closest("button").disabled).toBe(true);
    expect(await screen.findByRole("progressbar")).toBeTruthy();
    expect(screen.queryByText("Sign out")).toBeNull();
    expect(screen.queryByText("Set as default")).toBeNull();
    finish({status: "error", message: "CLI not found"});
    await screen.findByText("CLI not found");
    fireEvent.click(manage);
    expect(screen.getByText("Check auth").disabled).toBe(true);
    finish({status: "error", message: "CLI not found"});
    await waitFor(() => expect(screen.getByText("Choose CLI…").disabled).toBe(false));
    fireEvent.click(screen.getByText("Choose CLI…"));
    expect(await screen.findByText("Sign out")).toBeTruthy();
    expect(screen.queryByText("Set as default")).toBeNull();
    expect(ai.getCodexAuthStatus).toHaveBeenCalledTimes(2);
});

test("checks CLI cards independently and enables default selection only after confirmation", async () => {
    const assistants = ["codex-cli", "gemini-cli", "openai"].map(provider =>
        ({id: provider, provider, name: provider, purpose: "coding", codexAuth: {status: "authorized"}}));
    const finish = {};
    const ai = {
        getAssistants: async () => assistants,
        getCodexAuthStatus: jest.fn(id => new Promise(resolve => {finish[id] = resolve;})),
        setDefaultAssistant: jest.fn(),
    };
    window.electron = {settings: {ai}};
    render(<AIAssistantsPanel/>);
    expect(await screen.findAllByRole("progressbar", {name: /Checking authentication/})).toHaveLength(2);
    const name = () => screen.getByRole("heading", {name: "gemini-cli"});
    fireEvent.click(name());
    expect(ai.setDefaultAssistant).not.toHaveBeenCalled();
    finish["gemini-cli"]({status: "authorized"});
    await screen.findByText("Authenticated");
    expect(screen.getAllByRole("progressbar")).toHaveLength(1);
    finish["codex-cli"]({status: "unauthorized"});
    await screen.findByText("Sign-in required");
    fireEvent.click(name());
    expect(ai.setDefaultAssistant).toHaveBeenCalledWith({name: "gemini-cli", purpose: "coding"});
    expect(ai.getCodexAuthStatus).toHaveBeenCalledTimes(2);
});

test("a rejected CLI stays separate from the saved path and its status", async () => {
    const assistant = {id: "old", name: "Local", purpose: "coding", provider: "gemini-cli", executablePath: "/old/gemini"};
    const ai = {
        getAssistants: async () => [assistant],
        getCodexAuthStatus: async () => ({status: "error", message: "Missing executable"}),
        chooseCodexExecutable: async () => ({status: "error", message: "Upgrade from 0.38.0 to 0.60.0",
            rejectedPath: "/opt/homebrew/bin/gemini"}),
    };
    window.electron = {settings: {ai}};
    render(<AIAssistantsPanel/>);
    await screen.findByText("Missing executable");
    fireEvent.click(screen.getByText("Manage Auth"));
    await waitFor(() => expect(screen.getByText("Choose CLI…").disabled).toBe(false));
    fireEvent.click(screen.getByText("Choose CLI…"));
    expect(await screen.findByText("/opt/homebrew/bin/gemini")).toBeTruthy();
    expect(screen.getByText("Upgrade from 0.38.0 to 0.60.0")).toBeTruthy();
    expect(screen.getByText("Check saved CLI")).toBeTruthy();
    expect(screen.getAllByText("/old/gemini")).toHaveLength(2);
});
