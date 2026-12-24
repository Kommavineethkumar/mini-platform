// Editor, Labs "Lines you can work with" (`labsLines`): sort, tidy and change the selected lines, shown before it is done.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const ws = t.host.workspace, APP = "dev.mini.editor", on = { labsLines: true }, FILE = "helpers.md";
const TEXT = `# Helpers for the spring market

Table 12, Tomas  
Table 3, Priya
Table 7, Lena
Table 3, Priya

Table 21, Omar
Table 1, Ingrid  
Table 7, Lena

Everyone meets at the gate at eight.
`;
writeFileSync(join(ws, FILE), TEXT);
const openIt = async (o) => {
  const { page, frame } = await t.open(APP, { w: 1100, h: 720, fresh: true, params: { path: FILE }, ...o });
  await frame.waitForSelector(".cm-content");
  return { page, frame };
};
const doc = async (f) => (await f.locator(".cm-line").allTextContents()).join("\n");
const select = async (page, frame) => {
  await frame.locator('.cm-line:has-text("Table 12")').click(); await page.keyboard.press("Home");
  for (let i = 0; i < 7; i++) await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Shift+End");
};
const show = async (frame) => { await frame.click('[aria-label="More"]'); await frame.click('[role="menuitem"]:has-text("Sort and tidy lines")'); await frame.waitForSelector(".qo.lines"); };
const says = (frame, words) => frame.waitForSelector(`.lines-says:text-is("${words}")`);
const to = async (page, frame, label) => { for (let i = 0; i < 12; i++) { if (await frame.locator(`.lines [aria-selected="true"]:has-text("${label}")`).count()) return; await page.keyboard.press("ArrowDown"); } throw new Error(`never reached ${label}`); };

try {
  await check("switch off: More as before", async () => {
    const { page, frame } = await openIt();
    await frame.click('[aria-label="More"]');
    assert.equal(await frame.locator('[role="menuitem"]:has-text("lines")').count(), 0);
    await page.close();
  });

  const { page, frame } = await openIt({ settings: on });
  await check("the selected lines: each command shows what it would do", async () => {
    await select(page, frame);
    await frame.click('[aria-label="More"]'); await snap(page, "lines-0-menu-light"); await page.keyboard.press("Escape");
    await show(frame);
    await frame.waitForSelector('.lines-of:text-is("Lines 3 to 10")');
    await snap(page, "lines-1-sort-light");
    await to(page, frame, "Sort by number");
    await says(frame, "Sorts 8 lines by number");
    await snap(page, "lines-2-number-light");
    assert.equal(await doc(frame), TEXT);
  });
  await check("keyboard: several commands one after the other, each one Undo, and saved as usual", async () => {
    await page.keyboard.press("Enter");
    await frame.waitForSelector('.status .lines-said:text-is("Sorted 8 lines by number")');
    await snap(page, "lines-3-done-light");
    await show(frame);
    await page.keyboard.press("r"); await says(frame, "Removes 2 repeated lines"); await page.keyboard.press("Enter");
    await show(frame);
    await page.keyboard.press("ArrowDown"); await page.keyboard.press("Enter");
    const want = TEXT.split("\n"), tidy = [...want.slice(0, 2), "Table 1, Ingrid  ", "Table 3, Priya", "Table 7, Lena", "Table 12, Tomas  ", "Table 21, Omar", ...want.slice(10)].join("\n");
    assert.equal(await doc(frame), tidy);
    await page.keyboard.press("ControlOrMeta+s");
    await frame.waitForSelector(".status .saved");
    assert.equal(readFileSync(join(ws, FILE), "utf8"), tidy);
    for (let i = 0; i < 3; i++) await page.keyboard.press("ControlOrMeta+z");
    assert.equal(await doc(frame), TEXT);
    await page.close();
  });
  for (const [theme, w] of [["dark", 1100], ["light", 420], ["dark", 420]]) await check(`the whole file, ${theme}, ${w} wide`, async () => {
    const path = `helpers-${theme}-${w}.md`; // a file of its own: the edits of one check stay a draft
    writeFileSync(join(ws, path), TEXT);
    const { page, frame } = await openIt({ settings: on, theme, w, params: { path } });
    await frame.waitForSelector(`.tab[aria-selected="true"]:has-text("${path}")`);
    await page.keyboard.press("ControlOrMeta+Home");
    await show(frame);
    await frame.waitForSelector('.lines-of:text-is("The whole file, 13 lines")');
    await frame.hover('.lines [role="option"]:has-text("Number the lines")');
    await says(frame, "Numbers 9 lines");
    await snap(page, `lines-4-whole-${theme}-${w}`);
    await frame.hover('.lines [role="option"]:has-text("Sentence case")');
    await snap(page, `lines-5-same-${theme}-${w}`);
    await frame.click('.lines [role="option"]:has-text("Trim spaces")');
    await frame.waitForSelector('.status .lines-said:text-is("Trimmed 2 lines")');
    await snap(page, `lines-6-done-${theme}-${w}`);
    await page.close();
  });
} finally { await t.close(); }
done(t.errors);
