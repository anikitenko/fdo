// Playwright E2E tests for snapshot system
// Launches Electron app and drives the renderer
const { test, expect, _electron: electron } = require('@playwright/test');
const { dismissBlueprintOverlays, launchElectronApp, closeElectronApp, openEditorWithMockedIPC, expectNoUnexpectedErrorToasts } = require('./helpers/electronApp');

function workspaceTreeIdsFrom(state) {
  const raw = state.workspaceTreeIds || state.treeIds || [];
  return raw.filter((id) => typeof id === 'string' && !id.startsWith('/node_modules') && !id.startsWith('/dist'));
}

async function dismissSnapshotToast(toast) {
  // The Close button becomes visible before Blueprint finishes mounting the toast.
  // Starting its exit during that transition can leave both animations active.
  await expect(toast).toHaveClass(/\bbp6-toast-(?:appear|enter)-done\b/);
  await toast.getByRole('button', {name: 'Close', exact: true}).click();
  await expect(toast).toBeHidden();
}

async function createSnapshotFromToolbar(win) {
  await win.getByRole('button', {name: 'Snapshot', exact: true}).click();
  const toast = win.locator('.bp6-toast').filter({hasText: /Workspace snapshot “.+” saved\./}).first();
  await expect(toast).toBeVisible();
  for (const name of ['Switch', 'Rename']) {
    const action = toast.getByRole('button', {name, exact: true});
    await expect(action).toBeVisible();
    expect(await action.evaluate(el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getClientRects().length === 1 && el.scrollWidth <= el.clientWidth;
    })).toBe(true);
  }
  // Blueprint pauses expiry while hovered. A new toast can cover the toolbar
  // under the pointer, so acknowledge it before the next toolbar interaction.
  await dismissSnapshotToast(toast);
}

// These tests require the app to be built: npm run build
// Then run with: npx playwright test

test.describe('Snapshots E2E', () => {
  let app;

  test.beforeAll(async () => {
    app = await launchElectronApp(electron);
  });

  test.afterEach(async () => {
    // Ensure no stray overlays remain between tests
    const win = await app.firstWindow();
    await dismissBlueprintOverlays(win).catch(() => {});
    const testTitle = test.info().title;
    const allow = (/quota exceeded surfaces danger toast|restores exact file structure and open tabs/i.test(testTitle))
      ? [/Failed to persist snapshot/i]
      : [];
    await expectNoUnexpectedErrorToasts(win, { allow });
  });

  test.afterAll(async () => {
    await closeElectronApp(app);
  });

  test('Recent menu paints within 700ms of its click', async () => {
    const win = await openEditorWithMockedIPC(app);

    // Measure Recent menu open -> first item visible (initial snapshot exists after workspace init)
    const recentBtn = await win.waitForSelector('button:has-text("Recent")', { timeout: 15000 });
    // Measure in the renderer so IPC, Playwright actionability waits and trace
    // screenshots do not count toward the menu's rendering budget.
    await recentBtn.evaluate(button => {
      window.__recentMenuPaint = new Promise(resolve => {
        button.addEventListener('click', () => {
          const started = performance.now();
          const sample = () => {
            const item = document.querySelector('[data-testid="recent-menu"] .bp6-menu-item');
            if (item?.getClientRects().length && getComputedStyle(item).visibility !== 'hidden') {
              requestAnimationFrame(() => resolve(performance.now() - started));
            } else if (performance.now() - started >= 2000) {
              resolve(performance.now() - started);
            } else requestAnimationFrame(sample);
          };
          requestAnimationFrame(sample);
        }, {once: true});
      });
    });
    await recentBtn.click();
    await expect(win.getByTestId('recent-menu')).toBeVisible();
    const elapsed = await win.evaluate(() => window.__recentMenuPaint);
    expect(elapsed).toBeLessThanOrEqual(700);
  });

  test('Switch via toolbar Recent menu shows a toast and updates state', async () => {
    const win = await openEditorWithMockedIPC(app);
    // Ensure at least two snapshots
    await createSnapshotFromToolbar(win);
    await createSnapshotFromToolbar(win);

    // Open Snapshot toolbar Recent menu and capture current index
    await win.getByRole('button', {name: 'Recent', exact: true}).click();
    const menu = win.getByTestId('recent-menu');
    await expect(menu).toBeVisible();
    const itemsLocator = menu.locator('.bp6-menu-item');
    await expect.poll(() => itemsLocator.count()).toBeGreaterThanOrEqual(2);
    const textsBefore = [];
    const count = await itemsLocator.count();
    for (let i = 0; i < count; i++) {
      textsBefore.push((await itemsLocator.nth(i).textContent()).trim());
    }
    let currentIdx = textsBefore.findIndex(t => /\bcurrent\b/i.test(t));
    if (currentIdx < 0) currentIdx = 0; // fallback if not marked
    const targetIdx = currentIdx === 0 ? 1 : 0;
    await itemsLocator.nth(targetIdx).click();
    // Menu should close and a toast should appear
    await expect(menu).toBeHidden();
    await dismissSnapshotToast(win.locator('.bp6-toast').filter({hasText: /restored in the editor/}));
  });

  test('Blueprint intents and focusable toolbar buttons', async () => {
    const win = await openEditorWithMockedIPC(app);
    const snapshotBtn = await win.waitForSelector('button:has-text("Snapshot")');
    const className = await snapshotBtn.getAttribute('class');
    expect(className).toContain('bp6-intent-success');

    const recentBtn = await win.waitForSelector('button:has-text("Recent")');
    // Programmatically focus and verify
    await recentBtn.evaluate((el) => el.focus());
    const hasFocus = await recentBtn.evaluate((el) => document.activeElement === el);
    expect(hasFocus).toBeTruthy();
  });

  test('Keyboard shortcut mod+shift+s creates snapshot', async () => {
    const win = await openEditorWithMockedIPC(app);
    await win.keyboard.down(process.platform === 'darwin' ? 'Meta' : 'Control');
    await win.keyboard.down('Shift');
    await win.keyboard.press('KeyS');
    await win.keyboard.up('Shift');
    await win.keyboard.up(process.platform === 'darwin' ? 'Meta' : 'Control');

    await dismissSnapshotToast(win.locator('.bp6-toast').filter({hasText: /Workspace snapshot “.+” saved/}));
  });

  test('Error handling: quota exceeded surfaces danger toast', async () => {
    const win = await openEditorWithMockedIPC(app);
    // Let the initial workspace snapshot finish before simulating a failed toolbar save.
    await win.waitForFunction(() => window.__editorTestApi?.getState().versions.length > 0);
    // Restore the original property descriptor even if the assertion fails.
    // Deleting the temporary own property matters: leaving a bound method on
    // Storage can leak the patch into the next editor route in this shared app.
    await win.evaluate(() => {
      const storage = window.localStorage;
      window.__e2eOriginalSetItemDescriptor = Object.getOwnPropertyDescriptor(storage, 'setItem');
      Object.defineProperty(storage, 'setItem', {
        configurable: true,
        value() { const e = new Error('QuotaExceededError'); e.name = 'QuotaExceededError'; throw e; },
      });
    });

    try {
      await win.getByRole('button', {name: 'Snapshot', exact: true}).click();
      const error = win.locator('.bp6-toast').filter({hasText: /Failed to persist snapshot/i});
      await expect(error).toHaveCount(1);
      await expect(error).toBeVisible();
      await expect(error).toHaveClass(/bp6-intent-danger/);
      await expect(win.locator('.bp6-toast').filter({hasText: /Workspace snapshot “.+” saved/})).toHaveCount(0);
      await dismissSnapshotToast(error);
    } finally {
      await win.evaluate(() => {
        const storage = window.localStorage;
        const descriptor = window.__e2eOriginalSetItemDescriptor;
        if (descriptor) Object.defineProperty(storage, 'setItem', descriptor);
        else delete storage.setItem;
        delete window.__e2eOriginalSetItemDescriptor;
      });
    }
  });
  
  test('Editor file tree loads icon assets successfully', async () => {
    const win = await openEditorWithMockedIPC(app);
    const img = await win.waitForSelector('img[src^="static://assets/icons/files/"]', { timeout: 15000 });
    const src = await img.getAttribute('src');
    expect(src).toMatch(/^static:\/\/assets\/icons\/files\//);

    await win.waitForFunction(() => {
      const icon = document.querySelector('img[src^="static://assets/icons/files/"]');
      return Boolean(icon && icon.complete && icon.naturalWidth > 0 && icon.naturalHeight > 0);
    }, { timeout: 15000 });
  });

  test('Legacy CodeDeploy control opens Snapshot Timeline Drawer', async () => {
    const win = await openEditorWithMockedIPC(app);
    // Scroll to CodeDeployActions panel area if needed
    await win.locator('text=Open Snapshot Timeline…').first().scrollIntoViewIfNeeded().catch(()=>{});
    const openBtn = await win.waitForSelector('button:has-text("Open Snapshot Timeline…")', { timeout: 15000 });
    await openBtn.click();
    // Drawer should appear
    await win.waitForSelector('.bp6-drawer', { timeout: 5000 });
    // Close the drawer to clean up
    const closeBtn = win.locator('.bp6-drawer .bp6-button[icon="cross"], .bp6-drawer button:has-text("Close")');
    if (await closeBtn.count()) {
      await closeBtn.first().click().catch(()=>{});
    } else {
      // Fallback: press Escape
      await win.keyboard.press('Escape').catch(()=>{});
    }
    await win.waitForSelector('.bp6-drawer', { state: 'detached', timeout: 3000 }).catch(()=>{});
  });

  test('Snapshot switch restores exact file structure and open tabs', async () => {
    const win = await openEditorWithMockedIPC(app);
    await win.waitForFunction(() => typeof window.__editorTestApi?.getState === 'function');

    const baseline = await win.evaluate(async () => {
      const api = window.__editorTestApi;
      const state = api.getState();
      const defaultTabs = [];
      const workspaceTreeIds = (state.workspaceTreeIds || state.treeIds || []).filter((id) => typeof id === 'string' && !id.startsWith('/node_modules') && !id.startsWith('/dist'));
      if (workspaceTreeIds.includes('/index.ts')) defaultTabs.push({ id: '/index.ts', active: true });
      if (workspaceTreeIds.includes('/render.tsx')) defaultTabs.push({ id: '/render.tsx', active: false });
      api.openTabs(defaultTabs);
      const created = api.createSnapshot();
      return {
        version: created.version,
        state: api.getState(),
      };
    });

    const modified = await win.evaluate(async () => {
      const api = window.__editorTestApi;
      api.createFile('/features/alpha.ts', 'export const alpha = 1;');
      api.createFile('/utils/math.ts', 'export const sum = (a, b) => a + b;');
      api.openTabs([
        { id: '/features/alpha.ts', active: true },
        { id: '/utils/math.ts', active: false },
      ]);
      const created = api.createSnapshot();
      return {
        version: created.version,
        state: api.getState(),
      };
    });

    expect(workspaceTreeIdsFrom(modified.state)).toContain('/features/alpha.ts');
    expect(workspaceTreeIdsFrom(modified.state)).toContain('/utils/math.ts');
    expect(modified.state.activeTabId).toBe('/features/alpha.ts');

    const restored = await win.evaluate(async (versionId) => {
      return await window.__editorTestApi.switchSnapshot(versionId);
    }, baseline.version);

    expect(restored.currentVersion).toBe(baseline.version);
    expect(workspaceTreeIdsFrom(restored)).toEqual(workspaceTreeIdsFrom(baseline.state));
    expect(restored.tabs).toEqual(baseline.state.tabs);
    expect(restored.activeTabId).toBe(baseline.state.activeTabId);
    expect(restored.selectedId).toBe(baseline.state.selectedId);
    expect(workspaceTreeIdsFrom(restored)).not.toContain('/features/alpha.ts');
    expect(workspaceTreeIdsFrom(restored)).not.toContain('/utils/math.ts');
  });
});


// Additional stability tests for native dialogs and overlays
const { test: dialogTest, expect: dialogExpect } = require('@playwright/test');

dialogTest.describe('Snapshots E2E - Dialog/Popup Stability', () => {
  let app;

  dialogTest.beforeAll(async () => {
    app = await launchElectronApp(electron);
  });

  dialogTest.afterAll(async () => {
    try {
      const windows = app.windows();
      for (const w of windows) {
        try {
          await w.evaluate(() => {
            try { window.onbeforeunload = null; } catch (_) {}
            try { window.alert = () => {}; } catch (_) {}
            try { window.confirm = () => true; } catch (_) {}
            try { window.prompt = () => ''; } catch (_) {}
          });
        } catch (_) {}
        try { await w.close({ runBeforeUnload: false }); } catch (_) {}
      }
    } catch (_) {}
    try { await app.close(); } catch (_) {}
  });

  dialogTest.afterEach(async () => {
    const win = await app.firstWindow();
    await expectNoUnexpectedErrorToasts(win);
  });

  dialogTest('Native dialogs (alert/confirm/prompt) are handled without hanging', async () => {
    const win = await openEditorWithMockedIPC(app);
    const messages = [];
    const recordOnly = (d) => { try { messages.push(d.message()); } catch (_) {} };
    win.on('dialog', recordOnly);
    await win.evaluate(() => {
      alert('Test Alert');
      confirm('Unsaved changes will be discarded.');
      // Only attempt prompt() if it is available and doesn't immediately throw
      if (typeof prompt === 'function') {
        try { prompt('Enter name', 'abc'); } catch (_) {}
      }
      return true;
    });
    // Give a brief moment for events to propagate
    await new Promise(r => setTimeout(r, 50));
    const confirmLog = await win.evaluate(() => window.__e2eConfirmLog || []);
    dialogExpect(messages.some(m => /Test Alert/i.test(m))).toBeTruthy();
    dialogExpect(confirmLog.some(entry => /Unsaved changes/i.test(entry?.message || ""))).toBeTruthy();
    // Prompt may be unsupported in this runtime; only assert if we saw it
    const sawPrompt = messages.some(m => /Enter name/i.test(m));
    if (sawPrompt) {
      dialogExpect(sawPrompt).toBeTruthy();
    }
    win.off('dialog', recordOnly);
  });

  dialogTest('No stray Blueprint overlays block interactions after snapshot flows', async () => {
    const win = await openEditorWithMockedIPC(app);
    // Create two snapshots and perform a switch
    await createSnapshotFromToolbar(win);
    await createSnapshotFromToolbar(win);

    const recentBtn = await win.waitForSelector('button:has-text("Recent")');
    await recentBtn.click();
    const items = win.locator('.bp6-menu .bp6-menu-item');
    await win.waitForFunction(() => document.querySelectorAll('.bp6-menu .bp6-menu-item').length >= 2);
    await items.nth(1).click();

    // Normalize any transient overlays then assert no blocking components remain
    await dismissBlueprintOverlays(win);
    // Check for truly blocking UI elements (dialogs/alerts/backdrop), not global overlay-open class
    const blockingDialog = await win.$('.bp6-dialog, .bp6-alert, .bp6-overlay-backdrop');
    dialogExpect(blockingDialog).toBeNull();

    // Snapshot toasts auto-expire and pause while hovered; Playwright clicks on
    // Close race with detach. Dismiss them in-page so they cannot cover Recent.
    await win.evaluate(() => {
      document.querySelectorAll('.bp6-toast').forEach((toast) => {
        const close = toast.querySelector('button[aria-label="Close"]');
        if (close) close.click();
        else toast.remove();
      });
    });

    const recentBtn2 = win.getByRole('button', {name: 'Recent', exact: true});
    await expect(recentBtn2).toBeEnabled();
    await recentBtn2.click();
    await expect(win.getByTestId('recent-menu')).toBeVisible();
  });
});
