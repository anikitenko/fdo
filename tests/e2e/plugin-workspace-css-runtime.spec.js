const {test, expect, _electron: electron} = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");
const {
  removePlugin,
  openPluginFromHome,
  waitForPluginUiRendered,
} = require("./helpers/sdkExamples.js");
const {launchElectronApp, closeElectronApp, dismissBlueprintOverlays} = require("./helpers/electronApp.js");
const {readJsonInspectorVisualState} = require("./helpers/jsonInspectorVisualState.cjs");

const workspace = JSON.parse(fs.readFileSync(
  path.resolve(__dirname, "../fixtures/ai/json-inspector-workspace.json"),
  "utf8",
));
// Exercise nested imports and overlapping class declarations through the real
// compiler and iframe, not only the CSS map utility.
const css = workspace['/styles.css'];
const formAt = css.indexOf('.flow {');
const resultAt = css.indexOf('.result {');
workspace['/styles/base.css'] = css.slice(0, formAt);
workspace['/features/json/form.css'] = css.slice(formAt, resultAt);
workspace['/features/json/result.css'] = css.slice(resultAt);
workspace['/styles/layout.css'] = '@import "./base.css"; @import "../features/json/form.css"; @import "../features/json/result.css"; .panel { padding: 24px; }';
workspace['/styles.css'] = '@import "./styles/layout.css"; .panel { border-radius: 12px; }';
const token = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const pluginName = `e2e-json-inspector-workspace-${token}`;

let electronApp;

async function ensureRootCertificate(window) {
  await window.evaluate(async () => {
    const roots = await window.electron.settings.certificates.getRoot();
    if ((roots || []).some((item) => item?.label === "root" && item?.hasPrivateKey)) return;
    const known = new Set((roots || []).map((item) => item?.id).filter(Boolean));
    await window.electron.settings.certificates.create();
    const updated = await window.electron.settings.certificates.getRoot();
    const created = (updated || []).find((item) => item?.id && !known.has(item.id) && item?.hasPrivateKey);
    if (created?.id && created.label !== "root") {
      await window.electron.settings.certificates.rename(created.id, "root");
    }
  });
}

test.describe("plugin workspace CSS runtime", () => {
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

  test("builds, deploys, and renders nested feature CSS with declaration overrides", async ({}, testInfo) => {
    test.setTimeout(120000);
    const window = await electronApp.firstWindow();
    await window.evaluate(() => {
      window.__E2E__ = true;
      localStorage.setItem("fdo:plugin-stage-debug-ui", "1");
      window.__FDO_PLUGIN_METRICS__ = [];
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
    expect(compiled.success, compiled.error || "The JSON Inspector fixture did not compile").toBe(true);
    for (const [source, message] of [
      ['@import "./styles/missing.css";', 'CSS import not found'],
      ['@import "./styles.css";', 'Circular CSS import'],
    ]) {
      const invalid = await window.evaluate((latestContent) => window.electron.plugin.build({latestContent}),
        {...workspace, '/styles.css': source});
      expect(invalid.success, 'Broken stylesheet imports must fail compilation').toBe(false);
      expect(invalid.error).toContain(message);
    }
    const outputFiles = Array.isArray(compiled.files) ? compiled.files : (compiled.files?.outputFiles || compiled.outputFiles || []);
    const content = outputFiles.find((file) => typeof file?.text === "string")?.text || "";
    expect(content).not.toBe("");

    const deployed = await window.evaluate(async ({name, content}) => window.electron.plugin.deployToMainFromEditor({
      name,
      sandbox: `e2e_json_inspector_${name}`,
      entrypoint: "dist/index.cjs",
      content,
      metadata: {
        name: "JSON Inspector Runtime Fixture",
        version: "1.0.0",
        author: "FDO E2E",
        description: "Verifies compiled CSS imports in a rendered plugin workspace.",
        icon: "search",
      },
      rootCert: "root",
    }), {name: pluginName, content});
    expect(deployed.success, deployed.error || "The JSON Inspector fixture did not deploy").toBe(true);

    await openPluginFromHome(window, pluginName);
    await waitForPluginUiRendered(window, pluginName, 30000);
    const frame = window.frameLocator(`iframe[data-plugin-id="${pluginName}"]`);
    await expect(frame.locator('body')).toContainText('JSON Inspector', {timeout: 10000});

    const state = await window.evaluate((id) => {
      const iframe = Array.from(document.querySelectorAll("iframe[data-plugin-id]"))
        .find((node) => node.dataset.pluginId === id && node.getAttribute("aria-hidden") !== "true");
      const doc = iframe?.contentDocument;
      return {
        text: String(doc?.body?.innerText || "").trim(),
        styleText: Array.from(doc?.querySelectorAll("style") || []).map((node) => node.textContent || "").join("\n"),
        styledElements: Array.from(doc?.querySelectorAll("[class]") || [])
          .filter((node) => /\bgo\d+/.test(node.className || "")).length,
      };
    }, pluginName);
    expect(state.text).toContain("JSON Inspector");
    expect(state.styledElements).toBeGreaterThan(0);
    expect(state.styleText).toMatch(/@keyframes/i);
    expect(state.styleText).toMatch(/prefers-reduced-motion/i);

    await expect(frame.locator('main')).toHaveCSS('padding', '24px');
    await expect(frame.locator('main')).toHaveCSS('border-radius', '12px');
    await expect(frame.locator('main')).toHaveCSS('background-color', 'rgb(247, 248, 252)');
    const input = frame.locator('[data-role="json-input"]');
    const action = frame.locator('[data-role="inspect-json"]');
    const result = frame.locator('[data-role="result"]');
    await input.fill('{"service":"payments-api","environment":"production","latencyMs":127,"healthy":true}');
    await action.click();
    await expect(result).toHaveAttribute("data-state", "success", {timeout: 10000});
    await expect(result).toContainText("Top-level item count: 4");

    await input.fill('[{"id":"INC-1042"},{"id":"INC-1043"},{"id":"INC-1044"}]');
    await action.click();
    await expect(result).toHaveAttribute("data-state", "success", {timeout: 10000});
    await expect(result).toContainText("Top-level item count: 3");

    await input.fill('{"service":"payments-api",}');
    await action.click();
    await expect(result).toHaveAttribute("data-state", "error", {timeout: 10000});
    await expect(result).toContainText("Invalid JSON");

    await window.emulateMedia({reducedMotion: 'reduce'});
    await expect(result).toHaveCSS('animation-name', 'none');

    const screenshotPath = testInfo.outputPath("json-inspector-workspace.png");
    await window.locator(`iframe[data-plugin-id="${pluginName}"]`).screenshot({path: screenshotPath});
    await testInfo.attach("json-inspector-workspace.png", {path: screenshotPath, contentType: "image/png"});

    // The fixture uses Pure CSS for its input; give it a generated class so
    // the live scenario's four-class check can exercise panel detection.
    await input.evaluate((node) => {
      const actionClass = [...node.ownerDocument.querySelector('[data-role="inspect-json"]').classList]
        .find(name => /^go\d+$/.test(name));
      node.classList.add(actionClass);
    });
    const expectStyledPanel = async () => {
      const {generatedClasses, visual} = await readJsonInspectorVisualState(window, pluginName);
      expect(generatedClasses.panel).toHaveLength(1);
      expect(visual.coreStyleClassesEmitted).toBe(true);
      expect(visual.panelHasSurface).toBe(true);
      expect(visual.panelHasRoundedCorners).toBe(true);
      expect(visual.panelHasPadding).toBe(true);
      expect(visual.panelWidth).toBeGreaterThan(0);
    };
    await expectStyledPanel();
    await frame.locator('main').evaluate(main => {
      const section = main.ownerDocument.createElement('section');
      section.className = main.className;
      const wrapper = main.ownerDocument.createElement('div');
      wrapper.className = 'go11';
      wrapper.append(...main.childNodes);
      section.append(wrapper);
      main.replaceWith(section);
    });
    await expectStyledPanel();
    const panelClass = await frame.locator('section').evaluate(section => {
      const doc = section.ownerDocument;
      const main = section.ownerDocument.createElement('main');
      const style = doc.createElement('style');
      style.textContent = '.go987654321{background:#101820;border-radius:0;padding:0;--panel-radius:12px;--panel-padding:24px}';
      doc.head.append(style);
      main.className = 'go987654321';
      section.replaceWith(main);
      main.append(section);
      section.style.borderRadius = 'var(--panel-radius)';
      section.style.padding = 'var(--panel-padding)';
      return [...section.classList].find(name => /^go\d+$/.test(name) && name !== 'go11');
    });
    await expectStyledPanel();
    const nested = await readJsonInspectorVisualState(window, pluginName);
    expect(nested.generatedClasses.panel).toContain(panelClass);
    expect(nested.generatedClasses.panel).not.toContain('go987654321');
    await frame.locator('section').evaluate(section => {
      section.style.borderRadius = '0';
      section.style.padding = '0';
    });
    await frame.locator('main').evaluate(main => {
      main.style.borderRadius = '20px';
      main.style.padding = '24px';
    });
    const unrounded = await readJsonInspectorVisualState(window, pluginName);
    expect(unrounded.visual.panelHasRoundedCorners).toBe(false);
    expect(unrounded.visual.panelHasPadding).toBe(false);
    await frame.locator('main').evaluate(main => main.removeAttribute('class'));
    await frame.locator('section').evaluate(section => section.removeAttribute('class'));
    const unstyled = await readJsonInspectorVisualState(window, pluginName);
    expect(unstyled.generatedClasses.panel).toEqual([]);
    expect(unstyled.visual.coreStyleClassesEmitted).toBe(false);
    expect(unstyled.visual.panelHasSurface).toBe(false);
  });
});
