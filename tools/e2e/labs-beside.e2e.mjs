// Editor, Labs "Write beside the preview" (`labsBeside`): the text and its laid-out page side by side, in a real browser.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const ws = t.host.workspace, APP = "dev.mini.editor", on = { labsBeside: true };
const plan = `# Riverside market, spring weekend

Notes for the six of us running the stalls. The council wants the **final layout** by Thursday, and the printer needs a day after that.

## Before the weekend

- [x] Confirm the power points with the council
- [ ] Book the second van
- [ ] Print the stall signs
  - [ ] Bread and cakes
  - [x] Plants
- [ ] Send the rota to everyone

## Who does what

| Person | Friday | Saturday |
| --- | --- | --- |
| Priya | Signs and layout | Welcome desk |
| Tomas | Van, 9:00 | Bread stall |
| Aiko | Float and card reader | Plants |

> If it rains we move the tables under the arches. Tomas has the key.

## Opening checks

1. Walk the row from the bridge to the gate and count the tables.
2. Test the card reader at the welcome desk.
3. Put the signs out last, so the wind does not take them.

\`\`\`text
Gate    08:15  open for stall holders
Desk    08:45  float counted
Row     09:30  first visitors
\`\`\`

`;
const more = Array.from({ length: 14 }, (_, i) => `## Stall ${i + 1}\n\nTable ${i + 1} stands ${i % 2 ? "on the river side" : "by the wall"}, with room for two people behind it. Leave the path clear for prams and wheelchairs.\n\n- Table cloth and clips\n- Price cards\n- One spare box\n`).join("\n");
writeFileSync(join(ws, "market-plan.md"), `${plan}${more}\n## Packing up\n\nThe van is at the gate at five. **Last out** locks the arches.\n`);
writeFileSync(join(ws, "costs.ts"), "export const vans = 2;\n");

const openPlan = async (o) => {
  const { page, frame } = await t.open(APP, { w: 1100, h: 720, params: { path: "market-plan.md" }, ...o });
  await frame.waitForSelector(".cm-content");
  return { page, frame };
};
const pick = (frame, label) => frame.click(`[aria-label="View"] [role="tab"]:text-is("${label}")`);
const tops = (frame) => frame.evaluate(() => [document.querySelector(".cm-scroller").scrollTop, document.querySelector(".beside-page .pane-body").scrollTop]);
/** The heading nearest the middle of each side. */
const middles = (frame) => frame.evaluate(() => [".cm-scroller .cm-line", ".beside-page h2"].map((q, i) => {
  const box = document.querySelector(i ? ".beside-page .pane-body" : ".cm-scroller").getBoundingClientRect(), mid = box.top + box.height / 2;
  let best = null;
  for (const el of document.querySelectorAll(q)) {
    const words = el.textContent.replace(/^## /, "");
    if (!i && !el.textContent.startsWith("## ")) continue;
    const d = Math.abs(el.getBoundingClientRect().top - mid);
    if (!best || d < best.d) best = { words, d };
  }
  return best?.words;
}));

try {
  await check("switch off: Edit, Preview and Changes as before", async () => {
    const { page, frame } = await openPlan({ fresh: true });
    assert.deepEqual(await frame.locator('[aria-label="View"] [role="tab"]').allTextContents(), ["Edit", "Preview", "Changes"]);
    assert.equal(await frame.locator(".beside-page, .beside-bar").count(), 0);
    await page.close();
  });

  const { page, frame } = await openPlan({ settings: on });
  await check("Both shows the page beside the text", async () => {
    await pick(frame, "Both");
    await frame.waitForSelector(".beside-page h1");
    const a = await frame.locator(".cm-host").boundingBox(), b = await frame.locator(".beside-page").boundingBox();
    assert.ok(Math.abs(a.x + a.width - b.x) < 2, "the two sides meet");
    await snap(page, "beside-light-wide");
  });

  await check("typing shows on the page without it jumping", async () => {
    await frame.click('.cm-line:has-text("Send the rota to everyone")');
    await page.keyboard.press("End");
    const before = await tops(frame);
    await page.keyboard.type(" by Monday", { delay: 15 });
    await frame.waitForSelector('.beside-page li:has-text("Send the rota to everyone by Monday")');
    const after = await tops(frame);
    assert.ok(Math.abs(after[1] - before[1]) < 4, `page moved ${after[1] - before[1]}`);
  });

  await check("scrolling the text moves the page to the same words, and the other way round, with no fight", async () => {
    await frame.hover(".cm-scroller");
    for (let i = 0; i < 12; i++) { await page.mouse.wheel(0, 120); await page.waitForTimeout(16); }
    await page.waitForTimeout(350);
    let m = await middles(frame);
    assert.equal(m[0], m[1]);
    await snap(page, "beside-scrolled");
    const still = await tops(frame);
    await page.waitForTimeout(300);
    assert.deepEqual(await tops(frame), still, "nothing moves by itself");
    await frame.hover(".beside-page .pane-body");
    for (let i = 0; i < 8; i++) { await page.mouse.wheel(0, 120); await page.waitForTimeout(16); }
    await page.waitForTimeout(350);
    m = await middles(frame);
    assert.equal(m[0], m[1]);
    for (let i = 0; i < 60; i++) await page.mouse.wheel(0, 400);
    await page.waitForTimeout(400);
    const [end, all] = await frame.evaluate(() => { const c = document.querySelector(".cm-scroller"); return [c.scrollTop + c.clientHeight, c.scrollHeight]; });
    assert.ok(all - end < 3, `text is ${all - end} px from its end`);
    await frame.hover(".cm-scroller");
    for (let i = 0; i < 60; i++) await page.mouse.wheel(0, -400);
    await page.waitForTimeout(400);
    assert.deepEqual(await tops(frame), [0, 0]);
  });

  await check("a line written at the bottom of the text stays in sight on the page", async () => {
    await frame.click(".cm-content");
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("\nThank you all, see you at the gate.");
    await frame.waitForSelector('.beside-page p:has-text("see you at the gate")');
    await page.waitForTimeout(200);
    assert.ok(await frame.evaluate(() => { const b = document.querySelector(".beside-page .pane-body").getBoundingClientRect(), p = [...document.querySelectorAll(".beside-page p")].at(-1).getBoundingClientRect(); return p.bottom <= b.bottom && p.top >= b.top; }));
  });

  await check("pressing a word on the page puts the caret there in the text", async () => {
    await frame.locator('.beside-page td:text-is("Bread stall")').scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await frame.click('.beside-page td:text-is("Bread stall")', { position: { x: 14, y: 12 } });
    await page.waitForTimeout(150);
    const line = await frame.locator(".cm-activeLine").textContent();
    assert.match(line, /Tomas .* Bread stall/);
    await page.keyboard.type("Q");
    assert.match(await frame.locator(".cm-activeLine").textContent(), /\| (Q?B|BQ?r|BrQ?e|BreQ?a)[Qread]* stall/);
    await page.keyboard.press("ControlOrMeta+z");
  });

  await check("ticking a task ticks it in the text, one Undo takes it back, and Save writes it", async () => {
    const box = frame.locator('.beside-page input[aria-label="Book the second van"]');
    await box.scrollIntoViewIfNeeded();
    await box.click();
    await frame.waitForSelector('.cm-line:has-text("- [x] Book the second van")');
    await page.keyboard.press("ControlOrMeta+z");
    await frame.waitForSelector('.cm-line:has-text("- [ ] Book the second van")');
    await frame.waitForFunction(() => !document.querySelector('.beside-page input[aria-label="Book the second van"]').checked);
    await box.focus();
    await page.keyboard.press("Space");
    await frame.waitForSelector('.cm-line:has-text("- [x] Book the second van")');
    await page.keyboard.press("ControlOrMeta+s");
    await frame.waitForSelector(".status .sb.saved");
    assert.match(readFileSync(join(ws, "market-plan.md"), "utf8"), /- \[x\] Book the second van\n- \[ \] Print/);
  });

  await check("the divider drags and moves with the arrow keys", async () => {
    const bar = frame.locator(".beside-bar"), b = await bar.boundingBox(), at = async () => (await frame.locator(".cm-host").boundingBox()).width;
    const was = await at();
    await page.mouse.move(b.x + 5, b.y + 200); await page.mouse.down(); await page.mouse.move(b.x + 85, b.y + 210, { steps: 6 }); await page.mouse.up();
    assert.ok(Math.abs((await at()) - was - 80) < 4);
    await page.keyboard.press("ArrowLeft");
    assert.ok((await at()) < was + 70);
    await snap(page, "beside-divider");
    await page.keyboard.press("Enter");
    assert.ok(Math.abs((await at()) - was) < 2);
  });
  await page.close();

  await check("remembered, and in dark", async () => {
    const d = await openPlan({ settings: on, theme: "dark" });
    await d.frame.waitForSelector(".beside-page h1");
    await d.frame.click('.cm-line:has-text("Print the stall signs")');
    await snap(d.page, "beside-dark-wide");
    await d.frame.dblclick('.cm-line:has-text("Print the stall signs")', { position: { x: 60, y: 10 } }); // a word, not a space between two
    await d.frame.waitForSelector(".sel-actions");
    await snap(d.page, "beside-dark-selection");
    await d.page.close();
  });
  await check("narrow: back to Edit", async () => {
    const n = await openPlan({ settings: on, w: 420 });
    await n.frame.waitForTimeout(300);
    assert.deepEqual(await n.frame.locator('[aria-label="View"] [role="tab"]').allTextContents(), ["Edit", "Preview", "Changes"]);
    assert.equal(await n.frame.locator(".beside-page").count(), 0);
    await snap(n.page, "beside-narrow");
  });
} finally { await t.close(); }
done(t.errors);
