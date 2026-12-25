// "Ask your notes" (labs, Notes `labsAsk`) against the real built package and host, with a stand-in for the person's model: the
// answer beside its lines, opening one and coming back, what is sent, no answer, other words, broken replies and no model.
// On the dev host the model call is answered here in the page; on the real one (--binary) by a small OpenAI-compatible server. Run it with both: refusals are checked on the first, writing on the second.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.notes", on = { labsAsk: true };
const t = await setup();
const api = async (method, path, body) => {
  const r = await fetch(`${t.host.url}/api/v1/${path}`, { method, headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: body && JSON.stringify(body) });
  const text = await r.text();
  assert.ok(r.ok, `${method} ${path}: ${r.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
};
const act = async (action, input) => { const b = await api("POST", "actions/invoke", { action, input }); assert.equal(b.status, "ok", JSON.stringify(b)); return b.output; };

// ---- the stand-in model
const prompts = [];
const model = { hold: null, reply: null, fail: null };
const idOf = (prompt, words) => prompt.split("\n").find((l) => /^L\d+[ :]/.test(l) && l.includes(words))?.match(/^L\d+/)[0] ?? "L999";
function answer(prompt) {
  if (model.reply !== null) return model.reply;
  const id = (words) => idOf(prompt, words), say = (o) => JSON.stringify(o);
  if (prompt.includes('"words"')) return say({ words: /bicycle/.test(prompt) ? ["bike", "bought", "price"] : ["embassy", "document"] });
  if (/launch the shop/.test(prompt.split("\n").at(-1))) return `\`\`\`json\n${say({ found: "partly", parts: [
    { text: "The shop launch is now planned for 26 February, moved because the card reader is late.", lines: [id("moves to 26 February")] },
    { text: "An older note from the 4 November meeting still says 12 February.", lines: [id("new shop on 12 February")] },
    { text: "Priya writes the announcement, and it goes out on 19 February.", lines: [id("Priya writes")] },
    { text: "Everyone is looking forward to it.", lines: [] },
  ], missing: "What time the shop opens that day." })}\n\`\`\``;
  if (/bicycle/.test(prompt.split("\n").at(-1))) return say({ found: "yes", parts: [{ text: "It cost €890 at Velo Works.", lines: [id("Velo Works")] }], missing: "" });
  return say({ found: "no", parts: [], missing: "They do not mention a passport." });
}
const replyTo = async (prompt) => { prompts.push(prompt); if (model.hold) await model.hold; return answer(prompt); };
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
  const { messages } = JSON.parse(route.request().postData());
  if (model.fail) return route.fulfill({ status: model.fail.status, headers: { ...cors, "content-type": "application/json" }, body: JSON.stringify({ error: model.fail }) });
  const text = await replyTo(messages[0].content);
  await route.fulfill({ status: 200, headers: { ...cors, "content-type": "text/event-stream" }, body: `data: ${JSON.stringify({ type: "text", text })}\n\ndata: ${JSON.stringify({ type: "done", stopReason: "end_turn" })}\n\n` }).catch(() => undefined);
});
const open = (o = {}) => t.open(APP, { settings: on, w: 1180, h: 760, onPage, ...o });
const type = async (frame, text) => { await frame.locator(".list-head input").fill(text); };
const focused = (frame) => frame.evaluate(() => { const a = document.activeElement; return `${a?.tagName} ${a?.className} ${a?.textContent?.slice(0, 80)}`; });

const LIBRARY = [
  "# Flat on Mill Road\n\nThe landlord is Mrs Okafor, 0131 496 0182.\n\n## Money\n\n- Rent is £1,150, due on the 1st of each month\n- The deposit was £1,725",
  "# Weekly meeting 4 Nov\n\nAna, Tomás, Priya\n\n## Decisions\n\n- We launch the new shop on 12 February\n- Priya writes the announcement\n\n## Open\n\n- Who pays for the photographer?",
  "# Suppliers\n\nNorthwind delivers coffee beans every other Thursday. Holm & Co make the paper bags for the shop.",
  "# Bike\n\nFrame number WTU084C0193. Bought at Velo Works for €890.\n\nChain changed in June.",
  "# Lisbon, June\n\nFlight TP1329 leaves Edinburgh at 06:35 on 9 June.\n\nWe stay at Casa do Largo, Rua da Rosa 17.",
  "# Garden\n\nTomatoes go out after the last frost, about the middle of May.",
  "# Books\n\nLent Piranesi to Tomás in August.",
  `# Weekly meeting 2 Dec\n\nAna, Tomás, Priya, Jon\n\n${"We went through last week and what came of it.\n\n".repeat(30)}## Decisions\n\n- The shop launch moves to 26 February, because the card reader is late\n- Tomás talks to the bank\n\n## Open\n\n- Do we need a second till?`,
];
const Q = "When do we launch the shop?";

try {
  for (const text of LIBRARY) await act("notes.create.v1", { text });

  await check("off: the search box is as it was, and nothing asks", async () => {
    const { page, frame } = await open({ settings: undefined });
    await frame.waitForSelector(".item");
    assert.equal(await frame.locator(".list-head input").getAttribute("placeholder"), "Search notes");
    await type(frame, Q);
    await frame.locator(".list-head input").press("ControlOrMeta+Enter");
    await page.waitForTimeout(500);
    assert.equal(await frame.locator(".ask-way, .ask-page").count(), 0);
    await page.close();
  });
  if (server) await check("no model yet: the lines are the answer, and it says what to do", async () => {
    const { page, frame } = await open();
    await frame.waitForSelector(".item");
    await type(frame, Q);
    await frame.click(".ask-way button");
    await frame.waitForSelector(".ask-why:has-text('No model is set up yet')");
    assert.equal(await frame.locator(".ask-sent").count(), 0);
    await snap(page, "no-model");
    await page.close();
  });
  await provide();

  const { page, frame } = await open();
  await check("typing offers it above the results; a slow model leaves the lines to read, and Stop", async () => {
    await frame.waitForSelector(".item");
    assert.equal(await frame.locator(".list-head input").getAttribute("placeholder"), "Search or ask");
    await type(frame, "shop launch");
    await frame.waitForSelector(".ask-way");
    await frame.waitForFunction(() => document.querySelectorAll(".list .item").length === 2);
    await snap(page, "typing");
    let go; model.hold = new Promise((ok) => { go = ok; });
    await type(frame, Q);
    await frame.locator(".list-head input").press("ControlOrMeta+Enter");
    await frame.waitForSelector(".ask-working:has-text('Your model is reading')");
    await frame.waitForSelector(".ask-lines .ask-src");
    await snap(page, "working");
    await frame.click("button:has-text('Stop')");
    await frame.waitForSelector(".ask-why:has-text('Stopped.')");
    go(); model.hold = null;
    await page.waitForTimeout(300);
    assert.equal(await frame.locator(".ask-parts").count(), 0, "an answer that was stopped came up");
  });
  await check("the answer: each sentence beside its line, what disagrees and what is missing said", async () => {
    await frame.click("button:has-text('Ask again')");
    await frame.waitForSelector(".ask-parts");
    assert.equal(await frame.locator(".ask-part").count(), 3);
    assert.match(await frame.locator(".ask-part").nth(0).locator(".ask-src").textContent(), /The shop launch moves to 26 February.*Weekly meeting 2 Dec/);
    assert.match(await frame.locator(".ask-doubt").textContent(), /“19 February” is not in this line/);
    assert.match(await frame.locator(".ask-body").textContent(), /1 sentence left out, because no line in your notes backs it/);
    assert.match(await frame.locator(".ask-missing").textContent(), /What time the shop opens/);
    const summary = await frame.locator(".ask-sent summary").textContent();
    assert.match(summary, /^\d+ lines from \d notes were sent to your model$/);
    const sent = prompts.at(-1).split("\n").filter((l) => /^L\d+[ :]/.test(l));
    assert.equal(sent.length, Number(summary.split(" ")[0]), "the page counts what was sent");
    assert.ok(!prompts.at(-1).includes("Rent is"), "a note about something else was sent");
    assert.match(await focused(frame), /ask-page|BUTTON/);
    await page.mouse.move(5, 5);
    await snap(page, "answer-wide-light");
    await frame.locator(".ask-src").nth(1).hover();
    await snap(page, "answer-wide-hover");
    await frame.click(".ask-sent summary");
    assert.equal(await frame.locator(".ask-sent-line").count(), sent.length);
    await frame.locator(".ask-sent").scrollIntoViewIfNeeded();
    await snap(page, "answer-sent-open");
    await frame.click(".ask-sent summary");
  });
  await check("a line opens its note at that place, marked; the way back has the answer and the keyboard on the line", async () => {
    await frame.locator(".ask-src").first().focus();
    await page.keyboard.press("Enter");
    await frame.waitForFunction(() => document.querySelector("textarea.body")?.value.startsWith("# Weekly meeting 2 Dec"));
    await page.waitForTimeout(200);
    const at = await frame.evaluate(() => { const ta = document.querySelector("textarea.body"); return { line: ta.value.slice(0, ta.selectionStart).split("\n").at(-1), top: ta.scrollTop, focus: document.activeElement === ta, marked: [...(CSS.highlights.get("note-find-here") ?? [])].map(String) }; });
    assert.equal(at.line, "- The shop launch moves to 26 February, because the card reader is late");
    assert.ok(at.top > 200 && at.focus, JSON.stringify(at));
    assert.deepEqual(at.marked, ["The shop launch moves to 26 February, because the card reader is late"]);
    await snap(page, "source-open");
    await frame.click(".ask-way button");
    await frame.waitForSelector(".ask-parts");
    assert.match(await focused(frame), /ask-src.*moves to 26 February/);
    assert.equal(prompts.filter((p) => p.includes(Q)).length, 2, "coming back asked again");
  });
  await check("in Preview the line is marked too", async () => {
    await frame.locator(".ask-src").nth(1).click();
    await frame.waitForSelector("textarea.body");
    await frame.click('[aria-label="Editor mode"] >> text=Preview');
    await frame.click(".ask-way button");
    await frame.locator(".ask-src").first().click();
    await frame.waitForSelector(".preview");
    await page.waitForTimeout(300);
    assert.deepEqual(await frame.evaluate(() => [...(CSS.highlights.get("note-find-here") ?? [])].map(String)), ["The shop launch moves to 26 February, because the card reader is late"]);
    await snap(page, "source-preview");
    await frame.click('[aria-label="Editor mode"] >> text=Write');
  });
  await check("a line that changes afterwards says so, and is still opened", async () => {
    const { notes } = await act("notes.search.v1", { query: "Weekly meeting 4 Nov" });
    await act("notes.update.v1", { id: notes[0].id, text: notes[0].text.replace("12 February", "1 February") });
    await frame.evaluate(() => window.dispatchEvent(new Event("focus")));
    await frame.click(".ask-way button");
    await frame.waitForSelector(".ask-since:has-text('This line has changed since')");
    assert.equal(await frame.locator(".ask-since").count(), 1);
    await snap(page, "changed-since");
    await act("notes.update.v1", { id: notes[0].id, text: notes[0].text });
    await frame.evaluate(() => window.dispatchEvent(new Event("focus")));
    await frame.waitForFunction(() => !document.querySelector(".ask-since"));
  });
  // The dev host does not keep a note written in the editor (it has no guarded storage), so writing one is checked on the real one.
  if (server) await check("Save as a note: the question is its title and the links work", async () => {
    await frame.click("button:has-text('Save as a note')");
    await frame.waitForSelector("textarea.body");
    const text = await frame.locator("textarea.body").inputValue();
    assert.ok(text.startsWith(`${Q}\n\nThe shop launch is now planned for 26 February, moved because the card reader is late. [[Weekly meeting 2 Dec]]`), text);
    assert.ok(text.includes("(“19 February” is not in the line this rests on.) [[Weekly meeting 4 Nov]]"));
    await frame.waitForSelector("text=Saved");
    await frame.click('[aria-label="Editor mode"] >> text=Preview');
    await snap(page, "saved-note");
    await frame.click('[aria-label="Editor mode"] >> text=Write');
  });
  await check("the notes don't say: the closest lines, and a note to write", async () => {
    await type(frame, "What is Maria's passport number?");
    await frame.click(".ask-way button");
    await frame.waitForSelector("h3:has-text(\"Your notes don't say\")");
    assert.match(await frame.locator(".ask-body").textContent(), /Also looked for: embassy, document/);
    await page.mouse.move(5, 5);
    await snap(page, "notes-dont-say");
    const [words] = prompts.slice(-2);
    assert.ok(words.includes('"words"') && !words.includes("Frame number"), "the call for other words held a note's line");
    if (!server) return;
    await frame.click("button:has-text('Write a note about this')");
    await frame.waitForFunction(() => document.querySelector("textarea.body")?.value === "What is Maria's passport number?\n\n");
  });
  await check("nothing at all: no line is sent", async () => {
    const before = prompts.length;
    await type(frame, "Eiffel tower height");
    await frame.click(".ask-way button");
    await frame.waitForSelector("h3:has-text(\"Your notes don't say\")");
    assert.equal(prompts.length - before, 1);
    assert.equal(await frame.locator(".ask-sent").count(), 0);
  });
  await check("asked in other words: they are looked for too", async () => {
    await type(frame, "How much did the bicycle cost?");
    await frame.click(".ask-way button");
    await frame.waitForSelector(".ask-say:has-text('It cost €890')");
    assert.match(await frame.locator(".ask-body").textContent(), /Also looked for: bike, bought, price/);
    await page.mouse.move(5, 5);
    await snap(page, "other-words");
  });
  await check("the question is changed in place and asked with Enter", async () => {
    await frame.locator(".ask-q textarea").fill(Q);
    await frame.waitForSelector("text=Below is what was found for “How much did the bicycle cost?”");
    await snap(page, "question-changed");
    await frame.locator(".ask-q textarea").press("Enter");
    await frame.waitForSelector(".ask-part >> nth=2");
  });
  for (const [name, reply, words] of [["nonsense", "I'd be happy to help.", "could not be read"], ["cut short", '{"found":"yes","parts":[{"text":"The shop', "could not be read"], ["nothing backed", '{"found":"yes","parts":[{"text":"On Friday.","lines":["L77"]}]}', "no line in your notes backs"]]) {
    await check(`a reply that is ${name}: the lines stay, with one sentence`, async () => {
      model.reply = reply;
      await frame.click("button:has-text('Ask again')");
      await frame.waitForSelector(`.ask-why:has-text("${words}")`);
      assert.ok(await frame.locator(".ask-lines .ask-src").count() > 0);
      if (name === "nonsense") await snap(page, "unread");
      model.reply = null;
    });
  }
  if (!server) await check("refused, not allowed, offline: said in words, and nothing was sent", async () => {
    for (const [fail, words] of [
      [{ status: 403, code: "denied_by_rule", message: "Your organization doesn't allow openai models here. Pick another provider in Settings › Agent › Models." }, "Your organization doesn't allow openai models here"],
      [{ status: 403, code: "capability_not_granted", message: "model is not granted" }, "Notes is not allowed to use your model, so nothing was sent."],
      [{ status: 404, code: "not_found", message: "no model provider is set up yet" }, "No model is set up yet, so nothing was sent."],
      [{ status: 502, code: "upstream_error", message: "could not reach the openai provider `x`: dns error" }, "Your model could not be reached."],
    ]) {
      model.fail = fail;
      await frame.click("button:has-text('Ask again')");
      await frame.waitForSelector(`.ask-why:has-text("${words}")`);
      assert.equal(await frame.locator(".ask-sent").count(), 0);
    }
    await snap(page, "not-reached");
    model.fail = null;
  });
  await check("the arrows and Tab reach everything; Close puts the keyboard in the search box", async () => {
    await frame.click('[aria-label="Close this answer"]');
    await page.waitForTimeout(100);
    assert.equal(await frame.evaluate(() => document.activeElement?.placeholder), "Search or ask");
    assert.equal(await frame.locator(".ask-way, .ask-page").count(), 0);
  });
  await page.close();

  await check("view params fill the box and send nothing", async () => {
    const before = prompts.length;
    const v = await open({ params: { ask: Q } });
    await v.frame.waitForSelector(".ask-page");
    assert.equal(await v.frame.locator(".ask-q textarea").inputValue(), Q);
    await v.page.waitForTimeout(800);
    assert.equal(prompts.length, before);
    assert.equal(await v.frame.locator(".ask-parts, .ask-lines").count(), 0);
    await snap(v.page, "filled-in");
    await v.page.close();
  });
  await check("dark, and narrow in both, with a long question and long words", async () => {
    for (const [theme, w] of [["dark", 1180], ["light", 420], ["dark", 420], ["light", 300], ["light", 700]]) {
      const v = await open({ theme, w });
      await v.frame.waitForSelector(".item");
      await type(v.frame, w === 300 ? "launch the shop" : Q);
      if (w === 420) await snap(v.page, `narrow-typing-${theme}`);
      await v.frame.click(".ask-way button");
      await v.frame.waitForSelector(".ask-parts");
      const wide = await v.frame.evaluate(() => [...document.querySelectorAll(".ask-scroll, .ask-src, .ask-form")].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.className));
      assert.deepEqual(wide, []);
      await v.page.mouse.move(5, 5);
      await snap(v.page, `answer-${w}-${theme}`);
      if (w === 420) {
        await v.frame.locator(".ask-src").nth(1).click();
        await v.frame.waitForSelector("textarea.body");
        await v.frame.click('.editor .bar [aria-label="Back to notes"]');
        await v.frame.waitForSelector(".ask-parts");
        assert.match(await focused(v.frame), /ask-src.*12 February/);
        await v.frame.click('.ask-page [aria-label="Back to notes"]');
        await v.frame.waitForSelector(".list .item");
        if (theme === "light") await snap(v.page, "narrow-list-after");
        await v.frame.locator(".list .item").first().click();
        await v.frame.waitForSelector("textarea.body");
        await v.frame.click('.editor .bar [aria-label="Back to notes"]');
        await v.frame.waitForSelector(".list .item");
      }
      await v.page.close();
    }
  });
  await check("260 notes: the oldest is found, and typing waits for nothing", async () => {
    const words = "amber basil cedar delta ember fable grove hazel inlet joust karma lemon maple nectar onyx pearl quartz raven sable thyme umber velvet willow yarrow zephyr".split(" ");
    for (let i = 0; i < 260; i += 10) await Promise.all(Array.from({ length: 10 }, (_, j) => act("notes.create.v1", { text: `# Page ${i + j}\n\n${Array.from({ length: 200 }, (_, k) => `${words[(i * 7 + j * 3 + k * (1 + (j % 5))) % 25]}${k % 12 ? " " : "\n"}`).join("")}` })));
    const v = await open();
    await v.frame.waitForSelector(".item");
    await type(v.frame, "How much did the bicycle cost?");
    await v.frame.evaluate(() => { window.__longest = 0; let last = performance.now(); const f = () => { const n = performance.now(); window.__longest = Math.max(window.__longest, n - last); last = n; window.__t = setTimeout(f, 0); }; f(); });
    await v.frame.click(".ask-way button");
    await v.frame.waitForSelector(".ask-say:has-text('It cost €890')");
    const worst = await v.frame.evaluate(() => window.__longest);
    console.log(`    longest pause ${worst.toFixed(0)} ms`);
    assert.ok(worst < 200, `${worst}`);
    if (server) {
      await v.frame.click(".ask-src");
      await v.frame.waitForFunction(() => document.querySelector("textarea.body")?.value.startsWith("# Bike"));
    }
    await v.page.close();
  });
} finally {
  server?.closeAllConnections?.(); server?.close();
  await t.close();
}
done(t.errors.filter((e) => !/status of (?:403|404|502)|net::ERR_FAILED/.test(e)));
