// End-to-end check of Files' lab "Make a table from these files" (`labsFilesTable`) against the real Mini host: real files in a real
// folder, a real .csv on disk. `--binary <mini>` or MINI_E2E_BINARY; pictures go to MINI_SHOTS.
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const APP = "dev.mini.files", ROW = "Make a table from these files…";
try {
  assert.ok(t.host.install, "labs-filestable.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  const folder = join(t.host.workspace, "Invoices 2026");
  mkdirSync(folder, { recursive: true });
  const bill = (no, day, net) => `Harbour & Finch Catering Ltd\naccounts@harbourfinch.example\n\nInvoice number: ${no}\nInvoice date: ${day}\n\nSubtotal  £${net.toFixed(2)}\nVAT 20%  £${(net * 0.2).toFixed(2)}\nTotal due  £${(net * 1.2).toFixed(2)}\n`;
  writeFileSync(join(folder, "HF-2041.txt"), bill("HF-2041", "10 January 2026", 100));
  writeFileSync(join(folder, "HF-2042.txt"), bill("HF-2042", "9 February 2026", 200));
  writeFileSync(join(folder, "Repairs.txt"), "Owen Pryce, carpenter\n12 March 2026\n\nDoor  £85.00\nShelves  £240.00\n");
  const open = async (opts = {}) => {
    const v = await t.open(APP, { w: 1240, h: 780, settings: { labsFilesTable: true }, ...opts });
    await v.frame.getByText("Invoices 2026").first().dblclick();
    await v.frame.getByRole("button", { name: "More", exact: true }).click();
    return v;
  };

  await check("switch off: the folder's menu is as before", async () => {
    const { page, frame } = await open({ settings: {} });
    await frame.getByRole("menuitem", { name: "Open Trash" }).waitFor();
    assert.equal(await frame.getByRole("menuitem", { name: ROW }).count(), 0);
    await page.close();
  });
  await check("fills the rows, shows where a total stands, checks the rest and saves a CSV", async () => {
    const { page, frame } = await open();
    await frame.getByRole("menuitem", { name: ROW }).click();
    await frame.getByRole("button", { name: "120.00" }).click();
    assert.equal(await frame.locator(".ft-source mark").textContent(), "£120.00");
    await snap(page, "filestable-light-wide");
    await frame.getByRole("button", { name: "2 to check" }).click();
    await page.keyboard.press("Enter");
    await page.keyboard.type("325");
    await page.keyboard.press("Enter");
    await frame.getByText("Nothing left to check").waitFor();
    await frame.getByRole("button", { name: "Save as a table" }).click();
    await frame.getByRole("menuitem", { name: /CSV/ }).click();
    await frame.getByText("Saved as").waitFor();
    assert.match(readFileSync(join(folder, "Invoices 2026 table.csv"), "utf8"), /2026-03-12,Owen Pryce,,325\.00/);
    await frame.getByRole("button", { name: "Undo" }).click();
    await page.waitForTimeout(500);
    assert.equal(readdirSync(folder).filter((f) => f.endsWith(".csv")).length, 0);
    await page.close();
  });
  await check("keeps corrections, and looks right dark and narrow", async () => {
    const { page, frame } = await open({ theme: "dark", w: 380, h: 740 });
    await frame.getByRole("menuitem", { name: ROW }).click();
    await frame.getByText("Nothing left to check").waitFor();
    await snap(page, "filestable-dark-narrow");
    await page.close();
  });
} finally { await t.close(); }
done(t.errors);
