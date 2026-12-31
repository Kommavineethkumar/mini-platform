// What people coming from a spreadsheet look for in an app made in Builder, for real: `mini serve` and Mini in Chromium. A value is changed
// where it stands in the Records table, by mouse and by keyboard, and taken back one after the other (docs/design/builder-app-records-table.md);
// a report is split twice and a number in it opens its records (builder-app-reports.md); and a total says what is archived (builder-app-archive.md). About 25 seconds.
//   CHROME=/path/to/chromium node tools/e2e/made-app-table.e2e.mjs [--binary target/debug/mini] [--out DIR]
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const val = (name, or) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : or; };
const binary = resolve(val("--binary", process.env.MINI_E2E_BINARY ?? join(root, "target/debug/mini")));
const out = resolve(val("--out", join(tmpdir(), "mini-app-table")));
const tmp = mkdtempSync(join(tmpdir(), "mini-app-table-"));
mkdirSync(out, { recursive: true });

const freePort = () => new Promise((ok, no) => { const s = createServer(); s.once("error", no); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const until = async (what, fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { let v, e; try { v = await fn(); } catch (x) { e = x; } if (v) return v; if (Date.now() > end) throw new Error(`timed out waiting for ${what}${e ? `: ${e.message}` : ""}`); await new Promise((r) => setTimeout(r, 100)); } };
let failed = 0;
const check = async (name, fn) => { const t = Date.now(); try { await fn(); console.log(`ok   ${name} (${Date.now() - t} ms)`); } catch (e) { failed++; console.log(`FAIL ${name}: ${e.message}`); } };

const APP = "acme.deals";
const TABLES = {
  deals: { one: "deal", title: "name", fields: { name: "text!", stage: "choice: New | Talking | Won", value: "number", due: "date", owner: "link: people", notes: "long" } },
  people: { one: "person", many: "people", title: "name", fields: { name: "text!" } },
};
const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Deals</title></head><body><main class="page"><h1>Deals</h1><div id="find"></div><ul id="list" class="list"></ul></main>
<script type="application/json" data-mini-tables>${JSON.stringify(TABLES)}</script>
<script>
const deals = mini.table("deals"), people = mini.table("people");
const find = finder(document.getElementById("find"), "deals", { total: "value", onChange: draw });
function draw() { document.getElementById("list").replaceChildren(...find.apply(deals.all()).map((d) => { const li = document.createElement("li"); li.className = "item"; li.textContent = d.name; return li; })); }
window.fill = () => {
  const who = ["Asha", "Ben"].map((name) => people.add({ name }));
  for (let i = 0; i < 12; i++) deals.add({ name: "Deal " + (i + 1), stage: ["New", "Talking", "Won"][i % 3], value: 100 * (i + 1), due: "2026-12-" + String(i + 1).padStart(2, "0"), owner: who[i % 2].id, notes: "One\\nTwo" });
};
window.values = (field) => deals.all().map((d) => d[field]);
window.away = (n) => deals.archive(deals.all()[n].id);
deals.onChange(draw); draw();
</script></body></html>`;

/** The package Builder itself makes. */
async function makePackage() {
  const vite = await import(createRequire(join(root, "apps/builder/package.json")).resolve("vite").replace(/index\.cjs$/, "dist/node/index.js"));
  const server = await vite.createServer({ configFile: false, root: join(root, "apps/builder"), logLevel: "error", server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true } });
  try {
    const { installPackage } = await server.ssrLoadModule("/src/core/package.ts");
    const { withApp } = await server.ssrLoadModule("/src/core/app/history.ts");
    const { draftOf } = await server.ssrLoadModule("/src/core/blueprints.ts");
    const app = { html: PAGE, header: { name: "Deals", description: "Deals of a team.", icon: "list", permissions: [] }, turns: [], head: -1, snapshots: {} };
    const file = join(tmp, "deals.minipkg");
    writeFileSync(file, installPackage(withApp({ ...draftOf("focus"), id: APP, name: "Deals", publisherId: "acme", publisherName: "Acme" }, app)));
    return file;
  } finally { await server.close(); }
}

let browser, host;
try {
  const file = await makePackage(), port = await freePort(), url = `http://127.0.0.1:${port}`;
  host = spawn(binary, ["serve", "--dev", "--port", String(port), "--profile", join(tmp, "profile")], { env: { ...process.env, MINI_KEYSTORE: "keyfile", MINI_HOME: tmp, MINI_LOG_DIR: join(tmp, "logs") }, stdio: ["ignore", "pipe", "pipe"] });
  let text = "";
  for (const s of [host.stdout, host.stderr]) s.on("data", (d) => { text += d; });
  await until("Mini", () => /Mini host running/.test(text));
  const { token } = await (await fetch(`${url}/api/v1/dev/shell-token`)).json();
  const call = async (path, body) => { const r = await fetch(`${url}/api/v1${path}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) }); if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`); return r.json(); };
  const r = await call("/apps/install", { source: { kind: "file", path: file } });
  if (r.status === "review") await call("/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.filter((c) => !c.autoGranted).map((c) => c.id) });

  browser = await chromium.launch({ executablePath: chromePath(), args: ["--no-sandbox", "--no-proxy-server"] });
  const view = await (await browser.newContext({ viewport: { width: 1180, height: 800 }, acceptDownloads: true })).newPage();
  view.setDefaultTimeout(10000);
  // What some browsers do to a page in a frame: copying has to work all the same.
  await view.addInitScript(() => { Clipboard.prototype.writeText = () => Promise.reject(new Error("refused")); });
  const errors = [];
  view.on("pageerror", (e) => errors.push(e.message));
  await view.goto(`${url}/#/app/${APP}`);
  const frame = () => view.frames().filter((f) => f !== view.mainFrame() && !f.isDetached() && f.url().includes(`/apps/${APP}/`)).at(-1);
  await until("the app", () => frame()?.evaluate(() => typeof window.fill === "function"), 40000);
  await frame().evaluate(() => window.fill());
  const press = (name) => frame().getByRole("button", { name, exact: true }).click();
  const choose = (name, label) => frame().getByRole("combobox", { name, exact: true }).selectOption({ label });
  const cell = (row, column) => frame().locator(".rows .line").nth(row).locator("[role=gridcell]").nth(column);
  const values = (field) => frame().evaluate((f) => window.values(f), field);
  const says = (words) => until(`"${words}"`, async () => (await frame().locator("dialog[open]").first().innerText()).includes(words));
  const typing = () => frame().evaluate(() => document.querySelector("[data-mini-records-window]").shadowRoot.activeElement?.getAttribute("aria-label"));
  const same = async (what, get, want) => { let got; await until(what, async () => { got = await get(); return JSON.stringify(got) === JSON.stringify(want); }).catch(() => { throw new Error(`${what}: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`); }); };
  const picture = async (as) => { await view.waitForTimeout(300); await view.screenshot({ path: join(out, `${as}.png`) }); };

  await check("a value pressed twice is typed where it stands, and nothing gets ticked", async () => {
    await press("Records"); await press("Open the table");
    await cell(1, 3).dblclick();
    await same("the box", typing, "Value of Deal 2");
    await view.keyboard.type("lots"); await view.keyboard.press("Enter");
    await says("The value must be a number.");
    await picture("1-wrong");
    await view.keyboard.press("Control+a"); await view.keyboard.type("250"); await view.keyboard.press("Enter");
    await says("Value of Deal 2 is now 250.");
    if (await frame().locator('.rows [aria-selected="true"]').count()) throw new Error("a row is ticked");
  });
  await check("typing down a column waits for nothing, and Undo goes back one after the other", async () => {
    await cell(4, 3).dblclick();
    for (const v of ["1", "2", "3"]) { await view.keyboard.type(v); await view.keyboard.press("Enter"); await view.keyboard.press("Enter"); }
    await view.keyboard.press("Escape");
    await same("the values", () => values("value"), [100, 250, 300, 400, 1, 2, 3, 800, 900, 1000, 1100, 1200]);
// As fast as somebody presses it: none of the three is lost.
    for (let i = 0; i < 3; i++) await view.keyboard.press("Control+z");
    await same("taken back", async () => (await values("value")).slice(4, 7), [500, 600, 700]);
    await says("Value of Deal 2 is now 250.");
  });
  await check("a choice, a day and a linked record by keyboard, and a press elsewhere saves and still counts", async () => {
    await cell(0, 1).dblclick();
    await view.keyboard.press("Tab"); await same("the stage", typing, "Stage of Deal 1");
    await view.keyboard.press("ArrowDown"); await view.keyboard.press("Tab");
    await view.keyboard.press("Tab"); await view.keyboard.press("Tab"); await same("the owner", typing, "Owner of Deal 1");
    await view.keyboard.press("ArrowDown"); await view.keyboard.press("Enter");
    await says("Owner of Deal 1 is now Ben.");
    await same("the stage", async () => (await values("stage"))[0], "Talking");
    await cell(2, 3).dblclick(); await view.keyboard.type("333"); await press("Print or save");
    await same("the window", () => frame().locator("dialog[open] h2").first().textContent(), "Print or save deals");
    await same("the value", async () => (await values("value"))[2], 333);
    await press("Back");
  });
  await check("in the dark and 400 pixels wide the box stays in sight", async () => {
    await view.emulateMedia({ colorScheme: "dark" }); await view.setViewportSize({ width: 400, height: 760 });
    await frame().locator(".sheet").press("End"); await view.keyboard.press("Enter");
    for (let i = 0; i < 2; i++) await view.keyboard.press("Tab");
    const [box, sheet] = [await frame().locator(".cell").boundingBox(), await frame().locator(".sheet").boundingBox()];
    if (box.x < sheet.x - 1 || box.x + box.width > sheet.x + sheet.width + 1 || box.y < sheet.y || box.y + box.height > sheet.y + sheet.height) throw new Error(`${JSON.stringify(box)} is not in ${JSON.stringify(sheet)}`);
    await picture("2-narrow-dark");
    await view.keyboard.press("Escape"); await view.emulateMedia({ colorScheme: "light" }); await view.setViewportSize({ width: 1180, height: 800 });
    await press("Close");
  });
  await check("a report split twice is a table with its totals, and says whether archived records count", async () => {
    await frame().evaluate(() => { window.away(11); window.away(10); });
    await same("the total of the list", () => frame().locator(".mk-sum").textContent(), "Total value: 5,583 · Archived: 2,300");
    await press("Reports"); await press("New report"); await press("Add a figure or chart");
    await choose("Count", "Total value"); await choose("Split by", "Owner"); await choose("And by", "Stage");
    const table = () => frame().locator("table.across tr").evaluateAll((rows) => rows.map((x) => [...x.children].map((c) => c.textContent)));
    await same("the table", async () => (await table())[0], ["Owner", "New", "Talking", "Won", "Total"]);
    await press("Add");
    await frame().getByRole("textbox", { name: "Name" }).fill("Owners and stages"); await press("Save"); await says("Saved.");
    await same("with the archived ones", async () => (await table()).at(-1).at(-1), "7,883");
    await choose("Archived", "Without archived");
    await same("without them", async () => (await table()).at(-1).at(-1), "5,583");
    await picture("3-split-twice");
    await view.setViewportSize({ width: 400, height: 760 }); await view.emulateMedia({ colorScheme: "dark" }); await picture("4-split-twice-narrow-dark");
  });
  await check("a number in a report opens its records, one of them opens, and the list is there again", async () => {
    await view.emulateMedia({ colorScheme: "light" }); await view.setViewportSize({ width: 1180, height: 800 });
    await press("New report"); await frame().getByRole("textbox", { name: "Name" }).fill("By day"); await press("Add a figure or chart");
    await choose("Split by", "Due"); await press("Add"); await press("Save"); await says("Deals by day");
    const chart = frame().locator(".report svg[role=img]").first(), room = await chart.boundingBox();
    await chart.click({ position: { x: room.width / 2, y: room.height / 2 } });
    const those = () => frame().locator(".those li").evaluateAll((all) => all.map((x) => x.textContent));
    await until("the records of a step", async () => (await those()).length === 1);
    await press("Back");
    await choose("Report", "Overview");
    await picture("5-overview");
    await frame().getByRole("button", { name: /^Deals by stage, Won: \d/ }).click();
    await same("the records of a bar", async () => (await those()).length, 4);
    await picture("6-those");
    await view.setViewportSize({ width: 360, height: 700 }); await picture("7-those-narrow"); await press("Back"); await picture("8-overview-narrow");
    await frame().getByRole("button", { name: /^Deals by stage, Won: \d/ }).click();
    await frame().locator(".those button").first().click();
    await until("Mini's window of that deal", () => frame().locator("mini-record").count());
    await picture("9-one-narrow");
    await view.keyboard.press("Escape");
    await press("Reports"); await says("Deals by stage: Won");
    await frame().locator("footer").getByRole("button", { name: "Select several" }).click(); await says("Select several deals");
    await same("the ones that can be ticked", () => frame().locator(".rows .line").count(), 3);
    await picture("10-several-narrow"); await press("Done");
    await view.setViewportSize({ width: 1180, height: 800 });
  });
  await check("the table is narrowed down by a filter, its rows are copied, and the filter is there after a reload", async () => {
    await press("Records"); await press("Open the table"); await press("Filter");
    await choose("Stage is", "New"); await press("Add another");
    await frame().getByRole("combobox", { name: "Filter by" }).nth(1).selectOption({ label: "Value" });
    await frame().getByRole("textbox", { name: "Value is at least" }).fill("300");
    const left = () => frame().locator(".rows .f").allTextContents();
    await same("the ones that are left", left, ["Deal 4", "Deal 7", "Deal 10"]);
    await picture("11-filter");
    await frame().locator(".sheet").focus(); await view.keyboard.press("Control+a"); await view.keyboard.press("Control+c");
    await says("3 deals are copied.");
    // The browser refuses the page the clipboard here (see above), so a selection was copied from inside Mini's own window.
    const search = frame().locator("dialog").getByRole("searchbox", { name: "Search deals" });
    await search.focus(); await view.keyboard.press("Control+v");
    const pasted = await search.inputValue();
    if (!/^Name\s?Stage\s?Value.*Deal 4\s?New\s?400/.test(pasted)) throw new Error(`pasted: ${pasted}`);
    await search.fill("");
    await view.setViewportSize({ width: 360, height: 700 }); await view.emulateMedia({ colorScheme: "dark" }); await picture("12-filter-narrow-dark");
    await view.reload(); await until("the app", () => frame()?.evaluate(() => typeof window.fill === "function"), 40000);
    await press("Records"); await press("Open the table");
    await same("the ones that are left the next time", left, ["Deal 4", "Deal 7", "Deal 10"]);
    await frame().getByRole("button", { name: /^Take off/ }).first().click(); await frame().getByRole("button", { name: /^Take off/ }).click();
    await says("10 deals"); await press("Close");
  });
  await check("a part of a report is about several values at once", async () => {
    await press("Reports"); await press("New report"); await press("Add a figure or chart");
    await choose("Split by", "Owner"); await choose("Only those with", "Stage"); await choose("That is", "Several of them…");
    await frame().getByRole("checkbox", { name: "Talking" }).press("Space");
    await says("Deals by owner, New or Talking");
    await picture("13-any-narrow-dark"); await view.emulateMedia({ colorScheme: "light" }); await view.setViewportSize({ width: 1180, height: 800 }); await picture("14-any");
    await press("Add"); await frame().getByRole("textbox", { name: "Name" }).fill("Open work"); await press("Save"); await until("the report", () => frame().getByRole("button", { name: /^Deals by owner, New or Talking, Ben: 5/ }).count());
    await press("Close");
  });
  await check("a report is about days of one's own, typed or picked", async () => {
    await press("Reports"); await choose("Report", "By day"); await choose("Time", "Other dates…");
    const day = (name) => frame().getByLabel(name, { exact: true });
    await day("From").fill("2026-12-02");
    await day("To").focus(); await view.keyboard.type("12042026"); await view.keyboard.press("Enter");
    await until("three days of the chart", async () => (await frame().locator(".report svg[role=img]").getAttribute("aria-label")).startsWith("Deals by day: December 2, 2026 1, December 3, 2026 1, December 4, 2026 1"));
    if (/December 5/.test(await frame().locator(".report svg[role=img]").getAttribute("aria-label"))) throw new Error("it goes on after the last day");
    await picture("15-days");
    await view.setViewportSize({ width: 360, height: 700 }); await picture("16-days-narrow"); await view.setViewportSize({ width: 1180, height: 800 });
    await choose("Time", "Last year"); await says("Nothing to show for this time."); await press("Close");
  });
  await check("nothing failed in the page", async () => { if (errors.length) throw new Error(errors.join("; ")); });
} catch (e) {
  failed++;
  console.log(`FAIL ${e.stack}`);
} finally {
  await browser?.close();
  if (host && host.exitCode === null) await new Promise((done) => { host.once("exit", done); host.kill("SIGTERM"); setTimeout(() => host.kill("SIGKILL"), 5000).unref(); });
  rmSync(tmp, { recursive: true, force: true });
}
console.log(failed ? `${failed} failed` : `all passed, pictures in ${out}`);
process.exit(failed ? 1 : 0);
