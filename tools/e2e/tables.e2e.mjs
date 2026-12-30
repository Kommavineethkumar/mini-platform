// Tables against the real host: opening a file of the workspace, finding, sorting, typing, saving over the real rename, a file that
// changed on disk meanwhile, changes that come back, a locked file, the narrow view, and asking: a question pressed and typed, the
// rows behind a figure, one set of conditions, shares, the few highest rows, two months side by side, an answer saved or put in a note, and Escape; rows and columns taken out and put in, and a table made from nothing. No model is set up here, so none is ever asked.
import assert from "node:assert/strict";
import { chmodSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const APP = "dev.mini.tables";
const at = (p) => join(t.host.workspace, p), put = (p, body) => writeFileSync(at(p), body), text = (p) => readFileSync(at(p), "utf8");
const CSV = "Item,Cost,Shop\npear,10,Corner\nfig,9,Market\napple,100,Corner\n";
put("Shopping.csv", CSV); put("Changed.csv", CSV); put("Later.csv", CSV); put("Narrow.csv", CSV); put("Locked.csv", CSV);
chmodSync(at("Locked.csv"), 0o444);
/** No hidden temporary file may be left, whatever happened. */
const clean = () => assert.deepEqual(readdirSync(t.host.workspace).filter((n) => n.startsWith(".mini-tables")), []);

const open = async (name, opts = {}) => {
  const v = await t.open(APP, { w: 1000, h: 640, ...opts });
  await v.frame.getByRole("button", { name }).first().click();
  await v.frame.locator(".tb-foot").getByText("3 rows", { exact: true }).waitFor();
  return v;
};
const type = async ({ page, frame }, was, words) => {
  await frame.getByText(was, { exact: true }).first().dblclick();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(words);
  await page.keyboard.press("Enter");
};
/** Presses the button of the line the app just had said. The test's own page around the app writes such a line down and draws no button. */
const pressSaid = (page, action) => page.evaluate((a) => window.__shell.send({ type: "command", name: "toast.action", id: crypto.randomUUID(), args: { action: a } }), action);
const heard = (page, words) => page.waitForFunction((w) => window.__shell.toasts.includes(w), words);
/** The view keeps where the person was a moment after they stop; Mini lets it finish, a page that is closed does not. */
const leave = async (page) => { await page.waitForTimeout(900); await page.close(); };
const save = (frame) => frame.getByRole("button", { name: "Save", exact: true });

await check("a file of the workspace opens, is found through and sorted, and is not touched", async () => {
  const { page, frame } = await open("Shopping.csv");
  await snap(page, "tables-open");
  assert.equal(await save(frame).count(), 0, "nothing to save, no Save");
  await page.keyboard.press("ControlOrMeta+f");
  await page.keyboard.type("corner");
  await frame.locator(".tables > [role=status]").getByText("2 of 3 rows", { exact: true }).waitFor({ state: "attached" });
  await page.keyboard.press("Escape");
  await frame.locator(".tables > [role=status]").getByText("3 rows", { exact: true }).waitFor({ state: "attached" });
  assert.equal(text("Shopping.csv"), CSV);
  await leave(page);
});

await check("a cell is changed, taken back, put again and saved; Undo puts the first bytes back", async () => {
  const v = await open("Shopping.csv"), { page, frame } = v;
  await type(v, "pear", "plum");
  await frame.getByText("1 change", { exact: true }).waitFor();
  await page.keyboard.press("ControlOrMeta+z");
  await frame.getByText("pear", { exact: true }).first().waitFor();
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await snap(page, "tables-changed");
  await page.keyboard.press("ControlOrMeta+s");
  await save(frame).waitFor({ state: "detached" });
  assert.equal(text("Shopping.csv"), CSV.replace("pear", "plum"));
  clean();
  await heard(page, "Saved Shopping.csv");
  await pressSaid(page, "Undo");
  await save(frame).waitFor();
  assert.equal(text("Shopping.csv"), CSV);
  await leave(page);
});

await check("a file that changed on disk is never written over, and the changes can be put in the new one", async () => {
  const v = await open("Changed.csv"), { page, frame } = v;
  await type(v, "pear", "plum");
  const other = CSV.replace("fig,9", "date,7");
  put("Changed.csv", other);
  await save(frame).click();
  await frame.getByText("Changed.csv changed on disk since you opened it.").waitFor();
  assert.equal(text("Changed.csv"), other);
  clean();
  await snap(page, "tables-changed-on-disk");
  await frame.getByRole("button", { name: "Open the new one" }).click();
  await frame.getByText("date", { exact: true }).first().waitFor();
  await frame.getByRole("button", { name: "Put it back" }).click();
  await save(frame).click();
  await save(frame).waitFor({ state: "detached" });
  assert.equal(text("Changed.csv"), other.replace("pear", "plum"));
  await leave(page);
});

await check("changes that were not saved are back when the file is opened again", async () => {
  let v = await open("Later.csv");
  await type(v, "fig", "kiwi");
  await v.frame.getByText("1 change", { exact: true }).waitFor();
  await new Promise((ok) => setTimeout(ok, 1200));
  await leave(v.page);
  v = await t.open(APP, { w: 1000, h: 640 });
  await v.frame.getByRole("button", { name: "Later.csv 1 change not saved" }).waitFor();
  await v.frame.getByRole("button", { name: "Later.csv" }).first().click();
  await v.frame.getByText("Your 1 change from last time is back.").waitFor();
  await v.frame.getByText("kiwi", { exact: true }).first().waitFor();
  assert.equal(text("Later.csv"), CSV);
  await leave(v.page);
});

await check("a locked file opens to read, and a copy of it can be changed", async () => {
  const { page, frame } = await open("Locked.csv", { theme: "dark" });
  await frame.getByText("This file is locked on your computer").waitFor();
  await snap(page, "tables-locked-dark");
  await frame.getByRole("button", { name: "Save a copy…" }).click();
  await frame.getByRole("button", { name: "Save copy" }).click();
  await frame.getByText("This file is locked on your computer").waitFor({ state: "detached" });
  assert.equal(text("Locked copy.csv"), CSV);
  clean();
  await leave(page);
});

await check("narrow", async () => {
  const v = await open("Narrow.csv", { w: 320, h: 560 });
  await type(v, "pear", "plum");
  await save(v.frame).waitFor();
  assert.ok(await v.frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "the page does not slide sideways");
  await snap(v.page, "tables-narrow");
  await leave(v.page);
});

const BUDGET = ["Item,Category,Cost,Paid", "pear,Food,$10.00,Yes", "train,Travel,$30.00,No", "soup,Food,$6.50,Yes", "bus,Travel,$2.00,Yes", "lamp,Home,$24.00,No", "rug,Home,$80.00,Yes", ""].join("\n");
put("Budget.csv", BUDGET); put("Kept.csv", BUDGET);
/** The question a file was left with is there again with the file: it is put away, so that each check starts from the table. */
const fresh = async (frame) => {
  const asked = frame.getByRole("button", { name: "Close the answer" });
  await frame.locator(".tb-row").first().or(asked).first().waitFor();
  await frame.page().waitForTimeout(500);
  if (await asked.isVisible()) await asked.click();
};
const budget = async (opts = {}, name = "Budget.csv") => {
  const v = await t.open(APP, { w: 1100, h: 700, ...opts });
  await v.frame.getByRole("button", { name }).first().click();
  await fresh(v.frame);
  await v.frame.getByRole("button", { name: "Add up Cost for each Category", exact: true }).waitFor();
  return v;
};
const figure = (frame, words) => frame.locator(".tb-big").getByText(words, { exact: true }).waitFor();

await check("one press answers a question, and pressing a bar gathers the rows it is made of", async () => {
  const { page, frame } = await budget();
  await snap(page, "tables-ask-rest");
  await frame.getByRole("button", { name: "Add up Cost for each Category", exact: true }).click();
  await figure(frame, "$152.50");
  await frame.getByRole("button", { name: "Food: $16.50, 2 rows" }).click();
  await frame.getByText("2 rows make up").waitFor();
  assert.equal(await frame.locator(".tb-row.lit").count(), 2);
  assert.equal(await frame.locator(".tb-row").count(), 2);
  await snap(page, "tables-ask-rows");
  await frame.getByRole("button", { name: "Show all" }).click();
  await type({ page, frame }, "$6.50", "$16.50");
  await figure(frame, "$162.50");
  await page.keyboard.press("ControlOrMeta+z");
  await figure(frame, "$152.50");
  await frame.getByRole("button", { name: "Close the answer" }).click();
  await frame.getByRole("button", { name: "Add up Cost for each Category", exact: true }).waitFor();
  assert.equal(text("Budget.csv"), BUDGET);
  await leave(page);
});

await check("a slash goes to the field, plain words are answered, an unclear word is named, and Escape gives the table back", async () => {
  const { page, frame } = await budget({ theme: "dark" });
  await page.keyboard.press("/");
  await page.keyboard.type("total cost for travel");
  await page.keyboard.press("Enter");
  await figure(frame, "$32.00");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("refunds by category");
  await page.keyboard.press("Enter");
  await frame.getByText("Not sure what “refunds” means here. Press a word to change it.").waitFor();
  await snap(page, "tables-ask-unsure-dark");
  await page.keyboard.press("Escape");
  await frame.locator(".answer").waitFor({ state: "detached" });
  await frame.locator(".tb-foot").getByText("6 rows", { exact: true }).waitFor();
  await leave(page);
});

await check("rows kept from a heading are the question's rows too, and an answer is saved as a file beside the table", async () => {
  const { page, frame } = await budget({}, "Kept.csv");
  await frame.getByRole("columnheader", { name: /Paid/ }).hover();
  await frame.getByRole("button", { name: "More for Paid" }).click();
  await frame.getByRole("menuitem", { name: "Keep only some rows…" }).click();
  await frame.locator(".tb-tick").filter({ hasText: "No" }).locator("input").check();
  await page.keyboard.press("Escape");
  await frame.getByRole("button", { name: "Only where Paid is no. Change this condition" }).waitFor();
  await snap(page, "tables-kept");
  await frame.getByRole("button", { name: "Add up Cost for each Category", exact: true }).click();
  await figure(frame, "$54.00");
  await frame.getByRole("button", { name: "More for this answer" }).click();
  await frame.getByRole("menuitem", { name: "Save as a CSV file" }).click();
  await heard(page, "Saved as Kept, Cost added up for each Category.csv");
  assert.equal(text("Kept, Cost added up for each Category.csv").replace(/^\ufeff/, ""), "Category,Cost added up\r\nTravel,$30.00\r\nHome,$24.00\r\n");
  clean();
  await leave(page);
});

await check("an answer is handed to Notes as words and a small table, and is a note there", async () => {
  await t.host.install?.("dev.mini.notes");
  const { page, frame } = await budget();
  await page.evaluate(() => addEventListener("message", (e) => { if (e.data?.type === "intent.send") window.__sent = e.data; }));
  await frame.getByRole("button", { name: "Add up Cost for each Category", exact: true }).click();
  await figure(frame, "$152.50");
  await frame.getByRole("button", { name: "More for this answer" }).click();
  await frame.getByRole("menuitem", { name: "Save to Notes" }).click();
  await page.waitForFunction(() => window.__sent);
  const { intent, data } = await page.evaluate(() => ({ intent: window.__sent.intent, data: window.__sent.data }));
  await leave(page);
  assert.equal(intent, "create.note");
  if (!t.host.install) return;
  const headers = { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" };
  const post = async (path, body) => (await fetch(`${t.host.url}/api/v1/${path}`, { method: "POST", headers, body: JSON.stringify(body) })).json();
  const r = await post("intents/deliver", { from: APP, intent, data, handler: "dev.mini.notes/notes.create.v1" });
  assert.equal(r.status, "ok", JSON.stringify(r));
  const { notes } = (await post("actions/invoke", { action: "notes.search.v1", input: { query: "Worked out" } })).output;
  assert.equal(notes[0].title, "Budget: Cost added up for each Category");
  assert.match(notes[0].text, /^[\s\S]*Worked out on \d+ \w+ \d{4} from Budget\.csv\.\n\n[\s\S]*\| Home \| \$104\.00 \|/);
});

await check("in a narrow view the rows take the place of the answer, and Show all goes back to it", async () => {
  const { page, frame } = await budget({ w: 320, h: 560 });
  await frame.getByRole("button", { name: "Add up Cost for each Category", exact: true }).click();
  await figure(frame, "$152.50");
  await snap(page, "tables-ask-narrow");
  await frame.getByRole("button", { name: "Home: $104.00, 2 rows" }).click();
  await frame.locator(".answer").waitFor({ state: "hidden" });
  await frame.getByRole("button", { name: "Show all" }).click();
  await figure(frame, "$152.50");
  assert.ok(await frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "the page does not slide sideways");
  await leave(page);
});

const SPENT = ["Date,What,Cost", "2026-01-05,train,$30.00", "2026-01-20,soup,$10.00", "2026-02-03,lamp,$24.00", "2026-02-11,bus,$2.00", "2026-02-27,pear,$6.00", ""].join("\n");
put("Spent.csv", SPENT);
const spent = async (words, opts = {}) => {
  const v = await t.open(APP, { w: 1100, h: 700, ...opts });
  await v.frame.getByRole("button", { name: "Spent.csv" }).first().click();
  await fresh(v.frame);
  await v.frame.locator(".tb-foot").getByText("5 rows", { exact: true }).waitFor();
  await v.page.keyboard.press("/");
  await v.page.keyboard.type(words);
  await v.page.keyboard.press("Enter");
  return v;
};

await check("a share leads with the part that was asked about, and is turned back into plain figures", async () => {
  const { page, frame } = await budget();
  await page.keyboard.press("/");
  await page.keyboard.type("what percentage of cost is home");
  await page.keyboard.press("Enter");
  await figure(frame, "68%");
  await frame.getByRole("button", { name: "Home: 68%, $104.00, 2 rows" }).waitFor();
  await snap(page, "tables-share");
  await frame.getByRole("button", { name: "Share of the total" }).click();
  await frame.getByRole("option", { name: "Add up" }).click();
  await figure(frame, "$152.50");
  await leave(page);
});

await check("the highest few are rows, in their own order, and pressing one goes to it in the table", async () => {
  const { page, frame } = await spent("the 3 highest cost");
  await frame.locator(".tb-told").first().waitFor();
  assert.deepEqual(await frame.locator(".tb-told-t").allTextContents(), ["train", "lamp", "soup"]);
  assert.equal(await frame.locator(".tb-row").count(), 3);
  await snap(page, "tables-few-rows");
  await frame.locator(".tb-told").nth(1).click();
  await frame.locator(".tb-foot").getByText("$24.00").waitFor();
  await leave(page);
  const narrow = await spent("the 3 highest cost", { w: 320, h: 560 });
  await narrow.frame.locator(".tb-told").first().click();
  await narrow.frame.locator(".answer").waitFor({ state: "hidden" });
  await narrow.frame.getByRole("button", { name: "Show all" }).click();
  await narrow.frame.locator(".tb-told").first().waitFor();
  await leave(narrow.page);
});

await check("two months stand side by side under their difference, and a file of it holds both and the change", async () => {
  const { page, frame } = await spent("cost in january vs february", { theme: "dark" });
  await figure(frame, "$8.00 less");
  await frame.getByRole("button", { name: "Feb 2026: $32.00, 3 rows" }).click();
  await frame.getByText("3 rows make up").waitFor();
  await snap(page, "tables-two-months-dark");
  await frame.getByRole("button", { name: "More for this answer" }).click();
  await frame.getByRole("menuitem", { name: "Save as a CSV file" }).click();
  await heard(page, "Saved as Spent, Cost added up, Jan 2026 and Feb 2026.csv");
  assert.equal(text("Spent, Cost added up, Jan 2026 and Feb 2026.csv").replace(/^\ufeff/, ""), "Date,Cost added up\r\nJan 2026,$40.00\r\nFeb 2026,$32.00\r\nChange,-$8.00\r\n");
  clean();
  await leave(page);
});

put("Rows.csv", CSV);
await check("rows and columns are taken out, put in and renamed, and the file holds just that", async () => {
  const { page, frame } = await open("Rows.csv");
  await frame.getByText("fig", { exact: true }).first().click({ button: "right" });
  await frame.getByRole("menuitem", { name: "Remove row" }).click();
  await frame.getByText("pear", { exact: true }).first().click({ button: "right" });
  await frame.getByRole("menuitem", { name: "Insert a row below" }).click();
  await page.keyboard.type("kiwi");
  await page.keyboard.press("Enter");
  await frame.getByRole("button", { name: "More for Shop" }).click({ force: true });
  await frame.getByRole("menuitem", { name: "Remove column" }).click();
  await frame.getByRole("button", { name: "Add a column" }).click();
  await frame.getByRole("menuitem", { name: "Empty column" }).click();
  await frame.locator(".tb-name").waitFor();
  await page.keyboard.type("Paid");
  await page.keyboard.press("Enter");
  await snap(page, "tables-rows-and-columns");
  await save(frame).click();
  await save(frame).waitFor({ state: "detached" });
  assert.equal(text("Rows.csv"), "Item,Cost,Paid\npear,10,\nkiwi,,\napple,100,\n");
  clean();
  await leave(page);
});

await check("a new table is named, filled and saved as a file", async () => {
  const { page, frame } = await t.open(APP, { w: 1000, h: 640 });
  await frame.getByRole("button", { name: "New table" }).click();
  for (const name of ["Item", "Cost", "Day"]) { await frame.locator(".tb-name").waitFor(); await page.keyboard.type(name); await page.keyboard.press("Enter"); }
  for (const cell of ["Tea", "4.50", "2026-03-02"]) { await page.keyboard.type(cell); await page.keyboard.press("Tab"); }
  await snap(page, "tables-new");
  await save(frame).click();
  await frame.getByRole("textbox", { name: "Name" }).fill("Tea list");
  await frame.getByRole("button", { name: "Save table" }).click();
  await frame.getByRole("button", { name: /^Tea list\.csv/ }).waitFor();
  assert.equal(text("Tea list.csv"), "Item,Cost,Day\r\nTea,4.50,2026-03-02\r\n");
  clean();
  await leave(page);
});

await t.close();
// A page that is closed here never ends its watch of the open file, so the last ones are over the 16 an app may hold (409); Tables then looks when it comes to the front.
// A name field asks for the focus as its box opens; Chrome says so in the console when the page around it has it.
done(t.errors.filter((e) => !/Blocked autofocusing|status of 409/.test(e)));
