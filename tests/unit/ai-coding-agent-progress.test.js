import {
    buildAiCodingDoneStatus,
    buildAiCodingFirstResponseStatus,
    buildAiCodingLaunchStatus,
    buildAiCodingTransportStatus,
    buildAiCodingWaitingStatus,
    buildAiCodingStreamStatus,
    createAiCodingStreamProgress,
    recordAiCodingStreamText,
    upsertAiCodingRequestStatus,
} from "../../src/utils/ai/assistant/aiCodingAgentProgress.js";

describe("aiCodingAgentProgress", () => {
    test("reports received text and measured throughput without estimating completion", () => {
        const progress = createAiCodingStreamProgress();
        expect(buildAiCodingStreamStatus(progress, 0)).toBe("");
        recordAiCodingStreamText(progress, "a".repeat(998), 0);
        recordAiCodingStreamText(progress, "\n ", 10000);
        expect(buildAiCodingStreamStatus(progress, 10000)).toBe(
            "1,000 answer characters received · 100 chars/s average. Receiving answer text.");
        expect(buildAiCodingStreamStatus(progress, 15000)).toContain("Last answer text 5 seconds ago.");
        expect(buildAiCodingStreamStatus(progress, 40000)).toContain("No new answer text for 30 seconds.");
        recordAiCodingStreamText(progress, "Resumed", 41000);
        expect(buildAiCodingStreamStatus(progress, 41000)).toContain("Receiving answer text.");
        expect(buildAiCodingStreamStatus(createAiCodingStreamProgress(), 41000)).toBe("");
    });
    test("shows a resumed phase as the latest activity without duplicating it", () => {
        let entries = upsertAiCodingRequestStatus([], "Running tests", {phase: "tests"});
        entries = upsertAiCodingRequestStatus(entries, "Correcting code", {phase: "generation"});
        entries = upsertAiCodingRequestStatus(entries, "Verifying corrected code", {phase: "tests"});
        expect(entries.map(entry => entry.message)).toEqual(["Correcting code", "Verifying corrected code"]);
    });
    test("builds user-facing waiting milestones", () => {
        expect(buildAiCodingWaitingStatus({ elapsedMs: 0 })).toBe("Analyzing the request and plugin workspace.");
        expect(buildAiCodingWaitingStatus({ elapsedMs: 12000 })).toContain("12 seconds elapsed");
        expect(buildAiCodingWaitingStatus({ elapsedMs: 32000 })).toContain("Prompt or image processing may still be in progress.");
    });

    test("uses provider transport feedback without speculative processing claims", () => {
        const transportStatus = "Waiting for the complete response from Cloudflare. This request returns its answer all at once.";
        expect(buildAiCodingWaitingStatus({elapsedMs: 120000, transportStatus}))
            .toBe(`${transportStatus} (2 minutes elapsed)`);
    });

    test("builds retry and completion statuses", () => {
        expect(buildAiCodingLaunchStatus({ assistantName: "Codex" })).toBe("Starting Codex.");
        expect(buildAiCodingFirstResponseStatus()).toBe("First answer received.");
        expect(buildAiCodingDoneStatus(37000)).toBe("Completed in 37 seconds.");
        expect(buildAiCodingTransportStatus("early-retry-without-json")).toContain("Switching");
    });

    test("replaces ordinary status entries by phase instead of appending duplicates", () => {
        const first = upsertAiCodingRequestStatus([], "Checking the workspace.", {
            phase: "validation",
        });
        expect(first).toHaveLength(1);

        const updated = upsertAiCodingRequestStatus(first, "Still checking the workspace (12s elapsed).", {
            phase: "validation",
            elapsedMs: 12000,
        });
        expect(updated).toHaveLength(1);
        expect(updated[0].message).toContain("12s elapsed");

        const nextPhase = upsertAiCodingRequestStatus(updated, buildAiCodingFirstResponseStatus(), {
            phase: "first-content",
            elapsedMs: 15000,
        });
        expect(nextPhase).toHaveLength(2);
        expect(nextPhase[1].message).toBe("First answer received.");
        expect(nextPhase[1].metadata.elapsedMs).toBe(15000);
    });

    test("retains successive generation-wait snapshots for the activity timeline", () => {
        const entries = [10, 20, 30].reduce((current, elapsedSeconds) => upsertAiCodingRequestStatus(
            current,
            `Codex is still working; waiting for answer text within the generation budget (${elapsedSeconds}s elapsed).`,
            {phase: "generation-wait", elapsedMs: elapsedSeconds * 1000},
        ), []);

        expect(entries).toHaveLength(3);
        expect(entries.map(entry => entry.metadata.elapsedMs)).toEqual([10000, 20000, 30000]);
    });

    test("retains successive first-response waits and reasoning snapshots", () => {
        const entries = [
            ...[10, 20, 30].map(elapsedSeconds => ({
                phase: "waiting-for-first-content",
                elapsedSeconds,
                message: `Waiting for a response (${elapsedSeconds}s elapsed).`,
            })),
            ...[10, 20, 30].map(elapsedSeconds => ({
                phase: "reasoning",
                elapsedSeconds,
                message: `The model is producing reasoning (${elapsedSeconds}s elapsed).`,
            })),
        ].reduce((current, status) => upsertAiCodingRequestStatus(current, status.message, {
            phase: status.phase,
            elapsedMs: status.elapsedSeconds * 1000,
        }), []);

        expect(entries).toHaveLength(6);
        expect(entries.map(entry => entry.metadata.phase)).toEqual([
            "waiting-for-first-content", "waiting-for-first-content", "waiting-for-first-content",
            "reasoning", "reasoning", "reasoning",
        ]);
        expect(entries.map(entry => entry.metadata.elapsedMs)).toEqual([10000, 20000, 30000, 10000, 20000, 30000]);
    });

    test("does not repeat a lifecycle message emitted by a transport retry", () => {
        const first = upsertAiCodingRequestStatus([], "Starting the coding assistant.", {
            phase: "launch",
        });
        const repeated = upsertAiCodingRequestStatus(first, "Starting the coding assistant.", {
            phase: "retry-launch",
        });

        expect(repeated).toEqual(first);
    });
});
