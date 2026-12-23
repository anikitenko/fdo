import React from "react";
import {fireEvent, render, screen} from "@testing-library/react";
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
    fireEvent.click(await screen.findByText("Manage Auth"));
    expect(await screen.findByRole("progressbar")).toBeTruthy();
    expect(screen.queryByText("Sign out")).toBeNull();
    expect(screen.getByText("Set as default").disabled).toBe(true);
    expect(screen.getByText("Check auth").disabled).toBe(true);
    finish({status: "error", message: "CLI not found"});
    fireEvent.click(await screen.findByText("Choose CLI…"));
    expect(await screen.findByText("Sign out")).toBeTruthy();
    expect(screen.getByText("Set as default").disabled).toBe(false);
    expect(ai.getCodexAuthStatus).toHaveBeenCalledTimes(1);
});
