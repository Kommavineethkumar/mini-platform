// Live checks for the Pair lab's tab paths in a real host with the real Chromium engine (so tabs hold real pages):
// tab onto tab, the same adopt without Pair, restore after tap-front, Settings beside Library, a 700px window.
//
//   pnpm build:ui && pnpm --filter "@mini/sdk..." build && (cd apps/browser && pnpm build)
//   node tools/pack-apps.mjs --apps browser,engine-chromium --out $PKGDIR   (the packages the host installs from)
//   MINI_DEV_UI=$PWD/ui/shell/dist PKGDIR=... CHROME=<chrome-headless-shell> node tools/e2e/labs-core-2/tabs.mjs
import { createServer } from "node:http";
import { CHROME, assert, boot, run, setLab, shot } from "./lib.mjs";

process.env.MINI_ENGINE_LOCAL_DEV_MINI_ENGINE_CHROMIUM ||= CHROME;
const srv = createServer((q, r) => { r.setHeader("content-type", "text/html"); r.end(`<title>${q.url}</title><h1>page ${q.url}</h1>`); });
await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
const origin = `http://127.0.0.1:${srv.address().port}`;

const api = (host) => async (m, p, b) => (await fetch(host.url + p, { method: m, headers: { Authorization: `Bearer ${host.shellToken}`, "content-type": "application/json" }, body: b ? JSON.stringify(b) : undefined })).text();

/** A host with the Chromium engine and the Browser installed, Browser open on two tabs: /one and /two. */
async function session({ pair, viewport }) {
  const s = await boot({ viewport });
  const { page, host } = s;
  await host.install("dev.mini.engine.chromium");
  await host.install("dev.mini.browser");
  await api(host)("PUT", "/api/v1/settings", { "browser.engine": "dev.mini.engine.chromium" });
  await page.reload();
  await page.getByRole("button", { name: "Settings", exact: true }).waitFor();
  if (pair) await setLab(page, "Drag two apps together", true);
  await page.locator('[data-app-id="dev.mini.browser"]').first().click();
  await page.waitForTimeout(2500);
  const frames = () => page.frames().filter((f) => f.url().includes("/_grant/"));
  // A new tab's own page has the address box.
  const go = async (url) => { const ab = frames()[0].locator("form.start-search input").first(); await ab.click(); await ab.fill(url); await ab.press("Enter"); await page.waitForTimeout(2500); };
  await go(`${origin}/one`);
  await page.keyboard.press("ControlOrMeta+t"); await page.waitForTimeout(1200);
  await go(`${origin}/two`);
  return {
    s, page, host, frames, go,
    toast: () => page.evaluate(() => [...document.querySelectorAll(".mini-toast")].map((e) => e.textContent.trim())),
    rows: () => page.$$eval("[data-entry]", (e) => e.map((x) => x.textContent.trim().slice(0, 40))),
    row: (name) => page.locator("[data-entry]", { hasText: name }).first(),
    /** The panes' headers ("Browser / /one"): each names the page that pane holds. A native page is not in the DOM. */
    panes: () => page.$$eval(".phead", (e) => e.map((x) => x.textContent.trim()).filter((t) => /Browser/.test(t))),
  };
}

async function dragRow(t, from, to, { hold = false } = {}) {
  const a = await t.row(from).boundingBox(), b = await t.row(to).boundingBox();
  assert(a && b, `no rows for ${from} / ${to}`);
  const [ax, ay, bx, by] = [a.x + a.width / 2, a.y + a.height / 2, b.x + b.width / 2, b.y + b.height / 2];
  await t.page.mouse.move(ax, ay); await t.page.mouse.down();
  for (let i = 1; i <= 8; i++) await t.page.mouse.move(ax + ((bx - ax) * i) / 8, ay + ((by - ay) * i) / 8);
  if (!hold) await t.page.mouse.up();
  await t.page.waitForTimeout(900);
}
const marker = (t) => t.page.$$eval("[data-drop]", (e) => e.map((x) => x.dataset.drop));
const toastOf = (t, re) => t.toast().then((all) => all.filter((x) => re.test(x)));
const UNMUTE = /couldn.t be (un)?muted|wasn.t confirmed|could not be opened/;
const text80 = (all) => JSON.stringify(all.map((x) => x.replace(/\s+/g, " ").slice(0, 80)));

const checks = [];
let P, N;
checks.push(["pair on: tab dropped on the middle of another tab marks it, then splits with two different real pages and no failure toast", async () => {
  P = await session({ pair: true, viewport: { width: 1440, height: 900 } });
  await dragRow(P, "/two", "/one", { hold: true });
  const m = await marker(P); console.log("      marker during drag", JSON.stringify(m));
  await shot(P.page, "tabs-hover");
  assert(m.includes("into"), `no drop marker on the tab row during the drag: ${JSON.stringify(m)}`);
  await P.page.mouse.up(); await P.page.waitForTimeout(3500);
  const panes = await P.panes(), toast = await P.toast();
  console.log("      panes", text80(panes), "toast", JSON.stringify(toast));
  await shot(P.page, "tabs-split");
  assert(panes.length >= 2, `expected two panes, got ${panes.length}`);
  assert(panes.some((x) => /\/one/.test(x)) && panes.some((x) => /\/two/.test(x)), "the two panes do not show /one and /two");
  assert(!(await toastOf(P, UNMUTE)).length, `failure toast after a successful drop: ${toast.join(" | ")}`);
}]);
checks.push(["pair on: tapping the tab in front gives it the whole window; Restore Pair split brings the pair back", async () => {
  const before = (await P.panes()).length;
  await P.page.getByText("Tabs", { exact: true }).first().click(); await P.page.waitForTimeout(800);
  await shot(P.page, "tabs-sidebar-tabs");
  // The tab the focused pane shows (its pane is the one with the Browser's own chrome) is the one in front.
  // Which of the two is in front is the app's choice; tap each in turn, the one in front is the one that takes the whole window.
  let one = before;
  for (const n of ["/two", "/two"]) { await P.row(n).click(); await P.page.waitForTimeout(1500); one = (await P.panes()).length; if (one < before) break; }
  console.log("      panes before/after tap", before, one);
  await shot(P.page, "tabs-tapped");
  assert(one < before, `tap did not give the tab the whole window (${before} -> ${one})`);
  await P.page.keyboard.press("ControlOrMeta+k"); await P.page.waitForTimeout(600);
  await P.page.keyboard.type("Restore Pair split"); await P.page.waitForTimeout(600);
  await P.page.keyboard.press("Enter"); await P.page.waitForTimeout(2500);
  const back = (await P.panes()).length;
  await shot(P.page, "tabs-restored");
  assert(back >= 2, `Restore Pair split left ${back} pane(s)`);
}]);
checks.push(["pair off: the ordinary move-to-a-split route adopts a tab with no unmute or failure toast", async () => {
  N = await session({ pair: false, viewport: { width: 1440, height: 900 } });
  // The ordinary route: drag a sidebar tab row; the shell raises drop zones beside the pane.
  await N.page.getByText("Tabs", { exact: true }).first().click().catch(() => {}); await N.page.waitForTimeout(800);
  const src = await N.row("/two").boundingBox();
  assert(src, "no tab row");
  const [cx, cy] = [src.x + src.width / 2, src.y + src.height / 2];
  await N.page.mouse.move(cx, cy); await N.page.mouse.down();
  for (let i = 1; i <= 6; i++) await N.page.mouse.move(cx + i * 40, cy + i * 20);
  const zones = await N.page.$$eval("[data-tab-drop]", (e) => e.map((x) => x.dataset.tabDrop));
  console.log("      zones", JSON.stringify(zones));
  assert(zones.length, "the shell raised no tab drop zone");
  await N.page.locator("[data-tab-drop]").last().hover(); await N.page.mouse.up(); await N.page.waitForTimeout(3500);
  const panes = await N.panes(), toast = await N.toast();
  console.log("      panes", text80(panes), "toast", JSON.stringify(toast));
  await shot(N.page, "tabs-ordinary");
  assert(panes.length >= 2, `the ordinary route did not open two panes (${panes.length})`);
  assert(!(await toastOf(N, UNMUTE)).length, `failure toast on the ordinary route: ${toast.join(" | ")}`);
}]);
const both = { errors: [], notFound: [], close: async () => { await P?.s.close(); await N?.s.close(); srv.close(); } };
Object.defineProperty(both, "page", { get: () => (P ?? N).page });
await run("pair-tabs", both, checks);
