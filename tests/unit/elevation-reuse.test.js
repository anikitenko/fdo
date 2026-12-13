import {elevationReuseBlockers, REUSE_GRANT} from "../../src/utils/presentation/elevationReuse";

const base = ["system.process.exec", "system.process.start", "system.process.start.elevated"];
const all = [...base, REUSE_GRANT];
const ready = {
    loaded: true,
    handshake: {sdkVersion: "1.12.0"},
    capabilityIntent: {declared: all, granted: all},
};

describe("administrator approval reuse", () => {
    test.each([
        [null, /start the plugin/i],
        [{...ready, loaded: false}, /start the plugin/i],
        [{...ready, handshake: {sdkVersion: "1.11.0"}}, /1.11.0.*1.12.0/],
        [{...ready, handshake: null}, /verify the plugin SDK/],
        [{...ready, handshake: {sdkVersion: "invalid"}}, /verify the plugin SDK/],
        [{...ready, capabilityIntent: {declared: base, granted: all}}, /does not declare approval reuse/],
    ])("blocks both controls when support cannot be confirmed (%#)", (status, reason) => {
        const result = elevationReuseBlockers(status, all, all);
        expect(result.grant).toMatch(reason);
        expect(result.scope).toBe(result.grant);
    });

    test("an unsupported host cannot approve a reusable plan", () => {
        const result = elevationReuseBlockers(ready, all, all, false);
        expect(result.scope).toMatch(/separate UAC prompt/);
        expect(result.grant).toBe(result.scope);
    });

    test("grant prerequisites and scope opt-in reflect saved and running permissions", () => {
        const pending = {...ready, capabilityIntent: {...ready.capabilityIntent, granted: base}};
        expect(elevationReuseBlockers(ready, all, base.slice(0, 2)).grant).toMatch(/Allow Elevated/);
        expect(elevationReuseBlockers(pending, base, base).grant).toBe("");
        expect(elevationReuseBlockers(pending, base, all).scope).toMatch(/Save Capabilities/);
        expect(elevationReuseBlockers(pending, all, all).scope).toMatch(/Restart the plugin/);
        expect(elevationReuseBlockers(ready, all, all)).toEqual({grant: "", scope: ""});
        expect(elevationReuseBlockers(ready, all, base).scope).toMatch(/Save Capabilities/);
    });
});
