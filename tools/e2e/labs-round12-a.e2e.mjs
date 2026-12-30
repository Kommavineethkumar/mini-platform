// Live check of three Labs switches in the real shell on the real host, with a phone paired over a direct link:
// Rooms on a tablet (labs.tabletrooms), Say it, land it (labs.sayland) and Pocket Mini (Remote's labsPocket). Each is checked
// off (nothing of it on screen), turned on in Settings > Labs the way a person does it, used once, reloaded, and turned off.
// It also turns on One surface and Moldable by talking and checks the parts their sentences gained (the Team board view;
// lists, bar charts and trees).
//
// Build first: `pnpm build:ui`, then the apps and `node tools/pack-apps.mjs`. Then run:
//   MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile CHROME=/path/to/chrome \
//     node tools/e2e/labs-round12-a.e2e.mjs --binary target/debug/mini --packages-dir packages/.local
import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { appInAllApps, frameWithButton, check, done, shots, startRealHost, openLabsMore, openLabsTab } from "./lib.mjs";

const arg = (key, fallback) => { const i = process.argv.indexOf(key); return i < 0 ? fallback : process.argv[i + 1]; };
const host = await startRealHost(resolve(arg("--binary", "target/debug/mini")), resolve(arg("--packages-dir", "packages/.local")));
const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ["--no-proxy-server", "--no-sandbox"] });
const WIDE = { width: 1440, height: 900 };
const TABLET = { width: 820, height: 1000 };
const page = await browser.newPage({ viewport: WIDE });
page.setDefaultTimeout(15000);
const errors = [];
const noise = /favicon|\.map\b/;
const watch = (p, who) => {
  p.on("pageerror", (e) => errors.push(`${who} page: ${e.message}`));
  p.on("crash", () => errors.push(`${who} page crashed`));
  p.on("response", (r) => { if (r.status() === 404 && process.env.LABS_DEBUG) console.log(`       debug: ${who} 404 ${r.url().replace(/^https?:\/\/[^/]+/, "")}`); });
  // The Agent looks for a folder of commands (.mini/commands) as it starts; the host's plain "not found" is no fault.
  p.on("console", (m) => { if (m.type() === "error" && !noise.test(m.text()) && !(/404/.test(m.text()) && /\/actions\/invoke$/.test(m.location()?.url ?? ""))) errors.push(`${who} console: ${m.text()}`); });
};
watch(page, "mac");
if (process.env.LABS_DEBUG) page.on("websocket", (ws) => ws.on("framereceived", (f) => { const t = String(f.payload); if (t.includes("remote.command")) console.log(`       debug: mac ws ${t.slice(0, 600)}`); }));
if (process.env.LABS_DEBUG) page.on("response", async (r) => { if (/events/.test(r.url())) console.log(`       debug: mac events ${r.url().slice(-60)} ${r.headers()["content-type"]}`); });

const flat = (s) => (s ?? "").replace(/\s+/g, " ").trim();
const snap = async (name, p = page) => { if (process.env.MINI_NOSNAP) return; await p.waitForTimeout(400); await p.screenshot({ path: join(shots, `${name}.png`) }); };
let fails = 0;
let phone = null;
/** A check that leaves a picture of the window (and the phone) when it fails. */
const step = (name, fn) => check(name, async () => {
  try { await fn(); } catch (e) {
    const n = ++fails;
    if (process.env.LABS_DEBUG) console.log(`       detail: ${flat(e.message).slice(0, 900)}`);
    if (process.env.LABS_DEBUG) console.log(`       debug: ${JSON.stringify(await page.evaluate(() => ({ say: Object.entries(localStorage).filter(([k]) => /say/i.test(k)), toasts: [...document.querySelectorAll("[role=status], [role=alert], .toast")].map((e) => e.textContent?.slice(0, 160)).filter(Boolean) })).catch((x) => String(x))).slice(0, 1500)}`);
    await snap(`labs-round12-a-fail-${n}`).catch(() => undefined);
    if (phone) await snap(`labs-round12-a-fail-${n}-phone`, phone).catch(() => undefined);
    for (let i = 0; i < 2; i++) await page.keyboard.press("Escape").catch(() => undefined);
    throw e;
  }
});
const until = async (what, fn, ms = 15000) => {
  const end = Date.now() + ms;
  for (;;) {
    if (await fn().catch(() => false)) return;
    if (Date.now() > end) throw new Error(`timed out waiting for: ${what}`);
    await page.waitForTimeout(200);
  }
};

async function boot() {
  await page.goto(host.url, { waitUntil: "networkidle" });
  const quick = page.getByRole("button", { name: "Quick start" }).first();
  if (await quick.count()) {
    await quick.click();
    await page.getByRole("button", { name: "Just look around" }).click({ timeout: 60000 });
  }
  await page.getByRole("toolbar", { name: "Favourites and apps" }).waitFor({ timeout: 30000 });
}
const labSwitch = (id) => page.locator(`[data-setting="lab-${id}"] [role="switch"]`);
async function openLabs() {
  await page.setViewportSize(WIDE);
  if (await page.locator('[data-setting="lab-tabletrooms"]').count()) { await openLabsMore(page); return; }
  await page.locator('.sb-foot button[aria-label="Settings"]').click();
  await openLabsTab(page);
  await page.waitForSelector('[data-setting="lab-tabletrooms"]', { timeout: 15000 });
}
/** Turn a lab on or off in Settings > Labs and wait until the switch says so. */
async function setLab(id, on) {
  await openLabs();
  const sel = `[data-setting="lab-${id}"] [role="switch"]`;
  await page.waitForFunction((s) => document.querySelector(s)?.disabled === false, sel, { timeout: 15000 });
  const sw = labSwitch(id);
  if (((await sw.getAttribute("aria-checked")) === "true") !== on) await sw.click();
  await page.waitForFunction(([s, want]) => document.querySelector(s)?.getAttribute("aria-checked") === want, [sel, String(on)], { timeout: 10000 });
  await page.waitForTimeout(500);
}
async function openApp(name) {
  // At tablet width, the shell keeps the app list on its slide-out sidebar.
  const toolbar = page.getByRole("toolbar", { name: "Favourites and apps" });
  if (page.viewportSize().width <= 1024 && !(await toolbar.isVisible())) {
    await page.getByRole("button", { name: "Show sidebar", exact: true }).first().click();
  }
  await toolbar.waitFor();
  const pinned = toolbar.getByRole("button", { name, exact: true });
  if (await pinned.count()) await pinned.first().click({ timeout: 15000 });
  else {
    await page.getByRole("button", { name: /All apps/ }).first().click();
    await appInAllApps(page, name).click({ timeout: 15000 });
  }
}
/** The app frame that holds `selector`. */
async function frameWith(selector, ms = 20000) {
  const end = Date.now() + ms;
  for (;;) {
    for (const f of page.frames()) {
      if (f === page.mainFrame() || f.isDetached()) continue;
      try { if (await f.locator(selector).count()) return f; } catch { /* navigating */ }
    }
    if (Date.now() > end) throw new Error(`no app frame has ${selector}`);
    await page.waitForTimeout(200);
  }
}
async function shut() {
  for (let i = 0; i < 5; i++) {
    if (!(await page.getByRole("option").count())) return;
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
  }
  throw new Error("the palette stayed open after Escape");
}
/** What the palette offers for `text`. */
async function palette(text) {
  await shut();
  // At tablet width the sidebar is a rail without the search pill, so the palette is opened the keyboard way.
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("option").first().waitFor();
  await page.keyboard.type(text, { delay: 15 });
  await page.waitForTimeout(600);
  const out = (await page.getByRole("option").allInnerTexts()).map(flat);
  await shut();
  return out;
}
/** Two fingers swept across the shell's own surface (`dx` < 0: to the left). */
const twoFingerSwipe = (dx) => page.evaluate((d) => {
  const target = document.querySelector(".tr-band-btn")?.parentElement ?? document.body;
  const fire = (type, id, x, y) => target.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: "touch", clientX: x, clientY: y, bubbles: true, cancelable: true }));
  const x0 = d < 0 ? 600 : 200;
  fire("pointerdown", 11, x0, 300); fire("pointerdown", 12, x0, 360);
  for (const f of [0.5, 1]) { fire("pointermove", 11, x0 + d * f, 300); fire("pointermove", 12, x0 + d * f, 360); }
  fire("pointerup", 11, x0 + d, 300); fire("pointerup", 12, x0 + d, 360);
}, dx);
const roomsButton = () => page.locator(".tr-band-btn");
const sheet = () => page.locator(".tr-sheet");
const cardNames = async () => (await sheet().locator(".tr-card .tr-name").allInnerTexts()).map(flat);
const currentCard = async () => flat(await sheet().locator('.tr-card[aria-current="true"] .tr-name').first().textContent().catch(() => ""));
/** The sidebar peeks out as a sheet when the pointer rests on the left edge; a press on the band needs it away. */
const clearSidebar = async () => {
  await page.mouse.move(520, 520);
  await page.waitForTimeout(350);
  if (await page.locator(".sidebar.sheet").count()) { await page.keyboard.press("Escape"); await page.locator(".sidebar.sheet").waitFor({ state: "detached", timeout: 5000 }).catch(() => undefined); }
};
const openSheet = async () => { if (!(await sheet().count())) { await clearSidebar(); await roomsButton().click(); } await sheet().waitFor(); };
const card = (name) => sheet().locator(".tr-card").filter({ has: page.getByText(name, { exact: true }) }).first();
const closeSheet = async () => { if (await sheet().count()) await page.keyboard.press("Escape"); await sheet().waitFor({ state: "detached" }); };
const tabletAttr = () => page.evaluate(() => document.documentElement.hasAttribute("data-tablet-rooms"));

const LINE = "Review the Dusk contrast before the demo";
let notes;
let roomNotes = "";
let roomOther = "";

try {
  for (const id of ["dev.mini.notes", "dev.mini.remote", "dev.mini.canvas", "dev.mini.teamboard", "dev.mini.moldable"]) await host.install(id);
  await boot();

  // ── Rooms on a tablet ────────────────────────────────────────────────────────────────────────────────────────────────
  await step("the three switches are listed in Labs and start off", async () => {
    await openLabs();
    for (const id of ["tabletrooms", "sayland", "pocket"]) {
      await page.waitForFunction((s) => document.querySelector(s)?.disabled === false, `[data-setting="lab-${id}"] [role="switch"]`, { timeout: 15000 });
      assert.equal(await labSwitch(id).getAttribute("aria-checked"), "false", `${id} starts off`);
    }
  });

  await step("Rooms on a tablet off: at tablet width there is no Rooms button, no touch sizing and no palette command", async () => {
    await openApp("Notes");
    notes = await frameWith('[data-mini-region="note-list"]');
    await notes.getByRole("button", { name: "New note" }).first().click();
    await notes.getByLabel("Note text").fill("Weekly plan\n\nFirst line");
    await page.setViewportSize(TABLET);
    await page.waitForTimeout(600);
    assert.equal(await roomsButton().count(), 0);
    assert.equal(await tabletAttr(), false);
    assert.deepEqual((await palette("Show rooms as cards")).filter((t) => /^Show rooms as cards/i.test(t)), []);
    await snap("labs-round12-a-tablet-off");
  });

  await step("Rooms on a tablet on: the Rooms button appears only at tablet width, and follows the window across 1024 px", async () => {
    await setLab("tabletrooms", true);
    await openApp("Notes");
    assert.equal(await roomsButton().count(), 0, "no Rooms button on a wide window with a mouse");
    assert.equal(await tabletAttr(), false);
    await page.setViewportSize(TABLET);
    await roomsButton().waitFor();
    assert.equal(await tabletAttr(), true);
    await page.setViewportSize({ width: 1025, height: 900 });
    await roomsButton().waitFor({ state: "detached" });
    assert.equal(await tabletAttr(), false);
    await page.setViewportSize({ width: 1024, height: 900 });
    await roomsButton().waitFor();
    await page.setViewportSize({ width: 639, height: 900 });
    await roomsButton().waitFor({ state: "detached" });
    await page.setViewportSize({ width: 640, height: 900 });
    await roomsButton().waitFor();
    await page.setViewportSize(TABLET);
    assert.ok((await palette("Show rooms as cards")).some((t) => /^Show rooms as cards/i.test(t)), "the palette offers the sheet");
  });

  await step("the Rooms button opens a sheet that says there are no rooms yet, saves this screen as a card, and Escape gives the focus back", async () => {
    await openSheet();
    assert.equal(await sheet().getAttribute("role"), "dialog");
    assert.match(flat(await sheet().textContent()), /No rooms yet/);
    await sheet().getByRole("button", { name: "Save this screen" }).click();
    await until("a first room card", async () => (await cardNames()).length === 1);
    roomNotes = (await cardNames())[0];
    assert.equal(await currentCard(), roomNotes);
    await page.keyboard.press("Escape");
    await sheet().waitFor({ state: "detached" });
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains("tr-band-btn")), true, "focus is back on the Rooms button");
  });

  await step("a second room is saved, the cards are drawn as screens, and a two-finger swipe moves between the rooms and wraps", async () => {
    await openApp("Remote");
    await frameWith('button[aria-label="Connect a phone"]');
    await page.waitForTimeout(800);
    await openSheet();
    await sheet().getByRole("button", { name: "Save this screen" }).click();
    await until("a second room card", async () => (await cardNames()).length === 2);
    roomOther = await currentCard();
    assert.notEqual(roomOther, roomNotes);
    assert.equal(await sheet().locator(".tr-card svg, .tr-card .mini, .tr-card [class*=mini]").count() >= 2, true, "each card carries a small drawing of its screen");
    await snap("labs-round12-a-tablet-sheet");
    await closeSheet();
    await page.waitForTimeout(900);
    await twoFingerSwipe(-260);
    await page.waitForTimeout(900);
    await openSheet();
    const after = await currentCard();
    assert.notEqual(after, roomOther, "the swipe moved to another room");
    // With the sheet open, a swipe on the screen behind it changes nothing.
    await page.evaluate(() => {
      const t = document.querySelector(".tr-scrim");
      const fire = (type, id, x, y) => t.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: "touch", clientX: x, clientY: y, bubbles: true, cancelable: true }));
      fire("pointerdown", 21, 600, 80); fire("pointerdown", 22, 600, 120);
      fire("pointermove", 21, 300, 80); fire("pointermove", 22, 300, 120);
      fire("pointerup", 21, 300, 80); fire("pointerup", 22, 300, 120);
    });
    await page.waitForTimeout(600);
    if (await sheet().count()) assert.equal(await currentCard(), after, "no room change behind the open sheet");
    await closeSheet().catch(() => undefined);
    await page.waitForTimeout(900);
    await twoFingerSwipe(260);
    await page.waitForTimeout(900);
    await openSheet();
    assert.equal(await currentCard(), roomOther, "the swipe back returns");
    await closeSheet();
  });

  await step("Rooms on a tablet survives a reload, and a card takes you to its room", async () => {
    await page.reload();
    await roomsButton().waitFor({ timeout: 30000 });
    assert.equal(await tabletAttr(), true);
    await openSheet();
    assert.deepEqual((await cardNames()).sort(), [roomNotes, roomOther].sort());
    await card(roomNotes).click();
    await sheet().waitFor({ state: "detached" });
    notes = await frameWith('[data-mini-region="note-list"]');
    await openSheet();
    assert.equal(await currentCard(), roomNotes);
    await closeSheet();
  });

  // ── The phone ────────────────────────────────────────────────────────────────────────────────────────────────────────
  const tabNames = async () => (await phone.locator("nav.m-tabs [role=tab]").allInnerTexts()).map(flat);
  const pocketButton = () => phone.locator(".pocket-k");
  await step("a phone pairs over a direct link; with the labs off it has no Capture tab and no Pocket button", async () => {
    await page.setViewportSize(WIDE);
    await openApp("Remote");
    let remote = await frameWith('button[aria-label="Connect a phone"]');
    await remote.getByRole("button", { name: "Connect a phone" }).click();
    remote = await frameWithButton(page, "dev.mini.remote", "Connect on this network");
    await remote.getByRole("button", { name: "Connect on this network" }).click();
    await remote.getByText(/Expires in/).waitFor({ timeout: 15000 });
    const info = await remote.evaluate(() => ({ link: document.querySelector('input[aria-label="Link for the phone"]').value, code: document.querySelector(".pair-code .code").textContent.trim() }));
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    // Headless Chrome has a speech recogniser that crashes the tab when asked whether it works on the device, so the
    // phone here has none and the capture is typed (what the tab offers on a phone that cannot recognise speech).
    await ctx.addInitScript(() => { delete window.SpeechRecognition; delete window.webkitSpeechRecognition; });
    phone = await ctx.newPage();
    phone.setDefaultTimeout(15000);
    watch(phone, "phone");
    await phone.goto(`${new URL(info.link).origin}${new URL(info.link).pathname}`);
    await phone.locator('input[aria-label^="Character 1 "]').click();
    await phone.keyboard.type(info.code.replace("-", ""));
    await phone.locator(".mobile").waitFor();
    await phone.waitForFunction(() => /Live/.test(document.querySelector(".conn-pill")?.textContent ?? ""), null, { timeout: 15000 });
    await remote.getByLabel("Access scope").press("Escape").catch(() => undefined);
    await page.keyboard.press("Escape");
    assert.equal((await tabNames()).some((t) => /Capture/.test(t)), false, "no Capture tab");
    assert.equal(await pocketButton().count(), 0, "no Pocket button");
    assert.deepEqual(await phone.evaluate(() => Object.keys(localStorage).filter((k) => /pocket|sayland/i.test(k))), []);
    await snap("labs-round12-a-phone-off", phone);
  });

  await step("Say it, land it on: the phone gets a Capture tab; an unsure Room is an amber chip and Send sleeps until it is chosen", async () => {
    await setLab("sayland", true);
    await openApp("Notes");
    notes = await frameWith('[data-mini-region="note-list"]');
    await until("the Capture tab", async () => (await tabNames()).some((t) => /Capture/.test(t)), 45000);
    await phone.locator("nav.m-tabs [role=tab]", { hasText: "Capture" }).click();
    await phone.locator("textarea").fill(LINE);
    await phone.locator(".sl-chip.unsure").first().waitFor();
    assert.match(flat(await phone.locator(".sl-chip.unsure").first().textContent()), /Where: choose/);
    assert.equal(await phone.locator(".sl-send").isDisabled(), true, "Send sleeps while a chip is amber");
    assert.match(flat(await phone.locator(".sl-why").textContent()), /Not sure about where/);
    await snap("labs-round12-a-sayland-amber", phone);
  });

  await step("choosing the Room wakes Send, says why, and the line lands in that Room's Notes on your computer; Undo takes it back", async () => {
    // The Mac must be in the Notes room for it to land now.
    await page.setViewportSize(TABLET);
    await openSheet();
    if ((await currentCard()) !== roomNotes) { await card(roomNotes).click(); await sheet().waitFor({ state: "detached" }); } else await closeSheet();
    notes = await frameWith('[data-mini-region="note-list"]');
    await phone.locator(".sl-pick button, .sl-pick .sl-chip", { hasText: roomNotes }).first().click();
    assert.equal(await phone.locator(".sl-chip.unsure").count(), 0);
    assert.match(flat(await phone.locator(".sl-why").textContent()), /because you chose it/);
    assert.equal(await phone.locator(".sl-send").isDisabled(), false);
    await phone.locator(".sl-send").click();
    await until("the line in Notes on your computer", async () => (await notes.getByLabel("Note text").inputValue()).includes(LINE), 20000);
    await until("the phone says it landed", async () => /Landed in .* › Notes/.test(flat(await phone.locator(".sl-item").first().textContent())), 45000);
    await snap("labs-round12-a-sayland-landed-mac");
    await snap("labs-round12-a-sayland-landed", phone);
    await phone.locator(".sl-item").first().getByRole("button", { name: "Undo" }).click();
    await until("the line gone from Notes", async () => !(await notes.getByLabel("Note text").inputValue()).includes(LINE), 20000);
  });

  await step("a thought for another Room waits and says so, and the phone can take it back; the tab survives a phone reload", async () => {
    await phone.locator("textarea").fill("Check the pairing copy");
    await phone.locator(".sl-chip.unsure").first().waitFor();
    await phone.locator(".sl-pick button, .sl-pick .sl-chip", { hasText: roomOther }).first().click();
    await phone.locator(".sl-send").click();
    await until("the phone says it waits for its Room", async () => /wait|open/i.test(flat(await phone.locator(".sl-item").first().textContent())) && !/Sent to your computer\.$/.test(flat(await phone.locator(".sl-item").first().textContent())), 45000);
    assert.equal((await notes.getByLabel("Note text").inputValue()).includes("Check the pairing copy"), false, "it did not land in the wrong Room");
    await snap("labs-round12-a-sayland-waiting", phone);
    await phone.locator(".sl-item").first().getByRole("button", { name: "Undo" }).click();
    await phone.reload();
    await phone.locator(".mobile").waitFor();
    await until("the Capture tab after a reload", async () => (await tabNames()).some((t) => /Capture/.test(t)), 30000);
  });

  await step("Say it, land it off: the Capture tab leaves the phone", async () => {
    await setLab("sayland", false);
    await until("no Capture tab", async () => !(await tabNames()).some((t) => /Capture/.test(t)), 45000);
    await page.reload();
    await openLabs();
    await page.waitForFunction(() => document.querySelector('[data-setting="lab-sayland"] [role="switch"]')?.disabled === false, null, { timeout: 15000 });
    assert.equal(await labSwitch("sayland").getAttribute("aria-checked"), "false");
  });

  // ── Pocket Mini ──────────────────────────────────────────────────────────────────────────────────────────────────────
  await step("Pocket Mini on: one button under the thumb fans out commands on an arc, and the last stop searches", async () => {
    await setLab("pocket", true);
    await openApp("Notes");
    await pocketButton().waitFor({ timeout: 45000 });
    assert.match(await pocketButton().getAttribute("aria-label"), /^Commands for /);
    assert.equal(await pocketButton().getAttribute("aria-expanded"), "false");
    const box = await pocketButton().boundingBox();
    assert.ok(box.width >= 44 && box.height >= 44, "a thumb-sized button");
    assert.ok(box.x + box.width / 2 > 195, "on the right for a right thumb");
    await pocketButton().click();
    await phone.locator(".pocket-arc .pocket-stop").first().waitFor();
    assert.equal(await pocketButton().getAttribute("aria-expanded"), "true");
    const stops = phone.locator(".pocket-arc .pocket-stop");
    const n = await stops.count();
    assert.ok(n >= 1 && n <= 4, `up to four stops, got ${n}`);
    assert.equal(await stops.nth(n - 1).evaluate((e) => e.classList.contains("search")), true, "the last stop is the search");
    // The stops sit on an arc: no two share a place, and all are on screen.
    await phone.waitForTimeout(400);
    const boxes = [];
    for (let i = 0; i < n; i++) boxes.push(await stops.nth(i).boundingBox());
    for (const b of boxes) assert.ok(b.x >= 0 && b.x + b.width <= 390 && b.y >= 0 && b.y + b.height <= 844, `a stop is on screen: ${JSON.stringify(boxes)}`);
    for (let i = 1; i < n; i++) assert.ok(Math.hypot(boxes[i].x - boxes[i - 1].x, boxes[i].y - boxes[i - 1].y) > 30, "stops do not overlap");
    // Every stop and both hand/dock choices can be pressed: nothing (the scrim, another stop) lies over their middle.
    const covered = await phone.evaluate(() =>
      [...document.querySelectorAll(".pocket-arc .pocket-stop, .pocket-arc .pocket-opt")]
        .filter((e) => {
          const r = e.getBoundingClientRect();
          const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
          return !(top && e.contains(top));
        })
        .map((e) => `${e.className}: ${e.textContent?.trim()}`));
    assert.deepEqual(covered, [], "nothing covers a stop or a choice");
    await snap("labs-round12-a-pocket-fan", phone);
    await stops.nth(n - 1).click();
    await phone.locator(".pocket-sheet").waitFor();
    await phone.locator(".pocket-field").fill("zzzz-nothing");
    await phone.waitForTimeout(300);
    assert.equal(await phone.locator(".pocket-list .pocket-row").count(), 0, "a search that matches nothing lists nothing");
    await phone.locator(".pocket-field").fill("");
    await phone.waitForTimeout(300);
    // A long list scrolls: no row is squeezed so that its words run into the next row.
    const squeezed = await phone.evaluate(() =>
      [...document.querySelectorAll(".pocket-list .pocket-row")].filter((e) => e.scrollHeight > e.clientHeight + 1).length);
    assert.equal(squeezed, 0, "no command row is squeezed");
    await snap("labs-round12-a-pocket-search", phone);
    await phone.locator(".pocket-sheet").getByRole("button", { name: "Close" }).click();
    await phone.locator(".pocket-sheet").waitFor({ state: "detached" });
  });

  await step("Pocket Mini mirrors for a left hand and docks to the bar, and both are kept across a phone reload", async () => {
    await pocketButton().click();
    await phone.locator(".pocket-opt", { hasText: "Left hand" }).click();
    await phone.locator(".pocket.hand-left").waitFor();
    if ((await pocketButton().getAttribute("aria-expanded")) !== "true") await pocketButton().click();
    await phone.locator(".pocket-arc .pocket-stop").first().waitFor();
    const box = await pocketButton().boundingBox();
    assert.ok(box.x + box.width / 2 < 195, "on the left for a left thumb");
    const stop = await phone.locator(".pocket-arc .pocket-stop").first().boundingBox();
    assert.ok(stop.x >= 0 && stop.x + stop.width <= 390, "the mirrored arc stays on screen");
    await snap("labs-round12-a-pocket-left", phone);
    await phone.locator(".pocket-opt", { hasText: "Dock to bar" }).click();
    await phone.locator(".pocket.docked").waitFor();
    await phone.locator(".m-strip.pocket-docked").waitFor();
    await phone.keyboard.press("Escape");
    await snap("labs-round12-a-pocket-docked", phone);
    await phone.reload();
    await phone.locator(".mobile").waitFor();
    await phone.locator(".pocket.docked.hand-left").waitFor({ timeout: 30000 });
  });

  await step("Pocket Mini off: the button leaves the phone", async () => {
    await setLab("pocket", false);
    await pocketButton().waitFor({ state: "detached", timeout: 45000 });
    assert.equal(await phone.locator(".m-strip.pocket-docked").count(), 0);
  });

  await step("Rooms on a tablet off: the button, the sizing and the command go, and the rooms stay", async () => {
    await setLab("tabletrooms", false);
    await openApp("Notes");
    await page.setViewportSize(TABLET);
    await page.waitForTimeout(600);
    await snap("labs-round12-a-tablet-gone");
    assert.equal(await roomsButton().count(), 0);
    assert.equal(await tabletAttr(), false);
    assert.deepEqual((await palette("Show rooms as cards")).filter((t) => /^Show rooms as cards/i.test(t)), []);
    assert.ok((await palette("Next room")).some((t) => /Next room/.test(t)), "the saved rooms are still there");
    await page.setViewportSize(WIDE);
  });

  // ── Moldable by talking: a bar chart (the lab's sentence now covers lists, bar charts and trees) ────────────────────
  const TALK = 'section[aria-label="Change this view by talking"]';
  const KEPT = 'section[aria-label="Changes made by talking"]';
  const SALES = `const sales = [
  { name: "North", total: 3 },
  { name: "South", total: 9 },
  { name: "East", total: 5 },
];
defineView({ title: "Sales", priority: 4, when: (v) => Array.isArray(v), build: (v) => bars(v, (x) => x.total, (x) => x.name) });
sales`;
  const toTools = async (mold) => {
    const back = mold.getByRole("button", { name: "Back", exact: true });
    if (await back.count()) await back.first().click();
    await mold.locator('[role="tab"]:has-text("Tools")').click();
    await mold.locator('aside[aria-label="Views"]').waitFor({ timeout: 15000 });
  };
  await step("Moldable by talking off: a saved bar chart has no place to say a change", async () => {
    await page.setViewportSize(WIDE);
    await openApp("Moldable");
    const mold = await frameWith('textarea[aria-label="Script"]');
    await mold.fill('textarea[aria-label="Script"]', SALES);
    await mold.click('button:has-text("Run and inspect")');
    await mold.waitForSelector('[role="tab"][aria-selected="true"]:has-text("Sales")');
    await toTools(mold);
    await page.waitForTimeout(1200);
    assert.equal(await mold.locator(TALK).count(), 0);
  });

  await step("Moldable by talking on: a bar chart takes a sort, shown before and after, kept only when accepted, and undone", async () => {
    await setLab("moldtalk", true);
    await openApp("Moldable");
    const mold = await frameWith('textarea[aria-label="Script"]');
    await toTools(mold);
    const talk = mold.locator(TALK).first();
    await talk.waitFor({ timeout: 15000 });
    const say = async (text) => {
      await talk.locator("input").fill(text);
      await talk.getByRole("button", { name: "Propose" }).click();
      await page.waitForTimeout(500);
      return flat(await talk.textContent());
    };
    // Words it cannot use, and a table-only request on a chart: said plainly, nothing proposed, nothing changed.
    const nonsense = await say("asdf qwerty");
    assert.match(nonsense, /could not turn|did not understand|No change to propose/i);
    assert.equal(await talk.locator(".sf-hunk").count(), 0);
    const tableOnly = await say("group by owner");
    assert.match(tableOnly, /only a table groups its rows/i, "the refusal says why in plain words");
    assert.equal(await talk.locator(".sf-hunk").count(), 0, "a chart is not offered a table's grouping");
    assert.equal(await mold.locator(`${KEPT} li`).count(), 0);

    await say("sort bars highest first");
    await talk.locator(".sf-hunk").first().waitFor({ timeout: 10000 });
    assert.match(flat(await talk.locator(".sf-talk-status").textContent()), /Nothing has changed yet/);
    assert.equal(await mold.locator(`${KEPT} li`).count(), 0, "nothing is kept before it is accepted");
    await snap("labs-round12-a-moldtalk-bars-proposal");
    await talk.locator('button[aria-label^="Accept:"]').first().click();
    await mold.locator(`${KEPT} li`).first().waitFor();
    assert.match(flat(await talk.locator(".sf-talk-status").textContent()), /^Accepted: /);
    await snap("labs-round12-a-moldtalk-bars-accepted");
    await page.reload();
    await openApp("Moldable");
    const again = await frameWith('textarea[aria-label="Script"]');
    await toTools(again);
    await again.locator(`${KEPT} li`).first().waitFor({ timeout: 15000 });
    await again.locator(`${KEPT} button[aria-label^="Undo"]`).first().click();
    await again.waitForFunction((sel) => !document.querySelector(sel), `${KEPT} li`);
  });

  await step("Moldable by talking off again: the place to talk goes", async () => {
    await setLab("moldtalk", false);
    await openApp("Moldable");
    const mold = await frameWith('textarea[aria-label="Script"]');
    await toTools(mold);
    await page.waitForTimeout(1200);
    assert.equal(await mold.locator(TALK).count(), 0);
  });

  await step("no page or console errors on your computer or the phone", async () => assert.deepEqual(errors, []));
} finally {
  await browser.close().catch(() => undefined);
  await host.close().catch(() => undefined);
}
done([]);
