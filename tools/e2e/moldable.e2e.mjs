// End-to-end check of Moldable against the dev host: the real built package, the sandboxed iframe and the real CSP (no eval).
// Needs `pnpm --filter @mini-app/moldable build && node tools/pack-apps.mjs --apps moldable` first.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
try {
  const { page, frame } = await t.open("dev.mini.moldable", { slot: "full-page", w: 1200, h: 720 });

  await check("first run: the coach and a pre-filled script are there", async () => {
    await frame.waitForSelector('aside[aria-label="Getting started"]');
    assert.match(await frame.inputValue('textarea[aria-label="Script"]'), /orders/);
    await snap(page, "moldable-first-run");
  });

  await check("Run and inspect opens the result with its views", async () => {
    await frame.click('button:has-text("Run and inspect")');
    await frame.waitForSelector('section[aria-label^="Array(8)"]');
    const tabs = await frame.locator('[role="tablist"][aria-label="Views"] [role="tab"]').allTextContents();
    assert.deepEqual(tabs.map((s) => s.trim()), ["Table", "Items", "Raw", "Meta"]);
    await snap(page, "moldable-inspect");
  });

  await check("a view written in a script becomes a tab, with no eval", async () => {
    await frame.click('button:has-text("Add a view")');
    await frame.click('button:has-text("Run and inspect")');
    await frame.waitForSelector('[role="tab"][aria-selected="true"]:has-text("By status")');
    await frame.waitForSelector('svg[role="img"]');
    await snap(page, "moldable-custom-view");
  });

  await check("the Table tab lines its cells up under the headers", async () => {
    await frame.click('[role="tab"]:has-text("Table")');
    const [head, cell] = await Promise.all([frame.locator("th").nth(2).boundingBox(), frame.locator("tbody tr").first().locator("td").nth(2).boundingBox()]);
    assert.ok(Math.abs(head.x - cell.x) < 24, `header at ${head.x}, cell at ${cell.x}`);
    await snap(page, "moldable-table");
  });

  await check("the view is saved as a tool", async () => {
    await frame.click('[role="tab"]:has-text("Tools")');
    await frame.waitForSelector("text=By status");
  });

  await check("an error shows the debugger with frames", async () => {
    await frame.click('[role="tab"]:has-text("Play")');
    await frame.fill('textarea[aria-label="Script"]', "function f(n) { const k = n * 2; throw new Error('bad ' + k); }\nf(4)");
    await frame.click('button:has-text("Run")');
    await frame.waitForSelector('[role="alert"]');
    assert.match(await frame.locator('[role="alert"]').first().textContent(), /bad 8/);
    await snap(page, "moldable-debugger");
  });

  await check("Spotter finds the tool", async () => {
    await frame.click('textarea[aria-label="Script"]');
    await page.keyboard.press("Control+k");
    await frame.waitForSelector('[role="combobox"]');
    await frame.fill('[role="combobox"]', "status");
    await frame.waitForSelector('[role="option"]:has-text("By status")');
    await snap(page, "moldable-spotter");
  });
} finally {
  const errors = t.errors.filter((e) => !/favicon/.test(e));
  await t.close();
  done(errors);
}
