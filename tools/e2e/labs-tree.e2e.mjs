// End-to-end check of Files' lab "The whole folder tree" (`labsTree`) against the real Mini host: real worker, real folder on disk.
// `--binary <mini>` or MINI_E2E_BINARY; pictures go to MINI_SHOTS.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const APP = "dev.mini.files";
try {
  assert.ok(t.host.install, "labs-tree.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  const ws = t.host.workspace;
  const put = (p, body = "x\n") => { mkdirSync(join(ws, p, ".."), { recursive: true }); writeFileSync(join(ws, p), body); };
  put("Events/Spring fair/Stall plan.md", "# Stall plan\n\n- Table by the door\n- Two people from 9 to 1\n- Bring the card reader\n");
  put("Events/Spring fair/Costs.csv", "item,amount\nTable,40\nSigns,25\n");
  put("Events/Spring fair/Photos/Corner stall.svg", "<svg xmlns='http://www.w3.org/2000/svg'/>");
  put("Events/Summer supper/Guest list.csv", "name,seats\nTable one,6\n");
  put("Events/Calendar.md", "# Calendar\n");
  put("Suppliers/Bakery.md", "# Bakery\n\nOrders by Tuesday noon.\n");
  put("Suppliers/Prices from every supplier we asked in the spring.csv", "item,price\nFlour,3\n");
  put("Suppliers/.env", "SECRET=1");
  mkdirSync(join(ws, "To file"), { recursive: true });
  put("tokens/one.txt");
  put("Opening checklist.md", "# Opening checklist\n\n1. Lights\n2. Till\n3. Door sign\n");
  put("Weekly notes.md", "# Weekly notes\n");

  const open = async (opts = {}) => {
    const v = await t.open(APP, { w: 1100, h: 680, settings: { labsTree: true }, ...opts });
    await v.frame.waitForSelector(".file-row", { timeout: 20000 });
    return v;
  };
  const row = (f, name) => f.locator(".file-list .file-row", { has: f.locator(".file-name", { hasText: new RegExp(`^${name}$`) }) });
  const names = (f) => f.locator(".file-list .file-name").allInnerTexts();
  const arrow = (f, name) => row(f, name).locator("[data-tree-arrow]").click();
  const crumbs = async (f) => (await f.getByRole("navigation", { name: "Breadcrumbs" }).textContent()).replace(/\s+/g, " ").trim();

  await check("switch off: the same list, nothing in the menu", async () => {
    const { page, frame } = await open({ settings: {} });
    assert.equal(await frame.locator(".tree-arrow, [role=treeitem]").count(), 0);
    await frame.getByRole("listbox", { name: "Files and folders" }).waitFor();
    await frame.getByRole("button", { name: "More", exact: true }).click();
    await frame.getByRole("menuitem", { name: "Sort by name" }).waitFor();
    assert.equal(await frame.getByRole("menuitem", { name: "Show as a tree" }).count(), 0);
    await page.close();
  });

  const { page, frame } = await open();
  await check("turned on in the menu; folders open in place and a file previews", async () => {
    await frame.getByRole("button", { name: "More", exact: true }).click();
    await snap(page, "tree-menu-light-wide");
    await frame.getByRole("menuitem", { name: "Show as a tree" }).click();
    await frame.getByRole("tree", { name: "Files and folders" }).waitFor();
    await arrow(frame, "Events");
    await arrow(frame, "Spring fair");
    await arrow(frame, "Suppliers");
    await arrow(frame, "To file");
    await row(frame, "To file").getByText("Empty").waitFor();
    await row(frame, "Stall plan.md").click();
    await frame.locator(".preview-title strong", { hasText: "Stall plan.md" }).waitFor();
    assert.deepEqual(await names(frame), ["Events", "Spring fair", "Photos", "Costs.csv", "Stall plan.md", "Summer supper", "Calendar.md", "Suppliers", ".env", "Bakery.md", "Prices from every supplier we asked in the spring.csv", "To file", "tokens", "Opening checklist.md", "Weekly notes.md"]);
    assert.ok((await crumbs(frame)).startsWith("Workspace"));
    await snap(page, "tree-open-light-wide");
  });

  await check("the keyboard opens, steps in and out, and closes", async () => {
    await frame.getByRole("tree").focus();
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    await row(frame, "Stall plan.md").waitFor({ state: "detached" });
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowRight");
    await row(frame, "Guest list.csv").waitFor();
    await page.keyboard.press("ArrowRight");
    await frame.locator(".preview-title strong", { hasText: "Guest list.csv" }).waitFor();
    await page.keyboard.press("Home");
    assert.match(await frame.locator('[role="treeitem"][aria-selected="true"]').textContent(), /^Events/);
    await snap(page, "tree-keyboard-light-wide");
  });

  await check("a change made outside Files shows in an open folder", async () => {
    put("Suppliers/Dairy.md", "# Dairy\n");
    await row(frame, "Dairy.md").waitFor({ timeout: 10000 });
    rmSync(join(ws, "Suppliers/Dairy.md"));
    await row(frame, "Dairy.md").waitFor({ state: "detached", timeout: 10000 });
    await page.close();
  });

  await check("remembered for the workspace, and the open file's folders open", async () => {
    const v = await open();
    await v.frame.getByRole("tree", { name: "Files and folders" }).waitFor();
    const filter = v.frame.getByLabel("Filter and search workspace files");
    await filter.fill("corner");
    await row(v.frame, "Corner stall.svg").click();
    await filter.fill("");
    await row(v.frame, "Corner stall.svg").waitFor();
    assert.equal(await row(v.frame, "Corner stall.svg").getAttribute("aria-level"), "4");
    await v.page.close();
  });

  await check("with Pick several files: a folder and a file in it are renamed together, and Undo takes both back", async () => {
    const v = await open({ settings: { labsTree: true, labsPick: true } });
    await arrow(v.frame, "Suppliers");
    await row(v.frame, "Suppliers").click({ modifiers: ["Control"] });
    await row(v.frame, "Bakery.md").click({ modifiers: ["Control"] });
    await row(v.frame, "Weekly notes.md").hover();
    await snap(v.page, "tree-pick-light-wide");
    const bar = v.frame.getByRole("group", { name: "Picked items" });
    await bar.getByRole("button", { name: "Rename…" }).click();
    const sheet = v.frame.getByRole("dialog", { name: "Rename 2 items" });
    await sheet.getByRole("tab", { name: "Add before or after" }).click();
    await sheet.getByLabel("Words to add").fill("2026 ");
    await sheet.getByRole("button", { name: "Rename 2" }).click();
    const line = v.frame.locator('[data-mini-region="file-column/job-result"]');
    await line.getByText("Renamed 2 items.").waitFor();
    assert.ok(existsSync(join(ws, "2026 Suppliers/2026 Bakery.md")));
    await row(v.frame, "2026 Bakery.md").waitFor();
    await line.getByRole("button", { name: "Undo" }).click();
    await line.getByText("Put back 2 items.").waitFor();
    assert.ok(existsSync(join(ws, "Suppliers/Bakery.md")) && !existsSync(join(ws, "2026 Suppliers")));
    await v.page.close();
  });

  for (const [theme, w, h] of [["dark", 1100, 680], ["light", 420, 640], ["dark", 420, 640]]) {
    await check(`looks right: ${theme}, ${w} px`, async () => {
      const v = await open({ theme, w, h, settings: { labsTree: true, labsPick: true } });
      const name = `${theme}-${w > 600 ? "wide" : "narrow"}`;
      await arrow(v.frame, "Events");
      await arrow(v.frame, "Spring fair");
      await arrow(v.frame, "Suppliers");
      await row(v.frame, "Bakery.md").waitFor();
      await row(v.frame, "Costs.csv").hover();
      await snap(v.page, `tree-open-${name}`);
      await row(v.frame, "Costs.csv").click({ modifiers: ["Control"] });
      await row(v.frame, "Bakery.md").click({ modifiers: ["Control"] });
      await snap(v.page, `tree-pick-${name}`);
      await v.page.close();
    });
  }
} finally { await t.close(); }
done(t.errors);
