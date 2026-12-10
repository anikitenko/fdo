async function readJsonInspectorVisualState(window, pluginName) {
  return window.evaluate(async (id) => {
    const iframe = Array.from(document.querySelectorAll('iframe[data-plugin-id]'))
      .find((node) => node?.dataset?.pluginId === id && node.getAttribute('aria-hidden') !== 'true');
    const doc = iframe?.contentDocument;
    const styleText = Array.from(doc?.querySelectorAll('style') || []).map((node) => node.textContent || '').join('\n');
    const styledElements = Array.from(doc?.querySelectorAll('[class]') || [])
      .filter((node) => /\bgo\d+/.test(node.className || '')).length;
    const main = doc?.querySelector('main');
    const input = doc?.querySelector('[data-role="json-input"]');
    const action = doc?.querySelector('[data-role="inspect-json"]');
    const result = doc?.querySelector('[data-role="result"]');
    const hasGeneratedClass = (node) => Array.from(node?.classList || [])
      .some((className) => /^go\d+$/.test(className) && className !== "go11");
    const containsControls = (node) => node && input && action && result
      && node.contains(input) && node.contains(action) && node.contains(result);
    // Find a styled container for all three controls, not a styled result or form.
    let ancestor = input?.parentElement;
    while (ancestor && (!hasGeneratedClass(ancestor)
      || !/^(ARTICLE|SECTION|DIV|MAIN)$/.test(ancestor.tagName)
      || !containsControls(ancestor))) ancestor = ancestor.parentElement;
    const namedPanel = input?.closest('[data-role="panel"]');
    const panel = (containsControls(namedPanel) ? namedPanel : null) || ancestor || main;
    const styleFor = (node) => node ? iframe.contentWindow?.getComputedStyle(node) : null;
    const generatedClassesFor = (node) => Array.from(node?.classList || [])
      .filter((className) => /^go\d+$/.test(className));
    const generatedClasses = {
      panel: generatedClassesFor(panel),
      input: generatedClassesFor(input),
      action: generatedClassesFor(action),
      result: generatedClassesFor(result),
    };
    const emittedFor = (classNames) => classNames.some((className) => (
      className !== "go11" && styleText.includes(`.${className}{`)
    ));
    const panelStyle = styleFor(panel);
    const resultStyle = styleFor(result);
    const panelBox = panel?.getBoundingClientRect();
    const inputBox = input?.getBoundingClientRect();
    const actionBox = action?.getBoundingClientRect();
    const resultBox = result?.getBoundingClientRect();
    const viewportWidth = Number(iframe?.contentWindow?.innerWidth || 0);
    const nonTransparent = (color) => Boolean(color && color !== 'transparent' && color !== 'rgba(0, 0, 0, 0)');
    const runtime = await window.electron.plugin.getRuntimeStatus([id]).catch(() => null);
    const container = document.querySelector(`[data-plugin-id="${CSS.escape(id)}"][data-plugin-active="true"]`);
    const hostText = String(container?.innerText || '').trim();
    const metrics = (window.__FDO_PLUGIN_METRICS__ || [])
      .filter((entry) => entry?.plugin === id)
      .slice(-12);
    return {
      iframePresent: !!iframe,
      text: String(doc?.body?.innerText || '').trim(),
      html: String(doc?.body?.innerHTML || '').trim().slice(0, 4000),
      styleText,
      styledElements,
      generatedClasses,
      visual: {
        pureCssFoundationApplied: Boolean(
          doc?.querySelector(".pure-form.pure-form-stacked")
          && doc?.querySelector(".pure-button.pure-button-primary")
        ),
        coreStyleClassesEmitted: Object.values(generatedClasses).every(emittedFor),
        panelHasSurface: nonTransparent(panelStyle?.backgroundColor),
        panelHasRoundedCorners: Number.parseFloat(panelStyle?.borderRadius || '0') > 0,
        panelHasPadding: Number.parseFloat(panelStyle?.paddingTop || '0') >= 16,
        inputWidthRatio: viewportWidth > 0 && inputBox ? inputBox.width / viewportWidth : 0,
        inputHasEditorHeight: Boolean(inputBox && inputBox.height >= 120),
        verticalActionFlow: Boolean(inputBox && actionBox && actionBox.top >= inputBox.bottom + 4),
        resultHasSurface: nonTransparent(resultStyle?.backgroundColor)
          || Number.parseFloat(resultStyle?.borderLeftWidth || '0') >= 2,
        resultBelowAction: Boolean(actionBox && resultBox && resultBox.top >= actionBox.bottom + 4),
        panelWidth: panelBox?.width || 0,
        viewportWidth,
      },
      runtimeStatus: runtime?.statuses?.[0] || null,
      hostText: hostText.slice(0, 1200),
      metrics,
    };
  }, pluginName);
}

module.exports = {readJsonInspectorVisualState};
