import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

// Hand-offs between Creative, Canvas and Builder (docs/design/cross-app-flow.md, "Canvas, Creative and Builder"), in Mini's
// own shell (the host's page) with all three apps open in it, the way a person passes work along: each hand-off is started
// from its entry point in the sending app and checked in the app that opens. The real host does the installs, grants and
// view opening; only the model is stubbed (page.route), so Builder's "Make it" is quick and the same every run.
//
//   node tools/e2e/handoffs.e2e.mjs --binary target/debug/mini [--theme dark]
//
// The checks build on each other in order: a session in Creative, put on a board in Canvas, made into an app in Builder,
// started as a session again in Creative, and Builder's app sent back to both.
const theme = process.argv.includes("--theme") ? process.argv[process.argv.indexOf("--theme") + 1] : "light";

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Trip planner</title><script type="application/json" data-mini-tables>{"stops":{"one":"stop","many":"stops","title":"place","fields":{"place":"text!","cost":"number","arrive":"date"}}}</script></head><body><main><h1>Trip planner</h1><h2>Days</h2><label>Budget <input id="b" aria-label="Budget"></label><button id="add">Add a day</button><button>Share the plan</button><p id="n">0 days</p><h2>Stops</h2><label>Place <input id="place"></label><button id="stop">Add a stop</button><ul id="stops"></ul><p id="none">No stops yet</p></main><script>const stops = mini.table("stops"); const draw = () => { const all = stops.all(); document.getElementById("none").hidden = all.length > 0; document.getElementById("stops").replaceChildren(...all.map((s) => { const li = document.createElement("li"); li.textContent = s.place; return li; })); }; stops.onChange(draw); draw(); document.getElementById("stop").addEventListener("click", () => { const p = document.getElementById("place"); if (p.value.trim()) stops.add({ place: p.value.trim() }); p.value = ""; draw(); }); let n = 0; document.getElementById("add").addEventListener("click", () => { n++; document.getElementById("n").textContent = n + " days"; });</script></body></html>`;
const REPLY = `@@SAY I made a trip planner.\n@@APP\n${JSON.stringify({ name: "Trip planner", description: "Plans a team trip.", icon: "check", permissions: [] })}\n@@END\n${PAGE}`;
/** Builder's model calls answered here: one model in the list, and every completion streams REPLY in small pieces. */
function stubModel(page) {
  page.route(/\/api\/v1\/cap\/model\/models/, (r) => r.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify({ models: [{ id: "stub", name: "Stub model", default: true, contextWindow: 200000 }], providers: [] }) }));
  page.route(/\/api\/v1\/cap\/model\/complete/, (r) => r.fulfill({ status: 200, headers: { "content-type": "text/event-stream", "access-control-allow-origin": "*" },
    body: `${REPLY.match(/[\s\S]{1,400}/g).map((c) => `data: ${JSON.stringify({ type: "text", text: c })}\n\n`).join("")}data: ${JSON.stringify({ type: "done" })}\n\n` }).catch(() => {}));
}

/** The shown frame of `app`'s main view in the shell page (the one on top, with a size on screen), once it has drawn. */
async function appFrame(page, app, timeout = 20000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    for (const el of await page.locator(`iframe[src*="/apps/${app}/"][src*="view=main"]`).elementHandles()) {
      const box = await el.boundingBox();
      // The shell keeps other views of an app mounted out of sight: the one wanted is on top at its own middle.
      const onTop = box && await el.evaluate((f) => { const r = f.getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === f; });
      if (box && box.width > 200 && box.height > 200 && onTop) {
        const f = await el.contentFrame();
        if (f && !f.isDetached()) { await f.waitForSelector("#app > *", { timeout: 15000 }); return f; }
      }
    }
    if (Date.now() > deadline) throw new Error(`no shown ${app} frame; frames: ${page.frames().map((f) => f.url().replace(/^.*\/apps\//, "")).join(" | ")}`);
    await page.waitForTimeout(150);
  }
}
/** Press a menu button until its row shows: a frame the shell has just brought forward can take the first press to focus. */
async function menuRow(page, frame, button, row) {
  for (let i = 0; i < 4; i++) {
    await button.click();
    await page.waitForTimeout(600);
    if (await frame.getByRole("menuitem", { name: row }).count()) return frame.getByRole("menuitem", { name: row });
    if (await frame.locator('[role="menu"]').count()) { await page.keyboard.press("Escape"); await page.waitForTimeout(300); }
  }
  throw new Error(`no "${row}" row after pressing the menu button`);
}
/** Press `target` until `app`'s view is the one on top: as with the menus, a press made just as the shell brings a frame
 *  forward can be taken by the shell. Three tries, then the last one's error. */
async function pressFor(page, target, app) {
  for (let i = 0; ; i++) {
    await target.click();
    try { return await appFrame(page, app, i < 2 ? 8000 : 20000); } catch (e) { if (i >= 2) throw e; }
  }
}
/** Bring an app forward in the shell: its tab when it has one, else its button in the favourites strip. */
async function bringForward(page, name, app) {
  const tab = page.getByRole("tab", { name: new RegExp(name) }).first();
  return pressFor(page, (await tab.count()) ? tab : page.getByRole("toolbar", { name: "Favourites and apps" }).getByRole("button", { name, exact: true }).first(), app);
}

const t = await setup();
// Creative may not read the list of installed apps here, so its send asks and is refused (403) before it opens the other
// app anyway (handoff.ts sendTo): those refusals are designed, and counted below. Chrome's note about a dialog's field
// not being autofocused in a cross-origin frame, and its permissions-policy line when an app frame moves focus before the
// person has pressed anything in it, are about the browser's rules for frames, not a fault.
const refused = [];
const consoleOk = (e) => /^\[dev\.mini\.creative\] error: (Failed to load resource: the server responded with a status of 403|Blocked autofocusing on a <input> element in a cross-origin subframe|Permissions policy violation: focus-without-user-activation is not allowed in this document)/.test(e)
  // Chrome's notes on the shell page's own stylesheet preload.
  || /^\[dev\.mini\.creative\] warning: (A preload for '[^']+' is found, but is not used|The resource [^ ]+ was preloaded using link preload but not used)/.test(e);
try {
  for (const a of ["dev.mini.canvas", "dev.mini.builder"]) await t.host.install(a);
  const watch = (p) => { stubModel(p); p.on("response", (r) => { if (r.status() === 403) refused.push(`${r.request().method()} ${r.url().replace(/^https?:\/\/[^/]+/, "")}`); }); };
  const { page } = await t.open("dev.mini.creative", { shell: "Creative", w: 1400, h: 820, onPage: watch });
  await page.emulateMedia({ colorScheme: theme === "dark" ? "dark" : "light" });
  await page.waitForTimeout(800);
  let creative = await appFrame(page, "dev.mini.creative");
  let canvas, builder;

  // ---------------------------------------------------------------- Creative -> Canvas: Put on a board
  await check("Creative: a session with three ideas and a vote", async () => {
    await creative.getByLabel("New session").fill("Offsite ideas");
    await creative.getByRole("button", { name: "Open session" }).click();
    await creative.locator("main.session").waitFor();
    const add = creative.locator("section.lane").first().locator(".lane-add textarea");
    for (const text of ["Walk and talk on Friday", "Lunch at the market", "A quiz night"]) { await add.fill(text); await add.press("Enter"); }
    await creative.locator(".card", { hasText: "Lunch at the market" }).locator("button.vote").click();
    await creative.locator(".card", { hasText: "Lunch at the market" }).getByRole("button", { name: /^Take back your vote/ }).waitFor();
  });

  await check("Creative: Put on a board and Make an app from this are in the recap and in the session's More", async () => {
    await creative.locator("button.recap-toggle").click();
    await (await menuRow(page, creative, creative.locator("section.recap").getByRole("button", { name: "What next" }), "Put on a board")).waitFor();
    await creative.getByRole("menuitem", { name: "Make an app from this" }).waitFor();
    await page.keyboard.press("Escape");
    await creative.locator("button.recap-toggle").click();
    await (await menuRow(page, creative, creative.locator('header.bar button[aria-label="More"]'), "Put on a board")).click();
  });

  await check("Canvas: the session lands beside, selected: a heading, a frame for the lane with cards, a note per card, and Undo", async () => {
    canvas = await appFrame(page, "dev.mini.canvas");
    const notice = canvas.locator(".handoff-notice");
    await notice.waitFor({ timeout: 20000 });
    const text = await notice.textContent();
    assert.match(text, /From Creative: Offsite ideas/);
    // Shortlist and Decided had no cards: they are not put down as empty frames, and the notice says only what came.
    assert.match(text, /1 frame and 3 sticky notes are on the board\./);
    await notice.getByRole("button", { name: "Undo", exact: true }).waitFor();
    await notice.getByRole("button", { name: "Open in Creative" }).waitFor();
    // The title, the line under it, the frame and its three notes; the title, the line and the frame are selected.
    assert.match(await canvas.locator("canvas").first().getAttribute("aria-label"), /, 3 selected$/);
    await snap(page, `handoffs-canvas-arrival-${theme}`);
  });

  // ---------------------------------------------------------------- Canvas -> Builder: Make an app from this
  await check("Builder: opens on Start with the ideas only in the box, From Canvas, and nothing made yet", async () => {
    await (await menuRow(page, canvas, canvas.locator('.bar button[aria-label="More"]'), "Make an app from this")).click();
    builder = await appFrame(page, "dev.mini.builder");
    await builder.locator(".bd-start-origin", { hasText: "From Canvas:" }).waitFor({ timeout: 20000 });
    const prefill = await builder.getByRole("textbox", { name: "Describe your app" }).inputValue();
    // The heading's lines (where it came from, what it was) and the vote count on a note are not ideas.
    assert.equal(prefill, 'Make an app for "Offsite ideas". It should cover:\n- Lunch at the market\n- Walk and talk on Friday\n- A quiz night');
    assert.equal(await builder.locator(".bd-working").count(), 0);
  });

  // ---------------------------------------------------------------- Canvas -> Creative: Start a session about this
  await check("Creative: Start a session about this opens over the list, not over the open session; Start session adds the cards", async () => {
    canvas = await bringForward(page, "Canvas", "dev.mini.canvas");
    await canvas.locator("canvas").first().click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("Control+a");
    await (await menuRow(page, canvas, canvas.locator('.bar button[aria-label="More"]'), "Start a session about this")).click();
    creative = await appFrame(page, "dev.mini.creative");
    const sheet = creative.locator(".creative-offer");
    await sheet.waitFor({ timeout: 20000 });
    assert.match(await sheet.textContent(), /From Canvas: Offsite ideas/);
    assert.doesNotMatch(await sheet.textContent(), /\bvotes?\b|Brainstorm ·|From Creative/);
    // "Offsite ideas" was open in Creative: the sheet is over the list, which still lists that session.
    assert.equal(await creative.locator("main.session").count(), 0);
    await snap(page, `handoffs-creative-offer-${theme}`);
    await sheet.getByRole("button", { name: "Start session" }).click();
    await creative.locator("main.session").waitFor();
    await creative.locator("header.bar .origin", { hasText: "From Canvas: Offsite ideas" }).waitFor();
    for (const idea of ["Lunch at the market", "Walk and talk on Friday", "A quiz night"]) await creative.locator(".card", { hasText: idea }).first().waitFor();
  });

  // ---------------------------------------------------------------- Creative -> Builder: Make an app from this (one card)
  await check("Builder: a card's Make an app from this fills Start, From Creative", async () => {
    const card = creative.locator(".card").first();
    await (await menuRow(page, creative, card.locator('button[aria-label^="More for"]'), "Make an app from this")).click();
    builder = await appFrame(page, "dev.mini.builder");
    await builder.locator(".bd-start-origin", { hasText: "From Creative:" }).waitFor({ timeout: 20000 });
    assert.match(await builder.getByRole("textbox", { name: "Describe your app" }).inputValue(), /^Make an app for this idea/);
  });

  await check("Builder: Make it, then one press makes an idea, which is not offered again", async () => {
    // As with the menus, a press made just as the shell brings the frame forward can be taken by the shell: press again
    // until Builder has left its Start screen.
    for (let i = 0; i < 4 && !(await builder.locator(".bd-working").count()); i++) {
      await builder.getByRole("button", { name: "Make it" }).click();
      await builder.locator(".bd-working").waitFor({ timeout: 2500 }).catch(() => {});
    }
    // The turn's own line first: until it is in, the stage can still be the build's placeholder.
    await builder.getByText("I made a trip planner.").waitFor({ timeout: 30000 });
    await builder.frameLocator('iframe[title="Your app"]').locator("h1").waitFor({ timeout: 15000 });
    const ideas = builder.getByRole("region", { name: "Ideas for this app" });
    // The chat is under the app, closed until the person goes to its box.
    await builder.getByRole("textbox", { name: "Ask for a change" }).click();
    const row = ideas.getByRole("listitem").first();
    await row.waitFor();
    const ask = (await row.locator(".bd-next-ask").textContent()).trim();
    await row.getByRole("button", { name: `Make it: ${ask}` }).click();
    await builder.locator(".bd-turn-ask", { hasText: ask }).waitFor();
    await ideas.waitFor({ timeout: 30000 });
    await builder.locator('.bd-turn[aria-busy="true"]').waitFor({ state: "detached", timeout: 30000 });
    assert.equal(await ideas.locator(".bd-next-ask", { hasText: ask }).count(), 0);
    assert.ok(await ideas.getByRole("listitem").count() > 0, "other ideas are still offered");
  });

  // ---------------------------------------------------------------- Builder -> Creative and Canvas: Send to…
  await check("Builder -> Creative: Get feedback in a session offers a Review session", async () => {
    await (await menuRow(page, builder, builder.getByRole("button", { name: "More", exact: true }), "Send to…")).click();
    await builder.getByRole("menuitem", { name: "Get feedback in a session" }).click();
    creative = await appFrame(page, "dev.mini.creative");
    const sheet = creative.locator(".creative-offer");
    await sheet.waitFor({ timeout: 20000 });
    assert.match(await sheet.textContent(), /From Builder: Review: /);
    assert.equal(await creative.locator("main.session").count(), 0);
    await sheet.getByRole("button", { name: "Cancel" }).click();
    // Cancel goes back to the session that was open, as it was.
    await creative.locator("header.bar .origin", { hasText: "From Canvas: Offsite ideas" }).waitFor();
  });

  await check("Builder -> Canvas: Put on a board lands with From Builder, and Open in Builder goes back to the app", async () => {
    builder = await bringForward(page, "Builder", "dev.mini.builder");
    await (await menuRow(page, builder, builder.getByRole("button", { name: "More", exact: true }), "Send to…")).click();
    await builder.getByRole("menuitem", { name: "Put on a board" }).click();
    canvas = await appFrame(page, "dev.mini.canvas");
    const notice = canvas.locator(".handoff-notice", { hasText: "From Builder:" });
    await notice.waitFor({ timeout: 20000 });
    builder = await pressFor(page, notice.getByRole("button", { name: "Open in Builder" }), "dev.mini.builder");
    await builder.locator(".bd-working").waitFor({ timeout: 20000 });
  });

  await check("the only refusals were Creative asking for the list of installed apps, once for each of its two sends", async () => {
    // Chrome may write one refused request to the console more than once, so the responses are what is counted.
    assert.deepEqual(refused, ["GET /api/v1/apps?context=current", "GET /api/v1/apps?context=current"]);
  });
} finally {
  await t.close();
}
done(t.errors.filter((e) => !consoleOk(e)));
