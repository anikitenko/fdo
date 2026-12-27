import React from "react";
import {fireEvent, render, screen, waitFor} from "@testing-library/react";
import AIAssistantsPanel from "../../src/components/settings/panels/AIAssistantsPanel";

jest.mock("../../src/components/AppToaster", () => ({AppToaster: {show: jest.fn()}}));

test("Codex waits for a fresh check and recovers from a stale installation", async () => {
    const provider = "codex-cli";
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

test("checks the Codex card and enables default selection only after confirmation", async () => {
    const assistants = ["codex-cli", "openai"].map(provider =>
        ({id: provider, provider, name: provider, purpose: "coding", codexAuth: {status: "authorized"}}));
    const finish = {};
    const ai = {
        getAssistants: async () => assistants,
        getCodexAuthStatus: jest.fn(id => new Promise(resolve => {finish[id] = resolve;})),
        setDefaultAssistant: jest.fn(),
    };
    window.electron = {settings: {ai}};
    render(<AIAssistantsPanel/>);
    expect(await screen.findAllByRole("progressbar", {name: /Checking authentication/})).toHaveLength(1);
    const name = () => screen.getByRole("heading", {name: "codex-cli"});
    fireEvent.click(name());
    expect(ai.setDefaultAssistant).not.toHaveBeenCalled();
    finish["codex-cli"]({status: "authorized"});
    await screen.findByText("Authenticated");
    expect(screen.queryAllByRole("progressbar")).toHaveLength(0);
    fireEvent.click(name());
    expect(ai.setDefaultAssistant).toHaveBeenCalledWith({name: "codex-cli", purpose: "coding"});
    expect(ai.getCodexAuthStatus).toHaveBeenCalledTimes(1);
});
