// Terminal Labs "A card for the last command" (labsRunCard) against the real host, with a real shell and the real Files, Tables and
// Notes: a table a script printed is opened in Tables and read there, a run goes to Notes' own sheet, a failure, a covered secret, a run
// that goes on, and the lab off. `--binary` is needed: the fake dev host has no shells.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check as plain, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.terminal", KEY = "ghp_abcdefghijklmnopqrstuvwxyz0123456789", ON = { labsRunCard: true, renderer: "dom" };
// A home of its own, so the prompt is the same on every machine and nobody's own set-up is read.
const HOME = mkdtempSync(join(tmpdir(), "mini-runcard-home-"));
for (const f of [".bashrc", ".bash_profile"]) writeFileSync(join(HOME, f), "PS1='shop $ '\nHISTFILE=\n");
Object.assign(process.env, { HOME, SHELL: "/bin/bash" });
const t = await setup();
if (!t.host.install) { await t.close(); throw new Error("labs-runcard needs the real host: pass --binary target/debug/mini"); }
const W = t.host.workspace;

const BOXES = `CONTAINER ID   IMAGE                COMMAND                  CREATED         STATUS                     PORTS                    NAMES
3f2a9c1b7d4e   nginx:1.27           "/docker-entrypoint.…"   2 hours ago     Up 2 hours                 0.0.0.0:8080->80/tcp     web
9be01c77aa52   postgres:17-alpine   "docker-entrypoint.s…"   2 hours ago     Up 2 hours (healthy)       5432/tcp                 db
c0ffee254b91   shop-worker          "node worker.js"         3 minutes ago   Exited (1) 2 minutes ago                            worker
77d1e0a9b3c5   redis:8              "docker-entrypoint.s…"   2 hours ago     Up 2 hours                 6379/tcp                 cache
`;
writeFileSync(join(W, "boxes.txt"), BOXES);
writeFileSync(join(W, "boxes"), "echo 'Looking at this computer'\ncat boxes.txt\necho 'Done.'\n");
writeFileSync(join(W, "stalls"), `cat <<'END'\n[\n  { "stall": "Bread", "open": true, "sales": 1240 },\n  { "stall": "Honey", "open": false, "sales": 310 }\n]\nEND\n`);
writeFileSync(join(W, "check"), "echo '  ok   adds up the basket'\necho '  FAIL price with tax: expected 119, got 100'\necho '1 failed, 1 passed'\nexit 1\n");
writeFileSync(join(W, "keys"), `printf 'name\\ttoken\\n'\nprintf 'a very long name for one\\t${KEY}\\n'\nprintf 'tom\\t${KEY}\\n'\n`);
writeFileSync(join(W, "wait"), "echo waiting\nsleep 4\necho over\n");

const screen = (f) => f.evaluate(() => [...document.querySelectorAll(".pane-term:not(.hidden) .xterm-rows > div")].map((r) => r.textContent.replace(/\u00a0/g, " ").trimEnd()).join("\n"));
const until = async (what, fn, ms = 10_000) => { const end = Date.now() + ms; let last; for (;;) { last = await fn().catch((e) => String(e)); if (last === true) return; if (Date.now() > end) throw new Error(`${what}: ${JSON.stringify(last)?.slice(0, 1500)}`); await new Promise((r) => setTimeout(r, 80)); } };
let now = null;
const ready = async (o) => {
  now = o;
  const fresh = o.frame.getByRole("button", { name: "New session" });
  await o.frame.locator(".xterm-rows").first().or(fresh.first()).first().waitFor();
  if (await fresh.count()) await fresh.first().click();
  await o.frame.locator(".pane-term:not(.hidden) .xterm-rows").first().waitFor();
  // The shell of the check before can still be ending: leave it, and take a new one.
  await o.page.waitForTimeout(400);
  for (let i = 0; i < 4 && /process exited/.test(await screen(o.frame).catch(() => "")); i++) { await o.frame.getByRole("button", { name: /^New (tab|session|terminal)/ }).first().click(); await o.page.waitForTimeout(600); }
  await until("a prompt", async () => /[$#] ?$/m.test(await screen(o.frame)) || await screen(o.frame));
  await o.frame.locator(".pane-term:visible").first().click();
  return o;
};
const start = async ({ settings = ON, ...rest } = {}) => ready(await t.open(APP, { w: 1000, h: 600, ...rest, settings }));
const pill = (f) => f.locator(".cmdpill"), card = (f) => f.getByRole("dialog", { name: "About the last command" });
const run = async (o, line, ends = /Done|Failed|Stopped/) => {
  const prompts = (sc) => sc.split("\n").filter((l) => l.startsWith("shop $")).length, before = prompts(await screen(o.frame));
  await until("the terminal has the keyboard", () => o.frame.evaluate(() => document.activeElement.classList.contains("xterm-helper-textarea")));
  // A window that has only just come up can miss the first letters: read them back before Enter, and type once more if one is gone.
  await o.page.keyboard.type(line);
  await o.page.waitForTimeout(150);
  if (!(await screen(o.frame)).trimEnd().endsWith(`$ ${line}`)) { await o.page.keyboard.press("Control+u"); await o.page.keyboard.type(line); await o.page.waitForTimeout(150); }
  await o.page.keyboard.press("Enter");
  await until(`“${line}” began`, async () => { const sc = await screen(o.frame); return prompts(sc) > before || !sc.trimEnd().endsWith(`$ ${line}`) || sc; });
  await until(`“${line}” ended`, async () => { const s = await pill(o.frame).textContent().catch(() => ""), sc = await screen(o.frame); return (ends.test(s) && sc.trimEnd().split("\n").at(-1).trimEnd().endsWith("$")) || `${s} ${sc}`; });
};
/** Pressed once more when a slow machine gave the keyboard back to the pane, which closes the card, after the first press. */
const opened = async (o) => { await pill(o.frame).click(); await card(o.frame).waitFor({ timeout: 3000 }).catch(async () => { await pill(o.frame).click(); await card(o.frame).waitFor(); }); };
/** The buttons, once those that wait for the list of other apps are there. */
const shows = (f, want) => until(`the buttons ${want}`, async () => { const got = await names(f); return JSON.stringify(got.slice(0, want.length)) === JSON.stringify(want) || got; });
const names = (f) => card(f).getByRole("button").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? e.textContent));
const files = () => readdirSync(W).filter((n) => n.endsWith(".csv"));
const sessions = async () => { const r = await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action: "terminal.sessions.v1", input: {} }) }); return (await r.json()).output?.sessions ?? []; };
const finish = async () => {
  const o = now;
  if (!o) return;
  now = null;
  const panes = o.frame.locator(".srow, .pane-term");
  await o.page.keyboard.press("Escape");
  for (let i = 0; i < 12 && ((await panes.count()) || (await sessions()).length); i++) { await o.frame.locator(".pane-term:visible").first().click({ position: { x: 5, y: 5 }, timeout: 1500 }).catch(() => {}); await o.page.keyboard.press("Control+Shift+W"); await o.page.waitForTimeout(800); }
  await o.page.close();
};
const check = (name, fn) => plain(name, async () => { try { await fn(); } finally { await finish(); } });

try {
  await t.host.install(APP);
  await check("off: the pill shows where the command started, and there is no card and no row", async () => {
    const o = await start({ settings: { renderer: "dom" } });
    await run(o, "bash ./boxes");
    await pill(o.frame).click();
    await o.page.waitForTimeout(400);
    assert.equal(await card(o.frame).count(), 0);
    await o.frame.getByRole("button", { name: "More", exact: true }).click();
    assert.equal(await o.frame.getByRole("menuitem", { name: /About the last/ }).count(), 0);
  });

  await check("with no other app here: a look at the table, a copy for any spreadsheet, and nothing that cannot work", async () => {
    const o = await start();
    await run(o, "bash ./boxes");
    await opened(o);
    assert.deepEqual(await names(o.frame), ["Show where it started", "Copy as a table", "Run again"]);
    assert.match(await card(o.frame).textContent(), /4 rows, 7 columns/);
    await snap(o.page, "alone");
    await o.page.keyboard.press("Escape");
    await card(o.frame).waitFor({ state: "detached" });
    await until("the pane has the keyboard", () => o.frame.evaluate(() => document.activeElement.classList.contains("xterm-helper-textarea")));
    await o.page.keyboard.type("echo back");
    await until("the terminal has the keyboard again", async () => (await screen(o.frame)).includes("$ echo back"));
    await o.page.keyboard.press("Control+c");
  });

  for (const app of ["dev.mini.files", "dev.mini.tables", "dev.mini.notes"]) await t.host.install(app);

  for (const theme of ["light", "dark"]) for (const [size, w, h] of [["wide", 1000, 560], ["dock", 380, 560]]) await check(`the card in ${theme}, ${size}: a table, a list, a failure, a run that goes on`, async () => {
    const o = await start({ theme, w, h, ...(size === "dock" ? { slot: "dock" } : {}) }), { page, frame } = o, at = `${size}-${theme}`;
    await run(o, "bash ./boxes");
    await opened(o);
    await shows(frame, ["Show where it started", "Copy as a table", "Open in Tables"]);
    assert.equal(await frame.evaluate(() => document.activeElement.textContent), "Open in Tables");
    const box = await card(frame).boundingBox(), view = await page.locator("#frame").boundingBox();
    assert.ok(box.x >= view.x && box.x + box.width <= view.x + view.width, "all of the card is in sight");
    await snap(page, `${at}-table`);
    await page.keyboard.press("Escape");
    await run(o, "echo hello");
    await opened(o);
    await shows(frame, ["Show where it started", "Run again", "Save to Notes"]);
    await snap(page, `${at}-plain`);
    await page.keyboard.press("Escape");
    await run(o, "bash ./check");
    await opened(o);
    await shows(frame, ["Show where it started", "Ask the Agent"]);
    await snap(page, `${at}-failed`);
    await page.keyboard.press("Escape");
    if (size === "dock") return;
    await until("the terminal has the keyboard", () => frame.evaluate(() => document.activeElement.classList.contains("xterm-helper-textarea")));
    await page.keyboard.type("bash ./wait"); await page.keyboard.press("Enter");
    await until("it runs", async () => /Running/.test(await pill(frame).textContent()));
    await opened(o);
    assert.deepEqual(await names(frame), ["Show where it started"]);
    await snap(page, `${at}-running`);
    await card(frame).getByText("Done").and(frame.locator(":not(.sr-only)")).waitFor({ timeout: 8000 });
    assert.equal((await names(frame))[1], "Run again");
  });

  await check("from More, a JSON list, and a command the shell was told not to keep", async () => {
    const o = await start(), { page, frame } = o;
    await run(o, "bash ./stalls");
    await frame.getByRole("button", { name: "More", exact: true }).click();
    await snap(page, "more");
    await frame.getByRole("menuitem", { name: /About the last command/ }).click();
    await card(frame).waitFor();
    assert.match(await card(frame).textContent(), /Bread.*1240.*2 rows, 3 columns/s);
    await snap(page, "json");
    await page.keyboard.press("Escape");
    await run(o, `echo TOKEN=${KEY}`);
    await opened(o);
    assert.doesNotMatch(await card(frame).textContent(), /ghp_/);
    await snap(page, "untold");
  });

  // From here in Mini's own window, where the other apps really open.
  const put = async (path, body) => { const r = await fetch(`${t.host.url}/api/v1${path}`, { method: "PUT", headers: { authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify(body) }); assert.ok(r.ok, `${path}: ${r.status} ${await r.text()}`); };
  await put(`/apps/${APP}/settings`, ON);
  const viewOf = async (page, app, view) => { let f; await until(`${app} opened`, async () => { f = page.frames().find((x) => x.url().includes(`/apps/${app}/`) && new URL(x.url()).searchParams.get("view") === view); return !!f; }); return f; };

  await check("Open in Tables: a new file with a plain name, every cell in Tables, and never written over", async () => {
    const o = await ready(await t.open(APP, { w: 1300, h: 760, shell: "Terminal" })), { page, frame } = o;
    await run(o, "bash ./boxes");
    await opened(o);
    await snap(page, "mini-card");
    await card(frame).getByRole("button", { name: "Open in Tables" }).click();
    const tables = await viewOf(page, "dev.mini.tables", "main");
    await tables.getByText("postgres:17-alpine").first().waitFor();
    const [name] = files();
    assert.match(name, /^bash boxes, .*\d+\.\d\d.*\.csv$/);
    for (const text of ["CONTAINER ID", "0.0.0.0:8080->80/tcp", "Exited (1) 2 minutes ago", "worker"]) await tables.getByText(text, { exact: true }).first().waitFor();
    assert.equal(readFileSync(join(W, name), "utf8").split("\r\n")[3], 'c0ffee254b91,shop-worker,"""node worker.js""",3 minutes ago,Exited (1) 2 minutes ago,,worker');
    await snap(page, "mini-tables");
    const kept = readFileSync(join(W, name), "utf8");
    await page.getByRole("button", { name: /^Terminal/ }).first().click(); // Tables stands where Terminal was
    await frame.locator(".pane-term:visible").first().click();
    await page.waitForTimeout(500); // the pane that comes back takes the keyboard, which would close a card opened that same moment
    await opened(o);
    await card(frame).getByRole("button", { name: "Open in Tables" }).click();
    await until("a second file", async () => files().length === 2);
    assert.ok(files().includes(name.replace(".csv", " 2.csv")));
    assert.equal(readFileSync(join(W, name), "utf8"), kept);
  });

  await check("a secret in a table with tabs is covered in the file", async () => {
    const o = await ready(await t.open(APP, { w: 1300, h: 760, shell: "Terminal" })), { page, frame } = o, before = files();
    await run(o, "bash ./keys");
    await opened(o);
    assert.doesNotMatch(await card(frame).textContent(), /ghp_/);
    await card(frame).getByRole("button", { name: "Open in Tables" }).click();
    await until("the file", async () => files().length === before.length + 1);
    const text = readFileSync(join(W, files().find((n) => !before.includes(n))), "utf8");
    assert.equal(text, "\ufeffname,token\r\na very long name for one,<covered>\r\ntom,<covered>\r\n");
    await snap(page, "mini-secret");
  });

  await check("Save to Notes opens Notes' own sheet, and nothing is kept before Save there", async () => {
    const o = await ready(await t.open(APP, { w: 1300, h: 760, shell: "Terminal" })), { page, frame } = o;
    await run(o, "bash ./boxes");
    await opened(o);
    await card(frame).getByRole("button", { name: "Save to Notes" }).click();
    const notes = await viewOf(page, "dev.mini.notes", "capture");
    await notes.getByText(/Done under 1s|Done in under 1s/).first().waitFor();
    const list = async () => { const r = await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action: "notes.search.v1", input: { query: "boxes" } }) }); return JSON.stringify(await r.json()); };
    assert.doesNotMatch(await list(), /bash \.\/boxes/);
    await snap(page, "mini-notes");
    await notes.getByRole("button", { name: /^Save/ }).first().click();
    await until("the note is there", async () => /bash \.\/boxes/.test(await list()) || await list());
    await snap(page, "mini-notes-saved");
  });
} finally {
  await t.close();
  rmSync(HOME, { recursive: true, force: true });
}
// Mini's own page preloads a stylesheet its frames do not use, and answers 409 to what two windows ask at once: neither is this lab's.
// 500: Files refuses a name that is taken, on purpose here, and the card then takes the next one. 404: apps that ask for one not installed.
done(t.errors.filter((e) => !/was preloaded using link preload|A preload for|Blocked autofocusing|focus-without-user-activation|status of (404|500)|409 \(Conflict\)/.test(e)));
