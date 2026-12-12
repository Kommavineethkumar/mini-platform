// Browser launch for the visual gate: a Playwright WebKit (or Chromium) context with the desktop `window.__MINI__` setup
// injected, so the shell renders as it does in the macOS app, pointed at a throwaway Mini host (runtime.json of its profile).
import { chromium, webkit } from "playwright-core";
import fs from "node:fs";
import { chromePath } from "../../chrome-path.mjs";

export function readRuntime(rtPath) {
  const rt = JSON.parse(fs.readFileSync(rtPath, "utf8"));
  return { ...rt, base: `http://127.0.0.1:${rt.port}` };
}

export async function launchBrowser(engine = "webkit") {
  if (engine === "webkit") return webkit.launch({ headless: true });
  const executablePath = process.env.CHROME_PATH || chromePath();
  return chromium.launch({ executablePath, headless: true, args: ["--no-sandbox", "--hide-scrollbars=false"] });
}

/**
 * A fresh context: viewport, scheme, scale, reduced motion, and localStorage seeded before the first script runs. Seeding
 * happens once per context (sessionStorage flag) so a reload keeps what the shell itself wrote afterwards.
 */
export async function newContext(browser, rt, { w, h, scheme = "light", dsf = 1, reducedMotion = "no-preference", ls = {} }) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: scheme, deviceScaleFactor: dsf, reducedMotion });
  await ctx.addInitScript(({ token, hostUrl, ls }) => {
    window.__MINI__ = Object.freeze({ token, hostUrl, desktop: true, platform: "macos", vibrant: false, windowId: "main", windows: true, stageResize: true, runtimeId: "r1", environment: Object.freeze({ id: "local", name: "This Mac" }) });
    window.ipc = { postMessage() {} };
    try {
      if (!sessionStorage.getItem("__gateSeeded")) {
        for (const [k, v] of Object.entries(ls)) { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); }
        sessionStorage.setItem("__gateSeeded", "1");
      }
    } catch {}
    const add = () => { const el = document.documentElement; if (!el) return false; el.classList.add("mini-desktop", "mini-macos"); return true; };
    if (!add()) { const o = new MutationObserver(() => { if (add()) o.disconnect(); }); o.observe(document, { childList: true }); }
  }, { token: rt.shellToken, hostUrl: rt.base, ls });
  return ctx;
}
