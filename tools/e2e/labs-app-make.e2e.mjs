// Labs owned by the making apps, in a real Mini: Canvas (Tag a bot on the board, Comments to the Agent, Inspect and comment on shapes, People arriving and leaving),
// Builder (Set up by talking, First look, From sentence to app) and Creative (People arriving and leaving in Creative). For each: the feature is absent
// with the switch off, appears when the switch is turned on in Settings > Labs the way a person does it, and goes again when it is
// turned off. The two Doorway labs need a teammate on a shared board, so here they are checked as far as one person can see: the
// switch is honest about a missing app, flips once the app is installed, and the app opens clean with it on.
//
//   MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile CHROME=/path/to/chrome \
//     node tools/e2e/labs-app-make.e2e.mjs --binary target/debug/mini [--packages-dir packages/.local]
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { fromMore, pickTool } from "./canvas.lib.mjs";
import { check, done, openFromAllApps, openLabsTab, snap, startRealHost } from "./lib.mjs";

const arg = (key, fallback) => { const i = process.argv.indexOf(key); return i < 0 ? fallback : process.argv[i + 1]; };
const packages = resolve(arg("--packages-dir", "packages/.local"));
const host = await startRealHost(resolve(arg("--binary", process.env.MINI_E2E_BINARY ?? "target/debug/mini")), packages);
const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ["--no-sandbox"] });
const errors = [];
const scratch = mkdtempSync(join(tmpdir(), "mini-labs-app-make-"));
const DEMO = "com.acme.introdemo";

/** An app with a First look note: Recipes' package under another id, with nothing that would clash with Recipes itself. */
function introPackage() {
  const dir = join(scratch, "x");
  execFileSync("unzip", ["-q", join(packages, "dev.mini.recipes.minipkg"), "-d", dir]);
  const path = join(dir, "manifest.json");
  const m = JSON.parse(readFileSync(path, "utf8"));
  for (const k of ["actions", "topbar", "widgets", "roles", "launcher", "intents"]) delete m[k];
  delete m.entry.worker;
  Object.assign(m, {
    id: DEMO, name: "Intro Demo", publisher: { id: "acme", name: "Acme" },
    intro: { badge: "New", notes: [
      { title: "Routines run on a schedule", body: "Pick a recipe, give it a time, and it runs while Mini is open." },
      { title: "Share a recipe", body: "Send any recipe to a teammate from its menu." },
    ] },
  });
  writeFileSync(path, JSON.stringify(m, null, 2));
  const out = join(scratch, "introdemo.minipkg");
  execFileSync("zip", ["-qr", out, "."], { cwd: dir });
  return out;
}

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(`[pageerror] ${e.message}`));
  // The one console error expected here: Set up by talking asks the Agent, which has no model on a fresh profile (502), and falls back.
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(`[console] ${m.text()}`); });
  await page.goto(`${host.url}/`);
  await page.getByRole("button", { name: "Quick start" }).first().click();
  await page.getByRole("button", { name: "Just look around" }).first().click();
  await page.waitForTimeout(1500);

  const row = (id) => page.locator(`[data-setting="lab-${id}"]`);
  const toggle = (id) => row(id).locator("[role=switch]");
  const openLabs = async () => {
    await openLabsTab(page);
    await row("annotate").waitFor();
  };
  /** Flip a lab in Settings > Labs. The switch reads off and disabled until the app's settings have loaded, so wait for it first. */
  const setLab = async (id, on) => {
    await openLabs();
    await page.waitForFunction((i) => document.querySelector(`[data-setting="lab-${i}"] [role=switch]`)?.disabled === false, id);
    if ((await toggle(id).getAttribute("aria-checked")) !== String(on)) await toggle(id).click();
    await page.waitForFunction(([i, v]) => { const s = document.querySelector(`[data-setting="lab-${i}"] [role=switch]`); return s?.getAttribute("aria-checked") === v && !s.disabled; }, [id, String(on)]);
    await page.waitForTimeout(600);
    assert.equal(await toggle(id).getAttribute("aria-checked"), String(on), `${id} stays ${on ? "on" : "off"}`);
  };
  const appFrame = async (name, id) => {
    const pinned = page.getByRole("toolbar", { name: "Favourites and apps" }).getByRole("button", { name, exact: true });
    if (await pinned.count()) await pinned.first().click();
    else await openFromAllApps(page, id);
    for (let i = 0; i < 50; i++) {
      const f = page.frames().find((x) => x.url().includes(id));
      if (f) { await f.waitForSelector("#app *"); await page.waitForTimeout(1200); return f; }
      await page.waitForTimeout(200);
    }
    throw new Error(`no frame for ${id}`);
  };
  const install = async (source) => {
    const call = async (path, body) => (await fetch(host.url + path, { method: "POST", headers: { authorization: `Bearer ${host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify(body) })).json();
    const r = await call("/api/v1/apps/install", { source });
    if (r.status === "review") {
      const c = await call("/api/v1/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.filter((x) => !x.autoGranted).map((x) => x.id) });
      assert.ok(c.app, `install confirmed: ${JSON.stringify(c).slice(0, 200)}`);
    } else assert.ok(r.app || r.status === "installed", `installed: ${JSON.stringify(r).slice(0, 200)}`);
  };

  await check("the labs of an app that is not installed say so once, by the app's name, and their switches are disabled", async () => {
    await openLabs();
    for (const [id, name] of [["doorwaycreative", "Creative"], ["doorway", "Canvas"], ["annotate", "Canvas"]]) {
      await page.getByText(`${name} is not installed`, { exact: true }).waitFor();
      assert.equal(await toggle(id).isDisabled(), true, `${id} is disabled`);
    }
    assert.equal(await page.getByText(/Needs dev\.mini\./).count(), 0, "no row shows a raw app id");
    await snap(page, "labs-app-make-needs");
  });

  for (const id of ["dev.mini.canvas", "dev.mini.creative"]) await host.install(id);
  await install({ kind: "file", path: introPackage() });
  await page.reload();
  await page.waitForTimeout(2500);

  // ── Canvas ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
  let canvas = await appFrame("Canvas", "dev.mini.canvas");
  const board = () => canvas.getByRole("application", { name: /^Canvas with/ });
  const at = async (x, y) => { const b = await board().boundingBox(); return [b.x + x, b.y + y]; };
  const drag = async (x1, y1, x2, y2) => { await page.mouse.move(...(await at(x1, y1))); await page.mouse.down(); await page.mouse.move(...(await at(x2, y2)), { steps: 4 }); await page.mouse.up(); };
  const click = async (x, y) => page.mouse.click(...(await at(x, y)));
  const tool = (n) => pickTool(canvas, n);
  const button = (name) => canvas.getByRole("button", { name });
  const reopenCanvas = async () => { canvas = await appFrame("Canvas", "dev.mini.canvas"); };

  await check("Canvas with every lab off: no Agent comment, no Inspect, no bots in a frame's comments", async () => {
    await tool("Frame"); await drag(80, 80, 520, 420);
    await tool("Rectangle"); await drag(150, 150, 300, 260);
    await tool("Select"); await click(220, 200);
    assert.equal(await button("Comment for the Agent").count(), 0);
    assert.equal(await button("Inspect").count(), 0);
    await click(120, 110);
    await button(/^Comments/).first().click();
    await page.waitForTimeout(800);
    assert.equal(await canvas.getByText("Bots on this board").count(), 0);
    await button(/^Comments/).first().click();
    await snap(page, "labs-app-make-canvas-off");
  });

  await check("Comments to the Agent: on, a selected shape gets a composer that refuses an empty comment; off, it is gone", async () => {
    await setLab("annotate", true);
    await reopenCanvas();
    await fromMore(canvas, /^Comment for the Agent/);
    await click(220, 200); // commenting: the next shape pressed gets the composer
    const box = canvas.getByRole("textbox", { name: "Comment for the Agent" });
    await box.waitFor();
    assert.equal(await button("Send to the Agent now").isDisabled(), true, "nothing to send while the comment is empty");
    await box.fill("What colour is this");
    assert.equal(await button("Send to the Agent now").isDisabled(), false, "a written comment can be sent");
    await snap(page, "labs-app-make-annotate-on");
    await box.press("Escape");
    await setLab("annotate", false);
    await reopenCanvas();
    await click(220, 200);
    assert.equal(await button("Comment for the Agent").count(), 0);
  });

  await check("Inspect and comment on shapes: on, Inspect opens the shape's fields and its comments; off, there is no Inspect", async () => {
    await setLab("review", true);
    await reopenCanvas();
    await click(220, 200);
    await fromMore(canvas, /^Inspect/);
    const panel = canvas.locator("aside[aria-label=Inspect]");
    await panel.waitFor();
    assert.ok((await panel.locator("input[data-field]").count()) > 0, "position and size fields");
    await snap(page, "labs-app-make-review-on");
    await fromMore(canvas, /^Inspect/);
    await setLab("review", false);
    await reopenCanvas();
    await click(220, 200);
    assert.equal(await button("Inspect").count(), 0);
    assert.equal(await canvas.locator("aside[aria-label=Inspect]").count(), 0);
  });

  await check("Tag a bot on the board: on, a frame's comments list the board's bots; off, the strip is gone", async () => {
    await setLab("tagbots", true);
    await reopenCanvas();
    await click(120, 110);
    await button(/^Comments/).first().click();
    await canvas.getByText("Bots on this board").waitFor();
    await snap(page, "labs-app-make-tagbots-on");
    await button(/^Comments/).first().click();
    await setLab("tagbots", false);
    await reopenCanvas();
    await click(120, 110);
    await button(/^Comments/).first().click();
    await page.waitForTimeout(800);
    assert.equal(await canvas.getByText("Bots on this board").count(), 0);
    await button(/^Comments/).first().click();
  });

  await check("People arriving and leaving, in Canvas and in Creative: the switches flip once their apps are installed, and both apps open clean", async () => {
    for (const id of ["doorway", "doorwaycreative"]) await setLab(id, true);
    await reopenCanvas();
    await board().waitFor();
    const creative = await appFrame("Creative", "dev.mini.creative");
    assert.ok(((await creative.locator("#app").textContent()) ?? "").trim().length > 0, "Creative draws");
    await snap(page, "labs-app-make-doorway-on");
    for (const id of ["doorway", "doorwaycreative"]) await setLab(id, false);
  });

  // ── Builder ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
  let builder = await appFrame("Builder", "dev.mini.builder");
  // The two ways to begin are on Start. "Export a copy", in the pages behind a template, is where the First look editor is.
  const reopenBuilder = async () => { builder = await appFrame("Builder", "dev.mini.builder"); await builder.getByRole("heading", { name: "What do you want to make?" }).waitFor(); };
  const toShip = async () => {
    const ship = builder.getByRole("button", { name: "Export a copy", exact: true });
    if (!(await ship.count())) {
      await builder.getByRole("button", { name: "Start from a template", exact: true }).click();
      const sheet = builder.getByRole("dialog");
      await sheet.getByRole("button", { name: /^App/ }).first().click();
      await sheet.getByRole("textbox", { name: "Name" }).fill("Harbour log");
      await sheet.getByRole("button", { name: "Create", exact: true }).click();
    }
    await ship.click();
  };
  const TALK = "section[aria-label='Set up by talking']";
  const SENTENCE = "section[aria-label='From sentence to app']";
  const NOTE = "section[aria-label='First look']";

  await check("Builder with every lab off: Start has no talking and no sentence", async () => {
    assert.equal(await builder.getByRole("button", { name: "Set up by talking" }).count(), 0);
    assert.equal(await builder.getByRole("button", { name: "From a sentence" }).count(), 0);
  });

  await check("Set up by talking: on, one sentence starts the conversation even with no Agent model; off, it is gone", async () => {
    await setLab("setuptalk", true);
    await reopenBuilder();
    await builder.getByRole("button", { name: "Set up by talking" }).click();
    const talk = builder.locator(TALK);
    await talk.waitFor();
    const input = talk.locator("#st-in");
    await input.fill("Plant watering tracker");
    await input.press("Enter");
    await talk.getByText(/1 of \d+ answered|What it does/).first().waitFor();
    await talk.getByText("Plant watering tracker").first().waitFor();
    await snap(page, "labs-app-make-setuptalk-on");
    await setLab("setuptalk", false);
    builder = await appFrame("Builder", "dev.mini.builder");
    assert.equal(await builder.locator(TALK).count(), 0, "the open conversation closes with the switch");
    assert.equal(await builder.getByRole("button", { name: "Set up by talking" }).count(), 0);
  });

  await check("From sentence to app: on, a sentence becomes an app with a sheet of what it can touch; off, it is gone", async () => {
    await setLab("sentenceapp", true);
    await reopenBuilder();
    await builder.getByRole("button", { name: "From a sentence" }).click();
    const s = builder.locator(SENTENCE);
    await s.waitFor();
    const box = s.locator("#sa-in");
    await box.fill("A list of plants with a name and a last watered date");
    await box.press("Enter");
    await s.getByText(/What it can touch|What you see/).first().waitFor();
    await page.waitForTimeout(1500); // the parts come in one after another
    await snap(page, "labs-app-make-sentenceapp-on");
    await setLab("sentenceapp", false);
    builder = await appFrame("Builder", "dev.mini.builder");
    assert.equal(await builder.locator(SENTENCE).count(), 0, "the open sentence closes with the switch");
    assert.equal(await builder.getByRole("button", { name: "From a sentence" }).count(), 0);
  });

  await check("First look: on, an app's note shows once under its pane and Ship gets the editor; off, neither is there", async () => {
    const card = page.locator(".flk");
    await appFrame("Intro Demo", DEMO);
    assert.equal(await card.count(), 0, "no card with the switch off");
    await setLab("firstlook", true);
    await appFrame("Intro Demo", DEMO);
    // The card is drawn before the frame has drawn the newly opened pane: it must still come into view.
    await card.locator(".flk-btn").waitFor({ state: "visible" });
    assert.match((await card.textContent()) ?? "", /Routines run on a schedule[\s\S]*1 of 2/);
    await snap(page, "labs-app-make-firstlook-on");
    await card.locator(".flk-btn").click();
    assert.match((await card.textContent()) ?? "", /Share a recipe[\s\S]*Got it/);
    await page.keyboard.press("Escape");
    await card.waitFor({ state: "detached" });
    await page.reload();
    await page.waitForTimeout(2500);
    await appFrame("Intro Demo", DEMO);
    assert.equal(await card.count(), 0, "seen notes do not come back after a reload");

    builder = await appFrame("Builder", "dev.mini.builder");
    await toShip();
    await builder.locator(NOTE).getByRole("button", { name: /Add a First look note/ }).click();
    await builder.locator(NOTE).getByText("0 of 60").waitFor();
    await snap(page, "labs-app-make-firstlook-editor");
    await setLab("firstlook", false);
    builder = await appFrame("Builder", "dev.mini.builder");
    await toShip();
    await page.waitForTimeout(1200);
    assert.equal(await builder.locator(NOTE).count(), 0, "the editor goes with the switch");
  });
} finally {
  await browser.close();
  await host.close();
  rmSync(scratch, { recursive: true, force: true });
}
done(errors);
