#!/usr/bin/env node
// How quick an app stays when it holds thousands of records: opening it, typing in its search, picking in a filter, going to
// another view, opening a record, one change to a record, and scrolling. Real Chrome, no model, nothing leaves the machine.
//
//   node tools/builder-eval/big.mjs app.html [more.html …]     your own files
//   node tools/builder-eval/big.mjs --ready [id,id …]          the ready-made apps Builder ships
//   --records N (default 5000, in every table but branches, budgets, months and terms)   --slow K (a processor K times slower)   --rounds N (default 3)   --at-once K (default 2)   --json
//   --parents N   how many records the tables have that others belong to: 40 rooms with thousands of bookings (as many as the others)
//
// Each figure is the longest wait of its kind in milliseconds, from the press to the drawn page: the middle one of the rounds.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { securePage } from "./chrome.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const BUILDER = join(ROOT, "apps/builder");
const { values: argv, positionals } = parseArgs({ allowPositionals: true, options: { ready: { type: "boolean", default: false }, records: { type: "string", default: "5000" }, parents: { type: "string" }, slow: { type: "string", default: "1" }, rounds: { type: "string", default: "3" }, "at-once": { type: "string", default: "2" }, json: { type: "boolean", default: false } } });
if (!argv.ready && positionals.length === 0) {
  console.error("usage: node tools/builder-eval/big.mjs <app.html …> | --ready [ids]   [--records N] [--parents N] [--slow K] [--rounds N] [--json]");
  process.exit(2);
}
const { createServer } = await import(pathToFileURL(join(BUILDER, "node_modules/vite/dist/node/index.js")).href);
const { chromium } = await import(pathToFileURL(join(ROOT, "node_modules/playwright-core/index.mjs")).href);
const { chromePath } = await import(pathToFileURL(join(ROOT, "tools/chrome-path.mjs")).href);
const cacheDir = mkdtempSync(join(tmpdir(), "builder-big-"));
const vite = await createServer({ root: BUILDER, configFile: false, cacheDir, logLevel: "error", appType: "custom", server: { middlewareMode: true, hmr: false, ws: false, watch: null } });
const { buildAppDoc } = await vite.ssrLoadModule("/src/core/preview.ts");
const { readTables, RECORD_PREFIX, SEEDED_KEY } = await vite.ssrLoadModule("/src/core/app/records.ts");

let apps;
if (argv.ready) {
  const { READY, makeReady } = await vite.ssrLoadModule("/src/core/ready/index.ts");
  const want = positionals.flatMap((p) => p.split(","));
  apps = await Promise.all(READY.filter((r) => want.length === 0 || want.includes(r.id)).map(async (r) => ({ id: r.id, html: (await makeReady(r.id)).html })));
} else apps = positionals.map((file) => ({ id: basename(file) === "app.html" ? basename(dirname(resolve(file))) : basename(file), html: readFileSync(file, "utf8") }));

const NAMES = "Asha Rahul Mei Tomas Ingrid Kwame Lucia Yusuf Hana Pavel Noor Élodie Sipho Anika Bruno Farah".split(" ");
const THINGS = "invoice garden website kitchen report launch survey boiler lease budget meeting printer catalogue passport".split(" ");
/** What a team has only some of, however long it uses the app. */
const FEW = { branches: 40, budgets: 40, months: 60, terms: 40 };
const many = (table, n, tops) => Math.min(n, FEW[table] ?? n, argv.parents && tops.has(table) ? Number(argv.parents) : n);
/** Tables that others belong to, and that belong to nothing themselves. */
const topsOf = (tables) => { const links = (t) => t.fields.filter((f) => f.type === "link").map((f) => f.table), own = new Set(tables.filter((t) => links(t).length === 0).map((t) => t.name)); return new Set(tables.flatMap(links).filter((name) => own.has(name))); };
/** The same records every time: each value goes by the record's own number. */
function seedOf(tables, n) {
  const kv = { [SEEDED_KEY]: "1" }, tops = topsOf(tables);
  const now = Date.now(), day = (i) => new Date(now + ((i * 37) % 400 - 200) * 86_400_000).toISOString().slice(0, 10);
  const value = (f, i, t) => {
    if (f.type === "choice") return f.options[(i * 7) % f.options.length];
    if (f.type === "yesno") return i % 3 === 0;
    if (f.type === "number") return (i * 13) % 500;
    if (f.type === "date") return i % 9 || f.required ? day(i) : null;
    if (f.type === "datetime") return `${day(i)}T${String(8 + (i % 9)).padStart(2, "0")}:30`;
    // Now and then one belongs to nothing yet: a request that nobody has sorted.
    if (f.type === "link") return i % 9 || f.required ? `${f.table}${String((i * 11) % many(f.table, n, tops))}` : null;
    if (f.type === "list") return [THINGS[i % 14], THINGS[(i * 3) % 14]];
    if (f.type === "email") return `person${i}@example.com`;
    if (f.type === "file") return null;
    if (f.type === "long") return `Talked about the ${THINGS[(i * 5) % 14]} and the ${THINGS[i % 14]}, and agreed on what comes next.`;
    if (f.name === t.title) return `${NAMES[i % 16]} ${THINGS[(i * 3) % 14]} ${i}`;
    return /^(who|person|owner|by|with|assignee|takenby)$/i.test(f.name) ? NAMES[(i * 3) % 16] : `${NAMES[(i * 5) % 16]} ${THINGS[i % 14]}`;
  };
  for (const t of tables)
    for (let i = 0; i < many(t.name, n, tops); i++) {
      const id = `${t.name}${i}`;
      kv[`${RECORD_PREFIX}${t.name}:${id}`] = { ...Object.fromEntries(t.fields.filter((f) => !f.works).map((f) => [f.name, value(f, i, t)])), id, createdAt: now - (n - i) * 60_000, updatedAt: now - (n - i) * 60_000 };
    }
  return kv;
}

/** Runs in the page once it is open. Gives back milliseconds by what was done. */
async function useIt(name) {
  const drawn = () => new Promise((r) => requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); }));
  const rest = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = {}, seen = (e) => e.getClientRects().length > 0;
  const time = async (what, act) => {
    await rest(30);
    const at = performance.now();
    act();
    await drawn();
    let took = performance.now() - at;
    const late = window.__long.length;
    // An app may wait for a pause in the typing before it searches.
    await rest(what === "search" ? 300 : 80);
    took += window.__long.slice(late).reduce((n, x) => n + x, 0);
    out[what] = Math.max(out[what] ?? 0, took);
  };
  const type = (box, text) => { box.value = text; box.dispatchEvent(new InputEvent("input", { bubbles: true })); };
  const look = async () => {
    const box = [...document.querySelectorAll("input[type=search], [role=search] input, .search input")].find(seen);
    if (box) {
      for (const text of ["g", "ga", "garden 1"]) await time("search", () => type(box, text));
      await time("search", () => type(box, ""));
    }
    for (const e of [...document.querySelectorAll("select")].filter((e) => seen(e) && !e.closest("li, dialog, .lane")).slice(0, 4)) {
      const was = e.value, to = [...e.options].find((o) => o.value !== was && o.value !== "");
      if (!to) continue;
      await time("filter", () => { e.value = to.value; e.dispatchEvent(new Event("change", { bubbles: true })); });
      if (e.isConnected) await time("filter", () => { e.value = was; e.dispatchEvent(new Event("change", { bubbles: true })); });
    }
    // What is written out as text goes through as many records as what is drawn.
    for (const b of [...document.querySelectorAll("main button")].filter((b) => seen(b) && /^(copy|tell|for the next)/i.test(b.textContent.trim())).slice(0, 3)) {
      if (!b.isConnected) continue;
      await time("copy", () => b.click());
      for (const d of document.querySelectorAll("dialog[open]")) d.close();
    }
    let last = performance.now(), worst = 0;
    for (let i = 0; i < 40; i++) {
      scrollBy(0, 400);
      await new Promise(requestAnimationFrame);
      const now = performance.now();
      if (i > 1) worst = Math.max(worst, now - last);
      last = now;
    }
    out.scroll = Math.max(out.scroll ?? 0, worst);
    scrollTo(0, 0);
    out.parts = Math.max(out.parts ?? 0, document.querySelectorAll("*").length);
  };
  await look();
  const tabs = [...document.querySelectorAll("nav button, [role=tab]")].filter(seen);
  for (const tab of tabs.slice(1, 6)) {
    await time("view", () => tab.click());
    await look();
  }
  if (tabs[0]) await time("view", () => tabs[0].click());
  const table = window.__bigMini.table(name), one = table.all()[7];
  await time("change", () => table.update(one.id, { [window.__bigTitle]: "Changed by a teammate" }));
  const open = ["li .open, button.mk-open", "main li button, tbody tr button", "main li"].map((s) => [...document.querySelectorAll(s)].find(seen)).find(Boolean);
  if (open) await time("record", () => open.click());
  return out;
}

const browser = await chromium.launch({ executablePath: chromePath() });
const n = Number(argv.records), middle = (list) => list.sort((a, b) => a - b)[Math.floor(list.length / 2)];
const KINDS = ["open", "search", "filter", "view", "change", "record", "copy", "scroll", "parts"];
const results = [];
if (!argv.json) console.log(`${n} records in every table${argv.parents ? `, ${argv.parents} where others belong to them` : ""}${argv.slow === "1" ? "" : `, a processor ${argv.slow} times slower`}\n${"app".padEnd(22)}${KINDS.map((k) => k.padStart(8)).join("")}`);
let next = 0;
await Promise.all(Array.from({ length: Math.max(1, Number(argv["at-once"]) || 1) }, async () => {
  while (next < apps.length) await measure(apps[next++]);
}));
async function measure(app) {
  const { tables } = readTables(app.html);
  if (tables.length === 0) return;
  const main = tables[0];
  const probe = `<script>window.__bigMini = mini; window.__bigTitle = ${JSON.stringify(main.title)};</script>`;
  const doc = buildAppDoc(app.html.replace(/<\/body>/i, `${probe}</body>`), { theme: "light", kv: seedOf(tables, n) }, "big");
  const rounds = [];
  let problem = "";
  for (let i = 0; i < Number(argv.rounds); i++) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    // What the app's script threw: the page reports it to the window it stands in, here to itself.
    await page.exposeFunction("__bigFault", (words) => { problem ||= words; });
    page.on("pageerror", (e) => { problem ||= e.message; });
    await page.addInitScript(() => {
      window.__long = [];
      addEventListener("message", (e) => { try { const m = JSON.parse(e.data.payload); if (m.type === "app-error") window.__bigFault(m.message); } catch {} });
      new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__long.push(e.duration); }).observe({ entryTypes: ["longtask"] });
    });
    if (argv.slow !== "1") await (await ctx.newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: Number(argv.slow) });
    try {
      await securePage(page, doc);
      await page.waitForFunction(() => window.__bigMini, null, { timeout: 30_000 });
      const open = await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(() => r(performance.now() - performance.getEntriesByType("navigation")[0].responseEnd)))));
      rounds.push({ open, ...(await page.evaluate(useIt, main.name)) });
    } catch (err) {
      problem ||= err.message.split("\n")[0];
    }
    await ctx.close();
  }
  const row = { id: app.id, ...Object.fromEntries(KINDS.map((k) => [k, rounds.some((r) => k in r) ? Math.round(middle(rounds.filter((r) => k in r).map((r) => r[k]))) : null])), ...(problem ? { problem } : {}) };
  results.push(row);
  if (!argv.json) console.log(`${app.id.padEnd(22)}${KINDS.map((k) => String(row[k] ?? "-").padStart(8)).join("")}${problem ? `   ${problem}` : ""}`);
}
if (argv.json) console.log(JSON.stringify({ records: n, slow: Number(argv.slow), apps: results }, null, 2));
await browser.close();
await vite.close();
rmSync(cacheDir, { recursive: true, force: true });
