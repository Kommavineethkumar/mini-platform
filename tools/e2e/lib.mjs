// Shared helpers for the headless-Chrome checks: start the dev host, open an app in the fake shell, drive and screenshot it.
import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { startDevHost } from "../dev-host/server.mjs";

export const shots = process.env.MINI_SHOTS ?? "/tmp/mini-sdk-shots";
mkdirSync(shots, { recursive: true });
const CHROME = process.env.CHROME ?? "/usr/bin/google-chrome";

export async function setup() {
  const host = await startDevHost({ port: 0 });
  const browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
  const errors = [];
  /** Open app view `app` in the fake shell. Returns { page, frame }. */
  async function open(app, { theme = "light", slot = "pane", w = 900, h = 580, params, view = "main" } = {}) {
    const page = await browser.newPage({ viewport: { width: w + 40, height: h + 160 }, deviceScaleFactor: Number(process.env.MINI_DSF ?? 1) });
    page.setDefaultTimeout(8000);
    page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") errors.push(`[${app}] ${m.type()}: ${m.text()}`); });
    page.on("pageerror", (e) => errors.push(`[${app}] pageerror: ${e.message}`));
    const q = new URLSearchParams({ app, theme, slot, w, h, view, ...(params ? { params: JSON.stringify(params) } : {}) });
    await page.goto(`${host.url}/shell?${q}`);
    const handle = await page.waitForSelector("#frame");
    const frame = await (await handle.elementHandle?.() ?? handle).contentFrame();
    await frame.waitForSelector("#app > *", { timeout: 8000 });
    return { page, frame };
  }
  return { host, browser, open, errors, close: async () => { await browser.close(); await host.close(); } };
}

// Let overlay animations finish before shooting: a screenshot taken mid-animation of a backdrop-filter overlay makes headless Chrome drop later mouse input.
export const snap = async (page, name) => { if (process.env.MINI_NOSNAP) return; await page.waitForTimeout(400); await page.screenshot({ path: join(shots, `${name}.png`) }); await page.waitForTimeout(100); };

let failed = 0;
export async function check(name, fn) {
  try { await fn(); console.log(`  ok   ${name}`); } catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.stack?.split("\n").slice(0, 4).join("\n       ") ?? e}`); }
}
export const done = (errors) => {
  if (errors?.length) { console.log("browser console problems:\n  " + [...new Set(errors)].join("\n  ")); failed++; }
  console.log(failed ? `\n${failed} failed` : "\nall passed");
  process.exit(failed ? 1 : 0);
};
