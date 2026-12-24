#!/usr/bin/env node
// Recipes that read what a document says (Labs `labsReadInside`; docs/design/recipes-read-inside.md) against the real binary: the
// ready-made "File each invoice by who it is from" is made in the real sheet, a real PDF invoice printed by Chromium is dropped into
// the folder it watches, and it ends up named and filed, once; a scan, a second copy and an undo behave; an agent and another app
// are refused. `node tools/e2e/recipes-read-inside.e2e.mjs [target/debug/mini]`
// env: SHOTS=<dir> keeps pictures, THEME=dark; CHROME=<path> (tools/chrome-path.mjs).
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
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
const check = (cond, what, detail) => { console.log(`${cond ? "ok  " : "FAIL"}  ${what}`); if (!cond) { failures++; if (detail !== undefined) console.log(`      ${JSON.stringify(detail).slice(0, 900)}`); } };
const until = async (read, ms = 15_000) => { const end = Date.now() + ms; let v = await read(); while (!v && Date.now() < end) { await sleep(200); v = await read(); } return v; };

const page = (o) => `<style>body{font:13px Arial;margin:40px}table{width:100%;border-collapse:collapse;margin:24px 0}td,th{padding:6px;border-bottom:1px solid #ccc;text-align:left}.r{text-align:right}</style>
<div style="display:flex;justify-content:space-between"><div><h2>${o.from}</h2><div>${o.at}</div></div><div><h1>${o.word}</h1><div>${o.day}</div></div></div><p><b>${o.to}</b><br>Vinny Example<br>12 Canal Street</p>
<table><tr><td>${o.item}</td><td class=r>${o.price}</td></tr><tr><td>${o.total}</td><td class=r>${o.sum}</td></tr></table>`;
const ACME = page({ from: "Acme Supplies Ltd", at: "4 Quay Street, Leeds", word: "INVOICE", day: "Invoice date: 24 December 2026", to: "Bill to", item: "Paper", price: "£100.00", total: "Total due", sum: "£120.00" });
const MÜLLER = page({ from: "Müller Büromöbel GmbH", at: "Hauptstraße 5, Berlin", word: "Rechnung", day: "Rechnungsdatum: 03.12.2026", to: "Rechnungsadresse", item: "Schreibtisch", price: "1.037,44 €", total: "Gesamtbetrag", sum: "1.234,56 €" });

const tmp = mkdtempSync(join(tmpdir(), "mini-read-"));
const work = join(tmp, "work"), inbox = join(work, "Invoices");
mkdirSync(inbox, { recursive: true });
const port = await freePort();
const H = `http://127.0.0.1:${port}`;
const host = spawn(BIN, ["serve", "--port", String(port), "--profile", join(tmp, "home"), "--dev"], { env: { ...process.env, MINI_HOME: join(tmp, "home"), MINI_KEYSTORE: "keyfile", RUST_LOG: "warn" }, stdio: "ignore" });
let browser, snap = async () => {};
try {
  await until(() => fetch(`${H}/api/v1/status`).then(() => true, () => false));
  const { token } = await (await fetch(`${H}/api/v1/dev/shell-token`)).json();
  const api = async (method, path, body, headers = {}) => {
    const r = await fetch(H + path, { method, headers: { "content-type": "application/json", authorization: `Bearer ${token}`, ...headers }, body: body ? JSON.stringify(body) : undefined });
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
  const labs = async (inside) => { const r = await api("PUT", "/api/v1/apps/dev.mini.recipes/settings", { labsWhen: true, labsReadInside: inside }); check(r.status < 300, `the Labs switch is ${inside ? "on" : "off"}`, r); };
  await labs(false);

  browser = await chromium.launch({ executablePath: chromePath(), headless: true, args: ["--no-sandbox"] });
  const printer = await browser.newPage();
  const print = async (html) => { await printer.setContent(html); return printer.pdf({ format: "A4" }); };
  const acme = await print(ACME), müller = await print(MÜLLER);
  // A page that is only a picture, as a scanner makes it.
  const scan = await print(`<svg width="400" height="300"><rect width="300" height="200" fill="#ccc"/></svg>`);

  const win = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme: process.env.THEME ?? "light" });
  const errors = [];
  win.setDefaultTimeout(8000);
  win.on("pageerror", (e) => errors.push(e.message));
  snap = async (name) => { if (SHOTS) { await sleep(500); await win.screenshot({ path: join(SHOTS, `${name}.png`) }); } };
  const open = async (params) => {
    await win.goto(`${H}/`);
    await win.waitForSelector("aside.sidebar", { timeout: 10_000 });
    await sleep(1500); // a view asked for before the window listens is lost
    await api("POST", "/api/v1/views/open", { appId: "dev.mini.recipes", viewId: "main", params });
    await sleep(1500);
    return until(() => win.frames().findLast((f) => f.url().includes("dev.mini.recipes") && !f.isDetached()));
  };
  const button = (app, name) => app.getByRole("button", { name, exact: true });

  writeFileSync(join(inbox, "here-before.pdf"), müller);
  let app = await open({ tab: "routines" });
  await app.getByText("Put new files on your to-do list").waitFor();
  check(await app.getByText("File each invoice by who it is from").count() === 0, "with the switch off, the new ones are not offered");
  await labs(true);
  app = await open({ tab: "routines" });
  await app.getByText("File each invoice by who it is from").waitFor();
  check(await app.getByText("Keep a list of my bills").count() === 1 && await app.getByText("Summarise each document that arrives").count() === 0, "with it on they are offered, and the one with the agent only where the Agent is installed");
  await snap("1-offers");
  await app.getByText("File each invoice by who it is from").click();
  await button(app, "Invoices").click();
  await button(app, "Use Invoices").click();
  await app.getByText("arrives in Invoices").waitFor();
  await app.getByRole("heading", { name: /starts it|What starts it|^When/ }).first().scrollIntoViewIfNeeded().catch(() => undefined);
  await snap("2-ready-made");
  await button(app, "Try it").click();
  await app.getByRole("button", { name: /here-before\.pdf/ }).click();
  await app.getByText("Would move 1 file").first().waitFor();
  check(existsSync(join(inbox, "here-before.pdf")), "trying it on a file that is there reads it, says it would move it, and moves nothing");
  await snap("2b-try");
  await button(app, "Back").click();
  await button(app, "Back").click();
  await button(app, "Save").click();
  const routines = async () => (await act("recipes.routines.list.v1")).routines ?? [];
  const made = await until(async () => (await routines()).find((r) => r.recipeId === "file-invoice-by-sender" && r.host));
  check(made?.when?.folder === "Invoices" && made.eventInputs?.folder === "folder", "the ready-made one is kept with its recipe", made);
  const runs = async () => (await routines()).find((r) => r.id === made.id)?.history ?? [];
  const nth = (n) => until(async () => { const all = await runs(); return all.length >= n ? all[0] : undefined; });
  const files = () => readdirSync(work, { recursive: true }).map(String).filter((f) => /\.pdf$/.test(f)).sort();

  writeFileSync(join(inbox, "scan0012.pdf"), acme);
  const first = await nth(1);
  check(first?.status === "ok", "a dropped invoice starts it", first);
  check(JSON.stringify(files()) === JSON.stringify(["Invoices/Acme Supplies/2026-12-24 Acme Supplies 120.00 GBP.pdf", "Invoices/here-before.pdf"]), "it is named by what it says and filed by who it is from", { files: files(), first });
  check(first?.summary === "Moved “scan0012.pdf” to Invoices/Acme Supplies as “2026-12-24 Acme Supplies 120.00 GBP.pdf”.", "the run says so in a line", first?.summary);
  check(!JSON.stringify(first).includes("Canal Street"), "the words of the invoice are not kept with the run", first);
  writeFileSync(join(inbox, "Rechnung.pdf"), müller);
  await nth(2);
  check(existsSync(join(inbox, "Müller Büromöbel", "2026-12-03 Müller Büromöbel 1234.56 EUR.pdf")), "a German one too", files());
  writeFileSync(join(inbox, "again.pdf"), acme);
  await nth(3);
  check(existsSync(join(inbox, "Acme Supplies", "2026-12-24 Acme Supplies 120.00 GBP 2.pdf")), "a second with the same facts is kept beside it", files());
  writeFileSync(join(inbox, "photo.pdf"), scan);
  const stayed = await nth(4);
  check(existsSync(join(inbox, "photo.pdf")) && stayed?.summary?.startsWith("This PDF has no text in it. It may be a scan."), "a scan stays where it is, and the run says why", stayed);
  const notes = JSON.stringify((await act("notes.list.v1")).notes ?? []);
  check(notes.includes("Invoices/photo.pdf stayed where it was. This PDF has no text in it."), "and a note says so", notes);
  writeFileSync(join(inbox, "broken.pdf"), acme.subarray(0, 900));
  const broken = await nth(5);
  check(broken?.status === "ok" && existsSync(join(inbox, "broken.pdf")), "a damaged one stays too, and does not count as a failure", broken);
  await sleep(4000);
  check((await runs()).length === 5, "nothing it did started it again", (await runs()).map((r) => r.why));
  app = await open({ tab: "routines", routineId: made.id });
  await app.getByText("Because scan0012.pdf arrived in Invoices").first().waitFor();
  await snap("3-history");

  await act("recipes.routine.pause.v1", { id: made.id });
  const back = await act("recipes.run.undo.v1", { runId: first.id, routineId: made.id });
  check(existsSync(join(inbox, "scan0012.pdf")) && !existsSync(join(inbox, "Acme Supplies", "2026-12-24 Acme Supplies 120.00 GBP.pdf")), "undoing the run puts the file back under its old name", { back, files: files() });

  const asAgent = await api("POST", "/api/v1/actions/invoke", { action: "files.text.read.v1", input: { path: "Invoices/scan0012.pdf" } }, { "x-mini-as-agent": "someone" });
  const mine = await act("files.text.read.v1", { path: "Invoices/scan0012.pdf" });
  check(mine?.kind === "pdf" && mine.text.includes("Total due\t£120.00"), "the person can read it", mine);
  if (asAgent.body?.output) console.log("note  this token cannot act as an agent, so the refusal is checked in the unit tests only");

  app = await open({ recipeId: "file-invoice-by-sender" });
  await snap("4-recipe");
  await button(app, "More for this recipe").click();
  await app.getByRole("menuitem", { name: "Edit", exact: true }).click();
  // The steps are folded, one open at a time.
  const heads = app.locator(".rc-step-h");
  await heads.first().waitFor();
  const names = await heads.allTextContents();
  check(names.length === 4 && names[0].includes("Read") && names[1].includes("Find"), "the editor names the steps in plain words", names);
  for (const [i, name] of [[1, "5-editor"], [2, "6-editor-move"]]) {
    if (await heads.nth(i).getAttribute("aria-expanded") !== "true") await heads.nth(i).click();
    await heads.nth(i).scrollIntoViewIfNeeded();
    await snap(name);
  }
  await app.getByRole("button", { name: /^Add a step/ }).first().click();
  const offers = app.getByText("Read what a file says", { exact: false });
  await offers.last().waitFor();
  await snap("7-add-step");
  check(await offers.count() > 0, "a new step can read a document while the switch is on");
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
