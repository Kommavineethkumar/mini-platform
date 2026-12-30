// Editor, Labs "Run and fix" (`labsRun`), against the real host: a small Node project that really fails, gets fixed and passes.
// Terminal, the shell, npm and node are the real ones. `--binary` is needed: the fake dev host has no shells.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const { host } = t, ws = host.workspace, APP = "dev.mini.editor", on = { labsRun: true };
await host.install("dev.mini.terminal");

mkdirSync(join(ws, "src")); mkdirSync(join(ws, "test")); mkdirSync(join(ws, "tools"));
writeFileSync(join(ws, "package.json"), `${JSON.stringify({ name: "market", private: true, type: "module", scripts: { test: "node --test", check: "node tools/check.mjs", slow: "node tools/slow.mjs" } }, null, 2)}\n`);
const PRICE = `// What a basket at the market costs, in cents.
export function total(items) {
  let sum = 0;
  for (const item of items) sum -= item.price * item.count;
  return sum;
}

export const euros = (cents) => (cents / 100).toFixed(1);
`;
writeFileSync(join(ws, "src/price.js"), PRICE);
writeFileSync(join(ws, "src/stall.js"), `export const STALLS = ["Bread", "Plants", "Honey"];\n\nexport const label = (name) => \`Stall: \${name}\`;\n`);
writeFileSync(join(ws, "test/price.test.js"), `import assert from "node:assert/strict";
import test from "node:test";
import { euros, total } from "../src/price.js";

test("adds up the basket", () => {
  assert.equal(total([{ price: 250, count: 2 }]), 500);
});

test("writes euros with two digits", () => {
  assert.equal(euros(1250), "12.50");
});
`);
// A checker with no dependencies, in the words a compiler uses.
writeFileSync(join(ws, "tools/check.mjs"), `import { readFileSync } from "node:fs";
let bad = 0;
for (const file of ["src/price.js", "src/stall.js"]) readFileSync(file, "utf8").split("\\n").forEach((line, i) => {
  const at = line.indexOf("-=");
  if (at >= 0) { bad++; console.log(\`\${file}:\${i + 1}:\${at + 1}: error: subtracts where it should add\`); }
  const long = line.indexOf("STALLS");
  if (long >= 0) { bad++; console.log(\`\${file}:\${i + 1}:\${long + 1}: warning: this list is never used\`); }
});
process.exit(bad ? 1 : 0);
`);
writeFileSync(join(ws, "tools/slow.mjs"), `console.log("waiting"); setTimeout(() => {}, 60_000);\n`);

const api = async (action, input) => {
  const r = await fetch(`${host.url}/api/v1/actions/invoke`, { method: "POST", headers: { authorization: `Bearer ${host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) });
  const j = await r.json(); if (j.status !== "ok") throw new Error(JSON.stringify(j)); return j.output;
};
const sessions = async () => (await api("terminal.sessions.v1", {})).sessions.filter((s) => s.status === "running");
const openFile = async (path, o) => {
  const { page, frame } = await t.open(APP, { w: 1100, h: 640, params: { path }, settings: on, ...o });
  await frame.waitForSelector(`.tabs [data-on="true"][title="${path}"]`);
  await frame.waitForSelector(".cm-content");
  return { page, frame };
};
const said = (frame) => frame.locator(".ed-run-says p").first().textContent();
const front = (frame) => frame.locator('.tabs [data-on="true"]').getAttribute("title");
/** Pick a command by typing its name. */
const pick = async (page, frame, name) => {
  await page.keyboard.press("Shift+F9");
  await frame.waitForSelector(".run-pick:not([data-exit]) .run-res");
  await page.keyboard.type(name);
  await page.keyboard.press("Enter");
};
const ends = (frame, words, timeout = 20_000) => frame.waitForSelector(`.status .ed-run:has-text("${words}")`, { timeout });

try {
  await check("switch off: no button, no key, no shell", async () => {
    const { page, frame } = await openFile("src/price.js", { settings: {}, fresh: true });
    await frame.focus(".cm-content");
    await page.keyboard.press("Shift+F9"); await page.keyboard.press("F9");
    await page.waitForTimeout(500);
    assert.equal(await frame.locator(".ed-run, .run-pick, .cm-run-line").count(), 0);
    assert.equal((await sessions()).length, 0);
    await page.close();
  });

  const { page, frame } = await openFile("src/price.js");
  await check("the list says what the project can run, with the whole command, and runs nothing", async () => {
    await frame.click('.status button:text-is("Run…")');
    await frame.waitForSelector(".run-pick:not([data-exit]) .run-res");
    const rows = await frame.locator(".run-res").evaluateAll((els) => els.map((el) => `${el.querySelector(".n").textContent} | ${el.querySelector(".c").firstChild.textContent}`));
    assert.deepEqual(rows, ["test | npm run test", "price.js | node src/price.js", "check | npm run check", "slow | npm run slow"]);
    assert.equal((await sessions()).length, 0);
    await snap(page, "runfix-list");
    await page.keyboard.press("Escape");
    assert.equal(await frame.locator(".run-pick:not([data-exit])").count(), 0);
  });

  await check("a failing test: the count in the bar, the errors by file, the lines marked", async () => {
    await pick(page, frame, "test");
    await ends(frame, "Failed: 2 errors");
    const rows = await frame.locator(".run-row").evaluateAll((els) => els.map((el) => `${el.querySelector(".m").textContent} | ${el.querySelector(".l").textContent}`));
    assert.deepEqual(rows, ["AssertionError: Expected values to be strictly equal: -500 !== 500 | Line 6", "AssertionError: Expected values to be strictly equal: '12.5' !== '12.50' | Line 10"]);
    const [s, ...more] = await sessions();
    assert.equal(more.length, 0);
    assert.equal(s.title, "npm run test");
    await snap(page, "runfix-failed-light");
  });

  await check("F8 opens the file at the first error and says it there, then the next, and round again", async () => {
    await frame.focus(".cm-content");
    await page.keyboard.press("F8");
    await frame.waitForSelector(".ed-run-says");
    assert.equal(await front(frame), "test/price.test.js");
    assert.match(await said(frame), /-500 !== 500/);
    assert.equal(await frame.locator(".cm-lineNumbers .cm-run-line").count(), 2);
    await snap(page, "runfix-at-error-light");
    await page.keyboard.press("F8");
    await frame.waitForFunction(() => document.querySelector(".cm-lineNumbers .cm-activeLineGutter")?.textContent === "10");
    await page.keyboard.press("F8");
    await frame.waitForFunction(() => document.querySelector(".cm-lineNumbers .cm-activeLineGutter")?.textContent === "6");
    await page.keyboard.press("Shift+F8");
    await frame.waitForFunction(() => document.querySelector(".cm-lineNumbers .cm-activeLineGutter")?.textContent === "10");
    await page.keyboard.press("Escape");
    assert.equal(await frame.locator(".ed-run-says").count(), 0);
  });

  await check("fixed without saving, F9 saves first, runs in the same Terminal tab and passes; the marks go", async () => {
    await frame.click('.tabs button.name:has-text("price.js") >> nth=0');
    const line = frame.locator('.cm-line:has-text("sum -=")');
    await line.click(); await page.keyboard.press("Home"); await page.keyboard.press("Shift+End");
    await page.keyboard.type("for (const item of items) sum += item.price * item.count;");
    const cents = frame.locator('.cm-line:has-text("toFixed(1)")');
    await cents.click(); await page.keyboard.press("Home"); await page.keyboard.press("Shift+End");
    await page.keyboard.type("export const euros = (cents) => (cents / 100).toFixed(2);");
    await page.keyboard.press("F9");
    await ends(frame, "Passed");
    assert.match(readFileSync(join(ws, "src/price.js"), "utf8"), /sum \+= .*[\s\S]*toFixed\(2\)/);
    assert.equal(await frame.locator(".run-row, .cm-run-line").count(), 0);
    assert.equal((await sessions()).length, 1);
    await snap(page, "runfix-passed");
  });

  await check("Run again each time I save: a save runs it, another edit fails it, one at a time", async () => {
    await frame.click('label:has-text("Run again each time I save")');
    const line = frame.locator('.cm-line:has-text("sum +=")');
    await line.click(); await page.keyboard.press("Home"); await page.keyboard.press("Shift+End");
    await page.keyboard.type("for (const item of items) sum -= item.price * item.count;");
    await page.keyboard.press("ControlOrMeta+s");
    await ends(frame, "Failed: 1 error");
    await page.keyboard.press("ControlOrMeta+z");
    await page.keyboard.press("ControlOrMeta+s");
    await ends(frame, "Passed");
    assert.equal((await sessions()).length, 1);
  });

  await check("a checker's own format, a warning beside an error, and marks that move with the text", async () => {
    writeFileSync(join(ws, "src/price.js"), PRICE);
    await frame.waitForSelector('.cm-line:has-text("sum -=")');
    await pick(page, frame, "check");
    await ends(frame, "Failed: 1 error");
    assert.equal(await frame.locator('.cm-lineNumbers .cm-run-line:text-is("4")').count(), 1);
    await frame.click('.cm-line:has-text("What a basket")');
    await page.keyboard.press("Home"); await page.keyboard.type("// Stalls"); await page.keyboard.press("Enter");
    assert.equal(await frame.locator('.cm-lineNumbers .cm-run-line:text-is("5")').count(), 1);
    await page.keyboard.press("F8");
    await frame.waitForSelector(".ed-run-says");
    assert.equal(await said(frame), "subtracts where it should add");
    await page.keyboard.press("F8");
    await frame.waitForSelector('.tabs [data-on="true"][title="src/stall.js"]');
    await frame.waitForSelector(".ed-run-says");
    assert.equal(await said(frame), "this list is never used");
    await snap(page, "runfix-two-files");
  });

  await check("a long one can be stopped, and its tab closed from Terminal is said", async () => {
    await pick(page, frame, "slow");
    await ends(frame, "Running");
    await page.waitForTimeout(1200);
    await snap(page, "runfix-running");
    await frame.click('.status button:text-is("Stop")');
    await ends(frame, "Stopped");
    await page.keyboard.press("F9");
    await ends(frame, "Running");
    const s = (await sessions()).find((x) => x.title === "npm run slow");
    await api("terminal.input.v1", { sessionId: s.id, data: "\x03" });
    await ends(frame, "Stopped");
    await page.keyboard.press("F9");
    await ends(frame, "Running");
    process.kill(s.pid, "SIGKILL"); // the shell itself, as closing its tab does
    await ends(frame, "Terminal tab closed");
    await snap(page, "runfix-closed");
  });

  await check("a command of your own that is not there: what it printed, and why", async () => {
    await pick(page, frame, "no-such-tool --all");
    await ends(frame, "Failed");
    assert.match(await frame.locator(".run-note").first().textContent(), /did not find that command/);
    await snap(page, "runfix-no-place");
  });

  await check("a file that changed on disk under unsaved edits: asked first, and nothing runs until the answer", async () => {
    await frame.click('.tabs [title="src/price.js"] button.name');
    await frame.click('.cm-line:has-text("let sum")');
    await page.keyboard.press("End"); await page.keyboard.type(" // mine");
    writeFileSync(join(ws, "src/price.js"), `${PRICE}// theirs\n`);
    await frame.waitForSelector('.ed-ext:has-text("changed on disk")');
    await pick(page, frame, "check");
    await frame.waitForSelector('[role="dialog"]:has-text("without your latest changes")');
    await snap(page, "runfix-ask");
    await page.keyboard.press("Escape");
    assert.match(readFileSync(join(ws, "src/price.js"), "utf8"), /theirs/);
    await pick(page, frame, "check");
    await frame.click('button:text-is("Run anyway")');
    await ends(frame, "Failed: 1 error");
    assert.match(readFileSync(join(ws, "src/price.js"), "utf8"), /theirs/);
    await frame.click('button:text-is("Discard draft and load disk version")');
    await frame.waitForSelector(".status .sb.saved");
  });
  await page.close();

  await check("dark, and narrow with the keyboard alone", async () => {
    writeFileSync(join(ws, "src/price.js"), PRICE);
    const a = await openFile("src/price.js", { theme: "dark", w: 1100 });
    await pick(a.page, a.frame, "check"); await ends(a.frame, "Failed: 1 error");
    await a.page.keyboard.press("F8"); await a.frame.waitForSelector(".ed-run-says");
    await snap(a.page, "runfix-dark");
    await a.page.close();
    const b = await openFile("src/price.js", { w: 420 });
    await b.page.keyboard.press("Shift+F9"); await b.frame.waitForSelector(".run-pick:not([data-exit]) .run-res");
    await snap(b.page, "runfix-list-narrow");
    await b.page.keyboard.type("npm test"); await b.page.keyboard.press("Enter"); await b.frame.waitForSelector('.run-panel h2:has-text("Failed")', { timeout: 20_000 }); // the open results say it, the bar does not say it again
    await snap(b.page, "runfix-narrow");
    await b.page.keyboard.press("F8"); await b.frame.waitForSelector(".ed-run-says");
    await snap(b.page, "runfix-narrow-error");
    await b.page.close();
  });

  // In Mini's own window, where a view of another app can really open.
  const put = async (path, body) => { const r = await fetch(`${host.url}/api/v1${path}`, { method: "PUT", headers: { authorization: `Bearer ${host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify(body) }); assert.ok(r.ok, `${path}: ${r.status} ${await r.text()}`); };
  await check("in Mini itself: Show in Terminal opens the very tab it ran in", async () => {
    await put(`/apps/${APP}/settings`, on);
    const { page, frame } = await t.open(APP, { w: 1300, h: 760, shell: "Editor" });
    await frame.waitForSelector('.status button:text-is("Run…")');
    await frame.click(".cm-content"); // the files of last time are back; the keyboard is in the view once the person has pressed there
    await pick(page, frame, "check");
    await ends(frame, "Failed: 1 error");
    await frame.click('.run-panel button[aria-label="Show in Terminal"], .run-panel button:has-text("Show in Terminal")');
    let term;
    for (let i = 0; i < 60 && !term; i++) { await page.waitForTimeout(250); term = page.frames().find((f) => f.url().includes("/apps/dev.mini.terminal/") && new URL(f.url()).searchParams.get("view") === "main"); }
    assert.ok(term, "Terminal opened");
    await term.waitForSelector('[role="tab"][aria-selected="true"]:has-text("npm run check")');
    await page.waitForTimeout(800);
    await snap(page, "runfix-in-mini");
    await page.close();
  });
  await check("with Terminal turned off: said in the list, with the way to put it right", async () => {
    const r = await fetch(`${host.url}/api/v1/apps/dev.mini.terminal/disable`, { method: "POST", headers: { authorization: `Bearer ${host.shellToken}`, "content-type": "application/json" }, body: "{}" });
    assert.ok(r.ok, String(r.status));
    const { page, frame } = await openFile("src/stall.js");
    await page.keyboard.press("Shift+F9");
    await frame.waitForSelector('.run-pick :text("Terminal is not installed, or it is turned off.")');
    await snap(page, "runfix-no-terminal");
    await page.keyboard.type("npm test"); await page.keyboard.press("Enter");
    await page.waitForTimeout(300);
    assert.equal(await frame.locator(".run-pick:not([data-exit])").count(), 1);
    await page.close();
  });
} finally { await t.close(); }
// Mini's own page preloads a stylesheet its frames do not use, and answers 409 to what two windows ask at once; the folder is not in git, which git says with a 404: none is this lab's.
done(t.errors.filter((e) => !/was preloaded using link preload|A preload for|409 \(Conflict\)|status of 404/.test(e)));
