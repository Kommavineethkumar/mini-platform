// Labs, round twenty-seven (group a), in a running Mini: the real `mini serve --dev` host, the built shell in headless
// Chrome, and Notes, the Browser and the Agent installed from their packages.
//
//   islandcc    a press and hold on the island (or a held Enter) opens Mic, Do Not Disturb, Presenting and Pause all in
//               its place; a short press still opens the card; a repeating Enter presses nothing; off, none of it.
//   street      Library › Apps is a street of shops in their makers' lanes, with Plain list one press away and
//               remembered; off, the plain list and no key written. The high street, a plaque and a boarded-up shop are
//               drawn from a catalogue answer this script rewrites on its way to the shell (there is no portal here).
//
//   MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile MINI_SHOTS=/tmp/labs-shots \
//     node tools/e2e/labs-round27-a.e2e.mjs --binary target/debug/mini --packages-dir packages/.local
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";
import { check, done, snap, startRealHost } from "./lib.mjs";

const opt = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const binary = opt("binary") ?? process.env.MINI_E2E_BINARY;
assert.ok(binary, "Pass --binary <path to a headless mini>");
assert.ok(process.env.MINI_DEV_UI, "Set MINI_DEV_UI to the built shell (ui/shell/dist)");
const only = (process.env.LABS ?? "").split(",").filter(Boolean);
const wants = (id) => !only.length || only.includes(id);
const MOD = process.platform === "darwin" ? "Meta" : "Control";
/** Longer than the hold (CC_HOLD_MS, 500 ms) with room for a slow machine. */
const HOLD = 900;

const AGENT = "dev.mini.agent";
const host = await startRealHost(resolve(binary), opt("packages-dir") ? resolve(opt("packages-dir")) : undefined);
const errors = [];

async function until(label, predicate, ms = 15000) {
  const deadline = Date.now() + ms;
  for (;;) {
    if (await predicate()) return;
    assert.ok(Date.now() < deadline, `timed out: ${label}`);
    await delay(100);
  }
}

let browser;
try {
  for (const id of ["dev.mini.notes", "dev.mini.browser", AGENT]) await host.install(id);
  browser = await chromium.launch({ executablePath: chromePath(), headless: true, args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(15000);
  const note = (kind, text) => {
    // Chrome's own note that a favicon or a source map is missing says nothing about the lab.
    if (/favicon|\.map\b/.test(text)) return;
    errors.push(`${kind}: ${text}`);
  };
  page.on("console", (m) => { if (m.type() === "error") note("console", m.text()); });
  page.on("pageerror", (e) => note("page", e.message));

  const openShell = async () => {
    await page.goto(host.url);
    await page.locator('.sb-foot button[aria-label="Settings"]').waitFor();
    await delay(800);
    const skip = page.getByRole("button", { name: "Skip for now" });
    if (await skip.count()) { await skip.click(); await delay(400); }
  };
  const row = (id) => page.locator(`[data-setting="lab-${id}"]`);
  const sw = (id) => row(id).locator('button[role="switch"]');
  const openLabs = async (id) => {
    await openShell();
    await page.locator('.sb-foot button[aria-label="Settings"]').click();
    await page.getByRole("button", { name: "Labs", exact: true }).first().click();
    await row(id).locator('button[role="switch"]:not([disabled])').waitFor();
  };
  const isOn = async (id) => (await sw(id).getAttribute("aria-checked")) === "true";
  /** Turn a lab on or off with its switch on the Labs page, which must be open. */
  const setLab = async (id, on) => {
    if ((await isOn(id)) !== on) await sw(id).click();
    await until(`${id} reads ${on}`, async () => (await isOn(id)) === on);
    await delay(500);
  };
  const bar = page.locator(".palette");
  const openBar = async (text) => {
    for (let i = 0; i < 3 && (await bar.count()); i++) { await page.keyboard.press("Escape"); await delay(250); }
    await page.keyboard.press(`${MOD}+k`);
    await bar.locator("input[role='combobox']").waitFor();
    await bar.locator("input[role='combobox']").fill(text);
    await delay(700);
  };

  if (wants("islandcc")) {
    const island = page.locator(".island-wrap button.island:not(.rest)");
    const controls = page.locator('[data-testid="island-controls"]');
    const ctl = (id) => controls.locator(`button[data-cc="${id}"]`);
    const card = page.locator(".island-card");
    const centre = async () => { const b = await island.boundingBox(); assert.ok(b, "the island is on screen"); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
    const hold = async () => { const c = await centre(); await page.mouse.move(c.x, c.y); await page.mouse.down(); await delay(HOLD); await page.mouse.up(); await delay(300); };
    const command = () => bar.locator(".pal-list [role='option']").filter({ hasText: "Open the island controls" });
    const pressed = async (id) => (await ctl(id).getAttribute("aria-pressed")) === "true";

    await check("islandcc off: a hold is only a click, and nothing of the lab is there", async () => {
      await openLabs("islandcc");
      assert.equal(await isOn("islandcc"), false, "off by default");
      await openShell();
      await island.waitFor();
      assert.equal(await page.locator("#isl-cc-hint").count(), 0, "no hint");
      assert.equal(await island.getAttribute("aria-describedby"), null);
      await hold();
      assert.equal(await controls.count(), 0, "no control centre");
      assert.equal(await card.count(), 1, "the release is the usual click: the card");
      await page.keyboard.press("Escape");
      await openBar("island controls");
      assert.equal(await command().count(), 0, "no command");
      await page.keyboard.press("Escape");
      await snap(page, "labs-round27-islandcc-off");
    });

    await check("islandcc on: a short press opens the card, a hold opens the four switches in the island's place", async () => {
      await openLabs("islandcc");
      await setLab("islandcc", true);
      await openShell();
      await island.waitFor();
      const c = await centre();
      await page.mouse.click(c.x, c.y);
      await card.waitFor();
      assert.equal(await controls.count(), 0, "a short press is not a hold");
      // The card closes the way it always has (Escape; a press on the island lands as "outside" first, then reopens it).
      await page.keyboard.press("Escape");
      await until("the card closes", async () => (await card.count()) === 0);
      await hold();
      await controls.waitFor();
      assert.equal(await card.count(), 0, "the release after a hold opens no card");
      assert.equal(await controls.getAttribute("role"), "toolbar");
      const ids = await controls.locator("button[data-cc]").evaluateAll((els) => els.map((el) => el.getAttribute("data-cc")));
      // The Mic switch is left out where no voice app is installed (this host has none), not drawn dead.
      assert.deepEqual(ids.filter((i) => i !== "mic"), ["dnd", "presenting", "pause"]);
      console.log(`       switches drawn: ${ids.join(", ")}`);
      assert.equal(await ctl("pause").isDisabled(), true, "nothing to pause: the switch says so and cannot be pressed");
      const wrap = await page.locator(".island-wrap").boundingBox();
      const band = await page.locator(".topband").boundingBox();
      assert.ok(wrap && band && wrap.y >= band.y - 1 && wrap.y + wrap.height <= band.y + band.height + 1, `the control centre stays inside the band: ${JSON.stringify({ wrap, band })}`);
      await snap(page, "labs-round27-islandcc-open");
    });

    await check("islandcc on: Do Not Disturb and Presenting are the shell's own switches, and Do Not Disturb survives a reload", async () => {
      await ctl("dnd").click();
      await until("Do Not Disturb reads on", () => pressed("dnd"));
      await ctl("presenting").click();
      await until("Presenting reads on", () => pressed("presenting"));
      await snap(page, "labs-round27-islandcc-on");
      await ctl("presenting").click();
      await until("Presenting reads off", async () => !(await pressed("presenting")));
      await openShell();
      await island.waitFor();
      await hold();
      await controls.waitFor();
      assert.equal(await pressed("dnd"), true, "still on after a reload");
      await ctl("dnd").click();
      await until("Do Not Disturb reads off", async () => !(await pressed("dnd")));
      await page.keyboard.press("Escape");
      await until("Escape folds it back", async () => (await controls.count()) === 0);
    });

    await check("islandcc on: a held Enter opens it, its repeats press nothing, arrows move and Escape hands focus back", async () => {
      await island.focus();
      await page.keyboard.down("Enter");
      for (let i = 0; i < 12; i++) { await delay(100); await page.keyboard.down("Enter"); }
      await controls.waitFor();
      for (let i = 0; i < 6; i++) { await delay(60); await page.keyboard.down("Enter"); }
      await page.keyboard.up("Enter");
      await delay(300);
      assert.equal(await controls.count(), 1, "still open after the release");
      assert.equal(await card.count(), 0, "no card");
      assert.equal(await pressed("dnd"), false, "the repeats did not press Do Not Disturb");
      assert.equal(await pressed("presenting"), false, "nor Presenting");
      assert.equal(await page.locator('[data-testid="mic-live"]').count(), 0, "nor the microphone");
      const focused = () => page.evaluate(() => document.activeElement?.getAttribute("data-cc") ?? document.activeElement?.className ?? "");
      const first = await focused();
      await page.keyboard.press("ArrowRight");
      const second = await focused();
      assert.notEqual(second, first, "the arrow moved");
      await page.keyboard.press("Home");
      assert.equal(await focused(), first);
      await page.keyboard.press("Escape");
      await until("Escape folds it back", async () => (await controls.count()) === 0);
      await until("focus is back on the island", async () => String(await focused()).split(" ").includes("island"));
    });

    await check("islandcc on: the command opens it, and a narrow window still fits it", async () => {
      await openBar("island controls");
      assert.equal(await command().count(), 1, "the command is there");
      await command().click();
      await controls.waitFor();
      await until("focus moves onto the first switch", () => page.evaluate(() => !!document.activeElement?.closest('[data-testid="island-controls"]')));
      await page.keyboard.press("Escape");
      await until("Escape folds it back", async () => (await controls.count()) === 0);
      await page.setViewportSize({ width: 560, height: 800 });
      await delay(600);
      if (await island.count()) {
        await hold();
        await controls.waitFor();
        const box = await controls.boundingBox();
        assert.ok(box && box.x >= 0 && box.x + box.width <= 561, `inside a 560 px window: ${JSON.stringify(box)}`);
        await snap(page, "labs-round27-islandcc-narrow");
        await page.keyboard.press("Escape");
      } else console.log("       no island in a 560 px window: nothing to hold");
      await page.setViewportSize({ width: 1440, height: 900 });
    });

    await check("islandcc turned off again: gone", async () => {
      await openLabs("islandcc");
      await setLab("islandcc", false);
      await openShell();
      await island.waitFor();
      await hold();
      assert.equal(await controls.count(), 0);
      assert.equal(await page.locator("#isl-cc-hint").count(), 0);
      await page.keyboard.press("Escape");
    });
  }

  if (wants("street")) {
    const street = page.locator(".street");
    const shops = street.locator("button.st-shop");
    const viewKey = () => page.evaluate(() => localStorage.getItem("mini.street.view"));
    const openApps = async () => {
      await openShell();
      await page.locator(".sb-foot").getByRole("button", { name: "Library", exact: true }).or(page.getByRole("button", { name: "Library", exact: true })).first().click();
      await page.getByRole("tablist", { name: "Library sections" }).waitFor();
      await page.getByRole("tablist", { name: "Library sections" }).getByRole("tab", { name: /^Apps/ }).click();
      await delay(900);
    };

    await check("street off: the plain list, no street, no toggle, no key", async () => {
      await openLabs("street");
      assert.equal(await isOn("street"), false, "off by default");
      await openApps();
      assert.equal(await street.count(), 0);
      assert.equal(await page.locator(".street-view").count(), 0);
      assert.equal(await viewKey(), null);
      await snap(page, "labs-round27-street-off");
    });

    await check("street on, no portal: makers' lanes only, no high street and no plaque made up", async () => {
      await openLabs("street");
      await setLab("street", true);
      await openApps();
      await street.waitFor();
      assert.ok((await shops.count()) > 3, "the catalogue's apps are shops");
      assert.equal(await street.locator(".st-high").count(), 0, "nothing here was approved by an organisation");
      assert.equal(await street.locator(".st-plaque").count(), 0);
      assert.equal(await street.locator('.st-shop[data-state="boarded"]').count(), 0);
      const lanes = await street.locator(".st-lane-name").allTextContents();
      assert.ok(lanes.length >= 1, "at least one lane");
      console.log(`       lanes: ${lanes.join(" | ")}`);
      assert.equal(await viewKey(), null, "nothing remembered until the view is changed");
      await snap(page, "labs-round27-street-on");
    });

    await check("street on: arrows walk the shops, Enter opens a door that says what it can touch, Escape steps back", async () => {
      await shops.first().focus();
      const at = () => page.evaluate(() => document.activeElement?.getAttribute("data-shop-i"));
      assert.equal(await at(), "0");
      await page.keyboard.press("ArrowRight");
      assert.equal(await at(), "1");
      await page.keyboard.press("ArrowLeft");
      assert.equal(await at(), "0");
      await page.keyboard.press("Enter");
      const door = street.locator(".st-door");
      await door.waitFor();
      await door.locator(".st-door-cap").waitFor();
      await snap(page, "labs-round27-street-door");
      await page.keyboard.press("Escape");
      await until("the door closes", async () => (await door.count()) === 0);
      await until("focus is back on the shop", async () => (await at()) === "0");
    });

    await check("street on: Plain list is one press away and remembered over a reload", async () => {
      await page.locator(".street-view").getByRole("button", { name: "Plain list" }).click();
      await until("the street is gone", async () => (await street.count()) === 0);
      assert.equal(await viewKey(), "list");
      await openApps();
      assert.equal(await street.count(), 0, "still the plain list after a reload");
      assert.equal(await page.locator(".street-view").getByRole("button", { name: "Plain list" }).getAttribute("aria-pressed"), "true");
      await page.locator(".street-view").getByRole("button", { name: "Walk the street" }).click();
      await street.waitFor();
      assert.equal(await viewKey(), "street");
    });

    await check("street on, a rewritten catalogue answer: the approved app is on the high street with a plaque, the blocked one is boarded up", async () => {
      let rewritten = 0;
      await page.route(/\/api\/v1\/catalog\?/, async (route) => {
        const res = await route.fetch();
        const body = await res.json();
        const list = Array.isArray(body) ? body : body.entries;
        const approved = list.find((e) => !e.installed);
        const blocked = list.find((e) => e.installed);
        if (approved) Object.assign(approved, { scopeKind: "org", scopeId: "org_live_check", source: "portal:live-check" });
        if (blocked) Object.assign(blocked, { source: "portal:live-check", blocked: { version: blocked.version, blockedAt: Date.now() } });
        rewritten++;
        await route.fulfill({ response: res, json: body });
      });
      try {
        await openApps();
        await street.waitFor();
        assert.ok(rewritten > 0, "the shell asked for the catalogue");
        const high = street.locator(".st-high");
        await high.waitFor();
        assert.equal(await high.locator("button.st-shop").count(), 1, "one approved app");
        const plaque = (await high.locator(".st-plaque").first().textContent()) ?? "";
        // No organisation is known to this Mini, so the plaque may not name one.
        assert.match(plaque, /^Approved by your organisation/, plaque);
        console.log(`       plaque: ${plaque}`);
        const boarded = street.locator('button.st-shop[data-state="boarded"]');
        assert.equal(await boarded.count(), 1, "one boarded-up shop");
        assert.match((await boarded.textContent()) ?? "", /Boarded up/);
        await boarded.click();
        const door = street.locator(".st-door");
        await door.waitFor();
        const why = (await door.locator(".st-door-why").textContent()) ?? "";
        assert.ok(why.length > 10, "the door says why it is boarded up");
        console.log(`       boarded door: ${why}`);
        const acts = await door.locator(".st-door-acts button").allTextContents();
        assert.ok(!acts.some((t) => /^(Add|Get|Update|Install)/.test(t.trim())), `no way to install or update a blocked version: ${acts.join(", ")}`);
        await snap(page, "labs-round27-street-high");
        await page.setViewportSize({ width: 560, height: 800 });
        await delay(500);
        const over = await page.evaluate(() => { const s = document.querySelector(".street"); return s ? s.scrollWidth - s.clientWidth : -1; });
        assert.ok(over >= 0 && over <= 1, `the street does not scroll sideways at 560 px: ${over}`);
        await snap(page, "labs-round27-street-narrow");
        await page.setViewportSize({ width: 1440, height: 900 });
      } finally {
        await page.unroute(/\/api\/v1\/catalog\?/);
      }
    });

    await check("street turned off again: the plain list, and the remembered view does nothing", async () => {
      await openLabs("street");
      await setLab("street", false);
      await openApps();
      assert.equal(await street.count(), 0);
      assert.equal(await page.locator(".street-view").count(), 0);
    });
  }
} catch (e) {
  errors.push(`harness: ${e?.stack ?? e}`);
} finally {
  await browser?.close();
  await host.close();
}
done(errors);
