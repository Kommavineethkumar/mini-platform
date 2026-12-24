// Editor, Labs "Say what is wrong in this file" (`labsProblems`): JSON, tables and the details at the top, in a real browser.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const ws = t.host.workspace, APP = "dev.mini.editor", on = { labsProblems: true };
const stalls = `{
  "market": "Riverside, spring weekend",
  "opens": "09:30",
  "stalls": [
    { "name": "Bread and cakes", "side": "bridge", "people": 2 },
    { "name": "Plants", "side": "gate", "people": 1 }
    { "name": "Honey", "side": "gate", 'people': 1 },
    { "name": "Welcome desk", "side": "gate", "people": 2 },
  ],
  "van": { "leaves": "08:15", "driver": "Tomas" }
}
`;
writeFileSync(join(ws, "stalls.json"), stalls);
writeFileSync(join(ws, "stalls-next.json"), stalls);
writeFileSync(join(ws, "rota.csv"), "person,day,from,to,stall\nPriya,Friday,09:00,12:30,Welcome desk\nTomas,Friday,08:15,11:00,Bread and cakes\nAiko,Friday,10:00,14:00,Plants\nPriya,Saturday,12:30,16:00\nLena,Saturday,08:15,12:00,Honey\nTomas,Saturday,09:00,13:00,Bread and cakes\nAiko,Sunday,09:00,12:00,Plants\n");
writeFileSync(join(ws, "notes.md"), "---\ntitle: Market notes\n  owner: Priya\ntags: [market, spring]\n---\n\n# Market notes\n\nThe van leaves at nine.\n");
writeFileSync(join(ws, "open.json"), '{\n  "from": "09:30",\n  "to": "16:00,\n  "days": 2\n}\n');

const openFile = async (path, o) => {
  const { page, frame } = await t.open(APP, { w: 1100, h: 620, params: { path }, ...o });
  await frame.waitForSelector(`.tab[aria-selected="true"][title="${path}"]`);
  await frame.waitForSelector(".cm-content", { state: "attached" });
  return { page, frame };
};
const count = ".ed-problems-count", said = (frame) => frame.locator(".ed-problem p").textContent();

try {
  await check("switch off: nothing is said and nothing is underlined", async () => {
    const { page, frame } = await openFile("stalls.json", { fresh: true });
    await page.waitForTimeout(900);
    assert.equal(await frame.locator(`${count}, .cm-problem`).count(), 0);
    await page.close();
  });

  const { page, frame } = await openFile("stalls.json", { settings: on });
  await check("the status bar counts them, and a press goes to the first one", async () => {
    await frame.waitForSelector(`${count}:has-text("3 problems")`);
    await snap(page, "problems-count");
    await frame.click(count);
    await frame.waitForSelector(".ed-problem");
    assert.equal(await said(frame), "There is a comma missing between line 6 and line 7.");
    const tip = await frame.locator(".cm-tooltip").boundingBox(), line = await frame.locator('.cm-line:has-text("Plants")').boundingBox();
    assert.ok(tip.y >= line.y + line.height - 6 && tip.y < line.y + line.height + 20, "the sentence is right under the line");
    await snap(page, "problems-light-wide");
  });

  await check("the repair from the keyboard, one Undo, and the rest at once", async () => {
    await page.keyboard.press("ControlOrMeta+.");
    await frame.waitForSelector(`${count}:has-text("2 problems")`);
    await page.keyboard.press("ControlOrMeta+z");
    await frame.waitForSelector(`${count}:has-text("3 problems")`);
    await page.keyboard.press("F8");
    await frame.click('.ed-problem button:text-is("Repair all 3")');
    await frame.waitForSelector(count, { state: "detached" });
    await page.keyboard.press("ControlOrMeta+s");
    await frame.waitForSelector(".status .sb.saved");
    const now = JSON.parse(readFileSync(join(ws, "stalls.json"), "utf8"));
    assert.equal(now.stalls.length, 4);
    assert.equal(now.stalls[2].people, 1);
  });

  await check("nothing is said while a line is being written, only after a pause", async () => {
    await frame.click('.cm-line:has-text("09:30")');
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    for (const ch of '"closes": ') { await page.keyboard.type(ch); await page.waitForTimeout(60); assert.equal(await frame.locator(count).count(), 0); }
    await frame.waitForSelector(count);
    await page.keyboard.type('"16:00",');
    await frame.waitForSelector(count, { state: "detached" });
    assert.equal(await frame.locator(".cm-problem").count(), 0);
  });
  await page.close();

  await check("a row that is short is said, with no repair; hovering says it too", async () => {
    const { page, frame } = await openFile("rota.csv", { settings: on });
    await frame.waitForSelector(`${count}:has-text("1 problem")`);
    await frame.hover(".cm-problem");
    await frame.waitForSelector(".ed-problem");
    assert.equal(await said(frame), "Row 5 has 4 cells, the others have 5.");
    await frame.hover(".tabs");
    await frame.waitForSelector(".ed-problem", { state: "detached" });
    await frame.focus(".cm-content");
    await page.keyboard.press("F8");
    await frame.waitForSelector(".ed-problem");
    assert.equal(await frame.locator(".ed-problem button").count(), 0);
    await snap(page, "problems-table");
    await page.keyboard.press("Escape");
    assert.equal(await frame.locator(".ed-problem").count(), 0);
    await page.close();
  });

  await check("with Tables as a grid on, the count is there too and goes to the text", async () => {
    const { page, frame } = await openFile("rota.csv", { settings: { ...on, labsGrid: true } });
    await frame.waitForSelector(`${count}:has-text("1 problem")`);
    await snap(page, "problems-grid");
    await frame.click(count);
    await frame.waitForSelector(".ed-problem");
    await page.close();
  });

  await check("details at the top, and a text that is never closed, in dark", async () => {
    const a = await openFile("notes.md", { settings: on, theme: "dark" });
    await a.frame.click(count);
    assert.equal(await said(a.frame), "This line is set further in than the one above it, which already has a value.");
    await a.page.close();
    const b = await openFile("open.json", { settings: on, theme: "dark" });
    await b.frame.click(count);
    assert.equal(await said(b.frame), 'This text is never closed: a " is missing on line 3.');
    await snap(b.page, "problems-dark-unclosed");
    await b.page.close();
    const c = await openFile("stalls-next.json", { settings: on, theme: "dark" });
    await c.frame.click(count);
    await snap(c.page, "problems-dark-wide");
    await c.page.close();
  });

  await check("narrow: the sentence fits, and More has Next problem", async () => {
    const { page, frame } = await openFile("stalls-next.json", { settings: on, w: 420 });
    await frame.click(count);
    await frame.waitForSelector(".ed-problem");
    await page.waitForTimeout(150);
    await snap(page, "problems-narrow");
    const box = await frame.locator(".cm-tooltip").boundingBox(), host = await frame.locator(".body").boundingBox();
    assert.ok(box.x >= host.x && box.x + box.width <= host.x + host.width + 1, JSON.stringify({ box, host }));
    await frame.click('[aria-label="More"]');
    await frame.click('[role="menu"] :text("Next problem")');
    assert.match(await said(frame), /single quotes/);
    await page.close();
  });
} finally { await t.close(); }
done(t.errors);
