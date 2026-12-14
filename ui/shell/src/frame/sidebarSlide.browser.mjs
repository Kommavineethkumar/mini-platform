// Run from ui/shell with node ../../apps/editor/test/run-browser.mjs src/frame/sidebarSlide.browser.mjs
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
try {
  const page = await browser.newPage({ viewport: { width: 2016, height: 1114 } });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.route("**/apps/dev.mini.browser/**", route => route.fulfill({ contentType: "text/html", body: "<p>Page</p>" }));
  await page.route("**/api/v1/**", route => route.fulfill({ status: 404, json: {} }));
  await page.route("**/api/v1/dev/shell-token", route => route.fulfill({ json: { token: "lab" } }));
  await page.goto(process.env.TEST_BASE_URL + "/lab/band/index.html");
  await page.waitForSelector(".shell");
  await page.evaluate(async () => {
    const { store } = window.__lab;
    store.sidebarToggleStyle.value = "slide";
    store.hideSidebarOnCollapse.value = true;
    store.sidebarWidth.value = 276;
    store.sidebarCollapsed.value = store.sidebarHidden.value = false;
    store.layout.value = { mode: 1, items: [{ id: "b1", appId: "dev.mini.browser", viewId: "main", slot: "pane" }] };
    window.toggle = (await import("/src/frame/TopBand.tsx")).toggleSidebar;
  });
  await page.waitForSelector(".fl-host");
  for (const width of [2016, 1440, 1100]) {
    await page.setViewportSize({ width, height: 913 });
    await page.waitForFunction(() => document.querySelector(".fl-host").getBoundingClientRect().right === innerWidth - 3);
    const result = await page.evaluate(async () => {
      const { store } = window.__lab;
      const shell = document.querySelector(".shell");
      const box = q => document.querySelector(q)?.getBoundingClientRect();
      const { top, right, bottom } = box(".main");
      let frames = 0;
      const failures = [];
      for (const step of ["close", "changeWidth", "reverse", "close", "open", "reverse"]) {
        window.toggle();
        for (let i = 0; i < 90; i++) {
          await new Promise(requestAnimationFrame);
          frames++;
          const edge = box(".sidebar:not(.sheet)")?.right ?? 0;
          const left = Math.max(3, edge);
          const sidebar = document.querySelector(".sidebar:not(.sheet)");
          if (sidebar && shell.classList.contains("sb-sliding")) {
            const opacity = Number(getComputedStyle(sidebar).opacity);
            if (Math.abs(opacity - edge / sidebar.offsetWidth) > 0.001) failures.push({ step, i, edge, opacity });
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
        const expected = store.sidebarMode.value === "hidden" ? 3 : store.sidebarWidth.value;
        if (shell.classList.contains("sb-sliding") || box(".fl-host").left !== expected) failures.push({ step, expected });
      }
      return { frames, failures };
    });
    assert.deepEqual(result.failures, []);
    console.log(width, result.frames, "frames checked");
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
