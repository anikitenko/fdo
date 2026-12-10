import {
    filterUnrequestedPluginGuideFiles,
    getExplicitQuotedAssignmentViolations,
    hasExplicitPluginGuideIntent,
    isPluginGuidePath,
} from "../../src/components/editor/utils/aiCodingAgentEditGuards.js";

describe("AI coding agent edit guards", () => {
    test("normalizes plugin guide paths without matching similarly named files", () => {
        expect(isPluginGuidePath("\\SKILL.md")).toBe(true);
        expect(isPluginGuidePath("/docs/SKILL.md")).toBe(false);
    });

    test("preserves an existing guide unless the request explicitly scopes a guide change", () => {
        const existingFiles = [{path: "/SKILL.md", content: "approved guide"}];
        const proposedFiles = [
            {path: "/index.ts", content: "updated plugin"},
            {path: "/SKILL.md", content: "unrequested rewrite"},
        ];
        const protectedGuide = filterUnrequestedPluginGuideFiles(
            proposedFiles, existingFiles, "Rename the plugin and do not modify the existing SKILL.md.",
        );
        expect(protectedGuide.files).toEqual([proposedFiles[0]]);
        expect(protectedGuide.blockedPaths).toEqual(["/SKILL.md"]);
        expect(hasExplicitPluginGuideIntent("Repair the SKILL.md acceptance criteria.")).toBe(true);
        expect(filterUnrequestedPluginGuideFiles(
            proposedFiles, existingFiles, "Repair the SKILL.md acceptance criteria.",
        ).files).toBe(proposedFiles);
    });

    test("requires the exact explicitly quoted value in the candidate source", () => {
        const prompt = 'Update metadata.description in /index.ts to "A focused monitoring plugin.".';
        const incorrect = [{path: "/index.ts", content: 'private readonly _metadata = {description: "A focused monitoring plugin"};'}];
        const correct = [{path: "/index.ts", content: 'private readonly _metadata = {description: "A focused monitoring plugin."};'}];
        expect(getExplicitQuotedAssignmentViolations(prompt, incorrect)).toEqual([
            '/index.ts: Explicit requested value not satisfied: metadata.description must equal "A focused monitoring plugin." in the applied source.',
        ]);
        expect(getExplicitQuotedAssignmentViolations(prompt, correct)).toEqual([]);
    });

    test("does not enforce unscoped quoted prose as a source assignment", () => {
        expect(getExplicitQuotedAssignmentViolations(
            'The example should say "A focused monitoring plugin." in the documentation.',
            [{path: "/index.ts", content: "export {};"}],
        )).toEqual([]);
    });
});