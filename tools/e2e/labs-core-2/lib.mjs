// Shared helpers for the core-2 live Labs checks: a real `mini serve` host, the built shell, headless Chrome.
// Run from the repo root after `pnpm build:ui`: MINI_DEV_UI=$PWD/ui/shell/dist node tools/e2e/labs-core-2.e2e.mjs [flag ...]
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "playwright-core";
import { chromePath } from "../../chrome-path.mjs";
import { openLabsTab, openSettingsTab, startRealHost } from "../lib.mjs";

export const SHOTS = process.env.MINI_SHOTS ?? join(tmpdir(), "mini-labs-core-2-shots");
mkdirSync(SHOTS, { recursive: true });
const BINARY = process.env.MINI_E2E_BINARY ?? join(process.env.HOME, ".cache/mini-labs-verify-bin/mini");

// The browser every live check drives. The managed Google Chrome in /Applications quits about 32 seconds after a
// headless launch on this machine, so it is never used here: `CHROME` when set, else Playwright's headless shell,
// else whatever tools/chrome-path.mjs finds (a Chrome for Testing).
const HEADLESS_SHELL = join(process.env.HOME, "Library/Caches/ms-playwright/chromium_headless_shell-1254/chrome-headless-shell-mac-arm64/chrome-headless-shell");
export const CHROME = process.env.CHROME || (existsSync(HEADLESS_SHELL) ? HEADLESS_SHELL : chromePath());
if (CHROME.startsWith("/Applications/Google Chrome.app")) throw new Error("refusing the managed Google Chrome: it quits 32s after a headless launch. Set CHROME to the Playwright headless shell.");

/** Boots a host and a page past onboarding. `errors` collects console errors and uncaught page errors. */
export async function boot({ viewport = { width: 1440, height: 900 }, permissions = [] } = {}) {
  if (!process.env.MINI_DEV_UI) throw new Error("set MINI_DEV_UI=$PWD/ui/shell/dist so the host serves this worktree's shell");
  const host = await startRealHost(BINARY, process.env.PKGDIR || undefined);
  const browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox", "--no-proxy-server"] });
  const started = Date.now();
  browser.on("disconnected", () => { if (!closing) console.log(`FAIL  the browser went away by itself ${Math.round((Date.now() - started) / 1000)}s after launch; nothing after this line was checked`); });
  let closing = false;
  const context = await browser.newContext({ viewport });
  if (permissions.length) await context.grantPermissions(permissions, { origin: host.url });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  const notFound = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("response", (r) => { if (r.status() === 404) notFound.push(r.url().replace(host.url, "")); });
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const text = m.text();
    // A 404 is logged by Chrome without its address; `notFound` has the addresses and is reported apart.
    if (/Failed to load resource: the server responded with a status of 404/.test(text)) return;
    errors.push(`console: ${text.slice(0, 300)}`);
  });
  await page.goto(host.url);
  await skipOnboarding(page);
  const close = async () => { closing = true; await browser.close().catch(() => undefined); await host.close(); };
  return { host, browser, context, page, errors, notFound, close };
}

export async function skipOnboarding(page) {
  const skip = page.getByRole("button", { name: "Skip for now" });
  await page.getByRole("button", { name: "Settings", exact: true }).waitFor();
  if (await skip.count()) { await skip.click(); await skip.waitFor({ state: "detached" }); }
}

/** After Get: yes to each step until the press that installs. With one workspace of one's own there is one step (the review of
 *  what the app asks for, or the confirm); with more, "Who is this for?" and the confirm step come first. */
export async function installForMe(page) {
  const dialog = page.getByRole("dialog");
  const install = dialog.getByRole("button", { name: /^Install( and allow| for .+)?$/ }), next = dialog.getByRole("button", { name: "Continue", exact: true });
  for (let i = 0; i < 4; i++) {
    await install.or(next).first().waitFor();
    if (await install.count()) { await install.first().click(); return; }
    await next.first().click();
    await page.waitForTimeout(400);
  }
  throw new Error("the install window never offered Install");
}

export async function openLabs(page) {
  await openLabsTab(page);
  await page.getByRole("switch", { name: "Warn before web text is sent", exact: true }).last().waitFor();
  // The switches are drawn off and disabled until the saved settings arrive; reading one sooner reads nothing.
  await page.waitForFunction(() => { const s = document.querySelector('[role=switch][aria-label="Notices that wait while you read"]'); return !!s && !s.disabled; });
}

/** Settings › Privacy and data, with its folded "See what Mini keeps and what apps can reach" open. */
export async function openKept(page) {
  await openSettingsTab(page, "Privacy and security", "Privacy and data");
  const fold = page.getByText("See what Mini keeps and what apps can reach", { exact: true });
  await fold.waitFor();
  if (!await fold.evaluate((el) => !!el.closest("details")?.open)) await fold.click();
}

// A lab that is on is listed twice, under Turned on and in its group: the last one is the row in its group.
export const labSwitch = (page, name) => page.getByRole("switch", { name, exact: true }).last();
export const labIsOn = async (page, name) => (await labSwitch(page, name).getAttribute("aria-checked")) === "true";

/** Turns a lab on or off through the real Labs page, and waits for the switch to say so. */
export async function setLab(page, name, on) {
  await openLabs(page);
  const sw = labSwitch(page, name);
  if ((await sw.getAttribute("aria-checked")) !== String(on)) await sw.click();
  await page.waitForFunction(([n, want]) => [...document.querySelectorAll("[role=switch]")].some((s) => s.getAttribute("aria-label") === n && s.getAttribute("aria-checked") === want), [name, String(on)]);
}

/** Reloads the shell and waits until it is usable again. */
export async function reload(page) {
  await page.reload();
  await skipOnboarding(page);
}

export const shot = async (page, name) => { const path = join(SHOTS, `${name}.png`); await page.screenshot({ path }); return path; };

/** Runs named checks in order, prints one line each, and exits non-zero on any failure or any error seen in the page. */
/** Closes what a failed check left open (the command bar, a menu, a dialog), so one failure stays one failure. */
async function putAway(page) {
  const open = page.locator(".palette, button.mi, [role=dialog]:visible");
  for (let i = 0; i < 5 && await open.count(); i++) { await page.keyboard.press("Escape"); await page.waitForTimeout(250); }
}

export async function run(flag, session, checks) {
  let failed = 0;
  for (const [name, fn] of checks) {
    try { await fn(); console.log(`ok    ${flag}: ${name}`); }
    catch (e) { failed++; console.log(`FAIL  ${flag}: ${name}\n      ${String(e?.message ?? e).split("\n").slice(0, 4).join("\n      ")}`); await shot(session.page, `${flag}-FAIL-${failed}`).catch(() => undefined); await putAway(session.page).catch(() => undefined); }
  }
  const missing = [...new Set(session.notFound)];
  if (missing.length) console.log(`note  ${flag}: 404s seen: ${missing.slice(0, 8).join(", ")}${missing.length > 8 ? ` (+${missing.length - 8})` : ""}`);
  if (session.errors.length) { failed++; console.log(`FAIL  ${flag}: page errors\n      ${[...new Set(session.errors)].slice(0, 8).join("\n      ")}`); }
  await session.close();
  console.log(failed ? `${flag}: ${failed} failed` : `${flag}: live checks passed`);
  process.exit(failed ? 1 : 0);
}

export function assert(cond, message) { if (!cond) throw new Error(message); }

// The Library sits in the All apps launcher's footer; the sidebar footer keeps only Settings and the account.
// Opens it through the sidebar's All apps tile, or with ⌘⇧A when no app is installed yet (the tile is then absent).
export async function openLibrary(page) {
  const tile = page.locator(".sidebar .sb-allapps").first();
  if (await tile.isVisible().catch(() => false)) await tile.click();
  else await page.keyboard.press("ControlOrMeta+Shift+KeyA");
  await page.getByRole("dialog", { name: "All apps" }).getByRole("button", { name: "Library", exact: true }).click();
}
