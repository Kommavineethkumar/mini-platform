// End-to-end check of Moldable against the dev host: the real built package, the sandboxed iframe and the real CSP (no eval).
// Needs `pnpm --filter @mini-app/moldable build && node tools/pack-apps.mjs --apps moldable` first. With `--binary target/release/mini`
// it runs against the real host instead.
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
    assert.deepEqual(tabs.map((s) => s.trim()), ["Table", "Columns", "Groups", "Items"]);
    // What does not fit in five tabs waits behind the button beside them.
    await frame.getByRole("button", { name: "2 more views", exact: true }).click();
    const rest = frame.getByRole("menuitem");
    await rest.first().waitFor();
    assert.deepEqual((await rest.allTextContents()).map((s) => s.trim()), ["Raw", "Meta"]);
    await rest.first().press("Escape");
    await rest.first().waitFor({ state: "detached" });
    await snap(page, "moldable-inspect");
  });

  await check("a view written in a script becomes a tab, with no eval", async () => {
    // One press puts the example in the script and runs it: the chart its view draws is what shows.
    await frame.click('button:has-text("Open an example view")');
    await frame.waitForSelector('[role="tab"][aria-selected="true"]:has-text("Order totals")');
    const chart = frame.locator('.mo-panel svg[role="img"]');
    await chart.waitFor();
    assert.match(await chart.textContent(), /shipped/);
    // The one word the card says to change, run by the person: the same view draws the other sum.
    const script = frame.locator('textarea[aria-label="Script"]');
    await script.fill((await script.inputValue()).replace('by = "status"', 'by = "customer"'));
    await frame.click('button:has-text("Run and inspect")');
    await chart.filter({ hasText: "Margaret" }).waitFor();
    await frame.waitForSelector('[role="tab"][aria-selected="true"]:has-text("Order totals")');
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
    await frame.waitForSelector('.sf-tool-title[aria-current="true"]:has-text("Order totals")');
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
    await frame.fill('[role="combobox"]', "totals");
    await frame.waitForSelector('[role="option"]:has-text("Order totals")');
    await snap(page, "moldable-spotter");
  });
} finally {
  const errors = t.errors.filter((e) => !/favicon/.test(e));
  await t.close();
  done(errors);
}
