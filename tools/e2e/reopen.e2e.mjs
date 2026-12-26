#!/usr/bin/env node
// Quit and reopen Mini restores each workspace (wave 2, Task 9; Prompt 2), on the real binary.
//
//   node tools/e2e/reopen.e2e.mjs [--binary target/debug/mini] [--out DIR]
//
// `mini serve --dev` on a temporary profile (tools/e2e/lib.mjs `startRealHost`) with Editor, Terminal and Notes installed,
// and two local workspaces arranged through the shell's own controls in Chrome (playwright-core):
//   e2e    2 panes: Editor with src/alpha.ts | Terminal split in two
//   beta   3 panes: Terminal (the shell opens it in an empty workspace) | Notes | Editor with notes/beta.md
// Then "Mini quits": the Chrome window closes and `mini serve --dev` is sent SIGTERM (`stop()` waits for it to exit); it
// starts again on the same profile (`restart()`) and a fresh Chrome window is opened. This is not the desktop app's own quit
// path (crates/mini-desktop is not exercised). Before any click the host must have no Terminal sessions (nothing restarted). For each workspace the checks are: the same layout comes back (mode, apps, pane order), every app's frame is
// on screen, the Editor shows the same file, and each Terminal pane whose session ended with the old host says "Session
// ended" in its place and offers "New session"; in e2e, "New session" there starts a working shell in that pane.
// System Chrome is sent SIGTERM about 30 s after launch on this Mac (EVIDENCE.md SH-28), so each phase opens its own
// Chrome (one window per phase, as a person would). Exit code 0 when every check passed. Results: <out>/reopen-report.json.
import { mkdirSync, writeFileSync } from "node:fs";
import { loadavg, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { startRealHost } from "./lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const val = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : fallback; };
const binary = resolve(val("--binary", process.env.MINI_E2E_BINARY ?? join(root, "target/debug/mini")));
const out = resolve(val("--out", process.env.MINI_SHOTS ?? join(tmpdir(), "mini-reopen")));
mkdirSync(out, { recursive: true });
const CHROME = process.env.CHROME ?? (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "/usr/bin/google-chrome");
const EDITOR = "dev.mini.editor", TERMINAL = "dev.mini.terminal", NOTES = "dev.mini.notes";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (s) => console.log(s);
let failed = 0;
const report = { binary, checks: [], before: {}, after: {} };
async function check(name, fn) {
  try { await fn(); log(`  ok   ${name}`); report.checks.push({ name, ok: true }); }
  catch (e) { failed++; const msg = String(e?.message ?? e).slice(0, 700); log(`  FAIL ${name}\n       ${msg}`); report.checks.push({ name, ok: false, error: msg }); }
}
const must = (ok, msg) => { if (!ok) throw new Error(msg); };
async function until(what, fn, ms = 20000) {
  const end = Date.now() + ms;
  for (;;) { const v = await fn().catch(() => undefined); if (v) return v; if (Date.now() > end) throw new Error(`timed out: ${what}`); await sleep(150); }
}

const host = await startRealHost(binary);
// Every request to the host gives up after this long, so a hung host fails a check instead of stalling the run (and the finally).
const REQ_MS = 15000;
const api = async (method, path, body) => {
  const r = await fetch(host.url + path, { method, signal: AbortSignal.timeout(REQ_MS), headers: { Authorization: `Bearer ${host.shellToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text.slice(0, 300)}`);
  return json;
};
/** What the host keeps for a workspace, reduced to what a person sees: the column count and the apps in order. */
const layoutOf = async (ws) => api("GET", `/api/v1/layout?workspace=${encodeURIComponent(ws)}`);
const shape = (l) => ({ mode: String(l.mode), apps: (l.panes ?? []).map((p) => p.appId), ids: (l.panes ?? []).map((p) => p.id) });

const pageErrors = [];
const consoleLines = [];
const t0 = Date.now();
let browser;
/** A new Chrome and one Mini window on the host, ready when the sidebar is. */
async function openWindow(label) {
  await browser?.close().catch(() => {});
  browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox", "--disable-features=LocalNetworkAccessChecks,PrivateNetworkAccessSendPreflights,BlockInsecurePrivateNetworkRequests"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on("pageerror", (e) => pageErrors.push(`${label}: ${String(e.message ?? e).slice(0, 300)}`));
  // Every frame's console and frame changes, kept for the report when a check fails.
  const at = () => `${((Date.now() - t0) / 1000).toFixed(2)}s ${label}`;
  page.on("console", (m) => consoleLines.push(`${at()} ${m.type()} ${(m.location()?.url ?? "").replace(host.url, "").slice(0, 90)}: ${m.text().slice(0, 400)}`));
  page.on("framenavigated", (f) => { if (f !== page.mainFrame()) consoleLines.push(`${at()} frame ${f.url().replace(host.url, "").slice(0, 160)}`); });
  page.on("framedetached", (f) => consoleLines.push(`${at()} detached ${f.url().replace(host.url, "").slice(0, 160)}`));
  await page.goto(host.url);
  await page.getByRole("complementary", { name: "Sidebar" }).waitFor({ timeout: 30000 });
  return page;
}
const shot = (page, name) => page.screenshot({ path: join(out, `reopen-${name}.png`) }).catch(() => {});
const workspaceButton = (page) => page.getByRole("button", { name: /^Workspace: .*\. Switch workspace$/ }).first();
/** What has the keyboard in the shell, for failure messages. */
const focusOf = (page) => page.evaluate(() => { const a = document.activeElement; return `${a?.tagName ?? "none"}${a?.getAttribute("title") ? `[title=${a.getAttribute("title")}]` : ""}${a?.getAttribute("aria-label") ? `[aria-label=${a.getAttribute("aria-label")}]` : ""}`; }).catch(() => "unreadable");
// A person opens the menu once and picks. The menu used to close on its own here while the workspace's apps were
// starting: an app frame focusing itself blurred the shell's window (Task 9b, ui/kit/src/popup.ts). If it closes now,
// the run fails and names what had focus; it is never opened a second time.
async function switchTo(page, name) {
  await workspaceButton(page).click();
  try {
    await page.getByRole("menuitem", { name, exact: true }).click({ timeout: 10000 });
  } catch (e) {
    const gone = (await page.getByRole("menu").count()) === 0;
    throw new Error(`${gone ? "the workspace menu closed on its own" : "the workspace menu stayed but the pick failed"} before "${name}" (focus on ${await focusOf(page)}): ${String(e?.message ?? e).slice(0, 300)}`);
  }
  await until(`the shell shows workspace ${name}`, async () => (await workspaceButton(page).getAttribute("aria-label")) === `Workspace: ${name}. Switch workspace`);
}
async function setPanes(page, n) {
  // The band has one button that splits and joins; every number has its key (Frame.tsx), heard while no app has the keyboard.
  await page.evaluate(() => { const a = document.activeElement; if (a && a !== document.body) a.blur(); });
  await page.keyboard.press(`${process.platform === "darwin" ? "Meta" : "Control"}+${n}`);
}
async function openApp(page, name) {
  await page.getByRole("button", { name: /All apps/ }).first().click();
  await page.getByRole("dialog").getByRole("button", { name, exact: true }).first().click({ timeout: 15000 });
}
/** The live frame of a pane, found by the instance id the shell puts in its URL. */
async function paneFrame(page, paneId) {
  return until(`the frame of pane ${paneId}`, async () => page.frames().find((f) => !f.isDetached() && f.url().includes(`instance=${paneId}`)));
}
async function waitShape(ws, want) {
  let seen;
  try {
    return await until(`workspace ${ws} saved`, async () => {
      const s = shape(await layoutOf(ws));
      seen = s;
      return s.mode === want.mode && JSON.stringify(s.apps) === JSON.stringify(want.apps) ? s : null;
    });
  } catch { throw new Error(`workspace ${ws}: wanted ${JSON.stringify(want)}, the host has ${JSON.stringify(seen)}`); }
}
async function openEditorFile(page, paneId, query, file) {
  const f = await paneFrame(page, paneId);
  await f.getByRole("button", { name: /Quick open/ }).first().click({ timeout: 20000 });
  await page.keyboard.type(query);
  await sleep(300);
  await page.keyboard.press("Enter");
  await until(`Editor shows ${file}`, async () => ((await f.locator('.tab[data-on="true"]').textContent()) ?? "").includes(file));
}
const editorFile = async (page, paneId) => ((await (await paneFrame(page, paneId)).locator('.tab[data-on="true"]').textContent()) ?? "").trim();
const endedPanes = async (page, paneId) => (await paneFrame(page, paneId)).locator('section[aria-label="Session ended"]');

const A = { name: "e2e", id: host.workspaceId, folder: host.workspace, want: { mode: "2", apps: [EDITOR, TERMINAL] }, file: "alpha.ts", ended: 2 };
const B = { name: "beta", folder: join(dirname(host.workspace), "workspace-beta"), want: { mode: "3", apps: [TERMINAL, NOTES, EDITOR] }, file: "beta.md", ended: 1 };

async function verify(page, W) {
  const tag = W.name;
  await check(`${tag}: the host gives back the same layout (mode ${W.want.mode}, ${W.want.apps.join(", ")}, same panes)`, async () => {
    const s = shape(await layoutOf(W.id));
    report.after[tag] = s;
    must(JSON.stringify(s) === JSON.stringify(report.before[tag]), `before ${JSON.stringify(report.before[tag])}, after ${JSON.stringify(s)}`);
  });
  await check(`${tag}: the shell shows ${W.want.mode} panes with every app on screen`, async () => {
    await until(`${W.want.mode} panes`, async () => (await page.locator("section.pane[data-pane]:visible").count()) === Number(W.want.mode));
    for (const id of report.before[tag].ids) {
      const f = await paneFrame(page, id);
      const box = await (await f.frameElement()).boundingBox();
      must(box && box.width > 200 && box.height > 200, `pane ${id} (${f.url().split("/apps/")[1]?.split("/")[0]}) is not on screen: ${JSON.stringify(box)}`);
    }
  });
  const editorId = report.before[tag].ids[W.want.apps.indexOf(EDITOR)];
  await check(`${tag}: the Editor reopens ${W.file}`, async () => {
    const f = await paneFrame(page, editorId);
    await until(`Editor tab ${W.file}`, async () => (await editorFile(page, editorId)).includes(W.file));
    await until("the file's text", async () => ((await f.locator(".cm-content").textContent()) ?? "").includes(W.text));
  });
  const termId = report.before[tag].ids[W.want.apps.indexOf(TERMINAL)];
  await check(`${tag}: each Terminal pane whose session is gone says "Session ended" and offers a new session (${W.ended})`, async () => {
    const ended = await endedPanes(page, termId);
    await until(`${W.ended} ended pane(s)`, async () => (await ended.count()) === W.ended);
    for (let i = 0; i < W.ended; i++) {
      const p = ended.nth(i);
      must(await p.isVisible(), `ended pane ${i} is not visible`);
      const said = (await p.textContent()) ?? "";
      must(/session ended/i.test(said), `ended pane ${i} does not say "Session ended": ${said}`);
      must(await p.getByRole("button", { name: "New session" }).isEnabled(), `ended pane ${i} has no enabled "New session"`);
    }
    const f = await paneFrame(page, termId);
    must(await f.getByText("No terminal sessions").count() === 0, "the empty \"No terminal sessions\" screen covers the ended panes");
  });
  return { editorId, termId };
}

try {
  for (const app of [EDITOR, TERMINAL, NOTES]) await host.install(app);
  mkdirSync(join(A.folder, "src"), { recursive: true });
  A.text = "export const alpha = \"reopen check\";";
  writeFileSync(join(A.folder, "src", "alpha.ts"), `${A.text}\n`);
  mkdirSync(join(B.folder, "notes"), { recursive: true });
  B.text = "Beta workspace notes for the reopen check.";
  writeFileSync(join(B.folder, "notes", "beta.md"), `# Beta\n\n${B.text}\n`);
  B.id = (await api("POST", "/api/v1/local/workspaces", { name: B.name, folder: B.folder })).id;

  // ---- before quitting: arrange both workspaces through the shell
  let page = await openWindow("arrange e2e");
  await until("workspace e2e active", async () => (await workspaceButton(page).getAttribute("aria-label")) === "Workspace: e2e. Switch workspace");
  await setPanes(page, 2);
  await openApp(page, "Editor");
  const aEditor = (await waitShape(A.id, { mode: "2", apps: [EDITOR] })).ids[0];
  await openEditorFile(page, aEditor, "alpha", A.file);
  await openApp(page, "Terminal");
  const aTerm = (await waitShape(A.id, A.want)).ids[1];
  const tf = await paneFrame(page, aTerm);
  await tf.locator(".xterm").first().waitFor({ timeout: 20000 });
  await tf.getByRole("button", { name: "More", exact: true }).click({ timeout: 20000 });
  await tf.getByRole("menuitem", { name: /^Split right/ }).click();
  await until("Terminal split in two", async () => (await tf.locator(".xterm").count()) >= 2);
  await sleep(2000); // the Editor's session write (500 ms) and Terminal's tab save (300-1200 ms) are debounced
  report.before.e2e = shape(await layoutOf(A.id));
  await shot(page, "1-e2e-before");

  page = await openWindow("arrange beta");
  await switchTo(page, B.name);
  // A workspace shown with nothing open gets the first app (store.ts, "an empty layout later keeps opening the first app"): Terminal.
  // The shell saves it with the next change, here the move to three panes.
  await until("the shell opens Terminal in the empty workspace", async () => page.frames().some((f) => !f.isDetached() && f.url().includes(`/apps/${TERMINAL}/`)));
  await setPanes(page, 3);
  const bTerm = (await waitShape(B.id, { mode: "3", apps: [TERMINAL] })).ids[0];
  await openApp(page, "Notes");
  await openApp(page, "Editor");
  const bEditor = (await waitShape(B.id, B.want)).ids[2];
  await openEditorFile(page, bEditor, "beta", B.file);
  await (await paneFrame(page, bTerm)).locator(".xterm").first().waitFor({ timeout: 20000 });
  await sleep(2000);
  report.before.beta = shape(await layoutOf(B.id));
  await shot(page, "2-beta-before");
  log(`before: ${JSON.stringify(report.before)}`);

  // ---- quit Mini: the window closes, then the host stops; then start it again on the same profile
  await browser.close(); browser = undefined;
  await host.stop();
  await host.restart();
  log("restarted the host on the same profile");

  // ---- after reopening: the last workspace (beta) comes back first, then e2e
  page = await openWindow("reopen beta");
  await check("the reopened window shows the last workspace (beta)", async () => {
    await until("workspace beta active", async () => (await workspaceButton(page).getAttribute("aria-label")) === "Workspace: beta. Switch workspace");
  });
  await verify(page, B);
  await shot(page, "3-beta-after");

  page = await openWindow("reopen e2e");
  await switchTo(page, A.name);
  const { editorId, termId } = await verify(page, A);
  await shot(page, "4-e2e-after");
  // Terminal's PTY sessions on the host, read with Terminal's own app token (host.pty list is scoped to the calling app).
  const ptySessions = async () => {
    const t = (await api("POST", `/api/v1/apps/${TERMINAL}/token`)).token;
    const r = await fetch(`${host.url}/api/v1/cap/host.pty/list`, { method: "POST", signal: AbortSignal.timeout(REQ_MS), headers: { Authorization: `Bearer ${t}`, "content-type": "application/json" }, body: "{}" });
    if (!r.ok) throw new Error(`host.pty list: ${r.status} ${(await r.text()).slice(0, 300)}`);
    const j = await r.json();
    return Array.isArray(j) ? j : j?.sessions ?? [];
  };
  await check("nothing restarted on its own: after reopening both workspaces, the host has no Terminal sessions", async () => {
    const list = await ptySessions();
    report.sessionsBeforeClick = list.length;
    must(list.length === 0, `the host already has ${list.length} Terminal session(s) before any "New session" click: ${JSON.stringify(list).slice(0, 300)}`);
  });
  await check("e2e: \"New session\" in an ended pane starts a working shell in that pane", async () => {
    const ended = await endedPanes(page, termId);
    const f = await paneFrame(page, termId);
    const where = await ended.first().boundingBox();
    await ended.first().getByRole("button", { name: "New session" }).click();
    await until("one ended pane left", async () => (await ended.count()) === A.ended - 1);
    const xt = f.locator(".xterm").first();
    await xt.waitFor({ timeout: 20000 });
    const box = await xt.boundingBox();
    must(box && where && Math.abs(box.x - where.x) < 40 && Math.abs(box.y - where.y) < 40, `the new shell is not where the ended pane was: ended ${JSON.stringify(where)}, shell ${JSON.stringify(box)}`);
    const mark = `reopen-${Date.now().toString(36)}`;
    await xt.click();
    await page.keyboard.type(`echo ${mark}\n`);
    // xterm draws on a canvas: read what the shell printed through Terminal's own action (as shell-focus.e2e.mjs does).
    const printed = async () => String((await api("POST", "/api/v1/actions/invoke", { action: "terminal.output.v1", input: { lines: 200 } })).output?.text ?? "");
    await until("the shell answers", async () => (await printed()).split(/\r?\n/).some((l) => l.trim() === mark), 30000);
    const after = await ptySessions();
    report.sessionsAfterClick = after.length;
    must(after.length === 1, `after one "New session" click the host has ${after.length} Terminal sessions, wanted 1`);
    await shot(page, "5-e2e-new-session");
  });

  // ---- the workspace menu and an app frame taking focus (Task 9b), forced rather than waited for. In captured runs the
  // window blurred with the Editor's or Terminal's iframe active and no press: the app focused itself while it started. Here the
  // Editor's own input (CodeMirror's `.cm-content`, what `view.focus()` focuses) takes focus with no pointer over any frame and no
  // key, which makes Chrome blur the shell's window the same way. Own window: system Chrome lives about 30 s (SH-28).
  page = await openWindow("menu e2e");
  const menu = page.getByRole("menu");
  const openMenu = async () => {
    await workspaceButton(page).click();
    await menu.waitFor({ timeout: 5000 });
    const b = await workspaceButton(page).boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); // the pointer over the opener, away from every app frame
  };
  const focusInMenuOrOpener = () => page.evaluate(() => {
    const a = document.activeElement;
    return !!a && (!!a.closest('[role="menu"]') || /^Workspace: .*\. Switch workspace$/.test(a.getAttribute("aria-label") ?? ""));
  });
  await check("menu: an app taking focus on its own does not close the workspace menu, and focus comes back to it", async () => {
    await until("workspace e2e active", async () => (await workspaceButton(page).getAttribute("aria-label")) === "Workspace: e2e. Switch workspace");
    const ef = await paneFrame(page, editorId);
    const input = ef.locator(".cm-content").first();
    await input.waitFor({ timeout: 20000 });
    await openMenu();
    await page.evaluate(() => { window.__e2eBlurs = 0; window.addEventListener("blur", () => { window.__e2eBlurs++; }); });
    await input.evaluate((el) => el.focus());
    // Long enough for the manager's focus poll (400 ms) and its focus return to have run; the menu must still be there.
    await sleep(1000);
    const blurs = await page.evaluate(() => window.__e2eBlurs);
    must(blurs >= 1, `the app's focus did not blur the shell's window (${blurs} blur events), so this check proves nothing`);
    must((await menu.count()) === 1, `the workspace menu closed when the Editor took focus (focus on ${await focusOf(page)})`);
    must(await focusInMenuOrOpener(), `the menu stayed but focus is on ${await focusOf(page)}, not the menu or its opener`);
    must((await ef.locator(".cm-editor.cm-focused").count()) === 0, "the Editor still shows a focused cursor while the menu has the keyboard");
    await page.keyboard.press("Escape");
    await until("the menu closed on Escape", async () => (await menu.count()) === 0, 5000);
  });
  await check("menu: a click inside an app frame closes the workspace menu", async () => {
    await openMenu();
    const box = await (await paneFrame(page, editorId)).locator(".cm-content").first().boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + 20);
    await until("the menu closed on a click inside the Editor", async () => (await menu.count()) === 0, 5000);
  });
  await check("menu: Escape closes the workspace menu and focus goes back to its opener", async () => {
    await openMenu();
    await page.keyboard.press("Escape");
    await until("the menu closed on Escape", async () => (await menu.count()) === 0, 5000);
    must(await focusInMenuOrOpener(), `after Escape focus is on ${await focusOf(page)}, not the opener`);
  });
  // The workspace menu is a Popover: its backdrop covers the frames, so a click there closes it as "outside". The
  // Appearance panel (ui/shell/src/frame/QuickStyle.tsx) has no backdrop and registers with the same manager, so a click
  // lands in the frame itself: the panel must close and leave the keyboard in the app.
  const panel = page.getByRole("dialog", { name: "Appearance and layout" });
  const openPanel = async () => {
    await page.evaluate(() => { const a = document.activeElement; if (a && a !== document.body) a.blur(); });
    await page.keyboard.press(`${process.platform === "darwin" ? "Meta" : "Control"}+Shift+L`);
    await panel.waitFor({ timeout: 5000 });
    const b = await panel.boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + 20); // the pointer over the panel, away from every app frame
  };
  // Today's behaviour for a backdrop-free pop-up, asserted so it cannot change unnoticed (ruling 22, open-items): the
  // shell cannot tell an app focusing itself from a click into the frame, so the panel closes and the app keeps focus.
  await check("panel (no backdrop, known limit): an app taking focus on its own closes the Appearance panel and focus stays in the app", async () => {
    const ef = await paneFrame(page, editorId);
    const input = ef.locator(".cm-content").first();
    await openPanel();
    await page.evaluate(() => { window.__e2eBlurs = 0; window.addEventListener("blur", () => { window.__e2eBlurs++; }); });
    await input.evaluate((el) => el.focus());
    await until("the panel closed when the Editor took focus", async () => (await panel.count()) === 0, 5000);
    await sleep(500); // past the manager's focus poll: nothing may pull the keyboard back
    must((await page.evaluate(() => window.__e2eBlurs)) >= 1, "the app's focus did not blur the shell's window, so this check proves nothing");
    must(await page.evaluate(() => document.activeElement?.getAttribute("title") === "Editor"), `the shell took the keyboard back from the Editor (focus on ${await focusOf(page)})`);
    must((await ef.locator(".cm-editor.cm-focused").count()) === 1, "the Editor lost its focused cursor after the panel closed");
  });
  await check("panel: a click inside an app frame closes the Appearance panel, and the Editor keeps focus and shows its cursor", async () => {
    const ef = await paneFrame(page, editorId);
    await openPanel();
    const pb = await panel.boundingBox();
    const box = await ef.locator(".cm-content").first().boundingBox();
    const x = box.x + 30, y = box.y + 20;
    must(!(x >= pb.x && x <= pb.x + pb.width && y >= pb.y && y <= pb.y + pb.height), "the click point is under the panel");
    await page.mouse.click(x, y);
    await until("the panel closed on a click inside the Editor", async () => (await panel.count()) === 0, 5000)
      .catch(async (e) => { throw new Error(`${e.message} (focus on ${await focusOf(page)})`); });
    await sleep(500); // past the manager's focus poll: nothing may pull the keyboard back
    must(await page.evaluate(() => document.activeElement?.getAttribute("title") === "Editor"), `the shell took the keyboard back from the Editor (focus on ${await focusOf(page)})`);
    must((await ef.locator(".cm-editor.cm-focused").count()) === 1, "the Editor does not show a focused cursor after the click");
  });
} catch (e) { failed++; log(`FAIL setup: ${String(e?.stack ?? e).slice(0, 900)}`); report.setupError = String(e?.message ?? e); }
finally {
  if (failed || pageErrors.length) {
    // What the host holds when something failed: both layouts, the active context, the Editor's remembered tabs
    // for the active workspace (its own kv, read with its own token), the machine load and every frame's console.
    const snap = {};
    const grab = async (k, fn) => { try { snap[k] = await fn(); } catch (e) { snap[k] = `unreadable: ${String(e?.message ?? e).slice(0, 200)}`; } };
    await grab("contexts", () => api("GET", "/api/v1/contexts"));
    for (const w of [A, B]) if (w.id) await grab(`layout.${w.name}`, () => layoutOf(w.id));
    await grab("editorKvActive", async () => {
      const t = (await api("POST", `/api/v1/apps/${EDITOR}/token`)).token;
      const kv = (op, args) => fetch(`${host.url}/api/v1/cap/storage.kv/${op}`, { method: "POST", signal: AbortSignal.timeout(REQ_MS), headers: { Authorization: `Bearer ${t}`, "content-type": "application/json" }, body: JSON.stringify(args) }).then((r) => r.json());
      const keys = (await kv("list", { prefix: "" }))?.keys ?? [];
      return Object.fromEntries(await Promise.all(keys.map(async (k) => [k, (await kv("get", { key: k }))?.value])));
    });
    snap.loadavg = loadavg();
    report.failureSnapshot = snap;
    report.console = consoleLines.slice(-400);
    log(`snapshot: ${JSON.stringify(snap).slice(0, 2000)}`);
  }
  await browser?.close().catch(() => {});
  await host.close();
}
if (pageErrors.length) { failed++; log(`page errors:\n  ${pageErrors.join("\n  ")}`); }
report.pageErrors = pageErrors;
writeFileSync(join(out, "reopen-report.json"), JSON.stringify(report, null, 2));
log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
