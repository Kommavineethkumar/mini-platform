// A log of a watched page in Tables and Notes, against the real host (`--binary target/debug/mini` or MINI_E2E_BINARY): the real workers
// in Mini's own runtime, the real folder, the real views. The rows are sent as the Browser's worker sends them (apps/browser/src/watch/log/
// log.ts); the check of a page itself needs the public web and is covered by log.test.ts there.
import assert from "node:assert/strict";
import { appendFileSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const COLUMNS = ["Time", "Value", "Page"], PAGE = "https://fx.example/usd-inr";
try {
  assert.ok(t.host.install, "watch-log.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  for (const app of ["tables", "notes"]) await t.host.install(`dev.mini.${app}`);
  const run = async (action, input) => {
    const r = await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) });
    const v = await r.json();
    assert.equal(v.status, "ok", JSON.stringify(v));
    return v.output;
  };
  const disk = (p) => join(t.host.workspace, p), text = (p) => readFileSync(disk(p), "utf8");
  const row = (time, value) => [`2026-12-24 ${time}`, value, PAGE], add = (path, ...rows) => run("tables.append.v1", { path, columns: COLUMNS, rows, once: true });
  let path = "";

  await check("a new table takes rows once, in Mini's own runtime, and a formula stays text", async () => {
    ({ path } = await run("tables.create.v1", { name: "Dollar to rupee", columns: COLUMNS }));
    assert.deepEqual(await add(path, row("09:00", "84.91"), row("10:00", "84.87")), { added: 2, had: 0 });
    assert.deepEqual(await add(path, row("10:00", "84.87"), row("11:00", "=1+1")), { added: 1, had: 1 });
    assert.equal(text(path), `\ufeffTime,Value,Page\r\n2026-12-24 09:00,84.91,${PAGE}\r\n2026-12-24 10:00,84.87,${PAGE}\r\n2026-12-24 11:00,'=1+1,${PAGE}\r\n`);
  });

  await check("a log that is open in Tables shows the new row, and the person's own column takes part", async () => {
    writeFileSync(disk("Rates.csv"), `Time,Value,Page,My note\n${["09:00,84.91", "10:00,84.87", "11:00,85.02", "12:00,85.10", "13:00,84.98"].map((l) => `2026-12-24 ${l},${PAGE},${l.startsWith("11") ? "after the news" : ""}\n`).join("")}`);
    const { page, frame } = await t.open("dev.mini.tables", { params: { path: "Rates.csv" } });
    await frame.getByText("after the news").waitFor();
    assert.deepEqual(await add("Rates.csv", row("14:00", "84.76")), { added: 1, had: 0 });
    await frame.getByText("84.76").waitFor({ timeout: 15000 });
    const time = await frame.getByText("2026-12-24 14:00").evaluate((e) => [e.scrollWidth, e.offsetWidth]);
    assert.ok(time[0] <= time[1], `the time is cut off: ${time.join(" in ")} px`);
    await snap(page, "watch-log-tables");
    await page.close();
  });

  await check("while the person has a change that is not saved the row waits, and it lands once they save", async () => {
    const { page, frame } = await t.open("dev.mini.tables", { params: { path: "Rates.csv" } });
    const cell = frame.getByText("after the news");
    await cell.dblclick();
    await page.keyboard.type(" on TV"); await page.keyboard.press("Enter");
    await page.waitForTimeout(1200);
    const before = text("Rates.csv"), waits = await add("Rates.csv", row("15:00", "84.70"));
    assert.equal(waits.why, "unsaved"); assert.equal(waits.wait, true);
    assert.equal(text("Rates.csv"), before);
    await page.keyboard.press(process.platform === "darwin" ? "Meta+s" : "Control+s");
    for (let i = 0; i < 40 && text("Rates.csv") === before; i++) await page.waitForTimeout(250);
    assert.match(text("Rates.csv"), /on TV/);
    let landed;
    for (let i = 0; i < 20; i++) { landed = await add("Rates.csv", row("15:00", "84.70")); if (landed.added || landed.had) break; await page.waitForTimeout(250); }
    assert.equal(landed.added, 1);
    assert.match(text("Rates.csv"), /on TV[\s\S]*84\.70/);
    await page.close();
  });

  await check("a file another program has open, and one that was moved, are left alone", async () => {
    writeFileSync(disk(".~lock.Rates.csv#"), "x");
    assert.equal((await add("Rates.csv", row("16:00", "1"))).why, "open");
    rmSync(disk(".~lock.Rates.csv#"));
    renameSync(disk("Rates.csv"), disk("Moved.csv"));
    const gone = await add("Rates.csv", row("16:00", "1"));
    assert.deepEqual([gone.why, gone.wait, existsSync(disk("Rates.csv"))], ["gone", false, false]);
    assert.equal((await add("Moved.csv", row("16:00", "84.66"))).added, 1);
  });

  await check("a log of 400,000 rows takes one more in under 2 seconds", async () => {
    writeFileSync(disk("Long.csv"), "Time,Value,Page\n");
    for (let i = 0; i < 4; i++) appendFileSync(disk("Long.csv"), `2026-12-01 09:00,84.1,${PAGE}\n`.repeat(100_000));
    const from = Date.now();
    assert.deepEqual(await add("Long.csv", row("09:00", "84.91")), { added: 1, had: 0 });
    assert.ok(Date.now() - from < 2000, `${Date.now() - from} ms`);
  });

  await check("a note keeps what the person wrote, and takes a line once under the log's own heading", async () => {
    const { id } = await run("notes.create.v1", { text: "# Trip to India\n\nChange money when a dollar is over 85 rupees.", kind: "note" });
    const lines = ["09:00: 84.91", "10:00: 84.87", "11:00: 85.02"].map((l) => `- 2026-12-24 ${l}`);
    await run("notes.append.v1", { id, text: lines.slice(0, 2).join("\n"), heading: "Dollar to rupee", once: true });
    const { note } = await run("notes.append.v1", { id, text: lines.slice(1).join("\n"), heading: "Dollar to rupee", once: true });
    assert.equal(note.text, `# Trip to India\n\nChange money when a dollar is over 85 rupees.\n\n## Dollar to rupee\n\n${lines.join("\n")}`);
    const { page, frame } = await t.open("dev.mini.notes", { params: { noteId: id } });
    await frame.waitForSelector("textarea.body");
    const next = "- 2026-12-24 12:00: 85.10";
    await run("notes.append.v1", { id, text: next, heading: "Dollar to rupee", once: true });
    await frame.waitForFunction((line) => document.querySelector("textarea.body")?.value.endsWith(line), next, { timeout: 10000 });
    await snap(page, "watch-log-notes");
    await page.close();
  });

  await check("a table in a workspace without a folder asks for one, and the log starts by itself when it is made", async () => {
    const api = async (method, path, body) => { const r = await fetch(`${t.host.url}/api/v1${path}`, { method, headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify(body) }); assert.ok(r.ok, `${path} ${r.status}`); return r.json().catch(() => null); };
    const ws = await api("POST", "/local/workspaces", { name: "Money" });
    await api("PUT", "/contexts/active", { workspace: ws.id });
    const { page, frame } = await t.open("dev.mini.browser", { shell: "Browser", w: 1240, h: 760, fresh: true });
    await run("browser.watch.create.v1", { url: PAGE, title: "Dollar to rupee", check: false });
    // In Mini's own window the page's menu is in the band at the top, not in the Browser's view.
    await page.getByRole("button", { name: "More", exact: true }).first().click();
    await page.getByRole("menuitem", { name: /^More…?/ }).last().click();
    await page.getByRole("menuitem", { name: "Watched pages" }).click();
    await frame.locator(".wp-row").getByRole("button", { name: /^More for/ }).click();
    await frame.getByRole("menuitem", { name: "Keep a log…" }).click();
    const dialog = frame.getByRole("dialog", { name: "Dollar to rupee" });
    await dialog.getByRole("button", { name: "Start a log" }).click();
    await frame.getByRole("menuitem", { name: /New table/ }).click();
    await dialog.getByText("This workspace has no folder to save in yet.").waitFor();
    await snap(page, "watch-log-no-folder");
    await dialog.getByRole("button", { name: "Set up a folder" }).click();
    await page.getByRole("button", { name: "Make a folder for me" }).waitFor();
    await snap(page, "watch-log-folder-sheet");
    await page.getByRole("button", { name: "Make a folder for me" }).click();
    await dialog.getByText(/Dollar to rupee\.csv/).waitFor({ timeout: 20000 });
    await snap(page, "watch-log-folder-made");
    assert.deepEqual((await run("tables.files.v1", {})).files.map((f) => f.name), ["Dollar to rupee.csv"]);
    await page.close();
  });
} finally { await t.close(); }
// The shell asks for things that are not there yet (a picture, an app's setting), as in browser-watch.e2e.mjs.
done(t.errors.filter((e) => !/status of 404/.test(e)));
