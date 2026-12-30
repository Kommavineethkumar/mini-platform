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
import { check, done, setPanes, shots, snap, startRealHost } from "./lib.mjs";

const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const binary = arg("--binary") ?? process.env.MINI_E2E_BINARY;
if (!binary) { console.error("usage: node tools/e2e/labs-core-4.e2e.mjs --binary path/to/mini"); process.exit(2); }
const only = arg("--only")?.split(",");

mkdirSync(shots, { recursive: true });
const host = await startRealHost(resolve(binary), resolve(arg("--packages") ?? "packages/.local"));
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
  /** Open the palette, type, and return the titles it lists. A lab that is off is still found by name, as its row in Settings ("Labs · …"):
   *  that is not the command, so it is left out. */
  async function search(text) {
    await closePalette();
    await page.keyboard.press(`${mod}+k`);
    await page.locator("[role=combobox], .pal input").first().waitFor({ timeout: 5000 });
    await page.keyboard.type(text, { delay: 15 });
    await sleep(700);
    return page.locator("[role=option]").evaluateAll((els) => els.map((e) => (e.textContent ?? "").trim()).filter((t) => !t.startsWith("Labs · ")));
  }
  const lists = (rows, title) => rows.some((r) => r.includes(title));
  /** Run the palette command with this title. */
  async function run(title) {
    const rows = await search(title);
    assert(lists(rows, title), `the palette does not list "${title}" (it lists: ${rows.slice(0, 4).join(" | ")})`);
    await page.locator("[role=option]").filter({ hasText: title, hasNotText: /^\s*Labs · / }).first().click();
    await sleep(700);
  }
  const want = (id) => !only || only.includes(id);
  /** A check that leaves a picture of the screen behind when it fails. */
  const step = (name, fn) => check(name, async () => {
    try { await fn(); } catch (e) { await page.screenshot({ path: `${shots}/core-4-failed-${name.split(":")[0]}.png` }).catch(() => undefined); throw e; }
  });
  void palette;
  /** The same picture twice: as it is, and with the system asking for dark. */
  const snapBoth = async (name) => {
    await snap(page, name);
    await page.emulateMedia({ colorScheme: "dark" }); await sleep(500);
    await snap(page, `${name}-dark`);
    await page.emulateMedia({ colorScheme: "light" }); await sleep(300);
  };
  /** Every key this window keeps on the device, so a lab that is off again can be shown to have left none behind. */
  const kept = () => page.evaluate(() => [...Object.keys(localStorage).map((k) => `local:${k}`), ...Object.keys(sessionStorage).map((k) => `session:${k}`)].sort());
  const leftBehind = async (before, allowed = []) => (await kept()).filter((k) => !before.includes(k) && !allowed.some((a) => k.includes(a)));
  // The app's own page: Mini may also hold a hidden view of it (a widget, the session).
  const frameOf = (appId) => page.frames().find((f) => !f.isDetached() && f.url().includes(`/apps/${appId}/`) && new URL(f.url()).searchParams.get("view") === "main");
  const toastUndo = () => page.locator(".toasts").getByRole("button", { name: "Undo" }).last();
  const ground = () => page.evaluate(() => { const c = getComputedStyle(document.documentElement); return ["--ground", "--raised", "--ink", "--accent"].map((v) => c.getPropertyValue(v).trim()).join("|"); });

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
    // Themes: a card selected is tried on; a search that leaves no card puts the theme in use back.
    const inUse = await ground();
    for (let i = 0; i < 12 && !/Themes/.test(await word.getAttribute("aria-label") ?? ""); i++) { await word.click(); await sleep(250); }
    assert(/Themes/.test(await word.getAttribute("aria-label") ?? ""), `the word never rolled to Themes (it reads "${await word.getAttribute("aria-label")}")`);
    await sleep(600);
    let tried = inUse;
    for (let i = 0; i < 8 && tried === inUse; i++) { await page.keyboard.press("ArrowDown"); await sleep(700); tried = await ground(); }
    assert(tried !== inUse, "no theme card painted the window when it was selected");
    // The selected card can be read: its title against the card under it, in light and in dark.
    const cardContrast = () => page.evaluate(() => {
      const card = document.querySelector('.pal-reel-card[aria-selected="true"]');
      const title = card?.querySelector(".tl .a");
      if (!card || !title) return null;
      const px = (color) => { const c = document.createElement("canvas"); c.width = c.height = 1; const g = c.getContext("2d", { willReadFrequently: true }); g.fillStyle = color; g.fillRect(0, 0, 1, 1); return [...g.getImageData(0, 0, 1, 1).data]; };
      const lum = ([r, g, b]) => { const f = (v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
      const ink = px(getComputedStyle(title).color), bg = px(getComputedStyle(card).backgroundColor);
      if (bg[3] < 250) return 0; // a see-through card has no ground of its own to read against
      const a = lum(ink), b = lum(bg);
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    });
    for (const scheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme: scheme }); await sleep(500);
      const ratio = await cardContrast();
      assert(ratio !== null && ratio >= 4.5, `the selected card's title cannot be read in ${scheme} (contrast ${ratio === null ? "none" : ratio.toFixed(2)})`);
    }
    await page.emulateMedia({ colorScheme: "light" }); await sleep(300);
    await snapBoth("core-4-reel");
    await page.keyboard.type("zzqqxx", { delay: 15 }); await sleep(1200);
    assert(await ground() === inUse, "the theme tried on stayed painted after the search stopped matching any card");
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
    // The top bar says a running hour with the dot on Controls and in its name.
    const chip = page.getByRole("button", { name: /^Controls: .*Quiet hour.* on$/ });
    await chip.waitFor({ timeout: 5000 });
    const settings = await api("GET", "/api/v1/settings");
    assert(JSON.stringify(settings).includes("dnd"), "Do Not Disturb was not written for the hour");
    // A notice an app raises during the hour is held, not shown, and is in the account afterwards.
    const speaker = frameOf("dev.mini.notes");
    assert(speaker, "the Notes pane has no frame to raise a notice from");
    await sleep(4000); // past the few seconds in which a notice counts as the answer to your own press, and comes through
    await speaker.evaluate(() => { window.parent.postMessage({ mini: 1, type: "toast", text: "Held while quiet e2e" }, "*"); });
    await sleep(800);
    assert(!(await page.locator(".toasts").textContent() ?? "").includes("Held while quiet e2e"), "a notice was shown during the quiet hour");
    await snap(page, "core-4-quiet-running");
    await run("End the quiet hour now");
    const account = page.locator('[data-testid="quiet-account"]');
    await account.waitFor({ timeout: 5000 });
    assert(await chip.count() === 0, "the chip stayed after the hour ended");
    assert((await account.textContent() ?? "").includes("Held while quiet e2e"), "the account does not list the notice that was held");
    await snapBoth("core-4-quiet");
    await page.keyboard.press("Escape"); await sleep(300);
    await run("Start a quiet hour");
    await chip.waitFor({ timeout: 5000 });
    await lab("quiet", false);
    assert(await chip.count() === 0, "the hour kept running after the lab was turned off");
    await page.keyboard.press("Escape"); await sleep(300);
  });

  if (want("zoomout")) await step("zoomout: the desk opens, moves nothing it should not, and leaves nothing behind", async () => {
    assert(!lists(await search("zoom out"), "Zoom out to the desk"), "the palette offers the desk with the lab off");
    await closePalette();
    const before = await kept();
    await lab("zoomout", true);
    await run("Zoom out to the desk");
    const desk = page.locator(".zd");
    await desk.waitFor({ timeout: 5000 });
    assert(await page.locator(".zd-card").count() >= 1, "the desk has no card for this screen");
    assert((await page.locator(".zd-legend").textContent() ?? "").includes("kept only in memory"), "the desk does not say what its pictures are");
    await snapBoth("core-4-zoomout");
    // Unhappy path: a pane picked up and dropped on the card it is already in is refused in words, and nothing moves.
    const cardPanes = await page.locator(".zd-card[data-on] .zd-pane").count();
    assert(cardPanes >= 1, "the card for this screen shows no pane");
    await page.locator(".zd-card[data-on] .zd-pane").first().focus();
    await page.keyboard.press("m"); await sleep(300);
    await page.locator(".zd-card[data-on]").focus();
    await page.keyboard.press("Enter"); await sleep(600);
    const refused = await page.locator(".toasts").textContent() ?? "";
    assert(/already in|keeps at least one pane/.test(refused), `the refused move was not said (toasts: "${refused.slice(0, 120)}")`);
    assert(await page.locator(".zd-card[data-on] .zd-pane").count() === cardPanes, "a refused move changed the card");
    assert(await desk.count() === 1, "a refused move closed the desk");
    // A pane picked up is put down by Escape, and only the next Escape closes the desk.
    await page.locator(".zd-card[data-on] .zd-pane").first().focus();
    await page.keyboard.press("m"); await sleep(300);
    await page.keyboard.press("Escape"); await sleep(300);
    assert(await desk.count() === 1, "Escape closed the desk while a pane was being carried");
    await page.keyboard.press("Escape"); await sleep(500);
    assert(await desk.count() === 0, "Escape did not close the desk");
    const had = await panes();
    // The desk's own key, pressed with the keyboard in the shell (an app frame forwards only the keys in sdk/types/shellKeys.ts).
    const inShell = async () => { await page.evaluate(() => { const a = document.activeElement; if (a instanceof HTMLElement) a.blur(); }); await sleep(150); };
    await inShell();
    await page.keyboard.press(`${mod}+Shift+D`); await sleep(600);
    assert(await desk.count() === 1, "the desk's own key did not open it");
    await lab("zoomout", false);
    assert(await desk.count() === 0, "the desk stayed open after the lab was turned off");
    await inShell();
    await page.keyboard.press(`${mod}+Shift+D`); await sleep(600);
    assert(await desk.count() === 0, "the desk's key opened it with the lab off");
    assert(await panes() === had, "the panes changed across the desk opening and closing");
    const left = await leftBehind(before, ["mini.rooms."]);
    assert(left.length === 0, `the desk left keys on this device: ${left.join(", ")}`);
  });

  if (want("rim")) await step("rim: lights the pane where something happens, keeps still, and goes out with the lab", async () => {
    assert(!lists(await search("ambient rim"), "Light on busy panes"), "the palette offers the rim with the lab off");
    await closePalette();
    if (!await panes()) await openApp("Notes");
    const notes = frameOf("dev.mini.notes");
    assert(notes, "the Notes pane has no frame to speak from");
    const say = (state) => notes.evaluate((st) => { window.parent.postMessage({ mini: 1, type: "island", state: st, text: st === "rest" ? "" : "Checking" }, "*"); }, state);
    const lit = () => page.locator(".pane-rim[data-rim], .band-rim[data-rim]");
    const kindNow = async () => (await lit().count()) ? lit().first().getAttribute("data-rim") : null;
    const moving = () => lit().first().evaluate((el) => getComputedStyle(el).animationName !== "none");
    // With the lab off an app that says it is working lights nothing.
    await say("working"); await sleep(500);
    assert(await lit().count() === 0, "a rim is lit with the lab off");
    const before = await kept();
    await lab("rim", true);
    const rows = await search("ambient rim");
    assert(lists(rows, "Light on busy panes"), `the palette does not list the rim (${rows.slice(0, 3).join(" | ")})`);
    await closePalette();
    await say("working"); await sleep(600);
    assert(await kindNow() === "working", `Notes says it is working and its pane shows "${await kindNow()}"`);
    assert(await page.locator(".rim-glyph").count() >= 1, "the light carries no mark of its own");
    assert(!await moving(), "the light moves: it is a still line");
    await snapBoth("core-4-rim");
    // Waiting on you replaces working.
    await say("needs"); await sleep(600);
    assert(await kindNow() === "needs", `Notes waits on you and its pane shows "${await kindNow()}"`);
    assert(!await moving(), "the waiting light is not steady");
    // Unhappy path: a state that is not something happening here puts the light out.
    await say("done"); await sleep(600);
    assert(await lit().count() === 0, "the light stayed on after the app finished");
    await say("working"); await sleep(600);
    assert(await kindNow() === "working", "the light did not come back for new work");
    await lab("rim", false);
    assert(await page.locator("[data-rim], .rim-glyph").count() === 0, "the light stayed after the lab was turned off");
    await say("rest");
    const left = await leftBehind(before);
    assert(left.length === 0, `the rim left keys on this device: ${left.join(", ")}`);
  });

  if (want("rehearse")) await step("rehearse: a step rehearses without doing anything, and stops when the lab goes off", async () => {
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
    await snapBoth("core-4-rehearse");
    // The lab goes off while the rehearsal is on screen: it stops there.
    assert(await page.locator(".rh-card, .rh-ghost, .rh-hand").count() >= 1, "no rehearsal was running when the lab was turned off");
    await lab("rehearse", false);
    assert(await page.locator(".rh-list, .rh-card, .rh-ghost, .rh-hand").count() === 0, "the list or a rehearsal stayed after the lab was turned off");
    assert(await panes() === had, "turning the lab off mid-rehearsal changed the panes");
  });

  if (want("intenttile")) await step("intenttile: an intent is previewed, arranged on a press and undone; one it cannot read is said so", async () => {
    assert(!lists(await search("arrange for"), "Arrange for what you're doing"), "the palette offers intent tiling with the lab off");
    await closePalette();
    if (await panes() > 1) { await run("Restore default layout"); await sleep(500); }
    await lab("intenttile", true);
    await run("Arrange for what you're doing");
    const field = page.locator(".it input");
    await field.waitFor({ timeout: 5000 });
    // Unhappy path: words no rule reads give a reason and nothing to press.
    await field.fill("zzqq xxvv"); await sleep(600);
    assert(await page.locator(".it-miss").count() === 1, "an intent it cannot read shows no reason");
    assert(await page.locator(".it button[type=submit]").isDisabled(), "Arrange can be pressed with nothing to arrange");
    const had = await panes();
    await field.fill("write notes while reading the browser"); await sleep(900);
    assert(await page.locator(".it-plan .it-because").count() === 1, "a readable intent shows no preview with its because line");
    assert(await panes() === had, "the preview changed the panes before any press");
    await snapBoth("core-4-intenttile");
    await page.locator(".it button[type=submit]").click(); await sleep(1500);
    const arranged = await panes();
    assert(arranged !== had || arranged >= 2, `Arrange left ${arranged} pane(s), as before`);
    await toastUndo().click(); await sleep(1200);
    assert(await panes() === had, `Undo left ${await panes()} pane(s), not the ${had} from before`);
    await page.keyboard.press("Escape"); await sleep(300);
    await closePalette();
    await lab("intenttile", false);
    assert(!lists(await search("arrange for"), "Arrange for what you're doing"), "the palette still offers intent tiling after the lab was turned off");
    await closePalette();
  });

  if (want("cables")) await step("cables: only a plug you make carries a selection across, it can be taken back, and off leaves nothing", async () => {
    if (await panes() > 1) { await run("Restore default layout"); await sleep(500); }
    if (!await panes()) await openApp("Notes");
    await setPanes(page, 2); await sleep(800);
    await page.locator(".slot-empty .home-app", { hasText: "Agent" }).first().click(); await sleep(2500);
    assert(await panes() === 2, `expected Notes beside Agent, found ${await panes()} pane(s)`);
    assert(await page.locator(".cable-port, .cable-svg").count() === 0, "ports or cables show with the lab off");
    const before = await kept();
    await lab("cables", true);
    const outs = page.locator('.cable-port[data-cable-dir="out"]'), ins = page.locator('.cable-port[data-cable-dir="in"]');
    await outs.first().waitFor({ timeout: 5000 });
    assert(await ins.count() >= 2, `expected an input on Notes and on the Agent, found ${await ins.count()}`);
    for (const el of await page.locator(".cable-port").all()) assert((await el.getAttribute("aria-label") ?? "").length > 8, "a port button has no accessible name");
    const from = page.locator('section.pane:has(.cable-port[aria-label*="Message draft"]) .cable-port[data-cable-dir="out"]').first();
    const to = page.locator('.cable-port[data-cable-dir="in"][aria-label*="New line"]').first();
    const plug = async () => { await from.focus(); await page.keyboard.press("Enter"); await sleep(300); await to.focus(); await page.keyboard.press("Enter"); await sleep(900); };
    const drawn = () => page.locator("g.cable").count();
    // A cable picked up and put down with Escape plugs nothing.
    await from.focus(); await page.keyboard.press("Enter"); await sleep(300);
    await page.keyboard.press("Escape"); await sleep(300);
    assert(await drawn() === 0, "a cable was drawn though it was put down");
    // By keyboard: pick up the Agent pane's output, plug it into the note's input.
    await plug();
    assert(await drawn() === 1, `plugging in drew ${await drawn()} cable(s)`);
    // Unhappy path: the same cable twice is refused.
    await plug();
    assert(await drawn() === 1, `plugging the same cable again left ${await drawn()} cables`);
    const count = page.locator(".cable-count").first();
    assert((await count.textContent() ?? "").trim() === "0", `a cable nothing crossed counts "${await count.textContent()}"`);
    // A selection made in the Agent pane crosses into the open note once it has settled.
    const agent = frameOf("dev.mini.agent"), notes = frameOf("dev.mini.notes");
    assert(agent && notes, "the Agent or Notes pane has no frame");
    const notesText = () => notes.evaluate(() => [document.body.textContent ?? "", ...[...document.querySelectorAll("textarea, input")].map((e) => e.value)].join("\n"));
    // Focus the Agent pane, then select the first run of words it shows, as a drag over it would.
    await page.locator('section.pane:has(.cable-port[aria-label*="Message draft"])').click({ position: { x: 200, y: 200 } }).catch(() => undefined);
    await agent.locator("body").click({ position: { x: 300, y: 120 } }); await sleep(300);
    await agent.evaluate(() => {
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        const el = n.parentElement;
        if (!el || el.closest("script, style, textarea, input, button, [aria-hidden=true]") || !/\w{4,}/.test(n.textContent ?? "") || !el.getClientRects().length) continue;
        const r = document.createRange();
        r.selectNodeContents(n);
        const sel = getSelection();
        sel.removeAllRanges();
        sel.addRange(r);
        // Words a drag cannot select (user-select: none) read as nothing: go on to the next run.
        if (String(sel).trim().length >= 4) return;
      }
    });
    await sleep(2600);
    const picked = (await agent.evaluate(() => String(getSelection() ?? ""))).replace(/\s+/g, " ").trim();
    assert(picked.length >= 4, `nothing could be selected in the Agent pane ("${picked}")`);
    const crossed = (await count.textContent() ?? "").trim();
    await count.click(); await sleep(500);
    const menu = (await page.locator("[role=menu]").last().textContent() ?? "").replace(/\s+/g, " ");
    console.log(`     cables: selected "${picked.slice(0, 50)}", count ${crossed}, list: ${menu.slice(0, 220)}`);
    if (crossed === "1") {
      assert((await notesText()).replace(/\s+/g, " ").includes(picked.slice(0, 30)), "the cable counts a crossing but the note does not hold the line");
      await snapBoth("core-4-cables");
      // Undo takes that line back out of the note.
      await page.locator("[role=menuitem]", { hasText: "Undo" }).first().click(); await sleep(1500);
      assert(!(await notesText()).replace(/\s+/g, " ").includes(picked.slice(0, 30)), "Undo left the line in the note");
      assert((await count.textContent() ?? "").trim() === "0", "the cable still counts a crossing that was taken back");
    } else {
      // Notes had no note to take it: the refusal is listed with its reason, and nothing is counted.
      assert(/did not land/.test(menu), `the selection neither landed nor was listed as refused (list: ${menu.slice(0, 200)})`);
      await page.keyboard.press("Escape"); await sleep(300);
      await snapBoth("core-4-cables");
    }
    await page.keyboard.press("Escape"); await sleep(300);
    await lab("cables", false);
    assert(await page.locator(".cable-port, .cable-svg, g.cable").count() === 0, "ports or cables stayed after the lab was turned off");
    await lab("cables", true);
    await outs.first().waitFor({ timeout: 5000 });
    assert(await drawn() === 0, "a cable came back when the lab was turned on again");
    await lab("cables", false);
    const left = await leftBehind(before);
    assert(left.length === 0, `cables left keys on this device: ${left.join(", ")}`);
  });

  if (want("nextthing")) await step("nextthing: one suggestion with its because line, Not now and its Undo, gone when its room is", async () => {
    // A room opened around this time on each of the last four days: the habit the suggestion is drawn from.
    // Its panes are not the ones on screen, or the shell would take the screen for that room and have nothing to suggest.
    const now = Date.now(), day = 86_400_000;
    const visits = [4, 3, 2, 1].map((d) => now - d * day);
    const room = {
      id: "rm_e2ewrite", name: "Writing", tabs: {}, members: [], focus: "c0", zoom: null, origin: "save", pinned: false, visitedAt: visits[3], visits, createdAt: visits[0], updatedAt: visits[3],
      layout: { id: "rm_e2ewrite", name: "Writing", kind: "bundle", pinned: false, mode: 2, weights: [1, 1], panes: [{ col: 0, appId: "dev.mini.agent", viewId: "main" }, { col: 1, appId: "dev.mini.notes", viewId: "main" }], createdAt: visits[0], updatedAt: visits[3] },
    };
    const ws = host.workspaceId ?? "default";
    /** Write the rooms this window keeps, as another window of Mini would, and tell this one. */
    const setRooms = (rooms, tell) => page.evaluate(({ rooms, ws, tell }) => {
      for (const k of ["mini.rooms.v1.default", `mini.rooms.v1.${ws}`]) {
        const v = JSON.stringify({ v: 1, rooms, seen: {} });
        localStorage.setItem(k, v);
        if (tell) window.dispatchEvent(new StorageEvent("storage", { key: k, newValue: v, storageArea: localStorage }));
      }
    }, { rooms, ws, tell });
    await setRooms([room], false);
    await page.evaluate(() => localStorage.removeItem("mini.nextThing.v1"));
    await load();
    if (!await panes()) await openApp("Notes");
    if (await panes() > 1) { await run("Restore default layout"); await sleep(500); }
    // The home page is the first empty pane: the views on screen go out of sight, and none is closed.
    const emptyPane = async () => {
      if (!await page.locator(".slot-empty").count()) await run("Home");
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
    assert(/Nothing is sent or run/.test(await card.locator(".next-thing-opens").textContent() ?? ""), "the card does not say that its press only opens");
    await snapBoth("core-4-nextthing");
    // Unhappy path: the room it names is deleted (in another window). The suggestion goes, and comes back with the room.
    await setRooms([], true); await sleep(900);
    assert(await card.count() === 0, "the suggestion stayed after the room it names was deleted");
    await setRooms([room], true); await sleep(900);
    assert(await card.count() === 1, "the suggestion did not come back with its room");
    // Not now, and its Undo.
    await card.getByRole("button", { name: "Not now" }).click(); await sleep(600);
    assert(await card.count() === 0, "the suggestion stayed after Not now");
    assert(await page.evaluate(() => !!localStorage.getItem("mini.nextThing.v1")), "Not now was not remembered on this device");
    await toastUndo().click(); await sleep(700);
    assert(await card.count() === 1, "Undo did not bring the suggestion back");
    await card.getByRole("button", { name: "Not now" }).click(); await sleep(600);
    await load();
    await emptyPane(); await sleep(1500);
    assert(await card.count() === 0, "the suggestion came back after a reload");
    // Off again: no card, and with what was remembered cleared it stays cleared while the lab is off.
    await page.evaluate(() => localStorage.removeItem("mini.nextThing.v1"));
    await lab("nextthing", false);
    await load();
    await emptyPane(); await sleep(1500);
    assert(await card.count() === 0, "a suggestion shows after the lab was turned off");
    assert(await page.evaluate(() => localStorage.getItem("mini.nextThing.v1") === null), "something was remembered on this device with the lab off");
    assert(!lists(await search("the next thing"), "The next thing"), "the palette offers the next thing with the lab off");
    await closePalette();
    await setRooms([], false);
  });

  if (want("fifteen")) await step("fifteen: setup's first screen asks for the sentence only while the lab is on", async () => {
    // Settings' Welcome tour no longer is setup. Setup left half-way comes back by itself after a reload, so that is what is put here.
    const open = async () => {
      await page.evaluate(() => { localStorage.setItem("mini.onboarded", "false"); localStorage.setItem("mini.onboarding.progress", JSON.stringify({ step: "welcome" })); });
      await load();
      await page.locator(".onb-hello").first().waitFor({ timeout: 8000 });
    };
    const leave = async () => { await page.getByRole("button", { name: "Skip for now" }).first().click(); await sleep(900); };
    await open();
    assert(await page.locator(".fif-sentence").count() === 0, "the sentence shows with the lab off");
    await leave();
    await lab("fifteen", true);
    await open();
    await page.locator(".fif-sentence").first().waitFor({ timeout: 6000 });
    await snapBoth("core-4-fifteen");
    await leave();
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
    await snapBoth("core-4-kind");
    await page.unroute("**/api/v1/notifications");
    await lab("kind", false);
  });
} finally {
  await browser.close();
  await host.close();
}
done(errors);
