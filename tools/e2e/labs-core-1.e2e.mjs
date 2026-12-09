// Labs, group core-1, against the real host and the built shell: kin, point, paper, customs, touch, bar, premended,
// recall, seams and gravity. Each lab is switched from Settings > Labs as a person would, shown doing what its sentence
// says, shown gone when it is off, and shown to keep its switch over a reload. Build the shell and the apps first, then:
// MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile CHROME=/path/to/chrome \
// node tools/e2e/labs-core-1.e2e.mjs --binary target/debug/mini --packages-dir packages
// LABS=kin,bar runs only those labs. Kin also needs packages/dev.mini.engine.chromium.minipkg.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";
import { check, done, snap, startRealHost } from "./lib.mjs";

const arg = (key, fallback) => { const i = process.argv.indexOf(key); return i < 0 ? fallback : process.argv[i + 1]; };
const packages = resolve(arg("--packages-dir", "packages"));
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
  const openLabs = async () => {
    await page.getByRole("button", { name: "Settings", exact: true }).first().click();
    await page.getByText("Labs", { exact: true }).first().click();
    await page.waitForSelector('[data-setting="lab-kin"] [role=switch]:not([disabled])');
  };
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
    return page.locator("button.mi").allTextContents();
  };
  const sidebarLayout = async (name) => {
    await page.getByRole("button", { name: /Sidebar menu: layout/ }).click();
    await page.locator("button.mi", { hasText: name }).first().click();
    await settle(900);
  };

  await page.goto(host.url);
  await boot();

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
    const sort = page.locator('[role=radiogroup][aria-label="Sort tabs"]');
    const tabsLens = async () => { await openApp("Notes"); await page.getByRole("radiogroup", { name: "Sidebar view" }).getByRole("radio", { name: /Tabs/ }).click(); await settle(); };
    await check("gravity on: the Tabs lens has a sort, and By weight can be chosen", async () => {
      await tabsLens();
      await sort.waitFor();
      await sort.getByRole("radio", { name: "By weight" }).click();
      assert.equal(await sort.getByRole("radio", { name: "By weight" }).getAttribute("aria-checked"), "true");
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
      assert.equal(await sort.getByRole("radio", { name: "By weight" }).getAttribute("aria-checked"), "true");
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
      assert.equal(await palette.locator(".pal-sec").first().textContent(), "In Notes");
      await snap(page, "labs-core-1-bar-on");
      await closePalette();
    });
    await check("bar off: the ordinary palette in the middle of the window, over a reload too", async () => {
      await setLab("bar", false);
      const plain = async () => {
        await openApp("Notes");
        await openPalette();
        assert.equal(await palette.getAttribute("aria-label"), "Command palette");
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
    const dialog = page.locator("[role=dialog][aria-label='Review install']");
    const review = async () => {
      await page.getByRole("button", { name: "Library", exact: true }).first().click();
      await page.getByRole("button", { name: "Get Browser", exact: true }).click();
      await page.getByRole("button", { name: "Continue", exact: true }).click();
      await dialog.waitFor();
      await settle(600);
    };
    const cancel = async () => {
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
      assert.equal(await page.getByRole("button", { name: "Get Browser", exact: true }).count(), 1, "cancelling installed nothing");
    };
    await check("touch on: the install review is a map of what the app can reach, the sensitive parts named", async () => {
      await review();
      const map = dialog.locator("section.cmap");
      assert.equal(await map.count(), 1, "the map");
      assert.equal(await map.locator(".cmap-title").textContent(), "What it can touch");
      const legend = await map.locator(".cmap-legend").textContent() ?? "";
      for (const word of ["Can reach", "Sensitive", "Out of reach"]) assert.ok(legend.includes(word), `legend says ${word}`);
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
    const PASS = "Pass this pane…";
    const WINDOWS = "mini.passingPaper.windows.v1";
    await check("paper off (as shipped): no passing in the pane's menu, and nothing kept about this window", async () => {
      await openApp("Notes");
      const items = await viewMenu();
      assert.ok(!items.includes(PASS) && !items.includes("What crossed"), `menu: ${items.join(", ")}`);
      await page.keyboard.press("Escape");
      assert.equal(await page.evaluate((k) => localStorage.getItem(k), WINDOWS), null, "no window record with the lab off");
      await snap(page, "labs-core-1-paper-off");
    });
    await check("paper on: a pane can be lent, given or copied from its menu, over a reload too", async () => {
      await setLab("paper", true);
      const passable = async () => {
        await openApp("Notes");
        const items = await viewMenu();
        assert.ok(items.includes(PASS) && items.includes("What crossed"), `menu: ${items.join(", ")}`);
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
  }

  // Notes on the left and a file in the Editor on the right: what seams and recall both need.
  let fileNo = 0;
  const twoPanes = async () => {
    await page.getByRole("button", { name: "1 pane", exact: true }).click(); await settle(600);
    await openApp("Notes");
    await page.getByRole("button", { name: "2 panes", exact: true }).click(); await settle(900);
    await openApp("Editor");
    const notes = await frameTitled("Notes");
    const editor = await frameTitled("Editor");
    // By its title: the other note's preview names "Alpha plan" too. Then wait until it is the note shown.
    await notes.locator("button.item", { hasText: /^Alpha plan/ }).first().click();
    await notes.waitForFunction(() => /cargo words/.test(document.querySelector("textarea.body")?.value ?? ""));
    if (!await editor.locator(".cm-content").count()) {
      await editor.locator("button.ed-btn", { hasText: "New file" }).click();
      await editor.locator("input.inp").first().fill(`seam-${++fileNo}.txt`);
      await editor.locator("input.inp").first().press("Enter");
    }
    await editor.locator(".cm-content").waitFor();
    return { notes, editor };
  };
  const onePane = async () => { await page.getByRole("button", { name: "1 pane", exact: true }).click(); await settle(900); };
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
      assert.equal(await badge.getAttribute("aria-label"), "Seam between Notes and Editor: 1 crossed this session");
      await snap(page, "labs-core-1-seams-on");
      await badge.click();
      assert.match(await page.locator(".seam-ledger").textContent() ?? "", /Notes → Editor: 1 piece of text/);
      await page.keyboard.press("Escape");
      await openLabs();
      assert.match(await page.locator("[data-seams-session]").textContent() ?? "", /Notes/, "Settings lists the crossing");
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
      const plain = async () => {
        // Settings took the pane: bring Notes back, and after a reload put its tabs back in the room.
        await openApp("Notes");
        const make = page.getByRole("button", { name: "Make a room from Notes" });
        if (!await beta.count() && await make.count()) await make.click();
        await beta.waitFor();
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
      await beta.waitFor();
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
      assert.equal(await related.getByRole("button", { name: "Open Harbour start beside Second quay" }).count(), 1, "the opener can be put beside it");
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
