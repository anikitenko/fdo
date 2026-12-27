const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {acquireElectronPowerGuard} = require('./electronPowerGuard.cjs');

let e2eUserDataDir = "";
const appUserDataDirs = new WeakMap();

function createE2EUserDataDir() {
  const workerIndex = process.env.TEST_WORKER_INDEX || "0";
  const prefix = `fdo-e2e-${process.pid}-${workerIndex}-`;
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function ensureE2EUserDataDir() {
  if (e2eUserDataDir) {
    return e2eUserDataDir;
  }
  e2eUserDataDir = createE2EUserDataDir();
  return e2eUserDataDir;
}

async function dismissToastNotifications(page) {
  await page.evaluate(() => {
    for (const toast of document.querySelectorAll('.bp6-toast')) {
      toast.querySelector('button[aria-label="Close"]')?.click();
    }
  }).catch(() => {});
}

async function hasVisibleBlueprintOverlay(page) {
  return page.locator('.bp6-dialog:visible, .bp6-alert:visible, .bp6-overlay-open:visible, .bp6-overlay-backdrop:visible').count();
}

async function dismissBlueprintOverlays(page, { timeout = 1000 } = {}) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    await dismissToastNotifications(page);
    if (!(await hasVisibleBlueprintOverlay(page))) break;

    // Dismiss the topmost overlay before looking for an acknowledgement.
    // A primary button may save capabilities behind another dialog; clicking
    // it can hang on pointer interception and leak dialogs into the next test.
    await page.keyboard.press('Escape');
    await page.waitForTimeout(50);
    if (!(await hasVisibleBlueprintOverlay(page))) break;

    const labels = ['Close', 'Dismiss', 'Cancel', 'OK', 'Confirm', 'Switch'];
    let clicked = false;
    for (const label of labels) {
      const btn = page.locator(`.bp6-dialog button:visible:has-text("${label}"), .bp6-alert button:visible:has-text("${label}")`).last();
      if (await btn.count()) {
        await btn.click({timeout: Math.max(1, timeout - (Date.now() - start))}).catch(() => {});
        clicked = true;
        await page.waitForTimeout(50);
        break;
      }
    }

    if (!clicked) {
      await page.keyboard.press('Escape').catch(() => {});
      await page.waitForTimeout(50);
    }
  }
  await page.locator('.bp6-overlay-backdrop:visible').first().waitFor({state: 'hidden', timeout: Math.max(1, timeout - (Date.now() - start))}).catch(async () => {
    await page.keyboard.press('Escape').catch(() => {});
    await page.locator('.bp6-overlay-backdrop:visible').first().waitFor({state: 'hidden', timeout: 500}).catch(() => {});
  });
}

async function clickOpenNotifications(page, { timeout = 5000 } = {}) {
  await dismissBlueprintOverlays(page, {timeout});
  await page.getByRole('button', {name: /^Open notifications/}).click();
}

async function launchElectronApp(electron, options = {}) {
  const executablePath = process.env.FDO_E2E_EXECUTABLE || '';
  const packagedLoader = executablePath ? path.join(path.dirname(require.resolve('playwright-core/package.json')), 'lib/server/electron/loader.js') : '';
  const isolatedUserDataDir = options?.isolatedUserDataDir === true;
  const userDataDir = isolatedUserDataDir ? createE2EUserDataDir() : ensureE2EUserDataDir();
  let app = null;
  let lastError = null;
  const maxLaunchAttempts = Number(process.env.FDO_E2E_LAUNCH_RETRIES || 3);
  for (let attempt = 1; attempt <= maxLaunchAttempts; attempt += 1) {
    try {
      app = await electron.launch({
        ...(executablePath ? {executablePath} : {}),
        // Electron loads this after Playwright's own preload, before app ready.
        args: [...(packagedLoader ? ['-r', packagedLoader] : []), '-r', require.resolve('./credentialStoreBootstrap.cjs'),
          ...(options.offlineRegistry ? ['-r', require.resolve('./offlineRegistry.cjs')] : []),
          ...(process.platform === 'darwin' ? ['--use-mock-keychain'] : []),
          ...(executablePath ? [] : ['.']), ...(options.args || [])],
        env: {
          ...process.env,
          FDO_E2E: '1',
          FDO_E2E_MULTI_INSTANCE: '1',
          FDO_E2E_USER_DATA_DIR: userDataDir,
          ...(options.env || {}),
        },
      });
      break;
    } catch (error) {
      lastError = error;
      if (attempt >= maxLaunchAttempts) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
    }
  }
  if (!app) {
    throw lastError || new Error("Electron app launch failed");
  }
  const child = app.process();
  // Playwright releases its process record on 'close', after stdio closes.
  // Helpers launched by Electron can inherit the pipes and outlive its exit.
  // Release only our pipe ends, and only after the owned process has exited.
  const closed = new Promise(resolve => child.once('close', resolve));
  child.once('exit', () => {
    child.stdout?.destroy();
    child.stderr?.destroy();
  });
  appUserDataDirs.set(app, {
    path: userDataDir,
    isolated: isolatedUserDataDir,
    child, closed,
  });
  // Install before new editor documents mount, including after renderer reloads.
  await app.context().addInitScript(() => { window.__E2E__ = true; });
  const firstWindow = await app.firstWindow();
  if (options.keepDisplayAwake === true) {
    try {
      appUserDataDirs.get(app).powerGuard = await acquireElectronPowerGuard(app);
    } catch (error) {
      await closeElectronApp(app);
      throw error;
    }
  }
  try {
    await firstWindow.evaluate(() => {
      window.__E2E__ = true;
    });
  } catch (_) {}
  const acceptAllDialogs = async (dialog) => {
    try {
      await dialog.accept();
    } catch (_) {}
  };

  firstWindow.on('dialog', acceptAllDialogs);
  app.on('window', (page) => {
    page.on('dialog', acceptAllDialogs);
  });

  await firstWindow.waitForLoadState('domcontentloaded', { timeout: 30000 });
  // Electron contexts are created outside Playwright's page fixture, so the
  // config's use.trace setting does not record their native window actions.
  if (process.env.CI && typeof app.context === 'function') {
    await app.context().tracing.start({screenshots: true, snapshots: true, sources: true});
    appUserDataDirs.get(app).nativeTracePath = path.resolve('test-results/electron-native', `${path.basename(userDataDir)}.zip`);
  }
  await installToastObserver(firstWindow);
  app.on('window', (page) => {
    installToastObserver(page).catch(() => {});
  });
  if (options.reviewedWorkspaceFixture === true) {
    await require('./reviewedWorkspace.cjs').installReviewedWorkspaceFixture(firstWindow);
  }
  return app;
}

async function installToastObserver(page) {
  await page.evaluate(() => {
    window.__e2eToastLog = window.__e2eToastLog || [];
    if (window.__e2eToastObserverInstalled) {
      return;
    }

    const recordToast = (node) => {
      if (!(node instanceof HTMLElement)) return;
      const text = node.innerText?.trim();
      if (!text) return;
      window.__e2eToastLog.push({
        text,
        className: node.className || "",
        ts: Date.now(),
      });
    };

    document.querySelectorAll?.('.bp6-toast').forEach(recordToast);

    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        mutation.addedNodes.forEach((node) => {
          if (!(node instanceof HTMLElement)) return;
          if (node.matches?.('.bp6-toast')) {
            recordToast(node);
          }
          node.querySelectorAll?.('.bp6-toast').forEach(recordToast);
        });
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    window.__e2eToastObserverInstalled = true;
  });
}

async function installConfirmObserver(page) {
  await page.evaluate(() => {
    if (window.__e2eConfirmObserverInstalled) {
      return;
    }
    window.__e2eConfirmLog = [];
    const originalConfirm = typeof window.confirm === 'function' ? window.confirm.bind(window) : (() => true);
    window.confirm = (message) => {
      window.__e2eConfirmLog.push({
        message: String(message || ''),
        ts: Date.now(),
      });
      return true;
    };
    window.__e2eOriginalConfirm = originalConfirm;
    window.__e2eConfirmObserverInstalled = true;
  });
}

async function clearToastLog(page) {
  await page.evaluate(() => {
    window.__e2eToastLog = [];
  });
}

async function clearConfirmLog(page) {
  await page.evaluate(() => {
    window.__e2eConfirmLog = [];
  });
}

async function closeElectronWindows(app) {
  try {
    const windows = app.windows();
    for (const win of windows) {
      try {
        await win.evaluate(() => {
          try { window.onbeforeunload = null; } catch (_) {}
          try { window.alert = () => {}; } catch (_) {}
          try { window.confirm = () => true; } catch (_) {}
          try { window.prompt = () => ''; } catch (_) {}
        });
      } catch (_) {}
      try {
        await win.close({ runBeforeUnload: false });
      } catch (_) {}
    }
  } catch (_) {}

  try {
    await app.close();
  } catch (_) {}
}

async function closeElectronApp(app) {
  if (!app) return;
  const appUserData = appUserDataDirs.get(app) || null;
  if (appUserData?.nativeTracePath) {
    fs.mkdirSync(path.dirname(appUserData.nativeTracePath), {recursive: true});
    let traceDeadline;
    try {
      await Promise.race([
        app.context().tracing.stop({path: appUserData.nativeTracePath}).catch(() => {}),
        new Promise(resolve => {traceDeadline = setTimeout(resolve, 5000);}),
      ]);
    } finally {clearTimeout(traceDeadline);}
  }
  await appUserData?.powerGuard?.release();
  const child = appUserData?.child || app.process();
  // A lost browser connection can make app.close() return without terminating
  // Electron, leaving its Node inspector (and test worker) alive. Bound graceful
  // cleanup and wait for the owned process to exit before removing its profile.
  if (child.exitCode === null && child.signalCode === null) {
    let onExit;
    let deadline;
    const exited = new Promise((resolve, reject) => {
      onExit = resolve;
      child.once('exit', onExit);
      deadline = setTimeout(() => reject(new Error('Electron did not exit during test cleanup')), 10000);
    });
    const forceExit = setTimeout(() => child.kill('SIGKILL'), 5000);
    try {
      void closeElectronWindows(app).catch(() => {});
      await exited;
    } finally {
      clearTimeout(forceExit);
      clearTimeout(deadline);
      child.off('exit', onExit);
    }
  }

  if (appUserData?.closed) {
    let deadline;
    try {
      await Promise.race([appUserData.closed, new Promise((_, reject) => {
        deadline = setTimeout(() => reject(new Error('Electron output streams did not close')), 5000);
      })]);
    } finally { clearTimeout(deadline); }
  }

  if (appUserData?.path && process.env.FDO_E2E_KEEP_USER_DATA !== "1") {
    try {
      fs.rmSync(appUserData.path, { recursive: true, force: true });
    } catch (_) {}
    if (!appUserData.isolated && e2eUserDataDir === appUserData.path) {
      e2eUserDataDir = "";
    }
  }
  appUserDataDirs.delete(app);
}

async function openEditorWithMockedIPC(app, overrides = {}) {
  const window = await app.firstWindow();
  await window.waitForLoadState('domcontentloaded');
  // Unmount the previous editor before resetting its storage; otherwise its
  // pending snapshot work can write back into localStorage after the reset.
  await window.evaluate(() => {
    if (window.location.hash.startsWith('#/editor')) window.location.hash = '#/';
  });
  await window.locator('.monaco-editor').first().waitFor({state: 'detached', timeout: 5000}).catch(() => {});
  await window.waitForTimeout(50);
  const useRealAssistants = !!overrides?.__useRealAssistants;
  const fixtureId = `e2e-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const pluginDisplayName = String(overrides?.pluginDisplayName || `E2E Plugin ${fixtureId}`);
  const pluginDir = String(overrides?.pluginDir || `/tmp/${fixtureId}`);
  const pluginTemplate = String(overrides?.pluginTemplate || "basic");
  const sandboxName = `sandbox_${pluginDisplayName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-+)|(-+$)/g, '')}`;

  await window.evaluate(({ extra, useRealAssistants }) => {
    window.__E2E__ = true;
    window.__SNAPSHOTS_ENABLED = true;
    window.electron = window.electron || {};
    window.electron.system = window.electron.system || {};
    try {
      // These editor fixtures run in a disposable E2E profile. Clear its full
      // origin storage so earlier app and workspace fixtures cannot consume
      // quota needed by this editor's compressed snapshot.
      window.localStorage.clear();
    } catch (_) {}
    if (!useRealAssistants) {
      window.electron.system.getModuleFiles = () => Promise.resolve({ files: [] });
      window.electron.system.getFdoSdkTypes = () => Promise.resolve({ files: [] });
    }
    window.electron.settings = window.electron.settings || {};
    window.electron.settings.certificates = window.electron.settings.certificates || {};
    if (!useRealAssistants) {
      window.electron.settings.certificates.getRoot = async () => [];
    }
    window.electron.settings.ai = window.electron.settings.ai || {};
    if (!useRealAssistants) {
      window.electron.settings.ai.getAssistants = async () => ([
        {
          id: "e2e-coding-assistant",
          name: "E2E Coding Assistant",
          provider: "openai",
          model: "gpt-4.1-mini",
          purpose: "coding",
          default: true,
          apiKey: "e2e",
        },
      ]);
    }

    if (extra && typeof extra === 'object') {
      Object.assign(window, extra.window || {});
    }
  }, { extra: overrides, pluginDisplayName, pluginDir, sandboxName, useRealAssistants });
  await clearToastLog(window);

  const pluginData = encodeURIComponent(JSON.stringify({
    name: pluginDisplayName,
    template: pluginTemplate,
    dir: pluginDir,
  }));

  await window.evaluate((pd) => {
    window.location.hash = `#/editor?data=${pd}`;
  }, pluginData);
  await window.waitForFunction(() => location.hash.startsWith('#/editor'));
  await installConfirmObserver(window);
  await clearConfirmLog(window);
  return window;
}

async function getToastLog(page) {
  return await page.evaluate(() => window.__e2eToastLog || []);
}

async function getConfirmLog(page) {
  return await page.evaluate(() => window.__e2eConfirmLog || []);
}

async function expectNoToastContaining(page, pattern) {
  const raw = await getToastLog(page);
  const rx = pattern instanceof RegExp ? pattern : new RegExp(String(pattern), 'i');
  const match = raw.find((entry) => rx.test(entry?.text || ""));
  if (match) {
    throw new Error(`Unexpected toast matched ${rx}: ${match.text}`);
  }
}

async function expectNoUnexpectedErrorToasts(page, options = {}) {
  const {
    allow = [],
  } = options;
  const raw = await getToastLog(page);
  const allowList = allow.map((entry) => (
    entry instanceof RegExp ? entry : new RegExp(String(entry), 'i')
  ));
  const suspect = raw.filter((entry) => {
    const text = entry?.text || "";
    if (!text) return false;
    const className = entry?.className || "";
    const looksDanger = /intent-danger/i.test(className) || /(?<![A-Za-z])(error|failed|exception|denied|not found)(?![A-Za-z])/i.test(text);
    if (!looksDanger) return false;
    return !allowList.some((rx) => rx.test(text));
  });
  if (suspect.length) {
    throw new Error(`Unexpected error toasts: ${suspect.map((entry) => entry.text).join(" | ")}`);
  }
}

module.exports = {
  dismissBlueprintOverlays,
  clickOpenNotifications,
  launchElectronApp,
  closeElectronApp,
  openEditorWithMockedIPC,
  clearToastLog,
  clearConfirmLog,
  getToastLog,
  getConfirmLog,
  expectNoToastContaining,
  expectNoUnexpectedErrorToasts,
  installConfirmObserver,
};
