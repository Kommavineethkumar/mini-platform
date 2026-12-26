// Saved data in Builder, for real (docs/design/builder-saved-data.md): Asha's own Mini, an app with two lists that link and a
// setting, looked after under Data: what was put in while trying the app, and then the app's own records in Mini.
//   CHROME=/path/to/chromium node tools/e2e/builder-saved-data.e2e.mjs [--binary target/debug/mini] [--out DIR] [--dist apps/builder/dist]
// `--dist`: a Builder just built is served in place of the one inside the binary. Not exercised: a model writing the app (a stand-in
// on this computer answers with a fixed page), and records shared with a workspace.
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { BUILDER, check, must, plan, run, sleep, team, until, words, written } from "./builder-rig.mjs";

const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Job board</title></head><body><main class="page"><h1>Job board</h1>
<form id="add" class="toolbar"><input id="who" class="field grow" aria-label="Job" placeholder="Job"><button class="button primary">Add job</button></form><ul id="list" class="list"></ul>
<label class="label">Goal for the week <input id="goal" class="field" type="number"></label></main>
<script type="application/json" data-mini-tables>{"clients":{"one":"client","title":"name","fields":{"name":"text!","email":"email"}},"jobs":{"one":"job","title":"name","fields":{"name":"text!","status":"choice:To do|In progress|Waiting|Done","client":"link:clients","due":"date","price":"number","paid":"yesno","notes":"long","tags":"list"}}}</script>
<script>
const jobs = mini.table("jobs"), list = document.getElementById("list"), goal = document.getElementById("goal");
function draw() { list.replaceChildren(...jobs.all().slice(0, 50).map((o) => { const li = document.createElement("li"); li.className = "item"; li.textContent = o.name + " · " + o.status; return li; })); }
jobs.onChange(draw); draw();
goal.value = JSON.parse(localStorage.getItem("app:settings") || '{"goal":5}').goal;
goal.addEventListener("input", () => localStorage.setItem("app:settings", JSON.stringify({ goal: Number(goal.value), showDone: true })));
document.getElementById("add").addEventListener("submit", (e) => { e.preventDefault(); const who = document.getElementById("who"); try { jobs.add({ name: who.value.trim() }); who.value = ""; } catch (err) { list.title = err.message; } });
</script></body></html>`;
const sheet = `Job,Status,Client,Due,Price,Paid,Tags
Repaint the front room,In progress,Harbor Dental,2027-01-14,1240,no,"paint, indoor"
Fix the garden gate,To do,Maple Street School,2027-01-20,180,no,outdoor
Two new shelves,Finished,Harbor Dental,2026-12-12,320.5,yes,"wood, indoor"
Replace the hall lights,Waiting,Corner Bakery,2027-02-02,560,no,electric
,To do,Corner Bakery,2027-02-03,90,no,
Sand the old table,Done,Maple Street School,2026-12-19,210,yes,wood
`;
const many = `Job,Status,Price\n${Array.from({ length: 5000 }, (_, i) => `Visit ${String(i + 1).padStart(4, "0")},${["To do", "In progress", "Waiting", "Done"][i % 4]},${(i * 37) % 900}`).join("\n")}\n`;
const at = process.argv.indexOf("--dist"), dist = at > 0 ? resolve(process.argv[at + 1]) : "";

await run(async () => {
  const { all: [asha] } = await team(["Asha"]);
  if (dist) await asha.view.context().route((u) => u.pathname.includes(`/apps/${BUILDER}/`), async (route) => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname).split(`/apps/${BUILDER}/`)[1]?.replace(/^[^/]*\//, "") ?? "";
    const file = [join(dist, path)].find((f) => path && !path.includes("..") && existsSync(f) && !f.endsWith("/"));
    if (!file) return route.continue();
    // The page itself goes through Mini, which writes its own lines into it: only its links to our files are ours.
    const type = { js: "text/javascript", css: "text/css", html: "text/html", svg: "image/svg+xml", json: "application/json" }[file.split(".").pop()] ?? "application/octet-stream";
    const real = file.endsWith(".html") ? await route.fetch().catch(() => null) : null;
    return route.fulfill({ status: 200, headers: { ...(real ? real.headers() : {}), "content-type": type, "access-control-allow-origin": "*" }, body: readFileSync(file) });
  });
  const b = () => asha.frame(BUILDER);
  const dv = () => b().locator(".bd-dv");
  const cell = (row, col) => dv().locator(`.bd-dv-rows [aria-rowindex="${row + 2}"] [role=gridcell]`).nth(col + 1);
  const said = async (text, ms = 8000) => until(`Data to say "${text}"`, async () => { asha.dv = (await words(dv())).replace(/\s+/g, " "); return asha.dv.includes(text); }, ms).catch((e) => { throw new Error(`${e.message}; it says "${asha.dv?.slice(0, 700)}"`); });
  const more = async (label) => { await dv().getByRole("button", { name: "More for this data" }).click(); await b().getByRole("menuitem", { name: label }).click(); };
  const mode = (label) => b().locator("header").getByRole("radio", { name: label, exact: true }).or(b().locator("header").getByRole("tab", { name: label, exact: true })).or(b().locator("header").getByRole("button", { name: label, exact: true })).first().click();
  const importing = async (file, text) => { await b().locator('input[type=file][accept*="csv"]').setInputFiles({ name: file, mimeType: "text/csv", buffer: Buffer.from(text) }); await b().getByText("Match the columns").waitFor(); };
  const both = async (name) => { await asha.picture(name); await asha.view.emulateMedia({ colorScheme: "dark" }); await asha.picture(`${name}-dark`); await asha.view.emulateMedia({ colorScheme: "light" }); };

  await check("Data shows for an app that keeps something, and says whose it is", async () => {
    await asha.build("Keep our jobs", [plan("Job board"), written("Job board", page)], 1);
    await mode("Data");
    await said("Data from trying it here");
    await both("1-empty");
  });
  await check("a spreadsheet comes in: columns matched, a bad row left out, words asked about, names added", async () => {
    await dv().locator(".bd-dv-list", { hasText: "Jobs" }).click();
    await dv().getByRole("button", { name: "Import a spreadsheet" }).click();
    await asha.picture("2-import");
    await importing("jobs.csv", sheet);
    await both("3-match");
    await b().getByRole("button", { name: "See what will happen" }).click();
    await b().getByRole("combobox", { name: "What Finished means" }).selectOption("Done").catch(async () => { await b().getByLabel("What Finished means").click(); await b().getByRole("option", { name: "Done" }).click(); });
    await sleep(400);
    await both("4-check");
    await b().getByRole("button", { name: "Import 5 jobs" }).click();
    await said("Imported 5 jobs.");
    await said("Clients 3");
    await both("5-table");
  });
  await check("the running app has them at once", async () => {
    await mode("Try it");
    await until("the app to show them", async () => { const f = asha.view.frames(); for (const x of f) if ((await x.locator("#list li").count().catch(() => 0)) === 5) return true; return false; }, 8000);
    await mode("Data");
  });
  await check("a value changes in place, a wrong one is said beside it, and undo puts it back", async () => {
    await cell(1, 4).dblclick();
    await b().locator(".bd-dv-box input").fill("a lot");
    await b().locator(".bd-dv-box input").press("Enter");
    await b().locator(".bd-dv-said").waitFor();
    await asha.picture("6-wrong");
    await b().locator(".bd-dv-box input").fill("195");
    await b().locator(".bd-dv-box input").press("Enter");
    await said("Changed the price of Fix the garden gate.");
    must((await words(cell(1, 4))).includes("195"), "the price did not change");
    await dv().getByRole("button", { name: "Undo", exact: true }).click();
    await said("Taken back");
    must((await words(cell(1, 4))).includes("180"), "the price is not back");
  });
  await check("one record opens beside the table and is changed there", async () => {
    await dv().getByRole("button", { name: "Open Repaint the front room" }).click();
    await b().getByLabel("Notes", { exact: true }).fill("Two coats. Ask about the colour first.");
    await both("7-record");
    await b().getByRole("button", { name: "Save changes" }).click();
    await said("Changed Repaint the front room.");
  });
  await check("several are changed and deleted at once, and both come back", async () => {
    await dv().getByRole("checkbox", { name: "Tick Fix the garden gate" }).click();
    await dv().getByRole("checkbox", { name: "Tick Replace the hall lights" }).click();
    await both("8-ticked");
    await dv().getByRole("button", { name: "Change", exact: true }).click();
    await b().getByRole("dialog").getByLabel("Status").selectOption("Done").catch(() => {});
    await asha.picture("9-change-many");
    await b().getByRole("button", { name: "Change 2", exact: true }).click();
    await said("Set the status to Done in 2 jobs.");
    await dv().getByRole("button", { name: "Delete", exact: true }).click();
    await asha.picture("10-delete");
    await b().getByRole("button", { name: "Delete 2 jobs" }).click();
    await said("Deleted 2 jobs.");
    await dv().getByRole("button", { name: "Changes", exact: true }).click();
    await both("11-changes");
    await b().getByRole("button", { name: "Undo: Deleted 2 jobs." }).click();
    await said("Taken back: Deleted 2 jobs.");
    await said("5 jobs");
  });
  await check("a deleted client says which jobs lose their link", async () => {
    await dv().locator(".bd-dv-list", { hasText: "Clients" }).click();
    await dv().getByRole("checkbox", { name: "Tick Harbor Dental" }).click();
    await dv().getByRole("button", { name: "Delete", exact: true }).click();
    must((await words(b().getByRole("alertdialog"))).includes("2 links from other records"), await words(b().getByRole("alertdialog")));
    await b().getByRole("button", { name: "Cancel" }).click();
    await dv().locator(".bd-dv-list", { hasText: "Jobs" }).click();
  });
  await check("it exports a spreadsheet and a copy, and the copy brings back what was deleted", async () => {
    const got = async (label) => { const d = asha.view.waitForEvent("download"); await more(label); const x = await d; return readFileSync(await x.path(), "utf8"); };
    const csv = await got("Export jobs as a spreadsheet");
    must(csv.includes("Harbor Dental") && csv.includes("Two coats"), csv.slice(0, 300));
    const copy = await got("Save a full copy");
    await dv().getByRole("checkbox", { name: "Tick all jobs in the list" }).click();
    await dv().getByRole("button", { name: "Delete", exact: true }).click();
    await b().getByRole("button", { name: "Delete 5 jobs" }).click();
    await said("Deleted 5 jobs.");
    await b().locator('input[type=file][accept*="json"]').last().setInputFiles({ name: "copy.json", mimeType: "application/json", buffer: Buffer.from(copy) });
    await b().getByRole("button", { name: "Bring back 5" }).click();
    await said("Brought back 5 records from a copy.");
  });
  await check("5,000 rows come in, scroll and search quickly", async () => {
    await dv().getByRole("button", { name: "Import", exact: true }).click();
    await importing("visits.csv", many);
    await b().getByRole("button", { name: "See what will happen" }).click();
    const t = Date.now();
    await b().getByRole("button", { name: "Import 5,000 jobs" }).click({ timeout: 30000 });
    await said("Imported 5,000 jobs.", 30000);
    console.log(`     brought in after ${Date.now() - t} ms`);
    const drawn = await dv().locator(".bd-dv-rows > .bd-dv-line").count();
    must(drawn < 80, `${drawn} rows are drawn`);
    const s = Date.now();
    await dv().getByRole("searchbox").fill("Visit 4321");
    await said("1 of 5,005 jobs");
    console.log(`     found after ${Date.now() - s} ms`);
    await dv().getByRole("searchbox").fill("");
    await both("12-many");
    await dv().getByRole("button", { name: "Undo", exact: true }).click();
    await said("5 jobs", 20000);
  });
  await check("what is kept outside the lists is changed without breaking it", async () => {
    await mode("Try it");
    let f; await until("the app", async () => { for (const x of asha.view.frames()) if (await x.locator("#goal").count().catch(() => 0)) { f = x; return true; } return false; });
    await f.locator("#goal").click(); await f.locator("#goal").fill("8");
    await sleep(700);
    await mode("Data");
    await dv().locator(".bd-dv-list", { hasText: "Everything else" }).click();
    await said("Settings");
    if (!(await b().getByLabel("Goal", { exact: true }).count())) await b().locator(".bd-dv-value-head").first().click();
    await b().getByLabel("Goal", { exact: true }).fill("lots");
    await b().getByLabel("Goal", { exact: true }).press("Enter");
    await said("This must be a number.");
    await b().getByLabel("Goal", { exact: true }).fill("12");
    await b().getByLabel("Goal", { exact: true }).press("Enter");
    await said("Changed");
    await both("13-values");
  });
  await check("the app's own records in Mini are read and changed there, never mixed with the trial", async () => {
    await b().getByRole("button", { name: "Publish", exact: true }).click();
    await b().getByRole("button", { name: "Add to my Mini", exact: true }).click();
    await asha.says("Job board is ready");
    const id = (await asha.apps()).find((a) => a.manifest.name === "Job board").id;
    await asha.press("Open Job board");
    await until("the app", async () => (await words(asha.frame(id).locator("h1"))) === "Job board");
    const app = asha.frame(id);
    // The page shows a moment before its script has read what is saved and listens: a press before that adds nothing.
    await until("the app to add a job", async () => {
      if (await app.locator("#list li").count()) return true;
      await app.getByLabel("Job", { exact: true }).fill("Real job for Sam"); await app.getByRole("button", { name: "Add job" }).click();
      await sleep(400);
      if (!(await app.locator("#list li").count())) { console.log("     the app was not ready for the first press"); return false; }
      return true;
    });
    await sleep(600);
    await asha.view.getByRole("button", { name: "Builder", exact: true }).first().click();
    await sleep(500);
    if (!(await dv().count())) await mode("Data");
    else { await mode("Try it"); await mode("Data"); }
    await dv().getByText("In your Mini", { exact: true }).click();
    await dv().locator(".bd-dv-list", { hasText: "Jobs" }).click();
    await said("Real job for Sam");
    must(!asha.dv.includes("Fix the garden gate"), "the trial's jobs show as Mini's");
    await both("14-mini");
    await dv().getByRole("button", { name: "Import", exact: true }).click();
    await importing("jobs.csv", sheet);
    await b().getByRole("button", { name: "See what will happen" }).click();
    await b().getByRole("button", { name: "Import 5 jobs" }).click();
    await said("Imported 5 jobs.", 20000);
    await cell(0, 4).dblclick();
    await b().locator(".bd-dv-box input").fill("75");
    await b().locator(".bd-dv-box input").press("Enter");
    await said("Changed the price of");
    await both("15-mini-import");
    await dv().getByRole("button", { name: "Changes", exact: true }).click();
    await b().getByRole("button", { name: "Undo: Imported 5 jobs." }).click();
    await said("Taken back: Imported 5 jobs.", 20000);
    await said("Clients 0");
    await asha.view.getByRole("button", { name: "Job board", exact: true }).first().click();
    await until("the app to hold only its own job", async () => (await asha.frame(id).locator("#list li").count()) === 1, 10000);
  });
  await check("some of the trial are copied to Mini: what is there is skipped, linked clients come too, and one Undo takes it back", async () => {
    await asha.view.getByRole("button", { name: "Builder", exact: true }).first().click();
    await sleep(800);
    await dv().getByText("Trying it here", { exact: true }).click();
    await said("Repaint the front room");
    // One of the same name is in Mini already.
    await cell(1, 0).dblclick();
    await b().locator(".bd-dv-box input").fill("real job for sam ");
    await b().locator(".bd-dv-box input").press("Enter");
    await said("Changed the name of");
    await dv().getByRole("checkbox", { name: "Tick all jobs in the list" }).click();
    await dv().getByRole("button", { name: "Copy to your Mini" }).click();
    await b().getByRole("button", { name: "Copy 4 jobs" }).waitFor();
    const says = await words(b().getByRole("dialog"));
    must(/1\s*there already, skipped/.test(says) && says.includes("3 clients come too"), says);
    await both("21-copy-check");
    await b().getByRole("button", { name: "Copy 4 jobs" }).click();
    await said("Copied 4 jobs to your Mini.", 20000);
    await said("5 jobs");
    await said("Harbor Dental");
    await both("22-copied");
    await dv().getByRole("button", { name: "Undo", exact: true }).click();
    await said("Taken back: Copied 4 jobs to your Mini.", 20000);
    await said("Clients 0");
  });
  await check("what was put in is there after Builder is closed and opened again, and gone after Start over", async () => {
    const back = async () => {
      await sleep(900);
      await asha.view.reload();
      await until("Builder", async () => { if (!b()) await asha.view.getByRole("button", { name: "Builder", exact: true }).first().click(); return b() && (await words(b().locator("body"))).includes("Job board"); });
      if (!(await b().getByRole("button", { name: "Publish", exact: true }).count())) await b().getByText("Job board", { exact: true }).first().click();
      await b().getByRole("button", { name: "Publish", exact: true }).waitFor();
    };
    await back();
    // In the app itself first, then in Data.
    await until("the app to show them", async () => { for (const x of asha.view.frames()) if ((await x.locator("#goal").count().catch(() => 0)) && (await x.locator("#list li").count()) === 5) return true; return false; }, 8000);
    await both("23-again");
    await mode("Data");
    await said("It stays until you start over.");
    await dv().locator(".bd-dv-list", { hasText: "Jobs" }).click();
    await said("Repaint the front room");
    await both("24-again-data");
    await more("Start over");
    await said("Started over");
    await back();
    await mode("Data");
    await said("Jobs 0");
    // The app is as it was for the last check.
    await dv().locator(".bd-dv-list", { hasText: "Jobs" }).click();
    await dv().getByRole("button", { name: "Import a spreadsheet" }).click();
    await importing("jobs.csv", sheet);
    await b().getByRole("button", { name: "See what will happen" }).click();
    await b().getByRole("button", { name: "Import 5 jobs" }).click();
    await said("Imported 5 jobs.");
  });
  await check("on a phone the lists are a menu and a record covers the table", async () => {
    await asha.view.getByRole("button", { name: "Builder", exact: true }).first().click();
    await asha.view.setViewportSize({ width: 420, height: 860 });
    await sleep(800);
    await dv().getByText("Trying it here", { exact: true }).click();
    await until("the trial's jobs", async () => (await dv().locator(".bd-dv-rows > .bd-dv-line").count()) >= 5);
    await both("16-phone");
    must(await dv().evaluate((e) => e.scrollWidth <= e.clientWidth), "Data is wider than its place");
    await dv().getByRole("button", { name: "Open Repaint the front room" }).click();
    await asha.picture("17-phone-record");
    await b().getByRole("button", { name: "Close", exact: true }).click();
    await dv().getByRole("checkbox", { name: "Tick Fix the garden gate" }).click();
    await asha.picture("18-phone-ticked");
    must(await dv().getByRole("checkbox", { name: "Tick Fix the garden gate" }).isChecked(), "the tick does not show");
    await dv().getByRole("button", { name: "Untick all" }).click();
    await dv().getByRole("button", { name: "Import", exact: true }).click();
    await importing("jobs.csv", sheet);
    await asha.picture("19-phone-match");
    await b().getByRole("button", { name: "See what will happen" }).click();
    await b().getByRole("button", { name: /^Import/ }).last().waitFor();
    await both("20-phone-check");
  });
});
