// A set of pages that opens by itself, on the real host, shell and Browser: set up from a tab group's menu, opened as one group at its
// time without coming to the front; then with no Browser open, and after Mini was closed at the time. Pages are frames here, which load
// only what is shown; that a set loads before its time is in apps/browser/src/pageSets.test.ts.
// It waits for real minutes, so it takes about six. Set-up (CHROME, PACKAGES, a release host) is tools/performance/README.md's.
//
//   pnpm --filter @mini/sdk exec node ../../tools/e2e/browser-page-sets.e2e.mjs
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { CHROME, sleep, startHost } from "../performance/browser-frame-lib.mjs";

const SHOTS = process.env.SHOTS ?? tmpdir();
let failed = 0;
const check = (ok, what, detail) => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"}  ${what}${detail === undefined ? "" : `  ${JSON.stringify(detail)}`}`); };
const hits = {};
const COLORS = { stats: "#e8f1ff", news: "#fff4e0", calendar: "#eaf7ea", work: "#f4f4f4" };
const web = createServer((q, r) => {
  const name = q.url.slice(1).split("?")[0];
  if (!COLORS[name]) { r.statusCode = 404; r.end(); return; }
  hits[name] = [...(hits[name] ?? []), Date.now()];
  r.setHeader("content-type", "text/html");
  r.end(`<!doctype html><meta charset=utf-8><title>${name[0].toUpperCase()}${name.slice(1)}</title><body style="margin:40px;font:28px system-ui;background:${COLORS[name]}"><h1>${name}</h1><p>Loaded at ${new Date().toLocaleTimeString()}</p>`);
});
await new Promise((ok) => web.listen(0, "127.0.0.1", ok));
// A frame of another site gives no title, so each page has a name of its own to be told by.
const url = (name) => `http://${name}.localhost:${web.address().port}/${name}`;
const pad = (n) => String(n).padStart(2, "0");
const hm = (t) => { const d = new Date(t); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const day = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
/** A whole minute at least `s` seconds away. */
const minute = (s) => Math.ceil((Date.now() + s * 1000) / 60_000) * 60_000;

let h, browser, again, page0;
try {
  h = await startHost({ engine: false });
  const token = async () => (await h.api("POST", "/api/v1/apps/dev.mini.browser/token", { instance: "probe" })).body.token;
  const kv = async (op, args) => (await h.api("POST", `/api/v1/cap/storage.kv/${op}`, args, await token())).body;
  const state = async () => (await kv("get", { key: "browser.tabs" })).value;
  const until = async (what, fn, ms) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) { const v = await fn(); if (v) return v; } check(false, what); return undefined; };
  const invoke = (action, input) => h.api("POST", "/api/v1/actions/invoke", { action, input });

  browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 });
  page0 = page;
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));
  await page.goto(`${h.H}/`);
  await page.waitForSelector("aside.sidebar", { timeout: 20_000 });
  await page.click('button.app-btn[aria-label="Browser"]');
  await sleep(2500);
  for (const name of ["stats", "news", "calendar", "work"]) {
    for (let i = 0; i < 60 && (await invoke("browser.open.v1", { url: url(name) })).status !== 200; i++) await sleep(500);
    await until(`${name} is open`, () => hits[name], 20_000);
    await sleep(800);
  }
  const ids = Object.fromEntries((await state()).tabs.map((t) => [t.url.split("/").pop(), t.id]));
  await invoke("browser.tabs.group.v1", { groups: [{ name: "Morning", tabIds: [ids.stats, ids.news, ids.calendar] }] });
  await sleep(1500);

  // ---- set up, from the group's own menu
  const side = page.locator("aside.sidebar");
  // Group headings are in the sidebar's Groups view.
  await side.getByRole("button", { name: "Show everything" }).click();
  await side.getByRole("radio", { name: "Groups" }).click();
  const groupMenu = () => side.locator(".th-ghead", { hasText: "Morning" }).click({ button: "right" });
  await groupMenu();
  await sleep(300);
  await page.screenshot({ path: join(SHOTS, "page-sets-1-menu.png") });
  await page.getByRole("menuitem", { name: "Open at a set time…" }).click();
  const app = () => page.frames().find((f) => /dev\.mini\.browser/.test(f.url()));
  const dialog = app().getByRole("dialog");
  // After a picture, headless Chromium may hand a press to the frame's element instead of the page in it: such a press is made again.
  const press = async (name) => { for (let n = 0; n < 3; n++) { await dialog.getByRole("button", { name }).click(); if (await dialog.waitFor({ state: "hidden", timeout: 3_000 }).then(() => true, () => false)) return; } throw new Error(`${name} did not close the dialog`); };
  await dialog.waitFor({ timeout: 10_000 });
  await sleep(500);
  await page.screenshot({ path: join(SHOTS, "page-sets-2-dialog.png") });
  await page.emulateMedia({ colorScheme: "dark" });
  await sleep(500);
  await page.screenshot({ path: join(SHOTS, "page-sets-2-dialog-dark.png") });
  await page.emulateMedia({ colorScheme: "light" });
  await press("Set time");
  await until("the set is kept", async () => (await state()).sets?.length === 1, 5_000);

  // ---- close the group, then have it open in a minute, from the Browser's own menu: its pages get ready out of sight
  await groupMenu();
  await page.getByRole("menuitem", { name: "Close group" }).click();
  await until("the group closed", async () => (await state()).tabs.length === 1, 5_000);
  await page.getByTestId("band-more").first().click();
  await page.getByRole("menuitem", { name: "More…" }).click();
  await page.getByRole("menuitem", { name: /^Comes back by itself/ }).click();
  await sleep(300);
  await page.getByRole("menuitem", { name: /^Morning/ }).click();
  const at = minute(75);
  await dialog.getByLabel("Time", { exact: true }).fill(hm(at));
  await dialog.getByLabel("Repeat").click();
  await app().getByRole("option", { name: "Every day", exact: true }).click();
  await app().getByRole("listbox").waitFor({ state: "hidden" });
  await dialog.getByLabel("Starts").fill(day(at));
  await press("Save changes");
  await until("its tabs are ready before the time, out of sight", async () => (await state()).tabs.filter((t) => t.snoozedUntil).length === 3 && Date.now() < at, at - Date.now());
  const open = await until("the set opens", async () => { const s = await state(); return s.sets[0].opened && s; }, at - Date.now() + 65_000);
  const late = open.sets[0].opened.at - at;
  check(late >= 0 && late < 3_000, "it opened on time", { late });
  await page.getByText("Morning is ready: 3 pages").first().waitFor({ timeout: 5_000 }).then(() => check(true, "one notice says so"), () => check(false, "one notice says so"));
  await page.screenshot({ path: join(SHOTS, "page-sets-4-arrived.png") });
  check(open.activeId === ids.work, "the page in front stayed in front");
  check(open.tabs.filter((t) => t.group && !t.snoozedUntil).length === 3, "all three are in one group");
  // For who was away: it waits on the new tab page.
  await side.getByRole("button", { name: /^New tab/ }).first().click();
  await sleep(1000);
  await page.keyboard.press("Escape");
  const news = app().getByRole("button", { name: /3 pages are ready/ });
  await news.waitFor({ timeout: 5_000 }).then(() => check(true, "it waits on the new tab page"), () => check(false, "it waits on the new tab page"));
  await page.screenshot({ path: join(SHOTS, "page-sets-5-new-tab.png") });
  await news.click();
  await sleep(1500);
  await page.screenshot({ path: join(SHOTS, "page-sets-6-opened.png") });
  check(errors.length === 0, "no errors in the page", errors);

  // ---- with no Browser open
  await browser.close(); browser = undefined;
  const again1 = async (t, extra = {}) => { const s = await state(); s.sets[0] = { ...s.sets[0], when: { at: hm(t) }, day: day(t), ...extra }; delete s.sets[0].ready; await kv("set", { key: "browser.tabs", value: { ...s, tabs: s.tabs.filter((x) => !x.group), groups: [], rev: s.rev + 1 } }); };
  const t2 = minute(20);
  await again1(t2);
  const s2 = await until("it opens with no Browser open", async () => { const s = await state(); return s.sets[0].opened.at >= t2 && s; }, t2 - Date.now() + 70_000);
  check(s2?.tabs.filter((t) => t.group === s2.sets[0].id && !t.snoozedUntil).length === 3, "the three tabs are in the group", { late: s2 && s2.sets[0].opened.at - t2 });

  // ---- Mini closed at the time
  const t3 = minute(5);
  await again1(t3);
  const { spawnargs } = h.host;
  await new Promise((ok) => { h.host.once("exit", ok); h.host.kill("SIGINT"); });
  await sleep(t3 - Date.now() + 5_000);
  again = spawn(spawnargs[0], spawnargs.slice(1), { env: { ...process.env, MINI_HOME: join(h.tmp, "home"), MINI_KEYSTORE: "keyfile", RUST_LOG: "warn", MINI_ENGINE_LOCAL_DEV_MINI_ENGINE_CHROMIUM: CHROME, MINI_DEV_UI: process.env.MINI_DEV_UI ?? "" }, stdio: "ignore" });
  for (let i = 0; i < 100; i++) { try { await fetch(`${h.H}/api/v1/status`); break; } catch { await sleep(100); } }
  const { token: shell } = await (await fetch(`${h.H}/api/v1/dev/shell-token`)).json();
  const api = h.api;
  h.api = (m, p, b, tok) => api(m, p, b, tok ?? shell);
  const s3 = await until("it opens once Mini is back", async () => { const s = await state().catch(() => undefined); return s?.sets[0].opened.at >= t3 && s; }, 75_000);
  check(s3?.sets[0].day === day(t3 + 86_400_000), "once, and next time is tomorrow", s3?.sets[0].day);
} catch (e) {
  failed++;
  console.log(String(e?.message ?? e).split("\n")[0]);
  await page0?.screenshot({ path: join(SHOTS, "page-sets-failed.png") }).catch(() => {});
} finally {
  await browser?.close();
  if (again) { await new Promise((ok) => { again.once("exit", ok); again.kill("SIGINT"); }); }
  web.closeAllConnections(); web.close();
  await h?.stop();
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
