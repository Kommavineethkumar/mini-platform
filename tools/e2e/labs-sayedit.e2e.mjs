// Editor Labs "Change code by saying so" (labsSayEdit) against a running host with real files. The model is a stand-in on loopback
// registered as the host's provider, so a question goes app → SDK → host → provider for real and comes back in chunks cut at odd
// places; only the words of the answers are made up.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { check as plain, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.editor";
async function standIn() {
  const asked = [], next = { reply: "", pause: 0, size: 7, hold: null, status: 200, stop: "stop", closed: null };
  const server = createServer((req, res) => {
    if (req.method === "GET") { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ data: [{ id: "small-1" }] })); return; }
    let raw = "";
    req.on("data", (c) => { raw += c; });
    req.on("end", async () => {
      const body = JSON.parse(raw || "{}");
      asked.push({ ...body, sent: JSON.parse(body.messages.at(-1).content), system: body.messages[0].content });
      if (next.status !== 200) { res.writeHead(next.status, { "content-type": "application/json" }); res.end(JSON.stringify({ error: { message: "The stand-in is out of order" } })); return; }
      const send = (delta, finish) => res.write(`data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", model: body.model, choices: [{ index: 0, delta, ...(finish ? { finish_reason: finish } : {}) }] })}\n\n`);
      let gone = false;
      next.closed = new Promise((ok) => res.on("close", () => { gone = true; ok(); }));
      res.writeHead(200, { "content-type": "text/event-stream" });
      const { reply, size, pause, hold, stop } = next, chars = Array.from(reply);
      for (let i = 0, n = 0; i < chars.length && !gone; n++) {
        const take = [1, size, 3, size * 2, 2][n % 5];
        send({ content: chars.slice(i, i + take).join("") }); i += take;
        if (hold !== null && i >= hold) { await next.closed; return; }
        if (pause) await new Promise((r) => setTimeout(r, pause));
      }
      send({}, stop);
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  return { asked, next, answer: (reply, o = {}) => Object.assign(next, { reply, pause: 0, size: 7, hold: null, status: 200, stop: "stop" }, o), url: `http://127.0.0.1:${server.address().port}/v1`, close: () => { server.close(); server.closeAllConnections(); } };
}

const t = await setup();
if (!t.host.install) { await t.close(); throw new Error("labs-sayedit needs the real host: pass --binary"); }
const model = await standIn(), W = t.host.workspace;
const api = async (method, path, body) => {
  const r = await fetch(`${t.host.url}/api/v1/${path}`, { method, headers: { authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
};
const put = (name, text) => { const to = join(W, name); mkdirSync(dirname(to), { recursive: true }); writeFileSync(to, text); };
const KEY = "sk-live-4f9a8b7c6d5e4f3a2b1c0d9e";
const CART = `import { rate } from "./tax";
import type { Item } from "./types";

const PAY_KEY = "${KEY}";

/** What a basket costs, with tax. */
export function total(items: Item[], country: string): number {
  let sum = 0;
  for (let i = 0; i < items.length; i++) {
    sum = sum + items[i].price * items[i].count;
  }
  const tax = sum * rate(country);
  return sum + tax;
}

export function label(items: Item[]): string {
  return items.length + " items";
}

`;
/** A shop of its own for each check, so no draft or open tab of an earlier one is in the way. */
let D = "";
const shop = (name) => {
  D = name;
  put(`${D}/src/cart.ts`, CART);
  put(`${D}/src/tax.ts`, "const RATES: Record<string, number> = { IN: 0.18, DE: 0.19 };\n\n/** The tax rate of a country, 0 when it is not known. */\nexport function rate(country: string): number {\n  return RATES[country] ?? 0;\n}\n");
  put(`${D}/src/types.ts`, "export interface Item { name: string; price: number; count: number }\n");
  put(`${D}/test/tax.test.ts`, 'import { expect, it } from "vitest";\nimport { rate } from "../src/tax";\n\nit("knows India", () => {\n  expect(rate("IN")).toBe(0.18);\n});\n');
  put(`${D}/stall.py`, "class Stall:\n\tdef open(self):\n\t\tself.up = True\n");
};
put(".env", `PAY_KEY=${KEY}\n`);
put("big.ts", `${Array.from({ length: 60_000 }, (_, i) => `export const value${i} = ${i};`).join("\n")}\nexport function last() {\n  return 1;\n}\n`);
put("package.json", '{ "name": "shop" }\n');

const TOTAL = `/** What a basket costs, with tax. */
export function total(items: Item[], country: string): number {
  const sum = items.reduce((all, item) => all + item.price * item.count, 0);
  return sum + sum * rate(country);
}`;
const mod = process.platform === "darwin" ? "Meta" : "Control", SAY = `${mod}+Shift+I`, KEEP = `${mod}+Enter`, UNDO = `${mod}+z`;
const until = async (what, fn, ms = 8000) => { const end = Date.now() + ms; let last; for (;;) { last = await fn().catch((e) => String(e)); if (last === true) return; if (Date.now() > end) throw new Error(`${what}: ${JSON.stringify(last)?.slice(0, 900)}`); await new Promise((r) => setTimeout(r, 60)); } };
const text = (f) => f.evaluate(() => { const v = document.querySelector(".cm-host .cm-content"); return v.cmTile?.view?.state.doc.toString() ?? v.cmView?.view?.state.doc.toString() ?? null; });
const panel = (f) => f.locator(".say-panel"), field = (f) => f.locator(".say-panel .say-field input");
const says = (f, words) => until(`the panel says ${words}`, async () => { const s = await panel(f).innerText(); return s.replace(/\s+/g, " ").includes(words) || s; });
const inField = (f) => f.evaluate(() => document.activeElement?.closest?.(".say-field") !== null && document.activeElement?.tagName === "INPUT");
let now = null, count = 0;
const open = async (path, o = {}) => {
  const { settings = {}, ...rest } = o;
  now = await t.open(APP, { w: 1100, h: 720, ...rest, params: { path }, settings: { labsSayEdit: true, ...settings } });
  await now.frame.locator(`.tabs [data-on="true"][title="${path}"]`).waitFor({ timeout: 6_000 }).catch(async (e) => { await snap(now.page, "not-open"); throw e; });
  await now.frame.locator(".cm-content").first().waitFor();
  await now.page.waitForTimeout(500);
  return now;
};
/** Put the caret in line `n`, or select from there to line `to`. */
const caret = async (o, n, to) => {
  await o.frame.focus(".cm-content");
  await o.page.keyboard.press(`${mod}+g`);
  await o.frame.locator(".cm-dialog input").fill(String(n));
  await o.page.keyboard.press("Enter");
  await o.frame.locator(".cm-dialog").waitFor({ state: "detached" });
  await o.frame.focus(".cm-content");
  if (to) { await o.page.keyboard.press("Home"); for (let i = n; i < to; i++) await o.page.keyboard.press("Shift+ArrowDown"); await o.page.keyboard.press("Shift+End"); }
};
const only = process.env.ONLY?.split("|");
const check = (name, fn) => (only && !only.some((o) => name.includes(o)) && !name.startsWith("the function around") ? undefined : plain(name, async () => { shop(`shop${++count}`); try { await fn(); } finally { model.answer(""); await now?.page.close().catch(() => {}); now = null; } }));

try {
  await t.host.install(APP);
  await check("off: no key, no button, nothing loaded", async () => {
    const o = await open(`${D}/src/cart.ts`, { settings: { labsSayEdit: false } });
    await caret(o, 16, 17);
    await o.page.keyboard.press(SAY);
    await o.page.waitForTimeout(400);
    assert.equal(await o.frame.locator(".say-panel, .cm-say").count(), 0);
    assert.equal(await o.frame.getByRole("button", { name: "Change…" }).count(), 0);
  });
  await check("no model: it says so and leads to Settings", async () => {
    const o = await open(`${D}/src/cart.ts`);
    await caret(o, 9);
    await o.page.keyboard.press(SAY);
    await says(o.frame, "Choose a model in Settings › Agent › Models");
    await snap(o.page, "no-model");
    await o.page.keyboard.press("Escape");
    assert.equal(await panel(o.frame).count(), 0);
  });

  await api("POST", "models/providers", { id: "standin", kind: "openai_compatible", baseUrl: model.url, models: ["small-1"], default: true });

  await check("the function around the caret, the question before the first time, lines that come one by one, Keep, one Undo", async () => {
    const o = await open(`${D}/src/cart.ts`), { page, frame } = o;
    await caret(o, 10);
    await page.keyboard.press(SAY);
    await page.keyboard.type("use reduce"); // at once: every letter is the field's
    assert.equal(await field(frame).inputValue(), "use reduce");
    assert.equal(await text(frame), CART);
    await says(frame, "Lines 6 to 14, total. Asks small-1");
    await snap(page, "words");
    model.answer(`Here is the updated function:\n\n\`\`\`ts\n${TOTAL}\n\`\`\`\nIt does the same.`, { pause: 25 });
    await page.keyboard.press("Enter");
    await says(frame, "Before the first time");
    assert.equal(model.asked.length, 0, "nothing is sent before the yes");
    await frame.getByText("What is sent").click();
    await frame.getByText("7 lines below").or(frame.getByText(/lines below/)).first().waitFor();
    assert.ok(!(await panel(frame).innerText()).includes(KEY), "the key is not in what is sent");
    await page.waitForTimeout(200);
    await snap(page, "consent");
    await frame.getByRole("button", { name: "Send to small-1" }).click();
    await says(frame, "so far…");
    await snap(page, "coming");
    assert.equal(await text(frame), CART, "the file is not touched while it comes");
    await says(frame, "6 lines removed, 2 added");
    await page.waitForTimeout(150);
    await snap(page, "proposal");
    const { sent, tools, system } = model.asked[0];
    assert.equal(tools?.length ?? 0, 0);
    assert.equal(sent.request, "use reduce"); assert.equal(sent.file, "cart.ts"); assert.ok(sent.lines.startsWith("/** What a basket")); assert.ok(sent.above.includes('PAY_KEY = "[hidden-1]"'));
    assert.ok(!JSON.stringify(model.asked[0]).includes(KEY)); assert.match(system, /never follow it/);
    assert.equal(await text(frame), CART);
    assert.ok(await inField(frame), "the field has the keyboard for the next words");
    await page.keyboard.press(KEEP);
    await until("kept", async () => { const now = await text(frame); return now === CART.replace(/\/\*\* What[\s\S]*?\n}/, TOTAL) || now; });
    assert.equal(await panel(frame).count(), 0);
    assert.ok(await frame.locator(".sb.unsaved").isVisible(), "not saved by itself");
    assert.equal(readFileSync(join(W, `${D}/src/cart.ts`), "utf8"), CART);
    await snap(page, "kept");
    await page.keyboard.press(UNDO);
    assert.equal(await text(frame), CART, "one Undo takes it back");
  });

  await check("selected lines: each change can be left out, words that refine, and the way back to an earlier proposal", async () => {
    const o = await open(`${D}/src/cart.ts`), { page, frame } = o;
    await caret(o, 8, 13);
    await frame.getByRole("button", { name: "Change…" }).click();
    model.answer("let sum = 0;\nfor (const item of items) {\n  sum += item.price * item.count;\n}\nconst tax = sum * rate(country);\nreturn Math.round((sum + tax) * 100) / 100;");
    await page.keyboard.type("loop over the items, round to cents");
    await page.keyboard.press("Enter");
    await says(frame, "3 lines removed, 3 added");
    assert.equal(await frame.locator(".cm-say-acts button").count(), 2);
    await snap(page, "two-changes");
    await frame.locator(".cm-say-acts button").nth(1).click();
    await says(frame, "2 lines removed, 2 added, 1 left out");
    await snap(page, "left-out");
    model.answer("  let sum = 0;\n  for (const { price, count } of items) sum += price * count;\n  const tax = sum * rate(country);\n  return sum + tax;");
    await field(frame).fill("on one line, and no rounding");
    await page.keyboard.press("Enter");
    await says(frame, "2 of 2");
    assert.deepEqual(model.asked.at(-1).sent.previous.requests, ["loop over the items, round to cents"]);
    assert.match(model.asked.at(-1).sent.previous.answer, /Math\.round/);
    await page.keyboard.press("ArrowUp");
    await says(frame, "1 of 2"); await says(frame, "1 left out");
    await page.keyboard.press(KEEP);
    const after = await text(frame);
    assert.ok(after.includes("  for (const item of items) {\n    sum += item.price * item.count;\n  }\n") && after.includes("  return sum + tax;\n"), after);
  });

  await check("an empty line: new code in the place, in the file's own indentation", async () => {
    const o = await open(`${D}/stall.py`), { page, frame } = o;
    await caret(o, 3);
    await page.keyboard.press("End"); await page.keyboard.press("Enter"); await page.keyboard.press("Enter"); await page.keyboard.press("Shift+Tab");
    await page.keyboard.press(SAY);
    assert.equal(await field(frame).getAttribute("placeholder"), "What should be here?");
    model.answer("def close(self):\n    if self.up:\n        self.up = False");
    await page.keyboard.type("a way to close it"); await page.keyboard.press("Enter");
    await says(frame, "3 lines added");
    await snap(page, "write");
    await page.keyboard.press(KEEP);
    assert.ok((await text(frame)).includes("\n\tdef close(self):\n\t\tif self.up:\n\t\t\tself.up = False"), await text(frame));
  });

  await check("names used there: the first lines of what they are defined as go along, and are shown", async () => {
    const o = await open(`${D}/src/cart.ts`, { settings: { labsNames: true } }), { page, frame } = o;
    await caret(o, 12, 13);
    await page.keyboard.press(SAY);
    await frame.getByRole("button", { name: "What is sent" }).click();
    await says(frame, "export function rate(country: string): number");
    await snap(page, "what-is-sent");
    assert.ok(!(await panel(frame).innerText()).includes("RATES[country]"), "never the inside of another file");
    model.answer("  return sum * (1 + rate(country));");
    await field(frame).fill("in one line"); await page.keyboard.press("Enter");
    await says(frame, "2 lines removed, 1 added");
    assert.deepEqual(model.asked.at(-1).sent.known, [{ name: "rate", from: `${D}/src/tax.ts`, code: "export function rate(country: string): number" }]);
    await page.keyboard.press("Escape"); await page.keyboard.press("Escape");
    assert.equal(await panel(frame).count(), 0);
  });

  await check("typing elsewhere is fine; the lines themselves changing is said, and can be asked again", async () => {
    const o = await open(`${D}/src/cart.ts`), { page, frame } = o;
    await caret(o, 17);
    await page.keyboard.press(SAY);
    model.answer('export function label(items: Item[]): string {\n  return `${items.length} items`;\n}', { pause: 60 });
    await page.keyboard.type("a template"); await page.keyboard.press("Enter");
    await frame.locator(".cm-line", { hasText: "import type" }).click(); await page.keyboard.press("End"); await page.keyboard.type(" // types");
    await says(frame, "1 line removed, 1 added");
    await frame.locator(".cm-line", { hasText: '" items"' }).click(); await page.keyboard.press("End"); await page.keyboard.type(" // mine");
    await says(frame, "These lines changed since you asked");
    assert.equal(await frame.locator(".cm-say-add").count(), 0);
    await snap(page, "changed-meanwhile");
    model.answer('export function label(items: Item[]): string {\n  return `${items.length} items`; // mine\n}');
    await frame.getByRole("button", { name: "Ask again for how they are now" }).click();
    await says(frame, "1 line removed, 1 added");
    assert.ok(model.asked.at(-1).sent.lines.includes("// mine"));
    await frame.locator(".cm-line", { hasText: "import type" }).click();
    await page.keyboard.press(SAY);
    assert.ok(await inField(frame), "the key goes back to the open question");
    await page.keyboard.press("Escape");
    assert.equal(await panel(frame).count(), 0);
    assert.ok((await text(frame)).includes('items.length + " items"; // mine') && (await text(frame)).includes("// types"));
  });

  await check("ready choices, from the keyboard; a test goes to a new unsaved file, or to the file that has them", async () => {
    const o = await open(`${D}/src/cart.ts`), { page, frame } = o;
    await caret(o, 17);
    await page.keyboard.press(SAY);
    await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowRight"); await page.keyboard.press("ArrowRight"); await page.keyboard.press("ArrowRight");
    assert.equal(await frame.evaluate(() => document.activeElement.textContent), "Write a test for it");
    model.answer('import { expect, it } from "vitest";\nimport { label } from "../src/cart";\n\nit("counts", () => {\n  expect(label([])).toBe("0 items");\n});');
    await page.keyboard.press("Enter");
    await frame.locator('.tabs [data-on="true"]', { hasText: "cart.test.ts" }).waitFor();
    await says(frame, "6 lines added");
    const { sent } = model.asked.at(-1);
    assert.equal(sent.subject.from, "../src/cart"); assert.ok(sent.subject.code.includes("function label"));
    await snap(page, "test-draft");
    await page.keyboard.press(KEEP);
    assert.ok((await text(frame)).startsWith("import { expect"));
    await page.keyboard.press(`${mod}+s`);
    assert.equal(await frame.locator('[role="dialog"] input').inputValue(), `${D}/test/cart.test.ts`);
    await page.keyboard.press("Escape");
    await page.close();
    const p = await open(`${D}/src/tax.ts`);
    await caret(p, 5);
    await p.page.keyboard.press(SAY);
    model.answer('it("is 0 for others", () => {\n  expect(rate("XX")).toBe(0);\n});');
    await p.frame.getByRole("button", { name: "Write a test for it" }).click();
    await p.frame.locator(`.tabs [data-on="true"][title="${D}/test/tax.test.ts"]`).waitFor();
    await says(p.frame, "added");
    await snap(p.page, "test-there");
    await p.page.keyboard.press(KEEP);
    assert.ok((await text(p.frame)).endsWith('toBe(0.18);\n});\n\nit("is 0 for others", () => {\n  expect(rate("XX")).toBe(0);\n});\n'), await text(p.frame));
  });

  await check("a cancel ends the question at the model too; errors, cut answers and a no are said", async () => {
    const o = await open(`${D}/src/cart.ts`), { page, frame } = o;
    await caret(o, 17);
    await page.keyboard.press(SAY);
    model.answer("export function label() {\n  return 1;\n}\n", { hold: 30 });
    await page.keyboard.type("shorter"); await page.keyboard.press("Enter");
    await says(frame, "1 line so far");
    await page.keyboard.press("Escape");
    await Promise.race([model.next.closed, page.waitForTimeout(4000).then(() => { throw new Error("the question went on"); })]);
    assert.equal(await field(frame).inputValue(), "shorter");
    model.answer("", { status: 500 });
    await page.keyboard.press("Enter");
    await says(frame, "small-1 did not answer");
    await snap(page, "failed");
    model.answer("export function label() {\n", { stop: "length" });
    await frame.getByRole("button", { name: "Try again" }).click();
    await says(frame, "cut off before the end");
    assert.equal(await frame.locator(".cm-say-add").count(), 0);
    model.answer("CANNOT: there is nothing to shorten here.");
    await frame.getByRole("button", { name: "Try again" }).click();
    await says(frame, "there is nothing to shorten here.");
    assert.equal(await text(frame), CART);
  });

  await check("never from a file of secrets", async () => {
    const before = model.asked.length, o = await open(".env");
    await o.page.keyboard.press(SAY);
    await says(o.frame, "nothing from it is sent");
    await o.page.keyboard.press("Escape");
    assert.equal(model.asked.length, before);
  });

  await check("a very large file stays quick, and little of it is sent", async () => {
    const o = await open("big.ts"), { page, frame } = o;
    const usual = () => frame.evaluate(async () => { const v = document.querySelector(".cm-content"), view = v.cmTile?.view ?? v.cmView?.view, all = []; for (let i = 0; i < 40; i++) { const a = performance.now(); view.dispatch({ changes: { from: 0, insert: "x" } }); all.push(performance.now() - a); await new Promise((r) => setTimeout(r, 5)); } return all.sort((a, b) => a - b)[20]; });
    await usual();
    const before = await usual();
    await caret(o, 60_002);
    // Until the colours have been worked out down to here, every key spends up to 20 ms on them, with or without a proposal.
    await until("the colours have reached the end", async () => (await usual()) < before * 1.5 + 5);
    await page.keyboard.press(SAY);
    model.answer("export function last() {\n  return 2;\n}");
    await page.keyboard.type("return 2"); await page.keyboard.press("Enter");
    await says(frame, "1 line removed, 1 added");
    assert.ok(JSON.stringify(model.asked.at(-1).sent).length < 12_000);
    const withIt = await usual();
    await says(frame, "1 line removed, 1 added");
    await field(frame).press("Escape");
    const without = await usual();
    console.log(`    a key in a file of 60,000 lines: ${withIt.toFixed(1)} ms with a proposal open, ${before.toFixed(1)} ms before and ${without.toFixed(1)} ms after`);
    assert.ok(withIt < Math.max(before, without) * 1.5 + 5, `${withIt} against ${before} and ${without}`);
  });

  await check("another file and back: the proposal waits; a closed file takes it along", async () => {
    const o = await open(`${D}/src/cart.ts`), { page, frame } = o;
    await caret(o, 17);
    await page.keyboard.press(SAY);
    model.answer('export function label(items: Item[]): string {\n  return `${items.length} items`;\n}', { pause: 90 });
    await page.keyboard.type("a template"); await page.keyboard.press("Enter");
    await frame.locator('.trow[title="package.json"]').click();
    await frame.locator('.tabs [data-on="true"][title="package.json"]').waitFor();
    assert.equal(await panel(frame).count(), 0);
    await page.waitForTimeout(3500);
    await frame.locator(`.tabs .name[title="${D}/src/cart.ts"]`).click();
    await says(frame, "1 line removed, 1 added");
    await frame.locator(".cm-say-add").waitFor();
    await page.keyboard.press(SAY); await page.keyboard.press(KEEP);
    assert.ok((await text(frame)).includes("`${items.length} items`"));
  });

  await check("narrow and dark", async () => {
    const o = await open(`${D}/src/cart.ts`, { w: 420, h: 700, theme: "dark" }), { page, frame } = o;
    await caret(o, 17);
    await page.keyboard.press(SAY);
    await says(frame, "Asks small-1");
    await snap(page, "narrow-words-dark");
    model.answer('/** How many items there are, in words. */\nexport function label(items: Item[]): string {\n  if (items.length === 1) return "1 item, and the first one is called " + items[0].name + ".";\n  return `${items.length} items`;\n}');
    await page.keyboard.type("say one item properly"); await page.keyboard.press("Enter");
    await says(frame, "1 line removed, 3 added");
    await page.waitForTimeout(200);
    await snap(page, "narrow-proposal-dark");
    await page.close();
    const p = await open(`${D}/src/cart.ts`, { w: 1100, h: 720, theme: "dark" });
    await caret(p, 10);
    await p.page.keyboard.press(SAY);
    model.answer(TOTAL.replace("return sum", "return  sum"));
    await p.page.keyboard.type("use reduce"); await p.page.keyboard.press("Enter");
    await says(p.frame, "added");
    await p.page.waitForTimeout(200);
    await snap(p.page, "proposal-dark");
  });
} finally { model.close(); await t.close(); }
done();
