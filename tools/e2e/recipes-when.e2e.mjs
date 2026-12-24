#!/usr/bin/env node
// "Start a recipe when something happens" (Recipes, Labs `labsWhen`) against the real binary: a routine is made in the real
// sheet, a real file is dropped in a real folder, and the host starts it. `node tools/e2e/recipes-when.e2e.mjs [target/debug/mini]`
// env: SHOTS=<dir> keeps pictures; CHROME=<path> (tools/chrome-path.mjs).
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
let browser;
try {
  await until(() => fetch(`${H}/api/v1/status`).then(() => true, () => false));
  const { token } = await (await fetch(`${H}/api/v1/dev/shell-token`)).json();
  const api = async (method, path, body) => {
    const r = await fetch(H + path, { method, headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text();
    return { status: r.status, body: text ? JSON.parse(text) : null };
  };
  const act = async (action, input = {}) => { const r = (await api("POST", "/api/v1/actions/invoke", { action, input })).body; return r?.output ?? r; };
  for (const packageId of ["dev.mini.notes", "dev.mini.files", "dev.mini.schedule", "dev.mini.recipes"]) {
    let r = await api("POST", "/api/v1/apps/install", { source: { kind: "catalog", from: "local", packageId }, scope: { kind: "user" } });
    const rev = r.body?.review;
    if (rev) r = await api("POST", "/api/v1/apps/install/confirm", { reviewId: rev.id ?? rev.reviewId, grants: (rev.capabilities ?? rev.requested ?? []).map((c) => c.id ?? c.capability).filter(Boolean) });
    check(r.body?.status === "installed", `install ${packageId}`, r.body);
  }
  const ws = (await api("GET", "/api/v1/contexts")).body?.local?.[0];
  check((await api("PATCH", `/api/v1/local/workspaces/${encodeURIComponent(ws.id)}`, { folder: work })).status < 300, "the workspace has a folder");
  const lab = await api("PUT", "/api/v1/apps/dev.mini.recipes/settings", { labsWhen: true });
  check(lab.status < 300, "the Labs switch is on", lab);
  await act("recipes.save.v1", { recipe: { id: "file-note", title: "Note each invoice", icon: "note", category: "notes", inputs: [{ name: "file", label: "File", type: "path", required: true }], prompt: "", steps: [{ label: "Write the note", action: "notes.create.v1", input: { text: "To pay: {{file}}" } }], apps: ["dev.mini.notes"], actions: ["notes.create.v1"], mode: "ask" } });

  browser = await chromium.launch({ executablePath: chromePath(), headless: true, args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme: process.env.THEME ?? "light" });
  const errors = [];
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => errors.push(e.message));
  const snap = async (name) => { if (SHOTS) { await sleep(500); await page.screenshot({ path: join(SHOTS, `${name}.png`) }); } };
  await page.goto(`${H}/`);
  await page.waitForSelector("aside.sidebar", { timeout: 10_000 });
  await api("POST", "/api/v1/views/open", { appId: "dev.mini.recipes", viewId: "main", params: { recipeId: "file-note" } });
  const app = await until(() => page.frames().find((f) => f.url().includes("dev.mini.recipes")));
  check(!!app, "Recipes opens", page.frames().map((f) => f.url()));
  await snap("0-recipe");
  await app.getByRole("button", { name: "Make it a routine" }).click();
  await app.getByRole("radio", { name: "When something happens" }).click().catch(() => app.getByText("When something happens").first().click());
  await app.getByText("A file arrives").first().waitFor();
  await snap("1-choose");
  await app.getByRole("button", { name: "Money" }).click();
  await app.getByRole("button", { name: "Invoices" }).click();
  await app.getByRole("button", { name: "Use Invoices" }).click();
  await app.getByLabel("Name", { exact: true }).fill("Invoices to pay");
  await snap("2-filled");
  await app.getByRole("button", { name: "Save", exact: true }).click();
  const made = await until(async () => (await act("recipes.routines.list.v1")).routines?.find((r) => r.when && r.host));
  check(made?.when?.on === "file" && made.when.folder === "Money/Invoices" && made.host?.spec?.kind === "arrives", "the routine is saved and the host watches the folder", made);

  const runs = async () => (await act("recipes.routines.list.v1")).routines?.find((r) => r.id === made.id)?.history ?? [];
  await sleep(2500);
  check((await runs()).length === 0, "a file that was there already starts nothing", await runs());
  writeFileSync(join(inbox, "invoice-88.pdf.part"), "half");
  await sleep(2600);
  check((await runs()).length === 0, "a half-written file starts nothing");
  renameSync(join(inbox, "invoice-88.pdf.part"), join(inbox, "invoice-88.pdf"));
  const first = await until(async () => (await runs())[0]);
  check(first?.status === "ok" && first.why?.text === "Because invoice-88.pdf arrived in Invoices", "the finished file starts it, and it says why", first);
  for (const n of ["a.pdf", "b.pdf"]) writeFileSync(join(inbox, n), n);
  check(!!(await until(async () => (await runs()).length === 3)), "two together are a run each", (await runs()).map((r) => r.summary));
  const notes = JSON.stringify((await act("notes.list.v1")).notes ?? []);
  check(["invoice-88.pdf", "a.pdf", "b.pdf"].every((n) => notes.includes(`Money/Invoices/${n}`)) && !notes.includes("already-here"), "each run used its own file", notes);
  await page.reload();
  await page.waitForSelector("aside.sidebar", { timeout: 10_000 });
  await api("POST", "/api/v1/views/open", { appId: "dev.mini.recipes", viewId: "main", params: { tab: "routines", routineId: made.id } });
  await sleep(1500);
  await snap("3-history");
  check((await act("recipes.routine.pause.v1", { id: made.id })).routine?.enabled === false, "it can be paused");
  writeFileSync(join(inbox, "late.pdf"), "late");
  await sleep(3500);
  check((await runs()).length === 3, "a paused one starts nothing");
  check(errors.length === 0, "no page errors", errors);
} catch (e) {
  failures++;
  console.log("FAIL ", e.message.split("\n").slice(0, 6).join("\n      "));
} finally {
  await browser?.close().catch(() => {});
  host.kill();
  await sleep(200);
  rmSync(tmp, { recursive: true, force: true });
}
console.log(failures ? `${failures} failed` : "all ok");
process.exit(failures ? 1 : 0);
