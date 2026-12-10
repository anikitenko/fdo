const {test, expect, _electron: electron} = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");
const {
  ensureRootCertificate,
  removePlugin,
  openPluginFromHome,
  waitForPluginUiRendered,
} = require("./helpers/sdkExamples.js");
const {launchElectronApp, closeElectronApp, dismissBlueprintOverlays} = require("./helpers/electronApp.js");
const root = path.resolve(__dirname, "../../examples/service-monitor");
const workspace = Object.fromEntries(
  fs.readdirSync(root).filter(name => /\.(ts|tsx|css)$/.test(name) || name === "package.json")
    .map(name => ["/" + name, fs.readFileSync(path.join(root, name), "utf8")])
);
const token = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const pluginName = `e2e-service-monitor-${token}`;

let electronApp;

test.describe("external service monitor", () => {
  test.beforeAll(async () => {
    electronApp = await launchElectronApp(electron, {isolatedUserDataDir: true});
  });

  test.afterAll(async () => {
    if (electronApp) {
      const window = electronApp.windows()?.[0];
      if (window && !window.isClosed()) await removePlugin(window, pluginName);
    }
    await closeElectronApp(electronApp);
  }, 120000);

  test("loads the selected environment through the runtime bridge", async () => {
    test.setTimeout(120000);
    const window = await electronApp.firstWindow();
    await window.evaluate(() => {
      window.__E2E__ = true;
    });
    await dismissBlueprintOverlays(window);
    await ensureRootCertificate(window);
    await window.waitForFunction(() => !!window.__homeTestApi);

    await window.evaluate((name) => {
      const data = encodeURIComponent(JSON.stringify({name, template: "basic", dir: `/tmp/${name}`}));
      window.location.hash = `#/editor?data=${data}`;
    }, pluginName);
    await window.waitForFunction(() => window.location.hash.startsWith("#/editor") && !window.__homeTestApi);

    const compiled = await window.evaluate((latestContent) => window.electron.plugin.build({latestContent}), workspace);
    expect(compiled.success, compiled.error || "The Service Monitor fixture did not compile").toBe(true);
    const outputFiles = Array.isArray(compiled.files) ? compiled.files : (compiled.files?.outputFiles || compiled.outputFiles || []);
    const content = outputFiles.find((file) => typeof file?.text === "string")?.text || "";
    expect(content).not.toBe("");

    const deployed = await window.evaluate(async ({name, content}) => window.electron.plugin.deployToMainFromEditor({
      name,
      sandbox: `e2e_service_monitor_${name}`,
      entrypoint: "dist/index.cjs",
      content,
      metadata: {
        name: "Service Monitor Runtime Fixture",
        version: "1.0.0",
        author: "FDO E2E",
        description: "Exercises the service monitor backend and frontend.",
        icon: "search",
      },
      rootCert: "root",
    }), {name: pluginName, content});
    expect(deployed.success, deployed.error || "The Service Monitor fixture did not deploy").toBe(true);

    await openPluginFromHome(window, pluginName);
    await waitForPluginUiRendered(window, pluginName, 30000);
    const frame = window.frameLocator(`iframe[data-plugin-id="${pluginName}"]`);
    const environment = frame.getByLabel("Environment");
    const result = frame.getByRole("status");
    for (const [value, status] of [["staging", "Maintenance"], ["production", "Healthy"]]) {
      await environment.selectOption(value);
      await frame.getByRole("button", {name: "Load services"}).click();
      await expect(result).toContainText("Worker: " + status);
      await expect(result).toHaveAttribute("aria-busy", "false");
    }
  });
});
