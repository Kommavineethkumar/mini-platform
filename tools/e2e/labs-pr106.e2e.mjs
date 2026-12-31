// Labs live walk for pull request #106 (Labs round twenty), against the real host and the built shell: the new switch
// "Change it by pointing, in place" (labs.pointlive), Kin's "Group N tabs", Gravity's "Bring back", and Look again's count in
// the address bar. Each one is switched from Settings > Labs as a person would, seen working, seen over a reload, switched off
// and seen gone. Not in gate-list.txt. Needs the built shell, the packed apps and a Chromium for the engine:
//   pnpm build:ui && pnpm build:apps
//   MINI_DEV_UI=$PWD/ui/shell/dist MINI_SHOTS=$PWD/.labs-live/shots node tools/e2e/labs-pr106.e2e.mjs --binary target/debug/mini
// LABS=pointlive,kin runs only those.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";

process.env.MINI_ENGINE_LOCAL_DEV_MINI_ENGINE_CHROMIUM ??= process.env.CHROME || chromePath();
const { check, done, snap, startRealHost, openLabsTab } = await import("./lib.mjs");

const arg = (flag, fallback) => { const i = process.argv.indexOf(flag); return i > 0 ? process.argv[i + 1] : fallback; };
const only = (process.env.LABS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const wants = (id) => !only.length || only.includes(id);
const MOD = process.platform === "darwin" ? "Meta" : "Control";
const DAY = 86_400_000;
const NOTES = "dev.mini.notes";
const BROWSER = "dev.mini.browser";

// A small site: a thread of three pages that open each other in new tabs, and two pages whose text changes when told to.
// Every page is fetched afresh on each visit (`no-cache`) and may be kept; only /sealed asks that no copy be kept
// (`no-store`), which Look again honours (engine op docCache), so it never has a reading to count changes from.
let ledger = 1;
let sealed = 1;
const shell = (title, body) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body style="margin:0;font:16px system-ui">${body}</body></html>`;
const opens = (title, next) => shell(title, `<a href="${next}" target="_blank" style="position:fixed;inset:0;display:block;padding:40px">${title}: open the next page in a new tab</a>`);
const para = (n) => `<p>Paragraph ${n}. The harbour keeps a ledger of every tide, and the keeper reads it aloud each evening so that nobody forgets how the water moved.</p>`;
const site = createServer((req, res) => {
  const path = new URL(req.url, "http://x").pathname;
  const html = path === "/one" ? opens("Harbour one", "/two")
    : path === "/two" ? opens("Harbour two", "/three")
    : path === "/three" ? shell("Harbour three", "<h1>Harbour three</h1><p>The end of the thread.</p>")
    : path === "/ledger" ? shell("Tide ledger", `<article><h1>Tide ledger</h1>${[1, 2, 3, 4, 5, 6].map(para).join("")}${ledger > 1 ? "<p>A new entry: the spring tide came in two hours early and the keeper wrote it down twice to be sure of it.</p><p>A second new entry: the ferry now leaves from the north quay until the end of the month.</p>" : ""}${ledger > 2 ? "<p>A third new entry: the harbour light was relit on the east pier after a week of dark evenings on the water.</p>" : ""}</article>`)
    : path === "/sealed" ? shell("Sealed quay book", `<article><h1>Sealed quay book</h1>${[1, 2, 3, 4, 5, 6].map(para).join("")}${sealed > 1 ? "<p>A new entry: the spring tide came in two hours early and the keeper wrote it down twice to be sure of it.</p><p>A second new entry: the ferry now leaves from the north quay until the end of the month.</p>" : ""}</article>`)
    : path === "/plain" ? shell("Plain page", "<h1>Plain page</h1><p>Nothing here changes.</p>")
    : null;
  res.writeHead(html ? 200 : 404, { "content-type": "text/html; charset=utf-8", "cache-control": path === "/sealed" ? "no-store" : "no-cache" });
  res.end(html ?? "not found");
});
await new Promise((ok) => site.listen(0, "127.0.0.1", ok));
const SITE = `http://127.0.0.1:${site.address().port}`;

const packages = resolve(arg("--packages-dir", "packages/.local"));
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
const appSettings = (id) => api("GET", `/api/v1/apps/${id}/settings`);

const errors = [];
let browser;
try {
  for (const id of [NOTES, "dev.mini.agent", "dev.mini.engine.chromium", BROWSER]) await install(id);
  await api("PUT", "/api/v1/settings", { "browser.engine": "dev.mini.engine.chromium" });
  await invoke("notes.create.v1", { text: "Alpha plan\nthe first note carries the cargo words", pinned: true });
  await invoke("notes.create.v1", { text: "Beta follow up\nsee [[Alpha plan]] for the start", pinned: true });

  browser = await chromium.launch({ executablePath: process.env.CHROME || chromePath(), args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message.slice(0, 200)}`));
  // Allowed: an app with no settings to read (404 on the Labs page), and a pane refusing an app's own focus before a press.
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
    await openLabsTab(page);
    await page.waitForSelector('[data-setting="lab-kin"] [role=switch]:not([disabled])');
  };
  const labSwitch = (id) => page.locator(`[data-setting="lab-${id}"] [role=switch]`);
  /** Flip one lab from the Labs page and wait for the switch to say so. */
  const setLab = async (id, on) => {
    await openLabs();
    await labSwitch(id).scrollIntoViewIfNeeded();
    if ((await labSwitch(id).getAttribute("aria-checked")) !== String(on)) await labSwitch(id).click();
    await page.waitForSelector(`[data-setting="lab-${id}"] [role=switch][aria-checked="${on}"]:not([disabled])`);
    await settle(400);
  };
  /** Show what changed since the last visit left Labs: its switch is on the Browser's Watched pages, the same setting as before. */
  const setLookAgain = async (on) => { await api("PUT", `/api/v1/apps/${BROWSER}/settings`, { labsLookAgain: on }); await settle(800); };
  /** Reload, then say what the lab's switch reads. */
  const reloaded = async (id) => {
    await page.reload(); await boot(); await openLabs();
    return (await labSwitch(id).getAttribute("aria-checked")) === "true";
  };
  const palette = page.locator(".palette");
  const openPalette = async (query) => {
    // From the shell's own search button: an app that has taken the keyboard (the Agent's message box) may keep the shortcut.
    await page.getByRole("button", { name: /Search, open or ask/ }).first().click();
    await palette.waitFor();
    if (query) { await page.keyboard.type(query); await settle(600); }
  };
  const frameTitled = async (title) => {
    for (const f of page.frames()) if (f !== page.mainFrame() && await f.title().catch(() => "") === title) return f;
    throw new Error(`no app frame titled ${title}`);
  };
  const sidebarLayout = async (name) => {
    await page.getByRole("button", { name: /Sidebar menu: layout/ }).click();
    await page.locator("button.mi", { hasText: /^Layout: / }).click();
    await page.locator("button.mi", { hasText: name }).first().click();
    await settle(900);
  };
  const toastText = async () => (await page.locator(".toasts").allTextContents()).join(" | ");

  await page.goto(host.url);
  await boot();

  await check("Labs page: the four switches exist, can be used, and start as the registry says", async () => {
    await openLabs();
    for (const [id, on] of Object.entries({ point: true, pointlive: false, kin: true, gravity: true })) {
      assert.equal(await labSwitch(id).count(), 1, `one switch for ${id}`);
      assert.equal(await labSwitch(id).isDisabled(), false, `${id} can be switched`);
      assert.equal(await labSwitch(id).getAttribute("aria-checked"), String(on), `${id} default`);
    }
    await labSwitch("pointlive").scrollIntoViewIfNeeded();
    await snap(page, "labs-pr106-page");
  });

  // ---------------------------------------------------------------- pointlive
  if (wants("pointlive")) {
    const panel = page.locator(".pt-panel[role=dialog]");
    const leave = async () => { for (let i = 0; i < 4 && (await panel.count() || await page.locator(".pt-layer, .pt-veil").count()); i++) { await page.keyboard.press("Escape"); await settle(300); } };
    /** Arm pointing from the palette and press the middle of a part inside an app's frame. */
    const pointAt = async (app, selector) => {
      await openApp(app);
      const frame = await frameTitled(app);
      const box = await frame.locator(selector).first().boundingBox();
      assert.ok(box, `${app} shows ${selector}`);
      await openPalette("Change it by pointing");
      await page.keyboard.press("Enter");
      await settle(800);
      const x = box.x + Math.min(box.width / 2, 80), y = box.y + Math.min(box.height / 2, 60);
      await page.mouse.move(x - 20, y - 10, { steps: 3 });
      await page.mouse.move(x, y, { steps: 5 });
      await settle(900);
      await page.mouse.click(x, y);
      await panel.waitFor();
      await settle(900);
    };
    const sortRow = panel.locator('[data-point-setting="sort"]');

    await check("pointlive off: Notes' list opens a panel whose Sort row only leads to the settings page", async () => {
      await pointAt("Notes", '[data-mini-region="note-list"]');
      assert.equal(await panel.locator("select").count(), 0, "no list to change in the panel");
      assert.equal(await panel.locator("[role=switch]").count(), 0, "no switch in the panel");
      assert.equal(await panel.locator('button.pt-link[data-point-setting="sort"]').count(), 1, "the row is a link");
      assert.equal(await panel.getByRole("button", { name: /^Undo/ }).count(), 0, "no Undo");
      await snap(page, "labs-pr106-pointlive-off");
      await leave();
    });
    await check("pointlive on: the same row is a list, a choice saves in Notes at once, and Undo puts it back", async () => {
      await setLab("pointlive", true);
      await snap(page, "labs-pr106-pointlive-switch");
      await pointAt("Notes", '[data-mini-region="note-list"]');
      const select = sortRow.locator("select");
      await select.waitFor();
      assert.equal(await select.inputValue(), "recent");
      await select.selectOption("title");
      await settle(900);
      assert.equal((await appSettings(NOTES)).sort, "title", "Notes saved the choice");
      const undo = panel.getByRole("button", { name: "Undo Sort notes by" });
      await undo.waitFor();
      await snap(page, "labs-pr106-pointlive-on");
      await undo.click();
      await settle(900);
      assert.equal((await appSettings(NOTES)).sort ?? "recent", "recent", "Undo saved the value before");
      assert.equal(await select.inputValue(), "recent");
      assert.equal(await undo.count(), 0, "nothing left to undo");
      await select.selectOption("title");
      await settle(700);
      await page.keyboard.press(`${MOD}+z`);
      await settle(900);
      assert.equal((await appSettings(NOTES)).sort ?? "recent", "recent", `${MOD}+Z undoes too`);
      await leave();
    });
    await check("pointlive on: the Agent's settings stay a link", async () => {
      await pointAt("Agent", "textarea, [contenteditable=true]");
      assert.equal(await panel.locator("select").count(), 0, "no list");
      assert.equal(await panel.locator("[role=switch]").count(), 0, "no switch");
      assert.ok(await panel.locator("button.pt-link").count() >= 1, "a link to the Agent's settings");
      await snap(page, "labs-pr106-pointlive-agent");
      await leave();
    });
    await check("pointlive on over a reload, then off: the row is a link again and nothing was saved", async () => {
      assert.equal(await reloaded("pointlive"), true, "switch on after reload");
      await pointAt("Notes", '[data-mini-region="note-list"]');
      await sortRow.locator("select").waitFor();
      await leave();
      await setLab("pointlive", false);
      await pointAt("Notes", '[data-mini-region="note-list"]');
      assert.equal(await panel.locator("select").count(), 0, "no list to change in the panel");
      assert.equal(await panel.locator('button.pt-link[data-point-setting="sort"]').count(), 1, "the row is a link");
      await leave();
      assert.equal(await reloaded("pointlive"), false, "switch off after reload");
      assert.equal((await appSettings(NOTES)).sort ?? "recent", "recent");
    });
  }

  // The three Browser tabs every later section uses: "one" opened "two", which opened "three" (each link opens a new tab).
  const browserFrame = async () => frameTitled("Browser").catch(async () => { for (const f of page.frames()) if (await f.locator("form.start-search").count().catch(() => 0)) return f; throw new Error("no Browser frame"); });
  const tabsNow = async () => (await invoke("browser.tabs.group.v1", {})).output;
  const address = page.getByRole("button", { name: /^Address|Search or type an address/ }).first();
  /** Type into the band's address field and leave its suggestions open. */
  const typeAddress = async (text) => { const field = page.locator("[data-testid=band-address] input"); if (await field.count()) await field.click(); else await address.click(); await settle(500); await page.keyboard.press(`${MOD}+a`); await page.keyboard.type(text); await settle(1200); };
  const goTo = async (url) => { await typeAddress(url); await page.keyboard.press("Enter"); await settle(4500); };
  const bandNotes = page.locator(".bb-sug .bb-note");
  if (wants("kin") || wants("gravity") || wants("lookagain")) {
    await check("three Browser tabs, each opened from the one before", async () => {
      await openApp("Browser");
      const bf = await browserFrame();
      const start = bf.locator("form.start-search input").first();
      await start.click(); await start.fill(`${SITE}/one`); await start.press("Enter"); await settle(4000);
      const box = await (await bf.frameElement()).boundingBox();
      assert.ok(box, "the Browser's pane is on screen");
      for (let i = 0; i < 2; i++) { await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2 + 60); await settle(3500); }
      const out = await tabsNow();
      assert.deepEqual(out.tabs.map((t) => t.title).sort(), ["Harbour one", "Harbour three", "Harbour two"]);
      assert.equal(out.groups.length, 0, "no groups yet");
    });
  }

  // ---------------------------------------------------------------- kin: Make a stack
  if (wants("kin")) {
    const thread = page.locator("section.rm-kin");
    const rowTwo = page.locator("nav.sb-scroll button.sb-r", { hasText: "Harbour two" }).first();
    const stack = thread.getByRole("button", { name: /^Group 3 tabs/ });
    const showThread = async () => { await rowTwo.focus(); await page.keyboard.press("k"); await settle(700); };
    await check("kin off: K on a row shows no thread, so there is nothing to stack", async () => {
      await setLab("kin", false);
      await openApp("Browser");
      await sidebarLayout(/^Rooms/);
      await showThread();
      assert.equal(await thread.count(), 0, "no thread");
      assert.equal(await page.getByRole("button", { name: /^Group \d+ tabs/ }).count(), 0, "no stack button");
      await snap(page, "labs-pr106-kin-off");
    });
    await check("kin on: the thread of a tab offers \"Group 3 tabs\", and the press groups them in the Browser", async () => {
      await setLab("kin", true);
      await openApp("Browser");
      await showThread();
      await thread.waitFor();
      assert.equal(await stack.count(), 1, "one stack button");
      assert.equal((await stack.textContent())?.trim(), "Group 3 tabs");
      await snap(page, "labs-pr106-kin-thread");
      await stack.click(); await settle(1500);
      const out = await tabsNow();
      assert.equal(out.groups.length, 1, "one new group");
      assert.equal(out.tabs.filter((t) => t.group).length, 3, "all three tabs are in it");
      assert.match(await toastText(), /Grouped 3 tabs/);
      await snap(page, "labs-pr106-kin-stacked");
    });
    await check("kin on: Undo on the toast takes the stack apart and closes nothing", async () => {
      await page.locator(".toasts").getByRole("button", { name: /Undo/ }).first().click(); await settle(1500);
      const out = await tabsNow();
      assert.equal(out.groups.length, 0, "the group is gone");
      assert.equal(out.tabs.length, 3, "the tabs stay open");
      assert.equal(out.tabs.filter((t) => t.group).length, 0, "none is grouped");
      await snap(page, "labs-pr106-kin-undone");
    });
    await check("kin on over a reload, then off: the thread and its button are gone again", async () => {
      assert.equal(await reloaded("kin"), true, "switch on after reload");
      await openApp("Browser");
      await showThread();
      assert.equal(await stack.count(), 1, "the button is back after a reload");
      await page.keyboard.press("Escape");
      await setLab("kin", false);
      await openApp("Browser");
      await showThread();
      assert.equal(await thread.count(), 0, "no thread");
      assert.equal(await reloaded("kin"), false, "switch off after reload");
      assert.equal((await tabsNow()).groups.length, 0, "and no group was left behind");
      await setLab("kin", true);
    });
  }

  // ---------------------------------------------------------------- lookagain: change counts in the address bar
  if (wants("lookagain")) {
    await check("lookagain on: a page Mini saw change wears \"2 changes since …\" in the address bar's suggestions", async () => {
      await setLookAgain(true);
      await openApp("Browser");
      await goTo(`${SITE}/ledger`);
      await goTo(`${SITE}/plain`);
      ledger = 2;
      await goTo(`${SITE}/ledger`);
      await goTo(`${SITE}/plain`);
      // Words the row's title does not start with: Enter would search for them, so the row wears its count but the footer says "go".
      await typeAddress("ledger");
      assert.deepEqual((await bandNotes.allTextContents()).map((t) => t.replace(/since .*/, "since")), ["2 changes since"]);
      assert.match(await page.locator(".bb-foot").textContent() ?? "", /(↵|Enter) go/);
      // The start of its title: Enter opens that row, and the footer says where.
      await typeAddress("tide");
      assert.deepEqual((await bandNotes.allTextContents()).map((t) => t.replace(/since .*/, "since")), ["2 changes since"]);
      assert.match(await page.locator(".bb-foot").textContent() ?? "", /open at the change/);
      await snap(page, "labs-pr106-lookagain-on");
    });
    await check("lookagain on: Enter on that row opens the page at the change", async () => {
      await page.keyboard.press("Enter"); await settle(6000);
      const bf = await browserFrame();
      assert.equal((await tabsNow()).tabs.filter((t) => t.title === "Tide ledger").length, 1, "the ledger is open");
      assert.ok(await bf.locator(".la-panel").count() >= 1, "the changes panel is open");
      await snap(page, "labs-pr106-lookagain-opened");
      // Looked at now: the row no longer wears a count.
      await page.keyboard.press("Escape");
      await goTo(`${SITE}/plain`);
      await typeAddress("tide");
      assert.ok(await page.locator(".bb-sug [role=option]").count() >= 1, "the suggestions are open");
      assert.equal(await bandNotes.count(), 0, "nothing unseen, no count");
      await page.keyboard.press("Escape");
    });
    await check("lookagain on: a page whose site asked that no copy be kept (no-store) changes and wears no count", async () => {
      await goTo(`${SITE}/sealed`);
      await goTo(`${SITE}/plain`);
      sealed = 2;
      await goTo(`${SITE}/sealed`);
      await goTo(`${SITE}/plain`);
      await typeAddress("sealed");
      assert.ok(await page.locator(".bb-sug [role=option]").count() >= 1, "the suggestions are open");
      // A count here means the host answered nothing for docCache: a binary older than the op, not the one under test.
      assert.equal(await bandNotes.count(), 0, "nothing was kept, so nothing is counted");
      await page.keyboard.press("Escape");
    });
    await check("lookagain off: the same page's row is plain, over a reload too", async () => {
      ledger = 3;
      await goTo(`${SITE}/ledger`);
      await goTo(`${SITE}/plain`);
      await typeAddress("tide");
      assert.equal(await bandNotes.count(), 1, "a new unseen change wears a count while it is on");
      await page.keyboard.press("Escape");
      await setLookAgain(false);
      await openApp("Browser");
      await typeAddress("tide");
      assert.ok(await page.locator(".bb-sug [role=option]").count() >= 1, "the suggestions are open");
      assert.equal(await bandNotes.count(), 0, "no count with the switch off");
      assert.match(await page.locator(".bb-foot").textContent() ?? "", /(↵|Enter) go/);
      await snap(page, "labs-pr106-lookagain-off");
      await page.keyboard.press("Escape");
      await page.reload(); await boot();
      assert.equal((await appSettings(BROWSER)).labsLookAgain, false, "switch off after reload");
      await openApp("Browser");
      await typeAddress("tide");
      assert.equal(await bandNotes.count(), 0, "still no count after a reload");
      await page.keyboard.press("Escape");
    });
  }

  // ---------------------------------------------------------------- gravity: Bring back
  if (wants("gravity")) {
    const view = page.getByRole("radiogroup", { name: "Sidebar view" });
    const sort = page.locator('[role=radiogroup][aria-label="Sort tabs"]');
    const offer = page.locator(".th-resurface");
    const everything = page.getByRole("button", { name: "Show everything", exact: true });
    // With the Browser in front the sidebar is the Browser's own; the lists of every app are one press away.
    const tabsLens = async () => { await openApp("Browser"); if (await everything.count()) { await everything.first().click(); await settle(); } await view.getByRole("radio", { name: /Tabs/ }).click(); await settle(1200); };
    const listed = async () => (await page.locator("nav.sb-scroll .sb-item[data-entry] button.sb-r").allTextContents()).join(" | ");
    await check("gravity on, ten days later: a sunk tab related to the one in front is offered back", async () => {
      // The list has its sort control from eight rows on: six notes beside the tabs.
      for (let i = 1; i <= 6; i++) await invoke("notes.create.v1", { text: `Gravity note ${i}`, pinned: true });
      await setLab("gravity", true);
      await sidebarLayout(/^Classic/);
      await tabsLens();
      await sort.getByRole("radio", { name: "Most used" }).click(); await settle(3000);
      assert.equal(await offer.count(), 0, "nothing has sunk yet, so nothing is offered");
      // Only the clock moves: the tabs are left alone for ten days, so the light ones sink into Later.
      await page.clock.setFixedTime(Date.now() + 10 * DAY);
      await page.reload(); await boot();
      await tabsLens();
      await offer.waitFor();
      assert.match(await offer.getAttribute("aria-label") ?? "", /^Tabs in Later related to /);
      assert.match(await offer.locator(".th-rs-t").textContent() ?? "", /moved to Later and (is|are) related to/);
      assert.equal(await offer.getByRole("button", { name: /^Bring back/ }).count(), 1);
      assert.equal(await offer.getByRole("button", { name: /^Not now/ }).count(), 1);
      await snap(page, "labs-pr106-gravity-offer");
    });
    await check("gravity on: Bring back returns the tab to the list with an Undo, and Undo sinks it again", async () => {
      const name = (await offer.locator(".th-rs-list .t").first().textContent())?.trim() ?? "";
      assert.ok(name, "the offer names a tab");
      assert.ok(!(await listed()).includes(name), `${name} is not on the list before`);
      await offer.getByRole("button", { name: /^Bring back/ }).click(); await settle(1200);
      assert.equal(await offer.count(), 0, "the offer is gone");
      assert.ok((await listed()).includes(name), `${name} is back on the list`);
      assert.match(await toastText(), /Brought .* back/);
      await snap(page, "labs-pr106-gravity-back");
      await page.locator(".toasts").getByRole("button", { name: /Undo/ }).first().click(); await settle(1200);
      assert.ok(!(await listed()).includes(name), `${name} sank again`);
      await offer.waitFor();
    });
    await check("gravity on: Not now hides the offer and moves nothing", async () => {
      const before = await listed();
      await offer.getByRole("button", { name: /^Not now/ }).click(); await settle(800);
      assert.equal(await offer.count(), 0, "the offer is gone");
      assert.equal(await listed(), before, "the list is as it was");
      await snap(page, "labs-pr106-gravity-notnow");
    });
    await check("gravity off: no offer and no sort, over a reload too", async () => {
      // A reload forgets "Not now" (it lasts the session), so the offer would be back if the lab still ran.
      await setLab("gravity", false);
      await tabsLens();
      assert.equal(await offer.count(), 0, "no offer");
      assert.equal(await sort.count(), 0, "no sort control");
      assert.equal(await reloaded("gravity"), false, "switch off after reload");
      await tabsLens();
      assert.equal(await offer.count(), 0, "no offer after a reload");
      assert.equal(await sort.count(), 0, "no sort control after a reload");
      await snap(page, "labs-pr106-gravity-off");
    });
  }

} catch (e) {
  await check("the walk ran to its end", () => { throw e; });
} finally {
  await browser?.close();
  await host.close();
  site.close();
}
done(errors);
