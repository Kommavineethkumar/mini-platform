// End-to-end check of Files' "Two folders side by side" against the real Mini host: real worker, real folders on disk.
// `--binary <mini>` or MINI_E2E_BINARY; pictures go to MINI_SHOTS.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const APP = "dev.mini.files";
try {
  assert.ok(t.host.install, "files-twofolders.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  const ws = t.host.workspace, hour = 3600e3;
  const put = (p, body, ago = 30) => { mkdirSync(join(ws, p, ".."), { recursive: true }); writeFileSync(join(ws, p), body); const at = new Date(Date.now() - ago * hour); utimesSync(join(ws, p), at, at); };
  const on = (p) => existsSync(join(ws, p)), read = (p) => readFileSync(join(ws, p), "utf8");
  put("Trip/Packing list.md", "# Packing\n\n- Boots\n- Rain coat\n- Maps\n", 2); put("Backup/Trip/Packing list.md", "# Packing\n\n- Boots\n", 80);
  put("Trip/Budget.csv", "item,amount\nTrain,120\n", 90); put("Backup/Trip/Budget.csv", "item,amount\nTrain,120\nHotel,340\n", 3);
  put("Trip/Photos/harbour.svg", "<svg xmlns='http://www.w3.org/2000/svg'/>", 5); put("Trip/Photos/ferry.svg", "<svg xmlns='http://www.w3.org/2000/svg' width='4'/>", 5);
  put("Trip/Route.md", "# Route\n\nNorth along the coast.\n", 60); put("Backup/Trip/Route.md", "# Route\n\nNorth along the coast.\n", 40);
  put("Trip/Tickets/ferry.txt", "Ferry at nine\n", 20); put("Backup/Trip/Tickets/ferry.txt", "Ferry at nine\n", 20);
  put("Trip/Tickets/train.txt", "Train at noon\n", 20); put("Trip/Addresses.md", "# Addresses\n", 12);
  put("Backup/Trip/Old notes.md", "# Notes from spring\n", 900); put("Backup/Trip/Insurance.txt", "Policy 4711\n", 700);
  put("Backup/Trip/Tickets/museum.txt", "Museum on Friday\n", 9);

  const start = async (opts = {}) => {
    const v = await t.open(APP, { w: 1180, h: 760, ...opts });
    await v.frame.waitForSelector(".file-row", { timeout: 20000 });
    return v;
  };
  const enter = async (f) => { await f.getByRole("button", { name: "More", exact: true }).click(); await f.getByRole("menuitem", { name: /^More/ }).click(); await f.getByRole("menuitem", { name: "Two folders side by side" }).click(); await f.waitForSelector(".two-pane .file-row"); };
  const pane = (f, side) => f.locator(`.two-pane[data-side="${side}"]`);
  const row = (f, side, name) => pane(f, side).locator(".file-row", { has: f.locator(".file-name", { hasText: new RegExp(`^${name}$`) }) });
  const names = (f, side) => pane(f, side).locator(".file-name").allInnerTexts();
  const line = (f) => f.locator('[data-mini-region="file-column/job-result"]');
  const mod = { modifiers: ["Control"] };

  const { page, frame } = await start();
  await check("opens from More, each side goes its own way", async () => {
    await enter(frame);
    await row(frame, "left", "Trip").click();
    await row(frame, "right", "Backup").click(); await row(frame, "right", "Trip").click();
    await row(frame, "right", "Old notes.md").waitFor(); await row(frame, "left", "Addresses.md").waitFor();
    assert.deepEqual(await names(frame, "left"), ["Photos", "Tickets", "Addresses.md", "Budget.csv", "Packing list.md", "Route.md"]);
    await snap(page, "two-light-wide");
  });
  await check("a copy goes across with a key; a taken name is asked about; one Undo takes all of it back", async () => {
    await row(frame, "left", "Addresses.md").click(); await row(frame, "left", "Packing list.md").click(mod); await row(frame, "left", "Budget.csv").click(mod); await row(frame, "left", "Photos").click(mod);
    await snap(page, "two-picked-light-wide");
    await page.keyboard.press("F5");
    const ask = frame.getByRole("dialog"); await ask.waitFor();
    await ask.getByRole("radiogroup", { name: "What to do with Packing list.md" }).getByRole("radio", { name: "Replace" }).click();
    await snap(page, "two-taken-light");
    await ask.getByRole("button", { name: "Copy 4 items" }).click();
    await line(frame).waitFor();
    await snap(page, "two-done-light-wide");
    assert.ok(on("Backup/Trip/Photos/ferry.svg") && on("Backup/Trip/Budget 2.csv")); assert.match(read("Backup/Trip/Packing list.md"), /Rain coat/);
    await page.keyboard.press("Control+z");
    await line(frame).getByText("Undone.").waitFor();
    assert.ok(!on("Backup/Trip/Photos") && !on("Backup/Trip/Budget 2.csv") && !on("Backup/Trip/Addresses.md")); assert.doesNotMatch(read("Backup/Trip/Packing list.md"), /Rain coat/);
    await row(frame, "right", "Photos").waitFor({ state: "detached" });
  });
  await check("a drag moves to the other side, and into a folder there", async () => {
    await row(frame, "left", "Addresses.md").dragTo(row(frame, "right", "Tickets"));
    await line(frame).getByText("Moved 1 item to “Tickets”.").waitFor();
    assert.ok(on("Backup/Trip/Tickets/Addresses.md") && !on("Trip/Addresses.md"));
    await line(frame).getByRole("button", { name: "Undo" }).click(); await line(frame).getByText("Undone.").waitFor();
    assert.ok(on("Trip/Addresses.md"));
    // Held in the air, to see where it would go.
    const from = await row(frame, "left", "Route.md").boundingBox(), to = await pane(frame, "right").locator(".two-list").boundingBox();
    await page.mouse.move(from.x + 60, from.y + 10); await page.mouse.down(); await page.mouse.move(from.x + 90, from.y + 30, { steps: 4 }); await page.mouse.move(to.x + 200, to.y + to.height - 60, { steps: 6 });
    await frame.locator(".drag-move").waitFor(); await snap(page, "two-drag-light-wide");
    await page.keyboard.press("Escape"); await page.mouse.up();
    // Escape gives the drag up: nothing went anywhere, and nothing is asked.
    await frame.locator(".drag-move").waitFor({ state: "detached" }); assert.equal(await frame.getByRole("dialog").count(), 0); assert.ok(on("Trip/Route.md"));
  });
  await check("the divider moves with the keyboard and the mouse", async () => {
    const bar = frame.getByRole("separator"), width = async () => (await pane(frame, "left").boundingBox()).width, before = await width();
    await bar.focus(); await page.keyboard.press("ArrowLeft"); await page.waitForTimeout(100); assert.ok(await width() < before - 20);
    await page.keyboard.press("Enter"); await page.waitForTimeout(100); assert.ok(Math.abs(await width() - before) < 3);
    const b = await bar.boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + 200); await page.mouse.down(); await page.mouse.move(b.x + 150, b.y + 200, { steps: 5 }); await page.mouse.up();
    assert.ok(await width() > before + 100); await bar.dblclick();
  });
  await check("says what differs, and makes them match by a plan that can be changed", async () => {
    await frame.getByRole("tab", { name: "Compare" }).click();
    await frame.locator(".two-rows .two-diff").first().waitFor();
    assert.match(await frame.locator(".two-go > span").textContent(), /^4 only left, 3 only right, 1 newer left, 1 newer right and 2 the same\.$/);
    await snap(page, "two-compare-light-wide");
    await frame.locator(".two-chip", { hasText: "The same" }).click(); assert.equal(await frame.locator(".two-rows .two-diff").count(), 2);
    await frame.locator(".mini-chip", { hasText: "Differences" }).click();
    await frame.getByRole("button", { name: "Make them match…" }).click();
    await snap(page, "two-plan-light-wide");
    await frame.getByRole("radio", { name: "Left to right" }).click(); await frame.getByRole("checkbox", { name: "Move 3 extra in Backup/Trip to Trash" }).check({ force: true });
    await snap(page, "two-plan-extras-light-wide");
    await frame.locator('.two-diff[data-flip-key="Old notes.md"] [data-way="leave"]').click();
    await frame.getByRole("button", { name: /^Copy \d+ items$/ }).click();
    await line(frame).waitFor();
    assert.ok(on("Backup/Trip/Photos/harbour.svg") && on("Backup/Trip/Old notes.md") && !on("Backup/Trip/Insurance.txt")); assert.equal(read("Backup/Trip/Budget.csv"), read("Trip/Budget.csv"));
    await frame.waitForFunction(() => document.querySelectorAll('.two-diff[data-state="onlyRight"]').length === 1); await snap(page, "two-matched-light-wide");
    await line(frame).getByRole("button", { name: "Undo" }).click(); await line(frame).getByText("Undone.").waitFor();
    assert.ok(!on("Backup/Trip/Photos") && on("Backup/Trip/Insurance.txt")); assert.match(read("Backup/Trip/Budget.csv"), /Hotel/);
  });
  await check("a file opens in Files, and there is a way back", async () => {
    await frame.getByRole("tab", { name: "Browse" }).click();
    await row(frame, "left", "Route.md").dblclick();
    await frame.getByRole("button", { name: "Two folders", exact: true }).waitFor(); await snap(page, "two-away-light-wide");
    await frame.getByRole("button", { name: "Two folders", exact: true }).click(); await row(frame, "right", "Old notes.md").waitFor();
  });
  await page.close();

  await check("comes back as it was, in the dark and in a narrow window", async () => {
    const dark = await t.open(APP, { w: 1180, h: 760, theme: "dark" });
    await row(dark.frame, "right", "Old notes.md").waitFor(); await row(dark.frame, "left", "Packing list.md").click();
    await snap(dark.page, "two-dark-wide");
    await dark.frame.getByRole("tab", { name: "Compare" }).click(); await dark.frame.getByRole("button", { name: "Make them match…" }).click(); await snap(dark.page, "two-plan-dark-wide");
    await dark.page.close();
    for (const theme of ["light", "dark"]) {
      const thin = await t.open(APP, { w: 390, h: 720, theme });
      await row(thin.frame, "left", "Packing list.md").click(); assert.equal(await thin.frame.locator(".two-pane").count(), 1);
      await snap(thin.page, `two-${theme}-narrow`);
      await thin.frame.locator(".two-switch").getByRole("radio").nth(1).click(); await row(thin.frame, "right", "Old notes.md").waitFor();
      await thin.frame.getByRole("tab", { name: "Compare" }).click(); await thin.frame.getByRole("button", { name: "Make them match…" }).click(); await snap(thin.page, `two-plan-${theme}-narrow`);
      if (theme === "dark") { await thin.frame.getByRole("button", { name: "Close two folders" }).click(); await thin.frame.locator(".file-column .file-row").first().waitFor(); }
      else { await thin.frame.getByRole("tab", { name: "Browse" }).click(); await thin.frame.locator(".two-switch").getByRole("radio").first().click(); await row(thin.frame, "left", "Packing list.md").waitFor(); await thin.page.waitForTimeout(300); } // the choice reaches the host before the page goes
      await thin.page.close();
    }
  });
} finally { await t.close(); }
done(t.errors);
