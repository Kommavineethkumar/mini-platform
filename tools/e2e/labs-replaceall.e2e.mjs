// Editor, Labs "Replace in every file" (`labsReplaceFiles`): the replace part of Find in files, on real files.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const ws = t.host.workspace, APP = "dev.mini.editor", on = { labsReplaceFiles: true };
const FILES = {
  "README.md": "# Spring market\n\nEach stall gets one table and two chairs.\nAsk Priya before you move a stall.\n",
  "plan/week-1.md": "# Week 1\n\n- Print the stall map\n- Email every Stall holder\n- Order 24 table numbers\n",
  "plan/week-2.md": "# Week 2\r\n\r\n- Check each stall has power\r\n- Stall 12 moves next to stall 14\r\n",
  "site/index.html": '<h1>Find your stall</h1>\n<p>The stall map opens at nine.</p>\n<a href="/stall-map">Stall map</a>\n',
  "site/stalls.ts": 'export interface Stall { name: string; table: number }\n\n/** The first free stall, or nothing when the row is full. */\nexport const freeStall = (stalls: Stall[]) => stalls.find((stall) => !stall.name);\n',
  "budget.csv": "item,cost\nstall cloths,140\nposters,85\n",
};
const reset = () => { for (const [p, c] of Object.entries(FILES)) { mkdirSync(join(ws, p, ".."), { recursive: true }); writeFileSync(join(ws, p), c); } };
const disk = (p) => readFileSync(join(ws, p), "utf8");
const swap = (s) => s.replace(/stall/gi, "booth");
reset();
await t.host.install?.("dev.mini.files"); // it names the files to look in, as in Mini
const openFind = async (o) => {
  const { page, frame } = await t.open(APP, { w: 1100, h: 720, fresh: true, ...o });
  await frame.waitForSelector(".welcome-s");
  await frame.locator(".welcome-s").click();
  await page.keyboard.press("ControlOrMeta+Shift+F");
  await frame.waitForSelector(".fif");
  return { page, frame };
};
const search = async (frame, words) => { await frame.fill('.fif [aria-label="Find in files"]', words); };
const main = (frame, label) => frame.waitForSelector(`.rep-main:text-is("${label}")`);

try {
  await check("switch off: Find in files as before", async () => {
    const { page, frame } = await openFind();
    await search(frame, "stall");
    await frame.waitForSelector(".fif-hit");
    assert.equal(await frame.locator('.rep-in, .rep-foot, .fif button:has-text("Replace")').count(), 0);
    await page.close();
  });

  const { page, frame } = await openFind({ settings: on });
  await check("the preview says what every match is and will be", async () => {
    await search(frame, "stall");
    await frame.waitForSelector(".fif-hit");
    await snap(page, "replaceall-0-closed-light");
    await frame.click('.fif button:has-text("Replace")');
    await frame.waitForSelector(".rep-hit");
    assert.equal(await frame.locator("ins").count(), 0);
    await main(frame, "Remove 20 in 6 files");
    await page.keyboard.type("booth");
    await main(frame, "Replace 20 in 6 files");
    assert.equal(await frame.locator("del").count(), 20);
    await snap(page, "replaceall-1-preview-light");
  });

  await check("keyboard: ticks, a file at a time and one at a time", async () => {
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Space");
    await main(frame, "Replace 19 in 5 files");
    await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Space");
    await main(frame, "Replace 18 in 5 files");
    await snap(page, "replaceall-2-ticks-light");
    await page.keyboard.press("Space");
    await page.keyboard.press("Home"); await page.keyboard.press("Space");
    await main(frame, "Replace 20 in 6 files");
  });

  await check("a file changed meanwhile is skipped and named; the rest is written with its line endings", async () => {
    writeFileSync(join(ws, "budget.csv"), "item,cost\nstall cloths,150\n");
    await frame.focus('[aria-label="Replace with"]');
    await page.keyboard.press("Enter"); await page.keyboard.press("Enter");
    await frame.waitForSelector(".rep-end");
    const line = await frame.locator(".rep-sum span").first().textContent();
    assert.equal(line, "Replaced 19 in 5 files. budget.csv changed in the meantime, so it was left as it is.");
    for (const p of Object.keys(FILES)) if (p !== "budget.csv") assert.equal(disk(p), swap(FILES[p]), p);
    assert.equal(disk("budget.csv"), "item,cost\nstall cloths,150\n");
    await snap(page, "replaceall-3-done-light");
  });

  await check("Undo puts back every file as it was", async () => {
    await frame.click('.rep-foot button:has-text("Undo")');
    await frame.waitForSelector('.rep-sum:has-text("Put back 5 files.")');
    for (const p of Object.keys(FILES)) if (p !== "budget.csv") assert.equal(disk(p), FILES[p], p);
    await page.keyboard.press("Escape");
    await frame.waitForSelector(".fif", { state: "detached" });
    await page.close();
  });

  for (const theme of ["light", "dark"]) await check(`narrow, ${theme}`, async () => {
    reset();
    const { page, frame } = await openFind({ w: 420, h: 720, theme, settings: on });
    await search(frame, "stall");
    await frame.waitForSelector(".fif-hit");
    await frame.click('.fif button:has-text("Replace")');
    await page.keyboard.type("market booth");
    await main(frame, "Replace 20 in 6 files");
    await snap(page, `replaceall-6-narrow-${theme}`);
    assert.equal(await frame.evaluate(() => document.querySelector(".fif").scrollWidth > document.querySelector(".fif").clientWidth), false);
    if (theme === "light") { await frame.click(".rep-main"); await frame.waitForSelector(".rep-end"); await snap(page, "replaceall-7-narrow-done-light"); }
    await page.close();
  });

  await check("an open file is saved, one with unsaved edits is changed in its tab and left unsaved, and each is one Undo", async () => {
    reset();
    const { page, frame } = await t.open(APP, { w: 1100, h: 720, fresh: true, theme: "dark", settings: on, params: { path: "plan/week-1.md" } });
    await frame.waitForSelector(".cm-content");
    await frame.click('.trow:has-text("README.md")');
    await frame.waitForSelector('.tab[aria-selected="true"]:has-text("README.md")');
    await frame.click('.cm-line:has-text("Ask Priya")'); await page.keyboard.press("End"); await page.keyboard.type(" Thanks.");
    await page.keyboard.press("ControlOrMeta+Shift+F");
    await search(frame, "stall");
    await frame.waitForSelector(".fif-hit");
    await frame.click('.fif button:has-text("Replace")');
    await page.keyboard.type("booth");
    await main(frame, "Replace 20 in 6 files");
    await snap(page, "replaceall-4-open-files-dark");
    await frame.click(".rep-main");
    await frame.waitForSelector(".rep-end");
    assert.match(await frame.locator(".rep-sum").textContent(), /Replaced 20 in 6 files\. README\.md had unsaved edits, so it is changed in its tab and not saved\./);
    await snap(page, "replaceall-5-done-dark");
    assert.equal(disk("README.md"), FILES["README.md"]);
    assert.equal(disk("plan/week-1.md"), swap(FILES["plan/week-1.md"]));
    await frame.click('.rep-foot button:has-text("Done")');
    const doc = async () => (await frame.locator(".cm-line").allTextContents()).join("\n");
    assert.match(await doc(), /move a booth\. Thanks\./);
    await frame.click(".cm-content"); await page.keyboard.press("ControlOrMeta+z");
    assert.match(await doc(), /Each stall gets[\s\S]*move a stall\. Thanks\./);
    await frame.click('.tab:has-text("week-1.md")');
    assert.match(await doc(), /Print the booth map/);
    assert.equal(await frame.locator('.tab[aria-selected="true"] .dot, .status .unsaved').count(), 0);
    await frame.click(".cm-content"); await page.keyboard.press("ControlOrMeta+z");
    assert.equal(await doc(), FILES["plan/week-1.md"]);
    await page.close();
  });
} finally { await t.close(); }
done(t.errors);
