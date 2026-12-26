// Editor Labs "Tables as a grid" (labsGrid) against a running host: a .csv edited as a table and really saved, byte for byte
// where nothing changed; keys; a paste from the clipboard; the switch off.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const file = (name) => join(t.host.workspace, name);
const put = (name, text) => writeFileSync(file(name), text);
const disk = (name) => readFileSync(file(name), "utf8");
const until = async (what, fn) => { for (let i = 0; i < 60; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 100)); } assert.fail(`timed out: ${what}`); };

const PLAN = `Item,Owner,Status,Due,Hours,Budget,Notes
Venue booked,Asha,Done,2026-02-03,6,"4,200.00",Room for 80 people
"Food, tea and coffee",Tomas,In progress,2026-02-18,12,"2,850.00","Ask for one vegan option, and labels"
Printed programme,Mei,In progress,2026-02-20,9.5,640.00,A5 folded
Speaker travel,Asha,Waiting,2026-02-21,4,"3,115.50","Two trains, one flight"
Sound and lights,Jonas,Not started,2026-02-24,16,"1,980.00","He said ""after the rehearsal"""
Name badges,Mei,Not started,2026-02-25,3,120.00,
Opening talk,Tomas,In progress,2026-02-26,8,0.00,"Draft one:
short and warm"
Photographer,Jonas,Done,2026-02-26,2,750.00,Half day
Thank-you notes,Asha,Not started,2026-03-04,5,60.00,
Survey,Mei,Not started,2026-03-05,2.5,0.00,Five questions at most
Room signs,Jonas,Waiting,2026-02-25,2,85.00,Same style as the programme
Volunteers,Asha,In progress,2026-02-19,7,0.00,Eight so far
`;
put("plan.csv", PLAN);
put("crlf.csv", "name;price\r\nLamp;3,50\r\nDesk;120,00\r\n");
put("broken.csv", 'a,b\n1,"never closed\n2,3\n');
put("blank.csv", "");
put("big.csv", `id,name,amount\n${Array.from({ length: 40000 }, (_, i) => `${i + 1},Row ${i + 1},${(i * 37) % 1000}`).join("\n")}\n`);
put("todo.md", "# To do\n\n- Send the programme to print\n");

const grid = (f) => f.locator('[role="grid"]');
const at = (f) => f.locator(".g-cell.on");
const openFile = async (f, name) => { await f.locator(`.trow[title="${name}"]`).click(); await f.locator(`.tabs [aria-selected="true"][title="${name}"]`).waitFor(); };

await check("switch off: a .csv is text, and nothing new shows", async () => {
  const { page, frame } = await t.open("dev.mini.editor", { params: { path: "plan.csv" } });
  await frame.locator(".cm-content").waitFor();
  assert.equal(await frame.getByRole("tab", { name: "Table" }).count(), 0);
  assert.equal(await grid(frame).count(), 0);
  await snap(page, "off");
  await page.close();
});

const { page, frame } = await t.open("dev.mini.editor", { settings: { labsGrid: true }, w: 1100, h: 620, params: { path: "plan.csv" } });
await check("opens as a table, wide and light", async () => {
  await grid(frame).waitFor();
  assert.equal(await frame.locator('[role="columnheader"][data-c]').count(), 7);
  assert.match(await frame.locator(".status").textContent(), /12 rows · 7 columns/);
  await snap(page, "wide-light");
});
await check("typing, Enter, Tab and Delete change only their cells, and Save writes them", async () => {
  await frame.locator('[data-v="2"] [data-c="1"]').click();
  await page.keyboard.type("Noor, Mei");
  await snap(page, "typing");
  await page.keyboard.press("Tab");
  await page.keyboard.type("Done");
  await page.keyboard.press("Enter");
  await page.keyboard.press("ControlOrMeta+s");
  const want = PLAN.replace("Printed programme,Mei,In progress", 'Printed programme,"Noor, Mei",Done');
  await until("saved", () => disk("plan.csv") === want);
});
await check("edit with double click, line break with Alt+Enter, Escape, Undo", async () => {
  const before = await frame.locator('[data-v="8"] [data-c="6"]').textContent();
  await frame.locator('[data-v="8"] [data-c="6"]').dblclick();
  await page.keyboard.type("Cards for six");
  await page.keyboard.press("Alt+Enter");
  await page.keyboard.type("Post by Friday");
  await snap(page, "two-lines");
  await page.keyboard.press("Enter");
  assert.match(await frame.locator('[data-v="8"] [data-c="6"]').textContent(), /Cards for six ⏎ Post by Friday/);
  await page.keyboard.press("ControlOrMeta+z");
  assert.equal(await frame.locator('[data-v="8"] [data-c="6"]').textContent(), before);
  assert.equal(await at(frame).getAttribute("data-c"), "6");
  await page.keyboard.press("F2"); await page.keyboard.type("x"); await page.keyboard.press("Escape");
  assert.equal(await frame.locator('[data-v="8"] [data-c="6"]').textContent(), before);
});
await check("drag selects, and the bottom shows the sum", async () => {
  const a = await frame.locator('[data-v="0"] [data-c="5"]').boundingBox(), b = await frame.locator('[data-v="4"] [data-c="5"]').boundingBox();
  await page.mouse.move(a.x + 10, a.y + 10); await page.mouse.down(); await page.mouse.move(b.x + 20, b.y + 10, { steps: 5 }); await page.mouse.up();
  assert.match(await frame.locator(".status").textContent(), /Sum 12,785\.50 · Average 2,557\.10 · Count 5/);
  await snap(page, "sum");
});
await check("copy and paste a block through the real clipboard", async () => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await frame.locator('[data-v="0"] [data-c="0"]').click();
  await page.keyboard.press("Shift+ArrowRight"); await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("ControlOrMeta+c");
  await page.keyboard.press("ControlOrMeta+End"); await page.keyboard.press("Home");
  await page.keyboard.press("ControlOrMeta+v");
  assert.match(await frame.locator(".status").textContent(), /Count 4/);
  assert.equal(await frame.locator('[data-v="12"] [data-c="0"]').textContent(), "Food, tea and coffee");
  await page.keyboard.press("ControlOrMeta+z");
  assert.match(await frame.locator(".status").textContent(), /12 rows/);
});
await check("sort and filter are a view: the file does not change", async () => {
  const before = disk("plan.csv");
  await frame.locator('[role="columnheader"]', { hasText: "Budget" }).hover();
  await frame.getByRole("button", { name: "Sort by Budget, small to large" }).click();
  await frame.getByRole("button", { name: "Sort by Budget, large to small" }).click();
  assert.equal(await frame.locator('[data-v="0"] [data-c="0"]').textContent(), "Venue booked");
  await frame.getByLabel("Show only rows with this text").fill("asha");
  assert.match(await frame.locator(".status").textContent(), /4 of 12 rows/);
  await snap(page, "sorted-filtered");
  await frame.getByRole("button", { name: "Show as in the file" }).click();
  assert.equal(disk("plan.csv"), before);
  assert.equal(await frame.locator(".sb.saved").count(), 1);
});
await check("menu: a row and a column in, and out again", async () => {
  await frame.locator('[data-v="1"] [data-c="2"]').click({ button: "right" });
  await frame.getByRole("menuitem", { name: "Insert row below" }).waitFor();
  await snap(page, "menu");
  await frame.getByRole("menuitem", { name: "Insert row below" }).click();
  await page.keyboard.type("Quiet room");
  await page.keyboard.press("Enter");
  await frame.getByRole("button", { name: "Add a column" }).click();
  await page.keyboard.type("Room");
  await page.keyboard.press("Enter");
  await snap(page, "added");
  await page.keyboard.press("ControlOrMeta+s");
  await until("saved", () => disk("plan.csv").startsWith("Item,Owner,Status,Due,Hours,Budget,Notes,Room\n"));
  assert.match(disk("plan.csv"), /\nQuiet room,,,,,,,\n/);
});
await check("resize a column by dragging, and fit it with a double click", async () => {
  await page.keyboard.press("ControlOrMeta+Home");
  const head = frame.locator('.g-head [data-c="0"]'), grip = head.locator(".g-grip");
  const w = (await head.boundingBox()).width, g = await grip.boundingBox();
  await page.mouse.move(g.x + 4, g.y + 10); await page.mouse.down(); await page.mouse.move(g.x + 84, g.y + 10, { steps: 4 }); await page.mouse.up();
  assert.equal(Math.round((await head.boundingBox()).width - w), 80);
  await grip.dblclick();
  assert.ok(Math.abs((await head.boundingBox()).width - w) < 3);
});
await check("Diff and Edit are one press away; Edit is at the same cell", async () => {
  await frame.locator('[data-v="4"] [data-c="1"]').click();
  await page.keyboard.type("Noor"); await page.keyboard.press("Enter");
  await frame.getByRole("tab", { name: "Diff" }).click();
  await frame.locator(".diff .add", { hasText: "Noor" }).waitFor();
  await frame.getByRole("tab", { name: "Edit" }).click();
  await frame.locator(".cm-activeLine", { hasText: "Sound and lights" }).waitFor();
  await snap(page, "edit");
  await frame.getByRole("tab", { name: "Table" }).click();
  await grid(frame).waitFor();
});
await check("semicolons, decimal commas and CRLF stay as they are", async () => {
  await openFile(frame, "crlf.csv");
  await frame.locator('[data-v="1"] [data-c="1"]', { hasText: "120,00" }).click();
  await page.keyboard.type("99,5"); await page.keyboard.press("Enter");
  await page.keyboard.press("ControlOrMeta+s");
  await until("saved", () => disk("crlf.csv") === "name;price\r\nLamp;3,50\r\nDesk;99,5\r\n");
});
await check("a broken file opens as text and says why", async () => {
  await openFile(frame, "broken.csv");
  await frame.getByText("the quotation mark on line 2 is never closed").waitFor();
  await frame.locator(".cm-content", { hasText: "never closed" }).waitFor();
  await snap(page, "broken");
});
await check("an empty file starts with a name", async () => {
  await openFile(frame, "blank.csv");
  await frame.getByText("Type a column name, or paste a table.").waitFor();
  await snap(page, "blank");
});
await check("40,000 rows: scrolls, jumps to the end and edits at once", async () => {
  await openFile(frame, "big.csv");
  await grid(frame).waitFor();
  await page.keyboard.press("ControlOrMeta+End");
  await frame.locator('[data-v="39999"]').waitFor();
  assert.ok(await frame.locator("[data-v]").count() < 60);
  const took = Date.now();
  await page.keyboard.type("5"); await page.keyboard.press("Enter");
  await frame.locator(".sb.unsaved").waitFor();
  console.log(`       edit in 40,000 rows: ${Date.now() - took} ms`);
  await page.keyboard.press("ControlOrMeta+z");
  await snap(page, "big");
});
await check("an outside change shows in the table", async () => {
  await openFile(frame, "crlf.csv");
  put("crlf.csv", "name;price\r\nLamp;3,50\r\nDesk;99,5\r\nRug;12,00\r\n");
  await frame.locator('[data-v="2"]', { hasText: "Rug" }).waitFor();
});
await page.close();

await check("dark, wide", async () => {
  const d = await t.open("dev.mini.editor", { settings: { labsGrid: true }, theme: "dark", w: 1100, h: 620, params: { path: "plan.csv" } });
  await d.frame.locator('[data-v="2"] [data-c="4"]').click();
  await d.page.keyboard.press("Shift+ArrowDown"); await d.page.keyboard.press("Shift+ArrowDown"); await d.page.keyboard.press("Shift+ArrowRight");
  await snap(d.page, "wide-dark");
  await d.page.keyboard.press("ControlOrMeta+Home");
  await d.page.close();
});
for (const theme of ["light", "dark"]) await check(`narrow, ${theme}`, async () => {
  const d = await t.open("dev.mini.editor", { settings: { labsGrid: true }, theme, w: 420, h: 620, params: { path: "plan.csv" } });
  await grid(d.frame).waitFor();
  await d.page.keyboard.press("ControlOrMeta+Home"); // back from the cell the last view was left at
  await d.frame.locator('[data-v="1"] [data-c="0"]').click();
  if (theme === "dark") { await d.page.keyboard.press("ArrowRight"); await d.page.keyboard.press("F2"); }
  await snap(d.page, `narrow-${theme}`);
  await d.page.close();
});

await t.close();
done(t.errors);
