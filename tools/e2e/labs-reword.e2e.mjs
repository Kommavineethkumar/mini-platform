// "Reword what you choose" (labs, Notes `labsReword`) against the real built package and host, with a stand-in for the person's
// model: the way in with the format bar and without, the change in its place, corrections one by one, the browser's own Undo,
// writing and scrolling meanwhile, Stop, what is sent, and how it looks. On the dev host the model call is answered here in the
// page; on the real one (--binary) by a small OpenAI-compatible server.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.notes", on = { labsReword: true }, both = { labsReword: true, labsFormat: true };
const t = await setup();
const api = async (method, path, body) => {
  const r = await fetch(`${t.host.url}/api/v1/${path}`, { method, headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: body && JSON.stringify(body) });
  const text = await r.text();
  assert.ok(r.ok, `${method} ${path}: ${r.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
};
const act = async (action, input) => { const b = await api("POST", "actions/invoke", { action, input }); assert.equal(b.status, "ok", JSON.stringify(b)); return b.output; };

const LONG = "I was wondering if it might perhaps be possible for you to have someone take a look at the boiler, because it has now been making a loud noise since 3 December and the kitchen is cold most mornings. The last repair by Mr Okafor cost £140, and I would really rather not pay for that a second time.";
const TYPOS = "The neighbours recieved the letter yesterday, but there reply have not come yet. We should of asked them sooner.";
const ERRANDS = "- [x] Send the photos to [the agency](https://agency.example/upload)\n- [ ] Ask about the [[Heating contract]] #home\n- [ ] Measure the window in the hall";
const NOTE = `# Letter about the boiler\n\n${LONG}\n\n## Neighbours\n\n${TYPOS}\n\n${ERRANDS}\n\nTo pack on Friday: the ladder, two lamps, the drill and a box of screws.\n\n| Item | Who |\n| --- | --- |\n| Old ladder that is quite heavy | Theo |\n\nيرجى إرسال شخص لفحص السخان في أقرب وقت ممكن لأن المطبخ بارد جدا\n\n${"Nothing much on this line.\n\n".repeat(20)}The end.\n`;
const lines = (...l) => `<new>\n${l.map((x, i) => `${i + 1}| ${x}`).join("\n")}\n</new>`;
const prompts = [];
const model = { hold: null };
function answer(p) {
  if (p.includes("landlord")) return lines("Please send someone to look at the boiler this week. It has been making a loud noise since 3 December, and the kitchen is cold most mornings. The last repair by Mr Okafor cost £140, and I do not expect to pay for it a second time.");
  if (p.includes("neighbours recieved")) return lines("The neighbours received the letter yesterday, but their reply has not come yet. We should have asked them sooner.");
  if (p.includes("clearly fewer") && p.includes("boiler")) return p.includes("clearly different") ? lines("The boiler has been loud since 3 December, and the kitchen is cold most mornings. Could someone look at it? I already paid £140 to Mr Okafor.") : lines("Could someone look at the boiler? It has been loud since December, and the kitchen is cold most mornings. The last repair cost £140, and I would rather not pay for that twice.");
  if (p.includes("the photos")) return lines("Send ⟦1|the agency⟧ the photos", "Read the ⟦2|Heating contract⟧ again ⟦3|#home⟧", "Measure the hall window");
  if (p.includes("the ladder, two lamps")) return "<new>\n- the ladder\n- two lamps\n- the drill\n- a box of screws\n</new>";
  if (p.includes("quite heavy")) return lines("Heavy old ladder");
  if (p.includes("السخان")) return lines("يرجى إرسال شخص لفحص السخان قريبا لأن المطبخ بارد");
  return "I cannot help with that.";
}
const replyTo = async (p) => { prompts.push(p); if (model.hold) await model.hold; return answer(p); };
let server;
if (t.host.install) {
  await t.host.install(APP);
  server = createServer(async (req, res) => {
    if (req.method === "GET") { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ data: [{ id: "stand-in" }] })); return; }
    let raw = ""; for await (const c of req) raw += c;
    const body = JSON.parse(raw), last = body.messages.at(-1).content, text = await replyTo(typeof last === "string" ? last : last.map((c) => c.text ?? "").join(""));
    if (res.destroyed) return;
    res.writeHead(200, { "content-type": "text/event-stream" });
    const out = (o) => res.write(`data: ${JSON.stringify({ id: "c1", object: "chat.completion.chunk", model: body.model, ...o })}\n\n`);
    for (let i = 0; i < text.length; i += 40) out({ choices: [{ index: 0, delta: { content: text.slice(i, i + 40) } }] });
    out({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
    res.end("data: [DONE]\n\n");
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
}
const provide = () => server && api("POST", "models/providers", { id: "mock", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${server.address().port}/v1`, models: ["stand-in"], default: true });
const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
const onPage = server ? undefined : (page) => page.route("**/api/v1/cap/model/complete", async (route) => {
  if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
  const text = await replyTo(JSON.parse(route.request().postData()).messages[0].content);
  await route.fulfill({ status: 200, headers: { ...cors, "content-type": "text/event-stream" }, body: `data: ${JSON.stringify({ type: "text", text })}\n\ndata: ${JSON.stringify({ type: "done", stopReason: "end_turn" })}\n\n` }).catch(() => undefined);
});

const text = (frame) => frame.locator("textarea.body");
const value = (frame) => text(frame).inputValue();
/** Choose words as the keys do, with the last step from the keyboard so that it counts as the person's. */
const choose = async (page, frame, words) => {
  await text(frame).evaluate((ta, w) => { const i = ta.value.indexOf(w); if (i < 0) throw new Error(`not there: ${w}`); ta.focus(); ta.setSelectionRange(i, i + w.length - 1); const m = ta.value.slice(0, i).split("\n").length; ta.scrollTop = 0; void m; }, words);
  await page.keyboard.press("Shift+ArrowRight");
  assert.equal(await text(frame).evaluate((ta) => ta.value.slice(ta.selectionStart, ta.selectionEnd)), words);
};
const pick = async (page, frame, words, way) => { await choose(page, frame, words); await frame.locator(".format-bar button:has-text('Reword')").click(); await frame.locator(".reword-pick").waitFor(); if (way) await frame.locator(`.reword-pick button:has-text("${way}")`).click(); };
const press = (frame, name) => frame.locator(".reword-card, .reword-beside").getByRole("button", { name, exact: true }).click();
const card = (frame) => frame.locator(".reword-card");
const within = async (frame, sel) => {
  const wide = await frame.evaluate((s) => { const c = document.querySelector(s), b = c.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, w: innerWidth, h: innerHeight, over: [...c.querySelectorAll("*")].filter((e) => !e.closest(".sr-only") && e.getBoundingClientRect().right > b.right + 1).map((e) => e.className || e.tagName) }; }, sel);
  assert.ok(wide.left >= 0 && wide.right <= wide.w && wide.top >= 0 && wide.bottom <= wide.h && !wide.over.length, `${sel} leaves its place: ${JSON.stringify(wide)}`);
};
const rest = async (page) => { await page.mouse.move(3, 3); await page.waitForTimeout(60); };

try {
  const { id } = await act("notes.create.v1", { text: NOTE });
  const open = (o = {}) => t.open(APP, { settings: on, params: { noteId: id }, w: 1100, h: 720, onPage, ...o });
  const ready = async (o) => { const v = await open(o); await v.frame.waitForSelector("textarea.body"); return v; };

  await check("off: choosing words shows nothing, and the key sends nothing", async () => {
    const { page, frame } = await ready({ settings: undefined });
    await choose(page, frame, LONG); await page.keyboard.press("ControlOrMeta+j"); await page.waitForTimeout(500);
    assert.equal(await frame.locator(".format-bar, .reword-beside").count(), 0);
    assert.equal(prompts.length, 0);
    await page.close();
  });
  if (server) await check("no model yet: it says what to do", async () => {
    const { page, frame } = await ready();
    await pick(page, frame, TYPOS, "Fix spelling");
    await frame.waitForSelector(".reword-said:has-text('No model is set up yet')");
    await rest(page); await snap(page, "no-model");
    await page.close();
  });
  await provide();

  const { page, frame } = await ready();
  await check("a bar of its own; the ways to pick; nothing sent yet", async () => {
    await choose(page, frame, LONG);
    await frame.locator(".format-bar").waitFor(); await snap(page, "bar-own");
    await pick(page, frame, LONG);
    await rest(page); await within(frame, ".reword-beside"); await snap(page, "pick-light");
    assert.equal(prompts.length, 0);
  });
  await check("waiting, then the change on the words it is about, what is gone named, one Undo", async () => {
    let go; model.hold = new Promise((ok) => { go = ok; });
    await press(frame, "Shorter");
    await frame.waitForSelector(".reword-wait:has-text('Making it shorter')"); await rest(page); await snap(page, "waiting");
    go(); model.hold = null;
    await card(frame).waitFor(); await rest(page); await within(frame, ".reword-card");
    assert.match(await frame.locator(".reword-facts").textContent(), /The name Mr Okafor is gone\./);
    assert.equal(await value(frame), NOTE);
    assert.equal(await frame.evaluate(() => document.activeElement.textContent), "Replace");
    await snap(page, "review-light");
    // The first line of the change stands where the first line of the words stands.
    const gap = await frame.evaluate(() => { const ta = document.querySelector("textarea.body"), a = document.querySelector(".reword-text").getBoundingClientRect(); return Math.abs(a.left - ta.getBoundingClientRect().left - Number.parseFloat(getComputedStyle(ta).paddingLeft)); });
    assert.ok(gap < 1.5, `the column moved by ${gap}`);
    assert.ok(!prompts.at(-1).includes("Neighbours") && !prompts.at(-1).includes("Letter about"), "more than the chosen words was sent");
    await press(frame, "Ask again");
    await frame.waitForSelector(".reword-card:has-text('I already paid')");
    await page.keyboard.press("Enter");
    assert.ok((await value(frame)).includes("I already paid £140 to Mr Okafor."));
    await page.keyboard.press("ControlOrMeta+z");
    assert.equal(await value(frame), NOTE);
  });
  await check("corrections one by one, by keyboard", async () => {
    await pick(page, frame, TYPOS, "Fix spelling");
    await card(frame).waitFor(); await rest(page); await snap(page, "fix-light");
    assert.equal(await frame.locator(".reword-fix").count(), 4);
    await frame.locator(".reword-fix").first().focus();
    await page.keyboard.press("ArrowRight"); await page.keyboard.press("Space");
    await snap(page, "fix-one-left");
    await press(frame, "Make 3 corrections");
    assert.ok((await value(frame)).includes("received the letter yesterday, but there reply has not come yet. We should have asked"));
    await page.keyboard.press("ControlOrMeta+z");
    assert.equal(await value(frame), NOTE);
  });
  await check("a list of to-dos: ticks and links stay; a version of its own goes under it", async () => {
    await pick(page, frame, ERRANDS, "Clearer");
    await card(frame).waitFor(); await rest(page); await snap(page, "todos-light");
    await press(frame, "Replace");
    assert.ok((await value(frame)).includes("- [x] Send [the agency](https://agency.example/upload) the photos\n- [ ] Read the [[Heating contract]] again #home\n- [ ] Measure the hall window"));
    await page.keyboard.press("ControlOrMeta+z");
    await pick(page, frame, "Measure the window in the hall", undefined); await page.keyboard.press("Escape");
    await pick(page, frame, LONG, "Shorter"); await card(frame).waitFor(); await press(frame, "Add below");
    assert.ok((await value(frame)).includes(`${LONG}\n\nCould someone look at the boiler?`));
    await page.keyboard.press("ControlOrMeta+z");
    assert.equal(await value(frame), NOTE);
  });
  await check("a list out of a line, a cell of a table, and right to left", async () => {
    await pick(page, frame, "the ladder, two lamps, the drill and a box of screws", "As a list");
    await card(frame).waitFor(); await rest(page); await snap(page, "as-list");
    await press(frame, "Replace");
    assert.ok((await value(frame)).includes("To pack on Friday:\n\n- the ladder\n- two lamps\n- the drill\n- a box of screws"), await value(frame));
    await page.keyboard.press("ControlOrMeta+z");
    await pick(page, frame, "Old ladder that is quite heavy", "Shorter");
    await card(frame).waitFor(); await rest(page); await snap(page, "table");
    assert.equal(await frame.getByRole("button", { name: "Add below" }).count(), 0);
    await press(frame, "Replace");
    assert.ok((await value(frame)).includes("| Heavy old ladder | Theo |"));
    await page.keyboard.press("ControlOrMeta+z");
    await pick(page, frame, NOTE.split("\n").find((l) => l.startsWith("يرجى")), "Shorter");
    await card(frame).waitFor(); await rest(page); await snap(page, "right-to-left");
    assert.equal(await frame.locator(".reword-text").evaluate((e) => getComputedStyle(e).direction), "rtl");
    await press(frame, "Leave as it was");
    assert.equal(await value(frame), NOTE);
  });
  await check("scrolled away: a way back; writing elsewhere goes on, and the words are still found", async () => {
    let go; model.hold = new Promise((ok) => { go = ok; });
    await pick(page, frame, LONG, "Shorter"); await frame.locator(".reword-wait").waitFor();
    await text(frame).evaluate((ta) => { ta.focus(); const i = ta.value.indexOf("# Letter") + 2; ta.setSelectionRange(i, i); });
    await page.keyboard.type("A long ");
    go(); model.hold = null;
    await card(frame).waitFor();
    assert.equal(await frame.evaluate(() => document.activeElement.className), "body", "the keyboard was taken from the text");
    await page.keyboard.type("and good ");
    await text(frame).evaluate((ta) => { ta.scrollTop = ta.scrollHeight; });
    await frame.locator(".reword-away button").waitFor(); await rest(page); await snap(page, "scrolled-away");
    await frame.locator(".reword-away button").click();
    await frame.waitForFunction(() => !document.querySelector(".reword-away"));
    await press(frame, "Replace");
    assert.ok((await value(frame)).startsWith("# A long and good Letter about the boiler\n\nCould someone look at the boiler?"));
  });
  await check("when the words change meanwhile, it goes; Stop works at once", async () => {
    let go; model.hold = new Promise((ok) => { go = ok; });
    await pick(page, frame, TYPOS, "Clearer"); await frame.locator(".reword-wait").waitFor();
    await text(frame).evaluate((ta) => { ta.focus(); const i = ta.value.indexOf("yesterday"); ta.setSelectionRange(i, i); });
    await page.keyboard.type("only ");
    assert.equal(await frame.locator(".reword-beside, .reword-card").count(), 0);
    await pick(page, frame, "We should of asked them sooner.", "Shorter"); await press(frame, "Stop");
    assert.equal(await frame.locator(".reword-beside, .reword-card").count(), 0);
    go(); model.hold = null;
  });
  await page.close();

  await act("notes.list.v1", {});
  const { id: fresh } = await act("notes.create.v1", { text: NOTE });
  await check("with the format bar on there is one bar, with Reword in it, or behind its More where there is no room; light, dark, wide and narrow", async () => {
    for (const [theme, w, h, settings] of [["light", 1100, 720, both], ["dark", 1100, 720, both], ["dark", 1100, 720, on], ["light", 420, 640, both], ["dark", 420, 640, on], ["light", 320, 560, both], ["dark", 280, 560, both]]) {
      const v = await ready({ theme, w, h, settings, params: { noteId: fresh } }), name = `${theme}-${w}${settings === both ? "-format" : ""}`;
      await choose(v.page, v.frame, LONG);
      await v.frame.locator(".format-bar").waitFor(); await v.page.waitForTimeout(150);
      assert.equal(await v.frame.locator(".format-bar").count(), 1);
      const has = await v.frame.locator(".format-bar button").evaluateAll((all) => all.map((b) => b.getAttribute("aria-label") ?? b.textContent));
      // Without the format bar's switch: Reword, beside what other features offer for the words, and no format buttons.
      if (settings !== both) assert.ok(has.includes("Reword") && !has.some((b) => ["Bold", "Italic", "Turn into"].includes(b)), `${name}: ${has.join(", ")}`);
      else assert.deepEqual(has, w > 300 ? ["Bold", "Italic", "Link", "Turn into", "Reword", "More"] : ["Bold", "Italic", "Link", "Turn into", "More"], name);
      await within(v.frame, ".format-bar"); await snap(v.page, `bar-${name}`);
      const way = v.frame.locator(".format-bar button:has-text('Reword')");
      if (!await way.count()) await v.frame.locator('.format-bar [aria-label="More"]').click();
      await v.frame.locator(".format-bar button:has-text('Reword'), [role='menuitem']:has-text('Reword')").click();
      await v.frame.locator(".reword-pick").waitFor(); await rest(v.page);
      assert.equal(await v.frame.locator(".format-bar").count(), 0, "two bars");
      await v.frame.fill("#reword-wish", "for my landlord, polite but firm");
      await within(v.frame, ".reword-beside"); await snap(v.page, `pick-${name}`);
      await v.page.keyboard.press("Enter");
      await card(v.frame).waitFor(); await rest(v.page); await v.page.waitForTimeout(250);
      await within(v.frame, ".reword-card"); await snap(v.page, `review-${name}`);
      await press(v.frame, "Leave as it was");
      // By the key, which is the same wherever the button is.
      await choose(v.page, v.frame, TYPOS); await v.page.keyboard.press("ControlOrMeta+j"); await v.frame.locator('.reword-pick button:has-text("Fix spelling")').click(); await card(v.frame).waitFor(); await rest(v.page); await v.page.waitForTimeout(250);
      await within(v.frame, ".reword-card"); await snap(v.page, `fix-${name}`);
      await v.page.close();
    }
  });
} finally {
  server?.closeAllConnections?.(); server?.close();
  await t.close();
}
done(t.errors.filter((e) => !/status of (?:403|404|502)|net::ERR_FAILED/.test(e)));
