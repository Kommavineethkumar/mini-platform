// Editor Labs "Suggestions as you write" (labsFinishLine) against a running host with real files: the rest of a line from the words
// that are there with no model at all, and from a stand-in model on loopback, registered as the host's provider, once it is picked.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { check as plain, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.editor";
const asked = [], next = { reply: "", hold: false };
const server = createServer((req, res) => {
  if (req.method === "GET") { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ data: [{ id: "small-1" }] })); return; }
  let raw = "";
  req.on("data", (c) => { raw += c; });
  req.on("end", () => {
    const body = JSON.parse(raw || "{}"), one = { sent: JSON.parse(body.messages.at(-1).content), closed: false };
    asked.push(one);
    res.on("close", () => { one.closed = true; });
    const send = (delta, finish) => res.write(`data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", model: body.model, choices: [{ index: 0, delta, ...(finish ? { finish_reason: finish } : {}) }] })}\n\n`);
    res.writeHead(200, { "content-type": "text/event-stream" });
    if (next.hold) { send({ content: "" }); return; }
    for (let i = 0; i < next.reply.length; i += 4) send({ content: next.reply.slice(i, i + 4) });
    send({}, "stop");
    res.end("data: [DONE]\n\n");
  });
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));

const t = await setup();
if (!t.host.install) { await t.close(); throw new Error("labs-finishline needs the real host: pass --binary"); }
const W = t.host.workspace;
const api = async (method, path, body) => {
  const r = await fetch(`${t.host.url}/api/v1/${path}`, { method, headers: { authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${(await r.text()).slice(0, 200)}`);
};
const put = (name, text) => { const to = join(W, name); mkdirSync(dirname(to), { recursive: true }); writeFileSync(to, text); };
const SHOP = `import express from "express";
import { customerDiscount } from "./prices";

const app = express();
app.use(express.json());
app.get("/items", (req, res) => { res.json(listItems()); });

function listItems() {
  console.log("listing the items");
  return [];
}

`;
let D = "", count = 0, now = null;
const mod = process.platform === "darwin" ? "Meta" : "Control";
const until = async (what, fn, ms = 9000) => { const end = Date.now() + ms; let last; for (;;) { last = await fn().catch((e) => String(e)); if (last === true) return; if (Date.now() > end) throw new Error(`${what}: ${JSON.stringify(last)?.slice(0, 500)}`); await new Promise((r) => setTimeout(r, 50)); } };
const text = (f) => f.evaluate(() => { const v = document.querySelector(".cm-host .cm-content"); return (v.cmTile ?? v.cmView).view.state.doc.toString(); });
const ghost = (f) => f.evaluate(() => document.querySelector(".cm-finish")?.textContent ?? null);
const shows = (f, words) => until(`the suggestion is ${words}`, async () => { const g = await ghost(f); return g === words || g; });
const open = async (path, o = {}) => {
  const { settings = {}, ...rest } = o;
  now = await t.open(APP, { w: 1000, h: 560, ...rest, params: { path }, settings: { labsFinishLine: true, ...settings } });
  await now.frame.locator(`.tabs [data-on="true"][title="${path}"]`).waitFor({ timeout: 15_000 });
  await now.frame.locator(".cm-content").first().waitFor();
  await now.page.waitForTimeout(700);
  await now.frame.focus(".cm-content");
  await now.page.keyboard.press(`${mod}+End`);
  return now;
};
const check = (name, fn) => plain(name, async () => { D = `shop${++count}`; put(`${D}/server.txt.js`, SHOP); try { await fn(`${D}/server.txt.js`); } finally { await now?.page.close().catch(() => {}); now = null; } });

try {
  await t.host.install(APP);
  await check("off: nothing after the caret, nothing in the bar", async (path) => {
    const { page, frame } = await open(path, { settings: { labsFinishLine: false } });
    await page.keyboard.type("console.lo"); await page.waitForTimeout(500);
    assert.equal(await ghost(frame), null); assert.equal(await frame.locator(".status .finish").count(), 0);
  });
  await check("words that are here: Tab takes the line, one word with the arrow, Escape puts it away, and Tab indents as ever", async (path) => {
    const { page, frame } = await open(path);
    await frame.getByRole("button", { name: "Suggestions: words here" }).waitFor();
    await page.keyboard.type("app.use(exp"); await page.keyboard.press("Escape"); // the list of words, if it is up
    await page.keyboard.type("r");
    await page.waitForTimeout(400);
    if (await frame.locator(".cm-tooltip-autocomplete").count()) { assert.equal(await ghost(frame), null, "never with the list of words"); await page.keyboard.press("Escape"); await page.keyboard.type("e"); await page.keyboard.press("Escape"); }
    await page.keyboard.press("End"); await page.keyboard.press("Enter");
    await page.keyboard.type("  console.log("); await page.waitForTimeout(100);
    await shows(frame, '"listing the items"');
    await snap(page, "finish-words");
    await page.keyboard.press(`${mod}+ArrowRight`); await page.keyboard.press(`${mod}+ArrowRight`);
    await shows(frame, ' the items"');
    await page.keyboard.press("Tab");
    assert.ok((await text(frame)).includes('console.log("listing the items")'), await text(frame));
    await page.keyboard.press("End"); await page.keyboard.press("Enter");
    const was = await text(frame);
    await page.keyboard.press("Tab");
    assert.ok((await text(frame)).length > was.length, "Tab indents where nothing is suggested");
  });
  await api("POST", "models/providers", { id: "standin", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${server.address().port}/v1`, models: ["small-1"], default: true });
  await check("a model: nothing before it is picked, then one question after a pause, and a key ends it", async (path) => {
    const { page, frame } = await open(path);
    await page.keyboard.type("const shown = 1;"); await page.waitForTimeout(900);
    assert.equal(asked.length, 0, "a model that is only there is not asked");
    await frame.locator(".status .finish").click();
    await frame.getByRole("menuitem", { name: /small-1/ }).or(frame.getByRole("menuitemcheckbox", { name: /small-1/ })).or(frame.getByRole("menuitemradio", { name: /small-1/ })).first().waitFor();
    await snap(page, "finish-menu");
    await frame.locator('[role^="menuitem"]', { hasText: "small-1" }).click();
    await frame.getByRole("button", { name: "Suggestions: small-1" }).waitFor();
    await frame.focus(".cm-content"); await page.keyboard.press("Enter");
    next.reply = "```js\nlistItems().filter((item) => item.price < 100);\n```";
    await page.keyboard.type("const cheap = "); // in one go: one question
    await shows(frame, "listItems().filter((item) => item.price < 100);");
    assert.equal(asked.length, 1); assert.equal(asked[0].sent.line, "const cheap = ");
    await snap(page, "finish-model");
    await page.keyboard.press("Tab");
    assert.ok((await text(frame)).endsWith("const cheap = listItems().filter((item) => item.price < 100);"));
    await page.keyboard.press("Enter"); next.hold = true;
    await page.keyboard.type("const dear = "); await until("asked", async () => asked.length === 2 || asked.length);
    await page.keyboard.type("x"); await until("the question ended at the model", async () => asked[1].closed);
    next.hold = false;
  });
  await check("narrow and dark", async (path) => {
    const { page, frame } = await open(path, { w: 420, h: 560, theme: "dark" });
    next.reply = "customerDiscount(req.body.customer);";
    await page.keyboard.type("const less = "); await shows(frame, next.reply);
    await snap(page, "finish-narrow-dark");
    await frame.locator(".status .finish").click(); await page.waitForTimeout(300); await snap(page, "finish-menu-narrow-dark");
  });
} finally { server.close(); server.closeAllConnections(); await t.close(); }
done();
