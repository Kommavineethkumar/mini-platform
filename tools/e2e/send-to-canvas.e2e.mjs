import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

// Words and pages from any app into Canvas and Creative, and what a session's recap leads on to (docs/design/cross-app-flow.md,
// "Words and pages from any app"), in Mini's own shell with its own chooser and the real host's delivery.
//
//   node tools/e2e/send-to-canvas.e2e.mjs --binary target/debug/mini [--theme dark]
//
// The checks build on each other: a note and a page put on a board, the board's selection sent on to a session, that session's
// recap sent back to a board, its actions as tasks, a follow-up. A send from Notes and the Browser is made the way the shell makes
// it once an app is picked (POST /api/v1/intents/deliver), so this script does not depend on those apps' own menus.
const theme = process.argv.includes("--theme") ? process.argv[process.argv.indexOf("--theme") + 1] : "light";
const CANVAS = "dev.mini.canvas", CREATIVE = "dev.mini.creative";

/** The shown frame of `app`'s main view in the shell page (the one on top, with a size on screen), once it has drawn. */
async function appFrame(page, app, timeout = 20000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    for (const el of await page.locator(`iframe[src*="/apps/${app}/"][src*="view=main"]`).elementHandles()) {
      const box = await el.boundingBox();
      const onTop = box && await el.evaluate((f) => { const r = f.getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === f; });
      if (box && box.width > 200 && box.height > 200 && onTop) {
        const f = await el.contentFrame();
        if (f && !f.isDetached()) { await f.waitForSelector("#app > *", { timeout: 15000 }); return f; }
      }
    }
    if (Date.now() > deadline) throw new Error(`no shown ${app} frame`);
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
/** Pick a row of the shell's chooser by what it does. */
async function pick(page, title) {
  const chooser = page.getByRole("dialog", { name: /choose an app/ });
  await chooser.getByRole("option", { name: new RegExp(title) }).click();
  await chooser.waitFor({ state: "detached" });
}

const t = await setup();
const consoleOk = (e) => /Failed to load resource: the server responded with a status of 403|Blocked autofocusing on a <\w+> element in a cross-origin subframe|focus-without-user-activation is not allowed|was preloaded using link preload but not used|A preload for '/.test(e);
try {
  for (const a of ["dev.mini.notes", "dev.mini.browser", CREATIVE]) await t.host.install(a);
  const { page } = await t.open(CANVAS, { shell: "Canvas", w: 1400, h: 820 });
  await page.emulateMedia({ colorScheme: theme === "dark" ? "dark" : "light" });
  await page.waitForTimeout(800);
  const deliver = async (body) => {
    const r = await fetch(`${t.host.url}/api/v1/intents/deliver`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify(body) });
    const out = await r.json();
    assert.ok(r.ok && out.ok, JSON.stringify(out));
  };
  let canvas = await appFrame(page, CANVAS), creative;
  const notice = (words) => canvas.locator(".handoff-notice", { hasText: words });

  await check("Canvas: a note lands as a heading, a frame per section and a note per item, from Notes, with a way back", async () => {
    await deliver({ intent: "share.text", from: "dev.mini.notes", handler: `${CANVAS}/view:main`, data: {
      title: "Launch plan", back: { view: "main", params: { noteId: "n1" } },
      text: "Where we are after Monday.\n\n## To do\n- [ ] Pick a date\n- [x] Book the room\n- [ ] Ask Rico about **lunch**\n\n## Risks\n- The venue is small\n\nThe rest of this note is one long paragraph. It says how the day should feel, who it is for, and what would make it worth the trip, and it goes on for long enough that a small square note would be the wrong shape for it, so it lands as a text box that can be read.",
    } });
    await notice("From Notes: Launch plan").waitFor({ timeout: 20000 });
    assert.match(await notice("From Notes").textContent(), /2 frames, 5 sticky notes and 1 text box are on the board\./);
    await notice("From Notes").getByRole("button", { name: "Open in Notes" }).waitFor();
    await page.waitForTimeout(900);
    await snap(page, `send-canvas-note-${theme}`);
    await notice("From Notes").getByRole("button", { name: "Undo", exact: true }).click();
    await canvas.locator('canvas[aria-label^="Empty"], canvas[aria-label*=" 0 shapes"], .first-run, .starter-card').first().waitFor({ timeout: 5000 }).catch(() => {});
    assert.doesNotMatch(await canvas.locator("canvas").first().getAttribute("aria-label"), /with [1-9]/);
  });

  await check("Canvas: a page lands as one card that opens the page", async () => {
    await deliver({ intent: "share.url", from: "dev.mini.browser", handler: `${CANVAS}/view:main`, data: { url: "https://www.example.com/guides/small-venues?ref=1", title: "How to choose a small venue", excerpt: "Count the chairs first. Then look at the light, the noise and how people get there, in that order." } });
    await notice("From Browser: How to choose a small venue").waitFor({ timeout: 20000 });
    await canvas.locator(".page-ways").getByRole("button", { name: "Open page" }).waitFor();
    await page.waitForTimeout(900);
    await snap(page, `send-canvas-page-${theme}`);
  });

  await check("Canvas: Send to… is with the other two in More, and offers a session about the selection", async () => {
    await canvas.locator("canvas").first().click({ position: { x: 5, y: 5 } });
    await deliver({ intent: "share.text", from: "dev.mini.notes", handler: `${CANVAS}/view:main`, data: { title: "Offsite ideas", text: "- Walk and talk\n- Lunch at the market\n- A quiz night" } });
    await notice("From Notes: Offsite ideas").waitFor({ timeout: 20000 });
    const row = await menuRow(page, canvas, canvas.locator('.bar button[aria-label="More"]'), "Send to…");
    assert.ok(await canvas.getByRole("menuitem").count() <= 10, "ten rows at most");
    await snap(page, `send-canvas-more-${theme}`);
    await row.click();
    await page.getByRole("dialog", { name: /choose an app/ }).waitFor();
    await snap(page, `send-chooser-${theme}`);
    await pick(page, "Start a session about this");
    creative = await appFrame(page, CREATIVE);
    const sheet = creative.locator(".creative-offer");
    await sheet.waitFor({ timeout: 20000 });
    assert.match(await sheet.textContent(), /From Canvas: Offsite ideas/);
    assert.match(await sheet.textContent(), /All 3 cards will be added\./);
    assert.equal(await creative.locator("main.session").count(), 0);
    await snap(page, `send-creative-offer-${theme}`);
    await sheet.getByRole("radio", { name: "Meeting" }).or(sheet.getByRole("button", { name: "Meeting" })).first().click();
    await sheet.getByRole("button", { name: "Start session" }).click();
    await creative.locator("header.bar .origin", { hasText: "From Canvas: Offsite ideas" }).waitFor();
  });

  const whatNext = (row) => menuRow(page, creative, creative.locator("section.recap").getByRole("button", { name: "What next" }), row);
  await check("Creative: What next holds the jobs that follow a session", async () => {
    const add = creative.locator('section.lane[aria-label="Actions"] .lane-add textarea');
    for (const text of ["Book the venue in Lisbon", "Ask three people for a price", "Send the invite by Friday"]) { await add.fill(text); await add.press("Enter"); }
    await creative.locator("button.recap-toggle").click();
    await whatNext("Send to…");
    assert.deepEqual((await creative.getByRole("menuitem").allTextContents()).map((s) => s.trim()), ["Send to…", "Make tasks…", "Plan a follow-up", "Put on a board", "Make an app from this", "Save as file"]);
    await snap(page, `send-recap-next-${theme}`);
    await page.keyboard.press("Escape");
  });

  await check("Creative: Make tasks… ticks the actions, and the shell asks once where they go", async () => {
    await (await whatNext("Make tasks…")).click();
    const sheet = creative.locator(".creative-offer");
    await sheet.getByText("All 3 cards will become tasks.").waitFor();
    await sheet.getByLabel("Ask three people for a price").uncheck();
    await sheet.getByText("2 of 3 cards will become tasks.").waitFor();
    await snap(page, `send-make-tasks-${theme}`);
    await sheet.getByRole("button", { name: "Send to…" }).click();
    const chooser = page.getByRole("dialog", { name: /choose an app/ });
    await chooser.waitFor();
    assert.match(await chooser.textContent(), /Tasks from Offsite ideas/);
    await chooser.getByRole("button", { name: "Cancel" }).click();
    // Nothing was chosen, so the picks are still there.
    await sheet.getByText("2 of 3 cards will become tasks.").waitFor();
    await sheet.getByRole("button", { name: "Cancel" }).click();
  });

  await check("Creative: Plan a follow-up asks for an app that takes events", async () => {
    await (await whatNext("Plan a follow-up")).click();
    // Schedule takes it where it says so; on a Mini with no app that does, the shell says that instead of nothing.
    const chooser = page.getByRole("dialog", { name: /choose an app/ }), none = page.getByText(/No app here takes/);
    await chooser.or(none).first().waitFor();
    if (await chooser.count()) { assert.match(await chooser.textContent(), /Follow-up: Offsite ideas/); await chooser.getByRole("button", { name: "Cancel" }).click(); }
  });

  await check("Creative -> Canvas: the recap goes on a board, and leads back to the session", async () => {
    await (await whatNext("Send to…")).click();
    await pick(page, "Put on a board");
    canvas = await appFrame(page, CANVAS);
    await notice("From Creative: Offsite ideas").waitFor({ timeout: 20000 });
    await notice("From Creative").getByRole("button", { name: "Open in Creative" }).click();
    creative = await appFrame(page, CREATIVE);
    await creative.locator("main.session").waitFor();
    await creative.locator(".card", { hasText: "Book the venue in Lisbon" }).first().waitFor();
  });

  await check("Creative on a phone: the recap's foot fits, and its menu too", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(900);
    creative = await appFrame(page, CREATIVE);
    const toggle = creative.locator("button.recap-toggle");
    if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
    const foot = creative.locator(".recap-foot");
    await foot.scrollIntoViewIfNeeded();
    const box = await foot.evaluate((f) => ({ clip: f.scrollWidth - f.clientWidth, wide: document.documentElement.scrollWidth - document.documentElement.clientWidth }));
    assert.ok(box.clip <= 1 && box.wide <= 1, JSON.stringify(box));
    await snap(page, `send-recap-phone-${theme}`);
    await whatNext("Send to…");
    const menu = await creative.locator('[role="menu"]').boundingBox(), frame = page.viewportSize();
    assert.ok(menu.x >= 0 && menu.y >= 0 && menu.x + menu.width <= frame.width && menu.y + menu.height <= frame.height, JSON.stringify(menu));
    await snap(page, `send-recap-phone-menu-${theme}`);
  });
} finally {
  await t.close();
}
done(t.errors.filter((e) => !consoleOk(e)));
