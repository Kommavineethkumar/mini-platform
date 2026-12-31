// The menu bar window, end to end on the real host with the real Agent, Builder and Notes and a scripted model: chat and follow up,
// allow a step in place, start an app, save a note, the control panel's switches, and what a lock leaves. The desktop's part (carrying
// messages between the main window and the menu bar window, crates/mini-desktop/src/app.rs) is played by `relay` below.
// Run: node tools/e2e/menubar.e2e.mjs --binary target/debug/mini
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { startMockModel } from "../../apps/agent/test/e2e/mock-model.mjs";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const { host, browser } = t;
const model = await startMockModel(0);
const call = async (method, path, body) => {
  const r = await fetch(`${host.url}/api/v1${path}`, { method, headers: { Authorization: `Bearer ${host.shellToken}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  const json = await r.json().catch(() => ({}));
  assert.ok(r.ok, `${method} ${path}: ${r.status} ${JSON.stringify(json).slice(0, 300)}`);
  return json;
};
const until = async (fn, what, ms = 20000) => {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timed out: ${what}`); await new Promise((r) => setTimeout(r, 100)); }
};

const errors = [];
let main, menu, kept = false, shown = true, latest = null, pausedUntil = null, locked = false;
const said = [], sizes = [], sent = [], keys = [];
const run = (page, hook, msg) => page.evaluate(([h, m]) => window.__MINI_SHELL__?.[h]?.(m), [hook, msg]);
const push = () => run(menu, "menubarShown", { shown, kept, snapshot: { locked, pausedUntil, services: 0, routines: 0, pendingApprovals: 0 } });
/** What app.rs does with each message. */
async function relay(from, raw) {
  const m = JSON.parse(raw);
  if (from === "main" && m.type === "glance") { latest = m.model; if (menu) await run(menu, "glance", latest); }
  if (from === "main" && m.name === "menubar") { keys.push(m); if (m.type === "shortcut.register") await run(main, "shortcutResult", { name: "menubar", ok: !m.accelerator.includes("KeyY"), reason: "Another application already uses that shortcut." }); }
  if (from === "main" && m.type === "glance.result") await run(menu, "glanceResult", { id: m.id, ok: m.ok, message: m.message });
  if (from !== "menubar") return;
  sent.push(m);
  if (m.type === "menubar.ready") { await push(); await run(menu, "menubarPictures", ["window", "area", "screen"]); if (latest) await run(menu, "glance", latest); else await run(main, "glanceWatch", { open: true, resend: true }); }
  if (m.type === "menubar.picture") {
    // The desktop steps aside, takes it (crates/mini-desktop/src/screen_picture.rs) and comes back with it: here, a picture of Mini itself.
    shown = false; await push();
    const data = (await main.screenshot({ type: "jpeg" })).toString("base64");
    shown = true; await push();
    await run(menu, "menubarPicture", { ok: true, what: m.what, mime: "image/jpeg", data });
  }
  if (m.type === "menubar.files") {
    // The desktop steps aside, opens the system's dialog and comes back with what was picked (crates/mini-desktop/src/menubar_files.rs).
    shown = false; await push();
    shown = true; await push();
    await run(menu, "menubarFiles", { count: 2 });
    await run(menu, "menubarFiles", { name: "Fair rules.pdf", data: readFileSync(new URL("../../apps/reader/test/fixtures/structured-fixture.pdf", import.meta.url)).toString("base64") });
    await run(menu, "menubarFiles", { name: "Trip film.mov", reason: "too_large" });
  }
  if (m.type === "menubar.size") sizes.push(m.height);
  if (m.type === "menubar.keep") { kept = true; await push(); }
  if (m.type === "menubar.close") { kept = false; shown = false; await push(); }
  if (m.type === "menubar.action") {
    said.push(m.op);
    if (m.op === "pause" || m.op === "resume") { pausedUntil = m.op === "pause" ? Date.now() + 3_600_000 : null; await push(); }
  }
  if (m.type === "glance.act") await run(main, "glanceDispatch", { from: "menubar", id: m.id, act: m.act });
}
const open = async (name, path, viewport) => {
  const ctx = await browser.newContext({ viewport, colorScheme: "dark" });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(`[${name}] ${e.message}`));
  await page.exposeFunction("__toDesktop", (raw) => relay(name, raw).catch((e) => { if (!/closed|navigat/.test(e.message)) errors.push(`[relay ${name}] ${e.message}`); }));
  await page.addInitScript(() => { window.__MINI__ = { ...(window.__MINI__ ?? {}), desktop: true, platform: "macos" }; window.ipc = { postMessage: (raw) => { window.__toDesktop(raw); } }; });
  await page.goto(host.url + path);
  return page;
};
/** The popover at the size the desktop would give it. */
const shot = async (name) => { await menu.waitForTimeout(300); await menu.setViewportSize({ width: 360, height: Math.min(600, Math.max(200, Math.round(sizes.at(-1) ?? 380))) }); await snap(menu, name); };
const box = () => menu.locator("textarea");
const answers = () => menu.locator(".mb-answer");
const view = () => menu.locator(".mb-pop").getAttribute("data-view");

try {
  for (const app of ["dev.mini.agent", "dev.mini.builder", "dev.mini.notes"]) await host.install(app);
  await call("POST", "/models/providers", { id: "mock", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${model.port}/v1`, models: ["mock-agent-1"], default: true });
  main = await open("main", "/", { width: 1200, height: 800 });
  await main.getByRole("complementary", { name: "Sidebar" }).waitFor({ timeout: 30000 });
  menu = await open("menubar", "/?menubar=1", { width: 360, height: 380 });

  await check("home: the box offers Chat, Build and Note, and all is quiet", async () => {
    await menu.locator(".mb-mode").first().waitFor({ timeout: 20000 });
    assert.deepEqual(await menu.locator(".mb-mode").allTextContents(), ["Chat", "Build", "Note"]);
    assert.equal(await menu.locator(".mb-line").textContent(), "All quiet");
    await shot("menubar-home");
  });

  await check("chat: a message opens the conversation and the agent answers in it", async () => {
    await box().fill("Hello there");
    await box().press("Enter");
    await menu.locator(".mb-head.is-chat").waitFor();
    // An answer shows from its first word, so wait for the words and not for the row.
    await answers().first().filter({ hasText: "I'm Mini's agent" }).waitFor({ timeout: 30000 });
    await until(async () => (await menu.locator(".mb-line").textContent()) === "Your conversation", "an answered chat is not called running");
    await shot("menubar-chat");
  });

  await check("chat: the chat is kept in the Agent, and a follow-up goes on in it", async () => {
    const before = await call("POST", "/actions/invoke", { action: "agent.conversations.list.v1", input: {} }).catch(() => null);
    await box().fill("And once more");
    await box().press("Enter");
    // Written while Mini works, it is held and goes by itself.
    await menu.locator(".mb-going").waitFor();
    await box().fill("One last thing");
    await box().press("Enter");
    await menu.getByText("Sends when Mini is done").waitFor({ timeout: 3000 });
    await until(async () => (await answers().count()) === 3, "the held message was sent and answered", 40000);
    assert.equal(await box().inputValue(), "");
    const after = await call("POST", "/actions/invoke", { action: "agent.conversations.list.v1", input: {} }).catch(() => null);
    if (before && after) assert.equal(JSON.stringify(after.output).split("\"id\"").length, JSON.stringify(before.output).split("\"id\"").length, "no second chat was made");
    const asks = model.calls.filter((c) => c.messages?.some((m) => m.role === "user" && String(m.content).includes("And once more")));
    assert.ok(asks.some((c) => c.messages.some((m) => String(m.content).includes("Hello there"))), "the follow-up was sent with the first message before it");
  });

  await check("chat: an answer shows as it is written", async () => {
    const before = await menu.locator(".mb-mini").count();
    await box().fill("Tell me slowly");
    await box().press("Enter");
    // The window may show the very first word on its own; the rest of the sentence follows.
    const part = menu.locator('.mb-mini[data-state="working"] .mb-answer', { hasText: "word1 " });
    await part.waitFor({ timeout: 10000 });
    const early = await part.textContent();
    assert.match(early, /^First words\. word1 /);
    assert.doesNotMatch(early, /last words/);
    await shot("menubar-writing");
    await until(async () => (await menu.locator('.mb-mini[data-state="done"]').count()) === before + 1, "the whole answer", 20000);
    assert.match(await answers().last().textContent(), /last words\.$/);
  });

  await check("chat: held words go into the run at once when asked", async () => {
    await box().fill("Tell me slowly again");
    await box().press("Enter");
    await menu.locator('.mb-mini[data-state="working"] .mb-answer').waitFor({ timeout: 10000 });
    // From the box at home, too: the words go to the conversation and wait there.
    await menu.getByRole("button", { name: "Back", exact: true }).click();
    await box().fill("Just say hello instead");
    await box().press("Enter");
    await menu.locator(".mb-head.is-chat").waitFor({ timeout: 3000 });
    await menu.getByRole("button", { name: "Send now" }).waitFor();
    await shot("menubar-send-now");
    const gap = () => menu.locator(".mb-body").evaluate((b) => b.scrollHeight - b.scrollTop - b.clientHeight);
    await until(async () => (await gap()) < 4, "the end of the answer is in view", 3000);
    await menu.getByRole("button", { name: "Send now" }).click();
    await until(async () => (await menu.locator('.mb-mini[data-state="done"]').count()) === 6, "what was written and the changed answer", 20000);
    await menu.waitForTimeout(300);
    await shot("menubar-steered");
    const said = await answers().last().textContent();
    assert.match(said, /^Hello! I'm Mini's agent/);
    assert.doesNotMatch(await answers().nth(-2).textContent(), /last words/);
  });

  await check("chat: a step that needs a yes is answered in the window, and the run goes on", async () => {
    await box().fill("Make a note: buy oat milk");
    await box().press("Enter");
    const allow = menu.locator(".mb-req .btn.primary").first();
    await allow.waitFor({ timeout: 30000 });
    await shot("menubar-needs-you");
    assert.equal(await menu.locator(".mb-line").textContent(), "Your conversation");
    assert.equal(await menu.locator(".mb-face").getAttribute("data-mood"), "needs-you");
    if ((await allow.textContent())?.trim() === "Allow once") {
      await until(async () => allow.isEnabled(), "Allow once wakes");
      await allow.click();
      await until(async () => /Saved it/.test(await menu.locator('.mb-mini[data-state="done"]').last().textContent()), "the answer after the yes", 30000);
      assert.match(await answers().last().textContent(), /Saved it as a new note/);
    } else {
      await menu.getByRole("button", { name: "Stop", exact: true }).first().click();
      await until(async () => (await menu.locator(".mb-going").count()) === 0, "stopped");
    }
  });

  await check("chat: a picture of the screen is taken on a press, shown before it goes, and sent with the words", async () => {
    await menu.getByRole("button", { name: "Add to your message" }).click();
    await menu.waitForTimeout(250);
    await snap(menu, "menubar-add");
    const asked = model.calls.length;
    await menu.getByRole("menuitem", { name: "Picture of a window" }).click();
    await menu.getByAltText("The picture that goes with your message").waitFor({ timeout: 10000 });
    assert.equal(model.calls.length, asked, "nothing is sent by taking it");
    await box().fill("What is on my screen?");
    await shot("menubar-picture");
    await box().press("Enter");
    await until(async () => (await menu.locator(".mb-file").count()) === 0, "the picture left the box with the message");
    await until(() => model.calls.some((c) => /What is on my screen\?/.test(JSON.stringify(c.messages)) && /"image_url"/.test(JSON.stringify(c.messages))), "the model was given the picture", 30000);
    await menu.getByText("Your screen").waitFor();
    await until(async () => (await menu.locator(".mb-going").count()) === 0, "answered", 30000);
    assert.doesNotMatch(JSON.stringify(latest), /[A-Za-z0-9+/]{400}/, "the picture is not in what Mini publishes");
  });

  await check("note: saved to Notes without leaving home", async () => {
    await menu.getByRole("button", { name: "Back", exact: true }).click();
    await menu.getByRole("radio", { name: "Note" }).click();
    await box().fill("Call the printer");
    await box().press("Enter");
    await menu.getByText("Saved to Notes").waitFor({ timeout: 15000 });
    assert.equal(await view(), "home");
    const notes = await call("POST", "/actions/invoke", { action: "notes.list.v1", input: {} });
    assert.match(JSON.stringify(notes.output), /Call the printer/);
  });

  await check("build: one sentence makes a draft in Builder", async () => {
    await menu.getByRole("radio", { name: "Build" }).click();
    await box().fill("A habit tracker with a name and a done date");
    await box().press("Enter");
    await menu.locator(".mb-made", { hasText: "press Make it" }).waitFor({ timeout: 30000 });
    await shot("menubar-build");
    await menu.locator(".mb-made").getByRole("button", { name: "Open" }).click();
    await until(() => main.frames().some((f) => f.url().includes("/apps/dev.mini.builder/")), "Builder opens in Mini");
  });

  await check("control panel: Do Not Disturb and Presenting are set in Mini, Pause in place", async () => {
    await menu.getByRole("button", { name: "Control panel" }).click();
    const dnd = menu.locator(".mb-tile", { hasText: "Do Not Disturb" }), presenting = menu.locator(".mb-tile", { hasText: "Presenting" });
    await dnd.click();
    await until(async () => (await dnd.getAttribute("aria-pressed")) === "true", "Do Not Disturb on");
    await shot("menubar-panel");
    await presenting.click();
    await until(async () => (await presenting.getAttribute("aria-pressed")) === "true", "Presenting on");
    assert.equal(latest.audience, "presenting");
    assert.equal(latest.chat, undefined);
    assert.doesNotMatch(JSON.stringify(latest), /Hello there|oat milk|printer/);
    await presenting.click();
    await until(async () => (await presenting.getAttribute("aria-pressed")) === "false", "Presenting off");
    await dnd.click();
    await until(async () => (await dnd.getAttribute("aria-pressed")) === "false", "Do Not Disturb off");
    await menu.locator(".mb-tile", { hasText: "Pause work" }).click();
    await until(async () => /^Paused/.test((await menu.locator(".mb-line").textContent()) ?? ""), "paused");
    assert.equal(await view(), "panel");
    await menu.locator(".mb-tile", { hasText: "Pause work" }).click();
  });

  await check("control panel: a pinned app opens in Mini", async () => {
    await menu.getByRole("region", { name: "Your apps" }).waitFor();
    await shot("menubar-apps");
    await menu.getByRole("button", { name: "Open Notes" }).click();
    await until(async () => sent.some((m) => m.type === "glance.act" && m.act.target?.appId === "dev.mini.notes"), "the press");
    await main.locator('iframe[title*="Notes"], [data-app="dev.mini.notes"]').first().waitFor({ timeout: 10000 });
  });

  await check("pick up: a recent chat goes on in the window, in the same chat", async () => {
    await menu.getByRole("button", { name: "Back", exact: true }).click();
    if (await menu.locator(".mb-row.is-held").count()) {
      await menu.locator(".mb-row.is-held").click();
      await menu.getByRole("button", { name: "New chat" }).click();
    }
    const row = menu.locator('[aria-label="Pick up where you left off"] .mb-row').first();
    await row.waitFor({ timeout: 10000 });
    await row.click();
    await menu.locator(".mb-head.is-chat").waitFor({ timeout: 10000 });
    assert.match(await menu.locator(".mb-chat").textContent(), /And once more/);
    await shot("menubar-pick-up");
    await box().fill("Still with me?");
    await box().press("Enter");
    // The window shows the newest twelve messages, so it is the last answer that tells, not how many there are.
    await until(async () => /Still with me\?.*Hello! I'm Mini's agent/s.test(await menu.locator(".mb-chat").textContent()) && !(await menu.locator(".mb-going").count()), "an answer in the chat that was picked up", 30000);
    const asks = model.calls.filter((c) => c.messages?.some((m) => m.role === "user" && String(m.content).includes("Still with me?")));
    assert.ok(asks.some((c) => c.messages.some((m) => String(m.content).includes("Hello there"))), "it was sent to the chat it was picked up from");
  });

  await check("pick up: a chat begun here is listed at once, also when nothing told the Agent's own view of it", async () => {
    await until(async () => (await menu.getByRole("button", { name: "New chat" }).count()) === 1, "the chat is at rest");
    await menu.getByRole("button", { name: "New chat" }).click();
    await box().fill("Something quite new");
    await box().press("Enter");
    await answers().first().filter({ hasText: "ask me to make a note" }).waitFor({ timeout: 30000 });
    await until(async () => (await menu.locator(".mb-going").count()) === 0, "answered");
    await menu.getByRole("button", { name: "New chat" }).click();
    const row = menu.locator('[aria-label="Pick up where you left off"] .mb-row').first();
    await row.filter({ hasText: "Something quite new" }).waitFor({ timeout: 3000 });
    await row.click();
    await menu.locator(".mb-you", { hasText: "Something quite new" }).waitFor({ timeout: 10000 });
  });

  await check("copied: a picture and long text wait as chips and go to the agent with the message", async () => {
    // A press on the paste keys needs a real clipboard; the page is handed the same event instead.
    await menu.evaluate(() => {
      const box = document.querySelector("textarea");
      const paste = (fill) => { const d = new DataTransfer(); fill(d); box.dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true })); };
      const c = document.createElement("canvas");
      c.width = 2400; c.height = 1500; // larger than a model looks at, so it is made smaller on the way
      const g = c.getContext("2d");
      for (let i = 0; i < 4000; i++) { g.fillStyle = `hsl(${(i * 37) % 360} 70% 60%)`; g.fillRect((i * 131) % 2400, (i * 173) % 1500, 40, 24); }
      c.toBlob((b) => paste((d) => d.items.add(new File([b], "x.png", { type: "image/png" }))), "image/png");
      paste((d) => d.setData("text/plain", "Minutes of the garden club. ".repeat(100)));
    });
    await until(async () => (await menu.locator(".mb-file").count()) === 2, "two chips", 10000);
    await shot("menubar-copied");
    await box().fill("What is in these?");
    await box().press("Enter");
    await until(async () => (await menu.locator(".mb-you-files").count()) === 1 && !(await menu.locator(".mb-going").count()), "an answer", 30000);
    assert.equal(await menu.locator(".mb-file").count(), 0);
    const ask = model.calls.map((c) => JSON.stringify(c.messages)).find((m) => m.includes("What is in these?"));
    assert.match(ask, /image_url/);
    assert.match(ask, /garden club/);
    const press = JSON.stringify(sent.filter((m) => m.type === "glance.act" && m.act.files).at(-1) ?? "").length;
    assert.ok(press > 1000 && press < 2 * 1024 * 1024, `the desktop takes the press: ${press}`);
    assert.doesNotMatch(JSON.stringify(latest), /garden club|base64/);
  });

  await check("files: dropped and picked ones wait as chips, what cannot be added says why, and the agent gets their words", async () => {
    // A drag from another program cannot be made here; the page is handed the same events instead.
    await menu.evaluate(() => {
      const d = new DataTransfer();
      d.items.add(new File(["stall,price\nHoney,12\nPlum jam,7\n"], "Prices.csv", { type: "text/csv" }));
      d.items.add(new File([new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0])], "Song.mp3", { type: "audio/mpeg" }));
      for (const type of ["dragover", "drop"]) document.querySelector(".mb-pop").dispatchEvent(new DragEvent(type, { dataTransfer: d, bubbles: true, cancelable: true }));
    });
    await until(async () => (await menu.locator(".mb-file").count()) === 1 && (await menu.locator(".mb-err").count()) === 1, "a chip, and why the other is not one", 15000);
    assert.match(await menu.locator(".mb-err").textContent(), /^Song\.mp3: Mini can't read this kind of file here\./);
    await menu.getByRole("button", { name: "Add to your message" }).click();
    await menu.getByRole("menuitem", { name: "Files" }).click();
    await until(async () => (await menu.locator(".mb-file").count()) === 2, "the picked PDF", 20000);
    assert.match((await menu.locator(".mb-file").allTextContents()).join(" | "), /Prices\.csv.*Fair rules\.pdf\d+ pages?/);
    assert.equal(await menu.locator(".mb-err").textContent(), "Trip film.mov: This file is larger than 24 MB.");
    await shot("menubar-files");
    await box().fill("What do these say?");
    await box().press("Enter");
    await until(async () => /Fair rules\.pdf/.test((await menu.locator(".mb-you-files").allTextContents()).at(-1) ?? "") && !(await menu.locator(".mb-going").count()), "an answer", 30000);
    const ask = model.calls.map((c) => JSON.stringify(c.messages)).find((m) => m.includes("What do these say?"));
    assert.match(ask, /Plum jam,7/);
    assert.match(ask, /\[Page 1\]/);
    assert.doesNotMatch(JSON.stringify(latest), /Plum jam|\[Page 1\]/, "the window's model keeps names only");
  });

  await check("rows: the next event, the focus timer and my tasks show while there is something to say", async () => {
    await menu.getByRole("button", { name: "Back", exact: true }).click();
    const rows = async () => (await menu.locator('[aria-label="Status"] .mini-lr').allTextContents()).join(" | ");
    const act = (action, input = {}) => call("POST", "/actions/invoke", { action, input });
    const reopen = async () => { await run(main, "glanceWatch", { open: false }); await run(main, "glanceWatch", { open: true }); };
    for (const app of ["dev.mini.schedule", "dev.mini.focus", "dev.mini.teamboard"]) await host.install(app);
    await reopen();
    await new Promise((r) => setTimeout(r, 1500));
    assert.equal(await rows(), "", "nothing planned, no row");
    const at = new Date(Date.now() + 25 * 60_000), two = (n) => String(n).padStart(2, "0");
    await act("schedule.event.create.v1", { title: "Dentist", date: `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`, time: `${two(at.getHours())}:${two(at.getMinutes())}` });
    await act("teamboard.task.create.v1", { title: "Send the invoice", assignee: "me" });
    await act("focus.session.start.v1", { minutes: 25 });
    await reopen();
    await until(async () => /Up next.*Next in 2\d min.*Focus.*2\d min left.*My open tasks.*1 open/.test(await rows()), "three rows", 15000);
    await shot("menubar-rows");
    assert.doesNotMatch(JSON.stringify(latest.widgets), /Dentist|invoice/, "a row never says a title");
    await act("teamboard.task.create.v1", { title: "Water the plants", assignee: "me" });
    await until(async () => /My open tasks.*2 open/.test(await rows()), "a change shows while the window is open, long before the row's next period", 10000);
    await call("PUT", "/settings", { "menubar.surface": { widgets: [], actions: [], hideActivities: [], hideStatus: [], offWidgets: [{ app: "dev.mini.schedule", widget: "next" }] } });
    await until(async () => !/Up next/.test(await rows()) && /My open tasks/.test(await rows()), "a row that was turned off is gone");
    await call("PUT", "/settings", { "menubar.surface": null });
    await act("focus.session.cancel.v1");
    await until(async () => /Up next/.test(await rows()) && !/Focus/.test(await rows()), "the ended session's row is gone", 10000);
  });

  await check("bots: one of the person's bots is picked from the name and answers in its own chat", async () => {
    const made = await call("POST", "/actions/invoke", { action: "agent.bot.create.v1", input: { title: "Invoices", role: "Watches what is overdue", mode: "read" } });
    const id = made.output?.id ?? made.output?.conversationId ?? made.output?.botId;
    assert.ok(id, JSON.stringify(made).slice(0, 300));
    await run(main, "glanceWatch", { open: false });
    await run(main, "glanceWatch", { open: true });
    await menu.locator(".mb-who").click({ timeout: 10000 });
    await menu.getByRole("menuitem", { name: /Invoices/ }).or(menu.getByRole("menuitemcheckbox", { name: /Invoices/ })).first().click();
    await box().fill("Anything overdue?");
    await shot("menubar-bot-hello");
    await box().press("Enter");
    await until(async () => (await answers().count()) === 1, "the bot answers", 30000);
    assert.equal(latest.chat.with.id, id);
    await shot("menubar-bot");
    const asks = model.calls.filter((c) => c.messages?.some((m) => m.role === "user" && String(m.content).includes("Anything overdue?")));
    assert.ok(asks.length && asks.every((c) => !c.messages.some((m) => String(m.content).includes("Hello there"))), "it went to the bot's chat, not Mini's");
  });

  await check("closing: unsent words are still there in a new window", async () => {
    await menu.getByRole("button", { name: "Back", exact: true }).click();
    await menu.getByRole("radio", { name: "Note" }).click();
    await box().fill("Half a thought");
    shown = false; await push();
    await until(() => latest.keep?.text === "Half a thought", "Mini keeps the words");
    await menu.reload(); // what the desktop does a minute after the window was hidden, on a Mac
    shown = true; await push();
    await until(async () => (await box().count()) && (await box().inputValue()) === "Half a thought", "the words are back");
    assert.equal(await menu.getByRole("radio", { name: "Note" }).getAttribute("aria-checked"), "true");
    await box().fill("What is this?");
    await menu.getByRole("radio", { name: "Chat" }).click();
    const paste = () => box().evaluate((el) => {
      const c = document.createElement("canvas"); c.width = c.height = 4; c.getContext("2d").fillRect(0, 0, 4, 4);
      const bytes = Uint8Array.from(atob(c.toDataURL("image/png").split(",")[1]), (x) => x.charCodeAt(0));
      const d = new DataTransfer(); d.items.add(new File([bytes], "a.png", { type: "image/png" }));
      el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true }));
    });
    const holds = () => sent.filter((m) => m.type === "menubar.hold").at(-1)?.on;
    await paste();
    await until(holds, "the desktop is asked to hold on to a window with a picture in it");
    shown = false; await push();
    await until(() => latest.keep?.files, "Mini knows a picture waits");
    shown = true; await push();
    assert.equal(await menu.locator(".mb-file").count(), 1, "the picture is still in the box");
    shown = false; await push();
    await menu.reload(); // memory ran out all the same
    shown = true; await push();
    await menu.locator(".mb-ask .mb-err", { hasText: "is gone. Add it again." }).waitFor({ timeout: 5000 });
    assert.equal(await box().inputValue(), "What is this?");
    await paste();
    await menu.locator(".mb-file").getByRole("button", { name: /^Remove/ }).click();
    await until(() => holds() === false, "nothing is left to hold on to");
    await box().fill("");
  });

  await check("key: the desktop is asked for the default, follows a changed key and lets go of a removed one", async () => {
    // The shell reads the platform from the browser, so the keys are this computer's.
    const mac = process.platform === "darwin";
    const [first, moved, refused] = mac ? ["Control+Super+KeyM", "Shift+Super+KeyJ", "⇧⌘Y"] : ["Control+Alt+KeyJ", "Control+Shift+KeyJ", "Ctrl+Shift+Y"];
    await until(() => keys.length, "a key is asked for");
    assert.deepEqual(keys, [{ type: "shortcut.register", name: "menubar", accelerator: first }]);
    const bind = (key) => call("PUT", "/settings", { shortcuts: { bindings: { openMenubar: { key } }, capsHyper: false } });
    await bind("Mod+Shift+J");
    await until(() => keys.at(-1).accelerator === moved, "the changed key");
    await bind("Mod+Shift+Y");
    await main.getByText(`${refused} opens the menu bar window only inside Mini.`).first().waitFor({ timeout: 10000 });
    await until(() => keys.at(-1).type === "shortcut.unregister", "a refused key leaves none behind");
    await call("PUT", "/settings", { shortcuts: null });
    await until(() => keys.at(-1).accelerator === first, "the default again");
  });

  await check("keep open: from More it stays, Escape leaves it, and Close puts it back", async () => {
    // Opened again, the window shows a chat that has just ended when it hears of it in time; More is at home.
    const back = menu.getByRole("button", { name: "Back", exact: true });
    if (await back.count()) await back.click();
    await menu.getByRole("button", { name: "More", exact: true }).click();
    await menu.getByRole("menuitem", { name: "Keep this window open" }).click();
    const close = menu.getByRole("button", { name: "Close", exact: true });
    await close.waitFor();
    await shot("menubar-kept");
    await menu.keyboard.press("Escape");
    assert.equal(sent.filter((m) => m.type === "menubar.close").length, 0);
    // A press on the head is a drag for the desktop to follow.
    await menu.locator(".mb-line").first().hover();
    await menu.mouse.down(); await menu.mouse.move(150, 60); await menu.mouse.up();
    assert.deepEqual(sent.filter((m) => m.type === "menubar.drag" || m.op === "startDrag").map((m) => m.type), ["menubar.drag", "window"]);
    await close.click();
    await until(() => !shown && !kept, "Close puts it back");
    shown = true; await push();
    await until(async () => (await close.count()) === 0, "it hangs on the icon again");
  });

  await check("size: the window asks to be as tall as each view", async () => {
    assert.ok(new Set(sizes.map(Math.round)).size > 3, `sizes: ${sizes}`);
    assert.ok(sizes.every((s) => s > 100 && Number.isFinite(s)));
    assert.ok(sent.some((m) => m.type === "menubar.size"));
  });

  await check("lock: the window shows counts only and nothing that was asked", async () => {
    locked = true;
    await push();
    await menu.getByText("Mini is locked").waitFor();
    assert.equal(await menu.locator("textarea").count(), 0);
    // biome-ignore lint/performance/useDomNodeTextContent: asserts on the text a person can see, not hidden nodes
    assert.doesNotMatch(await menu.evaluate(() => document.body.innerText), /Hello there|printer|habit/i);
    await shot("menubar-locked");
  });
} finally {
  model.server.close();
  await t.close();
}
done(errors);
