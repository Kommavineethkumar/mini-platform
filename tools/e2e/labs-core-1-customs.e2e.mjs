// Labs, core-1: Customs, against the real host, the built shell and the real Agent, with a stub model.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";
import { check, done, openLabsTab, snap, startRealHost } from "./lib.mjs";

const arg = (key, fallback) => { const i = process.argv.indexOf(key); return i < 0 ? fallback : process.argv[i + 1]; };
const packages = resolve(arg("--packages-dir", "packages/.local"));
const AGENT = "dev.mini.agent";

/** The stub model: an OpenAI-compatible server that keeps every request body and plans from the last user message. */
const asText = (c) => (typeof c === "string" ? c : Array.isArray(c) ? c.map((p) => p?.text ?? "").join("") : "");
const requests = [];
let hold = false;
const held = [];
const stub = createServer(async (req, res) => {
  if (req.method === "GET" && req.url?.endsWith("/models")) {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ data: [{ id: "mock-customs-1", object: "model" }] }));
    return;
  }
  let raw = "";
  for await (const c of req) raw += c;
  const body = JSON.parse(raw || "{}");
  const msgs = body.messages ?? [];
  const lastUser = msgs.map((m) => m.role).lastIndexOf("user");
  // The Agent may put what it recalled in front of the person's words; the plan follows the person's.
  const user = asText(msgs[lastUser]?.content).replace(/^(?:\s*<memory\b[\s\S]*?<\/memory>)+\s*/, "");
  const names = (body.tools ?? []).map((t) => t.function?.name).filter(Boolean);
  const toolResults = msgs.slice(lastUser + 1).filter((m) => m.role === "tool").map((m) => asText(m.content));
  requests.push({ raw, user, toolResults, tools: names });
  const pick = (verb) => names.find((n) => new RegExp(`^agent_+memory_+${verb}_+v1$`).test(n));
  let plan = { text: "ok" };
  const rem = /^remember: (.+)$/s.exec(user);
  const rec = /^recall: (.+)$/s.exec(user);
  const read = /^read: (.+)$/s.exec(user);
  // A held request: the run stays mid-flight so the page can be reloaded under it.
  if (hold) { held.push(res); return; }
  if (toolResults.length) plan = { text: `Done: ${toolResults.length} result(s).` };
  else if (rem && pick("remember")) plan = { tool: [pick("remember"), { text: rem[1].trim(), type: "fact" }] };
  else if (rec && pick("recall")) plan = { tool: [pick("recall"), { query: rec[1].trim() }] };
  else if (read && pick("files")) plan = { tool: [pick("files"), { op: "read", path: read[1].trim() }] };
  const id = `chatcmpl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  const send = (o) => res.write(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", model: body.model, ...o })}\n\n`);
  send({ choices: [{ index: 0, delta: { role: "assistant" } }] });
  if (plan.text) send({ choices: [{ index: 0, delta: { content: plan.text } }] });
  if (plan.tool) send({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: `call_${id}`, type: "function", function: { name: plan.tool[0], arguments: JSON.stringify(plan.tool[1]) } }] } }] });
  send({ choices: [{ index: 0, delta: {}, finish_reason: plan.tool ? "tool_calls" : "stop" }] });
  send({ choices: [], usage: { prompt_tokens: 500, completion_tokens: 20 } });
  res.end("data: [DONE]\n\n");
});
await new Promise((ok) => stub.listen(0, "127.0.0.1", ok));

const host = await startRealHost(resolve(arg("--binary", "target/debug/mini")), packages);
const api = async (method, path, body) => {
  const r = await fetch(host.url + path, { method, headers: { authorization: `Bearer ${host.shellToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  assert(r.ok, `${method} ${path}: ${r.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
};
const install = async (id) => {
  const r = await api("POST", "/api/v1/apps/install", { source: { kind: "file", path: resolve(packages, `${id}.minipkg`) } });
  if (r.status === "review") await api("POST", "/api/v1/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.filter((c) => !c.autoGranted).map((c) => c.id) });
};
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (what, fn, ms = 20000) => {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await pause(200); }
};

const errors = [];
let browser;
let approving = true;
let approver;
try {
  await install(AGENT);
  await api("POST", "/api/v1/models/providers", { id: "mock", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${stub.address().port}/v1`, models: ["mock-customs-1"], default: true });
  // Saving a note changes something on this device, so the host holds each call until the person allows it: allow the Agent's own memory actions.
  approver = (async () => {
    while (approving) {
      try {
        for (const r of (await api("GET", "/api/v1/requests?status=pending")) ?? []) {
          if (r.appId !== AGENT) continue;
          const mine = (r.kind === "action" && String(r.action).startsWith("agent.memory.")) || (r.kind === "capability" && r.capability === "storage.person");
          if (mine) await api("POST", `/api/v1/requests/${r.id}/decide`, { decision: "allow_once" });
        }
      } catch { /* the host may be between requests or closing */ }
      await pause(150);
    }
  })();

  browser = await chromium.launch({ executablePath: process.env.CHROME || chromePath(), args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const settle = (ms = 500) => page.waitForTimeout(ms);
  const boot = async () => {
    await page.waitForSelector("aside.sidebar");
    await settle(800);
    const skip = page.getByRole("button", { name: "Skip for now" });
    if (await skip.count()) { await skip.click(); await settle(); }
  };
  const openApp = async (name) => { await page.locator(`button.app-btn[aria-label="${name}"]:visible`).first().click(); await settle(1500); };
  const openLabs = async () => {
    await openLabsTab(page);
    await page.waitForSelector('[data-setting="lab-customs"] [role=switch]:not([disabled])');
  };
  const labSwitch = (id) => page.locator(`[data-setting="lab-${id}"] [role=switch]`);
  const setLab = async (id, on) => {
    await openLabs();
    if ((await labSwitch(id).getAttribute("aria-checked")) !== String(on)) await labSwitch(id).click();
    await page.waitForSelector(`[data-setting="lab-${id}"] [role=switch][aria-checked="${on}"]:not([disabled])`);
    await settle(300);
  };
  const sidebarLayout = async (name) => {
    await page.getByRole("button", { name: /Sidebar menu: layout/ }).click();
    await page.locator("button.mi", { hasText: /^Layout: / }).click();
    await page.locator("button.mi", { hasText: name }).first().click();
    await settle(900);
  };

  // ---- Rooms, as a person makes them: the panes on screen saved as a room, named, left, entered.
  const rename = page.locator('input[aria-label^="Rename"]');
  const roomIds = async () => page.evaluate(() => {
    const out = {};
    for (const k of Object.keys(localStorage)) {
      if (!k.startsWith("mini.rooms.v1")) continue;
      try { for (const r of JSON.parse(localStorage.getItem(k) ?? "{}").rooms ?? []) out[r.name] = r.id; } catch { /* not a rooms record */ }
    }
    return out;
  });
  const makeRoom = async (name) => {
    await page.getByRole("button", { name: "Save as room" }).click();
    await rename.fill(name); await rename.press("Enter");
    await settle(800);
  };
  const leaveRoom = async () => { await page.getByRole("button", { name: /^Leave .*, keep the panes on screen/ }).click(); await settle(800); };
  const hereIs = async () => (await page.locator(".rm-here .rm-name").first().getAttribute("aria-label").catch(() => null))?.replace(/, rename$/, "") ?? null;
  const enterRoom = async (name) => { if ((await hereIs()) === name) return; await page.locator(`.rm-row[aria-label^="${name},"]`).first().click(); await settle(1200); };

  // ---- The Agent's composer and what the stub was shown.
  const agentFrame = async () => {
    for (let i = 0; i < 50; i++) {
      // Each Room keeps its own Agent pane; the one on screen is the one meant.
      for (const f of page.frames()) if (f !== page.mainFrame() && await f.locator("#ag-input").count().catch(() => 0) && await (await f.frameElement()).isVisible().catch(() => false)) return f;
      // A Room whose pane last showed a run page (opened from the chat) shows that page again on return: open the Agent's chat.
      if (i === 10) await openApp("Agent").catch(() => undefined);
      await pause(200);
    }
    throw new Error("no Agent frame with a composer");
  };
  /** Say one thing to the Agent and wait for its run to end; returns the stub requests the run made. */
  const say = async (text, { fresh = true, calls = 2 } = {}) => {
    const f = await agentFrame();
    if (fresh) { await page.getByRole("button", { name: "New chat" }).first().click(); await settle(500); }
    const from = requests.length;
    await f.locator("#ag-input").fill(text);
    await f.locator("#ag-input").press("Enter");
    await waitFor(`the stub to be asked ${calls} time(s) about "${text.slice(0, 30)}"`, () => requests.length >= from + calls);
    await waitFor("the run to end", async () => (await f.locator('button.send[aria-label="Send"]').count()) > 0, 40000);
    return requests.slice(from);
  };
  const appToken = async () => (await api("POST", `/api/v1/apps/${AGENT}/token`, {})).token;
  /** Every stored note, as the Agent keeps them (the tag a note carries is not in any action output, only in storage). */
  const stored = async () => {
    const r = await fetch(`${host.url}/api/v1/cap/storage.kv/getPrefix`, { method: "POST", headers: { authorization: `Bearer ${await appToken()}`, "content-type": "application/json" }, body: JSON.stringify({ prefix: "mem2." }) });
    assert(r.ok, `reading stored notes: ${r.status}`);
    return ((await r.json()).entries ?? []).flatMap((e) => (Array.isArray(e.value?.items) ? e.value.items : []));
  };

  await page.goto(host.url);
  await boot();
  await setLab("customs", true);
  await openApp("Agent");
  await sidebarLayout(/^Rooms/);
  await makeRoom("Alpha room");
  await leaveRoom();
  await makeRoom("Beta room");
  const ids = await roomIds();
  const NOTE = "the harbour berth is Pier 7 quokka";
  const taggedNotes = async () => (await stored()).filter((n) => n.text === NOTE);

  await check("Customs on: a note the Agent saves in Alpha room is tagged with that room", async () => {
    await enterRoom("Alpha room");
    assert.equal(await hereIs(), "Alpha room");
    const reqs = await say(`remember: ${NOTE}`);
    assert.ok(reqs.some((r) => r.toolResults.some((t) => /status"?:\s*"?saved/.test(t))), `the Agent saved the note (it was told: ${reqs.flatMap((r) => r.toolResults).join(" | ").slice(0, 200)})`);
    const notes = await taggedNotes();
    assert.equal(notes.length, 1);
    assert.equal(notes[0].room, ids["Alpha room"]);
    assert.equal(notes[0].roomName, "Alpha room");
  });

  await check("Customs on: a run in Beta room stops at the border and the model never sees Alpha's note", async () => {
    await enterRoom("Beta room");
    const reqs = await say("recall: harbour berth", { calls: 1 });
    assert.ok(reqs.every((r) => !r.raw.includes("Pier 7 quokka")), "the note did not reach the model");
    const text = ((await (await agentFrame()).locator("#app").textContent()) ?? "").replace(/\s+/g, " ");
    assert.match(text, /Kept in Alpha room\. The agent did not see it\./);
    assert.match(text, /Bring it into this room/);
    assert.match(text, /Ask in Alpha room instead/);
  });

  // Round twenty-nine: the run page's "It carries" panel counts what the run in a Room read and what stayed at the border.
  const carriesFrame = async () => {
    for (let i = 0; i < 50; i++) {
      for (const f of page.frames()) if (f !== page.mainFrame() && await f.locator('section[aria-label="It carries"]').count().catch(() => 0)) return f;
      await pause(200);
    }
    return null;
  };
  await check("Customs on: the Beta run's page says it read only Beta room and what stayed in Alpha room, as counts", async () => {
    // See steps, the run's own page, is a row of the header's More menu (in the full view, behind its own "More…" row).
    const agent = await agentFrame();
    await agent.getByRole("button", { name: "More", exact: true }).first().click();
    const inspector = agent.getByRole("menuitem", { name: "See steps", exact: true });
    if (!(await inspector.count())) await agent.getByRole("menuitem", { name: "More…", exact: true }).click();
    await inspector.click();
    const f = await carriesFrame();
    assert.ok(f, "the run page shows It carries");
    const text = ((await f.locator('section[aria-label="It carries"]').textContent()) ?? "").replace(/\s+/g, " ");
    assert.match(text, /This run read only what is kept in Beta room and what belongs to no room\./);
    assert.match(text, /Stayed in Alpha room: .+\. The agent did not see/);
    assert.doesNotMatch(text, /Pier 7 quokka/, "counts only, never the note itself");
    await snap(page, "customs-it-carries");
  });

  await check("Customs: switched off while the run page is open, It carries leaves it; on again, it comes back", async () => {
    await setLab("customs", false);
    await waitFor("It carries to leave the run page", async () => {
      for (const f of page.frames()) if (f !== page.mainFrame() && await f.locator('section[aria-label="It carries"]').count().catch(() => 0)) return false;
      return true;
    });
    await setLab("customs", true);
    assert.ok(await carriesFrame(), "It carries is back with the lab on");
  });

  await check("Customs on: the same question in Alpha room reads the note", async () => {
    await enterRoom("Alpha room");
    const reqs = await say("recall: harbour berth");
    assert.ok(reqs.some((r) => r.toolResults.some((t) => t.includes("Pier 7 quokka"))), "the recall result carried the note");
  });

  await check("Customs on: reading Alpha's note by its id from Beta room does not hand it to the model", async () => {
    const [note] = await taggedNotes();
    await enterRoom("Beta room");
    const reqs = await say(`read: ${note.id}`, { calls: 1 });
    assert.ok(reqs.some((r) => r.tools.some((n) => /files/.test(n))), "the read tool was on offer");
    assert.ok(reqs.every((r) => !r.raw.includes("Pier 7 quokka")), "the note did not reach the model");
  });

  await check("Customs on: after a reload the window is still in Beta room and a new run still stops at the border", async () => {
    await enterRoom("Beta room");
    await page.reload();
    await boot();
    await openApp("Agent");
    assert.equal(await hereIs(), "Beta room");
    const reqs = await say("recall: harbour berth", { calls: 1 });
    assert.ok(reqs.every((r) => !r.raw.includes("Pier 7 quokka")), "the note did not reach the model");
    const text = ((await (await agentFrame()).locator("#app").textContent()) ?? "").replace(/\s+/g, " ");
    assert.match(text, /Kept in Alpha room\. The agent did not see it\./);
  });

  const ASKED = "recall: harbour berth tonight";
  await check("Customs on: a run interrupted by a reload and resumed in Beta room still stops at the border", async () => {
    await enterRoom("Beta room");
    const f = await agentFrame();
    await page.getByRole("button", { name: "New chat" }).first().click();
    await settle(500);
    hold = true;
    const from = requests.length;
    await f.locator("#ag-input").fill(ASKED);
    await f.locator("#ag-input").press("Enter");
    await waitFor("the stub to hold the run's first request", () => held.length > 0);
    // The reload leaves the run without its page; whatever the old page was waiting for is dropped.
    hold = false;
    const before = requests.length;
    await page.reload();
    for (const res of held.splice(0)) res.destroy();
    await boot();
    await openApp("Agent");
    assert.equal(await hereIs(), "Beta room", "the window is still in Beta room after the reload");
    const g = await agentFrame();
    // Mini either picks the run up by itself or offers "Resume"; both must end at the border.
    const resume = g.getByRole("button", { name: "Resume", exact: true });
    let pressed = false;
    await waitFor("the run to be picked up again and end", async () => {
      if (!pressed && await resume.count()) { await resume.first().click(); pressed = true; return false; }
      return requests.length > before && (await g.locator('button.send[aria-label="Send"]').count()) > 0;
    }, 90000);
    console.log(`       (the run ${pressed ? "was resumed by the Resume press" : "resumed by itself after the reload"})`);
    assert.ok(requests.slice(from).every((r) => !r.raw.includes("Pier 7 quokka")), "the note did not reach the model");
    const text = ((await g.locator("#app").textContent()) ?? "").replace(/\s+/g, " ");
    assert.match(text, /Kept at the border/);
    assert.match(text, /The agent did not see it\./);
  });

  let brought = "";
  await check("Customs on: Bring it into this room copies that one note into Beta room and leaves the original", async () => {
    // The stop the resumed run left on screen. (That run's own record now answers the question in Beta room, so a
    // new run here would not stop again: a Room is asked its own notes first.)
    assert.equal(await hereIs(), "Beta room");
    const f = await agentFrame();
    await f.getByRole("button", { name: "Bring it into this room" }).last().click();
    const note = f.getByRole("group", { name: "Note from Alpha room" });
    await note.waitFor();
    // The stop names one note of Alpha room's (here its record of the earlier question, not the berth itself).
    const shown = await note.locator("textarea").first().inputValue();
    const copies = async (room) => (await stored()).filter((n) => n.text === shown && n.roomName === room).length;
    const there = await copies("Alpha room");
    assert.ok(there > 0, `the note shown to the person is one kept in Alpha room: ${shown}`);
    assert.equal(await copies("Beta room"), 0, "nothing is copied until the press");
    await note.getByRole("button", { name: "Bring this into Beta room" }).click();
    await waitFor("the copy to land in Beta room", async () => (await copies("Beta room")) === 1);
    assert.equal(await copies("Alpha room"), there, "the original stays in Alpha room");
    brought = shown;
  });

  await check("Customs on: Ask in Alpha room instead moves the window there with the question unsent", async () => {
    // The same stop, still on screen.
    assert.equal(await hereIs(), "Beta room");
    const f = await agentFrame();
    const before = requests.length;
    await f.getByRole("button", { name: "Ask in Alpha room instead" }).last().click();
    const note = f.getByRole("group", { name: "Note for Alpha room" });
    await note.waitFor();
    assert.equal(await note.locator("textarea").first().inputValue(), ASKED, "only the person's question is in the note");
    await note.getByRole("button", { name: "Ask in Alpha room", exact: true }).click();
    const go = page.getByRole("button", { name: "Go to Alpha room and ask" });
    await go.waitFor();
    assert.equal(await hereIs(), "Beta room", "nothing moves before the person's press on Mini's card");
    await go.click();
    await waitFor("the window to be in Alpha room", async () => (await hereIs()) === "Alpha room");
    await waitFor("the question to wait in the composer", async () => (await (await agentFrame()).locator("#ag-input").inputValue()) === ASKED);
    await settle(800);
    assert.equal(requests.length, before, "the question is not sent by itself");
  });

  await check("Customs on: Beta room then answers from the copy it was given, and the berth note still stays behind", async () => {
    await enterRoom("Beta room");
    const reqs = await say("recall: harbour berth");
    assert.ok(brought && reqs.some((r) => r.toolResults.some((t) => t.includes(brought))), "Beta room reads its own copy");
    assert.ok(reqs.every((r) => !r.raw.includes("Pier 7 quokka")), "the note that was not brought did not reach the model");
  });

  // Round twenty-four: the hallway is walled too. A run outside every Room reads only what belongs to no Room.
  await check("Customs on: a run in the hallway does not hand the model a Room's note, by recall or by its id", async () => {
    // A screen that still shows a Room's panes is taken back into that Room about half a second after Leave, when it
    // settles (Rooms, E12). So the hallway is a screen no Room shows: two columns, asked for before that settle.
    await page.getByRole("button", { name: /^Leave .*, keep the panes on screen/ }).click();
    await page.keyboard.press(process.platform === "darwin" ? "Meta+2" : "Control+2");
    await settle(2500);
    assert.equal(await hereIs(), null, "outside every Room once the screen settles");
    const reqs = await say("recall: harbour berth", { calls: 1 });
    assert.ok(reqs.every((r) => !r.raw.includes("Pier 7 quokka")), "Alpha room's note did not reach the model from the hallway");
    const said = ((await (await agentFrame()).locator("#app").textContent()) ?? "").replace(/\s+/g, " ");
    assert.match(said, /Kept in (Alpha|Beta) room\. The agent did not see it\./);
    assert.match(said, /A run outside your rooms reads only what belongs to no room\./);
    assert.doesNotMatch(said, /Bring it into this room/, "the hallway has no room to bring a note into");
    const note = (await taggedNotes())[0];
    const byId = await say(`read: ${note.id}`, { calls: 1 });
    assert.ok(byId.every((r) => !r.raw.includes("Pier 7 quokka")), "nor when read by its id");
    await snap(page, "customs-hallway");
  });

  await check("Customs on: the hallway keeps and reads what belongs to no Room, over a reload", async () => {
    const kept = await say("remember: the ferry gate is Lantern 3 heron");
    assert.ok(kept.some((r) => r.toolResults.some((t) => /status"?:\s*"?saved/.test(t))), `the Agent saved the note (it was told: ${reqs.flatMap((r) => r.toolResults).join(" | ").slice(0, 200)})`);
    const mine = (await stored()).filter((n) => n.text === "the ferry gate is Lantern 3 heron");
    assert.ok(mine.length > 0 && mine.every((n) => n.room === undefined), `a hallway note carries no Room: ${JSON.stringify((await stored()).map((n) => [n.text, n.room]))} ${JSON.stringify(kept.map((r) => r.toolResults))}`);
    await page.reload();
    await boot();
    await openApp("Agent");
    assert.equal(await hereIs(), null, "still outside every Room");
    const reqs = await say("recall: ferry gate");
    assert.ok(reqs.some((r) => r.toolResults.some((t) => t.includes("Lantern 3 heron"))), "the hallway reads its own note");
    assert.ok(reqs.every((r) => !r.raw.includes("Pier 7 quokka")), "and still nothing of Alpha room's");
  });

  await check("Customs off: nothing is tagged, and a run in Beta room reads Alpha's note as before", async () => {
    await setLab("customs", false);
    await openApp("Agent");
    await enterRoom("Beta room");
    assert.equal(await hereIs(), "Beta room");
    const reqs = await say("remember: the dock crane is Gantry 9 pelican");
    assert.ok(reqs.some((r) => r.toolResults.some((t) => /status"?:\s*"?saved/.test(t))), `the Agent saved the note (it was told: ${reqs.flatMap((r) => r.toolResults).join(" | ").slice(0, 200)})`);
    const crane = (await stored()).filter((n) => n.text === "the dock crane is Gantry 9 pelican");
    assert.ok(crane.length > 0);
    assert.ok(crane.every((n) => n.room === undefined && n.roomName === undefined), "no Room tag while the lab is off");
    const rec = await say("recall: harbour berth");
    assert.ok(rec.some((r) => r.toolResults.some((t) => t.includes("Pier 7 quokka"))), "the note is readable from another room with the lab off");
    const text = ((await (await agentFrame()).locator("#app").textContent()) ?? "").replace(/\s+/g, " ");
    assert.doesNotMatch(text, /Kept at the border|Kept in Alpha room/);
  });

  await snap(page, "customs-rooms");
} catch (e) {
  errors.push(String(e?.stack ?? e).split("\n").slice(0, 4).join(" | "));
} finally {
  approving = false;
  await approver;
  await browser?.close().catch(() => undefined);
  await host.close();
  stub.close();
}
done(errors);
