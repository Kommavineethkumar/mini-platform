// Terminal Labs "Say what you want done" (labsSayIt) against a running host, with real shells: a command from words, what a person's
// own commands give with no model, what went wrong after a failure, and that nothing ever runs before Enter. The model is a stand-in
// on loopback registered as the host's provider, so a question goes app → SDK → host → provider for real; only the answers are made up.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check as plain, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.terminal";
const FIND = { command: "find . -type f -size +100M -exec ls -lh {} +", does: "Lists every file bigger than 100 MB in this folder and the ones below it, with its size.", parts: [{ text: "-type f", means: "files only, not folders" }, { text: "-size +100M", means: "bigger than 100 megabytes" }, { text: "-exec ls -lh {} +", means: "show the size of each one found" }] };
const WHY = { happened: "Two of the tests in this project failed.", why: "The price is worked out without tax, and the test expects it with tax.", try: [{ text: "Run only the test that failed.", command: "npm test -- price" }, { text: "Look at how the total is worked out in src/price.js." }] };

async function standIn() {
  const asked = [], next = { reply: FIND, stall: false, status: 200, closed: null };
  const server = createServer((req, res) => {
    if (req.method === "GET") { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ data: [{ id: "small-1" }] })); return; }
    let raw = "";
    req.on("data", (c) => { raw += c; });
    req.on("end", () => {
      const body = JSON.parse(raw || "{}");
      asked.push(body);
      if (next.status !== 200) { res.writeHead(next.status, { "content-type": "application/json" }); res.end(JSON.stringify({ error: { message: "The stand-in is out of order" } })); return; }
      const send = (delta, finish) => res.write(`data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", model: body.model, choices: [{ index: 0, delta, ...(finish ? { finish_reason: finish } : {}) }] })}\n\n`);
      res.writeHead(200, { "content-type": "text/event-stream" });
      if (next.stall) { next.closed = new Promise((ok) => res.on("close", ok)); send({ content: "{" }); return; }
      const text = typeof next.reply === "string" ? next.reply : JSON.stringify(next.reply);
      for (let i = 0; i < text.length; i += 40) send({ content: text.slice(i, i + 40) });
      send({}, "stop");
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  return { asked, next, url: `http://127.0.0.1:${server.address().port}/v1`, close: () => { server.close(); server.closeAllConnections(); } };
}

// A home of its own, so the shell's prompt is a plain "$ " on every machine and nobody's own set-up is read.
const HOME = mkdtempSync(join(tmpdir(), "mini-say-home-"));
for (const f of [".bashrc", ".bash_profile"]) writeFileSync(join(HOME, f), "PS1='shop $ '\nHISTFILE=\n");
Object.assign(process.env, { HOME, SHELL: "/bin/bash" });
const t = await setup();
if (!t.host.install) { await t.close(); throw new Error("labs-sayit needs the real host: pass --binary target/debug/mini"); }
const model = await standIn();
const api = async (method, path, body) => {
  const r = await fetch(`${t.host.url}/api/v1/${path}`, { method, headers: { authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
};
const W = t.host.workspace;
writeFileSync(join(W, "package.json"), '{"name":"shop","version":"1.0.0","scripts":{"build":"echo built","test":"node test.js"}}\n');
writeFileSync(join(W, "notes.txt"), "hello\n");
writeFileSync(join(W, "test.js"), `console.log("  ok   adds an item\\n  FAIL price with tax\\n       expected 119, got 100\\n  API_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123456789\\n\\n2 failed, 14 passed"); process.exit(1);\n`);
mkdirSync(join(W, "src"), { recursive: true });

const KEY = "Control+Shift+I";
const say = (f) => f.locator('.say[aria-label="Say what you want done"]'), wrong = (f) => f.locator('.say[aria-label="What went wrong"]');
/** Words a person sees: the same words are also said once to a screen reader, in a line nobody sees. */
const seen = (f, panel, words) => panel.getByText(words).and(f.locator(":not(.sr-only)"));
const screen = (f) => f.evaluate(() => { const rows = document.querySelectorAll(".pane-term:not(.hidden) .xterm-rows > div"); return [...rows].map((r) => r.textContent.replace(/\u00a0/g, " ").trimEnd()).join("\n"); });
const until = async (what, fn, ms = 8000) => { const end = Date.now() + ms; let last; for (;;) { last = await fn().catch((e) => String(e)); if (last === true) return; if (Date.now() > end) throw new Error(`${what}: ${JSON.stringify(last)?.slice(0, 1500)}`); await new Promise((r) => setTimeout(r, 80)); } };
const shows = (f, text) => until(`the screen shows ${text}`, async () => { const s = await screen(f); return s.includes(text) || s; });
let now = null;
const start = async (opts = {}) => {
  const { settings = {}, ...rest } = opts;
  const o = await t.open(APP, { w: 1000, h: 600, ...rest, settings: { labsSayIt: true, renderer: "dom", ...settings } });
  now = o;
  const fresh = o.frame.getByRole("button", { name: "New session" });
  await o.frame.locator(".xterm-rows").first().or(fresh.first()).first().waitFor();
  if (await fresh.count()) await fresh.first().click();
  await o.frame.locator(".pane-term:not(.hidden) .xterm-rows").first().waitFor();
  await until("a prompt", async () => /[$#] ?$/m.test(await screen(o.frame)) || await screen(o.frame));
  await o.frame.locator(".pane-term:not(.hidden)").first().click();
  return o;
};
const run = async (o, line) => { await o.page.keyboard.type(line); await o.page.keyboard.press("Enter"); };
/** End the shells of a finished check, so the next one starts with one of its own. */
const finish = async () => {
  const o = now;
  if (!o) return;
  now = null;
  const panes = o.frame.locator(".srow, .pane-term");
  for (let i = 0; i < 6 && await panes.count(); i++) { await o.frame.locator(".pane-term:not(.hidden)").first().click({ position: { x: 5, y: 5 } }).catch(() => {}); await o.page.keyboard.press("Control+Shift+W"); await o.page.waitForTimeout(250); }
  await o.page.close();
};

const check = (name, fn) => plain(name, async () => { try { await fn(); } finally { await finish(); } });

try {
  await t.host.install(APP);
  await check("off: no key, no row, no button", async () => {
    const o = await start({ settings: { labsSayIt: false } });
    await run(o, "gti status");
    await shows(o.frame, "not found");
    await o.page.keyboard.press(KEY);
    await o.page.waitForTimeout(300);
    assert.equal(await o.frame.locator(".say").count(), 0);
    assert.equal(await o.frame.getByRole("button", { name: "What went wrong?" }).count(), 0);
    await o.frame.getByRole("button", { name: "More", exact: true }).click();
    assert.equal(await o.frame.getByRole("menuitem", { name: /Say what/ }).count(), 0);
  });

  await check("with no model: own commands and everyday tasks, and the local answers", async () => {
    const o = await start(), { page, frame } = o;
    await run(o, "echo one two three");
    await page.keyboard.press(KEY);
    await page.keyboard.type("echo two"); // at once: every letter is the field's
    await say(frame).waitFor();
    assert.equal(await say(frame).locator("input").inputValue(), "echo two");
    assert.match(await say(frame).locator('[aria-selected="true"]').textContent(), /echo one two three.*You ran this before/);
    await say(frame).locator("input").fill("");
    await page.waitForTimeout(1200);
    assert.equal(await frame.evaluate(() => document.activeElement.getAttribute("aria-label")), "What do you want to do?", "the field keeps the keyboard");
    await snap(page, "no-model-empty");
    await say(frame).locator("input").fill("find files bigger than 100 MB here");
    await seen(frame, say(frame), "find . -type f -size +100M").waitFor();
    await seen(frame, say(frame), /Choose a model in Settings/).waitFor();
    await snap(page, "no-model-matches");
    await page.keyboard.press("Enter");
    await say(frame).waitFor({ state: "detached" });
    await shows(frame, "$ find . -type f -size +100M");
    await page.waitForTimeout(300);
    assert.equal((await screen(frame)).match(/find \. -type f/g).length, 1, "put there once, and not run");
    await page.keyboard.press("Control+c");
    await frame.getByRole("button", { name: "More", exact: true }).click();
    await snap(page, "menu");
    await frame.getByRole("menuitem", { name: /Say what you want done/ }).click();
    await page.waitForTimeout(400);
    await page.keyboard.type("echo");
    assert.equal(await say(frame).locator("input").inputValue(), "echo", "opened from More, the field has the keyboard");
    await page.keyboard.press("Escape");
    await run(o, "gti status");
    await frame.getByRole("button", { name: "What went wrong?" }).click();
    await seen(frame, wrong(frame), "It looks like a slip for git.").waitFor();
    await seen(frame, wrong(frame), /Choose a model in Settings/).waitFor();
    await snap(page, "wrong-local");
    await wrong(frame).getByRole("button", { name: "Put at the prompt: git status" }).click();
    await shows(frame, "$ git status");
  });

  await api("POST", "models/providers", { id: "standin", kind: "openai_compatible", baseUrl: model.url, models: ["small-1"], default: true });

  await check("words, the question before the first time, an answer to read, and the command at the prompt, not run", async () => {
    const o = await start(), { page, frame } = o;
    await page.keyboard.press(KEY);
    await page.keyboard.type("find files bigger than 100 MB here");
    const ask = say(frame).getByRole("option", { name: /Ask small-1/ });
    await ask.waitFor();
    assert.match(await ask.textContent(), /Sends your words, Linux, bash, the folder's name \(workspace\)/);
    await snap(page, "matches");
    await ask.click();
    await seen(frame, say(frame), "Before the first time").waitFor();
    assert.equal(model.asked.length, 0, "nothing is sent before the yes");
    await snap(page, "consent");
    await page.keyboard.press("Enter");
    await seen(frame, say(frame), FIND.does).waitFor();
    await snap(page, "answer");
    const sent = model.asked[0];
    assert.deepEqual(JSON.parse(sent.messages.at(-1).content), { request: "find files bigger than 100 MB here", system: "Linux", shell: "bash", folder: "workspace" });
    assert.equal(sent.tools?.length ?? 0, 0);
    // A second Enter on the empty field does nothing.
    await page.keyboard.press("Enter");
    await page.waitForTimeout(200);
    assert.ok(await say(frame).isVisible());
    model.next.reply = { command: "rm -rf ./old", does: "Deletes the folder old.", parts: [] };
    await page.keyboard.type("delete the folder old instead");
    await page.keyboard.press("Enter");
    await seen(frame, say(frame), /Deletes the named files and folders and everything inside them/).waitFor();
    assert.deepEqual(JSON.parse(model.asked[1].messages.at(-1).content).previous, { requests: ["find files bigger than 100 MB here"], command: FIND.command });
    await snap(page, "risky");
    mkdirSync(join(W, "old"));
    await page.keyboard.press("Tab"); // Change it is off while the field is empty, so: Close, then the answer's own button
    await page.keyboard.press("Tab");
    assert.equal(await frame.evaluate(() => document.activeElement.textContent), "Put at the prompt");
    await page.keyboard.press("Enter");
    await shows(frame, "$ rm -rf ./old");
    await page.waitForTimeout(500);
    assert.ok(existsSync(join(W, "old")), "it did not run");
    await page.keyboard.press("Enter");
    await until("it runs on the person's Enter", async () => !existsSync(join(W, "old")));
  });

  await check("answers that are not one safe line are refused; failing and cancelling", async () => {
    const o = await start(), { page, frame } = o;
    const ask = async (words, reply) => { model.next.reply = reply; await say(frame).locator("input").fill(words); await page.keyboard.press("Enter"); };
    await page.keyboard.press(KEY);
    await ask("zzz one", { command: "ls\nrm -rf ~", does: "x" });
    await seen(frame, say(frame), /more than one line/).waitFor();
    await snap(page, "refused");
    await ask("zzz two", "Just use the ls command.");
    await seen(frame, say(frame), /could not be read as a command/).waitFor();
    model.next.status = 500;
    await ask("zzz three", FIND);
    await seen(frame, say(frame), /small-1 did not answer/).waitFor();
    await snap(page, "failed");
    model.next.status = 200; model.next.stall = true;
    await say(frame).getByRole("button", { name: "Try again" }).click();
    await seen(frame, say(frame), "Asking small-1…").waitFor();
    await until("the model is being asked", async () => !!model.next.closed);
    await snap(page, "asking");
    await say(frame).locator("input").press("Escape");
    await model.next.closed;
    assert.equal(await say(frame).locator("input").inputValue(), "zzz three", "the words are kept");
    model.next.stall = false; model.next.closed = null;
    await say(frame).locator("input").press("Escape");
    await say(frame).waitFor({ state: "detached" });
  });

  await check("what went wrong, asked: what is sent is shown, without the secret; the answer in three parts", async () => {
    const o = await start(), { page, frame } = o;
    await run(o, "npm test");
    await shows(frame, "2 failed, 14 passed");
    await frame.getByRole("button", { name: "What went wrong?" }).click();
    await seen(frame, wrong(frame), /not one of the common failures/).waitFor();
    const before = model.asked.length;
    model.next.reply = WHY;
    await wrong(frame).getByRole("button", { name: "Explain with small-1" }).click();
    await seen(frame, wrong(frame), "Before the first time").waitFor();
    const shown = await wrong(frame).locator(".say-sent").textContent();
    assert.match(shown, /^\$ npm test\n/); assert.match(shown, /API_TOKEN=\[hidden\]/); assert.doesNotMatch(shown, /ghp_/);
    await snap(page, "explain-consent");
    await wrong(frame).getByRole("button", { name: "Send to small-1" }).click();
    await seen(frame, wrong(frame), WHY.why).waitFor();
    await snap(page, "explained");
    const sent = model.asked[before].messages.at(-1).content;
    assert.match(sent, /expected 119, got 100/); assert.doesNotMatch(JSON.stringify(model.asked[before]), /ghp_/);
    await wrong(frame).getByRole("button", { name: "Put at the prompt: npm test -- price" }).click();
    await shows(frame, "$ npm test -- price");
    await page.keyboard.press("Control+c");
    await run(o, "npm run biuld");
    await shows(frame, "Missing script");
    await frame.getByRole("button", { name: "What went wrong?" }).click();
    await seen(frame, wrong(frame), "This project has no script called “biuld”.").waitFor();
    await snap(page, "wrong-script");
  });

  await check("a full-screen program, and another session while it waits", async () => {
    const o = await start(), { page, frame } = o;
    await run(o, "less notes.txt");
    await until("less has the screen", async () => (await screen(frame)).includes("hello") && !(await screen(frame)).includes("$ "));
    model.next.reply = FIND;
    await page.keyboard.press(KEY);
    await say(frame).locator("input").fill("zzz big files");
    await page.keyboard.press("Enter");
    await seen(frame, say(frame), /full-screen program is using this terminal/).waitFor();
    await say(frame).getByRole("button", { name: "Put at the prompt" }).click();
    await seen(frame, say(frame), /full-screen program is using this terminal/).waitFor();
    await snap(page, "fullscreen");
    await say(frame).locator("input").press("Escape");
    await page.keyboard.press("q");
    await until("less is gone", async () => (await screen(frame)).includes("$ less notes.txt"));
    await page.keyboard.press(KEY);
    await say(frame).locator("input").fill("zzz again");
    await page.keyboard.press("Enter");
    await seen(frame, say(frame), FIND.does).waitFor();
    await frame.getByRole("button", { name: /^New tab/ }).click();
    await until("the panel is out of sight in the new tab", async () => (await frame.getByRole("tab").count()) === 2 && !(await say(frame).isVisible()));
    await frame.getByRole("tab").first().click();
    await seen(frame, say(frame), FIND.does).waitFor();
    await say(frame).getByRole("button", { name: "Put at the prompt" }).click();
    await shows(frame, `$ ${FIND.command}`);
  });

  for (const theme of ["light", "dark"]) await check(`narrow, ${theme}, with the prompt at the foot of the pane`, async () => {
    const o = await start({ theme, w: 420, h: 560 }), { page, frame } = o;
    model.next.reply = FIND;
    await run(o, "for i in $(seq 60); do echo line $i of a long output; done");
    await shows(frame, "line 60 of");
    await page.keyboard.press(KEY);
    await page.keyboard.type("find files bigger");
    await page.waitForTimeout(600);
    assert.equal(await say(frame).locator("input").inputValue(), "find files bigger");
    assert.equal(await say(frame).getAttribute("data-side"), "above");
    await snap(page, `narrow-${theme}-typing`);
    await say(frame).locator("input").fill("zzz find big files");
    await page.keyboard.press("Enter");
    await seen(frame, say(frame), FIND.does).waitFor();
    await snap(page, `narrow-${theme}-answer`);
    await say(frame).locator("input").press("Escape");
    await run(o, "npm test");
    await frame.getByRole("button", { name: "What went wrong?" }).click();
    model.next.reply = WHY;
    await wrong(frame).getByRole("button", { name: "Explain with small-1" }).click();
    await seen(frame, wrong(frame), WHY.why).waitFor();
    await snap(page, `narrow-${theme}-wrong`);
    await wrong(frame).getByRole("button", { name: "Close" }).click();
  });

  await check("dark, wide, two panes side by side", async () => {
    const o = await start({ theme: "dark", w: 1100, h: 600 }), { page, frame } = o;
    await run(o, "cat nots.txt");
    await page.keyboard.press("Control+Shift+D");
    await until("two panes", async () => (await frame.locator(".pane-term").count()) === 2);
    await page.waitForTimeout(500);
    model.next.reply = FIND;
    await page.keyboard.press(KEY);
    await page.keyboard.type("zzz big files");
    await page.keyboard.press("Enter");
    await seen(frame, say(frame), FIND.does).waitFor();
    await snap(page, "split-dark");
    await page.keyboard.press("Escape");
    await frame.locator(".pane-term").first().click();
    await frame.getByRole("button", { name: "What went wrong?" }).click();
    await seen(frame, wrong(frame), /There is no “nots.txt” here/).waitFor();
    await snap(page, "split-dark-wrong");
  });
} finally {
  model.close();
  await t.close();
  rmSync(HOME, { recursive: true, force: true });
}
done(t.errors.filter((e) => !/Failed to load resource/.test(e))); // the refusals above are meant
