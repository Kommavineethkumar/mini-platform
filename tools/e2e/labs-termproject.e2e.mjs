// Terminal Labs "Run a project's scripts" (labsScripts, the plain list) and "Your project's commands" (labsProject) against a running host: a small Node project with real tests, real shells,
// real file watches. Also the one line after a failure with every lab that offers something there. `--binary` is needed.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check as plain, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.terminal", KEY = "Control+Shift+J";
// A home of its own, so the shell's prompt is a plain one on every machine and nobody's own set-up is read.
const HOME = mkdtempSync(join(tmpdir(), "mini-project-home-"));
for (const f of [".bashrc", ".bash_profile"]) writeFileSync(join(HOME, f), "PS1='\\W $ '\nHISTFILE=\n");
Object.assign(process.env, { HOME, SHELL: "/bin/bash" });
const t = await setup();
if (!t.host.install) { await t.close(); throw new Error("labs-termproject needs the real host: pass --binary target/debug/mini"); }
const W = t.host.workspace, SHOP = join(W, "shop"), at = (...p) => join(SHOP, ...p);
const file = (p, text) => { mkdirSync(join(SHOP, p, ".."), { recursive: true }); writeFileSync(at(p), text); };
const GOOD = "export const total = (items) => items.reduce((sum, i) => sum + i.price * i.count, 0);\nexport const euros = (cents) => (cents / 100).toFixed(2);\n", BAD = GOOD.replace("sum + i", "sum - i").replace("toFixed(2)", "toFixed(1)");
file("package.json", `${JSON.stringify({ name: "shop", private: true, type: "module", workspaces: ["packages/*"], scripts: { build: "node tools/build.js", test: "node --test", "test:slow": "node tools/slow.js", deploy: "echo sent", check: "node tools/check.js", loop: "node tools/loop.js" } }, null, 2)}\n`);
file("package-lock.json", "{}\n");
file("src/price.js", GOOD);
file("test/price.test.js", `import assert from "node:assert/strict";
import { describe, it, test } from "node:test";
import { euros, total } from "../src/price.js";

test("adds up the basket", () => {
  assert.equal(total([{ price: 250, count: 2 }]), 500);
});
describe("euros", () => {
  it("writes two digits", () => {
    assert.equal(euros(1250), "12.50");
  });
});
${Array.from({ length: 12 }, (_, i) => `test("holds ${i + 1} things", () => {});`).join("\n")}
`);
file("tools/build.js", 'console.log("built");\n');
file("tools/slow.js", 'console.log("waiting"); setTimeout(() => {}, 60_000);\n');
file("tools/loop.js", 'import { writeFileSync } from "node:fs"; writeFileSync("src/made.js", `export default ${Date.now()};\\n`);\n');
file("tools/check.js", 'for (let i = 1; i <= 3; i++) console.log(`src/price.js:${i}:5: error: this name is never used (${i})`);\nprocess.exit(1);\n');
file("Makefile", "docs: ## write the docs\n\techo docs\n");
file("justfile", "# tag it\ntag version:\n    echo {{version}}\n");
file("compose.yaml", "services:\n  db:\n    image: postgres\n  mail:\n    image: mailhog\n");
file("packages/ui/package.json", `${JSON.stringify({ name: "ui", scripts: { test: "echo ui tests", lint: "echo ui lint" } })}\n`);
mkdirSync(join(W, "plain"), { recursive: true });

const screen = (f) => f.evaluate(() => [...document.querySelectorAll(".pane-term:not(.hidden) .xterm-rows")].map((p) => [...p.children].map((r) => r.textContent.replace(/\u00a0/g, " ").trimEnd()).join("\n")).join("\n=====\n"));
const until = async (what, fn, ms = 10_000) => { const end = Date.now() + ms; let last; for (;;) { last = await fn().catch((e) => String(e)); if (last === true) return; if (Date.now() > end) throw new Error(`${what}: ${JSON.stringify(last)?.slice(0, 1500)}`); await new Promise((r) => setTimeout(r, 80)); } };
const shows = (f, text) => until(`the screen shows ${text}`, async () => { const s = await screen(f); return s.includes(text) || s; });
let now = null, used = false;
/** Every answer that was a refusal: only a folder outside the workspace may get one. */
const bad = [];
const start = async ({ settings = {}, folder = "shop", ...rest } = {}) => {
  const o = await t.open(APP, { w: 1100, h: 620, onPage: (p) => p.on("response", (r) => { if (r.status() >= 400) bad.push(`${r.status()} ${r.url().replace(t.host.url, "")} ${(r.request().postData() ?? "").slice(0, 200)}`); }), ...rest, settings: { labsProject: true, renderer: "dom", ...settings } });
  now = o;
  const fresh = o.frame.getByRole("button", { name: "New session" });
  await o.frame.locator(".xterm-rows").first().or(fresh.first()).first().waitFor();
  // A tab of its own, whatever an earlier check left.
  if (used) { await o.frame.getByRole("button", { name: /^New tab \(/ }).click(); await o.page.waitForTimeout(500); }
  used = true;
  await until("a prompt", async () => /\$ ?$/m.test(await screen(o.frame)) || await screen(o.frame));
  await o.frame.locator(".pane-term:not(.hidden)").first().click();
  if (folder) { await run(o, `cd ${join(W, folder)} && clear`); await until("the folder", async () => (await screen(o.frame)).startsWith(`${folder.split("/").pop()} $`)); }
  return o;
};
const run = async (o, line) => { await o.page.keyboard.type(line); await o.page.keyboard.press("Enter"); };
const finish = async () => {
  const o = now;
  if (!o) return;
  now = null;
  const panes = o.frame.locator(".srow, .pane-term");
  for (let i = 0; i < 4 && await panes.count(); i++) { await o.frame.locator(".pane-term:not(.hidden)").first().click({ position: { x: 5, y: 5 } }).catch(() => {}); await o.page.keyboard.press("Control+Shift+W"); await o.page.waitForTimeout(250); }
  await o.page.close();
};
const only = process.env.ONLY ? new RegExp(process.env.ONLY, "i") : null;
const check = async (name, fn) => { if (only && !only.test(name)) return; await plain(name, async () => { try { await fn(); } catch (e) { if (now) await now.page.screenshot({ path: "/tmp/project/failed.png" }).catch(() => {}); throw e; } finally { await finish(); } }); };
const pick = (f) => f.locator(".projpick"), rows = (f) => pick(f).locator(".prow"), foot = (f) => f.locator(".pane-term:not(.hidden) .after-line");
const names = (f) => rows(f).evaluateAll((els) => els.map((el) => `${el.querySelector(".n").textContent} | ${el.querySelector(".cmd").textContent}`));
const open = async (o) => { await o.page.keyboard.press(KEY); await rows(o.frame).first().waitFor(); };
const says = (f, re) => until(`the line says ${re}`, async () => { const s = await foot(f).textContent({ timeout: 300 }); return re.test(s) || s; }, 15_000);

try {
  await t.host.install(APP);

  await check("off: no button, no key, no line", async () => {
    const o = await start({ settings: { labsProject: false } });
    await run(o, "npm test");
    await shows(o.frame, "pass 14");
    await o.page.keyboard.press(KEY);
    await o.page.waitForTimeout(500);
    assert.equal(await o.frame.locator(".projpick, .project-run, .after-line").count(), 0);
  });

  await check("the list: what the project can run, nothing runs, and Enter runs the one that is picked", async () => {
    const o = await start(), { page, frame } = o;
    await frame.getByRole("button", { name: "Run a script of shop" }).waitFor();
    await snap(page, "bar-light");
    await open(o);
    const all = await names(frame);
    assert.deepEqual(all.slice(0, 4), ["test | npm run test", "check | npm run check", "build | npm run build", "test:slow | npm run test:slow"]);
    assert.ok(all.includes("docs | make docs") && all.includes("tag | just tag") && all.includes("up db | docker compose up db") && all.includes("lint | (cd packages/ui && npm run lint)"), JSON.stringify(all));
    await snap(page, "list-light");
    await page.keyboard.type("test holds 1");
    assert.deepEqual((await names(frame))[0], "test | npm run test -- holds 1");
    await page.keyboard.press("Escape");
    assert.equal((await screen(frame)).trim(), "shop $", "nothing ran");
    await open(o);
    await page.keyboard.type("buil");
    await page.keyboard.press("Enter");
    await shows(frame, "\nbuilt\n");
    await run(o, "npm test");
    await says(frame, /^14 passed, [\d.]+ s/);
    await snap(page, "passed-light");
    await open(o);
    assert.deepEqual((await names(frame)).slice(0, 2), ["test | npm run test", "build | npm run build"]);
    assert.match(await rows(frame).first().textContent(), /Passed just now, [\d.]+ s/);
    // Kept on the bar.
    await rows(frame).first().getByRole("button", { name: "Keep test in the bar" }).focus(); await page.keyboard.press("Enter");
    await frame.locator(".project-pin").waitFor();
    await snap(page, "list-ran-light");
    await page.keyboard.press("Escape");
    await frame.locator(".project-pin").click();
    await foot(frame).waitFor({ state: "detached" });
    await says(frame, /^14 passed/);
  });

  await check("the plain list alone: from More, runs in place, says how it went, and there is nothing else", async () => {
    const o = await start({ settings: { labsProject: false, labsScripts: true } }), { page, frame } = o;
    await run(o, "npm test");
    await until("the end", async () => { const s = await screen(frame); return /pass 14[\s\S]*shop \$ ?$/.test(s) || s; });
    assert.equal(await frame.locator(".project-run, .after-line").count(), 0);
    await frame.getByRole("button", { name: "More", exact: true }).click();
    await frame.getByRole("menuitem", { name: "Run a script…" }).click();
    await rows(frame).first().waitFor();
    assert.match(await rows(frame).first().textContent(), /^test.*Passed just now/);
    assert.equal(await pick(frame).locator(".pwatch, .ppin").count(), 0);
    await snap(page, "plain-light");
    await page.keyboard.type("build");
    await page.keyboard.press("Enter");
    await shows(frame, "\nbuilt\n");
  });

  await check("Alt+Enter puts it at the prompt, Ctrl+Enter runs it in a pane beside, a folder below works", async () => {
    const o = await start(), { page, frame } = o;
    await open(o);
    await page.keyboard.type("build --fast");
    await page.keyboard.press("Alt+Enter");
    await shows(frame, "$ npm run build -- --fast");
    await page.waitForTimeout(400);
    assert.ok(!(await screen(frame)).includes("built"), "not run");
    await page.keyboard.press("Control+c");
    await page.waitForTimeout(500); // the shell drops what is typed while it handles Ctrl+C
    await run(o, "cd src");
    await shows(frame, "src $");
    await open(o);
    await page.keyboard.type("docs");
    assert.deepEqual(await names(frame), ["docs | (cd .. && make docs)"]);
    await page.keyboard.press("Control+Enter");
    await until("a second pane that ran it", async () => { const s = await screen(frame); return (s.includes("=====") && /echo docs\n?docs/.test(s)) || s; }, 15_000);
    await snap(page, "beside-light");
  });

  await check("failed tests: counted, listed with their message and line, and one run by itself", async () => {
    file("src/price.js", BAD);
    const o = await start(), { page, frame } = o;
    await run(o, "npm test");
    await says(frame, /12 passed, 2 failed, [\d.]+ s/);
    await snap(page, "failed-light");
    await foot(frame).getByRole("button", { name: "Show the 2 failed tests" }).click();
    const list = frame.locator('.spanel[aria-label="Failed tests"]');
    await list.waitFor();
    assert.match(await list.textContent(), /adds up the basket.*-500 !== 500.*test\/price\.test\.js, line 6.*writes two digits.*'12\.5' !== '12\.50'/s);
    await snap(page, "tests-light");
    assert.match(await list.getByRole("button", { name: "Run only writes two digits" }).getAttribute("title"), /node --test --test-name-pattern='writes two digits\$' test\/price\.test\.js$/);
    await list.getByRole("button", { name: "Run only writes two digits" }).click();
    await says(frame, /^1 failed/);
    assert.equal(await list.locator(".spanel-rows > li").count(), 2, "the list stays");
    file("src/price.js", GOOD);
    await list.getByRole("button", { name: "Run only writes two digits" }).click();
    await list.getByRole("img", { name: "Passed when it ran alone" }).waitFor();
    await snap(page, "tests-one-passed-light");
  });

  await check("runs again when a file changes, one at a time, says how it went, and stops when the person types", async () => {
    file("src/price.js", GOOD);
    const o = await start(), { page, frame } = o;
    await open(o);
    await page.keyboard.type("test");
    await frame.getByRole("checkbox", { name: "Run it again when a file changes" }).click();
    await snap(page, "watch-tick-light");
    await rows(frame).first().click();
    await says(frame, /Watching, last passed \d/);
    await snap(page, "watching-light");
    file("src/price.js", BAD);
    await says(frame, /12 passed, 2 failed.*Watching/);
    await snap(page, "watching-failed-light");
    file("node_modules/x/index.js", "1\n"); file("src/notes.log", "1\n");
    await page.waitForTimeout(1500);
    file("src/price.js", GOOD);
    await says(frame, /Watching, last passed/);
    await page.keyboard.type("e");
    await foot(frame).waitFor({ state: "detached", timeout: 12_000 });
    await shows(frame, "$ e");
    const was = await screen(frame);
    file("src/price.js", BAD);
    await page.waitForTimeout(1500);
    assert.equal(await screen(frame), was, "nothing runs any more");
    file("src/price.js", GOOD);
  });

  await check("a command that writes its own files stops by itself, and one that sends something is never watched", async () => {
    const o = await start(), { page, frame } = o;
    await open(o);
    await page.keyboard.type("deploy");
    await frame.getByRole("checkbox", { name: "Run it again when a file changes" }).click();
    await pick(frame).getByText(/only runs when you press/).waitFor();
    await snap(page, "watch-no-light");
    await page.keyboard.press("Escape");
    await open(o);
    await page.keyboard.type("loop");
    await frame.getByRole("checkbox", { name: "Run it again when a file changes" }).click();
    await rows(frame).first().click();
    await foot(frame).waitFor();
    await foot(frame).waitFor({ state: "detached", timeout: 25_000 });
    assert.ok(await frame.locator(".run-rule").count() >= 1, "a line between the runs");
    await snap(page, "loop-ended-light");
    const made = () => statSync(at("src/made.js")).mtimeMs, was = made();
    await page.waitForTimeout(2000);
    assert.equal(made(), was, "it no longer runs");
  });

  await check("every lab on: one line, three buttons and a menu, no second buttons above", async () => {
    file("src/price.js", BAD);
    const o = await start({ settings: { labsAfterFail: true, labsSayIt: true, labsOpenErrors: true } }), { page, frame } = o;
    await run(o, "npm run check");
    await says(frame, /3 errors/);
    await snap(page, "all-failed-light");
    assert.deepEqual(await foot(frame).getByRole("button").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")).filter((l) => !l.endsWith("Show where it started"))), ["3 errors. Open the first one", "Show all of them in a list", "What went wrong?", "Run again", "More for this command", "Close"]);
    assert.equal(await frame.locator(".tabs").getByRole("button", { name: /What went wrong|errors to open/ }).count(), 0);
    await foot(frame).getByRole("button", { name: "More for this command" }).click();
    await snap(page, "all-menu-light");
    await page.keyboard.press("Escape");
    await foot(frame).getByRole("button", { name: "Show all of them in a list" }).click();
    await frame.locator('.spanel[aria-label="Errors to open"]').waitFor();
    await frame.getByRole("button", { name: "Close errors to open" }).click();
    await foot(frame).getByRole("button", { name: "What went wrong?" }).click();
    await frame.locator('.say[aria-label="What went wrong"]').waitFor();
    await snap(page, "all-wrong-light");
    await page.keyboard.press("Escape");
    await foot(frame).getByRole("button", { name: "Close" }).click();
    await frame.locator(".tabs").getByRole("button", { name: "What went wrong?" }).waitFor();
    await frame.locator(".tabs").getByRole("button", { name: "3 errors to open" }).waitFor();
    await run(o, "npm test");
    await says(frame, /12 passed, 2 failed/);
    await snap(page, "all-tests-light");
    file("src/price.js", GOOD);
    await page.keyboard.press("Control+Shift+Y");
    await says(frame, /14 passed.*Fixed: passed after 2 tries/);
  });

  await check("narrow and dark, two panes, and the keyboard only", async () => {
    file("src/price.js", BAD);
    const o = await start({ w: 420, h: 560, theme: "dark", settings: { labsAfterFail: true, labsSayIt: true, labsOpenErrors: true } }), { page, frame } = o;
    await snap(page, "narrow-bar-dark");
    await open(o);
    await snap(page, "narrow-list-dark");
    await page.keyboard.type("test");
    await page.keyboard.press("Enter");
    await says(frame, /12 passed, 2 failed/);
    await snap(page, "narrow-failed-dark");
    await page.keyboard.press("Control+Shift+X"); // to the tabs; Tab goes on from there
    for (let i = 0; i < 14; i++) { await page.keyboard.press("Tab"); if (await frame.evaluate(() => document.activeElement?.getAttribute("aria-label") === "Show the 2 failed tests")) break; }
    await page.keyboard.press("Enter");
    await frame.locator('.spanel[aria-label="Failed tests"]').waitFor();
    await snap(page, "narrow-tests-dark");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+Shift+D");
    await until("a second prompt", async () => (await screen(frame)).split("=====").every((s) => s.trim()) && (await screen(frame)).includes("====="));
    await page.waitForTimeout(500);
    await snap(page, "narrow-split-dark");
    file("src/price.js", GOOD);
  });

  await check("dark and wide: the list and a watched failure", async () => {
    const o = await start({ theme: "dark" }), { page, frame } = o;
    await open(o);
    await snap(page, "list-dark");
    await page.keyboard.press("Escape");
    file("src/price.js", BAD);
    await run(o, "npm test");
    await says(frame, /2 failed/);
    await foot(frame).getByRole("button", { name: "More for this command" }).click();
    await snap(page, "foot-menu-dark");
    await frame.getByRole("menuitem", { name: /Run it again when a file changes/ }).click();
    await says(frame, /Watching/);
    await snap(page, "watching-failed-dark");
    await foot(frame).getByRole("button", { name: "Stop watching" }).click();
    await until("stopped", async () => !/Watching/.test(await foot(frame).textContent()));
    file("src/price.js", GOOD);
  });

  await check("no project, outside the workspace, and a program that is running", async () => {
    const o = await start({ folder: "plain" }), { page, frame } = o;
    await page.waitForTimeout(500);
    assert.equal(await frame.locator(".project-run").count(), 0);
    await page.keyboard.press(KEY);
    await pick(frame).getByText("No scripts here yet").waitFor();
    await snap(page, "none-light");
    await page.keyboard.press("Escape");
    await run(o, "cd /tmp && clear");
    await page.waitForTimeout(500);
    await page.keyboard.press(KEY);
    await pick(frame).getByText(/outside your workspace folder/).first().waitFor();
    await snap(page, "outside-light");
    await page.keyboard.press("Escape");
    await run(o, `cd ${SHOP} && clear`);
    await frame.locator(".project-run").waitFor();
    await run(o, "npm run test:slow");
    await shows(frame, "waiting");
    assert.equal(await frame.locator(".project-run").count(), 0, "no button while something runs");
    await page.keyboard.press(KEY);
    await rows(frame).first().waitFor();
    await pick(frame).getByText("A program is running here. The script runs in a new tab.").waitFor();
    await snap(page, "busy-light");
    await page.keyboard.type("build");
    await page.keyboard.press("Enter");
    await until("it ran in a tab of its own, in the project's folder", async () => { const s = await screen(frame); return !s.includes("waiting") && /shop \$ npm run build[\s\S]*built/.test(s) || s; }, 15_000);
  });
} finally {
  await t.close();
  rmSync(HOME, { recursive: true, force: true });
}
// Closing a session asks for a shell that is gone already, and /tmp is outside the workspace. Anything else would be a call that should not be made.
const odd = bad.filter((x) => !/host\.pty\/kill/.test(x) && !/^403 .*host\.fs\/list .*"\/tmp"/.test(x));
done([...t.errors.filter((e) => !/Failed to load resource/.test(e)), ...odd]);
