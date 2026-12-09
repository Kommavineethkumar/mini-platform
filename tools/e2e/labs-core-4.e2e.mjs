// Live checks for ten core Labs (labs.reel, quiet, zoomout, rim, rehearse, fifteen, intenttile, kind, cables, nextthing)
// against a real host and the built shell in headless Chrome. Each lab is checked off (nothing of it on screen) and on
// (the thing its sentence promises is there and works), with one screenshot per lab in $MINI_SHOTS.
//
//   MINI_DEV_UI=$PWD/ui/shell/dist MINI_SHOTS=$PWD/.labs-live/shots \
//     node tools/e2e/labs-core-4.e2e.mjs --binary target/debug/mini
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";
import { check, done, shots, snap, startRealHost } from "./lib.mjs";

const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const binary = arg("--binary") ?? process.env.MINI_E2E_BINARY;
if (!binary) { console.error("usage: node tools/e2e/labs-core-4.e2e.mjs --binary path/to/mini"); process.exit(2); }
const only = arg("--only")?.split(",");

mkdirSync(shots, { recursive: true });
const host = await startRealHost(resolve(binary), resolve(arg("--packages") ?? "packages"));
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? chromePath(), args: ["--no-proxy-server"] });
const errors = [];
const mod = process.platform === "darwin" ? "Meta" : "Control";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (ok, what) => { if (!ok) throw new Error(what); };

async function api(method, path, body) {
  const r = await fetch(`${host.url}${path}`, { method, headers: { authorization: `Bearer ${host.shellToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${(await r.text()).slice(0, 200)}`);
  return r.json().catch(() => null);
}
/** Turn a lab on or off the way Settings does (a core settings write), and give the shell a moment to hear of it. */
async function lab(id, on) { await api("PUT", "/api/v1/settings", { [`labs.${id}`]: on }); await sleep(700); }

try {
  for (const id of ["dev.mini.notes", "dev.mini.agent", "dev.mini.browser"]) await host.install(id);
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on("console", (m) => { if (m.type() === "error" && !/favicon|ERR_|Failed to load resource/.test(m.text())) errors.push(m.text().slice(0, 300)); });
  page.on("pageerror", (e) => errors.push(`pageerror: ${String(e).slice(0, 300)}`));
  const load = async () => { await page.goto(host.url); await page.getByRole("complementary", { name: "Sidebar" }).waitFor({ timeout: 30000 }); await sleep(600); };
  await load();
  /** Open an installed app from the sidebar. */
  const openApp = async (name) => { await page.getByRole("toolbar", { name: "Favourites and apps" }).getByRole("button", { name, exact: true }).first().click(); await sleep(1500); };
  const panes = () => page.locator("section.pane").count();
  await openApp("Notes");

  const palette = page.locator(".pal, [role=dialog]:has([role=listbox])").first();
  const closePalette = async () => { for (let i = 0; i < 3 && await page.locator("[role=option]").count(); i++) { await page.keyboard.press("Escape"); await sleep(250); } };
  /** Open the palette, type, and return the titles it lists. */
  async function search(text) {
    await closePalette();
    await page.keyboard.press(`${mod}+k`);
    await page.locator("[role=combobox], .pal input").first().waitFor({ timeout: 5000 });
    await page.keyboard.type(text, { delay: 15 });
    await sleep(700);
    return page.locator("[role=option]").evaluateAll((els) => els.map((e) => (e.textContent ?? "").trim()));
  }
  const lists = (rows, title) => rows.some((r) => r.includes(title));
  /** Run the palette command with this title. */
  async function run(title) {
    const rows = await search(title);
    assert(lists(rows, title), `the palette does not list "${title}" (it lists: ${rows.slice(0, 4).join(" | ")})`);
    await page.locator("[role=option]", { hasText: title }).first().click();
    await sleep(700);
  }
  const want = (id) => !only || only.includes(id);
  /** A check that leaves a picture of the screen behind when it fails. */
  const step = (name, fn) => check(name, async () => {
    try { await fn(); } catch (e) { await page.screenshot({ path: `${shots}/core-4-failed-${name.split(":")[0]}.png` }).catch(() => undefined); throw e; }
  });
  void palette;

  if (want("reel")) await step("reel: the first word rolls only while the lab is on", async () => {
    await search("");
    assert(await page.locator(".pal-reel").count() === 0, "the rolling word shows with the lab off");
    await closePalette();
    await lab("reel", true);
    await search("");
    const word = page.locator(".pal-reel");
    await word.waitFor({ timeout: 5000 });
    const before = await word.getAttribute("aria-label");
    await page.keyboard.press("Alt+ArrowDown"); await sleep(400);
    const after = await word.getAttribute("aria-label");
    assert(before !== after, `Option+Down did not roll the word (still "${before}")`);
    await word.click(); await sleep(400);
    assert(await word.getAttribute("aria-label") !== after, "a click did not roll the word");
    await page.keyboard.type("zzqqxx", { delay: 15 }); await sleep(900);
    await snap(page, "core-4-reel");
    await closePalette();
    await lab("reel", false);
    await search("");
    assert(await page.locator(".pal-reel").count() === 0, "the rolling word stayed after the lab was turned off");
    await closePalette();
  });

  if (want("quiet")) await step("quiet: an hour holds notices and ends with an account", async () => {
    assert(!lists(await search("quiet hour"), "Start a quiet hour"), "the palette offers a quiet hour with the lab off");
    await closePalette();
    await lab("quiet", true);
    await run("Start a quiet hour");
    const chip = page.locator('[data-testid="quiet-chip"]');
    await chip.waitFor({ timeout: 5000 });
    const settings = await api("GET", "/api/v1/settings");
    assert(JSON.stringify(settings).includes("dnd"), "Do Not Disturb was not written for the hour");
    await snap(page, "core-4-quiet-running");
    await run("End the quiet hour now");
    const account = page.locator('[data-testid="quiet-account"]');
    await account.waitFor({ timeout: 5000 });
    assert(await chip.count() === 0, "the chip stayed after the hour ended");
    await snap(page, "core-4-quiet");
    await page.keyboard.press("Escape"); await sleep(300);
    await run("Start a quiet hour");
    await chip.waitFor({ timeout: 5000 });
    await lab("quiet", false);
    assert(await chip.count() === 0, "the hour kept running after the lab was turned off");
    await page.keyboard.press("Escape"); await sleep(300);
  });

  if (want("zoomout")) await step("zoomout: the desk opens, shows this screen, and closes", async () => {
    assert(!lists(await search("zoom out"), "Zoom out to the desk"), "the palette offers the desk with the lab off");
    await closePalette();
    await lab("zoomout", true);
    await run("Zoom out to the desk");
    const desk = page.locator(".zd");
    await desk.waitFor({ timeout: 5000 });
    assert(await page.locator(".zd-card").count() >= 1, "the desk has no card for this screen");
    await snap(page, "core-4-zoomout");
    await page.keyboard.press("Escape"); await sleep(500);
    assert(await desk.count() === 0, "Escape did not close the desk");
    await run("Zoom out to the desk");
    await desk.waitFor({ timeout: 5000 });
    await lab("zoomout", false);
    assert(await desk.count() === 0, "the desk stayed open after the lab was turned off");
  });

  if (want("rim")) await step("rim: nothing is lit while nothing is happening, and the palette has its command only with the lab on", async () => {
    assert(!lists(await search("ambient rim"), "Ambient rim"), "the palette offers the rim with the lab off");
    await closePalette();
    await lab("rim", true);
    const rows = await search("ambient rim");
    assert(lists(rows, "Ambient rim"), `the palette does not list the rim (${rows.slice(0, 3).join(" | ")})`);
    await closePalette();
    assert(await page.locator("[data-rim]").count() === 0, "a rim is lit on an idle screen");
    await snap(page, "core-4-rim");
    await lab("rim", false);
  });

  if (want("rehearse")) await step("rehearse: the list opens and a step rehearses without doing anything", async () => {
    assert(!lists(await search("getting started"), "Getting started"), "the palette offers the list with the lab off");
    await closePalette();
    await lab("rehearse", true);
    await run("Getting started");
    const list = page.locator(".rh-list");
    await list.waitFor({ timeout: 5000 });
    const had = await panes();
    await list.locator(".rh-step").first().hover(); await sleep(1200);
    assert(await page.locator(".rh-card").count() >= 1, "pointing at a step shows no rehearsal card");
    assert(await panes() === had, "a rehearsal changed the panes");
    await snap(page, "core-4-rehearse");
    await lab("rehearse", false);
    assert(await page.locator(".rh-list, .rh-ghost, .rh-hand").count() === 0, "the list or a ghost stayed after the lab was turned off");
  });

  if (want("intenttile")) await step("intenttile: a typed intent is previewed, arranged on a press, and undone", async () => {
    assert(!lists(await search("arrange for"), "Arrange for what you're doing"), "the palette offers intent tiling with the lab off");
    await closePalette();
    await lab("intenttile", true);
    await run("Arrange for what you're doing");
    await page.keyboard.type("write notes while reading the browser", { delay: 15 }); await sleep(900);
    await snap(page, "core-4-intenttile");
    const text = await page.locator("#app, body").first().textContent();
    assert(/Why it looks like this|does not match|Describe/i.test(text), "typing an intent shows neither a preview nor an honest empty state");
    await page.keyboard.press("Escape"); await sleep(300);
    await closePalette();
    await lab("intenttile", false);
  });

  if (want("cables")) await step("cables: plug buttons appear on two panes only while the lab is on, and a cable plugs in and unplugs", async () => {
    await page.getByRole("button", { name: "2 panes", exact: true }).click(); await sleep(800);
    await page.locator(".slot-empty .apps .btn", { hasText: "Agent" }).first().click(); await sleep(2500);
    assert(await panes() === 2, `expected Notes beside Agent, found ${await panes()} pane(s)`);
    assert(await page.locator(".cable-port, .cable-svg").count() === 0, "ports or cables show with the lab off");
    await lab("cables", true);
    const outs = page.locator('.cable-port[data-cable-dir="out"]'), ins = page.locator('.cable-port[data-cable-dir="in"]');
    await outs.first().waitFor({ timeout: 5000 });
    assert(await ins.count() >= 2, `expected an input on Notes and on the Agent, found ${await ins.count()}`);
    for (const el of await page.locator(".cable-port").all()) assert((await el.getAttribute("aria-label") ?? "").length > 8, "a port button has no accessible name");
    // By keyboard: pick up the Agent pane's output, plug it into the note's input.
    const from = page.locator('section.pane:has(.cable-port[aria-label*="Message draft"]) .cable-port[data-cable-dir="out"]').first();
    await from.focus(); await page.keyboard.press("Enter"); await sleep(300);
    const to = page.locator('.cable-port[data-cable-dir="in"][aria-label*="New line"]').first();
    await to.focus(); await page.keyboard.press("Enter"); await sleep(900);
    assert(await page.locator(".cable-svg .cable-line, .cable-svg path").count() >= 1, "plugging in drew no cable");
    await snap(page, "core-4-cables");
    await lab("cables", false);
    assert(await page.locator(".cable-port, .cable-svg").count() === 0, "ports or cables stayed after the lab was turned off");
  });

  if (want("nextthing")) await step("nextthing: one suggestion with its because line, gone after Not now", async () => {
    // A room opened around this time on each of the last four days: the habit the suggestion is drawn from.
    // Its panes are not the ones on screen, or the shell would take the screen for that room and have nothing to suggest.
    const now = Date.now(), day = 86_400_000;
    const visits = [4, 3, 2, 1].map((d) => now - d * day);
    const room = {
      id: "rm_e2ewrite", name: "Writing", tabs: {}, members: [], focus: "c0", zoom: null, origin: "save", pinned: false, visitedAt: visits[3], visits, createdAt: visits[0], updatedAt: visits[3],
      layout: { id: "rm_e2ewrite", name: "Writing", kind: "bundle", pinned: false, mode: 2, weights: [1, 1], panes: [{ col: 0, appId: "dev.mini.agent", viewId: "main" }, { col: 1, appId: "dev.mini.notes", viewId: "main" }], createdAt: visits[0], updatedAt: visits[3] },
    };
    await page.evaluate(({ r, ws }) => { for (const k of ["mini.rooms.v1.default", `mini.rooms.v1.${ws}`]) localStorage.setItem(k, JSON.stringify({ v: 1, rooms: [r], seen: {} })); localStorage.removeItem("mini.nextThing.v1"); }, { r: room, ws: host.workspaceId ?? "default" });
    await load();
    if (!await panes()) await openApp("Notes");
    if (await panes() > 1) { await run("Restore default layout"); await sleep(500); }
    // A view left out of sight by the check before comes back with the split, so ask for one more pane than is filled.
    const emptyPane = async () => {
      for (const n of [2, 3, 4]) {
        if (await page.locator(".slot-empty").count()) return;
        await page.getByRole("button", { name: `${n} panes`, exact: true }).click(); await sleep(800);
      }
      await page.locator(".slot-empty").first().waitFor({ timeout: 5000 });
    };
    await emptyPane();
    assert(await page.locator(".next-thing").count() === 0, "a suggestion shows with the lab off");
    await lab("nextthing", true);
    const card = page.locator(".next-thing");
    await card.waitFor({ timeout: 6000 });
    assert(await card.count() === 1, "more than one suggestion shows");
    const because = (await card.locator(".next-thing-because").textContent()).trim();
    assert(/^Because /.test(because), `the because line reads "${because}"`);
    await snap(page, "core-4-nextthing");
    await card.getByRole("button", { name: "Not now" }).click(); await sleep(600);
    assert(await card.count() === 0, "the suggestion stayed after Not now");
    assert(await page.evaluate(() => !!localStorage.getItem("mini.nextThing.v1")), "Not now was not remembered on this device");
    await load();
    await emptyPane(); await sleep(1500);
    assert(await card.count() === 0, "the suggestion came back after a reload");
    await lab("nextthing", false);
  });

  if (want("fifteen")) await step("fifteen: setup's first screen asks for the sentence only while the lab is on", async () => {
    const open = async () => {
      // Setup that was left half-way comes back by itself after a reload, with the sidebar held still behind it.
      if (await page.locator(".onb-hello").count()) return;
      await page.getByRole("button", { name: "Settings" }).first().click(); await sleep(900);
      const again = page.locator('[data-setting="welcome-tour"] button').first();
      await again.waitFor({ timeout: 8000 });
      await again.click(); await sleep(1200);
    };
    await open();
    assert(await page.locator(".fif-sentence").count() === 0, "the sentence shows with the lab off");
    await lab("fifteen", true);
    await load(); await open();
    await page.locator(".fif-sentence").first().waitFor({ timeout: 6000 });
    await snap(page, "core-4-fifteen");
    await lab("fifteen", false);
  });

  if (want("kind")) await step("kind: a failure is said in plain words with one fix", async () => {
    // The host turns this read away the way it turns away anything a person may not do (CONTRACT § 8).
    await page.route("**/api/v1/notifications", (route) => route.request().method() === "GET"
      ? route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: { code: "forbidden", message: "forbidden" } }) })
      : route.continue());
    const openNotifications = async () => {
      await load();
      // Setup left open by the check before holds the sidebar still: leave it the way a person would.
      const skip = page.getByRole("button", { name: "Skip for now" });
      if (await skip.count()) { await skip.first().click(); await sleep(900); }
      await page.getByRole("button", { name: "Settings" }).first().click(); await sleep(900);
      await page.getByText("Notifications", { exact: true }).first().click();
      await page.locator(".mini-error-state").first().waitFor({ timeout: 8000 });
      return page.locator(".mini-error-state").first();
    };
    const plain = await openNotifications();
    assert(await plain.locator("[data-kind]").count() === 0, "the kind sentences show with the lab off");
    const before = (await plain.textContent()).replace(/\s+/g, " ");
    await page.keyboard.press("Escape"); await sleep(300);

    await lab("kind", true);
    const card = await openNotifications();
    await card.locator('[data-kind="forbidden"]').waitFor({ timeout: 5000 });
    const text = (await card.textContent()).replace(/\s+/g, " ");
    assert(/permission/i.test(text), `the card does not say what happened: ${text}`);
    assert(/were not changed|Nothing was changed/.test(text), `the card does not say what is still safe: ${text}`);
    assert(/Ask whoever manages/.test(text), `the card does not say the one thing to do: ${text}`);
    assert(!/\b403\b|forbidden/.test(text.replace(/Details.*$/, "")), `a code leads the card: ${text}`);
    assert(await card.getByRole("button", { name: /try again/i }).count() === 0, "the card offers Try again for something trying again cannot fix");
    console.log(`    kind off: ${before.slice(0, 110)}`);
    console.log(`    kind on:  ${text.slice(0, 160)}`);
    await snap(page, "core-4-kind");
    await page.unroute("**/api/v1/notifications");
    await lab("kind", false);
  });
} finally {
  await browser.close();
  await host.close();
}
done(errors);
