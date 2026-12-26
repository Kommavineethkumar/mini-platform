#!/usr/bin/env node
// A file as what starts a routine (Recipes, Labs `labsWhen`; docs/design/recipes-when.md) against the real binary: with the lab
// off the sheet offers only app events; with it on a ready-made routine and one of the person's own are made in the real sheet,
// tried on what is in the real folder, and started by the host when a real file is dropped; and one waits for a bookmark, which is
// everybody's mechanism (cross-app-flow.md). `node tools/e2e/recipes-when.e2e.mjs [target/debug/mini]`
// env: SHOTS=<dir> keeps pictures, THEME=dark, WIDTH=<px> for a narrow window; CHROME=<path> (tools/chrome-path.mjs).
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const BIN = resolve(process.argv[2] ?? join(root, "target/debug/mini"));
const SHOTS = process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
let failures = 0;
const check = (cond, what, detail) => { console.log(`${cond ? "ok  " : "FAIL"}  ${what}`); if (!cond) { failures++; if (detail !== undefined) console.log(`      ${JSON.stringify(detail).slice(0, 700)}`); } };
const until = async (read, ms = 12_000) => { const end = Date.now() + ms; let v = await read(); while (!v && Date.now() < end) { await sleep(200); v = await read(); } return v; };

const tmp = mkdtempSync(join(tmpdir(), "mini-when-"));
const work = join(tmp, "work"), inbox = join(work, "Money", "Invoices");
mkdirSync(inbox, { recursive: true });
writeFileSync(join(inbox, "already-here.pdf"), "old");
const port = await freePort();
const H = `http://127.0.0.1:${port}`;
const host = spawn(BIN, ["serve", "--port", String(port), "--profile", join(tmp, "home"), "--dev"], { env: { ...process.env, MINI_HOME: join(tmp, "home"), MINI_KEYSTORE: "keyfile", RUST_LOG: "warn" }, stdio: "ignore" });
let browser, snap = async () => {};
try {
  await until(() => fetch(`${H}/api/v1/status`).then(() => true, () => false));
  const { token } = await (await fetch(`${H}/api/v1/dev/shell-token`)).json();
  const api = async (method, path, body) => {
    const r = await fetch(H + path, { method, headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text();
    return { status: r.status, body: text ? JSON.parse(text) : null };
  };
  const act = async (action, input = {}) => { const r = (await api("POST", "/api/v1/actions/invoke", { action, input })).body; return r?.output ?? r; };
  for (const packageId of ["dev.mini.notes", "dev.mini.files", "dev.mini.schedule", "dev.mini.browser", "dev.mini.recipes"]) {
    let r = await api("POST", "/api/v1/apps/install", { source: { kind: "catalog", from: "local", packageId }, scope: { kind: "user" } });
    const rev = r.body?.review;
    if (rev) r = await api("POST", "/api/v1/apps/install/confirm", { reviewId: rev.id ?? rev.reviewId, grants: (rev.capabilities ?? rev.requested ?? []).map((c) => c.id ?? c.capability).filter(Boolean) });
    check(r.body?.status === "installed", `install ${packageId}`, r.body);
  }
  const ws = (await api("GET", "/api/v1/contexts")).body?.local?.[0];
  check((await api("PATCH", `/api/v1/local/workspaces/${encodeURIComponent(ws.id)}`, { folder: work })).status < 300, "the workspace has a folder");
  const lab = async (on) => { const r = await api("PUT", "/api/v1/apps/dev.mini.recipes/settings", { labsWhen: on }); check(r.status < 300, `the Labs switch is ${on ? "on" : "off"}`, r); };
  await act("recipes.save.v1", { recipe: { id: "file-note", title: "Note each invoice", icon: "note", category: "notes", inputs: [{ name: "file", label: "File", type: "path", required: true }], prompt: "", steps: [{ label: "Write the note", action: "notes.create.v1", input: { text: "To pay: {{file}}" } }], apps: ["dev.mini.notes"], actions: ["notes.create.v1"], mode: "ask" } });
  await act("recipes.save.v1", { recipe: { id: "read-later", title: "Keep for reading", icon: "bookmark", category: "notes", inputs: [{ name: "page", label: "Page", type: "url", required: true }], prompt: "", steps: [{ label: "Write the note", action: "notes.create.v1", input: { text: "To read: {{page}} ({{event.title}})" } }], apps: ["dev.mini.notes"], actions: ["notes.create.v1"], mode: "ask" } });

  browser = await chromium.launch({ executablePath: chromePath(), headless: true, args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme: process.env.THEME ?? "light" });
  const errors = [];
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => errors.push(e.message));
  snap = async (name) => { if (SHOTS) { await sleep(500); await page.screenshot({ path: join(SHOTS, `${name}.png`) }); } };
  /** Recipes on this view, in a Mini just loaded: its frame. */
  const open = async (params) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${H}/`);
    await page.waitForSelector("aside.sidebar", { timeout: 10_000 });
    await sleep(1500); // a view asked for before the window listens is lost
    await api("POST", "/api/v1/views/open", { appId: "dev.mini.recipes", viewId: "main", params });
    // The window comes back with the view it had, which this one then takes the place of.
    await sleep(1500);
    const frame = await until(() => page.frames().findLast((f) => f.url().includes("dev.mini.recipes") && !f.isDetached()));
    if (process.env.WIDTH) await page.setViewportSize({ width: Number(process.env.WIDTH), height: 900 });
    return frame;
  };
  const waits = (app) => app.getByRole("radio", { name: "When something happens" }).click();
  const button = (app, name) => app.getByRole("button", { name, exact: true });

  let app = await open({ recipeId: "read-later" });
  check(!!app, "Recipes opens", page.frames().map((f) => f.url()));
  await button(app, "Make it a routine").click();
  await waits(app);
  await app.getByText("A page is bookmarked").waitFor();
  check(await app.getByText("A file arrives").count() === 0 && await button(app, "Try it").count() === 0, "with the lab off, only what apps say is offered");
  await snap("0-lab-off");

  await lab(true);
  app = await open({ tab: "routines" });
  await app.getByText("Put new files on your to-do list").waitFor();
  check(await app.getByText("No routines yet").count() === 1, "one list to begin from, not two");
  await snap("1-offers");
  await app.getByText("Put new files on your to-do list").click();
  await button(app, "New folder…").click();
  await button(app, "Make and use it").click();
  await app.getByText("arrives in To do").waitFor();
  await snap("2-ready-made");
  await button(app, "Save").click();
  const routines = async () => (await act("recipes.routines.list.v1")).routines ?? [];
  const todo = await until(async () => (await routines()).find((r) => r.when && r.host));
  check(todo?.recipeId === "file-to-do" && todo.when.folder === "To do" && todo.eventInputs?.path === "path", "the ready-made one is kept with its recipe", todo);
  writeFileSync(join(work, "To do", "lease.pdf"), "lease");
  const did = await until(async () => (await routines()).find((r) => r.id === todo.id)?.history[0]);
  check(did?.status === "ok" && did.why === "Because lease.pdf arrived in To do", "it puts a dropped file on the list", did);

  app = await open({ recipeId: "file-note" });
  await button(app, "Make it a routine").click();
  await waits(app);
  await app.getByRole("radio", { name: /^A file arrives/ }).waitFor();
  await snap("3-choose");
  await button(app, "Money").click();
  await button(app, "Invoices").click();
  await button(app, "Use Invoices").click();
  await app.getByLabel("Name", { exact: true }).fill("Invoices to pay");
  check(await app.getByRole("checkbox", { name: "Use the file that arrived" }).isChecked(), "the file goes into the recipe's file input by itself");
  check(await button(app, "Run now").count() === 0, "there is no file yet to run it on now");
  await snap("4-filled");
  await button(app, "Try it").click();
  await app.getByRole("heading", { name: "In the last 7 days this would have started once" }).waitFor();
  await snap("5-try");
  await app.getByRole("button", { name: /already-here\.pdf/ }).click();
  await app.getByText("Would write 1 note").first().waitFor();
  check(await app.getByText("Money/Invoices/already-here.pdf").count() > 0, "trying it shows the note for that very file");
  await snap("6-would-do");
  check(!JSON.stringify((await act("notes.list.v1")).notes ?? []).includes("already-here"), "and writes nothing");
  await button(app, "Back").click();
  await button(app, "Back").click();
  await button(app, "Save").click();
  const made = await until(async () => (await routines()).find((r) => r.label === "Invoices to pay" && r.host));
  check(made?.when?.on === "file" && made.when.folder === "Money/Invoices" && made.host?.spec?.kind === "arrives", "the routine is saved and the host watches the folder", made);

  const runs = async () => (await routines()).find((r) => r.id === made.id)?.history ?? [];
  await sleep(2500);
  check((await runs()).length === 0, "a file that was there already starts nothing", await runs());
  writeFileSync(join(inbox, "invoice-88.pdf.part"), "half");
  await sleep(2600);
  check((await runs()).length === 0, "a half-written file starts nothing");
  renameSync(join(inbox, "invoice-88.pdf.part"), join(inbox, "invoice-88.pdf"));
  const first = await until(async () => (await runs())[0]);
  check(first?.status === "ok" && first.why === "Because invoice-88.pdf arrived in Invoices", "the finished file starts it, and it says why", first);
  for (const n of ["a.pdf", "b.pdf"]) writeFileSync(join(inbox, n), n);
  check(!!(await until(async () => (await runs()).length === 3)), "two together are a run each", (await runs()).map((r) => r.summary));
  const notes = JSON.stringify((await act("notes.list.v1")).notes ?? []);
  check(["invoice-88.pdf", "a.pdf", "b.pdf"].every((n) => notes.includes(`Money/Invoices/${n}`)) && !notes.includes("already-here"), "each run used its own file", notes);
  app = await open({ tab: "routines", routineId: made.id });
  await app.getByText("Because invoice-88.pdf arrived in Invoices").first().waitFor();
  await snap("7-history");

  // everybody's mechanism, in the lab's sheet: kept and run as it is without the lab
  app = await open({ recipeId: "read-later" });
  await button(app, "Make it a routine").click();
  await waits(app);
  await button(app, "Money").waitFor(); // the list of folders is there, so nothing moves any more
  await app.locator("label", { hasText: "Something in an app" }).click();
  await app.getByText("A page is bookmarked").click();
  await app.getByText("Runs at most once every minute.").waitFor();
  await snap("8-app-event");
  await button(app, "Try it").click();
  await app.getByRole("button", { name: /^An example/ }).click();
  await app.getByText("Would write 1 note").first().waitFor();
  await button(app, "Back").click();
  await button(app, "Back").click();
  await button(app, "Save").click();
  const reading = await until(async () => (await routines()).find((r) => r.recipeId === "read-later" && r.host));
  check(reading?.triggerOnEvent === "browser.bookmarked" && !reading.when && reading.eventInputs?.page === "url" && reading.host.enabled === false, "an app's event is kept the one way there is", reading);
  const marked = await act("browser.bookmark.add.v1", { url: "https://example.com/a", title: "A page to read" });
  const read = await until(async () => (await routines()).find((r) => r.id === reading.id)?.history[0]);
  check(read?.status === "ok" && read.event === "browser.bookmarked" && read.why === "Because a page was bookmarked: A page to read", "a bookmark starts it, and it says why", read ?? marked);
  check(JSON.stringify((await act("notes.list.v1")).notes ?? []).includes("https://example.com/a (A page to read)"), "with that page, and its title in the step");
  await act("browser.bookmark.add.v1", { url: "https://example.com/b", title: "Another" });
  const left = await until(async () => (await routines()).find((r) => r.id === reading.id)?.history.find((h) => h.missed));
  check(left?.summary === "Not started for Another: it came less than 1 minute after the start before it.", "one that comes too soon is said", left);
  app = await open({ tab: "routines", routineId: reading.id });
  await app.getByText("Because a page was bookmarked: A page to read").waitFor();
  await snap("9-app-history");
  await lab(false);
  check((await act("recipes.routine.pause.v1", { id: made.id })).routine?.enabled === false, "it can be paused");
  writeFileSync(join(inbox, "late.pdf"), "late");
  await sleep(3500);
  check((await runs()).length === 3, "a paused one starts nothing");
  check(errors.length === 0, "no page errors", errors);
} catch (e) {
  failures++;
  await snap("failed").catch(() => {});
  console.log("FAIL ", e.message.split("\n").slice(0, 16).join("\n      "));
} finally {
  await browser?.close().catch(() => {});
  host.kill();
  await sleep(200);
  rmSync(tmp, { recursive: true, force: true });
}
console.log(failures ? `${failures} failed` : "all ok");
process.exit(failures ? 1 : 0);
