// Labs, group core-1, against the real host and the built shell: kin, point, paper, customs, touch, bar, premended,
// recall, seams and gravity. Each lab is switched from Settings > Labs as a person would, shown doing what its sentence
// says, shown gone when it is off, and shown to keep its switch over a reload. Build the shell and the apps first, then:
// MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile CHROME=/path/to/chrome \
// node tools/e2e/labs-core-1.e2e.mjs --binary target/debug/mini --packages-dir packages/.local
// LABS=kin,bar runs only those labs. Kin also needs packages/.local/dev.mini.engine.chromium.minipkg.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";
import { check as checkOnce, done, openLabsTab, openLibrary, setPanes, snap, startRealHost } from "./lib.mjs";

const arg = (key, fallback) => { const i = process.argv.indexOf(key); return i < 0 ? fallback : process.argv[i + 1]; };
const packages = resolve(arg("--packages-dir", "packages/.local"));
const only = (process.env.LABS ?? "").split(",").filter(Boolean);
const wants = (id) => !only.length || only.includes(id);
const MOD = process.platform === "darwin" ? "Meta" : "Control";
/** The ten labs of this group and the state a fresh profile starts them in. */
const DEFAULTS = { kin: true, point: true, paper: false, customs: false, touch: true, bar: true, premended: true, recall: false, seams: false, gravity: true };

// The Chromium engine the Browser draws pages with (kin's "opened from" needs a real page with a real link).
process.env.MINI_ENGINE_LOCAL_DEV_MINI_ENGINE_CHROMIUM ??= process.env.CHROME || chromePath();
/** Two pages on this machine: the first is one large link to the second. */
const site = createServer((req, res) => {
  const path = new URL(req.url ?? "/", "http://x").pathname;
  res.setHeader("content-type", "text/html");
  if (path === "/start") res.end('<!doctype html><title>Harbour start</title><body style="margin:0"><a href="/second" style="display:block;width:100vw;height:100vh;font-size:80px">Go to the second page</a>');
  else if (path === "/second") res.end("<!doctype html><title>Second quay</title><h1>Second quay</h1>");
  else { res.statusCode = 404; res.end("no"); }
});
await new Promise((ok) => site.listen(0, "127.0.0.1", ok));
const siteUrl = `http://localhost:${site.address().port}`;

const host = await startRealHost(resolve(arg("--binary", "target/debug/mini")), packages);
const api = async (method, path, body) => {
  const r = await fetch(host.url + path, { method, headers: { authorization: `Bearer ${host.shellToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  assert(r.ok, `${method} ${path}: ${r.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
};
const invoke = (action, input) => api("POST", "/api/v1/actions/invoke", { action, input, waitMs: 20000 });
const install = async (id) => {
  const r = await api("POST", "/api/v1/apps/install", { source: { kind: "file", path: resolve(packages, `${id}.minipkg`) } });
  if (r.status === "review") await api("POST", "/api/v1/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.filter((c) => !c.autoGranted).map((c) => c.id) });
};

const errors = [];
let browser;
try {
  for (const id of ["dev.mini.notes", "dev.mini.editor", "dev.mini.agent"]) await install(id);
  // Two pinned notes, one citing the other: the only kin a fresh profile can have without a page to browse.
  await invoke("notes.create.v1", { text: "Alpha plan\nthe first note carries the cargo words", pinned: true });
  await invoke("notes.create.v1", { text: "Beta follow up\nsee [[Alpha plan]] for the start", pinned: true });

  browser = await chromium.launch({ executablePath: process.env.CHROME || chromePath(), args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message.slice(0, 200)}`));
  // An app that is not installed has no settings to read (404): the Labs page asks every app-owned lab's app, so those are expected.
  // The other allowance is the pane frames' own policy at work: an app that focuses itself before the person has
  // touched it is refused and Chrome says so (shell-focus.e2e.mjs is the script that checks that policy).
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|focus-without-user-activation/.test(m.text())) errors.push(m.text().slice(0, 200)); });
  page.on("response", (r) => { if (r.status() >= 500) errors.push(`HTTP ${r.status()} ${r.url().replace(host.url, "")}`); });

  const settle = (ms = 500) => page.waitForTimeout(ms);
  const boot = async () => {
    await page.waitForSelector("aside.sidebar");
    await settle(800);
    const skip = page.getByRole("button", { name: "Skip for now" });
    if (await skip.count()) { await skip.click(); await settle(); }
  };
  const openApp = async (name) => { await page.locator(`button.app-btn[aria-label="${name}"]:visible`).first().click(); await settle(1500); };
  const openLabs = () => openLabsTab(page);
  const labSwitch = (id) => page.locator(`[data-setting="lab-${id}"] [role=switch]`);
  /** Flip one lab from the Labs page and wait for the switch to say so. */
  const setLab = async (id, on) => {
    await openLabs();
    if ((await labSwitch(id).getAttribute("aria-checked")) !== String(on)) await labSwitch(id).click();
    await page.waitForSelector(`[data-setting="lab-${id}"] [role=switch][aria-checked="${on}"]:not([disabled])`);
    await settle(300);
  };
  /** Reload, then say what the lab's switch reads. */
  const reloaded = async (id) => {
    await page.reload(); await boot(); await openLabs();
    return (await labSwitch(id).getAttribute("aria-checked")) === "true";
  };
  const palette = page.locator(".palette");
  const openPalette = async (query) => {
    await page.keyboard.press(`${MOD}+k`);
    await palette.waitFor();
    if (query) { await page.keyboard.type(query); await settle(600); }
  };
  const closePalette = async () => { for (let i = 0; i < 3 && await palette.count(); i++) { await page.keyboard.press("Escape"); await settle(250); } };
  const paletteTitles = () => palette.locator("button.pal-item span.a").allTextContents();
  /** The titles the palette offers for a query, then the palette closed again. */
  const offered = async (query) => { await openPalette(query); const t = await paletteTitles(); await closePalette(); return t; };
  const frameTitled = async (title) => {
    for (const f of page.frames()) if (f !== page.mainFrame() && await f.title().catch(() => "") === title) return f;
    throw new Error(`no app frame titled ${title}`);
  };
  const viewMenu = async () => {
    await page.getByRole("button", { name: "View options" }).first().click();
    await page.locator("button.mi").first().waitFor();
    // A long pane menu keeps the less-used rows (Pass this pane…, What crossed…) behind one More… row: open it, as a person would.
    const more = page.locator("button.mi", { hasText: /^More…$/ });
    if (await more.count()) await more.first().click();
    return page.locator("button.mi").allTextContents();
  };
  const sidebarLayout = async (name) => {
    await page.getByRole("button", { name: /Sidebar menu: layout/ }).click();
    await page.locator("button.mi", { hasText: /^Layout: / }).click();
    await page.locator("button.mi", { hasText: name }).first().click();
    await settle(900);
  };

  await page.goto(host.url);
  await boot();

  /** One check, starting from a clean window: what a failed one before it left open (the command bar, a menu, a dialog, no network) is
   *  put away first, so one failure stays one failure. */
  const check = (name, fn) => checkOnce(name, async () => {
    await context.setOffline(false);
    await page.bringToFront();
    const open = page.locator(".palette, button.mi, [role=dialog]:visible");
    for (let i = 0; i < 5 && await open.count(); i++) { await page.keyboard.press("Escape"); await settle(250); }
    try { await fn(); } catch (e) { await snap(page, `labs-core-1-failed-${name.split(/[ :]/)[0]}`).catch(() => undefined); throw e; }
  });

  await check("Labs page: the ten switches exist, can be used, and start as the registry says", async () => {
    await openLabs();
    for (const [id, on] of Object.entries(DEFAULTS)) {
      assert.equal(await labSwitch(id).count(), 1, `one switch for ${id}`);
      assert.equal(await labSwitch(id).isDisabled(), false, `${id} can be switched`);
      assert.equal(await labSwitch(id).getAttribute("aria-checked"), String(on), `${id} default`);
    }
    await snap(page, "labs-core-1-page");
  });

  // ---------------------------------------------------------------- gravity
  if (wants("gravity")) {
    // The Tabs lens shows its sort controls at eight rows. Add six independent rows to the two pinned notes.
    for (let i = 1; i <= 6; i++) await invoke("notes.create.v1", { text: `Gravity note ${i}`, pinned: true });
    const sort = page.locator('[role=radiogroup][aria-label="Sort tabs"]');
    const tabsLens = async () => { await openApp("Notes"); await page.getByRole("radiogroup", { name: "Sidebar view" }).getByRole("radio", { name: /Tabs/ }).click(); await settle(); };
    await check("gravity on: the Tabs lens has a sort, and Most used can be chosen", async () => {
      await tabsLens();
      await sort.waitFor();
      await sort.getByRole("radio", { name: "Most used" }).click();
      assert.equal(await sort.getByRole("radio", { name: "Most used" }).getAttribute("aria-checked"), "true");
      await snap(page, "labs-core-1-gravity-on");
    });
    await check("gravity off: no sort, the plain Tabs list, and it stays off over a reload", async () => {
      await setLab("gravity", false);
      await tabsLens();
      assert.equal(await sort.count(), 0, "sort control gone");
      assert.equal(await page.locator(".th-weight").count(), 0, "no weight dots");
      await snap(page, "labs-core-1-gravity-off");
      assert.equal(await reloaded("gravity"), false, "switch off after reload");
      await tabsLens();
      assert.equal(await sort.count(), 0, "sort control still gone");
    });
    await check("gravity back on: the sort returns with the order chosen before", async () => {
      await setLab("gravity", true);
      await tabsLens();
      await sort.waitFor();
      assert.equal(await sort.getByRole("radio", { name: "Most used" }).getAttribute("aria-checked"), "true");
      await sort.getByRole("radio", { name: "Recent" }).click();
    });
  }

  // ---------------------------------------------------------------- bar
  if (wants("bar")) {
    await check("bar on: the command bar opens over the focused pane and leads with that app's commands", async () => {
      await openApp("Notes");
      await openPalette();
      assert.equal(await palette.getAttribute("aria-label"), "Command bar for Notes");
      assert.match(await palette.getAttribute("class") ?? "", /\banchored\b/);
      assert.ok(await palette.getAttribute("data-bar-pane"), "tied to a pane");
      // In a person's first week one step at a time leads, under "Suggested", with the app's own commands right after it.
      // "Not now" brings the next step, and after the last one the app's own commands lead.
      const sections = () => palette.locator(".pal-sec").allTextContents();
      for (let i = 0; i < 9 && (await sections())[0] === "Suggested"; i++) {
        assert.equal((await sections())[1], "In Notes", "the app's commands follow the first-week step");
        await palette.locator("button.pal-item", { hasText: "Stop suggesting" }).first().click();
        await settle();
        if (!await palette.count()) await openPalette();
      }
      assert.equal((await sections())[0], "In Notes");
      await snap(page, "labs-core-1-bar-on");
      await closePalette();
    });
    await check("bar off: the ordinary palette in the middle of the window, over a reload too", async () => {
      await setLab("bar", false);
      const plain = async () => {
        await openApp("Notes");
        await openPalette();
        assert.equal(await palette.getAttribute("aria-label"), "Command bar");
        assert.doesNotMatch(await palette.getAttribute("class") ?? "", /\banchored\b/);
        assert.equal(await palette.getAttribute("data-bar-pane"), null);
        assert.equal(await page.locator(".pal-bar-tail").count(), 0);
      };
      await plain();
      await snap(page, "labs-core-1-bar-off");
      await closePalette();
      assert.equal(await reloaded("bar"), false, "switch off after reload");
      await plain();
      await closePalette();
      await setLab("bar", true);
    });
  }

  // ---------------------------------------------------------------- point
  if (wants("point")) {
    const TITLE = "Change it by pointing";
    await check("point on: the command arms pointing, and a part of Mini shows the settings that style it", async () => {
      await openApp("Notes");
      await openPalette(TITLE);
      assert.ok((await paletteTitles()).includes(TITLE), "command offered");
      await page.keyboard.press("Enter");
      await settle(800);
      const box = await page.locator("button.search-pill").boundingBox();
      assert.ok(box, "the search pill is on screen");
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 5 });
      await settle(600);
      await snap(page, "labs-core-1-point-hover");
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      const panel = page.locator(".pt-panel[role=dialog]");
      await panel.waitFor();
      assert.match(await panel.textContent() ?? "", /settings? styles? this part/);
      await snap(page, "labs-core-1-point-on");
      for (let i = 0; i < 3 && await panel.count(); i++) { await page.keyboard.press("Escape"); await settle(300); }
      assert.equal(await panel.count(), 0, "Escape leaves pointing");
      // Pointing is over: the same click is an ordinary click again (it opens the palette).
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await palette.waitFor();
      await closePalette();
    });
    await check("point off: the command is not offered, over a reload too", async () => {
      await setLab("point", false);
      assert.ok(!(await offered(TITLE)).includes(TITLE), "command gone");
      await snap(page, "labs-core-1-point-off");
      assert.equal(await reloaded("point"), false, "switch off after reload");
      assert.ok(!(await offered(TITLE)).includes(TITLE), "command still gone");
      await setLab("point", true);
      assert.ok((await offered(TITLE)).includes(TITLE), "command back");
    });
  }

  // ---------------------------------------------------------------- premended
  if (wants("premended")) {
    const chip = page.locator("[data-testid=offline-chip]");
    await check("premended on: going offline says since when and offers what still works; back online it goes", async () => {
      await openApp("Notes");
      await context.setOffline(true);
      await chip.waitFor();
      assert.match(await chip.getAttribute("aria-label") ?? "", /^Offline since \d{1,2}:\d{2}.*Show what still works/);
      await snap(page, "labs-core-1-premended-on");
      await context.setOffline(false);
      await chip.waitFor({ state: "detached" });
    });
    await check("premended off: no chip while offline, over a reload too", async () => {
      await setLab("premended", false);
      await context.setOffline(true);
      await settle(1500);
      assert.equal(await chip.count(), 0, "no chip");
      await snap(page, "labs-core-1-premended-off");
      await context.setOffline(false);
      await settle(800);
      assert.equal(await reloaded("premended"), false, "switch off after reload");
      await context.setOffline(true);
      await settle(1500);
      assert.equal(await chip.count(), 0, "still no chip");
      await context.setOffline(false);
      await settle(800);
      await setLab("premended", true);
    });
  }

  // ---------------------------------------------------------------- touch
  if (wants("touch")) {
    // The review of what it asks for is the one step with "Not now". With one workspace it comes first; with more, "Who is this
    // for?" and the confirm step come before it, each with a Continue.
    const dialog = page.getByRole("dialog").filter({ has: page.getByRole("button", { name: "Not now", exact: true }) });
    const review = async () => {
      await openLibrary(page);
      await page.getByRole("button", { name: "Install Browser", exact: true }).click();
      const next = page.getByRole("dialog").getByRole("button", { name: "Continue", exact: true });
      for (let i = 0; i < 3; i++) {
        await dialog.or(next).first().waitFor();
        if (await dialog.count()) break;
        await next.click();
        await settle(400);
      }
      await dialog.waitFor();
      await settle(600);
    };
    const cancel = async () => {
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
      assert.equal(await page.getByRole("button", { name: "Install Browser", exact: true }).count(), 1, "cancelling installed nothing");
    };
    await check("touch on: the install review is a map of what the app can reach, the sensitive parts named", async () => {
      await review();
      const map = dialog.locator("section.cmap");
      assert.equal(await map.count(), 1, "the map");
      assert.equal(await map.locator(".cmap-title").textContent(), "What it can touch");
      const legend = await map.locator(".cmap-legend").textContent() ?? "";
      for (const word of ["Can reach", "Sensitive"]) assert.ok(legend.includes(word), `legend says ${word}`);
      // What it cannot reach is one sentence here, with the whole map on a press (CapabilityMap.tsx `awayText`).
      assert.match(await map.textContent() ?? "", /It can't reach /, "what it can't reach is said");
      assert.ok(await map.locator("button.cmap-tile[aria-pressed]").count() > 0, "tiles for what it asks for");
      // Sensitive is said in words under the map, not by colour alone.
      assert.ok(await map.locator(".cmap-says-notes", { hasText: "Sensitive" }).count() > 0, "a sensitive reach is named as one");
      await snap(page, "labs-core-1-touch-on");
      await cancel();
    });
    await check("touch off: the ordinary permission list, no map, over a reload too", async () => {
      await setLab("touch", false);
      const plain = async () => {
        await review();
        assert.equal(await dialog.locator(".cmap").count(), 0, "no map");
        assert.ok((await dialog.textContent() ?? "").includes("Permissions"), "the permission list");
        assert.ok(await dialog.locator("label.mini-check").count() > 0, "a tick box per permission");
      };
      await plain();
      await snap(page, "labs-core-1-touch-off");
      await cancel();
      assert.equal(await reloaded("touch"), false, "switch off after reload");
      await plain();
      await cancel();
      await setLab("touch", true);
    });
  }

  // ---------------------------------------------------------------- paper
  if (wants("paper")) {
    const PASS = "Lend or copy this pane…";
    const WINDOWS = "mini.passingPaper.windows.v1";
    await check("paper off (as shipped): no passing in the pane's menu, and nothing kept about this window", async () => {
      await openApp("Notes");
      const items = await viewMenu();
      assert.ok(!items.includes(PASS) && !items.includes("Lent and copied panes"), `menu: ${items.join(", ")}`);
      await page.keyboard.press("Escape");
      assert.equal(await page.evaluate((k) => localStorage.getItem(k), WINDOWS), null, "no window record with the lab off");
      await snap(page, "labs-core-1-paper-off");
    });
    await check("paper on: a pane can be lent, given or copied from its menu, over a reload too", async () => {
      await setLab("paper", true);
      const passable = async () => {
        await openApp("Notes");
        const items = await viewMenu();
        assert.ok(items.includes(PASS) && items.includes("Lent and copied panes"), `menu: ${items.join(", ")}`);
      };
      await passable();
      await page.locator("button.mi", { hasText: PASS }).click();
      const sheet = page.locator(".sl-dialog[role=dialog]");
      await sheet.waitFor();
      assert.deepEqual(await sheet.getByRole("tablist", { name: "How to pass it" }).getByRole("tab").allTextContents(), ["Lend", "Give", "Copy"]);
      assert.equal(await sheet.getByRole("radiogroup", { name: "When the lend ends" }).locator("label").count(), 3, "a lend can be given an end");
      await snap(page, "labs-core-1-paper-on");
      await sheet.getByRole("button", { name: "Cancel" }).click();
      await sheet.waitFor({ state: "detached" });
      assert.equal(await reloaded("paper"), true, "switch on after reload");
      await passable();
      await page.keyboard.press("Escape");
    });
    await check("paper off again: the menu loses it and the window record is dropped", async () => {
      await setLab("paper", false);
      await openApp("Notes");
      const items = await viewMenu();
      assert.ok(!items.includes(PASS), `menu: ${items.join(", ")}`);
      await page.keyboard.press("Escape");
      // The record may remain as an empty map; what matters is that this window is no longer in it.
      assert.deepEqual(await page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? "{}"), WINDOWS), {}, "window record dropped");
    });

    // A lend between two windows of this Mini, with the lab switched from a third so neither pane is disturbed by Settings.
    const RECORD = "mini.passingPaper.v1";
    const LIVE = "mini.passingPaper.live.v1";
    const another = async () => {
      const p = await context.newPage();
      await p.goto(host.url);
      await p.waitForSelector("aside.sidebar");
      await p.waitForTimeout(900);
      const skip = p.getByRole("button", { name: "Skip for now" });
      if (await skip.count()) { await skip.click(); await p.waitForTimeout(400); }
      return p;
    };
    const flipFrom = async (win, on) => {
      await win.bringToFront();
      const sw = win.locator('[data-setting="lab-paper"] [role=switch]');
      if (!await sw.count()) await openLabsTab(win);
      await win.waitForSelector('[data-setting="lab-paper"] [role=switch]:not([disabled])');
      await win.waitForTimeout(400);
      if ((await sw.getAttribute("aria-checked")) !== String(on)) await sw.click();
      await win.waitForSelector(`[data-setting="lab-paper"] [role=switch][aria-checked="${on}"]:not([disabled])`);
      await win.waitForTimeout(1500);
    };
    const notesPanes = (win) => win.locator('section.pane[aria-label="Notes · Notes"]');
    const band = (win) => win.locator(".pp-band");
    const strip = (win) => win.locator(".pp-strip");
    const stored = () => page.evaluate((k) => localStorage.getItem(k), RECORD);
    let holder = null;
    let switcher = null;
    let own = 0;
    await check("paper on, two windows: a lent pane shows in the other window with its band, and the lender's wears the strip", async () => {
      await setLab("paper", true);
      await openApp("Notes");
      holder = await another();
      switcher = await another();
      await page.bringToFront();
      await settle(1200);
      own = await notesPanes(holder).count();
      assert.ok((await viewMenu()).includes(PASS));
      await page.locator("button.mi", { hasText: PASS }).click();
      const sheet = page.locator(".sl-dialog[role=dialog]");
      await sheet.waitFor();
      await sheet.locator("label.sl-opt").first().click();
      await sheet.getByRole("button", { name: "Hand across" }).click();
      await strip(page).waitFor();
      assert.equal(await strip(page).getAttribute("aria-label"), "Lent to Main window");
      assert.equal(await strip(page).getByRole("button", { name: "Ask for it back" }).count(), 1);
      await band(holder).waitFor();
      assert.match(await band(holder).getAttribute("aria-label") ?? "", /^Lent from /);
      // The lent pane is named for its app only once the app has loaded in it.
      await notesPanes(holder).nth(own).waitFor();
      assert.equal(await notesPanes(holder).count(), own + 1, "the lent pane beside what the holder had");
      assert.equal(await band(switcher).count(), 0, "a third window holds nothing");
      assert.equal(await strip(switcher).count(), 0, "and lent nothing");
      await snap(holder, "labs-core-1-paper-lent");
    });
    await check("paper: the holder scrolls the lent pane with the wheel and the keys, and the lender's pane does not move", async () => {
      const frameOf = async (win, pane) => {
        const inside = pane.locator("iframe[data-item]");
        const el = await inside.count() ? inside.first() : win.locator(`iframe[data-item="${await pane.locator("[data-frame-slot]").first().getAttribute("data-frame-slot")}"]`);
        return (await el.elementHandle()).contentFrame();
      };
      // A page long enough to scroll, in both windows' copies of the pane.
      const tall = () => { const d = document.createElement("div"); d.style.height = "4000px"; document.body.append(d); document.documentElement.style.overflowY = "auto"; document.body.style.overflowY = "visible"; document.body.style.height = "auto"; };
      const top = (f) => f.evaluate(() => document.scrollingElement?.scrollTop ?? 0);
      const moved = async (f, past) => { for (let i = 0; i < 40; i++) { if (await top(f) > past) return true; await holder.waitForTimeout(100); } return false; };
      await holder.bringToFront();
      const lent = notesPanes(holder).nth(own);
      const layer = lent.locator("[data-pp-scroll]");
      await layer.waitFor();
      assert.match(await layer.getAttribute("aria-label") ?? "", /lent view only/);
      const theirs = await frameOf(holder, lent);
      const mine = await frameOf(page, notesPanes(page).first());
      await theirs.evaluate(tall);
      await mine.evaluate(tall);
      const box = await layer.boundingBox();
      await holder.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await holder.mouse.wheel(0, 300);
      assert.ok(await moved(theirs, 0), "the wheel scrolls the lent pane");
      const afterWheel = await top(theirs);
      await layer.focus();
      await holder.keyboard.press("PageDown");
      assert.ok(await moved(theirs, afterWheel), "Page Down scrolls it further");
      // A click and typed text still reach nothing in the lent pane.
      const text = await theirs.evaluate(() => document.body.textContent);
      await holder.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await holder.keyboard.type("x");
      assert.equal(await theirs.evaluate(() => document.body.textContent), text, "nothing typed into the lent pane");
      assert.equal(await top(mine), 0, "the lender's pane stays where it was");
      assert.equal(await holder.getByText(/can't be scrolled while it's lent view only/).count(), 0, "no notice that it cannot be scrolled");
      assert.equal(await page.locator("[data-pp-scroll]").count(), 0, "no scroll layer over the lender's own pane");
      await snap(holder, "labs-core-1-paper-lent-scrolled");
    });
    await check("paper off mid-lend: the borrowed pane leaves, band and strip go, nothing is left to press, and the record is untouched", async () => {
      assert.equal(await holder.locator("[data-pp-scroll]").count(), 1, "the scroll layer is there while the lab is on");
      const before = await stored();
      const live = await page.evaluate((k) => localStorage.getItem(k), LIVE);
      await flipFrom(switcher, false);
      await band(holder).waitFor({ state: "detached" });
      assert.equal(await notesPanes(holder).count(), own, "only what the holder had is left");
      assert.equal(await holder.locator("[data-pp-scroll]").count(), 0, "and no scroll layer");
      assert.equal(await strip(page).count(), 0, "no strip on the lender's pane");
      assert.equal(await notesPanes(page).count(), 1, "the lender keeps the pane");
      for (const win of [page, holder]) assert.equal(await win.getByRole("button", { name: /Ask .*back|Give it back|End lend/ }).count(), 0, "no lend button to press");
      await page.bringToFront();
      const items = await viewMenu();
      assert.ok(!items.includes(PASS) && !items.includes("Lent and copied panes"), `menu: ${items.join(", ")}`);
      await page.keyboard.press("Escape");
      assert.equal(await stored(), before, "the lend is still on record, as it was");
      assert.equal(await page.evaluate((k) => localStorage.getItem(k), LIVE), live, "nothing written about what the pane shows");
      await snap(holder, "labs-core-1-paper-lent-off");
    });
    await check("paper on again: the lend comes back once, band and strip with it", async () => {
      await flipFrom(switcher, true);
      await band(holder).waitFor();
      assert.equal(await band(holder).count(), 1);
      assert.equal(await notesPanes(holder).count(), own + 1);
      await strip(page).waitFor();
      assert.equal(await strip(page).getByRole("button", { name: "Ask for it back" }).count(), 1);
    });
    await check("paper: a lend whose time ran out while the lab was off ends when it comes back on", async () => {
      await flipFrom(switcher, false);
      await band(holder).waitFor({ state: "detached" });
      // The hour is not waited out: the stored end time is moved into the past while nothing of the lab is running.
      await switcher.evaluate((k) => {
        const record = JSON.parse(localStorage.getItem(k) ?? "{}");
        for (const p of record.passes ?? []) if (p.mode === "lend") p.until = Date.now() - 60_000;
        localStorage.setItem(k, JSON.stringify(record));
      }, RECORD);
      await switcher.waitForTimeout(800);
      assert.equal(await notesPanes(holder).count(), own, "nothing moves while off");
      await flipFrom(switcher, true);
      assert.equal(await band(holder).count(), 0, "not lent any more");
      assert.equal(await notesPanes(holder).count(), own);
      assert.equal(await strip(page).count(), 0);
      await page.bringToFront();
      await viewMenu();
      await page.locator("button.mi", { hasText: "Lent and copied panes" }).click();
      const crossed = page.locator("[role=dialog]", { hasText: "Lent and copied panes" });
      await crossed.waitFor();
      assert.match(await crossed.textContent() ?? "", /Ended at its end time/);
      await page.keyboard.press("Escape");
      assert.deepEqual(await page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? "{}"), LIVE), {}, "nothing live is kept for an ended lend");
      await flipFrom(switcher, false);
      await holder.close();
      await switcher.close();
      await page.bringToFront();
    });
  }

  // Notes on the left and a file in the Editor on the right: what seams and recall both need.
  let fileNo = 0;
  const twoPanes = async () => {
    await setPanes(page, 1); await settle(600);
    await openApp("Notes");
    await setPanes(page, 2); await settle(900);
    await openApp("Editor");
    const notes = await frameTitled("Notes");
    const editor = await frameTitled("Editor");
    // By its title: the other note's preview names "Alpha plan" too. Then wait until it is the note shown.
    await notes.locator("button.item", { hasText: /^Alpha plan/ }).first().click();
    await notes.waitForFunction(() => /cargo words/.test(document.querySelector("textarea.body")?.value ?? ""));
    if (!await editor.locator(".cm-content").count()) {
      await editor.getByRole("button", { name: "More", exact: true }).click();
      await editor.getByRole("menuitem", { name: "New file" }).click();
      await editor.locator("input.inp").first().fill(`seam-${++fileNo}.txt`);
      await editor.locator("input.inp").first().press("Enter");
    }
    await editor.locator(".cm-content").waitFor();
    return { notes, editor };
  };
  const onePane = async () => { await setPanes(page, 1); await settle(900); };
  /** Copy the note's text in the left pane and paste it into the file in the right one. */
  const carryAcross = async ({ notes, editor }) => {
    await notes.locator("textarea.body").click();
    await page.keyboard.press(`${MOD}+a`);
    await page.keyboard.press(`${MOD}+c`);
    await settle(400);
    await editor.locator(".cm-content").click();
    await page.keyboard.press(`${MOD}+v`);
    await settle(1200);
    assert.match(await editor.locator(".cm-content").textContent() ?? "", /cargo words/, "the paste landed");
  };

  /** Where on the page the first line of the selected text sits (a text area's padding counted), for pressing on it. */
  const pointOnText = async (frame, selector) => {
    const el = frame.locator(selector).first();
    const box = await el.boundingBox();
    assert.ok(box, `${selector} is on screen`);
    const inner = await el.evaluate((n) => {
      const cs = getComputedStyle(n);
      const fs = Number.parseFloat(cs.fontSize) || 14;
      return { dx: Number.parseFloat(cs.paddingLeft) || 0, dy: Number.parseFloat(cs.paddingTop) || 0, lh: Number.parseFloat(cs.lineHeight) || fs * 1.4 };
    });
    return { x: box.x + inner.dx + 40, y: box.y + inner.dy + inner.lh / 2 };
  };
  /**
   * Lift selected text with the real mouse: press on it, hold, move a little. Chromium itself then starts the drag, so the
   * frame sees a true dragstart (and, at the release, a true dragend) and the SDK reports the lift as it does for a person.
   * Returns the text the drag carries. Nothing is dropped until `letGo`.
   */
  const liftDrag = async (frame, selector) => {
    await frame.evaluate(() => {
      if (window.__liftSeen) return;
      window.__liftSeen = { text: "", starts: 0, ends: 0 };
      document.addEventListener("dragstart", (e) => { window.__liftSeen.starts++; window.__liftSeen.text = e.dataTransfer?.getData("text/plain") ?? ""; }, true);
      document.addEventListener("dragend", () => { window.__liftSeen.ends++; }, true);
    });
    const before = await frame.evaluate(() => window.__liftSeen.starts);
    const p = await pointOnText(frame, selector);
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    await settle(300);
    await page.mouse.move(p.x + 8, p.y + 6);
    await frame.waitForFunction((n) => window.__liftSeen.starts > n, before);
    return { from: p, frame, text: await frame.evaluate(() => window.__liftSeen.text) };
  };
  const editor_text = async (editor) => (await editor.locator(".cm-content").textContent()) ?? "";
  /** Let go of the mouse at `at` (page coordinates): the lifting frame sees dragend. */
  const letGo = async (lift, at = lift.from) => {
    const ends = await lift.frame.evaluate(() => window.__liftSeen.ends);
    await page.mouse.move(at.x, at.y, { steps: 6 });
    await page.mouse.up();
    await lift.frame.waitForFunction((n) => window.__liftSeen.ends > n, ends);
    await settle(400);
  };
  /**
   * SYNTHETIC: dispatch dragenter, dragover and drop, with the lifted text in a DataTransfer, on `selector` inside `frame`.
   * Headless Chromium delivers the drag events of a real mouse drag only to the frame the drag began in (tried: page.mouse,
   * locator.dragTo, CDP Input.dispatchDragEvent), so this stands in for the browser's hit-testing into the other frame and
   * for its offer of the data; the app's own drop handling and the SDK's report of it are the real ones.
   */
  const dropInto = async (frame, selector, text) => frame.locator(selector).first().evaluate((el, t) => {
    const dt = new DataTransfer();
    dt.setData("text/plain", t);
    const r = el.getBoundingClientRect();
    const o = { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.x + r.width / 2, clientY: r.y + Math.min(r.height / 2, 20) };
    el.dispatchEvent(new DragEvent("dragenter", o));
    const over = new DragEvent("dragover", o);
    el.dispatchEvent(over);
    el.dispatchEvent(new DragEvent("drop", o));
    return { accepted: over.defaultPrevented };
  }, text);

  // ---------------------------------------------------------------- seams
  if (wants("seams")) {
    const badge = page.locator("button.seam-badge");
    await check("seams off (as shipped): text carried from one pane to the other leaves no mark", async () => {
      await carryAcross(await twoPanes());
      assert.equal(await page.locator(".seam-mark").count(), 0, "no seam drawn");
      await snap(page, "labs-core-1-seams-off");
      await onePane();
    });
    await check("seams on: the same crossing is marked on the divider and listed for the session", async () => {
      await setLab("seams", true);
      await carryAcross(await twoPanes());
      await badge.waitFor();
      assert.equal(await badge.getAttribute("aria-label"), "Between Notes and Editor: 1 moved this session");
      await snap(page, "labs-core-1-seams-on");
      await badge.click();
      assert.match(await page.locator(".seam-ledger").textContent() ?? "", /Notes → Editor: 1 piece of text/);
      await page.keyboard.press("Escape");
      await openLabs();
      assert.match(await page.locator("[data-seams-session]").textContent() ?? "", /Notes/, "Settings lists the crossing");
    });
    const dragAcross = async ({ notes, editor }, { drop }) => {
      await notes.locator("textarea.body").click();
      await page.keyboard.press(`${MOD}+a`);
      const lift = await liftDrag(notes, "textarea.body");
      assert.match(lift.text, /cargo words/, "the drag carries the selected note text");
      if (drop) assert.equal((await dropInto(editor, ".cm-content", lift.text)).accepted, false, "(the editor takes the drop itself)");
      await letGo(lift, { x: 100, y: 600 });
      await settle(500);
    };
    const crossed = async () => Number(/(\d+) moved/.exec(await badge.getAttribute("aria-label").catch(() => "") ?? "")?.[1] ?? 0);
    await check("seams on: text dragged from Notes into the Editor is marked as a drop, and a drag let go elsewhere is not", async () => {
      await setLab("seams", true);
      const panes = await twoPanes();
      await carryAcross(panes);
      await badge.waitFor();
      const base = await crossed();
      await dragAcross(panes, { drop: false });
      assert.equal(await crossed(), base, "a drag that lands nowhere is not a crossing");
      await dragAcross(panes, { drop: true });
      assert.equal(await crossed(), base + 1, "the drop adds one crossing");
      assert.match(await editor_text(panes.editor), /cargo words/, "the text landed in the Editor");
      await snap(page, "labs-core-1-seams-drag");
      await badge.click();
      const ledger = await page.locator(".seam-ledger").textContent() ?? "";
      assert.match(ledger, /Notes → Editor/, "the ledger names the direction");
      assert.match(ledger, /1 dropped/, "the ledger counts the drop as a drop");
      assert.match(ledger, /Text dropped from Notes/, "the row says what happened");
      await page.keyboard.press("Escape");
      await onePane();
    });
    await check("seams off: the same drag leaves no mark", async () => {
      await setLab("seams", false);
      const panes = await twoPanes();
      await dragAcross(panes, { drop: true });
      assert.equal(await page.locator(".seam-mark").count(), 0, "no seam drawn");
      await onePane();
      await setLab("seams", true);
    });
    await check("seams: the switch survives a reload; off forgets the session and draws nothing", async () => {
      assert.equal(await reloaded("seams"), true, "switch on after reload");
      assert.equal(await page.locator("[data-seams-session]").count(), 1, "the session list is offered");
      await setLab("seams", false);
      assert.equal(await page.locator("[data-seams-session]").count(), 0, "no session list with the lab off");
      await carryAcross(await twoPanes());
      assert.equal(await page.locator(".seam-mark").count(), 0, "no seam drawn");
      await onePane();
    });
  }

  // ---------------------------------------------------------------- recall
  if (wants("recall")) {
    const TITLE = "Layouts I had…";
    const row = palette.locator("button.pal-item", { hasText: TITLE });
    await check("recall off (as shipped): nothing is recorded and the search is not offered", async () => {
      await twoPanes();
      await settle(11_000);
      await onePane();
      assert.equal(await page.evaluate(() => localStorage.getItem("mini.layoutRecall.v1")), null, "no record kept");
      assert.ok(!(await offered("Layouts I had")).includes(TITLE), "search not offered");
      await snap(page, "labs-core-1-recall-off");
    });
    await check("recall on: before anything is recorded the search says why it is empty", async () => {
      await setLab("recall", true);
      await openApp("Notes");
      await openPalette("Layouts I had");
      await row.waitFor();
      assert.match(await row.textContent() ?? "", /Nothing recorded yet/);
      await closePalette();
    });
    await check("recall on: a layout that stood is recorded with its date, and can be found again after a reload", async () => {
      await twoPanes();
      await settle(11_000);
      await onePane();
      await settle(600);
      const kept = await page.evaluate(() => JSON.parse(localStorage.getItem("mini.layoutRecall.v1") ?? "null"));
      assert.ok(kept?.entries?.length >= 1, "a layout was recorded");
      assert.ok(kept.entries.every((e) => Number.isFinite(e.at)), "each with its date");
      assert.equal(await reloaded("recall"), true, "switch on after reload");
      await openApp("Notes");
      await openPalette("Layouts I had");
      await row.waitFor();
      assert.match(await row.textContent() ?? "", /Narrow down by the apps that were open/);
      await row.click();
      const clue = page.getByRole("region", { name: /Layouts I had/ });
      await clue.waitFor();
      await snap(page, "labs-core-1-recall-on");
      await closePalette();
    });
    await check("recall off again: the search is gone", async () => {
      await setLab("recall", false);
      assert.ok(!(await offered("Layouts I had")).includes(TITLE), "search not offered");
    });
  }

  // ---------------------------------------------------------------- kin
  if (wants("kin")) {
    const marks = page.locator("nav.sb-scroll .rm-kin-mark");
    const beta = page.locator("nav.sb-scroll button.sb-r", { hasText: "Beta follow up" }).first();
    const related = page.getByRole("region", { name: "Related to Beta follow up" });
    await check("kin on: Rooms marks the rows that have kin, and K lists the thread with how each is related", async () => {
      await onePane();
      await openApp("Notes");
      await sidebarLayout(/^Rooms/);
      await page.getByRole("button", { name: "Make a room from Notes" }).click();
      await beta.waitFor();
      assert.equal(await marks.count(), 2, "both notes carry the mark");
      assert.match(await beta.getAttribute("aria-label") ?? "", /Cites Alpha plan$/);
      await beta.focus();
      await page.keyboard.press("k");
      await related.waitFor();
      assert.equal(await related.getByRole("button", { name: "Alpha plan, cited by it" }).count(), 1);
      await snap(page, "labs-core-1-kin-on");
      await page.keyboard.press("Escape");
      await related.waitFor({ state: "detached" });
    });
    await check("kin off: no marks, K does nothing, over a reload too", async () => {
      await setLab("kin", false);
      // Settings took the pane: bring Notes back, and after a reload put its tabs back in the room.
      const listed = async () => {
        await openApp("Notes");
        const make = page.getByRole("button", { name: "Make a room from Notes" });
        await beta.or(make).first().waitFor({ timeout: 20000 });
        if (!await beta.count()) await make.click();
        await beta.waitFor();
      };
      const plain = async () => {
        await listed();
        assert.equal(await marks.count(), 0, "no marks");
        assert.doesNotMatch(await beta.getAttribute("aria-label") ?? "", /Cites|related/);
        await beta.focus();
        await page.keyboard.press("k");
        await settle(500);
        assert.equal(await related.count(), 0, "K lists nothing");
      };
      await plain();
      await snap(page, "labs-core-1-kin-off");
      assert.equal(await reloaded("kin"), false, "switch off after reload");
      await plain();
      await setLab("kin", true);
      await listed();
      assert.equal(await marks.count(), 2, "marks back");
      await sidebarLayout(/^Classic/);
    });
  }

  // ---------------------------------------------------------------- customs
  if (wants("customs")) {
    await check("customs: the switch turns on, survives a reload, and turns off again", async () => {
      await setLab("customs", true);
      assert.equal(await reloaded("customs"), true, "switch on after reload");
      const core = await api("GET", "/api/v1/settings/core");
      assert.equal(JSON.stringify(core).includes('"labs.customs":true'), true, "the host holds the setting the agent reads");
      await snap(page, "labs-core-1-customs-on");
      await setLab("customs", false);
      assert.equal(await reloaded("customs"), false, "switch off after reload");
    });
  }

  // ---------------------------------------------------------------- kin, opened from
  // Last, because it installs the Browser, which the touch section installs by hand through the Library.
  if (wants("kin")) {
    const second = page.locator("nav.sb-scroll button.sb-r", { hasText: "Second quay" }).first();
    const related = page.getByRole("region", { name: "Related to Second quay" });
    await check("kin on: a tab opened from a page's link says where it was opened from, and K lists the opener", async () => {
      await install("dev.mini.engine.chromium");
      await install("dev.mini.browser");
      await api("PUT", "/api/v1/settings", { "browser.engine": "dev.mini.engine.chromium" });
      await page.reload();
      await boot();
      await onePane();
      await openApp("Browser");
      const frame = page.frames().find((f) => f.url().includes("dev.mini.browser"));
      assert.ok(frame, "the Browser's frame is open");
      const address = frame.locator("form.start-search input").first();
      await address.click();
      await address.fill(`${siteUrl}/start`);
      await address.press("Enter");
      const canvas = frame.locator('canvas[data-testid="page"]').first();
      await canvas.waitFor({ timeout: 20000 });
      await page.locator("aside.sidebar button.sb-r", { hasText: "Harbour start" }).first().waitFor({ timeout: 20000 });
      const box = await canvas.boundingBox();
      assert.ok(box, "the page is drawn");
      const openLink = frame.getByRole("menuitem", { name: "Open Link in New Tab" });
      // The engine answers the hit test a moment after the page paints: ask again until the link is under the pointer.
      for (let i = 0; i < 6 && !await openLink.count(); i++) {
        await page.keyboard.press("Escape");
        await settle(700);
        await page.mouse.click(box.x + 200, box.y + 200, { button: "right" });
        await settle(900);
      }
      await openLink.click();
      await sidebarLayout(/^Rooms/);
      await second.waitFor({ timeout: 20000 });
      assert.match(await second.getAttribute("aria-label") ?? "", /Opened from Harbour start$/);
      await second.focus();
      await page.keyboard.press("k");
      await related.waitFor();
      assert.equal(await related.getByRole("button", { name: "Harbour start, opened it" }).count(), 1);
      assert.equal(await related.getByRole("button", { name: "Open Harbour start beside this" }).count(), 1, "the opener can be put beside it");
      await snap(page, "labs-core-1-kin-opened-on");
      await page.keyboard.press("Escape");
      await related.waitFor({ state: "detached" });
    });
    await check("kin off: the opened tab is an ordinary row, and the relation is back when the lab is", async () => {
      await setLab("kin", false);
      await openApp("Browser");
      await second.waitFor();
      assert.doesNotMatch(await second.getAttribute("aria-label") ?? "", /Opened from|related/);
      await second.focus();
      await page.keyboard.press("k");
      await settle(500);
      assert.equal(await related.count(), 0, "K lists nothing");
      await snap(page, "labs-core-1-kin-opened-off");
      await setLab("kin", true);
      await openApp("Browser");
      await second.waitFor();
      assert.match(await second.getAttribute("aria-label") ?? "", /Opened from Harbour start$/, "the relation was kept, not lost, while the lab was off");
      await sidebarLayout(/^Classic/);
    });
  }

  await check("every lab of the group is back where a fresh profile starts", async () => {
    await openLabs();
    for (const [id, on] of Object.entries(DEFAULTS)) assert.equal(await labSwitch(id).getAttribute("aria-checked"), String(on), id);
  });
} catch (e) {
  errors.push(`script stopped: ${String(e?.stack ?? e).split("\n").slice(0, 4).join(" | ")}`);
} finally {
  await browser?.close().catch(() => undefined);
  await host.close();
  site.close();
}
done(errors);
