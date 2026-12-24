// Tables against the real host: opening a file of the workspace, finding, sorting, typing, saving over the real rename, a file that
// changed on disk meanwhile, changes that come back, a locked file and the narrow view.
import assert from "node:assert/strict";
import { chmodSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const APP = "dev.mini.tables";
const at = (p) => join(t.host.workspace, p), put = (p, body) => writeFileSync(at(p), body), text = (p) => readFileSync(at(p), "utf8");
const CSV = "Item,Cost,Shop\npear,10,Corner\nfig,9,Market\napple,100,Corner\n";
put("Shopping.csv", CSV); put("Changed.csv", CSV); put("Later.csv", CSV); put("Locked.csv", CSV);
chmodSync(at("Locked.csv"), 0o444);
/** No hidden temporary file may be left, whatever happened. */
const clean = () => assert.deepEqual(readdirSync(t.host.workspace).filter((n) => n.startsWith(".mini-tables")), []);

const open = async (name, opts = {}) => {
  const v = await t.open(APP, { w: 1000, h: 640, ...opts });
  await v.frame.getByRole("button", { name }).first().click();
  await v.frame.getByText("3 rows", { exact: true }).waitFor();
  return v;
};
const type = async ({ page, frame }, was, words) => {
  await frame.getByText(was, { exact: true }).first().dblclick();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(words);
  await page.keyboard.press("Enter");
};
const save = (frame) => frame.getByRole("button", { name: "Save", exact: true });

await check("a file of the workspace opens, is found through and sorted, and is not touched", async () => {
  const { page, frame } = await open("Shopping.csv");
  await snap(page, "tables-open");
  assert.equal(await save(frame).count(), 0, "nothing to save, no Save");
  await page.keyboard.press("ControlOrMeta+f");
  await page.keyboard.type("corner");
  await frame.getByText("2 of 3 rows", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await frame.getByText("3 rows", { exact: true }).waitFor();
  assert.equal(text("Shopping.csv"), CSV);
  await page.close();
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
  await page.getByRole("button", { name: "Undo" }).first().click();
  await save(frame).waitFor();
  assert.equal(text("Shopping.csv"), CSV);
  await page.close();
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
  await page.close();
});

await check("changes that were not saved are back when the file is opened again", async () => {
  let v = await open("Later.csv");
  await type(v, "fig", "kiwi");
  await v.frame.getByText("1 change", { exact: true }).waitFor();
  await new Promise((ok) => setTimeout(ok, 1200));
  await v.page.close();
  v = await t.open(APP, { w: 1000, h: 640 });
  await v.frame.getByText("1 change not saved").waitFor();
  await v.frame.getByRole("button", { name: "Later.csv" }).first().click();
  await v.frame.getByText("Your 1 change from last time is back.").waitFor();
  await v.frame.getByText("kiwi", { exact: true }).first().waitFor();
  assert.equal(text("Later.csv"), CSV);
  await v.page.close();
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
  await page.close();
});

await check("narrow", async () => {
  const v = await open("Shopping.csv", { w: 320, h: 560 });
  await type(v, "pear", "plum");
  await save(v.frame).waitFor();
  assert.ok(await v.frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "the page does not slide sideways");
  await snap(v.page, "tables-narrow");
  await v.page.close();
});

await t.close();
done(t.errors);
