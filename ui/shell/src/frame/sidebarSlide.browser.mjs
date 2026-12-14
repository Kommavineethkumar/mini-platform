// Run from ui/shell with node ../../apps/editor/test/run-browser.mjs src/frame/sidebarSlide.browser.mjs
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
try {
  const page = await browser.newPage({ viewport: { width: 2016, height: 1114 } });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.route("**/apps/dev.mini.island/**", route => route.fulfill({ contentType: "text/html", body: "<button>Mini and Voice</button>" }));
  await page.route("**/apps/dev.mini.browser/**", route => route.fulfill({ contentType: "text/html", body: "<p>Page</p>" }));
  await page.route("**/api/v1/**", route => route.fulfill({ status: 404, json: {} }));
  await page.route("**/api/v1/dev/shell-token", route => route.fulfill({ json: { token: "lab" } }));
  await page.goto(process.env.TEST_BASE_URL + "/lab/band/index.html");
  await page.waitForSelector(".shell");
  await page.evaluate(async () => {
    const { store, toolbar, parseToolbarState } = window.__lab;
    window.__MINI__ = { token: "lab", platform: "macos" };
    toolbar.toolbarStates.value = { b1: parseToolbarState({
      v: 1, url: "https://example.org/", text: "example.org", security: "secure", web: true,
      private: false, agent: false, canBack: true, canForward: true, loading: false, tabs: 1, items: [], menu: [],
    }) };
    store.sidebarToggleStyle.value = "slide";
    store.hideSidebarOnCollapse.value = true;
    store.sidebarWidth.value = 276;
    store.sidebarCollapsed.value = store.sidebarHidden.value = false;
    store.layout.value = { mode: 1, items: [{ id: "b1", appId: "dev.mini.browser", viewId: "main", slot: "pane" }] };
    window.toggle = (await import("/src/frame/TopBand.tsx")).toggleSidebar;
  });
  await page.waitForSelector(".fl-host");
  await page.waitForSelector(".traffic .bb-left");
  await page.evaluate(async () => {
    const { store } = window.__lab;
    const { presenter } = await import("/src/state/islandWire.ts");
    const { dock, pillW } = await import("/src/frame/voice/hostState.ts");
    const browser = store.apps.value[0];
    store.apps.value = [...store.apps.value, { ...browser, id: "dev.mini.island", version: "1.0.0",
      manifest: { ...browser.manifest, name: "Island", views: [{ id: "bar", title: "Mini", slots: ["topbar-island"] }] } }];
    await new Promise(requestAnimationFrame);
    presenter.value = "app";
    pillW.value = 142;
    dock.value = { w: 142, h: 30 };
  });
  await page.waitForSelector('.vi-host[data-box="dock"]', { timeout: 5000 });
  for (const width of [2016, 1440, 1100]) {
    await page.setViewportSize({ width, height: 913 });
    await page.waitForFunction(() => [".main", ".fl-host"].every(q => document.querySelector(q).getBoundingClientRect().right === innerWidth - 3));
    const result = await page.evaluate(async () => {
      const { store } = window.__lab;
      const shell = document.querySelector(".shell");
      const box = q => document.querySelector(q)?.getBoundingClientRect();
      const { top, right, bottom } = box(".main");
      const { frameById } = await import("/src/frame/bridge.ts");
      const frame = frameById("b1");
      window.__MINI__.desktop = true;
      let native, rendered, prepared, request;
      window.ipc = { postMessage(raw) {
        const msg = JSON.parse(raw);
        if (msg.type !== "webview.bounds" || msg.id !== "cef_test") return;
        if (msg.phase === "preflight") { request = msg; return; }
        if (msg.phase === "prepare") { prepared = msg.bounds; return; }
        native = msg.bounds;
        rendered = native;
      } };
      const { x, y, width: w, height: h } = box(".fl-host");
      await frame.handler({ type: "webview.bounds.clear" });
      await frame.handler({ type: "requestRect" });
      await frame.handler({ type: "webview.bounds", pageId: "cef_test", bounds: { x, y, w, h } });
      // A late child measurement can arrive after both prediction guard windows.
      // Its width belongs to a different layout and must never become a right inset.
      await new Promise(resolve => setTimeout(resolve, 150));
      await frame.handler({ type: "webview.bounds", pageId: "cef_test", fillWidth: true,
        bounds: { x, y, w: w - 276, h } });
      if (native.x !== x || native.x + native.w !== right) throw Error("late child width displaced the native right edge");
      let frames = 0;
      const failures = [];
      for (const step of ["close", "changeWidth", "reverse", "close", "open", "reverse"]) {
        let previous = { left: box(".main").left, nav: box(".bb-left").left };
        window.toggle();
        for (let i = 0; i < 90; i++) {
          await new Promise(requestAnimationFrame);
          frames++;
          const edge = box(".sidebar:not(.sheet)")?.right ?? 0;
          const left = Math.max(3, edge);
          for (const q of [".island-wrap", '.vi-host[data-box="dock"]']) {
            const island = box(q);
            if (!island || Math.abs(island.left + island.width / 2 - (left + right) / 2) > 0.51)
              failures.push({ step, i, q, left, right, island: island?.toJSON() });
          }
          if (!native || native.x !== left || native.x + native.w !== right || native.y !== top || native.y + native.h !== bottom)
            failures.push({ step, i, left, previous, native });
          if (shell.classList.contains("sb-sliding") && left !== previous.left) {

            await frame.handler({ type: "webview.bounds.clear", pageId: "cef_background" });
            // A resize observer can report the new width with the previous origin.
            await frame.handler({ type: "webview.bounds", pageId: "cef_test",
              bounds: { x: previous.left, y: top, w: right - left, h: bottom - top } });
            if (native.x + native.w !== right) failures.push({ step, i, native, right });
          }
          const band = box(".topband");
          const plate = parseFloat(getComputedStyle(shell, "::before").left);
          const nav = box(".bb-left").left;
          if (band.left !== left || band.right !== right || band.bottom !== top || plate !== left)
            failures.push({ step, i, left, band: band.left, plate });
          // The navigation folds around the traffic lights without reversing or jumping on mount/unmount.
          const delta = left - previous.left;
          const move = nav - previous.nav;
          if (nav < 80 || move < Math.min(0, delta) - 0.1 || move > Math.max(0, delta) + 0.1)
            failures.push({ step, i, left, nav, previous });
          previous = { left, nav };
          const sidebar = document.querySelector(".sidebar:not(.sheet)");
          if (sidebar && shell.classList.contains("sb-sliding")) {
            const opacity = Number(getComputedStyle(sidebar).opacity);
            if (opacity !== 1) failures.push({ step, i, edge, opacity });
          }
          for (const q of [".main", ".fl-slot", ".fl-host"]) {
            const r = box(q);
            if (!r || r.left !== left || r.top !== top || r.right !== right || r.bottom !== bottom) {
              failures.push({ step, i, q, left, top, right, bottom, actual: r?.toJSON() });
            }
          }
          if (i === 0 && step === "changeWidth") store.sidebarWidth.value = store.sidebarWidth.value === 320 ? 200 : 320;
          if (i === 2 && step === "reverse") window.toggle();
          if (i >= 3 && !shell.classList.contains("sb-sliding")) break;
        }
        await new Promise(requestAnimationFrame);
        const expected = store.sidebarMode.value === "hidden" ? 3 : store.sidebarWidth.value;
        if (shell.classList.contains("sb-sliding") || box(".fl-host").left !== expected || native?.x !== expected || rendered?.x !== expected) failures.push({ step, expected, native });
      }
      store.sidebarToggleStyle.value = "instant";
      for (let i = 0; i < 12; i++) {
        const before = box(".main").left;
        const signal = ticket => window.dispatchEvent(new CustomEvent("mini:cef-prepared", {detail: ticket}));
        request = undefined;
        window.toggle();
        if (!request || request.bounds.x + request.bounds.w !== right) throw Error("missing preflight");
        signal(request.ticket - 1);
        await new Promise(requestAnimationFrame);
        if (box(".main").left !== before || native.x !== before) throw Error("early Instant move");
        if (i % 4 === 0) {
          window.toggle();
          signal(request.ticket);
          await new Promise(requestAnimationFrame);
          if (box(".main").left !== before || native.x !== before) throw Error("cancelled Instant move");
          continue;
        }
        if (i === 11) await new Promise(resolve => setTimeout(resolve, 150));
        else signal(request.ticket);
        await new Promise(requestAnimationFrame);
        frames++;
        const pane = box(".main");
        if (pane.left === before || pane.right !== right || box(".fl-host").left !== pane.left ||
            request.bounds.x !== pane.left || prepared?.x !== pane.left || native.x !== pane.left ||
            native.x + native.w !== right || shell.classList.contains("sb-sliding"))
          failures.push({ step: "instant", i, before, request, prepared, native, actual: pane.toJSON() });
      }
      store.sidebarToggleStyle.value = "slide";
      window.__MINI__.desktop = false;
      return { frames, failures };
    });
    assert.deepEqual(result.failures.slice(0, 5), []);
    console.log(width, result.frames, "frames checked");
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
